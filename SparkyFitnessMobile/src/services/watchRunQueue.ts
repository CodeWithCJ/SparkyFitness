import { learnWatchIndoorScale } from './watchIndoorScale';
import AsyncStorage from '@react-native-async-storage/async-storage';
import WatchConnectivity from '../../modules/watch-connectivity';
import { ApiError } from './api/errors';
import { addLog } from './LogService';
import {
  getActiveServerConfigId,
  getAllServerConfigs,
  type ServerConfig,
} from './storage';
import { saveWatchRun } from './watchRunSave';
import { learnFromWatchRun, type WatchRunForm } from './stepDistance';
import { rememberPendingWatchForm } from './pendingWatchForm';
import {
  completeProgramWorkout,
  rateProgramWorkout,
} from './runProgramService';
import { setExerciseEntryEffort } from './api/exerciseApi';
import { queryClient } from '../hooks/queryClient';
import { invalidateExerciseCache } from '../hooks/invalidateExerciseCache';
import { toLocalDateString } from '../utils/dateUtils';
import {
  getTreadmillCorrection,
  whenPreferencesHydrated,
} from '../stores/appPreferencesStore';
import { correctWatchRunDistance } from '../utils/treadmillCorrection';
import {
  parseWatchRunPayload,
  watchRunPoints,
  type WatchRunPayload,
} from '../utils/watchRun';
import { fitnessTestFromPlanId } from '../utils/watchRunPlans';
import {
  measureWatchIndoorTest,
  measureWatchOutdoorTest,
} from '../utils/fitnessTest';
import { saveFitnessTest } from './fitnessTestService';
import { newUuid } from '../utils/ids';
import { notifyOutboxChanged } from '../offline/events';
import { queueRunDelete } from '../offline/runHandOver';

/**
 * Walks and runs the watch sent that are not in the diary yet. A payload is
 * written here the moment it arrives, before any network call, because the
 * watch has already marked its Apple Health workout as handled (so the Health
 * import will skip it): if the phone dropped this one, it would be in neither
 * place.
 */
const QUEUE_KEY = '@SparkyFitness/watchRunQueue';
/** Ids already filed, so a re-delivered message is not logged twice. */
const DONE_KEY = '@SparkyFitness/watchRunDone';
const MAX_DONE = 50;
/** Effort ratings from the watch, waiting for their run's program workout. */
const EFFORT_KEY = '@SparkyFitness/watchRunEffort';
/**
 * How long a record that never got a rating is kept. The rating is sent right
 * after the run but travels queued, so it can arrive late; after this it is
 * not coming.
 */
const UNRATED_EFFORT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RETRYABLE_CLIENT_STATUSES = new Set([401, 408, 429]);

interface QueuedRun {
  payload: WatchRunPayload;
  /**
   * The diary entry's id, made when the run is stored and sent with every
   * create, so a create whose answer was lost is recognised by the server
   * instead of making a second entry. Absent on a run stored by an earlier
   * build, which then creates it without one.
   */
  entryClientId?: string;
  /** Set once the entry exists, so a retry only repeats the later steps. */
  entryId?: string;
  /** Cadence and stride measured with the entry, kept for the summary on a retry. */
  form?: WatchRunForm | null;
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const readQueue = () => readJson<QueuedRun[]>(QUEUE_KEY, []);
const readDone = () => readJson<string[]>(DONE_KEY, []);

// Reads and writes on this key must not interleave.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = chain.then(task, task);
  chain = next.catch(() => undefined);
  return next;
}

interface RunEffort {
  /** What the wearer said, 1 to 10. Absent until the watch sends it. */
  rating?: number;
  /** The diary entry the run was filed as; set once it is filed. */
  entryId?: string;
  /** The diary day of that entry, so its caches can be refreshed. */
  day?: string;
  /** The server configuration the entry was filed to; its rating goes there. */
  ownerId?: string;
  /** The program workout the run completed; set once it is ticked off. */
  program?: { id: string; index: number };
  /** True once filed if the run was a program workout, so it is rated too. */
  expectsProgram?: boolean;
  entrySaved?: boolean;
  programSaved?: boolean;
  /** When the record was made; a record with no rating expires from it. */
  createdAt?: number;
}
type RunEfforts = Record<string, RunEffort>;

const readEfforts = () => readJson<RunEfforts>(EFFORT_KEY, {});

async function writeEfforts(efforts: RunEfforts): Promise<void> {
  // A rated record is never trimmed: it is a rating not yet saved, removed once
  // both of its saves have gone through. One that never got a rating only
  // records where its run was filed, and expires.
  const now = Date.now();
  const kept = Object.fromEntries(
    Object.entries(efforts).filter(
      ([, effort]) =>
        effort.rating != null ||
        now - (effort.createdAt ?? 0) < UNRATED_EFFORT_TTL_MS
    )
  );
  await AsyncStorage.setItem(EFFORT_KEY, JSON.stringify(kept));
}

function patchEffort(clientId: string, patch: Partial<RunEffort>) {
  return serial(async () => {
    const efforts = await readEfforts();
    efforts[clientId] = {
      createdAt: Date.now(),
      ...efforts[clientId],
      ...patch,
    };
    await writeEfforts(efforts);
  });
}

/**
 * Saves each rating from the watch where it belongs: on the run's diary entry,
 * and on its program workout when it completed one. Either needs the run to be
 * filed first, so a rating that arrives early waits here. A failure that may
 * pass keeps that part for the next pass; one the server will never accept is
 * logged and dropped. Resolves true when some part is still waiting on a
 * failure that may pass, so the caller can schedule another pass.
 */
async function settleEfforts(): Promise<boolean> {
  let needsRetry = false;
  const [efforts, activeOwnerId] = await serial(() =>
    Promise.all([readEfforts(), getActiveServerConfigId()])
  );
  for (const [clientId, effort] of Object.entries(efforts)) {
    const { rating } = effort;
    if (rating == null) continue;
    // An entry lives on the server it was filed to. Another configuration
    // being active now is not a failure: the rating waits for its own.
    if (effort.ownerId && effort.ownerId !== activeOwnerId) continue;
    const done: Partial<RunEffort> = {};
    if (effort.entryId && !effort.entrySaved) {
      if (
        await tryRate(() => setExerciseEntryEffort(effort.entryId!, rating))
      ) {
        done.entrySaved = true;
        // The diary and exercise screens hold the entry without the rating.
        invalidateExerciseCache(
          queryClient,
          effort.day ?? toLocalDateString(new Date())
        );
      } else {
        needsRetry = true;
      }
    }
    if (effort.program && !effort.programSaved) {
      const { id, index } = effort.program;
      if (await tryRate(() => rateProgramWorkout(id, index, rating))) {
        done.programSaved = true;
      } else {
        needsRetry = true;
      }
    }
    const now = { ...effort, ...done };
    const finished =
      now.entrySaved && (!now.expectsProgram || now.programSaved);
    await serial(async () => {
      const latest = await readEfforts();
      if (finished) delete latest[clientId];
      else latest[clientId] = { ...latest[clientId], ...done };
      await writeEfforts(latest);
    });
  }
  return needsRetry;
}

/** True when the call is finished with: it worked, or can never work. */
async function tryRate(call: () => Promise<unknown>): Promise<boolean> {
  try {
    await call();
    return true;
  } catch (error) {
    if (isRetryable(error)) return false;
    addLog(
      `[Watch Run] Could not save the effort: ${String(error)}`,
      'WARNING'
    );
    return true;
  }
}

/** Keeps the 1 to 10 rating the wearer gave a run on the watch. */
export function receiveWatchRunEffort(
  clientId: string,
  rating: number
): Promise<void> {
  if (!clientId || !Number.isInteger(rating) || rating < 1 || rating > 10) {
    return Promise.resolve();
  }
  return patchEffort(clientId, { rating })
    .then(settleEfforts)
    .then((needsRetry) => {
      if (needsRetry) scheduleRetry();
    });
}

/** Stores a run that just arrived. Returns false for a copy already handled. */
export function enqueueWatchRun(payload: WatchRunPayload): Promise<boolean> {
  return serial(async () => {
    const [queue, done, activeOwnerId] = await Promise.all([
      readQueue(),
      readDone(),
      getActiveServerConfigId(),
    ]);
    if (
      done.includes(payload.clientId) ||
      queue.some((item) => item.payload.clientId === payload.clientId)
    ) {
      return false;
    }
    // A figure typed from the treadmill display is corrected once, here, and
    // the stored payload carries the result: a retry or the summary never
    // reads the setting again, so a change in between cannot correct twice.
    // The setting may not be read from storage yet when a run arrives at launch.
    await whenPreferencesHydrated();
    const ownerId =
      payload.ownerId !== undefined ? payload.ownerId : (activeOwnerId ?? '');
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify([
        ...queue,
        {
          payload: {
            ...correctWatchRunDistance(payload, getTreadmillCorrection()),
            ownerId,
          },
          entryClientId: newUuid(),
        },
      ])
    );
    // The offline Diary shows a run that is waiting.
    notifyOutboxChanged();
    return true;
  });
}

/** A run stored on the phone that has not been filed on the server yet. */
export interface WaitingWatchRun {
  payload: WatchRunPayload;
  /** The id its diary entry has, or will have, on the server. */
  entryId: string | null;
  /** True once an attempt created the entry: it is on the server already. */
  created: boolean;
}

/**
 * The watch runs of the signed-in server configuration that are not filed
 * yet, for the Diary to show. A run stored by an earlier build has no entry
 * id of its own and is left out: nothing could tell it apart on the server.
 */
export async function readWaitingWatchRuns(): Promise<WaitingWatchRun[]> {
  const [queue, activeOwnerId] = await serial(() =>
    Promise.all([readQueue(), getActiveServerConfigId()])
  );
  if (!activeOwnerId) return [];
  return queue
    .filter((run) => run.payload.ownerId === activeOwnerId)
    .map((run) => ({
      payload: run.payload,
      entryId: run.entryId ?? run.entryClientId ?? null,
      created: run.entryId != null,
    }))
    .filter((run) => run.entryId != null);
}

/** What removing a waiting watch run came to. */
export type WatchRunDiscard =
  | { outcome: 'removed'; entryDate: string }
  /**
   * An attempt may have created its entry on the server; the caller removes
   * it there, under `serverEntryId`.
   */
  | { outcome: 'on_server'; entryDate: string; serverEntryId: string }
  | { outcome: 'none' };

/**
 * Drops a watch run that is still waiting, for the person who deletes it from
 * the Diary. It is marked handled, so a copy the watch sends again is not
 * filed. A run that may have an entry on the server is dropped from the queue
 * too (its remaining steps are abandoned) and reported as `on_server`.
 */
export function discardWaitingWatchRun(
  entryId: string
): Promise<WatchRunDiscard> {
  return serial(async () => {
    const queue = await readQueue();
    const run = queue.find(
      (item) => item.entryId === entryId || item.entryClientId === entryId
    );
    if (!run) return { outcome: 'none' };
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify(queue.filter((item) => item !== run))
    );
    await markDone(run.payload.clientId);
    notifyOutboxChanged();
    const entryDate = toLocalDateString(new Date(run.payload.startedAt));
    // The entry id is stored only once a create answered. A create still out,
    // or one whose answer was lost, may have made the entry under the id the
    // phone sent, so that one is removed on the server too; removing an entry
    // that never came is a 404, which counts as done. Only a run stored by an
    // earlier build, with no id of its own, has nothing to remove there.
    const serverEntryId = run.entryId ?? run.entryClientId;
    return serverEntryId
      ? { outcome: 'on_server', entryDate, serverEntryId }
      : { outcome: 'removed', entryDate };
  });
}

/**
 * Purges queued runs belonging to `ownerId` from both the stored queue and the
 * native queue when a server configuration is deleted or its signed-in account
 * changes.
 */
export function deleteWatchRunsForConfig(ownerId: string): Promise<void> {
  return serial(async () => {
    if (!ownerId) return;
    const queue = await readQueue();
    const next = queue.filter((item) => item.payload.ownerId !== ownerId);
    if (next.length !== queue.length) {
      await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(next));
    }
    // Ratings for entries filed to that configuration have nowhere to go.
    const efforts = await readEfforts();
    const remaining = Object.fromEntries(
      Object.entries(efforts).filter(([, effort]) => effort.ownerId !== ownerId)
    );
    if (Object.keys(remaining).length !== Object.keys(efforts).length) {
      await writeEfforts(remaining);
    }
    if (
      WatchConnectivity &&
      typeof WatchConnectivity.ackWatchRuns === 'function'
    ) {
      await WatchConnectivity.ackWatchRuns([`owner:${ownerId}`]);
    }
  });
}

/**
 * Moves runs the native side kept (they arrived before JavaScript was
 * listening) into this queue. Each one is acknowledged only after it is
 * stored here, or was already stored. A failed write leaves it pending.
 */
export async function acceptPendingWatchRuns(
  pending: readonly unknown[],
  enqueue: (payload: WatchRunPayload) => Promise<boolean>,
  ack: (clientIds: string[]) => Promise<void>
): Promise<void> {
  const stored: string[] = [];
  for (const raw of pending) {
    const payload = parseWatchRunPayload(raw);
    if (!payload) continue;
    try {
      await enqueue(payload);
      stored.push(payload.clientId);
    } catch {
      // The native copy stays until a later launch can store it.
    }
  }
  if (stored.length > 0) await ack(stored);
}

async function update(
  clientId: string,
  change: (item: QueuedRun) => QueuedRun | null
): Promise<void> {
  const queue = await readQueue();
  const next = queue.flatMap((item) =>
    item.payload.clientId === clientId ? (change(item) ?? []) : [item]
  );
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(next));
}

/**
 * False once the run has left the queue, as a run deleted from the Diary while
 * a pass was filing it does. The pass then stops short of its later steps.
 */
async function stillQueued(clientId: string): Promise<boolean> {
  const queue = await serial(readQueue);
  return queue.some((run) => run.payload.clientId === clientId);
}

async function markDone(clientId: string): Promise<void> {
  const done = await readDone();
  await AsyncStorage.setItem(
    DONE_KEY,
    JSON.stringify(
      [...done.filter((id) => id !== clientId), clientId].slice(-MAX_DONE)
    )
  );
}

/**
 * A run that followed a training-program workout to its last step counts as
 * that workout. Best effort and safe to repeat: the server only moves on when
 * the index is the one due, and the run is already in the diary either way.
 */
async function tickOffProgram(
  payload: WatchRunPayload,
  entryId: string
): Promise<void> {
  if (!payload.program || !payload.planCompleted) return;
  try {
    await completeProgramWorkout(
      payload.program.id,
      payload.program.index,
      toLocalDateString(new Date(payload.startedAt)),
      entryId
    );
    await patchEffort(payload.clientId, { program: payload.program });
  } catch (error) {
    // A failure that may pass (offline, 5xx, auth) keeps the run queued: the
    // entry id is already stored, so the retry only repeats the later steps.
    // One the server will never accept is logged and the run stays filed.
    if (isRetryable(error)) throw error;
    addLog(
      `[Watch Run] Could not tick off the program workout: ${String(error)}`,
      'WARNING'
    );
    // Nothing will be ticked off, so there is no program workout to rate and
    // settlement must not wait for one.
    await patchEffort(payload.clientId, { expectsProgram: false });
  }
}

/**
 * A run that followed the watch's fitness test plan is scored like a phone
 * recording of the test: the time to 5 km, or the distance at the test's own
 * mark, read from the route (outdoors) or from the run's distance curve
 * (a treadmill, with the incline the test was started with). A run that never
 * reached the mark is left an ordinary run. The server replaces the test of an entry, so a retry is safe.
 */
async function fileFitnessTest(
  payload: WatchRunPayload,
  entryId: string,
  serverConfig: ServerConfig
): Promise<void> {
  const test = fitnessTestFromPlanId(payload.planId);
  if (!test) return;
  const indoor = payload.place === 'indoor';
  const measurement = indoor
    ? measureWatchIndoorTest(test.type, payload, test.inclinePercent)
    : measureWatchOutdoorTest(test.type, payload, watchRunPoints(payload));
  if (!measurement) return;
  try {
    // Sent with the account that filed the run, never the one active now: the
    // entry id belongs to that account.
    await saveFitnessTest(
      {
        test_type: measurement.type,
        test_date: toLocalDateString(new Date(payload.startedAt)),
        distance_meters: measurement.distanceMeters,
        duration_seconds: measurement.durationSeconds,
        split_distance_meters: measurement.splitDistanceMeters ?? null,
        exercise_entry_id: entryId,
        surface: indoor ? 'indoor' : 'outdoor',
        incline_percent: indoor ? (measurement.inclinePercent ?? null) : null,
        incline_adjusted: indoor && measurement.inclinePercent != null,
      },
      serverConfig
    );
  } catch (error) {
    if (isRetryable(error)) throw error;
    addLog(
      `[Watch Run] Could not file the fitness test: ${String(error)}`,
      'WARNING'
    );
  }
}

const isRetryable = (error: unknown): boolean => {
  const status = error instanceof ApiError ? error.statusCode : undefined;
  return !(
    status != null &&
    status >= 400 &&
    status < 500 &&
    !RETRYABLE_CLIENT_STATUSES.has(status)
  );
};

let processing: Promise<string[]> | null = null;
/** Set when a caller joins a pass that is already running, so it runs once more. */
let again = false;
/** One delayed retry. A second failure while this is waiting does not add another. */
let retryTimer: ReturnType<typeof setTimeout> | null = null;
/** The bridge supplies this so the retry can wait until the server is reachable. */
let retry: (() => void) | null = null;
const RETRY_DELAY_MS = 30_000;

/** Registers the drain a retryable failure should call. Null clears a pending one. */
export function onWatchRunRetry(handler: (() => void) | null): void {
  retry = handler;
  if (!handler && retryTimer != null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry(): void {
  if (retryTimer != null || retry == null) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    retry?.();
  }, RETRY_DELAY_MS);
}

/**
 * Files every queued run it can. A failure that may pass (offline, 5xx, auth)
 * leaves the run queued and tries it again after a delay; one the server
 * will never accept is dropped and logged. Returns the diary day of each run
 * it filed.
 */
export function processWatchRunQueue(
  distanceUnit: 'km' | 'miles',
  onFiled?: (
    payload: WatchRunPayload,
    entryId: string,
    form: WatchRunForm | null
  ) => void
): Promise<string[]> {
  if (processing) {
    // A run queued just as the pass was finishing would otherwise wait for the
    // next trigger: make the pass look again before it ends.
    again = true;
    return processing;
  }
  let needsRetry = false;
  processing = (async () => {
    const filed: string[] = [];
    do {
      again = false;
      const pass = await drainOnce(distanceUnit, onFiled);
      filed.push(...pass.filed);
      if (pass.needsRetry) needsRetry = true;
    } while (again);
    // After the loop: a rating that arrived before its run was ticked off.
    if (await settleEfforts().catch(() => false)) needsRetry = true;
    return filed;
  })().finally(() => {
    processing = null;
    if (needsRetry) scheduleRetry();
  });
  return processing;
}

async function drainOnce(
  distanceUnit: 'km' | 'miles',
  onFiled?: (
    payload: WatchRunPayload,
    entryId: string,
    form: WatchRunForm | null
  ) => void
): Promise<{ filed: string[]; needsRetry: boolean }> {
  const filed: string[] = [];
  let needsRetry = false;
  // A run queued while this drain was going is picked up by the next pass of
  // the loop, so it is never left waiting for another trigger.
  const attempted = new Set<string>();
  for (;;) {
    const [queue, activeOwnerId] = await serial(() =>
      Promise.all([readQueue(), getActiveServerConfigId()])
    );
    if (!activeOwnerId) break;
    const item = queue.find(
      (run) =>
        !attempted.has(run.payload.clientId) &&
        Boolean(run.payload.ownerId) &&
        run.payload.ownerId === activeOwnerId
    );
    if (!item) break;
    const { clientId } = item.payload;
    attempted.add(clientId);
    try {
      const { entryId, form } = await saveWatchRun(
        item.payload,
        distanceUnit,
        item.entryId,
        (created, measured) =>
          serial(() =>
            update(clientId, (run) => ({
              ...run,
              entryId: created,
              form: measured,
            }))
          ),
        item.form ?? null,
        item.entryClientId
      );
      const day = toLocalDateString(new Date(item.payload.startedAt));
      // Deleted from the Diary while its create was out: the entry exists now,
      // so its removal goes to the id the server gave it, and nothing more is
      // filed for it. A removal the delete already queued is replaced.
      if (!(await stillQueued(clientId))) {
        await queueRunDelete(item.entryClientId ?? entryId, day, entryId);
        continue;
      }
      // The watch's steps may not have reached Apple Health yet, which leaves
      // the entry without cadence and stride; measure it again later. A jump
      // rope session has no stride, so there is nothing to wait for.
      const stepKind = item.payload.kind;
      if (!form && stepKind !== 'jumpRope') {
        await rememberPendingWatchForm({
          entryId,
          ownerId: item.payload.ownerId ?? activeOwnerId,
          activity: stepKind,
          startedAt: item.payload.startedAt,
          endedAt: item.payload.endedAt,
          activeSeconds: item.payload.activeSeconds,
          distanceMeters: item.payload.distanceMeters,
          taughtDistance:
            item.payload.place === 'indoor' &&
            item.payload.estimatedDistanceMeters != null,
        });
      }
      await patchEffort(clientId, {
        entryId,
        day,
        ownerId: item.payload.ownerId,
        expectsProgram: !!item.payload.program && item.payload.planCompleted,
      });
      // A run deleted since then is being removed from the server: no program
      // workout is ticked off and no fitness test is filed against it.
      if (!(await stillQueued(clientId))) continue;
      await tickOffProgram(item.payload, entryId);
      if (!(await stillQueued(clientId))) continue;
      const ownerConfig = (await getAllServerConfigs()).find(
        (config) => config.id === item.payload.ownerId
      );
      if (ownerConfig) {
        await fileFitnessTest(item.payload, entryId, ownerConfig);
      }
      // A treadmill distance entered on the wrist teaches the indoor factor.
      // Before marking done, so a run that stops here is learned on retry.
      if (
        item.payload.place === 'indoor' &&
        item.payload.estimatedDistanceMeters != null
      ) {
        await learnWatchIndoorScale(
          item.payload.kind,
          item.payload.distanceScale ?? 1,
          item.payload.estimatedDistanceMeters,
          item.payload.distanceMeters,
          'watch',
          entryId
        );
        // The stride learns from the same figure, from the steps Apple Health
        // holds over the run. Never asks for Motion & Fitness here: the run is
        // filed in the background, and a prompt then would come from nowhere.
        await learnFromWatchRun(
          {
            activity: item.payload.kind,
            startedAt: item.payload.startedAt,
            finishedAt: item.payload.endedAt,
            activeSeconds: item.payload.activeSeconds,
          },
          item.payload.distanceMeters,
          entryId,
          false
        ).catch((error) =>
          addLog(
            `[Watch Run] Could not learn the stride: ${String(error)}`,
            'WARNING'
          )
        );
      }
      // Marked done first: a stop between the two steps leaves a queued run
      // that is refiled onto its stored entry, never a run in neither place
      // that a re-delivery would file a second time.
      await serial(async () => {
        await markDone(clientId);
        await update(clientId, () => null);
      });
      notifyOutboxChanged();
      filed.push(toLocalDateString(new Date(item.payload.startedAt)));
      // A listener failing (a toast, a navigation) never undoes a filed run.
      try {
        onFiled?.(item.payload, entryId, form);
      } catch (error) {
        addLog(
          `[Watch Run] Filed-run listener failed: ${String(error)}`,
          'WARNING'
        );
      }
    } catch (error) {
      const status = error instanceof ApiError ? error.statusCode : undefined;
      const message = error instanceof Error ? error.message : String(error);
      if (!isRetryable(error)) {
        addLog(
          `[Watch Run] Dropped watch run ${clientId}: server rejected it (${status})`,
          'ERROR'
        );
        // The entry may exist even though a later step was refused. Keep its
        // id for a rating, but never mark the program as expected: the
        // workout was not ticked off, so there is nothing to rate there.
        const created = (await serial(readQueue)).find(
          (run) => run.payload.clientId === clientId
        )?.entryId;
        await serial(() => update(clientId, () => null));
        notifyOutboxChanged();
        if (created) {
          await patchEffort(clientId, {
            entryId: created,
            day: toLocalDateString(new Date(item.payload.startedAt)),
            ownerId: item.payload.ownerId,
          });
        }
      } else {
        addLog(
          `[Watch Run] Will retry watch run ${clientId}: ${message}`,
          'WARNING'
        );
        needsRetry = true;
      }
    }
  }
  return { filed, needsRetry };
}

/** Whether any run for the active server configuration is waiting to be filed. */
export async function hasQueuedWatchRuns(): Promise<boolean> {
  const [queue, activeOwnerId] = await serial(() =>
    Promise.all([readQueue(), getActiveServerConfigId()])
  );
  if (!activeOwnerId) return false;
  return queue.some(
    (item) =>
      Boolean(item.payload.ownerId) && item.payload.ownerId === activeOwnerId
  );
}
