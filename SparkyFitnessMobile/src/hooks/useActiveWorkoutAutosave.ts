import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import type {
  PresetSessionResponse,
  UpdatePresetSessionRequest,
} from '@workspace/shared';
import {
  createWorkout,
  getWorkout,
  updateWorkout,
} from '../services/api/exerciseApi';
import { ApiError } from '../services/api/errors';
import { syncExerciseSessionInCache } from './syncExerciseSessionInCache';
import { invalidateExerciseCache } from './invalidateExerciseCache';
import {
  buildActiveWorkoutCreateBody,
  buildActiveWorkoutUpdateBody,
} from '../utils/activeWorkoutPayload';
import { serverMayBeDown } from '../utils/serverErrors';
import { serverSessionMatchesSent } from '../offline/sessionsEqual';
import {
  activeWorkoutRunKey,
  hasMatchingPendingPostStampFinish,
  useActiveWorkoutStore,
  type ActiveWorkoutRunKey,
} from '../stores/activeWorkoutStore';
import { addLog } from '../services/LogService';
import { normalizeDate } from '../utils/dateUtils';
import { runAfterKeyboardSettles } from '../utils/keyboardFocus';

export const AUTOSAVE_DEBOUNCE_MS = 1500;

export type ActiveWorkoutSaveOutcome = 'clean' | 'saved' | 'failed';

/** The latest save; each save waits for it so two never overlap. */
let saveQueue: Promise<unknown> = Promise.resolve();

/**
 * A save response held back because it landed while a set was being edited.
 * Adopting it swaps in the server's copy of the session, which re-renders
 * every card under the open keyboard. It carries the ids the server assigned,
 * so it is adopted before any later save builds its payload, and otherwise
 * once editing ends or the app leaves the foreground (see
 * `useActiveWorkoutAutosave`): it lives only in memory, and an app killed in
 * the background must come back with those ids in the persisted store.
 *
 * A single slot is only safe because `saveNow` adopts it before every save
 * and saves are serialized through `saveQueue`, so a second response can
 * never land while one is still held.
 */
interface UnacknowledgedAutosaveAttempt {
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
  baseRevision: number | null;
  body: UpdatePresetSessionRequest;
  sentEntryIds: string[];
  sentSetIds: string[][];
  priorMeta: {
    notes: string | null;
    description: string | null;
    entry_date: string | undefined;
    finished_at: string | null;
    activity_details: PresetSessionResponse['activity_details'];
  };
}

interface WatchSaveConflictState {
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
  baseRevision: number;
}

interface VerifiedServerSetIdsState {
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
  byEntryAndTempSetId: Map<string, number>;
}

const MAX_UNACKNOWLEDGED_ATTEMPTS = 5;

/**
 * Ordinary autosave attempts for the live session whose response was lost
 * (`serverMayBeDown`). Kept separate from watch-save conflict state so a watch
 * 409 does not erase proof of a prior timed-out autosave that committed on the
 * server, while acknowledged saves never leave stale echo data behind.
 */
let unacknowledgedAutosaves: UnacknowledgedAutosaveAttempt[] = [];

/**
 * Records that a guarded watch save/stamp hit a 409 conflict on this live run,
 * tightening autosave echo recovery to exact single-step proof (`baseRev + 1`)
 * without wiping prior unacknowledged autosave evidence.
 */
let watchSaveConflict: WatchSaveConflictState | null = null;

/**
 * Server-assigned set IDs proved by lost-response autosave recovery for the
 * current live run. Retained across failed retries until the run changes or
 * the surviving temp set is adopted/deleted, while never mapping deleted temp
 * set keys onto replacements.
 */
let verifiedServerSetIds: VerifiedServerSetIdsState | null = null;
let deletedTempSetKeys = new Set<string>();

if (typeof useActiveWorkoutStore?.subscribe === 'function') {
  useActiveWorkoutStore.subscribe((state, prevState) => {
    const runChanged =
      state.sessionId === null ||
      state.sessionId !== prevState.sessionId ||
      activeWorkoutRunKey(state) !== activeWorkoutRunKey(prevState);
    if (runChanged) {
      unacknowledgedAutosaves = [];
      watchSaveConflict = null;
      verifiedServerSetIds = null;
      deletedTempSetKeys = new Set<string>();
      return;
    }
    if (
      prevState.offlineBaseRevision !== null &&
      state.offlineBaseRevision === null
    ) {
      unacknowledgedAutosaves = [];
      watchSaveConflict = null;
    }
    if (
      state.session !== prevState.session &&
      prevState.session != null &&
      state.session != null
    ) {
      const currentTempKeys = new Set<string>();
      for (const exercise of state.session.exercises) {
        for (const set of exercise.sets) {
          if (set.id < 0) {
            currentTempKeys.add(`${exercise.id}:${String(set.id)}`);
          }
        }
      }
      for (const exercise of prevState.session.exercises) {
        for (const set of exercise.sets) {
          if (set.id < 0) {
            const key = `${exercise.id}:${String(set.id)}`;
            if (!currentTempKeys.has(key)) {
              deletedTempSetKeys.add(key);
              verifiedServerSetIds?.byEntryAndTempSetId.delete(key);
            }
          }
        }
      }
      if (verifiedServerSetIds?.byEntryAndTempSetId.size === 0) {
        verifiedServerSetIds = null;
      }
    }
  });
}

function sameOptionalNumber(
  a: number | string | null | undefined,
  b: number | string | null | undefined
): boolean {
  const left = a == null || a === '' ? null : Number(a);
  const right = b == null || b === '' ? null : Number(b);
  if (left === null || right === null) return left === right;
  return Math.abs(left - right) < 0.005;
}

function asNumberish(value: unknown): number | string | null {
  return typeof value === 'number' || typeof value === 'string' ? value : null;
}

function normalizeEntryTime(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(trimmed);
  if (!match) return trimmed;
  return `${match[1]!.padStart(2, '0')}:${match[2]!}:${match[3] ?? '00'}`;
}

function extractWodScoreData(
  details:
    readonly { detail_type?: string; detail_data?: unknown }[] | undefined
): Record<string, unknown> | null {
  if (!details) return null;
  const found = details.find((d) => d.detail_type === 'wod_score');
  if (
    !found ||
    typeof found.detail_data !== 'object' ||
    found.detail_data == null
  ) {
    return null;
  }
  return found.detail_data as Record<string, unknown>;
}

function sameWodScore(
  serverDetails: PresetSessionResponse['activity_details'],
  expectedDetails:
    readonly { detail_type?: string; detail_data?: unknown }[] | undefined
): boolean {
  const stored = extractWodScoreData(serverDetails);
  const expected = extractWodScoreData(expectedDetails);
  if (stored == null || expected == null) return stored === expected;
  return (
    (stored.workout_format ?? null) === (expected.workout_format ?? null) &&
    sameOptionalNumber(
      asNumberish(stored.rounds_completed),
      asNumberish(expected.rounds_completed)
    ) &&
    sameOptionalNumber(
      asNumberish(stored.reps_completed),
      asNumberish(expected.reps_completed)
    ) &&
    sameOptionalNumber(
      asNumberish(stored.time_cap_seconds),
      asNumberish(expected.time_cap_seconds)
    ) &&
    sameOptionalNumber(
      asNumberish(stored.elapsed_seconds),
      asNumberish(expected.elapsed_seconds)
    ) &&
    (stored.status ?? null) === (expected.status ?? null) &&
    (stored.scaling_notes ?? null) === (expected.scaling_notes ?? null)
  );
}

function serverSessionStrictlyMatchesAttempt(
  serverCopy: PresetSessionResponse,
  attempt: UnacknowledgedAutosaveAttempt
): boolean {
  const sentExercises = attempt.body.exercises ?? [];
  if (
    !serverSessionMatchesSent(serverCopy, sentExercises, {
      name: attempt.body.name,
      location: attempt.body.location,
      notes: attempt.priorMeta.notes,
      description: attempt.priorMeta.description,
      entry_date: attempt.priorMeta.entry_date,
      finished_at: attempt.priorMeta.finished_at,
    })
  ) {
    return false;
  }
  const expectedDetails =
    attempt.body.activity_details ?? attempt.priorMeta.activity_details;
  if (!sameWodScore(serverCopy.activity_details, expectedDetails)) {
    return false;
  }
  return sentExercises.every((sentExercise, exerciseIndex) => {
    const storedExercise = serverCopy.exercises[exerciseIndex]!;
    if (
      (storedExercise.notes ?? null) !== (sentExercise.notes ?? null) ||
      (storedExercise.superset_group ?? null) !==
        (sentExercise.superset_group ?? null) ||
      !sameOptionalNumber(
        storedExercise.duration_minutes,
        sentExercise.duration_minutes
      ) ||
      (sentExercise.entry_time !== undefined &&
        normalizeEntryTime(storedExercise.entry_time) !==
          normalizeEntryTime(sentExercise.entry_time))
    ) {
      return false;
    }
    const sentSets = sentExercise.sets ?? [];
    return sentSets.every((sentSet, setIndex) => {
      const storedSet = storedExercise.sets[setIndex]!;
      return (
        sameOptionalNumber(storedSet.rpe, sentSet.rpe) &&
        sameOptionalNumber(storedSet.rir, sentSet.rir) &&
        sameOptionalNumber(storedSet.rest_time, sentSet.rest_time) &&
        (storedSet.notes ?? null) === (sentSet.notes ?? null) &&
        Boolean(storedSet.is_pr) === Boolean(sentSet.is_pr)
      );
    });
  });
}

function recordVerifiedServerSetIds(
  sessionId: string,
  runKey: ActiveWorkoutRunKey,
  serverCopy: PresetSessionResponse,
  matchedAttempt: UnacknowledgedAutosaveAttempt
): void {
  const map =
    verifiedServerSetIds != null &&
    verifiedServerSetIds.sessionId === sessionId &&
    verifiedServerSetIds.runKey === runKey
      ? verifiedServerSetIds.byEntryAndTempSetId
      : new Map<string, number>();
  for (let i = 0; i < matchedAttempt.sentEntryIds.length; i += 1) {
    const entryId = matchedAttempt.sentEntryIds[i]!;
    const sentSetIdsForEntry = matchedAttempt.sentSetIds[i];
    const serverExercise = serverCopy.exercises[i];
    if (
      !sentSetIdsForEntry ||
      !serverExercise ||
      serverExercise.sets.length !== sentSetIdsForEntry.length
    ) {
      continue;
    }
    for (let j = 0; j < sentSetIdsForEntry.length; j += 1) {
      const localId = sentSetIdsForEntry[j]!;
      const numericLocalId = Number(localId);
      const serverSetId = serverExercise.sets[j]?.id;
      const key = `${entryId}:${localId}`;
      if (
        numericLocalId < 0 &&
        !deletedTempSetKeys.has(key) &&
        typeof serverSetId === 'number' &&
        serverSetId > 0
      ) {
        map.set(key, serverSetId);
      }
    }
  }
  verifiedServerSetIds =
    map.size > 0 ? { sessionId, runKey, byEntryAndTempSetId: map } : null;
}

function getVerifiedServerSetIds(
  sessionId: string,
  runKey: ActiveWorkoutRunKey
): ReadonlyMap<string, number> | null {
  if (
    verifiedServerSetIds == null ||
    verifiedServerSetIds.sessionId !== sessionId ||
    verifiedServerSetIds.runKey !== runKey ||
    verifiedServerSetIds.byEntryAndTempSetId.size === 0
  ) {
    return null;
  }
  return verifiedServerSetIds.byEntryAndTempSetId;
}

function applyVerifiedServerSetIds(
  body: UpdatePresetSessionRequest,
  localSession: PresetSessionResponse,
  verifiedSetIdMap: ReadonlyMap<string, number> | null
): UpdatePresetSessionRequest {
  if (
    !verifiedSetIdMap ||
    verifiedSetIdMap.size === 0 ||
    !body.exercises ||
    body.exercises.length === 0
  ) {
    return body;
  }
  let remappedAny = false;
  const exercises = body.exercises.map((exercise, exIndex) => {
    const localExercise = localSession.exercises[exIndex];
    if (!localExercise || !exercise.sets) return exercise;
    let exerciseChanged = false;
    const sets = exercise.sets.map((set, setIndex) => {
      if (set.id != null) return set;
      const localSet = localExercise.sets[setIndex];
      if (!localSet) return set;
      const mapped = verifiedSetIdMap.get(
        `${localExercise.id}:${String(localSet.id)}`
      );
      if (mapped == null) return set;
      exerciseChanged = true;
      remappedAny = true;
      return { ...set, id: mapped };
    });
    return exerciseChanged ? { ...exercise, sets } : exercise;
  });
  return remappedAny ? { ...body, exercises } : body;
}

let heldResponse: {
  result: PresetSessionResponse;
  sentRevision: number;
  sentEntryIds: string[];
  sentSetIds: string[][];
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
} | null = null;

/**
 * Fold a held response into the store. The store already drops a response for
 * another session, and keeps newer local edits (grafting only the ids) when
 * the revision moved on. A held response from an earlier live run of the same
 * session (discarded and started again) is dropped here: that store is still
 * dirty, so the next save resends everything it holds.
 */
function adoptHeldServerSession(): boolean {
  const held = heldResponse;
  if (held == null) return false;
  heldResponse = null;
  const state = useActiveWorkoutStore.getState();
  if (
    state.sessionId !== held.sessionId ||
    activeWorkoutRunKey(state) !== held.runKey
  )
    return false;
  state.applyServerSession(
    held.result,
    held.sentRevision,
    held.sentEntryIds,
    held.sentSetIds
  );
  const afterAdopt = useActiveWorkoutStore.getState();
  if (
    afterAdopt.sessionId === held.sessionId &&
    activeWorkoutRunKey(afterAdopt) === held.runKey &&
    !afterAdopt.hasUnsavedChanges &&
    afterAdopt.offlineBaseRevision != null
  ) {
    useActiveWorkoutStore.setState({ offlineBaseRevision: null });
  }
  return true;
}

/**
 * Whether the latest failed save failed only because the server could not be
 * reached. The workout is then safe on this phone and goes up later, which is
 * not something to alarm the person about.
 */
let lastFailureWasServerAway = false;

/**
 * One-shot save of the live session's unsaved edits. Shared by the autosave
 * hook and by callers that must flush without the hook mounted (the HUD's
 * workout-complete dismiss paths after a cold start, the watch bridge's
 * per-set flush).
 *
 * Saves run one at a time across all callers. Two in flight would each send
 * the same new sets without ids; the later request replaces the rows the
 * earlier one inserted, and if the earlier response lands last it hands the
 * store set ids that no longer exist, so every later save is rejected with
 * "Set does not belong to this exercise entry". A queued save re-reads the
 * store when its turn comes, so it sends the ids the previous response
 * assigned (or finds nothing left to save).
 */
export function saveActiveWorkoutSession(
  queryClient: QueryClient,
  options?: {
    /**
     * Read when the response lands: true holds it back instead of adopting
     * it (the screen, while a set is being edited).
     */
    holdAdoption?: () => boolean;
  }
): Promise<ActiveWorkoutSaveOutcome> {
  const run = saveQueue.then(() => saveNow(queryClient, options?.holdAdoption));
  saveQueue = run.catch(() => undefined);
  return run;
}

/**
 * Marks that a guarded watch save/stamp received a 409 conflict for this live
 * run without erasing any prior timed-out ordinary autosave attempt.
 */
export function recordWatchSaveConflict(
  sessionId: string,
  runKey: ActiveWorkoutRunKey,
  baseRevision: number
): void {
  watchSaveConflict = { sessionId, runKey, baseRevision };
}

/**
 * Clears watch-conflict and stale unacknowledged autosave state once a
 * serialized watch write confirms a new server revision for `sessionId`.
 */
export function clearWatchSaveConflictState(sessionId: string): void {
  if (watchSaveConflict?.sessionId === sessionId) {
    watchSaveConflict = null;
  }
  unacknowledgedAutosaves = unacknowledgedAutosaves.filter(
    (attempt) => attempt.sessionId !== sessionId
  );
}

/**
 * Runs a caller-supplied live workout save behind `saveQueue` after adopting
 * any held autosave response, so guarded watch saves cannot race with an
 * in-flight autosave and revert newer edits.
 */
export function runSerializedActiveWorkoutSave<T>(
  work: () => Promise<T>
): Promise<T> {
  const run = saveQueue.then(async () => {
    adoptHeldServerSession();
    return work();
  });
  saveQueue = run.catch(() => undefined);
  return run;
}

async function saveNow(
  queryClient: QueryClient,
  holdAdoption?: () => boolean,
  followUp = false
): Promise<ActiveWorkoutSaveOutcome> {
  // A held response carries the ids the server assigned to new sets; a payload
  // built without them would make the server insert those sets again.
  adoptHeldServerSession();
  const state = useActiveWorkoutStore.getState();
  if (
    !state.hasUnsavedChanges ||
    state.sessionId == null ||
    state.session == null
  ) {
    return 'clean';
  }
  if (state.session.exercises.length === 0) {
    // The update schema rejects an empty exercises array. Nothing sensible to
    // autosave — the user emptied the session; leave the server copy as is
    // rather than destructively deleting it from a background save.
    addLog(
      'Active workout autosave skipped: session has no exercises',
      'WARNING'
    );
    return 'clean';
  }

  const sentRevision = state.sessionRevision;
  // Entry-id order at send time: applyServerSession compares it against the
  // local session so a mid-flight reorder/delete can't be grafted positionally.
  const sentEntryIds = state.session.exercises.map((e) => e.id);
  // Set-id order at send time. A warm-up insert changes both the count and
  // the order, which a positional id graft would assign to the wrong sets.
  const sentSetIds = state.session.exercises.map((e) =>
    e.sets.map((s) => String(s.id))
  );
  // Captured before the request: the user may end or swap the session while
  // it is in flight, so the failure log must describe the session that was
  // being saved, not whatever the store holds at catch time.
  const sessionId = state.sessionId;
  const runKey = activeWorkoutRunKey(state);
  const sessionSource = state.session.source ?? 'unknown';
  const priorMeta: UnacknowledgedAutosaveAttempt['priorMeta'] = {
    notes: state.session.notes ?? null,
    description: state.session.description ?? null,
    entry_date: state.session.entry_date ?? undefined,
    finished_at: state.session.finished_at ?? null,
    activity_details: state.session.activity_details,
  };
  let sentBaseRevision =
    state.offlineBaseRevision != null
      ? Number(state.offlineBaseRevision)
      : state.session.revision != null
        ? Number(state.session.revision)
        : null;
  let attemptedUpdateBody: UpdatePresetSessionRequest | null = null;
  let putMayHaveCommitted = false;
  try {
    if (state.pendingCreate != null) {
      // The server does not have this session yet: create it, carrying the
      // session id this phone minted, so a repeat cannot make a second one.
      const createBody = buildActiveWorkoutCreateBody({
        ...state,
        session: state.session,
      });
      // Remembered so a discard knows the server may hold this session.
      useActiveWorkoutStore.setState({ createAttempted: true });
      await createWorkout(createBody!);
      const afterCreate = useActiveWorkoutStore.getState();
      if (
        afterCreate.sessionId !== sessionId ||
        activeWorkoutRunKey(afterCreate) !== runKey
      ) {
        // The workout was ended or swapped while the create was in flight.
        return 'saved';
      }
      useActiveWorkoutStore.setState({ pendingCreate: null });
      // The create's answer is not taken as the current workout. An earlier
      // create may have reached the server with its answer lost, in which
      // case this one came back with that older stored copy, and sets logged
      // since would be rolled back on screen. The store is still dirty, so
      // an ordinary update follows at once: it sends the sets as they stand
      // and its answer brings the ids the server assigned.
      return saveNow(queryClient, holdAdoption);
    }

    const updateBody = applyVerifiedServerSetIds(
      buildActiveWorkoutUpdateBody({
        ...state,
        session: state.session,
      }),
      state.session,
      getVerifiedServerSetIds(sessionId, runKey)
    );
    attemptedUpdateBody = updateBody;
    let result: PresetSessionResponse;
    if (state.offlineBaseRevision == null) {
      putMayHaveCommitted = true;
      result = await updateWorkout(sessionId, updateBody);
      putMayHaveCommitted = false;
    } else {
      // First save after a stretch without the server: present the revision
      // last seen, so a change made elsewhere meanwhile is noticed.
      try {
        putMayHaveCommitted = true;
        result = await updateWorkout(sessionId, {
          ...updateBody,
          revision: state.offlineBaseRevision,
        });
        putMayHaveCommitted = false;
      } catch (error) {
        if (!(error instanceof ApiError) || error.statusCode !== 409) {
          throw error;
        }
        // The guarded PUT was definitively rejected with 409 and did not commit;
        // never record it as an unacknowledged commit if `getWorkout` fails.
        putMayHaveCommitted = false;
        const baseRev = Number(state.offlineBaseRevision);
        const matchingAttempts = unacknowledgedAutosaves.filter(
          (attempt) =>
            attempt.sessionId === sessionId &&
            attempt.runKey === runKey &&
            attempt.baseRevision === baseRev
        );
        if (matchingAttempts.length === 0) {
          // No lost-response autosave evidence for this base revision: changed
          // elsewhere. Keep everything on the phone for conflict resolution.
          throw error;
        }
        const serverCopy = await getWorkout(sessionId);
        const hasWatchConflict =
          watchSaveConflict != null &&
          watchSaveConflict.sessionId === sessionId &&
          watchSaveConflict.runKey === runKey &&
          watchSaveConflict.baseRevision === baseRev;
        const serverRev =
          serverCopy.revision != null ? Number(serverCopy.revision) : null;
        if (
          hasWatchConflict &&
          (serverRev == null || serverRev !== baseRev + 1)
        ) {
          // After a watch-save conflict, only recover a single-step commit
          // (`baseRev + 1`) proven to be this phone's own timed-out write.
          throw error;
        }
        const matchedAttempt = matchingAttempts.find((attempt) =>
          serverSessionStrictlyMatchesAttempt(serverCopy, attempt)
        );
        if (!matchedAttempt) {
          // Changed somewhere else. Keep everything on the phone; the person
          // chooses which copy to keep when the workout is finished.
          throw error;
        }
        // Retain server-assigned IDs proved by the recovered write before
        // advancing the revision guard so later autosaves keep reusing them
        // for surviving sets even if the immediate retry fails without
        // committing.
        recordVerifiedServerSetIds(
          sessionId,
          runKey,
          serverCopy,
          matchedAttempt
        );
        // The "change" is this phone's own earlier save whose answer was
        // lost. Advance our baseline to the proven committed revision before
        // sending the retry so a second lost response on the retry PUT is
        // recorded at `serverRev` instead of the stale `baseRev`.
        if (serverRev != null) {
          sentBaseRevision = serverRev;
          priorMeta.notes = serverCopy.notes ?? null;
          priorMeta.description = serverCopy.description ?? null;
          priorMeta.entry_date = serverCopy.entry_date ?? undefined;
          priorMeta.finished_at = serverCopy.finished_at ?? null;
          priorMeta.activity_details = serverCopy.activity_details;
          unacknowledgedAutosaves = unacknowledgedAutosaves.filter(
            (attempt) =>
              !(
                attempt.sessionId === sessionId &&
                attempt.runKey === runKey &&
                attempt.baseRevision === baseRev
              )
          );
          if (hasWatchConflict && watchSaveConflict != null) {
            watchSaveConflict = {
              ...watchSaveConflict,
              baseRevision: serverRev,
            };
          }
          const preRetryState = useActiveWorkoutStore.getState();
          if (
            preRetryState.sessionId === sessionId &&
            activeWorkoutRunKey(preRetryState) === runKey
          ) {
            useActiveWorkoutStore.setState({ offlineBaseRevision: serverRev });
          }
        }
        // Reuse server-assigned IDs for sets proved by the recovered write so
        // the server updates them in place rather than deleting and recreating
        // them, while leaving IDs omitted for sets added after that write.
        const retryBody = applyVerifiedServerSetIds(
          updateBody,
          state.session,
          getVerifiedServerSetIds(sessionId, runKey)
        );
        attemptedUpdateBody = retryBody;
        // The retry still presents the revision just read, so a save from
        // another device that lands before it is refused again and kept for
        // the person to decide.
        putMayHaveCommitted = true;
        result = await updateWorkout(sessionId, {
          ...retryBody,
          ...(serverRev != null ? { revision: serverRev } : {}),
        });
        putMayHaveCommitted = false;
      }
    }
    unacknowledgedAutosaves = [];
    watchSaveConflict = null;
    let adopted = false;
    if (holdAdoption?.() === true) {
      heldResponse = {
        result,
        sentRevision,
        sentEntryIds,
        sentSetIds,
        sessionId,
        runKey,
      };
    } else {
      const preApplyState = useActiveWorkoutStore.getState();
      if (
        preApplyState.sessionId === sessionId &&
        activeWorkoutRunKey(preApplyState) === runKey
      ) {
        preApplyState.applyServerSession(
          result,
          sentRevision,
          sentEntryIds,
          sentSetIds
        );
        adopted = true;
      }
    }
    const postApplyState = useActiveWorkoutStore.getState();
    if (
      postApplyState.sessionId === sessionId &&
      activeWorkoutRunKey(postApplyState) === runKey
    ) {
      const hasPendingPostStampFinish =
        hasMatchingPendingPostStampFinish(postApplyState);
      if (
        hasPendingPostStampFinish &&
        (!adopted || postApplyState.hasUnsavedChanges)
      ) {
        // Keep the revision guard pinned at the server's committed revision
        // while deferred post-stamp edits remain dirty or held, so a follow-up
        // autosave cannot overwrite a remote change and clear the workout.
        const rawResultRev =
          result.revision != null ? Number(result.revision) : undefined;
        const validResultRev =
          rawResultRev != null &&
          Number.isInteger(rawResultRev) &&
          rawResultRev > 0
            ? rawResultRev
            : undefined;
        if (
          validResultRev != null &&
          postApplyState.offlineBaseRevision !== validResultRev
        ) {
          useActiveWorkoutStore.setState({
            offlineBaseRevision: validResultRev,
          });
        }
      } else if (postApplyState.offlineBaseRevision != null) {
        useActiveWorkoutStore.setState({ offlineBaseRevision: null });
      }
    }
    syncExerciseSessionInCache(queryClient, result);
    lastFailureWasServerAway = false;
    const after = useActiveWorkoutStore.getState();
    if (
      adopted &&
      !followUp &&
      after.hasUnsavedChanges &&
      after.sessionId === sessionId &&
      after.sessionRevision === sentRevision
    ) {
      // Nothing changed meanwhile, yet the reply left the store dirty: it
      // showed the server stores set starts, and this save was built before
      // that was known (#2840). No edit will come to trigger the autosave,
      // so send them now, once.
      return saveNow(queryClient, holdAdoption, true);
    }
    return 'saved';
  } catch (error) {
    // Losing the server while changing a session it already has: remember
    // the revision last seen, to be presented once it is back.
    lastFailureWasServerAway = serverMayBeDown(error);
    if (
      serverMayBeDown(error) &&
      putMayHaveCommitted &&
      attemptedUpdateBody != null
    ) {
      const current = useActiveWorkoutStore.getState();
      let effectiveBaseRev = sentBaseRevision;
      if (
        current.sessionId === sessionId &&
        activeWorkoutRunKey(current) === runKey &&
        current.pendingCreate == null &&
        current.offlineBaseRevision == null &&
        current.session?.revision != null
      ) {
        effectiveBaseRev = Number(current.session.revision);
        useActiveWorkoutStore.setState({
          offlineBaseRevision: current.session.revision,
        });
      } else if (
        current.sessionId === sessionId &&
        activeWorkoutRunKey(current) === runKey &&
        current.offlineBaseRevision != null
      ) {
        effectiveBaseRev = Number(current.offlineBaseRevision);
      }
      const nextAttempt: UnacknowledgedAutosaveAttempt = {
        sessionId,
        runKey,
        baseRevision: effectiveBaseRev,
        body: attemptedUpdateBody,
        sentEntryIds,
        sentSetIds,
        priorMeta,
      };
      const sameRun = unacknowledgedAutosaves.filter(
        (attempt) =>
          attempt.sessionId === sessionId &&
          attempt.runKey === runKey &&
          attempt.baseRevision === effectiveBaseRev
      );
      if (sameRun.length >= MAX_UNACKNOWLEDGED_ATTEMPTS) {
        unacknowledgedAutosaves = [
          sameRun[0]!,
          ...sameRun.slice(-(MAX_UNACKNOWLEDGED_ATTEMPTS - 2)),
          nextAttempt,
        ];
      } else {
        unacknowledgedAutosaves = [...sameRun, nextAttempt];
      }
    }
    const errorMessage = error instanceof Error ? error.message : String(error);

    const statusCode = error instanceof ApiError ? error.statusCode : undefined;

    const responseBody = error instanceof ApiError ? error.body : undefined;

    addLog('Active workout autosave failed', 'ERROR', [
      `sessionId: ${sessionId}`,
      `session source: ${sessionSource}`,
      `status: ${statusCode ?? 'unknown'}`,
      `server response: ${responseBody ?? errorMessage}`,
    ]);
    return 'failed';
  }
}

/**
 * Flush-if-dirty used before `clearWorkout()` from outside the active-workout
 * screen. Returns false when unsaved changes could not be saved, so callers
 * can confirm before discarding them. Invalidates date-keyed caches on
 * success — clearing the workout is a flush point.
 */
export async function flushActiveWorkoutBeforeClear(
  queryClient: QueryClient
): Promise<boolean> {
  const entryDate =
    useActiveWorkoutStore.getState().session?.entry_date ?? null;
  const outcome = await saveActiveWorkoutSession(queryClient);
  if (outcome === 'saved' && entryDate) {
    invalidateExerciseCache(queryClient, normalizeDate(entryDate));
  }
  return outcome !== 'failed';
}

/**
 * Save-as-you-log for the active workout screen. Debounces on the store's
 * `sessionRevision`, keeps a single request in flight (a revision landing
 * mid-save queues exactly one trailing save), and folds every response back
 * through `applyServerSession` so recreated ids re-attach to completion state.
 *
 * `editing` (a set cell is focused) keeps the response away from the
 * keyboard: saves still go out on the usual debounce, but a response landing
 * while editing is held and adopted once editing ends and the keyboard has
 * closed (or by the next save, a flush, or the app leaving the foreground,
 * whichever comes first). A response that lands while the app is not in the
 * foreground (iOS reports inactive before background) is never held. Local
 * edits are never touched by the hold: the store stays dirty until the held
 * response is adopted.
 *
 * Deliberately not `useCrudMutation`: that toasts on every failure, but
 * background retries must be silent — failures are logged, the store stays
 * dirty, and the user is told only at flush points (once per failure streak).
 * Date-keyed cache invalidation also happens only at flush, not per save.
 */
export function useActiveWorkoutAutosave(options?: { editing?: boolean }): {
  flush: () => Promise<boolean>;
} {
  const editing = options?.editing ?? false;
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sessionRevision = useActiveWorkoutStore((s) => s.sessionRevision);
  const hasUnsavedChanges = useActiveWorkoutStore((s) => s.hasUnsavedChanges);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef<Promise<boolean> | null>(null);
  const trailingRef = useRef(false);
  /** True once any save landed since the last date-cache invalidation. */
  const savedSinceInvalidateRef = useRef(false);
  /** Suppresses repeat flush-failure toasts until a save succeeds again. */
  const failureToastShownRef = useRef(false);
  /** `editing` for responses that land after the render that set it. */
  const editingRef = useRef(editing);
  /** The latest `runSave`, for the adoption that runs once editing ends. */
  const runSaveRef = useRef<() => Promise<boolean>>(async () => true);

  useEffect(() => {
    editingRef.current = editing;
    if (editing) return;
    // Editing ended: take in a response held meanwhile, after the keyboard
    // has finished closing so the re-render does not land mid-animation.
    return runAfterKeyboardSettles(() => {
      // A reply that leaves work unsent (a set start the save was built
      // without, #2840) changes neither the revision nor the dirty flag, so
      // the debounce would not run again: save it now. Edits made while
      // the reply was held moved the revision and have their own debounce.
      const sentRevision = heldResponse?.sentRevision;
      if (!adoptHeldServerSession()) return;
      const after = useActiveWorkoutStore.getState();
      if (after.hasUnsavedChanges && after.sessionRevision === sentRevision) {
        void runSaveRef.current();
      }
    }, 0);
  }, [editing]);

  // Leaving the screen mid-edit releases the hold too.
  useEffect(
    () => () => {
      editingRef.current = false;
      adoptHeldServerSession();
    },
    []
  );

  // So does leaving the foreground: the app may be killed in the background.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') adoptHeldServerSession();
    });
    return () => subscription.remove();
  }, []);

  const performSave = useCallback(async (): Promise<boolean> => {
    const outcome = await saveActiveWorkoutSession(queryClient, {
      holdAdoption: () =>
        editingRef.current && AppState.currentState === 'active',
    });
    if (outcome === 'saved') {
      savedSinceInvalidateRef.current = true;
      failureToastShownRef.current = false;
    }
    return outcome !== 'failed';
  }, [queryClient]);

  const runSave = useCallback((): Promise<boolean> => {
    const existing = inFlightRef.current;
    if (existing) {
      trailingRef.current = true;
      return existing;
    }
    const promise = (async () => {
      try {
        let ok = await performSave();
        while (trailingRef.current) {
          trailingRef.current = false;
          ok = await performSave();
        }
        return ok;
      } finally {
        inFlightRef.current = null;
      }
    })();
    inFlightRef.current = promise;
    return promise;
  }, [performSave]);

  useEffect(() => {
    runSaveRef.current = runSave;
  }, [runSave]);

  // Debounced background save: every revision bump restarts the timer.
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void runSave();
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => {
      if (timerRef.current != null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [sessionRevision, hasUnsavedChanges, runSave]);

  const flush = useCallback(async (): Promise<boolean> => {
    if (timerRef.current != null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const before = useActiveWorkoutStore.getState();
    const entryDate = before.session?.entry_date ?? null;
    const needsSave = before.hasUnsavedChanges || inFlightRef.current != null;
    let ok = needsSave ? await runSave() : true;
    // A flush is a sync point (leaving the screen, finishing): whatever the
    // server sent back is taken in now, even mid-edit.
    if (
      adoptHeldServerSession() &&
      ok &&
      useActiveWorkoutStore.getState().hasUnsavedChanges
    ) {
      // The held reply left something unsent (a set start the save was
      // built without, #2840): report success only once that is saved.
      ok = await runSave();
      adoptHeldServerSession();
    }

    if (ok) {
      if (savedSinceInvalidateRef.current && entryDate) {
        invalidateExerciseCache(queryClient, normalizeDate(entryDate));
        savedSinceInvalidateRef.current = false;
      }
    } else if (!failureToastShownRef.current) {
      failureToastShownRef.current = true;
      if (lastFailureWasServerAway) {
        Toast.show({
          type: 'info',
          text1: t('activeWorkoutAutosave.offlineTitle', {
            defaultValue: 'Saved on this phone',
          }),
          text2: t('activeWorkoutAutosave.offlineMessage', {
            defaultValue:
              'Your workout uploads when your server can be reached.',
          }),
        });
      } else {
        Toast.show({
          type: 'error',
          text1: t('activeWorkoutAutosave.failedTitle', {
            defaultValue: 'Workout not saved',
          }),
          text2: t('activeWorkoutAutosave.failedMessage', {
            defaultValue: 'Changes are kept on this device and will retry.',
          }),
        });
      }
    }
    return ok;
  }, [queryClient, runSave, t]);

  return { flush };
}
