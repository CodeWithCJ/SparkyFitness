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
  persistActiveWorkoutStoreNow,
  useActiveWorkoutStore,
  type ActiveWorkoutRunKey,
  type PersistedUnacknowledgedAutosave,
} from '../stores/activeWorkoutStore';
import { addLog } from '../services/LogService';
import {
  getActiveServerConfig,
  getActiveServerConfigId,
  proxyHeadersToRecord,
  type ServerConfig,
} from '../services/storage';
import { accountGeneration } from '../offline/accountGeneration';
import { normalizeDate } from '../utils/dateUtils';
import { runAfterKeyboardSettles } from '../utils/keyboardFocus';
import { wodScoreFormat } from '../utils/wodScore';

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
function maxPositiveRevision(...values: readonly unknown[]): number | null {
  let max: number | null = null;
  for (const value of values) {
    if (value == null) continue;
    const num = Number(value);
    if (Number.isInteger(num) && num > 0 && (max == null || num > max)) {
      max = num;
    }
  }
  return max;
}

const AUTOSAVE_MUTATION_RECEIPT_PROVIDER = 'SparkyFitnessMobile';
const AUTOSAVE_MUTATION_RECEIPT_DETAIL_TYPE =
  'autosave_mutation_receipt_raw_data';

interface UnacknowledgedAutosaveAttempt {
  attemptId?: string;
  mutationId?: string;
  guardedPut?: boolean;
  fromPersistedStorage?: boolean;
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
  baseRevision: number | null;
  body: UpdatePresetSessionRequest;
  sentEntryIds: string[];
  sentSetIds: string[][];
  sentEntrySwapGenerations?: Record<string, number>;
  priorMeta: {
    notes: string | null;
    description: string | null;
    entry_date: string | undefined;
    finished_at: string | null;
    activity_details: PresetSessionResponse['activity_details'];
  };
}

let autosaveAttemptCounter = 0;

function nextAutosaveAttemptId(): string {
  autosaveAttemptCounter += 1;
  return `put-${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${autosaveAttemptCounter}`;
}

function withAutosaveMutationReceipt(
  body: UpdatePresetSessionRequest,
  mutationId: string,
  baseRevision: number
): UpdatePresetSessionRequest {
  const existing = Array.isArray(body.activity_details)
    ? body.activity_details.filter(
        (detail) =>
          !(
            detail.provider_name === AUTOSAVE_MUTATION_RECEIPT_PROVIDER &&
            detail.detail_type === AUTOSAVE_MUTATION_RECEIPT_DETAIL_TYPE
          )
      )
    : [];
  return {
    ...body,
    activity_details: [
      ...existing,
      {
        provider_name: AUTOSAVE_MUTATION_RECEIPT_PROVIDER,
        detail_type: AUTOSAVE_MUTATION_RECEIPT_DETAIL_TYPE,
        detail_data: {
          mutation_id: mutationId,
          base_revision: baseRevision,
        },
      },
    ],
  };
}

function serverSessionHasAnyAutosaveMutationReceipt(
  serverCopy: PresetSessionResponse
): boolean {
  const details = serverCopy.activity_details;
  if (!Array.isArray(details) || details.length === 0) return false;
  return details.some(
    (detail) =>
      detail?.provider_name === AUTOSAVE_MUTATION_RECEIPT_PROVIDER &&
      detail?.detail_type === AUTOSAVE_MUTATION_RECEIPT_DETAIL_TYPE
  );
}

interface MatchedAutosaveMutationReceipt {
  committedRevision: number | null;
}

function capBarrierMutationId(
  sessionId: string,
  runKey: ActiveWorkoutRunKey,
  baseRevision: number
): string {
  return `autosave-cap-barrier-${sessionId}-${String(runKey)}-${baseRevision}`;
}

function serverCopyMatchesCapBarrier(
  serverCopy: PresetSessionResponse,
  sessionId: string,
  runKey: ActiveWorkoutRunKey,
  baseRevision: number
): boolean {
  const serverRev =
    serverCopy.revision != null ? Number(serverCopy.revision) : null;
  if (
    serverRev == null ||
    !Number.isInteger(serverRev) ||
    serverRev <= baseRevision
  ) {
    return false;
  }
  const receipt = findAutosaveMutationReceipt(
    serverCopy,
    capBarrierMutationId(sessionId, runKey, baseRevision),
    baseRevision
  );
  if (!receipt) return false;
  if (receipt.committedRevision != null) {
    return receipt.committedRevision === serverRev;
  }
  return serverRev === baseRevision + 1;
}

function findAutosaveMutationReceipt(
  serverCopy: PresetSessionResponse,
  mutationId: string,
  baseRevision: number
): MatchedAutosaveMutationReceipt | null {
  const details = serverCopy.activity_details;
  if (!Array.isArray(details) || details.length === 0) return null;
  for (const detail of details) {
    if (
      detail?.provider_name !== AUTOSAVE_MUTATION_RECEIPT_PROVIDER ||
      detail?.detail_type !== AUTOSAVE_MUTATION_RECEIPT_DETAIL_TYPE ||
      typeof detail.detail_data !== 'object' ||
      detail.detail_data == null
    ) {
      continue;
    }
    const data = detail.detail_data as Record<string, unknown>;
    if (
      data.mutation_id !== mutationId ||
      Number(data.base_revision) !== baseRevision
    ) {
      continue;
    }
    if (data.committed_revision !== undefined) {
      const rawCommitted =
        data.committed_revision != null ? Number(data.committed_revision) : NaN;
      if (!Number.isInteger(rawCommitted) || rawCommitted <= 0) {
        continue;
      }
      return { committedRevision: rawCommitted };
    }
    return { committedRevision: null };
  }
  return null;
}

function isTimeScoredWodDetail(record: Record<string, unknown>): boolean {
  const scoreType =
    typeof record.score_type === 'string' ? record.score_type : null;
  const wodFormat = wodScoreFormat(record);
  return scoreType === 'time' || (!scoreType && wodFormat === 'for_time');
}

function normalizeActivityDetailsForAttemptReuse<
  T extends {
    provider_name?: string;
    detail_type?: string;
    detail_data?: unknown;
  },
>(details: T[] | undefined): T[] | undefined {
  if (!Array.isArray(details)) return details;
  return details
    .filter(
      (detail) =>
        !(
          detail.provider_name === AUTOSAVE_MUTATION_RECEIPT_PROVIDER &&
          detail.detail_type === AUTOSAVE_MUTATION_RECEIPT_DETAIL_TYPE
        )
    )
    .map((detail) => {
      if (
        detail.detail_type === 'wod_score' &&
        typeof detail.detail_data === 'object' &&
        detail.detail_data != null &&
        'elapsed_seconds' in detail.detail_data &&
        !isTimeScoredWodDetail(detail.detail_data as Record<string, unknown>)
      ) {
        const rest = { ...(detail.detail_data as Record<string, unknown>) };
        delete rest.elapsed_seconds;
        return { ...detail, detail_data: rest };
      }
      return detail;
    });
}

function normalizeBodyForAttemptReuse(
  body: UpdatePresetSessionRequest
): UpdatePresetSessionRequest {
  if (!Array.isArray(body.activity_details)) return body;
  return {
    ...body,
    activity_details: normalizeActivityDetailsForAttemptReuse(
      body.activity_details
    ),
  };
}

function normalizePriorMetaForAttemptReuse(
  meta: UnacknowledgedAutosaveAttempt['priorMeta']
): UnacknowledgedAutosaveAttempt['priorMeta'] {
  return {
    ...meta,
    activity_details:
      normalizeActivityDetailsForAttemptReuse(meta.activity_details) ?? [],
  };
}

function stableJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJsonStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableJsonStringify(obj[k])}`)
    .join(',')}}`;
}

function findReusablePendingGuardedAttempt(
  attempts: readonly UnacknowledgedAutosaveAttempt[],
  params: {
    baseRevision: number;
    body: UpdatePresetSessionRequest;
    sentEntryIds: readonly string[];
    sentSetIds: readonly (readonly string[])[];
    sentEntrySwapGenerations?: Record<string, number>;
    priorMeta: UnacknowledgedAutosaveAttempt['priorMeta'];
  }
): UnacknowledgedAutosaveAttempt | null {
  const targetSwap = params.sentEntrySwapGenerations ?? {};
  const targetSwapKeys = Object.keys(targetSwap);
  const targetPriorMetaJson = stableJsonStringify(
    normalizePriorMetaForAttemptReuse(params.priorMeta)
  );
  for (let i = attempts.length - 1; i >= 0; i -= 1) {
    const candidate = attempts[i]!;
    if (
      candidate.guardedPut !== true ||
      candidate.attemptId == null ||
      candidate.mutationId == null ||
      candidate.attemptId !== candidate.mutationId ||
      candidate.baseRevision !== params.baseRevision
    ) {
      continue;
    }
    if (
      candidate.sentEntryIds.length !== params.sentEntryIds.length ||
      candidate.sentEntryIds.some((id, idx) => id !== params.sentEntryIds[idx])
    ) {
      continue;
    }
    if (
      candidate.sentSetIds.length !== params.sentSetIds.length ||
      candidate.sentSetIds.some(
        (ids, idx) =>
          ids.length !== params.sentSetIds[idx]!.length ||
          ids.some((id, setIdx) => id !== params.sentSetIds[idx]![setIdx])
      )
    ) {
      continue;
    }
    const candidateSwap = candidate.sentEntrySwapGenerations ?? {};
    const candidateSwapKeys = Object.keys(candidateSwap);
    if (
      candidateSwapKeys.length !== targetSwapKeys.length ||
      targetSwapKeys.some((k) => candidateSwap[k] !== targetSwap[k])
    ) {
      continue;
    }
    if (
      stableJsonStringify(
        normalizePriorMetaForAttemptReuse(candidate.priorMeta)
      ) !== targetPriorMetaJson
    ) {
      continue;
    }
    const expectedBody = normalizeBodyForAttemptReuse(
      withAutosaveMutationReceipt(
        params.body,
        candidate.mutationId,
        params.baseRevision
      )
    );
    const normalizedCandidateBody = normalizeBodyForAttemptReuse(
      candidate.body
    );
    if (
      stableJsonStringify(expectedBody) ===
      stableJsonStringify(normalizedCandidateBody)
    ) {
      return candidate;
    }
  }
  return null;
}

function appendStagedAttempt<
  T extends {
    attemptId?: string;
    sessionId: string;
    runKey: ActiveWorkoutRunKey;
    baseRevision: number | null;
  },
>(
  existing: readonly T[],
  nextAttempt: T,
  sessionId: string,
  runKey: ActiveWorkoutRunKey,
  baseRevision: number | null
): T[] {
  const sameRun = existing.filter(
    (attempt) =>
      attempt.sessionId === sessionId &&
      attempt.runKey === runKey &&
      attempt.baseRevision === baseRevision &&
      (nextAttempt.attemptId == null ||
        attempt.attemptId !== nextAttempt.attemptId)
  );
  return [...sameRun, nextAttempt];
}

function persistPendingGuardedAttempt(
  attempt: PersistedUnacknowledgedAutosave
): void {
  const live = useActiveWorkoutStore.getState();
  if (
    live.sessionId !== attempt.sessionId ||
    activeWorkoutRunKey(live) !== attempt.runKey ||
    !Array.isArray(live.pendingAutosaveAttempts)
  ) {
    return;
  }
  const next = appendStagedAttempt(
    live.pendingAutosaveAttempts,
    attempt,
    attempt.sessionId,
    attempt.runKey,
    attempt.baseRevision
  );
  useActiveWorkoutStore.setState({ pendingAutosaveAttempts: next });
}

function dropPersistedPendingAttempt(
  sessionId: string,
  runKey: ActiveWorkoutRunKey,
  attemptId: string | null
): void {
  if (!attemptId) return;
  const live = useActiveWorkoutStore.getState();
  if (
    live.sessionId !== sessionId ||
    activeWorkoutRunKey(live) !== runKey ||
    !Array.isArray(live.pendingAutosaveAttempts) ||
    live.pendingAutosaveAttempts.length === 0
  ) {
    return;
  }
  const filtered = live.pendingAutosaveAttempts.filter(
    (attempt) => attempt.attemptId !== attemptId
  );
  if (filtered.length !== live.pendingAutosaveAttempts.length) {
    useActiveWorkoutStore.setState({ pendingAutosaveAttempts: filtered });
  }
}

export async function stageGuardedPutAttempt(params: {
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
  baseRevision: number;
  body: UpdatePresetSessionRequest;
  sentEntryIds: string[];
  sentSetIds: string[][];
  sentEntrySwapGenerations?: Record<string, number>;
  priorMeta: PersistedUnacknowledgedAutosave['priorMeta'];
}): Promise<{
  attemptId: string;
  guardedBody: UpdatePresetSessionRequest;
  attempt: PersistedUnacknowledgedAutosave;
} | null> {
  const attemptId = nextAutosaveAttemptId();
  const guardedBody = withAutosaveMutationReceipt(
    params.body,
    attemptId,
    params.baseRevision
  );
  const attempt: PersistedUnacknowledgedAutosave = {
    attemptId,
    mutationId: attemptId,
    guardedPut: true,
    sessionId: params.sessionId,
    runKey: params.runKey,
    baseRevision: params.baseRevision,
    body: guardedBody,
    sentEntryIds: params.sentEntryIds,
    sentSetIds: params.sentSetIds,
    sentEntrySwapGenerations: params.sentEntrySwapGenerations,
    priorMeta: { ...params.priorMeta },
  };
  const live = useActiveWorkoutStore.getState();
  if (
    live.sessionId !== params.sessionId ||
    activeWorkoutRunKey(live) !== params.runKey ||
    !Array.isArray(live.pendingAutosaveAttempts)
  ) {
    return null;
  }
  const prevOfflineBase = live.offlineBaseRevision;
  const shouldPinOfflineBase =
    prevOfflineBase == null || Number(prevOfflineBase) < params.baseRevision;
  if (
    getMatchingUnacknowledgedAttempts(
      params.sessionId,
      params.runKey,
      params.baseRevision
    ).length >= HARD_MAX_UNACKNOWLEDGED_ATTEMPTS
  ) {
    if (shouldPinOfflineBase) {
      useActiveWorkoutStore.setState({
        offlineBaseRevision: params.baseRevision,
      });
    }
    return null;
  }
  const nextAttempts = appendStagedAttempt(
    live.pendingAutosaveAttempts,
    attempt,
    attempt.sessionId,
    attempt.runKey,
    attempt.baseRevision
  );
  useActiveWorkoutStore.setState({
    pendingAutosaveAttempts: nextAttempts,
    ...(shouldPinOfflineBase
      ? { offlineBaseRevision: params.baseRevision }
      : {}),
  });
  if (typeof persistActiveWorkoutStoreNow === 'function') {
    const persisted = await persistActiveWorkoutStoreNow();
    if (!persisted) {
      const rollbackState = useActiveWorkoutStore.getState();
      if (
        rollbackState.sessionId === params.sessionId &&
        activeWorkoutRunKey(rollbackState) === params.runKey &&
        Array.isArray(rollbackState.pendingAutosaveAttempts)
      ) {
        const filtered = rollbackState.pendingAutosaveAttempts.filter(
          (a) => a.attemptId !== attemptId
        );
        // Remove only the failed staging attempt while keeping the reviewed
        // `offlineBaseRevision` pinned so queued ordinary autosaves cannot fire
        // unguarded while storage is unavailable and retry guarded once storage
        // recovers.
        useActiveWorkoutStore.setState({
          pendingAutosaveAttempts: filtered,
        });
      }
      return null;
    }
  }
  return { attemptId, guardedBody, attempt };
}

export function dropGuardedPutAttempt(
  sessionId: string,
  runKey: ActiveWorkoutRunKey,
  attemptId: string | null
): void {
  if (!attemptId) return;
  dropPersistedPendingAttempt(sessionId, runKey, attemptId);
  unacknowledgedAutosaves = unacknowledgedAutosaves.filter(
    (attempt) =>
      !(
        attempt.sessionId === sessionId &&
        attempt.runKey === runKey &&
        attempt.attemptId === attemptId
      )
  );
}

export function recordUncertainGuardedPutAttempt(
  attempt: PersistedUnacknowledgedAutosave
): void {
  const inMemoryAttempt: UnacknowledgedAutosaveAttempt = {
    ...attempt,
    guardedPut: true,
    priorMeta: { ...attempt.priorMeta },
  };
  unacknowledgedAutosaves = appendStagedAttempt(
    unacknowledgedAutosaves,
    inMemoryAttempt,
    attempt.sessionId,
    attempt.runKey,
    attempt.baseRevision
  );
  const live = useActiveWorkoutStore.getState();
  if (
    live.sessionId === attempt.sessionId &&
    activeWorkoutRunKey(live) === attempt.runKey &&
    Array.isArray(live.pendingAutosaveAttempts)
  ) {
    const next = appendStagedAttempt(
      live.pendingAutosaveAttempts,
      {
        ...attempt,
        guardedPut: true,
        priorMeta: { ...attempt.priorMeta },
      },
      attempt.sessionId,
      attempt.runKey,
      attempt.baseRevision
    );
    useActiveWorkoutStore.setState({ pendingAutosaveAttempts: next });
  }
}

export function hasUnacknowledgedAutosaveAttempts(
  sessionId: string,
  runKey: ActiveWorkoutRunKey,
  baseRev: number
): boolean {
  return (
    getMatchingUnacknowledgedAttempts(sessionId, runKey, baseRev).length > 0
  );
}

export function matchUnacknowledgedAutosaveAttempt(
  serverCopy: PresetSessionResponse,
  sessionId: string,
  runKey: ActiveWorkoutRunKey,
  baseRev: number,
  options?: { requireReceipt?: boolean; requireSingleStep?: boolean }
): {
  matchedAttempt: UnacknowledgedAutosaveAttempt;
  verifiedSetIdMap: Map<string, number>;
} | null {
  const matchingAttempts = getMatchingUnacknowledgedAttempts(
    sessionId,
    runKey,
    baseRev
  );
  const matchedAttempt = matchingAttempts.find((attempt) =>
    serverSessionStrictlyMatchesAttempt(serverCopy, attempt, options)
  );
  if (!matchedAttempt) return null;
  return {
    matchedAttempt,
    verifiedSetIdMap: buildVerifiedServerSetIdMap(serverCopy, matchedAttempt),
  };
}

function getMatchingUnacknowledgedAttempts(
  sessionId: string,
  runKey: ActiveWorkoutRunKey,
  baseRev: number
): UnacknowledgedAutosaveAttempt[] {
  const seenAttemptIds = new Set<string>();
  const combined: UnacknowledgedAutosaveAttempt[] = [];
  const pushIfMatch = (
    attempt: UnacknowledgedAutosaveAttempt,
    fromPersistedStorage: boolean
  ): void => {
    if (
      attempt.sessionId !== sessionId ||
      attempt.runKey !== runKey ||
      attempt.baseRevision !== baseRev
    ) {
      return;
    }
    if (attempt.attemptId) {
      if (seenAttemptIds.has(attempt.attemptId)) return;
      seenAttemptIds.add(attempt.attemptId);
    }
    combined.push({ ...attempt, fromPersistedStorage });
  };
  for (const attempt of unacknowledgedAutosaves) {
    pushIfMatch(attempt, false);
  }
  const persisted = useActiveWorkoutStore.getState().pendingAutosaveAttempts;
  if (Array.isArray(persisted)) {
    for (const attempt of persisted) {
      pushIfMatch(attempt, true);
    }
  }
  return combined;
}

interface WatchSaveConflictState {
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
  baseRevision: number;
}

const MAX_UNACKNOWLEDGED_ATTEMPTS = 5;
const HARD_MAX_UNACKNOWLEDGED_ATTEMPTS = 20;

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
 * Temporary set keys (`${entryId}:${tempSetId}`) removed from the live session
 * during the current run so lost-response recovery never maps a deleted temp
 * set's server ID onto a replacement.
 */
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
            }
          }
        }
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

function sameExactOptionalNumber(
  a: number | string | null | undefined,
  b: number | string | null | undefined
): boolean {
  const left = a == null || a === '' ? null : Number(a);
  const right = b == null || b === '' ? null : Number(b);
  if (left === null || right === null) return left === right;
  if (!Number.isFinite(left) || !Number.isFinite(right)) {
    return Object.is(left, right);
  }
  return Math.abs(left - right) < 1e-6;
}

function sameOptionalInstant(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  if (a == null || b == null) return (a ?? null) === (b ?? null);
  return new Date(a).getTime() === new Date(b).getTime();
}

export function updatePayloadMatchesAttemptAtInputPrecision(
  liveBody: UpdatePresetSessionRequest,
  livePriorMeta: PersistedUnacknowledgedAutosave['priorMeta'],
  attemptBody: UpdatePresetSessionRequest,
  attemptPriorMeta: PersistedUnacknowledgedAutosave['priorMeta']
): boolean {
  if (
    (liveBody.name ?? null) !== (attemptBody.name ?? null) ||
    (liveBody.location ?? null) !== (attemptBody.location ?? null) ||
    (liveBody.gym_id ?? null) !== (attemptBody.gym_id ?? null) ||
    (livePriorMeta.notes ?? null) !== (attemptPriorMeta.notes ?? null) ||
    (livePriorMeta.description ?? null) !==
      (attemptPriorMeta.description ?? null) ||
    String(livePriorMeta.entry_date ?? '').slice(0, 10) !==
      String(attemptPriorMeta.entry_date ?? '').slice(0, 10) ||
    !sameOptionalInstant(
      livePriorMeta.finished_at,
      attemptPriorMeta.finished_at
    )
  ) {
    return false;
  }
  const liveWod =
    extractWodScoreData(liveBody.activity_details) ??
    extractWodScoreData(livePriorMeta.activity_details);
  const attemptWod =
    extractWodScoreData(attemptBody.activity_details) ??
    extractWodScoreData(attemptPriorMeta.activity_details);
  if (liveWod == null || attemptWod == null) {
    if (liveWod !== attemptWod) return false;
  } else if (
    (liveWod.workout_format ?? null) !== (attemptWod.workout_format ?? null) ||
    !sameExactOptionalNumber(
      asNumberish(liveWod.rounds_completed),
      asNumberish(attemptWod.rounds_completed)
    ) ||
    !sameExactOptionalNumber(
      asNumberish(liveWod.reps_completed),
      asNumberish(attemptWod.reps_completed)
    ) ||
    !sameExactOptionalNumber(
      asNumberish(liveWod.time_cap_seconds),
      asNumberish(attemptWod.time_cap_seconds)
    ) ||
    (liveWod.status ?? null) !== (attemptWod.status ?? null) ||
    (liveWod.scaling_notes ?? null) !== (attemptWod.scaling_notes ?? null)
  ) {
    return false;
  }
  const liveExercises = liveBody.exercises ?? [];
  const attemptExercises = attemptBody.exercises ?? [];
  if (liveExercises.length !== attemptExercises.length) return false;
  return liveExercises.every((liveEx, exIdx) => {
    const attemptEx = attemptExercises[exIdx]!;
    if (
      (liveEx.id ?? null) !== (attemptEx.id ?? null) ||
      (liveEx.exercise_id ?? null) !== (attemptEx.exercise_id ?? null) ||
      (liveEx.notes ?? null) !== (attemptEx.notes ?? null) ||
      (liveEx.superset_group ?? null) !== (attemptEx.superset_group ?? null) ||
      !sameExactOptionalNumber(
        liveEx.duration_minutes,
        attemptEx.duration_minutes
      ) ||
      normalizeEntryTime(liveEx.entry_time) !==
        normalizeEntryTime(attemptEx.entry_time)
    ) {
      return false;
    }
    const liveSets = liveEx.sets ?? [];
    const attemptSets = attemptEx.sets ?? [];
    if (liveSets.length !== attemptSets.length) return false;
    return liveSets.every((liveSet, setIdx) => {
      const attemptSet = attemptSets[setIdx]!;
      return (
        (liveSet.id ?? null) === (attemptSet.id ?? null) &&
        (liveSet.set_type ?? null) === (attemptSet.set_type ?? null) &&
        sameExactOptionalNumber(liveSet.reps, attemptSet.reps) &&
        sameExactOptionalNumber(liveSet.weight, attemptSet.weight) &&
        sameExactOptionalNumber(liveSet.duration, attemptSet.duration) &&
        sameExactOptionalNumber(liveSet.distance, attemptSet.distance) &&
        sameExactOptionalNumber(liveSet.rest_time, attemptSet.rest_time) &&
        sameExactOptionalNumber(liveSet.rpe, attemptSet.rpe) &&
        sameExactOptionalNumber(liveSet.rir, attemptSet.rir) &&
        (liveSet.notes ?? null) === (attemptSet.notes ?? null) &&
        Boolean(liveSet.is_pr) === Boolean(attemptSet.is_pr) &&
        sameOptionalInstant(liveSet.completed_at, attemptSet.completed_at) &&
        sameOptionalInstant(liveSet.started_at, attemptSet.started_at)
      );
    });
  });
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

function sameWodScoreData(
  stored: Record<string, unknown> | null,
  expected: Record<string, unknown> | null,
  options?: { ignoreElapsedSeconds?: boolean }
): boolean {
  if (stored == null || expected == null) return stored === expected;
  const canIgnoreElapsedSeconds =
    options?.ignoreElapsedSeconds === true &&
    !isTimeScoredWodDetail(stored) &&
    !isTimeScoredWodDetail(expected);
  return (
    (wodScoreFormat(stored) ?? null) === (wodScoreFormat(expected) ?? null) &&
    (stored.score_type ?? null) === (expected.score_type ?? null) &&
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
    (canIgnoreElapsedSeconds ||
      sameOptionalNumber(
        asNumberish(stored.elapsed_seconds),
        asNumberish(expected.elapsed_seconds)
      )) &&
    (stored.status ?? null) === (expected.status ?? null) &&
    (stored.scaling_notes ?? null) === (expected.scaling_notes ?? null)
  );
}

export function serverSessionStrictlyMatchesPayload(
  serverCopy: PresetSessionResponse,
  body: UpdatePresetSessionRequest,
  priorMeta: PersistedUnacknowledgedAutosave['priorMeta'],
  options?: { ignoreWodElapsedSeconds?: boolean }
): boolean {
  const sentExercises = body.exercises ?? [];
  if (
    !serverSessionMatchesSent(serverCopy, sentExercises, {
      name: body.name,
      location: body.location,
      gym_id: body.gym_id,
      notes: priorMeta.notes,
      description: priorMeta.description,
      entry_date: priorMeta.entry_date,
      finished_at: priorMeta.finished_at,
    })
  ) {
    return false;
  }
  const expectedWodScore =
    extractWodScoreData(body.activity_details) ??
    extractWodScoreData(priorMeta.activity_details);
  if (
    !sameWodScoreData(
      extractWodScoreData(serverCopy.activity_details),
      expectedWodScore,
      { ignoreElapsedSeconds: options?.ignoreWodElapsedSeconds }
    )
  ) {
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
      // When the timed-out request explicitly sent a server set ID, require
      // the server copy to still hold that exact row ID; a different ID means
      // another client replaced the set and retrying with the old ID would 400.
      if (sentSet.id != null && storedSet.id !== sentSet.id) {
        return false;
      }
      return (
        sameOptionalNumber(storedSet.rpe, sentSet.rpe) &&
        sameOptionalNumber(storedSet.rir, sentSet.rir) &&
        sameOptionalNumber(storedSet.rest_time, sentSet.rest_time) &&
        (sentSet.side === undefined ||
          (storedSet.side ?? null) === (sentSet.side ?? null)) &&
        (storedSet.notes ?? null) === (sentSet.notes ?? null) &&
        Boolean(storedSet.is_pr) === Boolean(sentSet.is_pr)
      );
    });
  });
}

function serverSessionStrictlyMatchesAttempt(
  serverCopy: PresetSessionResponse,
  attempt: UnacknowledgedAutosaveAttempt,
  options?: { requireReceipt?: boolean; requireSingleStep?: boolean }
): boolean {
  // Restored attempts from disk and guarded PUTs MUST prove commit via a
  // server-recorded mutation receipt. When the server stamps
  // `committed_revision`, require `committed_revision === serverRev` so a later
  // write that omitted `activity_details` cannot reuse an older receipt (while
  // still recovering an unguarded PUT that legitimately committed at
  // `serverRev > baseRevision`). Guarded PUTs (and legacy persisted records
  // without `guardedPut`, or callers setting `options.requireSingleStep`)
  // require `serverRev === baseRevision + 1`, and older servers that omit
  // `committed_revision` fail closed to `serverRev === baseRevision + 1`. An
  // in-memory unguarded PUT without any server receipt stays compatible with
  // servers/fixtures that omit it unless `options.requireReceipt` is true.
  const requiresMutationReceipt =
    options?.requireReceipt === true ||
    attempt.fromPersistedStorage === true ||
    attempt.guardedPut === true ||
    (attempt.mutationId != null &&
      serverSessionHasAnyAutosaveMutationReceipt(serverCopy));
  const serverRev =
    serverCopy.revision != null ? Number(serverCopy.revision) : null;
  if (options?.requireSingleStep === true) {
    if (
      attempt.baseRevision == null ||
      serverRev == null ||
      !Number.isInteger(serverRev) ||
      serverRev !== attempt.baseRevision + 1
    ) {
      return false;
    }
  }
  if (requiresMutationReceipt) {
    if (
      attempt.mutationId == null ||
      attempt.baseRevision == null ||
      serverRev == null ||
      !Number.isInteger(serverRev)
    ) {
      return false;
    }
    const matchedReceipt = findAutosaveMutationReceipt(
      serverCopy,
      attempt.mutationId,
      attempt.baseRevision
    );
    if (!matchedReceipt) {
      return false;
    }
    const requiresExactSingleStep =
      options?.requireSingleStep === true || attempt.guardedPut !== false;
    if (matchedReceipt.committedRevision != null) {
      if (matchedReceipt.committedRevision !== serverRev) {
        return false;
      }
      if (
        requiresExactSingleStep
          ? serverRev !== attempt.baseRevision + 1
          : serverRev <= attempt.baseRevision
      ) {
        return false;
      }
    } else if (serverRev !== attempt.baseRevision + 1) {
      return false;
    }
  }
  return serverSessionStrictlyMatchesPayload(
    serverCopy,
    attempt.body,
    attempt.priorMeta
  );
}

export function buildVerifiedServerSetIdMapFromSent(
  serverCopy: PresetSessionResponse,
  sentEntryIds: readonly string[],
  sentSetIds: readonly (readonly string[])[]
): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < sentEntryIds.length; i += 1) {
    const entryId = sentEntryIds[i]!;
    const sentSetIdsForEntry = sentSetIds[i];
    const serverExercise = serverCopy.exercises[i];
    if (
      !sentSetIdsForEntry ||
      !serverExercise ||
      String(serverExercise.id) !== String(entryId) ||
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
  return map;
}

function buildVerifiedServerSetIdMap(
  serverCopy: PresetSessionResponse,
  matchedAttempt: UnacknowledgedAutosaveAttempt
): Map<string, number> {
  return buildVerifiedServerSetIdMapFromSent(
    serverCopy,
    matchedAttempt.sentEntryIds,
    matchedAttempt.sentSetIds
  );
}

export function collectSwappedEntryIds(
  localSession: PresetSessionResponse | null | undefined,
  serverSession: PresetSessionResponse,
  localSwapGenerations?: Readonly<Record<string, number>>,
  sentSwapGenerations?: Readonly<Record<string, number>>
): Set<string> {
  const swapped = new Set<string>();
  if (!localSession) return swapped;
  const serverExerciseById = new Map(
    serverSession.exercises.map((ex) => [String(ex.id), ex.exercise_id])
  );
  for (const localEx of localSession.exercises) {
    const entryId = String(localEx.id);
    const serverExerciseId = serverExerciseById.get(entryId);
    const generationChanged =
      localSwapGenerations != null &&
      (localSwapGenerations[entryId] ?? 0) !==
        (sentSwapGenerations?.[entryId] ?? 0);
    if (
      (serverExerciseId != null && localEx.exercise_id !== serverExerciseId) ||
      generationChanged
    ) {
      swapped.add(entryId);
    }
  }
  return swapped;
}

function hasAnySwappedEntryGeneration(
  localSwapGenerations: Readonly<Record<string, number>> | undefined,
  sentSwapGenerations: Readonly<Record<string, number>> | undefined
): boolean {
  if (!localSwapGenerations || !sentSwapGenerations) return false;
  for (const entryId of Object.keys(localSwapGenerations)) {
    if (
      (localSwapGenerations[entryId] ?? 0) !==
      (sentSwapGenerations[entryId] ?? 0)
    ) {
      return true;
    }
  }
  return false;
}

function applyVerifiedServerSetIds(
  body: UpdatePresetSessionRequest,
  localSession: PresetSessionResponse,
  verifiedSetIdMap: ReadonlyMap<string, number>
): UpdatePresetSessionRequest {
  if (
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
  sentEntrySwapGenerations: Record<string, number>;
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
  if (
    hasAnySwappedEntryGeneration(
      state.exerciseSwapGenerations,
      held.sentEntrySwapGenerations
    )
  ) {
    state.applyServerSession(
      held.result,
      held.sentRevision,
      held.sentEntryIds,
      held.sentSetIds,
      held.sentEntrySwapGenerations
    );
  } else {
    state.applyServerSession(
      held.result,
      held.sentRevision,
      held.sentEntryIds,
      held.sentSetIds
    );
  }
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
let lastFailureWasConflict = false;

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
  const live = useActiveWorkoutStore.getState();
  if (
    live.sessionId === sessionId &&
    activeWorkoutRunKey(live) === runKey &&
    live.watchSaveConflictBaseRevision !== baseRevision
  ) {
    useActiveWorkoutStore.setState({
      watchSaveConflictBaseRevision: baseRevision,
    });
  }
}

/**
 * Clears watch-conflict and stale unacknowledged autosave state once a
 * serialized watch write confirms a new server revision for `sessionId`.
 */
export function clearWatchSaveConflictState(sessionId: string): void {
  if (watchSaveConflict?.sessionId === sessionId) {
    watchSaveConflict = null;
  }
  if (pendingConfirmedUnguardedCommit?.sessionId === sessionId) {
    pendingConfirmedUnguardedCommit = null;
  }
  unacknowledgedAutosaves = unacknowledgedAutosaves.filter(
    (attempt) => attempt.sessionId !== sessionId
  );
  const live = useActiveWorkoutStore.getState();
  if (
    live.sessionId === sessionId &&
    ((Array.isArray(live.pendingAutosaveAttempts) &&
      live.pendingAutosaveAttempts.length > 0) ||
      live.watchSaveConflictBaseRevision != null)
  ) {
    useActiveWorkoutStore.setState({
      pendingAutosaveAttempts: [],
      watchSaveConflictBaseRevision: null,
    });
  }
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

type PinnedAutosaveServer = {
  config: ServerConfig | undefined;
  configId: string | null;
  accountGen: number;
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
  allowUnguarded?: boolean;
};

type PendingConfirmedUnguardedCommit = {
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
  pinnedServer: PinnedAutosaveServer;
  result: PresetSessionResponse;
  sentRevision: number;
  sentEntryIds: string[];
  sentSetIds: string[][];
  sentEntrySwapGenerations: Record<string, number>;
  needsDurablePersist?: boolean;
};

let pendingConfirmedUnguardedCommit: PendingConfirmedUnguardedCommit | null =
  null;

function samePinnedServerSnapshot(
  a: Pick<PinnedAutosaveServer, 'config' | 'configId' | 'accountGen'>,
  b: Pick<PinnedAutosaveServer, 'config' | 'configId' | 'accountGen'>
): boolean {
  if (a.accountGen !== b.accountGen) return false;
  const idA = a.config?.id ?? a.configId;
  const idB = b.config?.id ?? b.configId;
  if (idA !== idB) return false;
  if (a.config != null && b.config != null) {
    return samePinnedServerConfig(a.config, b.config);
  }
  return a.config == null && b.config == null;
}

function sameEffectiveProxyHeaders(
  a: ServerConfig['proxyHeaders'],
  b: ServerConfig['proxyHeaders']
): boolean {
  const recA = proxyHeadersToRecord(a);
  const recB = proxyHeadersToRecord(b);
  const keysA = Object.keys(recA);
  const keysB = Object.keys(recB);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => recA[key] === recB[key]);
}

export function samePinnedServerConfig(
  a: ServerConfig,
  b: ServerConfig
): boolean {
  return (
    a.id === b.id &&
    a.url === b.url &&
    a.apiKey === b.apiKey &&
    (a.authType ?? 'apiKey') === (b.authType ?? 'apiKey') &&
    (a.sessionToken ?? null) === (b.sessionToken ?? null) &&
    sameEffectiveProxyHeaders(a.proxyHeaders, b.proxyHeaders)
  );
}

async function capturePinnedServerSnapshot(): Promise<
  | {
      status: 'ok';
      config: ServerConfig | undefined;
      configId: string | null;
      accountGen: number;
    }
  | { status: 'failed' }
> {
  const capturedGen = accountGeneration();
  try {
    const activeConfig = await getActiveServerConfig();
    if (accountGeneration() !== capturedGen) {
      return { status: 'failed' };
    }
    if (activeConfig != null) {
      return {
        status: 'ok',
        config: activeConfig,
        configId: activeConfig.id,
        accountGen: capturedGen,
      };
    }
    const activeId = await getActiveServerConfigId();
    if (accountGeneration() !== capturedGen || activeId != null) {
      return { status: 'failed' };
    }
    return {
      status: 'ok',
      config: undefined,
      configId: null,
      accountGen: capturedGen,
    };
  } catch {
    return { status: 'failed' };
  }
}

async function verifyPinnedServerSnapshot(
  pinned: Pick<PinnedAutosaveServer, 'config' | 'configId' | 'accountGen'>
): Promise<'ok' | 'mismatch' | 'unavailable'> {
  if (accountGeneration() !== pinned.accountGen) {
    return 'mismatch';
  }
  if (pinned.config == null && pinned.configId == null) {
    try {
      const activeId = await getActiveServerConfigId();
      if (accountGeneration() !== pinned.accountGen) {
        return 'mismatch';
      }
      return activeId == null ? 'ok' : 'mismatch';
    } catch {
      return 'unavailable';
    }
  }
  const expectedId = pinned.config?.id ?? pinned.configId!;
  try {
    const activeConfig = await getActiveServerConfig();
    if (accountGeneration() !== pinned.accountGen) {
      return 'mismatch';
    }
    if (activeConfig != null) {
      if (activeConfig.id !== expectedId) return 'mismatch';
      if (
        pinned.config != null &&
        !samePinnedServerConfig(activeConfig, pinned.config)
      ) {
        return 'mismatch';
      }
      return 'ok';
    }
    const activeId = await getActiveServerConfigId();
    if (accountGeneration() !== pinned.accountGen) {
      return 'mismatch';
    }
    if (activeId == null || activeId !== expectedId) return 'mismatch';
    return pinned.config == null ? 'ok' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

async function saveNow(
  queryClient: QueryClient,
  holdAdoption?: () => boolean,
  followUp = false,
  requiredPinnedServer?: PinnedAutosaveServer
): Promise<ActiveWorkoutSaveOutcome> {
  // A held response carries the ids the server assigned to new sets; a payload
  // built without them would make the server insert those sets again.
  adoptHeldServerSession();
  const state = useActiveWorkoutStore.getState();
  if (
    pendingConfirmedUnguardedCommit != null &&
    (state.sessionId !== pendingConfirmedUnguardedCommit.sessionId ||
      activeWorkoutRunKey(state) !== pendingConfirmedUnguardedCommit.runKey)
  ) {
    pendingConfirmedUnguardedCommit = null;
  }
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

  let sentRevision = state.sessionRevision;
  // Entry-id order at send time: applyServerSession compares it against the
  // local session so a mid-flight reorder/delete can't be grafted positionally.
  let sentEntryIds = state.session.exercises.map((e) => e.id);
  // Set-id order at send time. A warm-up insert changes both the count and
  // the order, which a positional id graft would assign to the wrong sets.
  let sentSetIds = state.session.exercises.map((e) =>
    e.sets.map((s) => String(s.id))
  );
  let sentEntrySwapGenerations: Record<string, number> = {
    ...(state.exerciseSwapGenerations ?? {}),
  };
  // Captured before the request: the user may end or swap the session while
  // it is in flight, so the failure log must describe the session that was
  // being saved, not whatever the store holds at catch time.
  const sessionId = state.sessionId;
  const runKey = activeWorkoutRunKey(state);
  if (
    requiredPinnedServer != null &&
    (sessionId !== requiredPinnedServer.sessionId ||
      runKey !== requiredPinnedServer.runKey)
  ) {
    return 'clean';
  }
  const sessionSource = state.session.source ?? 'unknown';
  const priorMeta: UnacknowledgedAutosaveAttempt['priorMeta'] = {
    notes: state.session.notes ?? null,
    description: state.session.description ?? null,
    entry_date: state.session.entry_date ?? undefined,
    finished_at: state.session.finished_at ?? null,
    activity_details: state.session.activity_details,
  };
  const pendingAttemptBaseRev = Array.isArray(state.pendingAutosaveAttempts)
    ? maxPositiveRevision(
        ...state.pendingAutosaveAttempts
          .filter(
            (attempt) =>
              attempt.sessionId === sessionId && attempt.runKey === runKey
          )
          .map((attempt) => attempt.baseRevision)
      )
    : null;
  const effectiveGuardBaseRev =
    state.offlineBaseRevision != null
      ? Number(state.offlineBaseRevision)
      : pendingAttemptBaseRev;
  let sentBaseRevision =
    effectiveGuardBaseRev != null
      ? effectiveGuardBaseRev
      : maxPositiveRevision(
          state.session.revision,
          state.acknowledgedServerRevision
        );
  let attemptedUpdateBody: UpdatePresetSessionRequest | null = null;
  let putMayHaveCommitted = false;
  let inFlightPersistedAttemptId: string | null = null;
  let inFlightMutationId: string | null = null;
  let inFlightWasGuardedPut = false;
  let reconciledConfirmedUnguardedCommit = false;
  let effectiveFollowUpPin: PinnedAutosaveServer | undefined =
    requiredPinnedServer;
  try {
    lastFailureWasConflict = false;
    let result!: PresetSessionResponse;
    const pendingCommit = pendingConfirmedUnguardedCommit;
    if (
      pendingCommit != null &&
      pendingCommit.sessionId === sessionId &&
      pendingCommit.runKey === runKey
    ) {
      if (
        requiredPinnedServer != null &&
        !samePinnedServerSnapshot(
          requiredPinnedServer,
          pendingCommit.pinnedServer
        )
      ) {
        // Keep `pendingConfirmedUnguardedCommit` bound to its originating
        // server/account across retries so a follow-up Clear while the other
        // server stays active cannot send this workout body to it.
        lastFailureWasServerAway = false;
        return 'failed';
      }
      const pendingCommitConfigStatus = await verifyPinnedServerSnapshot(
        pendingCommit.pinnedServer
      );
      const postVerifyState = useActiveWorkoutStore.getState();
      if (
        postVerifyState.sessionId !== sessionId ||
        activeWorkoutRunKey(postVerifyState) !== runKey
      ) {
        pendingConfirmedUnguardedCommit = null;
        return 'clean';
      }
      if (pendingCommitConfigStatus !== 'ok') {
        lastFailureWasServerAway = false;
        return 'failed';
      }
      if (
        pendingCommit.needsDurablePersist &&
        typeof persistActiveWorkoutStoreNow === 'function'
      ) {
        const durablePersisted = await persistActiveWorkoutStoreNow();
        const postDurableState = useActiveWorkoutStore.getState();
        if (
          postDurableState.sessionId !== sessionId ||
          activeWorkoutRunKey(postDurableState) !== runKey
        ) {
          pendingConfirmedUnguardedCommit = null;
          return 'clean';
        }
        if (!durablePersisted) {
          addLog(
            `Active workout autosave retry failed to durably persist recovery snapshot for session ${sessionId}`,
            'WARNING'
          );
          lastFailureWasServerAway = false;
          return 'failed';
        }
        pendingCommit.needsDurablePersist = false;
        const postDurableConfigStatus = await verifyPinnedServerSnapshot(
          pendingCommit.pinnedServer
        );
        const postDurableRecheckState = useActiveWorkoutStore.getState();
        if (
          postDurableRecheckState.sessionId !== sessionId ||
          activeWorkoutRunKey(postDurableRecheckState) !== runKey
        ) {
          pendingConfirmedUnguardedCommit = null;
          return 'clean';
        }
        if (postDurableConfigStatus !== 'ok') {
          lastFailureWasServerAway = false;
          return 'failed';
        }
      }
      pendingConfirmedUnguardedCommit = null;
      reconciledConfirmedUnguardedCommit = true;
      result = pendingCommit.result;
      sentRevision = pendingCommit.sentRevision;
      sentEntryIds = pendingCommit.sentEntryIds;
      sentSetIds = pendingCommit.sentSetIds;
      sentEntrySwapGenerations = pendingCommit.sentEntrySwapGenerations;
      inFlightWasGuardedPut = true;
      effectiveFollowUpPin = pendingCommit.pinnedServer;
    }

    if (!reconciledConfirmedUnguardedCommit && state.pendingCreate != null) {
      if (requiredPinnedServer != null) {
        const preCreateConfigStatus =
          await verifyPinnedServerSnapshot(requiredPinnedServer);
        const preCreateState = useActiveWorkoutStore.getState();
        if (
          preCreateState.sessionId !== sessionId ||
          activeWorkoutRunKey(preCreateState) !== runKey
        ) {
          return 'clean';
        }
        if (preCreateConfigStatus !== 'ok') {
          lastFailureWasServerAway = false;
          return 'failed';
        }
      }
      // The server does not have this session yet: create it, carrying the
      // session id this phone minted, so a repeat cannot make a second one.
      const createBody = buildActiveWorkoutCreateBody({
        ...state,
        session: state.session,
      });
      // Remembered so a discard knows the server may hold this session.
      useActiveWorkoutStore.setState({ createAttempted: true });
      await (requiredPinnedServer?.config != null
        ? createWorkout(createBody!, {
            serverConfig: requiredPinnedServer.config,
          })
        : createWorkout(createBody!));
      const afterCreate = useActiveWorkoutStore.getState();
      if (
        afterCreate.sessionId !== sessionId ||
        activeWorkoutRunKey(afterCreate) !== runKey
      ) {
        // The workout was ended or swapped while the create was in flight.
        return 'saved';
      }
      if (requiredPinnedServer != null) {
        const postCreateConfigStatus =
          await verifyPinnedServerSnapshot(requiredPinnedServer);
        const postCreateState = useActiveWorkoutStore.getState();
        if (
          postCreateState.sessionId !== sessionId ||
          activeWorkoutRunKey(postCreateState) !== runKey
        ) {
          return 'saved';
        }
        if (postCreateConfigStatus !== 'ok') {
          lastFailureWasServerAway = false;
          return 'failed';
        }
      }
      useActiveWorkoutStore.setState({ pendingCreate: null });
      // The create's answer is not taken as the current workout. An earlier
      // create may have reached the server with its answer lost, in which
      // case this one came back with that older stored copy, and sets logged
      // since would be rolled back on screen. The store is still dirty, so
      // an ordinary update follows at once: it sends the sets as they stand
      // and its answer brings the ids the server assigned.
      return saveNow(queryClient, holdAdoption, false, requiredPinnedServer);
    }

    if (!reconciledConfirmedUnguardedCommit) {
      let updateBody = buildActiveWorkoutUpdateBody({
        ...state,
        session: state.session,
      });
      attemptedUpdateBody = updateBody;
      if (effectiveGuardBaseRev == null) {
        if (
          requiredPinnedServer != null &&
          requiredPinnedServer.allowUnguarded !== true
        ) {
          lastFailureWasServerAway = false;
          return 'failed';
        }
        if (requiredPinnedServer != null) {
          const preUnguardedConfigStatus =
            await verifyPinnedServerSnapshot(requiredPinnedServer);
          const preUnguardedState = useActiveWorkoutStore.getState();
          if (
            preUnguardedState.sessionId !== sessionId ||
            activeWorkoutRunKey(preUnguardedState) !== runKey
          ) {
            return 'clean';
          }
          if (preUnguardedConfigStatus !== 'ok') {
            lastFailureWasServerAway = false;
            return 'failed';
          }
        }
        const validSessionRev = maxPositiveRevision(
          state.session.revision,
          state.acknowledgedServerRevision
        );
        let firstPutBody = updateBody;
        if (validSessionRev != null) {
          const firstAttemptId = nextAutosaveAttemptId();
          firstPutBody = withAutosaveMutationReceipt(
            updateBody,
            firstAttemptId,
            validSessionRev
          );
          attemptedUpdateBody = firstPutBody;
          inFlightPersistedAttemptId = firstAttemptId;
          inFlightMutationId = firstAttemptId;
          if (requiredPinnedServer != null) {
            persistPendingGuardedAttempt({
              attemptId: firstAttemptId,
              mutationId: firstAttemptId,
              guardedPut: false,
              sessionId,
              runKey,
              baseRevision: validSessionRev,
              body: firstPutBody,
              sentEntryIds,
              sentSetIds,
              sentEntrySwapGenerations,
              priorMeta: { ...priorMeta },
            });
            if (typeof persistActiveWorkoutStoreNow === 'function') {
              const stagedPersisted = await persistActiveWorkoutStoreNow();
              if (!stagedPersisted) {
                dropPersistedPendingAttempt(sessionId, runKey, firstAttemptId);
                inFlightPersistedAttemptId = null;
                inFlightMutationId = null;
                lastFailureWasServerAway = false;
                return 'failed';
              }
              const postStageConfigStatus =
                await verifyPinnedServerSnapshot(requiredPinnedServer);
              const postStageState = useActiveWorkoutStore.getState();
              if (
                postStageState.sessionId !== sessionId ||
                activeWorkoutRunKey(postStageState) !== runKey
              ) {
                dropPersistedPendingAttempt(sessionId, runKey, firstAttemptId);
                inFlightPersistedAttemptId = null;
                inFlightMutationId = null;
                return 'clean';
              }
              if (postStageConfigStatus !== 'ok') {
                dropPersistedPendingAttempt(sessionId, runKey, firstAttemptId);
                inFlightPersistedAttemptId = null;
                inFlightMutationId = null;
                lastFailureWasServerAway = false;
                return 'failed';
              }
            }
          }
        }
        inFlightWasGuardedPut = false;
        putMayHaveCommitted = true;
        result =
          requiredPinnedServer?.config != null
            ? await updateWorkout(
                sessionId,
                firstPutBody,
                requiredPinnedServer.config
              )
            : await updateWorkout(sessionId, firstPutBody);
        putMayHaveCommitted = false;
        if (requiredPinnedServer != null) {
          const postUnguardedConfigStatus =
            await verifyPinnedServerSnapshot(requiredPinnedServer);
          const postUnguardedState = useActiveWorkoutStore.getState();
          if (
            postUnguardedState.sessionId === sessionId &&
            activeWorkoutRunKey(postUnguardedState) === runKey &&
            postUnguardedConfigStatus !== 'ok'
          ) {
            if (postUnguardedConfigStatus === 'unavailable') {
              // The PUT already committed on the pinned server; retain run- and
              // server-bound commit evidence so retry verifies the original
              // config and reconciles without replaying an unguarded PUT over
              // concurrent remote edits. Also pin revision guard + persisted
              // receipt evidence (or atomically persist verified server set IDs
              // alongside the new revision guard when there was no base
              // revision / receipt) so a cold restart never drops server set IDs.
              const committedRev = maxPositiveRevision(result.revision);
              const guardPinRev = validSessionRev ?? committedRev;
              let pendingCommitSentSetIds = sentSetIds;
              if (
                validSessionRev != null &&
                inFlightMutationId != null &&
                attemptedUpdateBody != null
              ) {
                const attemptId =
                  inFlightPersistedAttemptId ?? inFlightMutationId;
                const unavailAttempt: UnacknowledgedAutosaveAttempt = {
                  attemptId,
                  mutationId: inFlightMutationId,
                  guardedPut: false,
                  sessionId,
                  runKey,
                  baseRevision: validSessionRev,
                  body: attemptedUpdateBody,
                  sentEntryIds,
                  sentSetIds,
                  sentEntrySwapGenerations,
                  priorMeta: { ...priorMeta },
                };
                unacknowledgedAutosaves = appendStagedAttempt(
                  unacknowledgedAutosaves,
                  unavailAttempt,
                  sessionId,
                  runKey,
                  validSessionRev
                );
                const persistedNext = Array.isArray(
                  postUnguardedState.pendingAutosaveAttempts
                )
                  ? appendStagedAttempt(
                      postUnguardedState.pendingAutosaveAttempts,
                      {
                        attemptId,
                        mutationId: inFlightMutationId,
                        guardedPut: false,
                        sessionId,
                        runKey,
                        baseRevision: validSessionRev,
                        body: attemptedUpdateBody,
                        sentEntryIds,
                        sentSetIds,
                        sentEntrySwapGenerations,
                        priorMeta: { ...priorMeta },
                      },
                      sessionId,
                      runKey,
                      validSessionRev
                    )
                  : undefined;
                useActiveWorkoutStore.setState({
                  ...(postUnguardedState.offlineBaseRevision == null
                    ? { offlineBaseRevision: validSessionRev }
                    : {}),
                  ...(persistedNext != null
                    ? { pendingAutosaveAttempts: persistedNext }
                    : {}),
                });
              } else if (guardPinRev != null) {
                const returnedSetIdMap = buildVerifiedServerSetIdMapFromSent(
                  result,
                  sentEntryIds,
                  sentSetIds
                );
                const swappedEntryIds =
                  returnedSetIdMap.size > 0
                    ? collectSwappedEntryIds(
                        postUnguardedState.session,
                        result,
                        postUnguardedState.exerciseSwapGenerations,
                        sentEntrySwapGenerations
                      )
                    : undefined;
                if (returnedSetIdMap.size > 0) {
                  pendingCommitSentSetIds = sentSetIds.map((ids, exIndex) => {
                    const entryId = sentEntryIds[exIndex]!;
                    if (swappedEntryIds?.has(entryId)) return ids;
                    return ids.map((id) => {
                      const mapped = returnedSetIdMap.get(`${entryId}:${id}`);
                      return mapped != null ? String(mapped) : id;
                    });
                  });
                }
                if (
                  typeof postUnguardedState.adoptVerifiedServerSetIds ===
                  'function'
                ) {
                  postUnguardedState.adoptVerifiedServerSetIds(
                    sessionId,
                    runKey,
                    returnedSetIdMap,
                    {
                      ...(postUnguardedState.offlineBaseRevision == null
                        ? { nextOfflineBaseRevision: guardPinRev }
                        : {}),
                      nextAcknowledgedServerRevision: guardPinRev,
                      ...(swappedEntryIds && swappedEntryIds.size > 0
                        ? { swappedEntryIds }
                        : {}),
                    }
                  );
                } else if (postUnguardedState.offlineBaseRevision == null) {
                  useActiveWorkoutStore.setState({
                    offlineBaseRevision: guardPinRev,
                    acknowledgedServerRevision: guardPinRev,
                  });
                }
              }
              let durabilityPersisted = true;
              if (typeof persistActiveWorkoutStoreNow === 'function') {
                durabilityPersisted = await persistActiveWorkoutStoreNow({
                  retryIfDirty: false,
                });
                const postPersistState = useActiveWorkoutStore.getState();
                if (
                  !durabilityPersisted &&
                  postPersistState.sessionId === sessionId &&
                  activeWorkoutRunKey(postPersistState) === runKey
                ) {
                  durabilityPersisted = await persistActiveWorkoutStoreNow();
                }
                if (!durabilityPersisted) {
                  addLog(
                    `Active workout autosave failed to durably persist post-PUT recovery snapshot for session ${sessionId}`,
                    'WARNING'
                  );
                }
              }
              pendingConfirmedUnguardedCommit = {
                sessionId,
                runKey,
                pinnedServer: requiredPinnedServer,
                result,
                sentRevision,
                sentEntryIds,
                sentSetIds: pendingCommitSentSetIds,
                sentEntrySwapGenerations,
                needsDurablePersist: !durabilityPersisted,
              };
            } else {
              dropPersistedPendingAttempt(
                sessionId,
                runKey,
                inFlightPersistedAttemptId
              );
              inFlightPersistedAttemptId = null;
              inFlightMutationId = null;
            }
            lastFailureWasServerAway = false;
            return 'failed';
          }
        }
      } else {
        // First save after a stretch without the server (or while unacknowledged
        // persisted attempts remain): present the revision last seen so a change
        // made elsewhere meanwhile is noticed.
        let savedLiveSession = state.session;
        const initialBaseRev = effectiveGuardBaseRev;
        const priorMatchingAttempts = getMatchingUnacknowledgedAttempts(
          sessionId,
          runKey,
          initialBaseRev
        );
        const capturedServer = await capturePinnedServerSnapshot();
        if (capturedServer.status !== 'ok') {
          lastFailureWasServerAway = false;
          return 'failed';
        }
        let pinnedServerConfig: ServerConfig | undefined =
          capturedServer.config;
        let pinnedServerConfigId: string | null = capturedServer.configId;
        const pinnedAccountGen =
          requiredPinnedServer?.accountGen ?? capturedServer.accountGen;
        const postPinState = useActiveWorkoutStore.getState();
        if (
          postPinState.sessionId !== sessionId ||
          activeWorkoutRunKey(postPinState) !== runKey
        ) {
          return 'clean';
        }
        if (requiredPinnedServer != null) {
          const expectedId =
            requiredPinnedServer.config?.id ?? requiredPinnedServer.configId;
          const currentId = pinnedServerConfig?.id ?? pinnedServerConfigId;
          if (
            capturedServer.accountGen !== requiredPinnedServer.accountGen ||
            expectedId !== currentId ||
            (requiredPinnedServer.config != null &&
              (pinnedServerConfig == null ||
                !samePinnedServerConfig(
                  pinnedServerConfig,
                  requiredPinnedServer.config
                )))
          ) {
            lastFailureWasServerAway = false;
            return 'failed';
          }
          if (requiredPinnedServer.config != null) {
            pinnedServerConfig = requiredPinnedServer.config;
            pinnedServerConfigId = requiredPinnedServer.config.id;
          }
        }
        effectiveFollowUpPin = {
          config: pinnedServerConfig,
          configId: pinnedServerConfigId,
          accountGen: pinnedAccountGen,
          sessionId,
          runKey,
          allowUnguarded: requiredPinnedServer?.allowUnguarded ?? true,
        };
        const checkPinnedServerConfig = (): Promise<
          'ok' | 'mismatch' | 'unavailable'
        > =>
          verifyPinnedServerSnapshot({
            config: pinnedServerConfig,
            configId: pinnedServerConfigId,
            accountGen: pinnedAccountGen,
          });
        const callGuardedGetWorkout = (): Promise<PresetSessionResponse> =>
          pinnedServerConfig != null
            ? getWorkout(sessionId, pinnedServerConfig)
            : getWorkout(sessionId);
        const callGuardedUpdateWorkout = (
          body: UpdatePresetSessionRequest
        ): Promise<PresetSessionResponse> =>
          pinnedServerConfig != null
            ? updateWorkout(sessionId, body, pinnedServerConfig)
            : updateWorkout(sessionId, body);
        const recoverAndRetryFromServerCopy = async (
          serverCopy: PresetSessionResponse,
          baseRev: number,
          matchingAttempts: UnacknowledgedAutosaveAttempt[]
        ): Promise<
          | { status: 'recovered'; saved: PresetSessionResponse }
          | { status: 'not_matched' }
          | { status: 'aborted_clean' }
          | { status: 'aborted_failed' }
        > => {
          const recoverConfigStatus = await checkPinnedServerConfig();
          const conflictCheckState = useActiveWorkoutStore.getState();
          if (
            conflictCheckState.sessionId !== sessionId ||
            activeWorkoutRunKey(conflictCheckState) !== runKey
          ) {
            return { status: 'aborted_clean' };
          }
          if (recoverConfigStatus !== 'ok') {
            lastFailureWasServerAway = false;
            return { status: 'aborted_failed' };
          }
          const persistedConflictBaseRev =
            conflictCheckState.watchSaveConflictBaseRevision;
          const hasWatchConflict =
            (watchSaveConflict != null &&
              watchSaveConflict.sessionId === sessionId &&
              watchSaveConflict.runKey === runKey &&
              watchSaveConflict.baseRevision === baseRev) ||
            (persistedConflictBaseRev != null &&
              Number(persistedConflictBaseRev) === baseRev);
          const serverRev =
            serverCopy.revision != null ? Number(serverCopy.revision) : null;
          if (
            hasWatchConflict &&
            (serverRev == null || serverRev !== baseRev + 1)
          ) {
            // After a watch-save conflict, only recover a single-step commit
            // (`baseRev + 1`) proven to be this phone's own timed-out write.
            return { status: 'not_matched' };
          }
          const matchedAttempt = matchingAttempts.find((attempt) =>
            serverSessionStrictlyMatchesAttempt(serverCopy, attempt)
          );
          const matchedCapBarrier =
            !matchedAttempt &&
            serverCopyMatchesCapBarrier(serverCopy, sessionId, runKey, baseRev);
          if (!matchedAttempt && !matchedCapBarrier) {
            // Changed somewhere else. Keep everything on the phone; the person
            // chooses which copy to keep when the workout is finished.
            return { status: 'not_matched' };
          }
          // Extract server-assigned IDs proved by the recovered write and adopt
          // them into the live store atomically with the advanced revision guard
          // so both persist together in one AsyncStorage snapshot (surviving both
          // retry failures and app restarts) while leaving newer sets unmapped.
          const verifiedSetIdMap = matchedAttempt
            ? buildVerifiedServerSetIdMap(serverCopy, matchedAttempt)
            : new Map<string, number>();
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
            if (hasWatchConflict) {
              watchSaveConflict = {
                sessionId,
                runKey,
                baseRevision: serverRev,
              };
            }
          }
          const preRetryState = useActiveWorkoutStore.getState();
          if (
            preRetryState.sessionId === sessionId &&
            activeWorkoutRunKey(preRetryState) === runKey
          ) {
            if (typeof preRetryState.adoptVerifiedServerSetIds === 'function') {
              const recoverySwappedEntryIds =
                matchedAttempt != null && verifiedSetIdMap.size > 0
                  ? collectSwappedEntryIds(
                      preRetryState.session,
                      serverCopy,
                      preRetryState.exerciseSwapGenerations,
                      matchedAttempt.sentEntrySwapGenerations
                    )
                  : undefined;
              preRetryState.adoptVerifiedServerSetIds(
                sessionId,
                runKey,
                verifiedSetIdMap,
                {
                  nextOfflineBaseRevision: serverRev ?? undefined,
                  ...(serverRev != null
                    ? { nextAcknowledgedServerRevision: serverRev }
                    : {}),
                  ...(matchedCapBarrier && serverRev != null
                    ? { nextSessionRevision: serverRev }
                    : {}),
                  ...(hasWatchConflict && serverRev != null
                    ? { nextWatchSaveConflictBaseRevision: serverRev }
                    : {}),
                  clearPendingAutosaveAttempts: serverRev != null,
                  ...(recoverySwappedEntryIds &&
                  recoverySwappedEntryIds.size > 0
                    ? { swappedEntryIds: recoverySwappedEntryIds }
                    : {}),
                }
              );
            } else if (serverRev != null) {
              const mergedAckRev = maxPositiveRevision(
                preRetryState.acknowledgedServerRevision,
                serverRev
              );
              const currentSessionRev = maxPositiveRevision(
                preRetryState.session?.revision
              );
              useActiveWorkoutStore.setState({
                ...(matchedCapBarrier &&
                preRetryState.session != null &&
                (currentSessionRev == null || serverRev > currentSessionRev)
                  ? {
                      session: {
                        ...preRetryState.session,
                        revision: serverRev,
                      },
                    }
                  : {}),
                offlineBaseRevision: serverRev,
                ...(mergedAckRev != null
                  ? { acknowledgedServerRevision: mergedAckRev }
                  : {}),
                ...(hasWatchConflict
                  ? { watchSaveConflictBaseRevision: serverRev }
                  : {}),
                pendingAutosaveAttempts: [],
              });
            }
          }
          if (matchedCapBarrier) {
            // Rebuild the retry snapshot from the current live run after adopting
            // the recovered barrier revision so edits arriving during the GET
            // (e.g. a watch RPE update) are included in the retry PUT.
            const postAdoptState = useActiveWorkoutStore.getState();
            if (
              postAdoptState.sessionId !== sessionId ||
              activeWorkoutRunKey(postAdoptState) !== runKey ||
              postAdoptState.session == null ||
              postAdoptState.session.exercises.length === 0
            ) {
              return { status: 'aborted_clean' };
            }
            sentRevision = postAdoptState.sessionRevision;
            sentEntryIds = postAdoptState.session.exercises.map((e) => e.id);
            sentSetIds = postAdoptState.session.exercises.map((e) =>
              e.sets.map((s) => String(s.id))
            );
            sentEntrySwapGenerations = {
              ...(postAdoptState.exerciseSwapGenerations ?? {}),
            };
            savedLiveSession = postAdoptState.session;
            updateBody = buildActiveWorkoutUpdateBody({
              ...postAdoptState,
              session: postAdoptState.session,
            });
          }
          if (verifiedSetIdMap.size > 0) {
            sentSetIds = sentSetIds.map((ids, exIndex) => {
              const entryId = sentEntryIds[exIndex]!;
              return ids.map((id) => {
                const mapped = verifiedSetIdMap.get(`${entryId}:${id}`);
                return mapped != null ? String(mapped) : id;
              });
            });
          }
          if (matchedAttempt != null) {
            syncExerciseSessionInCache(queryClient, serverCopy);
            const rawRecoveredEntryDate =
              serverCopy.entry_date ?? state.session?.entry_date ?? null;
            if (rawRecoveredEntryDate) {
              invalidateExerciseCache(
                queryClient,
                normalizeDate(rawRecoveredEntryDate)
              );
            }
          }
          // Reuse server-assigned IDs for sets proved by the recovered write so
          // the server updates them in place rather than deleting and recreating
          // them, while leaving IDs omitted for sets added after that write.
          const retryBody = applyVerifiedServerSetIds(
            updateBody,
            savedLiveSession,
            verifiedSetIdMap
          );
          let retryPayloadBody = retryBody;
          if (serverRev != null) {
            const retryAttemptId = nextAutosaveAttemptId();
            retryPayloadBody = withAutosaveMutationReceipt(
              retryBody,
              retryAttemptId,
              serverRev
            );
            attemptedUpdateBody = retryPayloadBody;
            persistPendingGuardedAttempt({
              attemptId: retryAttemptId,
              mutationId: retryAttemptId,
              guardedPut: true,
              sessionId,
              runKey,
              baseRevision: serverRev,
              body: retryPayloadBody,
              sentEntryIds,
              sentSetIds,
              sentEntrySwapGenerations,
              priorMeta: { ...priorMeta },
            });
            if (typeof persistActiveWorkoutStoreNow === 'function') {
              const persisted = await persistActiveWorkoutStoreNow();
              if (!persisted) {
                dropPersistedPendingAttempt(sessionId, runKey, retryAttemptId);
                lastFailureWasServerAway = false;
                addLog(
                  'Active workout autosave retry aborted: failed to persist guarded PUT recovery evidence',
                  'WARNING'
                );
                return { status: 'aborted_failed' };
              }
            }
            const retryConfigStatus = await checkPinnedServerConfig();
            const postRetryPersistState = useActiveWorkoutStore.getState();
            if (
              postRetryPersistState.sessionId !== sessionId ||
              activeWorkoutRunKey(postRetryPersistState) !== runKey
            ) {
              dropPersistedPendingAttempt(sessionId, runKey, retryAttemptId);
              return { status: 'aborted_clean' };
            }
            if (retryConfigStatus !== 'ok') {
              dropPersistedPendingAttempt(sessionId, runKey, retryAttemptId);
              lastFailureWasServerAway = false;
              return { status: 'aborted_failed' };
            }
            inFlightPersistedAttemptId = retryAttemptId;
            inFlightMutationId = retryAttemptId;
            inFlightWasGuardedPut = true;
          } else {
            attemptedUpdateBody = retryBody;
          }
          // The retry still presents the revision just read, so a save from
          // another device that lands before it is refused again and kept for
          // the person to decide.
          putMayHaveCommitted = true;
          const saved = await callGuardedUpdateWorkout({
            ...retryPayloadBody,
            ...(serverRev != null ? { revision: serverRev } : {}),
          });
          putMayHaveCommitted = false;
          return { status: 'recovered', saved };
        };

        const reusableAttempt = findReusablePendingGuardedAttempt(
          priorMatchingAttempts,
          {
            baseRevision: initialBaseRev,
            body: updateBody,
            sentEntryIds,
            sentSetIds,
            sentEntrySwapGenerations,
            priorMeta,
          }
        );
        let prePutRecoveredResult: PresetSessionResponse | null = null;
        if (priorMatchingAttempts.length >= MAX_UNACKNOWLEDGED_ATTEMPTS) {
          // Reconcile unresolved attempts via GET before issuing another guarded
          // PUT that could evict prior receipt proof on a proxy/network failure.
          let reconciledCopy: PresetSessionResponse;
          try {
            reconciledCopy = await callGuardedGetWorkout();
          } catch (getError) {
            lastFailureWasServerAway = serverMayBeDown(getError);
            addLog(
              'Active workout autosave pre-PUT reconciliation GET failed; keeping unresolved attempts intact',
              'WARNING'
            );
            return 'failed';
          }
          const postGetConfigStatus = await checkPinnedServerConfig();
          const postGetState = useActiveWorkoutStore.getState();
          if (
            postGetState.sessionId !== sessionId ||
            activeWorkoutRunKey(postGetState) !== runKey
          ) {
            return 'clean';
          }
          if (postGetConfigStatus !== 'ok') {
            lastFailureWasServerAway = false;
            return 'failed';
          }
          const reconciledRev =
            reconciledCopy.revision != null
              ? Number(reconciledCopy.revision)
              : null;
          if (
            reconciledRev == null ||
            !Number.isInteger(reconciledRev) ||
            reconciledRev <= 0
          ) {
            lastFailureWasServerAway = false;
            return 'failed';
          }
          if (reconciledRev !== initialBaseRev) {
            const recoveryOutcome = await recoverAndRetryFromServerCopy(
              reconciledCopy,
              initialBaseRev,
              priorMatchingAttempts
            );
            if (recoveryOutcome.status === 'aborted_clean') {
              return 'clean';
            }
            if (recoveryOutcome.status === 'aborted_failed') {
              return 'failed';
            }
            if (recoveryOutcome.status === 'not_matched') {
              lastFailureWasConflict = true;
              lastFailureWasServerAway = false;
              return 'failed';
            }
            prePutRecoveredResult = recoveryOutcome.saved;
          } else {
            const postGetMaxRev = maxPositiveRevision(
              postGetState.session?.revision,
              postGetState.acknowledgedServerRevision,
              postGetState.offlineBaseRevision
            );
            if (postGetMaxRev != null && postGetMaxRev > initialBaseRev) {
              lastFailureWasConflict = true;
              lastFailureWasServerAway = false;
              return 'failed';
            }
            if (
              reusableAttempt == null &&
              priorMatchingAttempts.length >= HARD_MAX_UNACKNOWLEDGED_ATTEMPTS
            ) {
              // Hard cap of unresolved guarded PUT receipts is full and GET
              // confirmed the server is still at `initialBaseRev`. Issue a
              // deterministic receipt-only revision-fence barrier PUT (no
              // exercises/sets/metadata, zero storage slots, zero eviction) to
              // advance the server revision and fence all old receipts before
              // saving the current workout.
              const preBarrierConfigStatus = await checkPinnedServerConfig();
              const preBarrierState = useActiveWorkoutStore.getState();
              if (
                preBarrierState.sessionId !== sessionId ||
                activeWorkoutRunKey(preBarrierState) !== runKey
              ) {
                return 'clean';
              }
              if (preBarrierConfigStatus !== 'ok') {
                lastFailureWasServerAway = false;
                return 'failed';
              }
              const barrierBody: UpdatePresetSessionRequest = {
                activity_details: [
                  {
                    provider_name: AUTOSAVE_MUTATION_RECEIPT_PROVIDER,
                    detail_type: AUTOSAVE_MUTATION_RECEIPT_DETAIL_TYPE,
                    detail_data: {
                      mutation_id: capBarrierMutationId(
                        sessionId,
                        runKey,
                        initialBaseRev
                      ),
                      base_revision: initialBaseRev,
                    },
                  },
                ],
                revision: initialBaseRev,
              };
              let barrierResult: PresetSessionResponse | null = null;
              try {
                barrierResult = await callGuardedUpdateWorkout(barrierBody);
              } catch (barrierError) {
                if (
                  barrierError instanceof ApiError &&
                  barrierError.statusCode === 409
                ) {
                  const preConflictGetConfigStatus =
                    await checkPinnedServerConfig();
                  const preConflictGetState = useActiveWorkoutStore.getState();
                  if (
                    preConflictGetState.sessionId !== sessionId ||
                    activeWorkoutRunKey(preConflictGetState) !== runKey
                  ) {
                    return 'clean';
                  }
                  if (preConflictGetConfigStatus !== 'ok') {
                    lastFailureWasServerAway = false;
                    return 'failed';
                  }
                  const conflictCopy = await callGuardedGetWorkout();
                  const recoveryOutcome = await recoverAndRetryFromServerCopy(
                    conflictCopy,
                    initialBaseRev,
                    priorMatchingAttempts
                  );
                  if (recoveryOutcome.status === 'aborted_clean') {
                    return 'clean';
                  }
                  if (recoveryOutcome.status === 'aborted_failed') {
                    return 'failed';
                  }
                  if (recoveryOutcome.status === 'not_matched') {
                    throw barrierError;
                  }
                  prePutRecoveredResult = recoveryOutcome.saved;
                } else {
                  // Keep all 20 rev-N receipts intact on 502 / network / 4xx error;
                  // if the barrier committed before a 502, the next pre-PUT GET
                  // recognizes `capBarrierMutationId(...)` and advances cleanly.
                  throw barrierError;
                }
              }
              if (prePutRecoveredResult == null && barrierResult != null) {
                const postBarrierConfigStatus = await checkPinnedServerConfig();
                const postBarrierState = useActiveWorkoutStore.getState();
                if (
                  postBarrierState.sessionId !== sessionId ||
                  activeWorkoutRunKey(postBarrierState) !== runKey
                ) {
                  return 'clean';
                }
                if (postBarrierConfigStatus !== 'ok') {
                  lastFailureWasServerAway = false;
                  return 'failed';
                }
                const postBarrierMaxRev = maxPositiveRevision(
                  postBarrierState.session?.revision,
                  postBarrierState.acknowledgedServerRevision,
                  postBarrierState.offlineBaseRevision
                );
                if (
                  postBarrierMaxRev != null &&
                  postBarrierMaxRev > initialBaseRev
                ) {
                  lastFailureWasServerAway = false;
                  return 'failed';
                }
                const rawBarrierRev =
                  barrierResult.revision != null
                    ? Number(barrierResult.revision)
                    : null;
                if (
                  rawBarrierRev == null ||
                  !Number.isInteger(rawBarrierRev) ||
                  rawBarrierRev <= initialBaseRev
                ) {
                  lastFailureWasServerAway = false;
                  return 'failed';
                }
                unacknowledgedAutosaves = unacknowledgedAutosaves.filter(
                  (attempt) =>
                    !(
                      attempt.sessionId === sessionId &&
                      attempt.runKey === runKey &&
                      attempt.baseRevision === initialBaseRev
                    )
                );
                const persistedConflictBaseRev =
                  postBarrierState.watchSaveConflictBaseRevision;
                const hadWatchConflict =
                  (watchSaveConflict != null &&
                    watchSaveConflict.sessionId === sessionId &&
                    watchSaveConflict.runKey === runKey &&
                    watchSaveConflict.baseRevision === initialBaseRev) ||
                  (persistedConflictBaseRev != null &&
                    Number(persistedConflictBaseRev) === initialBaseRev);
                if (hadWatchConflict) {
                  watchSaveConflict = {
                    sessionId,
                    runKey,
                    baseRevision: rawBarrierRev,
                  };
                }
                if (
                  typeof postBarrierState.adoptVerifiedServerSetIds ===
                  'function'
                ) {
                  postBarrierState.adoptVerifiedServerSetIds(
                    sessionId,
                    runKey,
                    new Map<string, number>(),
                    {
                      nextOfflineBaseRevision: rawBarrierRev,
                      nextAcknowledgedServerRevision: rawBarrierRev,
                      nextSessionRevision: rawBarrierRev,
                      ...(hadWatchConflict
                        ? { nextWatchSaveConflictBaseRevision: rawBarrierRev }
                        : {}),
                      clearPendingAutosaveAttempts: true,
                    }
                  );
                } else {
                  const mergedAckRev = maxPositiveRevision(
                    postBarrierState.acknowledgedServerRevision,
                    rawBarrierRev
                  );
                  const currentSessionRev = maxPositiveRevision(
                    postBarrierState.session?.revision
                  );
                  useActiveWorkoutStore.setState({
                    ...(postBarrierState.session != null &&
                    (currentSessionRev == null ||
                      rawBarrierRev > currentSessionRev)
                      ? {
                          session: {
                            ...postBarrierState.session,
                            revision: rawBarrierRev,
                          },
                        }
                      : {}),
                    offlineBaseRevision: rawBarrierRev,
                    ...(mergedAckRev != null
                      ? { acknowledgedServerRevision: mergedAckRev }
                      : {}),
                    ...(hadWatchConflict
                      ? { watchSaveConflictBaseRevision: rawBarrierRev }
                      : {}),
                    pendingAutosaveAttempts: [],
                  });
                }
                if (typeof persistActiveWorkoutStoreNow === 'function') {
                  await persistActiveWorkoutStoreNow();
                }
                const postPersistConfigStatus = await checkPinnedServerConfig();
                lastFailureWasServerAway = false;
                const afterBarrier = useActiveWorkoutStore.getState();
                if (
                  afterBarrier.sessionId !== sessionId ||
                  activeWorkoutRunKey(afterBarrier) !== runKey ||
                  !afterBarrier.hasUnsavedChanges
                ) {
                  return 'clean';
                }
                if (postPersistConfigStatus !== 'ok') {
                  return 'failed';
                }
                if (!followUp) {
                  return saveNow(queryClient, holdAdoption, true, {
                    config: pinnedServerConfig,
                    configId: pinnedServerConfigId,
                    accountGen: pinnedAccountGen,
                    sessionId,
                    runKey,
                  });
                }
                return 'failed';
              }
            }
          }
        }

        if (prePutRecoveredResult != null) {
          result = prePutRecoveredResult;
        } else {
          const reusedExistingAttempt = reusableAttempt != null;
          const initialAttemptId = reusedExistingAttempt
            ? reusableAttempt.attemptId!
            : nextAutosaveAttemptId();
          const guardedUpdateBody = reusedExistingAttempt
            ? reusableAttempt.body
            : withAutosaveMutationReceipt(
                updateBody,
                initialAttemptId,
                initialBaseRev
              );
          attemptedUpdateBody = guardedUpdateBody;
          const preStageLive = useActiveWorkoutStore.getState();
          const alreadyPersistedInStore =
            reusedExistingAttempt &&
            preStageLive.sessionId === sessionId &&
            activeWorkoutRunKey(preStageLive) === runKey &&
            Array.isArray(preStageLive.pendingAutosaveAttempts) &&
            preStageLive.pendingAutosaveAttempts.some(
              (a) =>
                a.sessionId === sessionId &&
                a.runKey === runKey &&
                a.attemptId === initialAttemptId
            );
          if (!alreadyPersistedInStore) {
            persistPendingGuardedAttempt({
              attemptId: initialAttemptId,
              mutationId: initialAttemptId,
              guardedPut: true,
              sessionId,
              runKey,
              baseRevision: initialBaseRev,
              body: guardedUpdateBody,
              sentEntryIds,
              sentSetIds,
              sentEntrySwapGenerations,
              priorMeta: { ...priorMeta },
            });
            if (typeof persistActiveWorkoutStoreNow === 'function') {
              const persisted = await persistActiveWorkoutStoreNow();
              if (!persisted) {
                dropPersistedPendingAttempt(
                  sessionId,
                  runKey,
                  initialAttemptId
                );
                lastFailureWasServerAway = false;
                addLog(
                  'Active workout autosave aborted: failed to persist guarded PUT recovery evidence',
                  'WARNING'
                );
                return 'failed';
              }
            }
          }
          const postPersistConfigStatus = await checkPinnedServerConfig();
          const postPersistState = useActiveWorkoutStore.getState();
          if (
            postPersistState.sessionId !== sessionId ||
            activeWorkoutRunKey(postPersistState) !== runKey
          ) {
            if (!alreadyPersistedInStore) {
              dropPersistedPendingAttempt(sessionId, runKey, initialAttemptId);
            }
            return 'clean';
          }
          if (postPersistConfigStatus !== 'ok') {
            if (!alreadyPersistedInStore) {
              dropPersistedPendingAttempt(sessionId, runKey, initialAttemptId);
            }
            lastFailureWasServerAway = false;
            return 'failed';
          }
          inFlightPersistedAttemptId = initialAttemptId;
          inFlightMutationId = initialAttemptId;
          inFlightWasGuardedPut = true;
          try {
            putMayHaveCommitted = true;
            result = await callGuardedUpdateWorkout({
              ...guardedUpdateBody,
              revision: initialBaseRev,
            });
            putMayHaveCommitted = false;
          } catch (error) {
            if (!(error instanceof ApiError) || error.statusCode !== 409) {
              if (!serverMayBeDown(error)) {
                if (!reusedExistingAttempt) {
                  dropPersistedPendingAttempt(
                    sessionId,
                    runKey,
                    initialAttemptId
                  );
                }
                inFlightPersistedAttemptId = null;
                inFlightMutationId = null;
              }
              throw error;
            }
            // The guarded PUT was definitively rejected with 409 and did not commit;
            // remove ONLY a freshly minted attempt before checking prior lost-
            // response evidence (preserve a reused attempt because an earlier
            // timed-out send carrying the same receipt may have committed).
            putMayHaveCommitted = false;
            if (!reusedExistingAttempt) {
              dropPersistedPendingAttempt(sessionId, runKey, initialAttemptId);
            }
            inFlightPersistedAttemptId = null;
            inFlightMutationId = null;
            const baseRev = initialBaseRev;
            const matchingAttempts = getMatchingUnacknowledgedAttempts(
              sessionId,
              runKey,
              baseRev
            );
            if (matchingAttempts.length === 0) {
              // No lost-response autosave evidence for this base revision (an
              // app restart can lose it, #4070). If the server already holds
              // exactly what this save sends, the "change elsewhere" is this
              // phone's own earlier save whose answer was lost: take the server
              // copy as this save's answer so the revision moves on, instead of
              // every later save failing with 409. Anything else was changed
              // elsewhere: keep everything on the phone for conflict resolution.
              const ownSaveConfigStatus = await checkPinnedServerConfig();
              const ownSaveState = useActiveWorkoutStore.getState();
              if (
                ownSaveState.sessionId !== sessionId ||
                activeWorkoutRunKey(ownSaveState) !== runKey
              ) {
                return 'clean';
              }
              if (ownSaveConfigStatus !== 'ok') {
                lastFailureWasServerAway = false;
                return 'failed';
              }
              const hasWatchConflict =
                (watchSaveConflict != null &&
                  watchSaveConflict.sessionId === sessionId &&
                  watchSaveConflict.runKey === runKey &&
                  watchSaveConflict.baseRevision === baseRev) ||
                (ownSaveState.watchSaveConflictBaseRevision != null &&
                  Number(ownSaveState.watchSaveConflictBaseRevision) ===
                    baseRev);
              if (hasWatchConflict) throw error;
              let serverCopy: PresetSessionResponse;
              try {
                serverCopy = await callGuardedGetWorkout();
              } catch {
                throw error;
              }
              const serverRev =
                serverCopy.revision != null
                  ? Number(serverCopy.revision)
                  : null;
              if (
                serverRev == null ||
                !Number.isInteger(serverRev) ||
                serverRev <= baseRev ||
                !serverSessionStrictlyMatchesPayload(
                  serverCopy,
                  guardedUpdateBody,
                  priorMeta
                )
              ) {
                throw error;
              }
              addLog(
                'Active workout autosave: server already holds this save; adopting its revision',
                'INFO',
                [String(baseRev), String(serverRev)]
              );
              result = serverCopy;
            } else {
              const preConflictGetConfigStatus =
                await checkPinnedServerConfig();
              const preConflictGetState = useActiveWorkoutStore.getState();
              if (
                preConflictGetState.sessionId !== sessionId ||
                activeWorkoutRunKey(preConflictGetState) !== runKey
              ) {
                return 'clean';
              }
              if (preConflictGetConfigStatus !== 'ok') {
                lastFailureWasServerAway = false;
                return 'failed';
              }
              const serverCopy = await callGuardedGetWorkout();
              const recoveryOutcome = await recoverAndRetryFromServerCopy(
                serverCopy,
                baseRev,
                matchingAttempts
              );
              if (recoveryOutcome.status === 'aborted_clean') {
                return 'clean';
              }
              if (recoveryOutcome.status === 'aborted_failed') {
                return 'failed';
              }
              if (recoveryOutcome.status === 'not_matched') {
                throw error;
              }
              result = recoveryOutcome.saved;
            }
          }
        }
        const postPutConfigStatus = await checkPinnedServerConfig();
        const postPutState = useActiveWorkoutStore.getState();
        if (
          postPutState.sessionId === sessionId &&
          activeWorkoutRunKey(postPutState) === runKey &&
          postPutConfigStatus !== 'ok'
        ) {
          lastFailureWasServerAway = false;
          return 'failed';
        }
      }
    }
    unacknowledgedAutosaves = [];
    watchSaveConflict = null;
    inFlightPersistedAttemptId = null;
    inFlightMutationId = null;
    let adopted = false;
    if (holdAdoption?.() === true) {
      heldResponse = {
        result,
        sentRevision,
        sentEntryIds,
        sentSetIds,
        sentEntrySwapGenerations,
        sessionId,
        runKey,
      };
    } else {
      const preApplyState = useActiveWorkoutStore.getState();
      if (
        preApplyState.sessionId === sessionId &&
        activeWorkoutRunKey(preApplyState) === runKey
      ) {
        if (
          hasAnySwappedEntryGeneration(
            preApplyState.exerciseSwapGenerations,
            sentEntrySwapGenerations
          )
        ) {
          preApplyState.applyServerSession(
            result,
            sentRevision,
            sentEntryIds,
            sentSetIds,
            sentEntrySwapGenerations
          );
        } else {
          preApplyState.applyServerSession(
            result,
            sentRevision,
            sentEntryIds,
            sentSetIds
          );
        }
        adopted = true;
      }
    }
    const postApplyState = useActiveWorkoutStore.getState();
    const rawResultRev =
      result.revision != null ? Number(result.revision) : undefined;
    const validResultRev =
      rawResultRev != null && Number.isInteger(rawResultRev) && rawResultRev > 0
        ? rawResultRev
        : undefined;
    if (
      postApplyState.sessionId === sessionId &&
      activeWorkoutRunKey(postApplyState) === runKey
    ) {
      const hasPendingPostStampFinish =
        hasMatchingPendingPostStampFinish(postApplyState);
      const keepGuardPinned =
        (hasPendingPostStampFinish ||
          inFlightWasGuardedPut ||
          postApplyState.offlineBaseRevision != null) &&
        (!adopted || postApplyState.hasUnsavedChanges);
      const hasGuardedRecoveryState =
        postApplyState.offlineBaseRevision != null ||
        (Array.isArray(postApplyState.pendingAutosaveAttempts) &&
          postApplyState.pendingAutosaveAttempts.length > 0);
      const mustAdoptReturnedSetIdsAtomically =
        keepGuardPinned || hasGuardedRecoveryState;
      const returnedSetIdMap = mustAdoptReturnedSetIdsAtomically
        ? buildVerifiedServerSetIdMapFromSent(result, sentEntryIds, sentSetIds)
        : new Map<string, number>();
      const swappedEntryIds =
        returnedSetIdMap.size > 0
          ? collectSwappedEntryIds(
              postApplyState.session,
              result,
              postApplyState.exerciseSwapGenerations,
              sentEntrySwapGenerations
            )
          : undefined;
      if (
        !adopted &&
        heldResponse != null &&
        returnedSetIdMap.size > 0 &&
        heldResponse.sessionId === sessionId &&
        heldResponse.runKey === runKey
      ) {
        heldResponse = {
          ...heldResponse,
          sentSetIds: heldResponse.sentSetIds.map((ids, exIndex) => {
            const entryId = heldResponse!.sentEntryIds[exIndex]!;
            return ids.map((id) => {
              const mapped = returnedSetIdMap.get(`${entryId}:${id}`);
              return mapped != null ? String(mapped) : id;
            });
          }),
        };
      }
      const nextOfflineBaseRevision = keepGuardPinned
        ? validResultRev
        : postApplyState.offlineBaseRevision != null
          ? null
          : undefined;
      if (typeof postApplyState.adoptVerifiedServerSetIds === 'function') {
        postApplyState.adoptVerifiedServerSetIds(
          sessionId,
          runKey,
          returnedSetIdMap,
          {
            nextOfflineBaseRevision,
            ...(validResultRev != null
              ? { nextAcknowledgedServerRevision: validResultRev }
              : {}),
            nextWatchSaveConflictBaseRevision: null,
            clearPendingAutosaveAttempts: true,
            ...(swappedEntryIds && swappedEntryIds.size > 0
              ? { swappedEntryIds }
              : {}),
          }
        );
      } else if (
        nextOfflineBaseRevision !== undefined ||
        validResultRev != null ||
        postApplyState.watchSaveConflictBaseRevision != null ||
        (Array.isArray(postApplyState.pendingAutosaveAttempts) &&
          postApplyState.pendingAutosaveAttempts.length > 0)
      ) {
        const mergedAckRev = maxPositiveRevision(
          postApplyState.acknowledgedServerRevision,
          validResultRev
        );
        useActiveWorkoutStore.setState({
          ...(nextOfflineBaseRevision !== undefined
            ? { offlineBaseRevision: nextOfflineBaseRevision }
            : {}),
          ...(mergedAckRev != null
            ? { acknowledgedServerRevision: mergedAckRev }
            : {}),
          watchSaveConflictBaseRevision: null,
          pendingAutosaveAttempts: [],
        });
      }
    }
    syncExerciseSessionInCache(queryClient, result);
    lastFailureWasServerAway = false;
    const after = useActiveWorkoutStore.getState();
    const shouldFollowUpSetStarts =
      adopted &&
      !followUp &&
      after.hasUnsavedChanges &&
      after.sessionId === sessionId &&
      after.sessionRevision === sentRevision;
    const shouldFollowUpReconciledEdits =
      reconciledConfirmedUnguardedCommit &&
      adopted &&
      !followUp &&
      after.hasUnsavedChanges &&
      after.sessionId === sessionId &&
      activeWorkoutRunKey(after) === runKey;
    if (shouldFollowUpSetStarts || shouldFollowUpReconciledEdits) {
      // Either the reply revealed set-start support (#2840) with no edit to
      // retrigger autosave, or a previously confirmed unguarded write was just
      // reconciled while newer local edits remain to be sent revision-guarded.
      const rawCommittedEntryDate =
        result.entry_date ??
        after.session?.entry_date ??
        state.session.entry_date ??
        null;
      if (rawCommittedEntryDate) {
        invalidateExerciseCache(
          queryClient,
          normalizeDate(rawCommittedEntryDate)
        );
      }
      return saveNow(queryClient, holdAdoption, true, effectiveFollowUpPin);
    }
    return 'saved';
  } catch (error) {
    // Losing the server while changing a session it already has: remember
    // the revision last seen, to be presented once it is back.
    lastFailureWasServerAway = serverMayBeDown(error);
    lastFailureWasConflict =
      error instanceof ApiError && error.statusCode === 409;
    if (!serverMayBeDown(error)) {
      dropPersistedPendingAttempt(
        sessionId,
        runKey,
        inFlightPersistedAttemptId
      );
    }
    if (
      serverMayBeDown(error) &&
      putMayHaveCommitted &&
      attemptedUpdateBody != null
    ) {
      const current = useActiveWorkoutStore.getState();
      let effectiveBaseRev = sentBaseRevision;
      let shouldPinOfflineBaseRev = false;
      if (
        current.sessionId === sessionId &&
        activeWorkoutRunKey(current) === runKey &&
        current.pendingCreate == null &&
        current.offlineBaseRevision == null
      ) {
        const latestKnownRev = maxPositiveRevision(
          current.session?.revision,
          current.acknowledgedServerRevision,
          sentBaseRevision
        );
        if (latestKnownRev != null) {
          effectiveBaseRev = latestKnownRev;
          shouldPinOfflineBaseRev = true;
        }
      } else if (
        current.sessionId === sessionId &&
        activeWorkoutRunKey(current) === runKey &&
        current.offlineBaseRevision != null
      ) {
        effectiveBaseRev = Number(current.offlineBaseRevision);
      }
      const attemptId = inFlightPersistedAttemptId ?? nextAutosaveAttemptId();
      const nextAttempt: UnacknowledgedAutosaveAttempt = {
        attemptId,
        ...(inFlightMutationId != null
          ? { mutationId: inFlightMutationId }
          : {}),
        guardedPut: inFlightWasGuardedPut,
        sessionId,
        runKey,
        baseRevision: effectiveBaseRev,
        body: attemptedUpdateBody,
        sentEntryIds,
        sentSetIds,
        sentEntrySwapGenerations,
        priorMeta: { ...priorMeta },
      };
      unacknowledgedAutosaves = appendStagedAttempt(
        unacknowledgedAutosaves,
        nextAttempt,
        sessionId,
        runKey,
        effectiveBaseRev
      );
      if (
        current.sessionId === sessionId &&
        activeWorkoutRunKey(current) === runKey
      ) {
        // Persist recovery evidence for any attempt (including the first
        // unguarded PUT when `session.revision` is known) that sent a
        // server-verifiable mutation receipt so cold restarts still recover
        // without evicting prior unresolved receipts.
        const persistedNext =
          inFlightMutationId != null &&
          effectiveBaseRev != null &&
          Array.isArray(current.pendingAutosaveAttempts)
            ? appendStagedAttempt(
                current.pendingAutosaveAttempts,
                {
                  attemptId,
                  mutationId: inFlightMutationId,
                  guardedPut: inFlightWasGuardedPut,
                  sessionId,
                  runKey,
                  baseRevision: effectiveBaseRev,
                  body: attemptedUpdateBody,
                  sentEntryIds,
                  sentSetIds,
                  sentEntrySwapGenerations,
                  priorMeta: { ...priorMeta },
                },
                sessionId,
                runKey,
                effectiveBaseRev
              )
            : undefined;
        if (shouldPinOfflineBaseRev || persistedNext != null) {
          useActiveWorkoutStore.setState({
            ...(shouldPinOfflineBaseRev && effectiveBaseRev != null
              ? { offlineBaseRevision: effectiveBaseRev }
              : {}),
            ...(persistedNext != null
              ? { pendingAutosaveAttempts: persistedNext }
              : {}),
          });
        }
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
  const preState = useActiveWorkoutStore.getState();
  const sessionId = preState.sessionId;
  const runKey = activeWorkoutRunKey(preState);
  const entryDate = preState.session?.entry_date ?? null;
  if (sessionId == null || preState.session == null) {
    return true;
  }
  const needsWrite = (
    s: ReturnType<typeof useActiveWorkoutStore.getState>
  ): boolean =>
    s.hasUnsavedChanges && s.session != null && s.session.exercises.length > 0;
  return runSerializedActiveWorkoutSave<boolean>(async () => {
    const startState = useActiveWorkoutStore.getState();
    if (
      startState.sessionId !== sessionId ||
      activeWorkoutRunKey(startState) !== runKey
    ) {
      return startState.sessionId == null;
    }
    if (!needsWrite(startState)) {
      return true;
    }
    const initialServer = await capturePinnedServerSnapshot();
    if (initialServer.status !== 'ok') {
      return false;
    }
    const postCaptureState = useActiveWorkoutStore.getState();
    if (
      postCaptureState.sessionId !== sessionId ||
      activeWorkoutRunKey(postCaptureState) !== runKey
    ) {
      return postCaptureState.sessionId == null;
    }
    if (!needsWrite(postCaptureState)) {
      return true;
    }
    const pinnedFlushServer: PinnedAutosaveServer = {
      config: initialServer.config,
      configId: initialServer.configId,
      accountGen: initialServer.accountGen,
      sessionId,
      runKey,
      allowUnguarded: true,
    };
    const outcome = await saveNow(
      queryClient,
      undefined,
      false,
      pinnedFlushServer
    );
    if (outcome === 'saved' && entryDate) {
      invalidateExerciseCache(queryClient, normalizeDate(entryDate));
    }
    if (outcome === 'failed') {
      return false;
    }
    const postState = useActiveWorkoutStore.getState();
    if (
      postState.sessionId !== sessionId ||
      activeWorkoutRunKey(postState) !== runKey
    ) {
      return postState.sessionId == null;
    }
    if (needsWrite(postState)) {
      if ((await verifyPinnedServerSnapshot(pinnedFlushServer)) !== 'ok') {
        return false;
      }
      const followUpOutcome = await saveNow(
        queryClient,
        undefined,
        false,
        pinnedFlushServer
      );
      if (followUpOutcome === 'saved' && entryDate) {
        invalidateExerciseCache(queryClient, normalizeDate(entryDate));
      }
      if (followUpOutcome === 'failed') {
        return false;
      }
    }
    const finalState = useActiveWorkoutStore.getState();
    if (
      finalState.sessionId !== sessionId ||
      activeWorkoutRunKey(finalState) !== runKey
    ) {
      return finalState.sessionId == null;
    }
    if ((await verifyPinnedServerSnapshot(pinnedFlushServer)) !== 'ok') {
      return false;
    }
    const verifiedFinalState = useActiveWorkoutStore.getState();
    if (
      verifiedFinalState.sessionId !== sessionId ||
      activeWorkoutRunKey(verifiedFinalState) !== runKey
    ) {
      return verifiedFinalState.sessionId == null;
    }
    if (needsWrite(verifiedFinalState)) {
      return false;
    }
    return true;
  });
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
  wasLastFailureConflict: () => boolean;
  resolveConflictWithLocalCopy: (target?: {
    sessionId: string;
    runKey: ActiveWorkoutRunKey;
  }) => Promise<boolean>;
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

  const wasLastFailureConflict = useCallback(() => lastFailureWasConflict, []);

  const resolveConflictWithLocalCopy = useCallback(
    async (target?: {
      sessionId: string;
      runKey: ActiveWorkoutRunKey;
    }): Promise<boolean> => {
      if (inFlightRef.current != null) {
        await inFlightRef.current;
      }
      const initialState = useActiveWorkoutStore.getState();
      const expectedSessionId = target?.sessionId ?? initialState.sessionId;
      const expectedRunKey =
        target?.runKey ?? activeWorkoutRunKey(initialState);
      if (
        expectedSessionId == null ||
        initialState.sessionId !== expectedSessionId ||
        activeWorkoutRunKey(initialState) !== expectedRunKey ||
        initialState.session == null
      ) {
        return false;
      }

      const pinnedServer = await capturePinnedServerSnapshot();
      if (pinnedServer.status !== 'ok') {
        lastFailureWasServerAway = false;
        lastFailureWasConflict = false;
        return false;
      }
      let serverCopy: PresetSessionResponse;
      try {
        serverCopy =
          pinnedServer.config != null
            ? await getWorkout(expectedSessionId, pinnedServer.config)
            : await getWorkout(expectedSessionId);
      } catch (error) {
        lastFailureWasServerAway = serverMayBeDown(error);
        lastFailureWasConflict =
          error instanceof ApiError && error.statusCode === 409;
        return false;
      }

      let live = useActiveWorkoutStore.getState();
      if (
        live.sessionId !== expectedSessionId ||
        activeWorkoutRunKey(live) !== expectedRunKey ||
        live.session == null
      ) {
        return false;
      }
      if ((await verifyPinnedServerSnapshot(pinnedServer)) !== 'ok') {
        lastFailureWasServerAway = false;
        lastFailureWasConflict = false;
        return false;
      }
      live = useActiveWorkoutStore.getState();
      if (
        live.sessionId !== expectedSessionId ||
        activeWorkoutRunKey(live) !== expectedRunKey ||
        live.session == null
      ) {
        return false;
      }

      const serverRev =
        serverCopy.revision != null ? Number(serverCopy.revision) : null;
      if (serverRev == null || !Number.isInteger(serverRev) || serverRev <= 0) {
        return false;
      }

      // Reconcile any positive local set IDs that no longer exist on the
      // server into temporary IDs in our local request snapshot so the server
      // recreates them instead of rejecting the update with 400. We never
      // install those temporary IDs into the live store, avoiding collisions
      // with concurrent addSetToExercise allocations.
      const serverSetIds = new Set(
        serverCopy.exercises.flatMap((ex) => ex.sets.map((s) => s.id))
      );
      let nextTempId = -1;
      for (const ex of live.session.exercises) {
        for (const s of ex.sets) {
          if (s.id < 0 && s.id <= nextTempId) {
            nextTempId = s.id - 1;
          }
        }
      }
      const recreatedPositions = new Map<
        string,
        { exIndex: number; setIndex: number; tempId: string }
      >();
      const reconciledSession: PresetSessionResponse = {
        ...live.session,
        exercises: live.session.exercises.map((ex, exIndex) => ({
          ...ex,
          sets: ex.sets.map((s, setIndex) => {
            if (s.id > 0 && !serverSetIds.has(s.id)) {
              const tempId = nextTempId;
              nextTempId -= 1;
              recreatedPositions.set(String(s.id), {
                exIndex,
                setIndex,
                tempId: String(tempId),
              });
              return { ...s, id: tempId };
            }
            return s;
          }),
        })),
      };
      const remapWith = <T>(
        record: Record<string, T>,
        idMap: Map<string, string>
      ): Record<string, T> => {
        if (idMap.size === 0) return record;
        const next: Record<string, T> = {};
        for (const [k, v] of Object.entries(record)) {
          next[idMap.get(k) ?? k] = v;
        }
        return next;
      };
      const tempIdMap = new Map<string, string>();
      for (const [oldId, pos] of recreatedPositions.entries()) {
        tempIdMap.set(oldId, pos.tempId);
      }
      const reconciledCompletedSetIds = remapWith(
        live.completedSetIds,
        tempIdMap
      );
      const reconciledSetStartedAt = remapWith(live.setStartedAt, tempIdMap);
      const reconciledPrSetIds = remapWith(live.prSetIds, tempIdMap);
      const prePutLocalRevision = live.sessionRevision;
      const sentEntryIds = live.session.exercises.map((ex) => ex.id);
      const sentSetIds = live.session.exercises.map((ex) =>
        ex.sets.map((s) => String(s.id))
      );
      const priorMeta = {
        notes: live.session.notes ?? null,
        description: live.session.description ?? null,
        entry_date: live.session.entry_date ?? undefined,
        finished_at: live.session.finished_at ?? null,
        activity_details: live.session.activity_details ?? [],
      };

      const updateBody = buildActiveWorkoutUpdateBody({
        ...live,
        session: reconciledSession,
        completedSetIds: reconciledCompletedSetIds,
        setStartedAt: reconciledSetStartedAt,
        prSetIds: reconciledPrSetIds,
      });

      let saved!: PresetSessionResponse;
      try {
        const putBody = { ...updateBody, revision: serverRev };
        saved =
          pinnedServer.config != null
            ? await updateWorkout(
                expectedSessionId,
                putBody,
                pinnedServer.config
              )
            : await updateWorkout(expectedSessionId, putBody);
      } catch (error) {
        let recovered = false;
        if (
          serverMayBeDown(error) &&
          (await verifyPinnedServerSnapshot(pinnedServer)) === 'ok'
        ) {
          try {
            const probe =
              pinnedServer.config != null
                ? await getWorkout(expectedSessionId, pinnedServer.config)
                : await getWorkout(expectedSessionId);
            const probeRev =
              probe.revision != null ? Number(probe.revision) : null;
            if (
              probeRev != null &&
              Number.isInteger(probeRev) &&
              probeRev > serverRev &&
              serverSessionStrictlyMatchesPayload(probe, updateBody, priorMeta)
            ) {
              saved = probe;
              recovered = true;
            }
          } catch {
            // Probe failed; fall through to normal failure handling.
          }
        }
        if (!recovered) {
          lastFailureWasServerAway = serverMayBeDown(error);
          lastFailureWasConflict =
            error instanceof ApiError && error.statusCode === 409;
          return false;
        }
      }

      const postSave = useActiveWorkoutStore.getState();
      if (
        postSave.sessionId !== expectedSessionId ||
        activeWorkoutRunKey(postSave) !== expectedRunKey ||
        postSave.session == null
      ) {
        return false;
      }

      watchSaveConflict = null;
      unacknowledgedAutosaves = [];
      lastFailureWasConflict = false;
      lastFailureWasServerAway = false;

      // Map any recreated positive IDs directly to the server's newly assigned
      // set IDs (and update sentSetIds to match) before applyServerSession runs.
      const recreatedToServerId = new Map<string, string>();
      const effectiveSentSetIds = sentSetIds.map((ids) => [...ids]);
      for (const [oldId, pos] of recreatedPositions.entries()) {
        const newServerId =
          saved.exercises[pos.exIndex]?.sets[pos.setIndex]?.id;
        if (newServerId != null) {
          recreatedToServerId.set(oldId, String(newServerId));
          const row = effectiveSentSetIds[pos.exIndex];
          if (row && row[pos.setIndex] === oldId) {
            row[pos.setIndex] = String(newServerId);
          }
        }
      }

      if (recreatedToServerId.size > 0) {
        useActiveWorkoutStore.setState((prev) => {
          if (
            prev.sessionId !== expectedSessionId ||
            activeWorkoutRunKey(prev) !== expectedRunKey ||
            prev.session == null
          ) {
            return prev;
          }
          return {
            session: {
              ...prev.session,
              exercises: prev.session.exercises.map((ex) => ({
                ...ex,
                sets: ex.sets.map((s) => {
                  const mapped = recreatedToServerId.get(String(s.id));
                  return mapped != null ? { ...s, id: Number(mapped) } : s;
                }),
              })),
            },
            completedSetIds: remapWith(
              prev.completedSetIds,
              recreatedToServerId
            ),
            setStartedAt: remapWith(prev.setStartedAt, recreatedToServerId),
            setTimerStartedAt: remapWith(
              prev.setTimerStartedAt,
              recreatedToServerId
            ),
            setRenderKeys: remapWith(prev.setRenderKeys, recreatedToServerId),
            prSetIds: remapWith(prev.prSetIds, recreatedToServerId),
            plannedSetValues: remapWith(
              prev.plannedSetValues,
              recreatedToServerId
            ),
            activeSetId:
              prev.activeSetId == null
                ? null
                : (recreatedToServerId.get(prev.activeSetId) ??
                  prev.activeSetId),
            restStartedBySetId:
              prev.restStartedBySetId == null
                ? null
                : (recreatedToServerId.get(prev.restStartedBySetId) ??
                  prev.restStartedBySetId),
          };
        });
      }

      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          saved,
          prePutLocalRevision,
          sentEntryIds,
          effectiveSentSetIds
        );

      const savedRev =
        saved.revision != null && Number.isInteger(Number(saved.revision))
          ? Number(saved.revision)
          : serverRev;
      useActiveWorkoutStore.setState((prev) => {
        if (
          prev.sessionId !== expectedSessionId ||
          activeWorkoutRunKey(prev) !== expectedRunKey
        ) {
          return prev;
        }
        return {
          acknowledgedServerRevision: savedRev,
          offlineBaseRevision: prev.hasUnsavedChanges ? savedRev : null,
          watchSaveConflictBaseRevision: null,
          pendingAutosaveAttempts: Array.isArray(prev.pendingAutosaveAttempts)
            ? prev.pendingAutosaveAttempts.filter(
                (a) =>
                  !(
                    a.sessionId === expectedSessionId &&
                    a.runKey === expectedRunKey
                  )
              )
            : [],
        };
      });

      const afterAdopt = useActiveWorkoutStore.getState();
      const entryDate =
        saved.entry_date ?? afterAdopt.session?.entry_date ?? null;
      if (entryDate) {
        invalidateExerciseCache(queryClient, normalizeDate(entryDate));
      }
      if (afterAdopt.hasUnsavedChanges) {
        return flush();
      }
      return true;
    },
    [flush, queryClient]
  );

  return { flush, wasLastFailureConflict, resolveConflictWithLocalCopy };
}
