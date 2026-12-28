import {
  addDays,
  instantToDay,
  workoutClockWindow,
  type HealthMetricSamples,
  type HeartRateSampleRequest,
  type WorkoutClockWindow,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import {
  SINGLE_ENTRY_SOURCES,
  SOURCES_WITHOUT_HEART_RATE,
} from '../constants/heartRateFillSources.js';
import { getSystemClient } from '../db/poolManager.js';
import { getHealthMetricSamples } from '../models/genericHealthRepository.js';
import {
  getExistingExerciseEntryIds,
  getImportedEntriesWithoutHeartRate,
  getImportedEntriesWithoutHeartRateWithClient,
  getImportedSessionsWithoutHeartRate,
  getImportedSessionsWithoutHeartRateWithClient,
  type ImportedSessionWithoutHeartRate,
  type TelemetryDbClient,
} from '../models/workoutTelemetryRepository.js';
import exerciseEntryService from './exerciseEntryService.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { isShuttingDown, trackBackgroundWork } from '../utils/shutdownHooks.js';

/**
 * Fills in heart rate for workouts imported without any: strength workouts
 * from apps that record none (#3775) and Strava activities recorded without a
 * heart rate sensor. A watch or tracker usually recorded heart rate during them, and
 * Health Connect, Apple Health, Garmin and others already store those readings
 * in health_metric_samples. Each workout gets the average and max heart rate,
 * time in zone and heart rate series other workouts have, through the same
 * attachWatchTelemetryToExerciseEntry path the watch and Google Health use.
 * Calories are left as imported.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Calendar days either side that a workout and its readings can be apart:
 * zones differ by up to 26 hours (UTC+14 against UTC-12).
 */
export const STORAGE_DAY_MARGIN = 2;

/**
 * Days before the filled days that a workout may be logged on and still have
 * readings in them: the zone margin plus a day for a workout up to a day long
 * (MAX_WORKOUT_MS) that runs into the next day.
 */
const CANDIDATE_LOOKBACK_DAYS = STORAGE_DAY_MARGIN + 1;

/**
 * The most calendar days of readings held in memory at once. A full sync can
 * span years, and all-day heart rate stores a reading a minute or more, so the
 * readings are read a chunk of workouts at a time and dropped once used.
 */
export const READ_CHUNK_DAYS = 31;

/**
 * Longer than any strength workout. A raw record can hold anything (a value
 * stored by hand is not validated), and a span of months would read months of
 * readings for one workout.
 */
const MAX_WORKOUT_MS = 24 * 60 * 60_000;

interface SourceReadings {
  provider: string;
  /** Untagged readings inside the workout, oldest first. */
  during: HeartRateSampleRequest[];
  /** The latest reading this source has stored on the days read. */
  lastMs: number;
}

/** Identifies one stored reading of a source within a pass. */
function claimKey(provider: string, ms: number): string {
  return `${provider}|${ms}`;
}

/** The exercise entry ids that stored readings are tagged with, lowercase. */
export function taggedEntryIds(
  buckets: readonly HealthMetricSamples[]
): string[] {
  const ids = new Set<string>();
  for (const bucket of buckets) {
    if (bucket.metric !== 'heart_rate') continue;
    for (const sample of bucket.samples) {
      // Tags are plain ids, not foreign keys; only a uuid can name an entry.
      if (sample.ex && UUID.test(sample.ex)) ids.add(sample.ex.toLowerCase());
    }
  }
  return [...ids];
}

/**
 * The readings each source stored during a workout. Readings tagged with a
 * workout that still exists belong to it (one recorded on the watch, say), so
 * they are left out, and so is any copy of them from the same source: readings
 * are tagged under their day in the user's current zone, so after a zone
 * change the untagged original can remain under another day. Deleting an entry
 * leaves its tag on the readings, as when a re-sync replaces an imported entry,
 * so a tag whose entry is gone counts as none. `claimed` holds the readings
 * (`claimKey`) an earlier workout of the same pass already took, which the snapshot still shows untagged. Readings
 * tagged with `ownEntryId`, the workout being filled, do count: a write that
 * stored them but not the average, or a provider that tags by the clock
 * (Garmin), leaves them so, and the workout could never be filled otherwise.
 * Readings uploaded by a delegate without diary access (`checkin_only`) are
 * ignored: the pass can run as the owner, which would write them to the diary.
 */
export function readingsBySource(
  buckets: readonly HealthMetricSamples[],
  window: WorkoutClockWindow,
  liveEntryIds: ReadonlySet<string> = new Set(),
  claimed: ReadonlySet<string> = new Set(),
  ownEntryId?: string
): SourceReadings[] {
  const own = ownEntryId?.toLowerCase();
  // Tags keep the case they were sent in; entry ids come back lowercase.
  const isTaken = (ex: string | null | undefined): boolean => {
    const taggedId = ex?.toLowerCase();
    return !!taggedId && taggedId !== own && liveEntryIds.has(taggedId);
  };
  const taken = new Set<string>();
  for (const bucket of buckets) {
    if (bucket.metric !== 'heart_rate') continue;
    for (const sample of bucket.samples) {
      if (isTaken(sample.ex)) {
        taken.add(claimKey(bucket.source_provider, Date.parse(sample.t)));
      }
    }
  }
  const bySource = new Map<string, SourceReadings>();
  for (const bucket of buckets) {
    if (bucket.metric !== 'heart_rate') continue;
    const readings = bySource.get(bucket.source_provider) ?? {
      provider: bucket.source_provider,
      during: [],
      lastMs: -Infinity,
    };
    for (const sample of bucket.samples) {
      if (typeof sample.bpm !== 'number' || sample.bpm <= 0) continue;
      // Before lastMs: they must not vouch for the source's coverage either.
      if (sample.checkin_only) continue;
      const ms = Date.parse(sample.t);
      if (!Number.isFinite(ms)) continue;
      if (ms > readings.lastMs) readings.lastMs = ms;
      const key = claimKey(bucket.source_provider, ms);
      if (taken.has(key) || claimed.has(key)) continue;
      if (ms >= window.startMs && ms <= window.endMs) {
        readings.during.push({
          t: new Date(ms).toISOString(),
          bpm: sample.bpm,
        });
      }
    }
    bySource.set(bucket.source_provider, readings);
  }
  for (const readings of bySource.values()) {
    readings.during.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
    // A reading can be stored both tagged and untagged; it counts once.
    readings.during = readings.during.filter(
      (reading, i, all) => i === 0 || reading.t !== all[i - 1]!.t
    );
  }
  return [...bySource.values()];
}

/**
 * How far before a workout's end a source's last reading may be and still
 * count as uploaded through it. Trackers often store a reading a minute, and
 * the workout's end has seconds, so a watch that stops recording with the
 * workout leaves its last reading up to a minute short of the end; without
 * this the next pass would wait for a later reading that never comes.
 */
const END_TOLERANCE_MS = 2 * 60_000;

/**
 * The source whose readings a workout gets: one that has uploaded through the
 * workout's end, give or take END_TOLERANCE_MS (readings that stop earlier may
 * still be on their way, so the next pass retries) and has at least two
 * readings in it (time in zone comes from the gaps between them). Readings are never mixed: two sources often
 * carry the same watch, and merging them would count it twice. The source with
 * the most readings wins.
 */
export function chooseSource(
  sources: readonly SourceReadings[],
  window: WorkoutClockWindow
): SourceReadings | null {
  let best: SourceReadings | null = null;
  for (const source of sources) {
    if (source.lastMs < window.endMs - END_TOLERANCE_MS) continue;
    if (source.during.length < 2) continue;
    if (!best || source.during.length > best.during.length) best = source;
  }
  return best;
}

/**
 * A session's span from the raw record the import keeps beside its entries,
 * or null when it has none or holds something that is not a time (a value
 * stored by hand is not validated). Hevy keeps the start and end; Liftosaur
 * and Strava the start and the duration in seconds. These carry seconds, where the
 * entry's start time is to the minute and its duration rounded.
 */
export function rawWorkoutWindow(
  session: ImportedSessionWithoutHeartRate,
  entryStartMs: number | null
): WorkoutClockWindow | null {
  const startMs = Date.parse(session.workout_start_time ?? '');
  const endMs = Date.parse(session.workout_end_time ?? '');
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
    return { startMs, endMs };
  }
  const seconds = session.workout_duration_seconds
    ? Number(session.workout_duration_seconds)
    : NaN;
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const dateMs = Date.parse(session.workout_date ?? '');
  const from = Number.isFinite(dateMs) ? dateMs : entryStartMs;
  return from === null ? null : { startMs: from, endMs: from + seconds * 1000 };
}

/**
 * The span a session's readings are matched against: the workout's own start
 * and end from its raw record, else its start time for its longest entry's
 * duration (also the fallback for a raw record that does not parse).
 */
export function sessionWindow(
  session: ImportedSessionWithoutHeartRate,
  timezone: string
): WorkoutClockWindow | null {
  const fromEntry =
    session.duration_minutes > 0 ? workoutClockWindow(session, timezone) : null;
  const entryStartMs =
    fromEntry?.startMs ??
    workoutClockWindow({ ...session, duration_minutes: 0 }, timezone)
      ?.startMs ??
    null;
  return rawWorkoutWindow(session, entryStartMs) ?? fromEntry;
}

/** Reads one candidate again, on the client it is given. */
type RereadCandidate = (
  client: TelemetryDbClient,
  entryId: string
) => Promise<ImportedSessionWithoutHeartRate[]>;

/**
 * Whether a workout still has the span its readings were picked for, read
 * again on the client of the write, so under its entry's lock. The span can
 * come from the raw record or from another entry of the session, so the
 * entry's own columns cannot tell. A filled workout is never filled again.
 */
export async function windowStillStands(
  client: TelemetryDbClient,
  entryId: string,
  window: WorkoutClockWindow,
  timezone: string,
  reread: RereadCandidate
): Promise<boolean> {
  const [session] = await reread(client, entryId);
  const now = session ? sessionWindow(session, timezone) : null;
  return now?.startMs === window.startMs && now.endMs === window.endMs;
}

/** How often a pass waiting for another one of the same user tries again. */
const LOCK_RETRY_MS = 250;

/**
 * How long a waiting pass (`waitForLock`) waits for the one before it. A full
 * sync's pass can take a while; a pass that gives up loses nothing, since the
 * next sync or upload of those days fills the same workouts.
 */
const LOCK_WAIT_MS = 10 * 60_000;

function lockKey(userId: string): string {
  return `imported-workout-heart-rate:${userId}`;
}

/**
 * How many passes on one instance may hold their lock at once. Each holds a
 * connection of the system pool (10) for its whole run, so without a cap
 * fills for many users at once could take every connection and starve other
 * system work. The rest queue here without holding one.
 */
const MAX_LOCKED_PASSES = 2;

let lockedPasses = 0;
const slotQueue: (() => void)[] = [];

/** Takes a slot if one is free right now, without queueing. */
function tryTakeSlot(): boolean {
  if (lockedPasses >= MAX_LOCKED_PASSES) return false;
  lockedPasses += 1;
  return true;
}

async function takeSlot(): Promise<void> {
  if (lockedPasses < MAX_LOCKED_PASSES) {
    lockedPasses += 1;
    return;
  }
  // The pass giving up its slot hands it straight over, so the count stays.
  await new Promise<void>((resolve) => slotQueue.push(resolve));
}

function giveSlot(): void {
  const next = slotQueue.shift();
  if (next) next();
  else lockedPasses -= 1;
}

/**
 * Runs `pass` while holding the user's session advisory lock, so passes for
 * one user never overlap on any instance. The Google Health fill for logged
 * workouts takes it too, so the two never give one reading to two workouts.
 * Returns null when the pass does not
 * run. With `wait`, it waits for a free slot and for a pass already running,
 * without holding a connection or a slot meanwhile, until LOCK_WAIT_MS or
 * shutdown; without, it tries once. The lock lives on its own connection, so
 * an instance that dies mid-pass frees it with the connection.
 */
export async function withUserLock(
  userId: string,
  pass: () => Promise<number>,
  wait: boolean
): Promise<number | null> {
  const key = lockKey(userId);
  const giveUpAt = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    if (wait) await takeSlot();
    else if (!tryTakeSlot()) return null;
    try {
      if (isShuttingDown()) return null;
      const client = await getSystemClient();
      let locked: boolean;
      try {
        const { rows }: { rows: { locked: boolean }[] } = await client.query(
          'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
          [key]
        );
        locked = rows[0]!.locked;
      } catch (error) {
        client.release(true);
        throw error;
      }
      if (locked) {
        try {
          return await pass();
        } finally {
          // A pooled connection would keep the lock, so one whose unlock did
          // not go through is closed instead (a dead one has already lost it).
          const unlocked = await client
            .query(
              'SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS unlocked',
              [key]
            )
            .then(
              ({ rows }: { rows: { unlocked: boolean }[] }) =>
                rows[0]?.unlocked === true
            )
            .catch(() => false);
          client.release(!unlocked);
        }
      }
      client.release();
    } finally {
      giveSlot();
    }
    if (!wait || isShuttingDown() || Date.now() >= giveUpAt) return null;
    await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
  }
}

/**
 * Attaches stored heart rate to the imported workouts between two
 * calendar days that have none yet. Returns how many workouts were filled in.
 * Best effort: a failure is logged, never thrown, so it cannot fail the sync
 * or upload that called it.
 *
 * A sync and an upload can start a pass for the same user at once, on the
 * same instance or on two. Each pass reads the readings before attaching any,
 * so two overlapping passes could give one reading to two workouts; a user's
 * passes therefore run one after another under an advisory lock, and each
 * reads what the one before it stored.
 *
 * A pass tries the lock once: the provider syncs await it, and
 * their manual sync routes reply only then, so waiting would hold the request
 * open. When another pass holds the lock or the instance's slots are taken,
 * it returns 0 and starts one waiting pass over the same days in the
 * background instead, so the range is not lost: a full sync covers years that
 * later incremental syncs never check again. `waitForLock` waits from the
 * start (up to LOCK_WAIT_MS), for the upload's fill, which already runs in
 * the background.
 *
 * `actingUserId` is who the workouts are written as: the delegate whose
 * upload started the pass, so the database checks their own access when the
 * write happens (a grant revoked while the pass waited stops it). Syncs run
 * as the owner. Candidates and readings are always read as the owner.
 */
export async function attachHeartRateToImportedWorkouts(
  userId: string,
  startDate: string,
  endDate: string,
  {
    actingUserId = userId,
    nowMs = Date.now(),
    waitForLock = false,
  }: { actingUserId?: string; nowMs?: number; waitForLock?: boolean } = {}
): Promise<number> {
  try {
    const attached = await withUserLock(
      userId,
      () => attachOnce(userId, actingUserId, startDate, endDate, nowMs),
      waitForLock
    );
    if (attached === null) {
      if (!waitForLock && !isShuttingDown()) {
        log(
          'info',
          `[importedWorkoutHeartRate] Filling ${startDate} to ${endDate} for user ${userId} in the background: another pass was running or no slot was free.`
        );
        void trackBackgroundWork(
          attachHeartRateToImportedWorkouts(userId, startDate, endDate, {
            actingUserId,
            waitForLock: true,
          })
        );
        return 0;
      }
      log(
        'info',
        `[importedWorkoutHeartRate] Skipped filling ${startDate} to ${endDate} for user ${userId}: another pass was still running.`
      );
      return 0;
    }
    return attached;
  } catch (error) {
    log(
      'warn',
      `[importedWorkoutHeartRate] Could not attach heart rate to imported workouts for user ${userId}: ${(error as Error).message}`
    );
    return 0;
  }
}

interface TimedSession {
  session: ImportedSessionWithoutHeartRate;
  window: WorkoutClockWindow;
  /** The days its readings can be stored under, oldest first. */
  days: string[];
  /** Checked under the entry's lock: false when `window` has moved since. */
  confirm: (client: TelemetryDbClient) => Promise<boolean>;
}

/**
 * Groups workouts, oldest first, so that each group's readings span at most
 * READ_CHUNK_DAYS days. A group always holds at least one workout. Days
 * between groups that no workout needs are never read.
 */
export function chunkByStorageDays(
  timed: readonly TimedSession[]
): TimedSession[][] {
  const sorted = [...timed].sort((a, b) => a.window.startMs - b.window.startMs);
  const chunks: TimedSession[][] = [];
  let current: TimedSession[] = [];
  let first = '';
  for (const item of sorted) {
    const last = item.days[item.days.length - 1]!;
    if (current.length > 0 && last > addDays(first, READ_CHUNK_DAYS - 1)) {
      chunks.push(current);
      current = [];
    }
    if (current.length === 0) first = item.days[0]!;
    current.push(item);
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

async function attachOnce(
  userId: string,
  actingUserId: string,
  startDate: string,
  endDate: string,
  nowMs: number
): Promise<number> {
  try {
    // A workout's logged day is in the zone it was recorded in, while its
    // readings sit under their day in the user's zone at upload; the two can
    // be two days apart (UTC+14 against UTC-12). A workout can also last up
    // to a day (MAX_WORKOUT_MS), so its last readings can be three days after
    // its logged day, but never more than two before it. So workouts from
    // three days before to two days after are looked at; storageDays below
    // decides which readings each one gets.
    const from = addDays(startDate, -CANDIDATE_LOOKBACK_DAYS);
    const to = addDays(endDate, STORAGE_DAY_MARGIN);
    // The same query over the same days, or an unchanged workout could read
    // differently the second time.
    const rereadSession: RereadCandidate = (client, entryId) =>
      getImportedSessionsWithoutHeartRateWithClient(
        client,
        userId,
        from,
        to,
        SOURCES_WITHOUT_HEART_RATE,
        entryId
      );
    const rereadEntry: RereadCandidate = (client, entryId) =>
      getImportedEntriesWithoutHeartRateWithClient(
        client,
        userId,
        from,
        to,
        SINGLE_ENTRY_SOURCES,
        entryId
      );
    const candidates = [
      ...(
        await getImportedSessionsWithoutHeartRate(
          userId,
          from,
          to,
          SOURCES_WITHOUT_HEART_RATE
        )
      ).map((session) => ({ session, reread: rereadSession })),
      ...(
        await getImportedEntriesWithoutHeartRate(
          userId,
          from,
          to,
          SINGLE_ENTRY_SOURCES
        )
      ).map((session) => ({ session, reread: rereadEntry })),
    ];
    if (candidates.length === 0) return 0;
    const timezone = await loadUserTimezone(userId);

    // Readings are stored under the day they were taken on in the user's
    // zone when they were uploaded. That follows from the workout's instants,
    // not from the day it was logged on, which is in the zone it was recorded
    // in and can be two days off after a trip. Two days either side cover a
    // zone that changed between the workout and its upload by up to 26 hours.
    const storageDays = (window: WorkoutClockWindow): string[] => {
      const last = addDays(
        instantToDay(new Date(window.endMs), timezone),
        STORAGE_DAY_MARGIN
      );
      const days: string[] = [];
      for (
        let day = addDays(
          instantToDay(new Date(window.startMs), timezone),
          -STORAGE_DAY_MARGIN
        );
        day <= last;
        day = addDays(day, 1)
      ) {
        days.push(day);
      }
      return days;
    };
    const timed: TimedSession[] = [];
    for (const { session, reread } of candidates) {
      const window = sessionWindow(session, timezone);
      if (
        window &&
        window.endMs > window.startMs &&
        window.endMs - window.startMs <= MAX_WORKOUT_MS &&
        window.endMs <= nowMs
      ) {
        timed.push({
          session,
          window,
          days: storageDays(window),
          confirm: (client) =>
            windowStillStands(client, session.id, window, timezone, reread),
        });
      }
    }
    if (timed.length === 0) return 0;

    // Readings taken by a workout earlier in this pass: a chunk read before
    // the attach still shows them untagged, and overlapping workouts must not
    // share them. Holds only readings given to a workout, so it stays small.
    const claimed = new Set<string>();
    let attached = 0;
    for (const chunk of chunkByStorageDays(timed)) {
      if (isShuttingDown()) break;
      attached += await attachChunk(userId, actingUserId, chunk, claimed);
    }
    if (attached > 0) {
      log(
        'info',
        `[importedWorkoutHeartRate] Attached heart rate to ${attached} of ${timed.length} imported workouts for user ${userId}.`
      );
    }
    return attached;
  } catch (error) {
    log(
      'warn',
      `[importedWorkoutHeartRate] Could not attach heart rate to imported workouts for user ${userId}: ${(error as Error).message}`
    );
    return 0;
  }
}

/** Reads one chunk's readings and attaches them; they are dropped on return. */
async function attachChunk(
  userId: string,
  actingUserId: string,
  chunk: readonly TimedSession[],
  claimed: Set<string>
): Promise<number> {
  const allDays = chunk.flatMap(({ days }) => days).sort();
  const buckets = await getHealthMetricSamples(
    userId,
    userId,
    'heart_rate',
    allDays[0]!,
    allDays[allDays.length - 1]!
  );

  const liveEntryIds = await getExistingExerciseEntryIds(
    userId,
    taggedEntryIds(buckets)
  );

  // Each workout reads only the days around its own, so a chunk costs one
  // pass over its readings rather than one per workout.
  const bucketsByDay = new Map<string, HealthMetricSamples[]>();
  for (const bucket of buckets) {
    const day = String(bucket.entry_date).slice(0, 10);
    const list = bucketsByDay.get(day);
    if (list) list.push(bucket);
    else bucketsByDay.set(day, [bucket]);
  }

  let attached = 0;
  for (const { session, window, days, confirm } of chunk) {
    const around = days.flatMap((day) => bucketsByDay.get(day) ?? []);
    const source = chooseSource(
      readingsBySource(around, window, liveEntryIds, claimed, session.id),
      window
    );
    if (!source) continue;
    try {
      // Kept under the source the readings came from, so the series replaces
      // the untagged copies in that span instead of storing them twice.
      // Rechecked under the entry's lock: heart rate entered by hand since
      // the candidates were read is kept, and its readings stay unclaimed.
      const written =
        await exerciseEntryService.attachWatchTelemetryToExerciseEntry(
          userId,
          actingUserId,
          session.id,
          source.during,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          source.provider,
          undefined,
          {
            onlyIfSessionHasNoHeartRate: true,
            // Moved since the read: its readings are of the old time, and a
            // filled workout is never filled again. The next sync retries.
            onlyIfConfirmed: (client) =>
              confirm(client as unknown as TelemetryDbClient),
            // The tags on the stored series are what say these readings are
            // taken, so heart rate is not kept without them.
            requireHeartRateSeries: true,
          }
        );
      if (!written) continue;
      attached += 1;
      for (const reading of source.during) {
        claimed.add(claimKey(source.provider, Date.parse(reading.t)));
      }
    } catch (error) {
      log(
        'warn',
        `[importedWorkoutHeartRate] Could not attach heart rate to exercise entry ${session.id}: ${(error as Error).message}`
      );
    }
  }
  return attached;
}

export default { attachHeartRateToImportedWorkouts };
