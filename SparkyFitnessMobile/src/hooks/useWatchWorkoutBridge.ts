import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLiveRepsStore } from '../stores/liveRepsStore';
import { isSessionAwaitingServer } from '../offline/sessionAwaitingServer';
import { queueActiveWorkoutForUpload } from '../offline/workoutHandOver';
import { checkServerConnection } from '../services/api/healthDataApi';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import Toast from 'react-native-toast-message';
import WatchConnectivity, {
  type WatchSetCompletedPayload,
  type WatchSetUncompletedPayload,
  type WatchRestChangedPayload,
  type WatchSetTimerStartedPayload,
  type WatchSetTimerStoppedPayload,
  type WatchHeartRateBatchPayload,
  type WatchHeartRateSamplePayload,
  type WatchWorkoutEffortPayload,
  type WatchWorkoutStopPayload,
  type WatchWorkoutDiscardPayload,
} from '../../modules/watch-connectivity';
import { isWatchPairedForSend } from '../utils/watchPayload';
import {
  activeWorkoutRunKey,
  consumeWorkoutDiscarded,
  hasMatchingConfirmedWatchStampHandoff,
  hasMatchingPendingPostStampFinish,
  persistActiveWorkoutStoreNow,
  resolveLiveSetId,
  useActiveWorkoutStore,
  type ActiveSetPatch,
  type ActiveWorkoutRunKey,
  type ConfirmedWatchStampHandoff,
} from '../stores/activeWorkoutStore';
import {
  newestHeartRateSample,
  useLiveHeartRateStore,
  useLiveWorkoutEnergyStore,
} from '../stores/liveHeartRateStore';
import {
  buildVerifiedServerSetIdMapFromSent,
  clearWatchSaveConflictState,
  collectSwappedEntryIds,
  dropGuardedPutAttempt,
  hasUnacknowledgedAutosaveAttempts,
  matchUnacknowledgedAutosaveAttempt,
  recordUncertainGuardedPutAttempt,
  recordWatchSaveConflict,
  runSerializedActiveWorkoutSave,
  samePinnedServerConfig,
  saveActiveWorkoutSession,
  serverSessionStrictlyMatchesPayload,
  stageGuardedPutAttempt,
  updatePayloadMatchesAttemptAtInputPrecision,
} from './useActiveWorkoutAutosave';
import { accountGeneration } from '../offline/accountGeneration';
import { serverMayBeDown } from '../utils/serverErrors';
import { syncExerciseSessionInCache } from './syncExerciseSessionInCache';
import { buildActiveWorkoutUpdateBody } from '../utils/activeWorkoutPayload';
import {
  attachExerciseEntryWatchTelemetry,
  deleteWorkout,
  getWorkout,
  guardedDeleteWorkout,
  setExerciseEntryEffort,
  updateWorkout,
} from '../services/api/exerciseApi';
import { ApiError } from '../services/api/errors';
import { addLog } from '../services/LogService';
import {
  appleWorkoutZonesFromWire,
  type HeartRateSource,
  type PresetSessionExerciseRequest,
  type PresetSessionResponse,
  type UpdatePresetSessionRequest,
} from '@workspace/shared';
import i18n, { formatLocalizedNumber } from '../localization/i18n';
import { queryClient } from './queryClient';
import { invalidateExerciseCache } from './invalidateExerciseCache';
import { getTodayDate, normalizeDate } from '../utils/dateUtils';
import {
  attributeWatchBatch,
  boundedWatchCompletedAt,
} from '../utils/watchTelemetryAttribution';
import {
  buildWorkoutCelebration,
  type WorkoutCelebration,
} from '../utils/workoutCelebration';
import {
  MAX_RELEASED_CHUNK_GROUPS_PER_SESSION,
  getWatchDetachedStorageGeneration,
  mergeWatchTelemetry,
  readWatchTelemetry,
  setWatchTelemetryAccountSwitchHandler,
  settleWatchTelemetryPurges,
  watchDetachedRevChainKey,
  watchDetachedStopConflictsKey,
  watchDetachedWorkoutOpsKey,
  writeWatchDetachedStorage,
  writeWatchTelemetry,
  type WatchTelemetrySessionState,
} from '../utils/watchTelemetryPersistence';
import {
  getActiveServerConfig,
  getActiveServerConfigId,
  type ServerConfig,
} from '../services/storage';
import { currentExerciseEntryId } from './usePhoneHeartRate';

type SessionTelemetry = WatchTelemetrySessionState;

function parsePositiveRev(
  value: number | string | null | undefined
): number | undefined {
  if (value == null) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function parseFinishedAtMs(
  finishedAt: string | null | undefined
): number | undefined {
  if (typeof finishedAt !== 'string') return undefined;
  const trimmed = finishedAt.trim();
  if (!trimmed) return undefined;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

const WATCH_SYNC_RECEIPT_PROVIDER = 'SparkyWearOS';
const WATCH_SYNC_RECEIPT_DETAIL_TYPE = 'watch_sync_receipt_raw_data';
const MAX_WATCH_SYNC_RECEIPTS = 64;

type WatchMutationReceipt = {
  client_id: string;
  set_id: string;
  action: string;
  base_revision: number;
};

function extractWatchMutationReceipts(
  serverSession: PresetSessionResponse
): WatchMutationReceipt[] {
  const details = serverSession.activity_details;
  if (!Array.isArray(details) || details.length === 0) return [];
  const result: WatchMutationReceipt[] = [];
  const seen = new Set<string>();
  const parsePositiveSafeRevision = (raw: unknown): number | null => {
    if (typeof raw === 'number') {
      return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!/^[1-9]\d*$/.test(trimmed)) return null;
      const parsed = Number(trimmed);
      return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
    }
    return null;
  };
  const addEntry = (entry: unknown): void => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
    const obj = entry as Record<string, unknown>;
    const clientId =
      typeof obj.client_id === 'string' ? obj.client_id.trim() : '';
    const setId = typeof obj.set_id === 'string' ? obj.set_id.trim() : '';
    const action = typeof obj.action === 'string' ? obj.action.trim() : '';
    const baseRev = parsePositiveSafeRevision(obj.base_revision);
    if (!clientId || !setId || !action || baseRev == null) {
      return;
    }
    const key = `${clientId}|${setId}|${action}|${baseRev}`;
    if (seen.has(key)) return;
    seen.add(key);
    result.push({
      client_id: clientId,
      set_id: setId,
      action,
      base_revision: baseRev,
    });
  };
  for (const detail of details) {
    if (
      detail?.provider_name !== WATCH_SYNC_RECEIPT_PROVIDER ||
      detail?.detail_type !== WATCH_SYNC_RECEIPT_DETAIL_TYPE
    ) {
      continue;
    }
    let rawData: unknown = detail.detail_data;
    if (typeof rawData === 'string') {
      try {
        rawData = JSON.parse(rawData);
      } catch {
        continue;
      }
    }
    if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData))
      continue;
    const data = rawData as Record<string, unknown>;
    if (Array.isArray(data.receipts)) {
      for (const item of data.receipts) {
        addEntry(item);
      }
    } else {
      addEntry(data);
    }
  }
  return result;
}

function findWatchMutationReceiptBaseRevision(
  receipts: readonly WatchMutationReceipt[],
  clientId: string | undefined,
  setId: string | undefined,
  action: 'complete' | 'uncomplete' | 'rpe',
  expectedBaseRevisions?: ReadonlySet<number>
): number | undefined {
  const cleanClient = clientId?.trim();
  const cleanSet = setId?.trim();
  if (!cleanClient || !cleanSet || receipts.length === 0) return undefined;
  for (const r of receipts) {
    if (
      r.client_id === cleanClient &&
      r.set_id === cleanSet &&
      r.action === action &&
      (expectedBaseRevisions == null ||
        expectedBaseRevisions.has(r.base_revision))
    ) {
      return r.base_revision;
    }
  }
  return undefined;
}

function buildMergedWatchReceiptActivityDetails(
  serverSession: PresetSessionResponse,
  newReceipts: WatchMutationReceipt[]
): NonNullable<UpdatePresetSessionRequest['activity_details']> {
  const newKeys = new Set(
    newReceipts.map(
      (r) => `${r.client_id}|${r.set_id}|${r.action}|${r.base_revision}`
    )
  );
  const merged = extractWatchMutationReceipts(serverSession).filter(
    (r) =>
      !newKeys.has(`${r.client_id}|${r.set_id}|${r.action}|${r.base_revision}`)
  );
  const seenNew = new Set<string>();
  for (const r of newReceipts) {
    const key = `${r.client_id}|${r.set_id}|${r.action}|${r.base_revision}`;
    if (!seenNew.has(key)) {
      seenNew.add(key);
      merged.push(r);
    }
  }
  const bounded =
    merged.length > MAX_WATCH_SYNC_RECEIPTS
      ? merged.slice(-MAX_WATCH_SYNC_RECEIPTS)
      : merged;
  return [
    {
      provider_name: WATCH_SYNC_RECEIPT_PROVIDER,
      detail_type: WATCH_SYNC_RECEIPT_DETAIL_TYPE,
      detail_data: { receipts: bounded },
    },
  ];
}

function getOpProvenRevisionSteps(op: DetachedSetMutationOp): number[] {
  const steps = new Set<number>();
  if (
    op.provenRevisionStep != null &&
    Number.isInteger(op.provenRevisionStep) &&
    op.provenRevisionStep > 0
  ) {
    steps.add(op.provenRevisionStep);
  }
  if (Array.isArray(op.provenRevisionSteps)) {
    for (const step of op.provenRevisionSteps) {
      if (Number.isInteger(step) && step > 0) {
        steps.add(step);
      }
    }
  }
  return [...steps].sort((a, b) => a - b);
}

function setOpProvenRevisionSteps(
  op: DetachedSetMutationOp,
  stepsToAdd: Iterable<number>
): void {
  const merged = new Set<number>(getOpProvenRevisionSteps(op));
  for (const step of stepsToAdd) {
    if (Number.isInteger(step) && step > 0) {
      merged.add(step);
    }
  }
  const sorted = [...merged].sort((a, b) => a - b);
  if (sorted.length === 1) {
    op.provenRevisionStep = sorted[0];
    delete op.provenRevisionSteps;
  } else if (sorted.length > 1) {
    op.provenRevisionStep = sorted[0];
    op.provenRevisionSteps = sorted;
  }
}

function addProofSteps(
  map: Map<string, Set<number>>,
  opId: string,
  steps: Iterable<number>
): void {
  let set = map.get(opId);
  for (const step of steps) {
    if (Number.isInteger(step) && step > 0) {
      if (!set) {
        set = new Set<number>();
        map.set(opId, set);
      }
      set.add(step);
    }
  }
}

/**
 * Inspects `candidateOps` against `serverSession` and separates two concerns:
 * 1. `matchedRawRevs`: exact raw pre-write revisions backed by server-confirmed
 *    watch evidence (durable `SparkyWearOS` mutation receipt or exact watch
 *    millisecond `completed_at`), each proving at most `r -> r + 1`.
 * 2. `settledReplayOpIds`: uncertain watch replay ops that must NOT be sent
 *    through ordinary set mutation (either because a historical receipt proves
 *    they already committed—even if another device later edited the set—or
 *    because an uncertain undo lacks a receipt after the server revision moved
 *    past its pre-write baseline, so clearing the set could wipe a newer edit).
 */
function analyzeWatchReplayOps(
  serverSession: PresetSessionResponse,
  candidateOps: DetachedQueuedOp[],
  resolveExpectedRev: (rawRev: number) => number,
  confirmedProofOpIds: ReadonlySet<string>,
  confirmedBatchReplayIds: ReadonlySet<string>
): {
  matchedRawRevs: Set<number>;
  settledReplayOpIds: Set<string>;
  proofOpIds: Set<string>;
  proofStepsByOpId: Map<string, Set<number>>;
} {
  const matchedRawRevs = new Set<number>();
  const settledReplayOpIds = new Set<string>();
  const proofOpIds = new Set<string>();
  const proofStepsByOpId = new Map<string, Set<number>>();
  if (candidateOps.length === 0) {
    return {
      matchedRawRevs,
      settledReplayOpIds,
      proofOpIds,
      proofStepsByOpId,
    };
  }

  const collectReachableChainRevs = (rawRev: number): Set<number> => {
    const revs = new Set<number>([rawRev]);
    let cur = rawRev;
    while (true) {
      const next = resolveExpectedRev(cur);
      if (next > cur) {
        for (let r = cur + 1; r <= next; r += 1) {
          revs.add(r);
        }
        cur = next;
        continue;
      }
      if (matchedRawRevs.has(cur)) {
        cur += 1;
        revs.add(cur);
        continue;
      }
      break;
    }
    return revs;
  };

  const resolveWithBatchProofs = (rawRev: number): number => {
    let cur = rawRev;
    while (true) {
      const next = resolveExpectedRev(cur);
      if (next > cur) {
        cur = next;
        continue;
      }
      if (matchedRawRevs.has(cur)) {
        cur += 1;
        continue;
      }
      break;
    }
    return cur;
  };

  const receipts = extractWatchMutationReceipts(serverSession);
  const serverRev =
    serverSession.revision != null ? Number(serverSession.revision) : undefined;
  const serverSetCompletedMs = new Map<string, number>();
  for (const ex of serverSession.exercises) {
    for (const s of ex.sets) {
      if (s.id == null) continue;
      const setId = String(s.id);
      if (s.completed_at) {
        const ms = Date.parse(s.completed_at);
        if (Number.isFinite(ms)) {
          serverSetCompletedMs.set(setId, ms);
        }
      }
    }
  }

  for (const op of candidateOps) {
    if (op.kind !== 'complete' && op.kind !== 'uncomplete') continue;
    if (
      op.confirmedProofOnly === true ||
      confirmedProofOpIds.has(op.opId) ||
      confirmedBatchReplayIds.has(op.opId)
    ) {
      // Previously confirmed replay kept queued only until its revision proof
      // is durable (or already confirmed on an earlier attempt of this batch):
      // never send it through ordinary set mutation again so a later edit on
      // another device cannot be overwritten.
      settledReplayOpIds.add(op.opId);
      proofOpIds.add(op.opId);
      const opSteps = getOpProvenRevisionSteps(op);
      if (opSteps.length > 0) {
        addProofSteps(proofStepsByOpId, op.opId, opSteps);
        for (const step of opSteps) {
          matchedRawRevs.add(step);
        }
      }
      continue;
    }
    const rawRev =
      op.payload.expectedRevision != null &&
      Number.isInteger(op.payload.expectedRevision) &&
      op.payload.expectedRevision > 0
        ? op.payload.expectedRevision
        : undefined;
    const putBaseRev =
      op.payload.putBaseRevision != null &&
      Number.isInteger(op.payload.putBaseRevision) &&
      op.payload.putBaseRevision > 0
        ? op.payload.putBaseRevision
        : undefined;
    const expectedReceiptBaseRevs =
      op.payload.replay === true
        ? putBaseRev != null
          ? new Set<number>([putBaseRev])
          : rawRev != null
            ? collectReachableChainRevs(rawRev)
            : undefined
        : undefined;

    if (op.kind === 'complete') {
      const isRpeOnly = op.payload.rpeOnly === true;
      const action: 'complete' | 'rpe' = isRpeOnly ? 'rpe' : 'complete';
      const matchedReceiptRev = findWatchMutationReceiptBaseRevision(
        receipts,
        op.payload.clientId,
        op.payload.setId,
        action,
        expectedReceiptBaseRevs
      );
      if (matchedReceiptRev != null) {
        settledReplayOpIds.add(op.opId);
        matchedRawRevs.add(matchedReceiptRev);
        proofOpIds.add(op.opId);
        addProofSteps(proofStepsByOpId, op.opId, [matchedReceiptRev]);
        continue;
      }
      if (op.payload.replay !== true && !isRpeOnly) continue;
      if (isRpeOnly) {
        if (op.payload.replay === true) {
          const effectiveRev =
            putBaseRev ??
            (rawRev != null ? resolveWithBatchProofs(rawRev) : undefined);
          if (
            serverRev != null &&
            (effectiveRev == null || serverRev !== effectiveRev)
          ) {
            // Ambiguous uncertain RPE-only retry without a confirming receipt
            // after the server revision moved past its PUT baseline: settle as
            // conflict so we never overwrite a newer RPE from another device.
            settledReplayOpIds.add(op.opId);
          }
        }
        continue;
      }
      const matchedByTimestamp =
        op.payload.replay === true &&
        typeof op.payload.completedAt === 'string' &&
        op.payload.completedAt.length > 0 &&
        (() => {
          const opMs = Date.parse(op.payload.completedAt);
          const srvMs = serverSetCompletedMs.get(op.payload.setId);
          return Number.isFinite(opMs) && srvMs != null && srvMs === opMs;
        })();
      if (matchedByTimestamp) {
        // Always suppress duplicate completion replay when exact watch
        // timestamp already landed, but ONLY record a revision step from
        // timestamp alone when serverRev === actualBaseRev + 1 (proving no
        // intervening foreign revision occurred; multi-step history uses
        // durable receipts).
        settledReplayOpIds.add(op.opId);
        const actualBaseRev = putBaseRev ?? rawRev;
        if (
          actualBaseRev != null &&
          serverRev != null &&
          serverRev === actualBaseRev + 1
        ) {
          matchedRawRevs.add(actualBaseRev);
          proofOpIds.add(op.opId);
          addProofSteps(proofStepsByOpId, op.opId, [actualBaseRev]);
        }
        continue;
      }
      if (op.payload.replay === true) {
        // Standalone uncertain completions carry `putBaseRevision` (or legacy
        // `expectedRevision` without `putBaseRevision`), whereas stop-bundled
        // recovery completions carry neither. Guard standalone retries against
        // newer server revisions using exact `putBaseRev` or the resolved
        // legacy baseline while keeping retries at the proved baseline and
        // stop-bundled completions eligible.
        const effectiveRev =
          putBaseRev ??
          (rawRev != null ? resolveWithBatchProofs(rawRev) : undefined);
        if (
          effectiveRev != null &&
          serverRev != null &&
          serverRev !== effectiveRev
        ) {
          settledReplayOpIds.add(op.opId);
        }
      }
    } else {
      const isUncertainUndo = op.payload.replay === true;
      const matchedReceiptRev = findWatchMutationReceiptBaseRevision(
        receipts,
        op.payload.clientId,
        op.payload.setId,
        'uncomplete',
        expectedReceiptBaseRevs
      );
      if (matchedReceiptRev != null) {
        // Receipt proves this undo already committed at matchedReceiptRev ->
        // matchedReceiptRev + 1 regardless of the set's current state. Settle
        // without clearing again and record only that exact single step.
        settledReplayOpIds.add(op.opId);
        matchedRawRevs.add(matchedReceiptRev);
        proofOpIds.add(op.opId);
        addProofSteps(proofStepsByOpId, op.opId, [matchedReceiptRev]);
        continue;
      }
      if (isUncertainUndo) {
        const effectiveRev =
          putBaseRev ??
          (rawRev != null ? resolveWithBatchProofs(rawRev) : undefined);
        if (
          serverRev != null &&
          (effectiveRev == null || serverRev !== effectiveRev)
        ) {
          // Ambiguous uncertain undo whose PUT baseline no longer matches the
          // server without a confirming receipt: settle as conflict so we never
          // clear a newer completion made by another device, while keeping
          // uncommitted undos at their original revision retryable.
          settledReplayOpIds.add(op.opId);
        }
      }
    }
  }
  return { matchedRawRevs, settledReplayOpIds, proofOpIds, proofStepsByOpId };
}

type DetachedSetMutationOp =
  | {
      kind: 'complete';
      opId: string;
      ownerId: string;
      sessionId: string;
      payload: WatchSetCompletedPayload;
      /** Set once a server commit was proved and retained solely to finish chain persistence. */
      confirmedProofOnly?: true;
      /** Exact pre-write revision step `r` (`r -> r + 1`) proved by this confirmed op. */
      provenRevisionStep?: number;
      /** Exact pre-write revision steps when an op carries multiple proven `r -> r + 1` steps. */
      provenRevisionSteps?: number[];
    }
  | {
      kind: 'uncomplete';
      opId: string;
      ownerId: string;
      sessionId: string;
      payload: WatchSetUncompletedPayload;
      /** Set once a server commit was proved and retained solely to finish chain persistence. */
      confirmedProofOnly?: true;
      /** Exact pre-write revision step `r` (`r -> r + 1`) proved by this confirmed op. */
      provenRevisionStep?: number;
      /** Exact pre-write revision steps when an op carries multiple proven `r -> r + 1` steps. */
      provenRevisionSteps?: number[];
    };

type DetachedQueuedOp =
  | DetachedSetMutationOp
  | {
      kind: 'stop';
      opId: string;
      ownerId: string;
      sessionId: string;
      payload: WatchWorkoutStopPayload;
      /** True when enqueued before active-workout store hydration completed. */
      preHydration?: boolean;
      /** True once an unguarded finish PUT on a revisionless server returned 409. */
      revisionlessConflict?: true;
      /** In-memory flag set when persisting `revisionlessConflict` failed. */
      revisionlessConflictUnpersisted?: true;
      /** Server revision pinned at the first authorized PUT of a confirmed stop retry. */
      pinnedStopRevision?: number;
      /** In-memory flag set when persisting `pinnedStopRevision` failed so retries persist before PUT. */
      pinnedStopRevisionUnpersisted?: true;
      /** Linked review record id consumed when the wearer confirmed retrying this stop. */
      consumedConflictId?: string;
    }
  | {
      kind: 'discard';
      opId: string;
      ownerId: string;
      sessionId: string;
      payload: WatchWorkoutDiscardPayload;
      expectedRevision?: number;
    }
  | {
      kind: 'effort';
      opId: string;
      ownerId: string;
      sessionId: string;
      payload: WatchWorkoutEffortPayload;
    };

type DetachedWriteResult =
  'applied' | 'terminal' | 'retryable' | 'aborted' | 'conflict';

type LiveFinishOutcome =
  | 'settled'
  | 'retryable'
  | 'retryable_handoff'
  | 'not_live'
  | { status: 'conflict'; latestSession: PresetSessionResponse };

type PendingLiveDetachedOp = {
  op: DetachedQueuedOp;
  saveConfirmed: boolean;
  /** Present when a live replay undo is awaiting server verification/guarded PUT retry. */
  needsReplayVerification?: {
    liveStartedAt: number | null;
    completedAt: number;
  };
};

type PendingLiveStopOp = {
  op: Extract<DetachedQueuedOp, { kind: 'stop' }>;
  liveRunKey: ActiveWorkoutRunKey;
  allowDirtyLiveSave?: boolean;
  conflictRecord?: DetachedStopConflict;
  /** True once `finished_at` is already stamped and only local persistence needs retry. */
  postStampHandoffOnly?: boolean;
};

type PendingClearHandoff = {
  epoch: number;
  op: Extract<DetachedQueuedOp, { kind: 'stop' }>;
  liveRunKey: ActiveWorkoutRunKey;
  persistPromise: Promise<boolean> | null;
  failed: boolean;
};

function clearHandoffKey(
  ownerId: string,
  sessionId: string,
  opId: string
): string {
  return `${ownerId}\u0000${sessionId}\u0000${opId}`;
}

type DetachedStopConflict = {
  opId: string;
  ownerId: string;
  sessionId: string;
  payload: WatchWorkoutStopPayload;
  latestServerName: string | null;
  latestServerRevision: number | null;
  latestCompletedSets: number;
  latestTotalSets: number;
  latestFinishedAt: string | null;
  detectedAt: number;
};

const CONSUMED_STOP_CONFLICT_SETTLED_PREFIX = 'conflict:';
const SETTLED_LIVE_STOP_PREFIX = 'stop-settled:';

function settledLiveStopMarker(opId: string): string {
  return `${SETTLED_LIVE_STOP_PREFIX}${opId}`;
}

function stopConflictId(
  conflict: Pick<DetachedStopConflict, 'opId' | 'detectedAt'>
): string {
  return `${conflict.opId}@${conflict.detectedAt}`;
}

function settledStopConflictMarker(conflictId: string): string {
  return `${CONSUMED_STOP_CONFLICT_SETTLED_PREFIX}${conflictId}`;
}

function shouldDeferNativeAckUntilSettled(op: DetachedQueuedOp): boolean {
  return op.kind === 'stop' && op.payload.conflictRetryConfirmed === true;
}

function decodeStoredStopConflict(
  item: unknown,
  expectedOwnerId: string
): DetachedStopConflict | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const raw = item as Record<string, unknown>;
  if (raw.ownerId !== expectedOwnerId) return null;
  if (typeof raw.sessionId !== 'string' || raw.sessionId.trim().length === 0) {
    return null;
  }
  if (typeof raw.opId !== 'string' || raw.opId.trim().length === 0) {
    return null;
  }
  if (
    !raw.payload ||
    typeof raw.payload !== 'object' ||
    Array.isArray(raw.payload)
  ) {
    return null;
  }
  const payload = raw.payload as WatchWorkoutStopPayload;
  if (payload.sessionId !== raw.sessionId) return null;
  if (
    raw.latestServerName !== null &&
    raw.latestServerName !== undefined &&
    typeof raw.latestServerName !== 'string'
  ) {
    return null;
  }
  if (
    raw.latestServerRevision !== null &&
    raw.latestServerRevision !== undefined &&
    (typeof raw.latestServerRevision !== 'number' ||
      !Number.isSafeInteger(raw.latestServerRevision) ||
      raw.latestServerRevision <= 0)
  ) {
    return null;
  }
  if (
    typeof raw.latestCompletedSets !== 'number' ||
    !Number.isSafeInteger(raw.latestCompletedSets) ||
    raw.latestCompletedSets < 0 ||
    typeof raw.latestTotalSets !== 'number' ||
    !Number.isSafeInteger(raw.latestTotalSets) ||
    raw.latestTotalSets < 0
  ) {
    return null;
  }
  if (
    raw.latestFinishedAt !== null &&
    raw.latestFinishedAt !== undefined &&
    (typeof raw.latestFinishedAt !== 'string' ||
      raw.latestFinishedAt.trim().length === 0)
  ) {
    return null;
  }
  if (typeof raw.detectedAt !== 'number' || !Number.isFinite(raw.detectedAt)) {
    return null;
  }
  return {
    opId: raw.opId,
    ownerId: expectedOwnerId,
    sessionId: raw.sessionId,
    payload,
    latestServerName:
      typeof raw.latestServerName === 'string' &&
      raw.latestServerName.trim().length > 0
        ? raw.latestServerName
        : null,
    latestServerRevision:
      typeof raw.latestServerRevision === 'number'
        ? raw.latestServerRevision
        : null,
    latestCompletedSets: raw.latestCompletedSets,
    latestTotalSets: raw.latestTotalSets,
    latestFinishedAt:
      typeof raw.latestFinishedAt === 'string' ? raw.latestFinishedAt : null,
    detectedAt: raw.detectedAt,
  };
}

function summarizeStopConflictSession(
  session: PresetSessionResponse
): Pick<
  DetachedStopConflict,
  | 'latestServerName'
  | 'latestServerRevision'
  | 'latestCompletedSets'
  | 'latestTotalSets'
  | 'latestFinishedAt'
> {
  let completed = 0;
  let total = 0;
  for (const ex of session.exercises ?? []) {
    for (const set of ex.sets ?? []) {
      total += 1;
      if (set.completed_at != null) completed += 1;
    }
  }
  const parsedRev =
    session.revision != null ? Number(session.revision) : Number.NaN;
  const rev =
    Number.isSafeInteger(parsedRev) && parsedRev > 0 ? parsedRev : null;
  return {
    latestServerName:
      typeof session.name === 'string' && session.name.trim().length > 0
        ? session.name.trim()
        : null,
    latestServerRevision: rev,
    latestCompletedSets: completed,
    latestTotalSets: total,
    latestFinishedAt: session.finished_at ?? null,
  };
}

function liveDetachedOpKey(sessionId: string, opId: string): string {
  return `${sessionId}:${opId}`;
}

function isLiveWorkoutSaveConfirmed(
  outcome: 'saved' | 'clean' | 'failed',
  sessionId: string
): boolean {
  if (outcome === 'saved') return true;
  if (outcome !== 'clean') return false;
  const after = useActiveWorkoutStore.getState();
  return (
    after.sessionId === sessionId &&
    !after.hasUnsavedChanges &&
    after.pendingCreate == null &&
    (after.session?.exercises.length ?? 0) > 0
  );
}

type PinnedConfigResolution =
  | { status: 'ok'; config: ServerConfig }
  | { status: 'mismatch' }
  | { status: 'unavailable' };

function isTerminalClientError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  return (
    error.statusCode >= 400 &&
    error.statusCode < 500 &&
    error.statusCode !== 409 &&
    !RETRYABLE_CLIENT_STATUSES.has(error.statusCode)
  );
}

function isSessionNotFoundApiError(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.statusCode !== 404) return false;
  if (!error.body) return false;
  try {
    const parsed = JSON.parse(error.body) as { code?: unknown };
    return parsed?.code === 'SESSION_NOT_FOUND';
  } catch {
    return false;
  }
}

function nativeTypeForDetachedOp(op: DetachedQueuedOp): string {
  switch (op.kind) {
    case 'complete':
      return 'setCompleted';
    case 'uncomplete':
      return 'setUncompleted';
    case 'stop':
      return 'workoutStop';
    case 'discard':
      return 'workoutDiscard';
    case 'effort':
      return 'workoutEffort';
  }
}

type PendingNativeAck = {
  nativeType: string;
  ownerId: string;
  sessionId: string;
  opId: string;
  readyToAck: boolean;
};

async function ackNativeDetachedOpAsync(
  ack: PendingNativeAck
): Promise<boolean> {
  if (typeof WatchConnectivity?.ackDetachedWorkoutEvent !== 'function') {
    return true;
  }
  try {
    await WatchConnectivity.ackDetachedWorkoutEvent(
      ack.nativeType,
      ack.ownerId,
      ack.opId
    );
    return true;
  } catch {
    return false;
  }
}

// Long enough for the watch's queued final drain to land after the phone has
// moved on (it rides `transferUserInfo`, which can take minutes when the
// watch app is backgrounded), short enough that a stale session's buffers
// do not linger for the life of the app.
const ENDED_SESSION_RETENTION_MS = 10 * 60 * 1000;
// Live + the one just finished + one more, for "finish, start another,
// finish again" before the first drain arrives.
const MAX_TRACKED_SESSIONS = 3;
// 4xx answers that are about the request's circumstances, not its content,
// so the same telemetry will be accepted later: an expired session (the user
// signs back in), a timeout, or a rate limit from `authenticate`.
const RETRYABLE_CLIENT_STATUSES = new Set([401, 408, 429]);
// Delays between restore attempts after the saved buffer could not be read.
// Every batch stays in the native queue until then, so this only decides how
// soon the phone catches up. The last delay repeats.
const RESTORE_RETRY_DELAYS_MS = [2_000, 10_000, 30_000, 60_000, 300_000];
const DETACHED_RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000];
const MAX_SETTLED_OP_IDS_PER_SESSION = 128;
// How long restore waits for the workout store to load before going on
// without it. zustand never reports a load that failed as finished.
const HYDRATION_WAIT_MS = 10_000;
// Least time between saves of the buffer while the phone's own heart-rate
// readings arrive.
const PHONE_HEART_RATE_PERSIST_MS = 30_000;
const DETACHED_TELEMETRY_RETRY_DELAYS_MS = [
  5_000, 15_000, 45_000, 120_000, 300_000,
];
// Upper bound on how long an incomplete chunk group (`0..chunkCount-1`) can
// hold telemetry attachment before releasing partial data for upload.
const INCOMPLETE_CHUNK_GROUP_MAX_WAIT_MS = 2 * 60 * 1000;
const DETACHED_SESSION_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function compareSampleTime(
  a: WatchHeartRateSamplePayload,
  b: WatchHeartRateSamplePayload
): number {
  const ta = Date.parse(a.t);
  const tb = Date.parse(b.t);
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
    return ta - tb;
  }
  return a.t.localeCompare(b.t);
}

function validChunkMeta(payload: WatchHeartRateBatchPayload): {
  groupId: string;
  index: number;
  count: number;
} | null {
  const groupId =
    typeof payload.chunkGroupId === 'string' ? payload.chunkGroupId.trim() : '';
  const index = payload.chunkIndex;
  const count = payload.chunkCount;
  if (
    !groupId ||
    typeof count !== 'number' ||
    !Number.isInteger(count) ||
    count <= 1 ||
    typeof index !== 'number' ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= count
  ) {
    return null;
  }
  return { groupId, index, count };
}

function hasIncompleteChunkGroup(
  session: SessionTelemetry,
  exerciseEntryId: string
): boolean {
  const groups = session.pendingChunkGroups;
  if (!groups) return false;
  for (const group of Object.values(groups)) {
    if (
      group.exerciseEntryId === exerciseEntryId &&
      group.received.length < group.count
    ) {
      return true;
    }
  }
  return false;
}

function earliestIncompleteChunkGroupWaitMs(
  session: SessionTelemetry,
  exerciseEntryId: string,
  nowMs: number = Date.now()
): number | null {
  const groups = session.pendingChunkGroups;
  if (!groups) return null;
  let earliest: number | null = null;
  for (const group of Object.values(groups)) {
    if (
      group.exerciseEntryId !== exerciseEntryId ||
      group.received.length >= group.count
    ) {
      continue;
    }
    const firstSeenAt = group.firstSeenAt ?? nowMs;
    const remaining = Math.max(
      0,
      INCOMPLETE_CHUNK_GROUP_MAX_WAIT_MS - Math.max(0, nowMs - firstSeenAt)
    );
    earliest = earliest == null ? remaining : Math.min(earliest, remaining);
  }
  return earliest;
}

function hasUploadableTelemetry(
  session: SessionTelemetry,
  exerciseEntryId: string
): boolean {
  const samples = session.samples.get(exerciseEntryId);
  if (samples != null && samples.length >= 2) return true;
  if (session.energy.get(exerciseEntryId) != null) return true;
  const minutes = session.durations.get(exerciseEntryId);
  if (minutes != null && minutes > 0) return true;
  if (session.appleZones && exerciseEntryId === session.appleZoneEntryId) {
    return true;
  }
  return false;
}

function recordReleasedChunkGroup(
  session: SessionTelemetry,
  groupKey: string
): void {
  const existing = session.releasedChunkGroups ?? [];
  const next = existing.filter((key) => key !== groupKey);
  next.push(groupKey);
  session.releasedChunkGroups =
    next.length > MAX_RELEASED_CHUNK_GROUPS_PER_SESSION
      ? next.slice(-MAX_RELEASED_CHUNK_GROUPS_PER_SESSION)
      : next;
}

function pruneExpiredIncompleteChunkGroups(
  session: SessionTelemetry,
  sessionId: string,
  nowMs: number = Date.now(),
  markUnpostedOnRelease: boolean = false
): { released: boolean; earliestReleaseAtMs: number | null } {
  const groups = session.pendingChunkGroups;
  if (!groups) return { released: false, earliestReleaseAtMs: null };
  let released = false;
  let changed = false;
  let earliestReleaseAtMs: number | null = null;
  const nextGroups: NonNullable<SessionTelemetry['pendingChunkGroups']> = {};
  for (const [groupKey, group] of Object.entries(groups)) {
    if (group.received.length >= group.count) {
      released = true;
      changed = true;
      continue;
    }
    const firstSeenAt = group.firstSeenAt ?? nowMs;
    if (group.firstSeenAt == null) {
      changed = true;
    }
    const elapsed = Math.max(0, nowMs - firstSeenAt);
    if (elapsed >= INCOMPLETE_CHUNK_GROUP_MAX_WAIT_MS) {
      released = true;
      changed = true;
      recordReleasedChunkGroup(session, groupKey);
      addLog(
        `Released incomplete watch heart-rate chunk group ${groupKey} after ${Math.round(elapsed / 1000)}s wait (${group.received.length}/${group.count} chunks)`,
        'WARNING',
        [`sessionId=${sessionId}`, `exerciseEntryId=${group.exerciseEntryId}`]
      );
      continue;
    }
    const releaseAtMs = firstSeenAt + INCOMPLETE_CHUNK_GROUP_MAX_WAIT_MS;
    earliestReleaseAtMs =
      earliestReleaseAtMs == null
        ? releaseAtMs
        : Math.min(earliestReleaseAtMs, releaseAtMs);
    nextGroups[groupKey] =
      group.firstSeenAt == null ? { ...group, firstSeenAt } : group;
  }
  if (changed) {
    session.pendingChunkGroups =
      Object.keys(nextGroups).length > 0 ? nextGroups : undefined;
  }
  if (released && markUnpostedOnRelease) {
    session.unposted = true;
  }
  return { released, earliestReleaseAtMs };
}

function countNonEvictableSessions(
  sessions: Map<string, SessionTelemetry>,
  inFlightFlushes: Map<string, number>
): number {
  let count = 0;
  for (const [sessionId, session] of sessions) {
    if (
      session.endedAt == null ||
      session.unposted ||
      (inFlightFlushes.get(sessionId) ?? 0) > 0
    ) {
      count += 1;
    }
  }
  return count;
}

/**
 * Records what measured an exercise's readings. A series that both the watch
 * and the headphones added to has no single source, so it is kept as null and
 * uploaded without a label.
 */
function noteHeartRateSource(
  session: SessionTelemetry,
  exerciseEntryId: string,
  source: HeartRateSource
): void {
  if (!session.hrSources.has(exerciseEntryId)) {
    session.hrSources.set(exerciseEntryId, source);
  } else if (session.hrSources.get(exerciseEntryId) !== source) {
    session.hrSources.set(exerciseEntryId, null);
  }
}

function createSessionTelemetry(entryDate: string | null): SessionTelemetry {
  return {
    samples: new Map(),
    energy: new Map(),
    durations: new Map(),
    durationFromTimeline: false,
    handledBatchClientIds: new Set(),
    entryDate,
    unposted: false,
    endedAt: null,
    attribution: null,
    hrSources: new Map(),
  };
}

function entryDateOf(
  session: { entry_date?: string | null } | null | undefined
): string | null {
  return session?.entry_date != null ? normalizeDate(session.entry_date) : null;
}

/** Exercise entries this phone has already bound to the session. */
function phoneOwnedEntryIds(
  session: SessionTelemetry,
  liveExercises: { id: string }[] | undefined
): Set<string> {
  const ids = new Set<string>();
  for (const id of session.samples.keys()) ids.add(id);
  for (const id of session.energy.keys()) ids.add(id);
  for (const id of session.durations.keys()) ids.add(id);
  for (const step of session.attribution?.steps ?? []) {
    ids.add(step.exerciseEntryId);
  }
  for (const id of session.verifiedEntryIds ?? []) {
    ids.add(id);
  }
  for (const exercise of liveExercises ?? []) ids.add(exercise.id);
  return ids;
}

/** Set order → the exercise entry each set belongs to. */
function attributionSteps(state: {
  session: {
    type?: string;
    exercises?: { id: string; sets: { id: number | string }[] }[];
  } | null;
  steps: { setId: string }[];
}): { setId: string; exerciseEntryId: string }[] {
  const session = state.session;
  if (session == null || session.type !== 'preset' || !session.exercises) {
    return [];
  }
  const entryBySet = new Map<string, string>();
  for (const exercise of session.exercises) {
    for (const set of exercise.sets) {
      entryBySet.set(String(set.id), exercise.id);
    }
  }
  return state.steps.flatMap((step) => {
    const exerciseEntryId = entryBySet.get(step.setId);
    return exerciseEntryId ? [{ setId: step.setId, exerciseEntryId }] : [];
  });
}

/**
 * Bridges the Apple Watch's live workout tracking (Workout tab) to the
 * active-workout store and server.
 *
 * The watch never talks to the server itself — it only reports set
 * completions and heart-rate batches for whatever session
 * `useStartLiveWorkout` armed it with. A completed set is handed straight to
 * `useActiveWorkoutStore`'s own `completeSet`, which already owns rest
 * timers, PR detection and autosave dirtying for a phone-logged set — this
 * only adds the immediate flush a phone screen that isn't open would
 * otherwise wait on. Heart rate is buffered per session and exercise entry,
 * along with the active energy it measured (the watch closes a batch at every
 * exercise change, so each is tagged with the exercise it was measured
 * during), and attached once the workout ends — from either end, see
 * `flushHeartRate`. The measured energy replaces the server's
 * duration-and-sets calorie estimate for those entries.
 *
 * Buffers are kept per session, not just for the current one: the watch's
 * final drain is queued and routinely lands after the phone has ended the
 * workout, and sometimes after the next one has already started.
 *
 * `onWatchFinishedWorkout` fires when the WEARER ended the workout on the
 * watch and this hook cleared the phone's live session, with the completion
 * screen's params (null when there was nothing to celebrate) and the watch's
 * session id. The caller owns navigation — this hook is headless.
 *
 * iOS-only; a no-op everywhere else.
 */
/**
 * Mirrors a Skip or ±15s pressed on the watch onto the phone's rest. The
 * watch sends the rest's deadline before and after the change; it is applied
 * only while the phone's rest still ends at that "before" deadline, give or
 * take the transit time between the two clocks. A copy delivered twice then
 * finds the rest already moved, and a late copy finds a different rest, and
 * both are ignored rather than skipping or stretching the wrong one.
 */
const SAME_REST_TOLERANCE_MS = 3000;

function applyWatchRestChange(payload: WatchRestChangedPayload): void {
  const state = useActiveWorkoutStore.getState();
  const { rest } = state;
  if (
    state.sessionId !== payload.sessionId ||
    rest.state !== 'resting' ||
    rest.endsAt == null ||
    payload.previousEndsAt == null ||
    Math.abs(rest.endsAt - payload.previousEndsAt) > SAME_REST_TOLERANCE_MS
  ) {
    return;
  }
  if (payload.endsAt == null) {
    state.dismissRest();
    return;
  }
  const deltaSec = Math.round((payload.endsAt - rest.endsAt) / 1000);
  if (deltaSec !== 0) state.adjustRest(deltaSec);
}

/**
 * A hold countdown or stopwatch started on the watch starts the phone's
 * stopwatch from the same moment. Ignored for another session, a set already
 * logged, or a start time that cannot be right (a stale queued message).
 */
const MAX_WATCH_TIMER_AGE_MS = 3 * 60 * 60 * 1000;
/** Epoch-ms round trip through the watch is not exact to the millisecond. */
const SAME_TIMER_RUN_MS = 20;

/**
 * A watch start the phone clock moved forward (`min(startedAt, now)`). The
 * stop still names the watch's original start, so that pair is remembered
 * until the phone timer is no longer the one that start created.
 */
const clampedWatchTimerStart = new Map<
  string,
  { raw: number; stored: number }
>();

function sameTimerRun(active: number, startedAt: number): boolean {
  return Math.abs(active - startedAt) <= SAME_TIMER_RUN_MS;
}

function applyWatchSetTimerStart(payload: WatchSetTimerStartedPayload): void {
  const state = useActiveWorkoutStore.getState();
  const resolvedSetId =
    state.sessionId === payload.sessionId
      ? state.session != null
        ? resolveLiveSetId(state, payload.setId)
        : (state.adoptedTempSetIds?.[payload.setId] ?? payload.setId)
      : null;
  const now = Date.now();
  const reason =
    state.sessionId !== payload.sessionId
      ? 'another session'
      : resolvedSetId == null
        ? 'unresolved set id'
        : state.completedSetIds[resolvedSetId] != null
          ? 'set already logged'
          : !Number.isFinite(payload.startedAt)
            ? 'bad start time'
            : now - payload.startedAt > MAX_WATCH_TIMER_AGE_MS
              ? 'too old'
              : null;
  if (reason != null || resolvedSetId == null) {
    addLog(
      `Watch timer start ignored: ${reason ?? 'unresolved set id'} (set ${payload.setId})`,
      'INFO'
    );
    return;
  }
  // A queued start from an earlier arm of the same saved session must not
  // start a timer in the workout that replaced it.
  if (
    payload.armedAt != null &&
    state.watchArmedAt != null &&
    Math.abs(payload.armedAt - state.watchArmedAt) > 2000
  ) {
    return;
  }
  const before = state.setTimerStartedAt[resolvedSetId];
  const stored = Math.min(payload.startedAt, now);
  state.startSetTimer(resolvedSetId, stored);
  const after =
    useActiveWorkoutStore.getState().setTimerStartedAt[resolvedSetId];
  const renderKey = state.setRenderKeys?.[resolvedSetId];
  if (before == null && after != null) {
    if (after !== payload.startedAt) {
      if (renderKey != null && renderKey !== resolvedSetId) {
        clampedWatchTimerStart.delete(renderKey);
      }
      clampedWatchTimerStart.set(resolvedSetId, {
        raw: payload.startedAt,
        stored: after,
      });
    } else {
      clampedWatchTimerStart.delete(resolvedSetId);
      if (renderKey != null) clampedWatchTimerStart.delete(renderKey);
    }
  }
  addLog(`Watch started the timer for set ${resolvedSetId}`, 'DEBUG');
}

/** The wearer stopped the stopwatch on the watch: stop the phone's too. */
function applyWatchSetTimerStop(payload: WatchSetTimerStoppedPayload): void {
  const state = useActiveWorkoutStore.getState();
  const resolvedSetId =
    state.sessionId === payload.sessionId
      ? state.session != null
        ? resolveLiveSetId(state, payload.setId)
        : (state.adoptedTempSetIds?.[payload.setId] ?? payload.setId)
      : null;
  const active =
    resolvedSetId != null ? state.setTimerStartedAt[resolvedSetId] : undefined;
  const renderKey =
    resolvedSetId != null ? state.setRenderKeys?.[resolvedSetId] : undefined;
  const clamped =
    resolvedSetId != null
      ? (clampedWatchTimerStart.get(resolvedSetId) ??
        clampedWatchTimerStart.get(payload.setId) ??
        (renderKey != null ? clampedWatchTimerStart.get(renderKey) : undefined))
      : undefined;
  const sameRun =
    active != null &&
    Number.isFinite(payload.startedAt) &&
    (sameTimerRun(active, payload.startedAt) ||
      (clamped != null &&
        clamped.stored === active &&
        sameTimerRun(clamped.raw, payload.startedAt)));
  if (
    state.sessionId !== payload.sessionId ||
    resolvedSetId == null ||
    state.completedSetIds[resolvedSetId] != null ||
    !Number.isFinite(payload.seconds) ||
    payload.seconds <= 0 ||
    !sameRun
  ) {
    addLog(
      `Watch timer stop ignored (set ${payload.setId}, ${payload.seconds}s)`,
      'INFO'
    );
    return;
  }
  clampedWatchTimerStart.delete(resolvedSetId);
  clampedWatchTimerStart.delete(payload.setId);
  if (renderKey != null) clampedWatchTimerStart.delete(renderKey);
  // Drop the running phone timer, then keep the time the wrist measured.
  state.clearSetTimer(resolvedSetId);
  state.updateSetField(resolvedSetId, {
    duration: Math.round(payload.seconds),
  });
  addLog(`Watch stopped the timer for set ${resolvedSetId}`, 'DEBUG');
}

type DeferredLivePreflightEvent =
  | {
      kind: 'complete';
      ownerId: string;
      opId: string;
      expectedRunKey: ActiveWorkoutRunKey;
      payload: WatchSetCompletedPayload;
    }
  | {
      kind: 'uncomplete';
      ownerId: string;
      opId: string;
      expectedRunKey: ActiveWorkoutRunKey;
      payload: WatchSetUncompletedPayload;
      expectedCompletion: {
        liveStartedAt: number | null;
        completedAt: number | null;
      };
      pairedDeferredCompleteOpIds?: string[];
    }
  | {
      kind: 'stop';
      ownerId: string;
      opId: string;
      expectedRunKey: ActiveWorkoutRunKey;
      payload: WatchWorkoutStopPayload;
    };

export function useWatchWorkoutBridge(
  enabled: boolean,
  serverConnected: boolean = true,
  onTelemetryPendingChange?: (pending: boolean) => void,
  onWatchFinishedWorkout?: (
    celebration: WorkoutCelebration | null,
    sessionId: string
  ) => void
): {
  /**
   * Adds one reading measured by the phone itself (headphones with a sensor)
   * to the live workout's upload buffer, so it is posted with the workout the
   * way the watch's readings are. False when the buffer is not ready yet
   * (restore still running, no account), so the caller offers it again.
   */
  ingestPhoneHeartRate: (
    sessionId: string,
    sample: { t: string; bpm: number }
  ) => boolean;
} {
  const sessionsRef = useRef<Map<string, SessionTelemetry>>(new Map());
  // Sessions the wearer discarded on the watch. A restore that was still
  // loading, or a flush already walking its snapshot, must not bring their
  // telemetry back and attach it to an entry that stays in the diary.
  const discardedSessionsRef = useRef<Set<string>>(new Set());
  // Sessions the wearer finished on the watch, so clearing the phone's live
  // store does not echo `stopWorkout` back while the watch's finish summary,
  // effort prompt, or preset-update card is open.
  const watchStoppedSessionsRef = useRef<Set<string>>(new Set());
  const onPendingChangeRef = useRef(onTelemetryPendingChange);
  const onWatchFinishedRef = useRef(onWatchFinishedWorkout);
  // Ratings from the watch waiting for their session to be saved and its
  // entries known: session id → the rating and when it arrived.
  const pendingEffortsRef = useRef<Map<string, { rating: number; at: number }>>(
    new Map()
  );
  // Batches from a watch-started workout (with `allowDetachedSync: true`) held
  // unacked while `getWorkout(sessionId)` verifies ownership on the server,
  // paired with each batch's initial arrival timestamp so chunked wait caps are
  // never extended by detached verification latency or retries.
  const pendingDetachedBatchesRef = useRef<
    Map<string, { payload: WatchHeartRateBatchPayload; receivedAt: number }[]>
  >(new Map());
  // Earliest arrival timestamp seen for each detached chunk group
  // (`${sessionId}:${exerciseEntryId}:${groupId}`) so transient `getWorkout`
  // retries still honor the original arrival deadline.
  const detachedChunkArrivalAtRef = useRef<Map<string, number>>(new Map());
  const clearDetachedChunkArrivalsForSession = useCallback(
    (sessionId: string): void => {
      const prefix = `${sessionId}:`;
      for (const key of detachedChunkArrivalAtRef.current.keys()) {
        if (key.startsWith(prefix)) {
          detachedChunkArrivalAtRef.current.delete(key);
        }
      }
    },
    []
  );
  const resolvingDetachedSessionsRef = useRef<Map<string, symbol>>(new Map());
  const retryDetachedSessionsRef = useRef<Map<string, number>>(new Map());
  const retryDetachedTokenSeqRef = useRef(0);
  const detachedTelemetryRetryTimersRef = useRef<
    Map<string, ReturnType<typeof setTimeout>>
  >(new Map());
  const detachedTelemetryRetryAttemptsRef = useRef<Map<string, number>>(
    new Map()
  );
  const flushRetryTimersRef = useRef<
    Map<string, { timer: ReturnType<typeof setTimeout>; fireAt: number }>
  >(new Map());
  const flushRetryAttemptsRef = useRef<Map<string, number>>(new Map());
  // Per-(sessionId:exerciseEntryId) retry backoff state so an earlier
  // chunk-deadline wake-up for another exercise skips entries still in backoff.
  const flushEntryBackoffRef = useRef<
    Map<string, { attempts: number; retryAtMs: number }>
  >(new Map());
  // Epoch-scoped in-flight exercise attach keys (`${epoch}:${sessionId}:${entryId}` -> sentVersion)
  // so an expired chunk deadline for Exercise B can proceed while Exercise A's POST
  // is still in flight without issuing a duplicate POST for Exercise A, and so telemetry
  // arriving mid-POST triggers a follow-up flush with the updated snapshot.
  const inFlightFlushEntriesRef = useRef<Map<string, number>>(new Map());
  // Per-SessionTelemetry revision maps (WeakMap so pruned/discarded/replaced
  // sessions never leak entries): `dirty`/`acked` track overall mutations per
  // exercise entry, `hrDirty`/`hrAcked` track HR sample series mutations, and
  // `dataDirty`/`dataAcked` track non-zone (HR/energy/duration) mutations so
  // Apple zone repairs can omit unchanged HR samples and avoid server stale drops.
  const sessionEntryVersionsRef = useRef<
    WeakMap<
      SessionTelemetry,
      {
        generation: number;
        dirty: Map<string, number>;
        acked: Map<string, number>;
        hrDirty: Map<string, number>;
        hrAcked: Map<string, number>;
        dataDirty: Map<string, number>;
        dataAcked: Map<string, number>;
      }
    >
  >(new WeakMap());
  const nextSessionVersionGenRef = useRef(0);
  const nextEntryDirtyVersionRef = useRef(0);
  const getSessionVersionState = useCallback((session: SessionTelemetry) => {
    let state = sessionEntryVersionsRef.current.get(session);
    if (!state) {
      nextSessionVersionGenRef.current += 1;
      state = {
        generation: nextSessionVersionGenRef.current,
        dirty: new Map(),
        acked: new Map(),
        hrDirty: new Map(),
        hrAcked: new Map(),
        dataDirty: new Map(),
        dataAcked: new Map(),
      };
      sessionEntryVersionsRef.current.set(session, state);
    }
    return state;
  }, []);
  const resetSessionVersionsAfterRestore = useCallback(
    (session: SessionTelemetry): void => {
      nextSessionVersionGenRef.current += 1;
      const dirty = new Map<string, number>();
      const hrDirty = new Map<string, number>();
      const dataDirty = new Map<string, number>();
      const entryIds = new Set<string>([
        ...session.samples.keys(),
        ...session.energy.keys(),
        ...session.durations.keys(),
      ]);
      if (session.appleZones && session.appleZoneEntryId) {
        entryIds.add(session.appleZoneEntryId);
      }
      for (const entryId of entryIds) {
        nextEntryDirtyVersionRef.current += 1;
        const version = nextEntryDirtyVersionRef.current;
        dirty.set(entryId, version);
        hrDirty.set(entryId, version);
        dataDirty.set(entryId, version);
      }
      sessionEntryVersionsRef.current.set(session, {
        generation: nextSessionVersionGenRef.current,
        dirty,
        acked: new Map(),
        hrDirty,
        hrAcked: new Map(),
        dataDirty,
        dataAcked: new Map(),
      });
    },
    []
  );
  const bumpEntryDirtyVersion = useCallback(
    (
      session: SessionTelemetry,
      exerciseEntryId: string,
      kind: 'hr' | 'data' | 'zones' = 'data'
    ): void => {
      const state = getSessionVersionState(session);
      nextEntryDirtyVersionRef.current += 1;
      const version = nextEntryDirtyVersionRef.current;
      state.dirty.set(exerciseEntryId, version);
      if (kind === 'hr') {
        state.hrDirty.set(exerciseEntryId, version);
        state.dataDirty.set(exerciseEntryId, version);
      } else if (kind === 'data') {
        state.dataDirty.set(exerciseEntryId, version);
      }
    },
    [getSessionVersionState]
  );
  const getEntryDirtyVersion = useCallback(
    (session: SessionTelemetry, exerciseEntryId: string): number =>
      sessionEntryVersionsRef.current
        .get(session)
        ?.dirty.get(exerciseEntryId) ?? 0,
    []
  );
  const getEntryHrDirtyVersion = useCallback(
    (session: SessionTelemetry, exerciseEntryId: string): number =>
      sessionEntryVersionsRef.current
        .get(session)
        ?.hrDirty.get(exerciseEntryId) ?? 0,
    []
  );
  const getEntryDataDirtyVersion = useCallback(
    (session: SessionTelemetry, exerciseEntryId: string): number =>
      sessionEntryVersionsRef.current
        .get(session)
        ?.dataDirty.get(exerciseEntryId) ?? 0,
    []
  );
  const getEntryAckedVersion = useCallback(
    (session: SessionTelemetry, exerciseEntryId: string): number | undefined =>
      sessionEntryVersionsRef.current.get(session)?.acked.get(exerciseEntryId),
    []
  );
  const getEntryHrAckedVersion = useCallback(
    (session: SessionTelemetry, exerciseEntryId: string): number | undefined =>
      sessionEntryVersionsRef.current
        .get(session)
        ?.hrAcked.get(exerciseEntryId),
    []
  );
  const getEntryDataAckedVersion = useCallback(
    (session: SessionTelemetry, exerciseEntryId: string): number | undefined =>
      sessionEntryVersionsRef.current
        .get(session)
        ?.dataAcked.get(exerciseEntryId),
    []
  );
  const markEntryAckedVersion = useCallback(
    (
      session: SessionTelemetry,
      exerciseEntryId: string,
      version: number
    ): void => {
      const state = getSessionVersionState(session);
      const prev = state.acked.get(exerciseEntryId);
      if (prev === undefined || version > prev) {
        state.acked.set(exerciseEntryId, version);
      }
    },
    [getSessionVersionState]
  );
  const markEntryHrAckedVersion = useCallback(
    (
      session: SessionTelemetry,
      exerciseEntryId: string,
      version: number
    ): void => {
      const state = getSessionVersionState(session);
      const prev = state.hrAcked.get(exerciseEntryId);
      if (prev === undefined || version > prev) {
        state.hrAcked.set(exerciseEntryId, version);
      }
    },
    [getSessionVersionState]
  );
  const markEntryDataAckedVersion = useCallback(
    (
      session: SessionTelemetry,
      exerciseEntryId: string,
      version: number
    ): void => {
      const state = getSessionVersionState(session);
      const prev = state.dataAcked.get(exerciseEntryId);
      if (prev === undefined || version > prev) {
        state.dataAcked.set(exerciseEntryId, version);
      }
    },
    [getSessionVersionState]
  );
  const hasPendingTelemetryForSession = useCallback(
    (session: SessionTelemetry): boolean => {
      if (
        session.pendingChunkGroups != null &&
        Object.keys(session.pendingChunkGroups).length > 0
      ) {
        return true;
      }
      const entryIds = new Set<string>([
        ...session.samples.keys(),
        ...session.energy.keys(),
        ...session.durations.keys(),
      ]);
      if (session.appleZones && session.appleZoneEntryId) {
        entryIds.add(session.appleZoneEntryId);
      }
      for (const exerciseEntryId of entryIds) {
        if (!hasUploadableTelemetry(session, exerciseEntryId)) continue;
        const dirtyVersion = getEntryDirtyVersion(session, exerciseEntryId);
        const ackedVersion = getEntryAckedVersion(session, exerciseEntryId);
        if (ackedVersion === undefined || ackedVersion < dirtyVersion) {
          return true;
        }
      }
      return false;
    },
    [getEntryAckedVersion, getEntryDirtyVersion]
  );
  const replayRequestedDuringResolveRef = useRef<Set<string>>(new Set());
  // Ref-counted sessions currently awaiting `attachExerciseEntryWatchTelemetry`
  // inside `flushHeartRate`. Protected from eviction while their POST is in flight.
  const inFlightFlushSessionsRef = useRef<Map<string, number>>(new Map());
  // Armed discards arriving before `readWatchTelemetry` finishes restoring saved
  // buffers, reconciled against each restored session's `armedAt`.
  const pendingArmedDiscardsRef = useRef<Map<string, Set<number>>>(new Map());
  const replayPendingRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const mountedRef = useRef(true);
  const accountEpochRef = useRef(0);
  const pendingRef = useRef(false);
  // Reports "anything, for any session, still waiting on the server" — the
  // caller polls the server connection while this is true.
  const syncPendingRef = useRef(() => {
    let pending = false;
    for (const session of sessionsRef.current.values()) {
      if (session.unposted) {
        pending = true;
        break;
      }
    }
    // A rating, in-flight flush, detached watch-started telemetry, or detached
    // watch-started fallback op still waiting on the server keeps the
    // connection poll alive too.
    if (
      pendingEffortsRef.current.size > 0 ||
      inFlightFlushSessionsRef.current.size > 0 ||
      resolvingDetachedSessionsRef.current.size > 0 ||
      retryDetachedSessionsRef.current.size > 0
    ) {
      pending = true;
    }
    if (!pending) {
      for (const ops of pendingDetachedOpsRef.current.values()) {
        if (ops.length > 0) {
          pending = true;
          break;
        }
      }
    }
    if (pendingRef.current === pending) return;
    pendingRef.current = pending;
    onPendingChangeRef.current?.(pending);
  });
  // Guards a queued setCompleted transfer being delivered (and thus
  // completeSet'd) twice — WatchConnectivity makes no once-only promise.
  const handledSetClientIdsRef = useRef<Set<string>>(new Set());
  // Serializes detached Wear OS fallback mutations per sessionId so replayed
  // setCompleted, setUncompleted, stop, discard, and effort ops apply in order.
  const detachedSyncQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  // Durable queue of detached Wear OS fallback ops per sessionId, scoped to
  // ownerRef.current and persisted in AsyncStorage until the server accepts or
  // permanently rejects each op.
  const pendingDetachedOpsRef = useRef<Map<string, DetachedQueuedOp[]>>(
    new Map()
  );
  // Tracks unbroken revision transitions produced by confirmed phone-fallback
  // PUTs for watch-started sessions, so a subsequent watch discard/stop carrying
  // the pre-fallback revision stays traceable without accepting foreign edits.
  // Tracks exact proven single-step revision transitions (`r` in set means
  // `r -> r + 1` was confirmed by a phone-fallback PUT or verified watch
  // replay receipt/timestamp), so any contiguous proven chain resolves cleanly
  // while never bridging an unproven gap or double-counting a step.
  const detachedRevStepsRef = useRef<Map<string, Set<number>>>(new Map());
  // Tracks settled/confirmed detached set opIds per session alongside proven
  // revision steps in `watchDetachedRevChainKey` so a failed queue removal
  // cannot turn an already-settled operation back into a mutation on restore.
  const detachedSettledOpIdsRef = useRef<Map<string, Set<string>>>(new Map());
  const revChainVersionBySessionRef = useRef<Map<string, number>>(new Map());
  const persistedRevChainVersionBySessionRef = useRef<Map<string, number>>(
    new Map()
  );
  // Tracks replay ops already confirmed on the server whose removal is waiting
  // only on durable revision-chain persistence so retries never re-apply them.
  const confirmedProofOpIdsRef = useRef<Set<string>>(new Set());
  // Tracks ops removed from memory whose exclusion has not yet been committed
  // by a successful `persistDetachedOps` write (`sessionId -> (opId -> seq)`),
  // keeping both their session entry (16-session idle cap) and their settled
  // opIds (128-op cap) pinned until disk excludes the removed operations.
  const unpersistedQueueRemovalsRef = useRef<Map<string, Map<string, number>>>(
    new Map()
  );
  // Tracks detached ops whose native copy has not yet been confirmed removed
  // by `WatchConnectivity.ackDetachedWorkoutEvent`, keeping their settlement
  // proofs pinned until native confirms removal and retrying failed acks.
  const pendingNativeAcksRef = useRef<
    Map<string, Map<string, PendingNativeAck>>
  >(new Map());
  // Tracks owned `allowDetachedSync` set ops applied to a live phone workout
  // whose server save or durable settlement write has not yet succeeded, so
  // their native rows stay pending until durably confirmed and settle on retry.
  const pendingLiveDetachedOpsRef = useRef<Map<string, PendingLiveDetachedOp>>(
    new Map()
  );
  // Tracks owned `allowDetachedSync` live stops that returned `'retryable'`
  // on transient server failure so backoff/reconnect retries the same run.
  const pendingLiveStopsRef = useRef<Map<string, PendingLiveStopOp>>(new Map());
  // Tracks owned live set/stop events deferred when settlement storage
  // restoration failed on first read; replayed through the normal handlers
  // (with durable settlement checks) once restoration succeeds.
  const deferredLivePreflightEventsRef = useRef<
    Map<string, DeferredLivePreflightEvent>
  >(new Map());
  // Serializes deferred live-preflight drains (and pending live replay
  // verifications) per owner/epoch so concurrent flushes and fresh incoming
  // live events never overtake an in-flight deferred undo with a later stop.
  const deferredPreflightDrainRef = useRef<{
    ownerId: string;
    epoch: number;
    activeSessionId: string | null;
    activeEntry: DeferredLivePreflightEvent | null;
    activePendingOp: {
      kind: DetachedQueuedOp['kind'];
      ownerId: string;
      sessionId: string;
      opId: string;
    } | null;
    promise: Promise<void>;
  } | null>(null);
  // Tracks completion timestamps applied by replayed deferred watch completions
  // so a subsequent deferred watch undo in the same restore failure can target
  // that exact replayed timestamp without clearing newer phone completions.
  const replayedDeferredCompleteAtRef = useRef<Map<string, number>>(new Map());
  // Tracks pre-hydration detached stop ops whose server stamp already
  // succeeded on a live workout run, leaving only durable local store
  // persistence to retry before removing/acking the detached stop.
  const detachedStopHandoffRunKeyByOpIdRef = useRef<
    Map<string, ActiveWorkoutRunKey>
  >(new Map());
  // Tracks post-stamp live workout clears whose AsyncStorage durability barrier
  // has not yet succeeded, keyed by `(ownerId, sessionId, stopOpId)`. Registered
  // BEFORE `clearWorkout()` runs so a redelivery of the same unacknowledged stop
  // joins or retries this barrier instead of routing into detached sync and
  // prematurely acknowledging the native stop row.
  const pendingClearHandoffsRef = useRef<Map<string, PendingClearHandoff>>(
    new Map()
  );
  // Tracks confirmed stamp PUT commits whose post-PUT config verification hit
  // a transient storage failure (`'unavailable'`), so the revision guard stays
  // installed immediately and a retry completes the local handoff once the
  // original config is verified again without issuing another stamp PUT.
  const confirmedStampAwaitingConfigRef = useRef<
    Map<
      string,
      {
        runKey: ActiveWorkoutRunKey;
        expectedOwnerId: string | undefined;
        expectedConfig: ServerConfig | undefined;
        accountGen: number;
        finishedAt: string | null;
      }
    >
  >(new Map());
  // Tracks settled live stops (`clearHandoffKey(ownerId, sessionId, stopOpId)`)
  // before attempting native acknowledgement so a failed-ack redelivery after
  // resuming the same session retries ONLY native ack and never finishes the
  // resumed run. Also durably persisted in `detachedSettledOpIdsRef`.
  const settledLiveStopKeysRef = useRef<Set<string>>(new Set());
  // Durably persisted recoverable conflicts for confirmed watch finish retries
  // whose reviewed revision no longer matched the latest session state.
  const detachedStopConflictsRef = useRef<Map<string, DetachedStopConflict>>(
    new Map()
  );
  const stopConflictsRestoredRef = useRef(false);
  const stopConflictsRestorePromiseRef = useRef<{
    ownerId: string;
    epoch: number;
    promise: Promise<boolean>;
  } | null>(null);
  const stopConflictsDirtyRef = useRef(false);
  const detachedStorageGenerationRef = useRef<{
    ownerId: string;
    generation: number;
  } | null>(null);
  const stopConflictsPersistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const activeStopConflictAlertTokenRef = useRef<number | null>(null);
  const stopConflictAlertSeqRef = useRef(0);
  const presentNextStopConflictRef = useRef<() => void>(() => undefined);
  const detachedOpsMutationSeqRef = useRef(0);
  // Serializes AsyncStorage writes to the detached ops queue key so concurrent
  // writes cannot commit out-of-order snapshots or release newer removal pins.
  const detachedOpsPersistQueueRef = useRef<Promise<void>>(Promise.resolve());
  // Serializes AsyncStorage writes to the single detached revision-chain key so
  // concurrent session flushes cannot commit out-of-order snapshots.
  const revChainPersistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const handleHeartRateBatchRef = useRef<
    (payload: WatchHeartRateBatchPayload, receivedAtOverride?: number) => void
  >(() => undefined);
  // False until the saved buffer has been merged. A batch for a session that
  // is not live yet has to stay in the native queue so that replay can apply
  // it; acking it here drops samples the restore has not loaded.
  const restoredRef = useRef(false);
  // Active server config that owns the buffer. Writes close over it so an
  // account switch cannot land this snapshot in the next account's key.
  const ownerRef = useRef<string | null>(null);
  // Buffers detached ops arriving before the owner's saved queue has been read
  // from AsyncStorage, so newer events never overwrite or reorder saved ops.
  const detachedRestoredRef = useRef(false);
  const detachedRestorePromiseRef = useRef<{
    ownerId: string;
    epoch: number;
    promise: Promise<boolean>;
  } | null>(null);
  const bufferedDetachedOpsRef = useRef<DetachedQueuedOp[]>([]);
  // Incremented on identity switch so in-flight detached writes/flushes stop
  // immediately and never recreate a purged account's storage key.
  const detachedEpochRef = useRef(0);
  // Backed-off timer retrying pending detached ops or failed detached-queue
  // restores while the server connection remains healthy.
  const detachedRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const detachedRetryAttemptRef = useRef(0);
  // Points at `flushHeartRate` and `retryDetachedOps` below, which handlers
  // need before those callbacks are declared. Populated by the sync effect.
  const flushHeartRateRef = useRef<
    (options?: {
      respectEntryBackoff?: boolean;
      sessionId?: string;
    }) => Promise<void>
  >(() => Promise.resolve());
  const retryDetachedOpsRef = useRef<() => Promise<void>>(() =>
    Promise.resolve()
  );
  const finishLiveWorkoutRef = useRef<
    (
      payload: WatchWorkoutStopPayload,
      options?: {
        allowDirtyLiveSave?: boolean;
        expectedRunKey?: ActiveWorkoutRunKey;
        postStampHandoffOnly?: boolean;
        handoffStop?: Extract<DetachedQueuedOp, { kind: 'stop' }>;
        handoffEpoch?: number;
        onSavedRevision?: (revision: number) => void;
      }
    ) => Promise<LiveFinishOutcome>
  >(() => Promise.resolve('not_live'));
  const handleSetCompletedRef = useRef<
    (
      payload: WatchSetCompletedPayload,
      expectedRunKey?: ActiveWorkoutRunKey,
      onAppliedCompletedAt?: (completedAt: number) => void
    ) => Promise<void>
  >(() => Promise.resolve());
  const handleSetUncompletedRef = useRef<
    (
      payload: WatchSetUncompletedPayload,
      expectedCompletion?: {
        liveStartedAt: number | null;
        completedAt: number | null;
      },
      expectedRunKey?: ActiveWorkoutRunKey
    ) => Promise<void>
  >(() => Promise.resolve());
  const handleWorkoutStopRef = useRef<
    (
      payload: WatchWorkoutStopPayload,
      expectedRunKey?: ActiveWorkoutRunKey
    ) => Promise<void>
  >(() => Promise.resolve());

  const clearDetachedRetryTimer = useCallback((): void => {
    if (detachedRetryTimerRef.current != null) {
      clearTimeout(detachedRetryTimerRef.current);
      detachedRetryTimerRef.current = null;
    }
    detachedRetryAttemptRef.current = 0;
  }, []);

  const scheduleDetachedRetry = useCallback((expectedEpoch: number): void => {
    if (detachedEpochRef.current !== expectedEpoch) return;
    if (detachedRetryTimerRef.current != null) return;
    const delay =
      DETACHED_RETRY_DELAYS_MS[
        Math.min(
          detachedRetryAttemptRef.current,
          DETACHED_RETRY_DELAYS_MS.length - 1
        )
      ];
    detachedRetryAttemptRef.current += 1;
    detachedRetryTimerRef.current = setTimeout(() => {
      detachedRetryTimerRef.current = null;
      if (detachedEpochRef.current !== expectedEpoch) return;
      void retryDetachedOpsRef.current();
    }, delay);
  }, []);

  const markDetachedTelemetryRetry = useCallback((sessionId: string): void => {
    const nextToken = (retryDetachedTokenSeqRef.current += 1);
    retryDetachedSessionsRef.current.set(sessionId, nextToken);
  }, []);

  const clearDetachedTelemetryRetryTimer = useCallback(
    (sessionId: string, resetAttempts: boolean = true): void => {
      const existing = detachedTelemetryRetryTimersRef.current.get(sessionId);
      if (existing != null) {
        clearTimeout(existing);
        detachedTelemetryRetryTimersRef.current.delete(sessionId);
      }
      if (resetAttempts) {
        detachedTelemetryRetryAttemptsRef.current.delete(sessionId);
      }
    },
    []
  );

  const clearAllDetachedTelemetryRetryTimers = useCallback((): void => {
    for (const timer of detachedTelemetryRetryTimersRef.current.values()) {
      clearTimeout(timer);
    }
    detachedTelemetryRetryTimersRef.current.clear();
    detachedTelemetryRetryAttemptsRef.current.clear();
  }, []);

  const scheduleDetachedTelemetryRetry = useCallback(
    (sessionId: string, expectedOwner: string, startEpoch: number): void => {
      if (
        !mountedRef.current ||
        ownerRef.current !== expectedOwner ||
        accountEpochRef.current !== startEpoch
      ) {
        return;
      }
      clearDetachedTelemetryRetryTimer(sessionId, false);
      const attempt =
        detachedTelemetryRetryAttemptsRef.current.get(sessionId) ?? 0;
      const delay =
        DETACHED_TELEMETRY_RETRY_DELAYS_MS[
          Math.min(attempt, DETACHED_TELEMETRY_RETRY_DELAYS_MS.length - 1)
        ];
      detachedTelemetryRetryAttemptsRef.current.set(sessionId, attempt + 1);
      const timer = setTimeout(() => {
        detachedTelemetryRetryTimersRef.current.delete(sessionId);
        if (
          !mountedRef.current ||
          !restoredRef.current ||
          ownerRef.current !== expectedOwner ||
          accountEpochRef.current !== startEpoch ||
          !retryDetachedSessionsRef.current.has(sessionId)
        ) {
          return;
        }
        void replayPendingRef.current();
      }, delay);
      detachedTelemetryRetryTimersRef.current.set(sessionId, timer);
    },
    [clearDetachedTelemetryRetryTimer]
  );

  const clearFlushRetryTimer = useCallback(
    (sessionId: string, resetAttempts: boolean = true): void => {
      const existing = flushRetryTimersRef.current.get(sessionId);
      if (existing != null) {
        clearTimeout(existing.timer);
        flushRetryTimersRef.current.delete(sessionId);
      }
      if (resetAttempts) {
        flushRetryAttemptsRef.current.delete(sessionId);
        const prefix = `${sessionId}:`;
        for (const key of [...flushEntryBackoffRef.current.keys()]) {
          if (key.startsWith(prefix)) {
            flushEntryBackoffRef.current.delete(key);
          }
        }
      }
    },
    []
  );

  const clearAllFlushRetryTimers = useCallback((): void => {
    for (const entry of flushRetryTimersRef.current.values()) {
      clearTimeout(entry.timer);
    }
    flushRetryTimersRef.current.clear();
    flushRetryAttemptsRef.current.clear();
    flushEntryBackoffRef.current.clear();
  }, []);

  const scheduleFlushRetry = useCallback(
    (
      sessionId: string,
      expectedOwner: string | null,
      startEpoch: number,
      delayOverrideMs?: number
    ): void => {
      if (
        !mountedRef.current ||
        ownerRef.current !== expectedOwner ||
        accountEpochRef.current !== startEpoch
      ) {
        return;
      }
      let delay: number;
      if (delayOverrideMs != null) {
        delay = Math.max(1, delayOverrideMs);
      } else {
        const attempt = flushRetryAttemptsRef.current.get(sessionId) ?? 0;
        delay =
          DETACHED_TELEMETRY_RETRY_DELAYS_MS[
            Math.min(attempt, DETACHED_TELEMETRY_RETRY_DELAYS_MS.length - 1)
          ];
        flushRetryAttemptsRef.current.set(sessionId, attempt + 1);
      }
      const fireAt = Date.now() + delay;
      const existing = flushRetryTimersRef.current.get(sessionId);
      if (existing != null) {
        if (existing.fireAt <= fireAt) {
          return;
        }
        clearTimeout(existing.timer);
        flushRetryTimersRef.current.delete(sessionId);
      }
      const timer = setTimeout(() => {
        if (flushRetryTimersRef.current.get(sessionId)?.timer === timer) {
          flushRetryTimersRef.current.delete(sessionId);
        }
        if (
          !mountedRef.current ||
          !restoredRef.current ||
          ownerRef.current !== expectedOwner ||
          accountEpochRef.current !== startEpoch
        ) {
          return;
        }
        const current = sessionsRef.current.get(sessionId);
        const hasPendingChunks =
          current?.pendingChunkGroups != null &&
          Object.keys(current.pendingChunkGroups).length > 0;
        if (!current || (!current.unposted && !hasPendingChunks)) return;
        void flushHeartRateRef.current({
          respectEntryBackoff: true,
          sessionId,
        });
      }, delay);
      flushRetryTimersRef.current.set(sessionId, { timer, fireAt });
    },
    []
  );

  const recordProvenRevSteps = useCallback(
    (sessionId: string, stepsToAdd: Iterable<number>): boolean => {
      const existing = detachedRevStepsRef.current.get(sessionId);
      const nextSet = existing ? new Set<number>(existing) : new Set<number>();
      let changed = false;
      for (const step of stepsToAdd) {
        if (Number.isInteger(step) && step > 0 && !nextSet.has(step)) {
          nextSet.add(step);
          changed = true;
        }
      }
      if (!changed) return false;
      // Refresh LRU insertion order so the updated session stays at the tail of
      // the 16-entry persisted snapshot.
      detachedRevStepsRef.current.delete(sessionId);
      detachedRevStepsRef.current.set(sessionId, nextSet);
      const nextVer =
        (revChainVersionBySessionRef.current.get(sessionId) ?? 0) + 1;
      revChainVersionBySessionRef.current.delete(sessionId);
      revChainVersionBySessionRef.current.set(sessionId, nextVer);
      return true;
    },
    []
  );

  const trackPendingNativeAck = useCallback(
    (op: DetachedQueuedOp, readyToAck: boolean): PendingNativeAck | null => {
      if (typeof WatchConnectivity?.ackDetachedWorkoutEvent !== 'function') {
        return null;
      }
      let byOp = pendingNativeAcksRef.current.get(op.sessionId);
      if (!byOp) {
        byOp = new Map<string, PendingNativeAck>();
        pendingNativeAcksRef.current.set(op.sessionId, byOp);
      }
      const existing = byOp.get(op.opId);
      if (existing) {
        if (readyToAck) existing.readyToAck = true;
        return existing;
      }
      const entry: PendingNativeAck = {
        nativeType: nativeTypeForDetachedOp(op),
        ownerId: op.ownerId,
        sessionId: op.sessionId,
        opId: op.opId,
        readyToAck,
      };
      byOp.set(op.opId, entry);
      return entry;
    },
    []
  );

  const attemptNativeAck = useCallback(
    async (ack: PendingNativeAck): Promise<boolean> => {
      const ok = await ackNativeDetachedOpAsync(ack);
      if (ok) {
        const byOp = pendingNativeAcksRef.current.get(ack.sessionId);
        if (byOp && byOp.get(ack.opId) === ack) {
          byOp.delete(ack.opId);
          if (byOp.size === 0) {
            pendingNativeAcksRef.current.delete(ack.sessionId);
          }
        }
      }
      return ok;
    },
    []
  );

  const hasReadyPendingNativeAcks = useCallback((ownerId?: string): boolean => {
    for (const byOp of pendingNativeAcksRef.current.values()) {
      for (const ack of byOp.values()) {
        if (ack.readyToAck && (ownerId == null || ack.ownerId === ownerId)) {
          return true;
        }
      }
    }
    return false;
  }, []);

  const hasPendingSettledStopsForOwner = useCallback(
    (ownerId: string): boolean => {
      const pendingStops =
        useActiveWorkoutStore.getState()?.pendingSettledWatchStops;
      return (
        Array.isArray(pendingStops) &&
        pendingStops.some((item) => item.ownerId === ownerId)
      );
    },
    []
  );

  const hasPendingLiveVerificationForSession = useCallback(
    (ownerId: string, sessionId: string): boolean => {
      for (const entry of pendingLiveDetachedOpsRef.current.values()) {
        if (
          entry.op.ownerId === ownerId &&
          entry.op.sessionId === sessionId &&
          entry.needsReplayVerification != null
        ) {
          return true;
        }
      }
      return false;
    },
    []
  );

  const hasDeferredPreflightForSession = useCallback(
    (ownerId: string, sessionId: string): boolean => {
      for (const entry of deferredLivePreflightEventsRef.current.values()) {
        if (
          entry.ownerId === ownerId &&
          entry.payload.sessionId === sessionId
        ) {
          return true;
        }
      }
      return false;
    },
    []
  );

  const isDeferredDrainActiveForSession = useCallback(
    (ownerId: string, epoch: number, sessionId: string): boolean => {
      const active = deferredPreflightDrainRef.current;
      return (
        active != null &&
        active.ownerId === ownerId &&
        active.epoch === epoch &&
        (active.activeSessionId === sessionId ||
          hasDeferredPreflightForSession(ownerId, sessionId))
      );
    },
    [hasDeferredPreflightForSession]
  );

  const isDeferredPreflightEventActiveOrQueued = useCallback(
    (
      kind: 'complete' | 'uncomplete' | 'stop',
      ownerId: string,
      sessionId: string,
      opId: string,
      epoch: number
    ): boolean => {
      const deferKey = `${kind}:${ownerId}:${sessionId}:${opId}`;
      if (deferredLivePreflightEventsRef.current.has(deferKey)) {
        return true;
      }
      const active = deferredPreflightDrainRef.current;
      if (
        active == null ||
        active.ownerId !== ownerId ||
        active.epoch !== epoch
      ) {
        return false;
      }
      if (
        active.activeEntry != null &&
        active.activeEntry.kind === kind &&
        active.activeEntry.ownerId === ownerId &&
        active.activeEntry.payload.sessionId === sessionId &&
        active.activeEntry.opId === opId
      ) {
        return true;
      }
      return (
        active.activePendingOp != null &&
        active.activePendingOp.kind === kind &&
        active.activePendingOp.ownerId === ownerId &&
        active.activePendingOp.sessionId === sessionId &&
        active.activePendingOp.opId === opId
      );
    },
    []
  );

  const isDetachedWorkDrained = useCallback(
    (ownerId: string): boolean =>
      stopConflictsRestoredRef.current &&
      !stopConflictsDirtyRef.current &&
      !hasPendingSettledStopsForOwner(ownerId) &&
      pendingDetachedOpsRef.current.size === 0 &&
      pendingLiveDetachedOpsRef.current.size === 0 &&
      pendingLiveStopsRef.current.size === 0 &&
      deferredLivePreflightEventsRef.current.size === 0 &&
      deferredPreflightDrainRef.current == null &&
      unpersistedQueueRemovalsRef.current.size === 0 &&
      !hasReadyPendingNativeAcks(ownerId),
    [hasPendingSettledStopsForOwner, hasReadyPendingNativeAcks]
  );

  const flushReadyPendingNativeAcks = useCallback(
    async (ownerId: string, expectedEpoch: number): Promise<boolean> => {
      let allAcked = true;
      const toAck: PendingNativeAck[] = [];
      for (const byOp of pendingNativeAcksRef.current.values()) {
        for (const ack of byOp.values()) {
          if (ack.readyToAck && ack.ownerId === ownerId) {
            toAck.push(ack);
          }
        }
      }
      for (const ack of toAck) {
        if (detachedEpochRef.current !== expectedEpoch) return false;
        const ok = await attemptNativeAck(ack);
        if (!ok) allAcked = false;
      }
      return allAcked;
    },
    [attemptNativeAck]
  );

  const pinUnpersistedQueueRemovals = useCallback(
    (sessionId: string, opIds: Iterable<string>): void => {
      const seq = ++detachedOpsMutationSeqRef.current;
      let byOp = unpersistedQueueRemovalsRef.current.get(sessionId);
      for (const rawId of opIds) {
        const id = rawId.trim();
        if (!id) continue;
        if (!byOp) {
          byOp = new Map<string, number>();
          unpersistedQueueRemovalsRef.current.set(sessionId, byOp);
        }
        byOp.set(id, seq);
      }
    },
    []
  );

  const recordSettledOpIds = useCallback(
    (sessionId: string, opIdsToAdd: Iterable<string>): boolean => {
      const existing = detachedSettledOpIdsRef.current.get(sessionId);
      const nextSet = existing ? new Set<string>(existing) : new Set<string>();
      let changed = false;
      for (const rawId of opIdsToAdd) {
        const id = rawId.trim();
        if (id && !nextSet.has(id)) {
          nextSet.add(id);
          changed = true;
        }
      }
      if (!changed) return false;
      // Apply the 128-entry cap only to opIds whose queue removal has already
      // committed to disk; keep any still-pending or unpersisted-removal opIds
      // pinned so a failing queue write cannot expose them on restart.
      const pinnedOpIds = new Set<string>([
        ...(unpersistedQueueRemovalsRef.current.get(sessionId)?.keys() ?? []),
        ...(pendingNativeAcksRef.current.get(sessionId)?.keys() ?? []),
      ]);
      for (const ackOpId of pendingNativeAcksRef.current
        .get(sessionId)
        ?.keys() ?? []) {
        pinnedOpIds.add(settledLiveStopMarker(ackOpId));
      }
      for (const pendingOp of pendingDetachedOpsRef.current.get(sessionId) ??
        []) {
        pinnedOpIds.add(pendingOp.opId);
      }
      for (const entry of pendingLiveDetachedOpsRef.current.values()) {
        if (entry.op.sessionId === sessionId) {
          pinnedOpIds.add(entry.op.opId);
        }
      }
      const unpinnedIds: string[] = [];
      const keptPinnedIds: string[] = [];
      for (const id of nextSet) {
        if (pinnedOpIds.has(id)) {
          keptPinnedIds.push(id);
        } else {
          unpinnedIds.push(id);
        }
      }
      const maxUnpinned = Math.max(
        0,
        MAX_SETTLED_OP_IDS_PER_SESSION - keptPinnedIds.length
      );
      const prunedSet = new Set<string>([
        ...(maxUnpinned > 0 ? unpinnedIds.slice(-maxUnpinned) : []),
        ...keptPinnedIds,
      ]);
      detachedSettledOpIdsRef.current.delete(sessionId);
      detachedSettledOpIdsRef.current.set(sessionId, prunedSet);
      const nextVer =
        (revChainVersionBySessionRef.current.get(sessionId) ?? 0) + 1;
      revChainVersionBySessionRef.current.delete(sessionId);
      revChainVersionBySessionRef.current.set(sessionId, nextVer);
      return true;
    },
    []
  );

  const isSessionProofPersisted = useCallback((sessionId: string): boolean => {
    const curVer = revChainVersionBySessionRef.current.get(sessionId) ?? 0;
    if (curVer === 0) return true;
    const savedVer =
      persistedRevChainVersionBySessionRef.current.get(sessionId) ?? 0;
    return savedVer >= curVer;
  }, []);

  const isOpDurablySettled = useCallback(
    (op: DetachedQueuedOp): boolean => {
      if (op.kind === 'stop') {
        if (!isSessionProofPersisted(op.sessionId)) return false;
        const settled = detachedSettledOpIdsRef.current.get(op.sessionId);
        return settled?.has(settledLiveStopMarker(op.opId)) === true;
      }
      if (op.kind !== 'complete' && op.kind !== 'uncomplete') return false;
      if (!isSessionProofPersisted(op.sessionId)) return false;
      const settled = detachedSettledOpIdsRef.current.get(op.sessionId);
      if (!settled || !settled.has(op.opId)) return false;
      const persistedSteps = detachedRevStepsRef.current.get(op.sessionId);
      const opSteps = getOpProvenRevisionSteps(op);
      return opSteps.every((step) => persistedSteps?.has(step) === true);
    },
    [isSessionProofPersisted]
  );

  const markOpsConfirmedProofOnly = useCallback(
    (
      sessionId: string,
      ownerId: string,
      expectedEpoch: number,
      opIds: ReadonlySet<string>,
      stepsByOpId: ReadonlyMap<string, ReadonlySet<number>>
    ): boolean => {
      let markedAny = false;
      const currentSessionOps = pendingDetachedOpsRef.current.get(sessionId);
      if (currentSessionOps) {
        for (const op of currentSessionOps) {
          if (
            op.ownerId === ownerId &&
            opIds.has(op.opId) &&
            (op.kind === 'complete' || op.kind === 'uncomplete')
          ) {
            op.confirmedProofOnly = true;
            const steps = stepsByOpId.get(op.opId);
            if (steps && steps.size > 0) {
              setOpProvenRevisionSteps(op, steps);
            }
            markedAny = true;
          }
        }
      }
      if (detachedEpochRef.current === expectedEpoch) {
        for (const id of opIds) {
          confirmedProofOpIdsRef.current.add(id);
        }
      }
      return markedAny;
    },
    []
  );

  const persistDetachedRevChain = useCallback(
    (
      ownerId: string,
      expectedEpoch: number,
      requiredSessionId?: string
    ): Promise<boolean> => {
      const run = async (): Promise<boolean> => {
        if (!ownerId || !detachedRestoredRef.current) return false;
        if (detachedEpochRef.current !== expectedEpoch) return false;
        const orderedSessionIds = new Set<string>([
          ...revChainVersionBySessionRef.current.keys(),
          ...detachedRevStepsRef.current.keys(),
          ...detachedSettledOpIdsRef.current.keys(),
        ]);
        const allEntries: [string, Set<number>, Set<string>][] = [];
        for (const sid of orderedSessionIds) {
          const steps =
            detachedRevStepsRef.current.get(sid) ?? new Set<number>();
          const settled =
            detachedSettledOpIdsRef.current.get(sid) ?? new Set<string>();
          if (steps.size > 0 || settled.size > 0) {
            allEntries.push([sid, steps, settled]);
          }
        }
        // Pin proofs and settled opIds for every session that still has pending
        // operations or an unpersisted queue removal (plus any explicitly
        // required session) before capping idle sessions to 16.
        const pinnedIds = new Set<string>([
          ...pendingDetachedOpsRef.current.keys(),
          ...unpersistedQueueRemovalsRef.current.keys(),
          ...pendingNativeAcksRef.current.keys(),
          ...Array.from(
            pendingLiveDetachedOpsRef.current.values(),
            (entry) => entry.op.sessionId
          ),
        ]);
        if (requiredSessionId) pinnedIds.add(requiredSessionId);
        const pinnedEntries = allEntries.filter(([sid]) => pinnedIds.has(sid));
        const unpinnedEntries = allEntries.filter(
          ([sid]) => !pinnedIds.has(sid)
        );
        const maxUnpinned = Math.max(0, 16 - pinnedEntries.length);
        const entries = [
          ...(maxUnpinned > 0 ? unpinnedEntries.slice(-maxUnpinned) : []),
          ...pinnedEntries,
        ];
        const snapshotVersions = new Map<string, number>();
        const serialized = entries.map(([sid, steps, settled]) => {
          snapshotVersions.set(
            sid,
            revChainVersionBySessionRef.current.get(sid) ?? 0
          );
          return [
            sid,
            {
              provenSteps: [...steps].sort((a, b) => a - b),
              ...(settled.size > 0 ? { settledOpIds: [...settled] } : {}),
            },
          ] as [string, { provenSteps: number[]; settledOpIds?: string[] }];
        });
        if (detachedEpochRef.current !== expectedEpoch) return false;
        const genEntry = detachedStorageGenerationRef.current;
        if (
          !genEntry ||
          genEntry.ownerId !== ownerId ||
          getWatchDetachedStorageGeneration(ownerId) !== genEntry.generation
        ) {
          return false;
        }
        const persisted = await writeWatchDetachedStorage(
          'revChain',
          ownerId,
          genEntry.generation,
          serialized.length === 0 ? null : JSON.stringify(serialized)
        );
        if (!persisted) return false;
        if (detachedEpochRef.current === expectedEpoch) {
          // Replace the saved-version map in place with the exact committed
          // snapshot so evicted sessions are never treated as still persisted
          // and effect cleanup closures always clear the live Map instance.
          const persistedVersions =
            persistedRevChainVersionBySessionRef.current;
          persistedVersions.clear();
          for (const [sid, ver] of snapshotVersions) {
            persistedVersions.set(sid, ver);
          }
        }
        return requiredSessionId
          ? isSessionProofPersisted(requiredSessionId)
          : true;
      };
      const next = revChainPersistQueueRef.current
        .catch(() => undefined)
        .then(run);
      revChainPersistQueueRef.current = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
    [isSessionProofPersisted]
  );

  const isLiveStopSettled = useCallback(
    (ownerId: string, sessionId: string, opId: string): boolean => {
      const key = clearHandoffKey(ownerId, sessionId, opId);
      // Do not treat an in-process clear as settled until its local clear
      // handoff persistence barrier finishes; otherwise a failed clear write
      // could ack the native stop before the workout clear hits disk.
      if (pendingClearHandoffsRef.current.has(key)) {
        return false;
      }
      if (settledLiveStopKeysRef.current.has(key)) {
        return true;
      }
      const pendingSettled =
        useActiveWorkoutStore.getState()?.pendingSettledWatchStops;
      if (
        Array.isArray(pendingSettled) &&
        pendingSettled.some(
          (item) =>
            item.ownerId === ownerId &&
            item.sessionId === sessionId &&
            item.stopOpId === opId
        )
      ) {
        return true;
      }
      const ownerMatches =
        detachedRestoredRef.current &&
        (detachedStorageGenerationRef.current?.ownerId === ownerId ||
          ownerRef.current === ownerId);
      if (!ownerMatches) return false;
      return (
        detachedSettledOpIdsRef.current
          .get(sessionId)
          ?.has(settledLiveStopMarker(opId)) === true
      );
    },
    []
  );

  const markLiveStopSettled = useCallback(
    async (
      stopOp: Extract<DetachedQueuedOp, { kind: 'stop' }>,
      expectedEpoch: number
    ): Promise<boolean> => {
      // Validate account ownership and epoch BEFORE mutating settlement state
      // so a stale continuation after an account switch cannot pollute the new
      // account's maps or rev-chain snapshot.
      if (
        detachedEpochRef.current !== expectedEpoch ||
        (ownerRef.current != null && ownerRef.current !== stopOp.ownerId) ||
        (detachedStorageGenerationRef.current != null &&
          detachedStorageGenerationRef.current.ownerId !== stopOp.ownerId)
      ) {
        return false;
      }
      // Track the native ack (unready) BEFORE recording the settled marker so
      // `recordSettledOpIds` pins it against the 128-entry cap.
      trackPendingNativeAck(stopOp, false);
      const key = clearHandoffKey(
        stopOp.ownerId,
        stopOp.sessionId,
        stopOp.opId
      );
      settledLiveStopKeysRef.current.add(key);
      recordSettledOpIds(stopOp.sessionId, [
        settledLiveStopMarker(stopOp.opId),
      ]);
      if (!detachedRestoredRef.current) {
        return false;
      }
      const isDurable =
        isSessionProofPersisted(stopOp.sessionId) ||
        ((await persistDetachedRevChain(
          stopOp.ownerId,
          expectedEpoch,
          stopOp.sessionId
        )) &&
          detachedEpochRef.current === expectedEpoch);
      if (isDurable) {
        const liveStore = useActiveWorkoutStore.getState();
        if (typeof liveStore?.clearPendingSettledWatchStop === 'function') {
          liveStore.clearPendingSettledWatchStop(
            stopOp.ownerId,
            stopOp.sessionId,
            stopOp.opId
          );
        }
        return true;
      }
      return false;
    },
    [
      isSessionProofPersisted,
      persistDetachedRevChain,
      recordSettledOpIds,
      trackPendingNativeAck,
    ]
  );

  const promotePendingSettledWatchStops = useCallback(
    async (ownerId: string, expectedEpoch: number): Promise<boolean> => {
      const pendingStops =
        useActiveWorkoutStore.getState()?.pendingSettledWatchStops;
      if (!Array.isArray(pendingStops) || pendingStops.length === 0) {
        return true;
      }
      const matchingStops = pendingStops.filter(
        (item) => item.ownerId === ownerId
      );
      if (matchingStops.length === 0) {
        return true;
      }
      if (
        detachedEpochRef.current !== expectedEpoch ||
        !detachedRestoredRef.current ||
        (ownerRef.current != null && ownerRef.current !== ownerId) ||
        (detachedStorageGenerationRef.current != null &&
          detachedStorageGenerationRef.current.ownerId !== ownerId)
      ) {
        return false;
      }
      let allPromoted = true;
      for (const pendingSettled of matchingStops) {
        if (detachedEpochRef.current !== expectedEpoch) return false;
        const key = clearHandoffKey(
          pendingSettled.ownerId,
          pendingSettled.sessionId,
          pendingSettled.stopOpId
        );
        const clearEntry = pendingClearHandoffsRef.current.get(key);
        if (clearEntry != null) {
          // Join the matching in-process clear handoff before writing
          // detached rev-chain settlement proof so a failed local clear never
          // promotes and acks the stop prematurely.
          let clearPersisted: boolean;
          if (clearEntry.persistPromise != null) {
            clearPersisted = await clearEntry.persistPromise;
          } else {
            const retryPromise = persistActiveWorkoutStoreNow();
            clearEntry.persistPromise = retryPromise;
            clearPersisted = await retryPromise;
          }
          if (detachedEpochRef.current !== expectedEpoch) return false;
          if (!clearPersisted) {
            clearEntry.failed = true;
            clearEntry.persistPromise = null;
            allPromoted = false;
            continue;
          }
        }
        const promotedStopOp: Extract<DetachedQueuedOp, { kind: 'stop' }> = {
          kind: 'stop',
          opId: pendingSettled.stopOpId,
          ownerId: pendingSettled.ownerId,
          sessionId: pendingSettled.sessionId,
          payload: {
            clientId: pendingSettled.stopOpId,
            sessionId: pendingSettled.sessionId,
            ownerId: pendingSettled.ownerId,
            allowDetachedSync: true,
          },
        };
        // Pin this stop in `pendingNativeAcksRef` BEFORE recording its settled
        // marker so neither the 16-session rev-chain cap nor the 128-op cap can
        // evict it before native acknowledgement completes.
        trackPendingNativeAck(promotedStopOp, false);
        settledLiveStopKeysRef.current.add(key);
        recordSettledOpIds(pendingSettled.sessionId, [
          settledLiveStopMarker(pendingSettled.stopOpId),
        ]);
        const proofSaved =
          isSessionProofPersisted(pendingSettled.sessionId) ||
          (await persistDetachedRevChain(
            ownerId,
            expectedEpoch,
            pendingSettled.sessionId
          ));
        if (detachedEpochRef.current !== expectedEpoch) return false;
        if (proofSaved) {
          if (
            clearEntry != null &&
            pendingClearHandoffsRef.current.get(key) === clearEntry
          ) {
            pendingClearHandoffsRef.current.delete(key);
          }
          const liveStore = useActiveWorkoutStore.getState();
          if (typeof liveStore?.clearPendingSettledWatchStop === 'function') {
            liveStore.clearPendingSettledWatchStop(
              pendingSettled.ownerId,
              pendingSettled.sessionId,
              pendingSettled.stopOpId
            );
          }
          const stillQueuedInDetachedOps =
            pendingDetachedOpsRef.current
              .get(pendingSettled.sessionId)
              ?.some((op) => op.opId === pendingSettled.stopOpId) === true;
          if (!stillQueuedInDetachedOps) {
            const ack = trackPendingNativeAck(promotedStopOp, true);
            if (ack && !(await attemptNativeAck(ack))) {
              allPromoted = false;
            }
          }
        } else {
          if (clearEntry != null) {
            clearEntry.failed = true;
            clearEntry.persistPromise = null;
          }
          allPromoted = false;
        }
      }
      return allPromoted;
    },
    [
      attemptNativeAck,
      isSessionProofPersisted,
      persistDetachedRevChain,
      recordSettledOpIds,
      trackPendingNativeAck,
    ]
  );

  const resolveWatchRevisionChain = useCallback(
    (sessionId: string, watchExpectedRev: number): number => {
      const steps = detachedRevStepsRef.current.get(sessionId);
      if (!steps || steps.size === 0) return watchExpectedRev;
      let cur = watchExpectedRev;
      while (steps.has(cur)) {
        cur += 1;
      }
      return cur;
    },
    []
  );

  // Records exact proven single-step transitions `r -> r + 1` backed by
  // server-confirmed watch evidence (durable receipt or exact millisecond
  // `completed_at`). Because each proof adds only its exact raw step `r` into
  // a Set, steps arriving across separate flushes or first observed on a 409
  // retry join contiguously without ever bridging an unproven gap or
  // double-counting a previously applied transition.
  const reconcileMatchedWatchReplays = useCallback(
    (
      sessionId: string,
      serverSession: PresetSessionResponse,
      candidateOps: DetachedQueuedOp[],
      confirmedBatchReplayIds: ReadonlySet<string>
    ): {
      settledReplayOpIds: Set<string>;
      proofOpIds: Set<string>;
      proofStepsByOpId: Map<string, Set<number>>;
      chainUpdated: boolean;
    } => {
      if (candidateOps.length === 0) {
        return {
          settledReplayOpIds: new Set<string>(),
          proofOpIds: new Set<string>(),
          proofStepsByOpId: new Map<string, Set<number>>(),
          chainUpdated: false,
        };
      }
      const {
        matchedRawRevs,
        settledReplayOpIds,
        proofOpIds,
        proofStepsByOpId,
      } = analyzeWatchReplayOps(
        serverSession,
        candidateOps,
        (rawRev) => resolveWatchRevisionChain(sessionId, rawRev),
        confirmedProofOpIdsRef.current,
        confirmedBatchReplayIds
      );
      const chainUpdated =
        matchedRawRevs.size > 0
          ? recordProvenRevSteps(sessionId, matchedRawRevs)
          : false;
      return {
        settledReplayOpIds,
        proofOpIds,
        proofStepsByOpId,
        chainUpdated,
      };
    },
    [recordProvenRevSteps, resolveWatchRevisionChain]
  );

  const persistDetachedOps = useCallback(
    (ownerId: string, expectedEpoch: number): Promise<boolean> => {
      const run = async (): Promise<boolean> => {
        if (!ownerId || !detachedRestoredRef.current) return false;
        if (detachedEpochRef.current !== expectedEpoch) return false;
        const snapshotSeq = detachedOpsMutationSeqRef.current;
        const flat: DetachedQueuedOp[] = [];
        for (const ops of pendingDetachedOpsRef.current.values()) {
          for (const op of ops) {
            if (op.ownerId === ownerId) flat.push(op);
          }
        }
        if (detachedEpochRef.current !== expectedEpoch) return false;
        const genEntry = detachedStorageGenerationRef.current;
        if (
          !genEntry ||
          genEntry.ownerId !== ownerId ||
          getWatchDetachedStorageGeneration(ownerId) !== genEntry.generation
        ) {
          return false;
        }
        const persisted = await writeWatchDetachedStorage(
          'ops',
          ownerId,
          genEntry.generation,
          flat.length === 0 ? null : JSON.stringify(flat)
        );
        if (!persisted) {
          // In-memory queue still retries on reconnect; keep native copy unacked.
          return false;
        }
        if (detachedEpochRef.current === expectedEpoch) {
          for (const [sid, byOp] of [
            ...unpersistedQueueRemovalsRef.current.entries(),
          ]) {
            for (const [opId, removedSeq] of [...byOp.entries()]) {
              if (removedSeq <= snapshotSeq) {
                byOp.delete(opId);
              }
            }
            if (byOp.size === 0) {
              unpersistedQueueRemovalsRef.current.delete(sid);
            }
          }
          for (const op of flat) {
            if (shouldDeferNativeAckUntilSettled(op)) continue;
            const ack = pendingNativeAcksRef.current
              .get(op.sessionId)
              ?.get(op.opId);
            if (ack) {
              ack.readyToAck = true;
            }
          }
        }
        return true;
      };
      const next = detachedOpsPersistQueueRef.current
        .catch(() => undefined)
        .then(run);
      detachedOpsPersistQueueRef.current = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
    []
  );

  const persistDetachedStopConflicts = useCallback(
    (ownerId: string, expectedEpoch: number): Promise<boolean> => {
      const run = async (): Promise<boolean> => {
        if (
          !ownerId ||
          !detachedRestoredRef.current ||
          !stopConflictsRestoredRef.current
        ) {
          return false;
        }
        if (detachedEpochRef.current !== expectedEpoch) return false;
        const genEntry = detachedStorageGenerationRef.current;
        if (
          !genEntry ||
          genEntry.ownerId !== ownerId ||
          getWatchDetachedStorageGeneration(ownerId) !== genEntry.generation
        ) {
          return false;
        }
        const flat: DetachedStopConflict[] = [];
        for (const conflict of detachedStopConflictsRef.current.values()) {
          if (conflict.ownerId === ownerId) flat.push(conflict);
        }
        if (detachedEpochRef.current !== expectedEpoch) return false;
        return writeWatchDetachedStorage(
          'stopConflicts',
          ownerId,
          genEntry.generation,
          flat.length === 0 ? null : JSON.stringify(flat)
        );
      };
      const next = stopConflictsPersistQueueRef.current
        .catch(() => undefined)
        .then(run);
      stopConflictsPersistQueueRef.current = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
    []
  );

  const ensureStopConflictsRestored = useCallback(
    async (ownerId: string, expectedEpoch: number): Promise<boolean> => {
      if (!ownerId || detachedEpochRef.current !== expectedEpoch) return false;
      if (stopConflictsRestoredRef.current) return true;
      const inFlight = stopConflictsRestorePromiseRef.current;
      if (
        inFlight &&
        inFlight.ownerId === ownerId &&
        inFlight.epoch === expectedEpoch
      ) {
        return inFlight.promise;
      }
      if (
        !detachedStorageGenerationRef.current ||
        detachedStorageGenerationRef.current.ownerId !== ownerId
      ) {
        detachedStorageGenerationRef.current = {
          ownerId,
          generation: getWatchDetachedStorageGeneration(ownerId),
        };
      }
      const expectedConflictGen =
        detachedStorageGenerationRef.current.generation;
      let restorePromise: Promise<boolean> | undefined;
      restorePromise = (async (): Promise<boolean> => {
        try {
          const rawStopConflicts = await AsyncStorage.getItem(
            watchDetachedStopConflictsKey(ownerId)
          );
          if (
            detachedEpochRef.current !== expectedEpoch ||
            getWatchDetachedStorageGeneration(ownerId) !== expectedConflictGen
          ) {
            return false;
          }
          const pendingConsumedIds = new Set<string>();
          for (const ops of pendingDetachedOpsRef.current.values()) {
            for (const op of ops) {
              if (
                op.ownerId === ownerId &&
                op.kind === 'stop' &&
                op.consumedConflictId
              ) {
                pendingConsumedIds.add(op.consumedConflictId);
              }
            }
          }
          const prunedConsumed: { sessionId: string; conflictId: string }[] =
            [];
          if (rawStopConflicts) {
            try {
              const parsedConflicts = JSON.parse(rawStopConflicts) as unknown;
              if (Array.isArray(parsedConflicts)) {
                for (const item of parsedConflicts) {
                  const conflict = decodeStoredStopConflict(item, ownerId);
                  if (!conflict) continue;
                  const cid = stopConflictId(conflict);
                  const alreadyConsumed =
                    pendingConsumedIds.has(cid) ||
                    detachedSettledOpIdsRef.current
                      .get(conflict.sessionId)
                      ?.has(settledStopConflictMarker(cid)) === true;
                  if (alreadyConsumed) {
                    prunedConsumed.push({
                      sessionId: conflict.sessionId,
                      conflictId: cid,
                    });
                    continue;
                  }
                  if (
                    !detachedStopConflictsRef.current.has(conflict.sessionId)
                  ) {
                    detachedStopConflictsRef.current.set(
                      conflict.sessionId,
                      conflict
                    );
                  }
                }
              }
            } catch {
              // Ignore malformed cached stop conflicts.
            }
          }
          stopConflictsRestoredRef.current = true;
          if (prunedConsumed.length > 0) {
            const cleaned = await persistDetachedStopConflicts(
              ownerId,
              expectedEpoch
            );
            if (detachedEpochRef.current !== expectedEpoch) return false;
            if (!cleaned) {
              stopConflictsDirtyRef.current = true;
              const touchedSessions = new Set<string>();
              for (const pruned of prunedConsumed) {
                recordSettledOpIds(pruned.sessionId, [
                  settledStopConflictMarker(pruned.conflictId),
                ]);
                touchedSessions.add(pruned.sessionId);
              }
              for (const sid of touchedSessions) {
                await persistDetachedRevChain(ownerId, expectedEpoch, sid);
                if (detachedEpochRef.current !== expectedEpoch) return false;
              }
              scheduleDetachedRetry(expectedEpoch);
            }
          }
          if (detachedStopConflictsRef.current.size > 0) {
            presentNextStopConflictRef.current();
          }
          return true;
        } catch (error) {
          addLog(
            `Watch stop-conflict restore failed; keeping conflict writes gated until retry: ${String(error)}`,
            'WARNING'
          );
          scheduleDetachedRetry(expectedEpoch);
          return false;
        } finally {
          if (
            stopConflictsRestorePromiseRef.current?.promise === restorePromise
          ) {
            stopConflictsRestorePromiseRef.current = null;
          }
        }
      })();
      stopConflictsRestorePromiseRef.current = {
        ownerId,
        epoch: expectedEpoch,
        promise: restorePromise,
      };
      return restorePromise;
    },
    [
      persistDetachedRevChain,
      persistDetachedStopConflicts,
      recordSettledOpIds,
      scheduleDetachedRetry,
    ]
  );

  const consumeLiveStopConflict = useCallback(
    async (
      conflict: DetachedStopConflict,
      expectedEpoch: number
    ): Promise<void> => {
      if (detachedEpochRef.current !== expectedEpoch) return;
      if (
        detachedStopConflictsRef.current.get(conflict.sessionId) !== conflict
      ) {
        return;
      }
      detachedStopConflictsRef.current.delete(conflict.sessionId);
      const persisted = await persistDetachedStopConflicts(
        conflict.ownerId,
        expectedEpoch
      );
      if (detachedEpochRef.current !== expectedEpoch) return;
      if (!persisted) {
        stopConflictsDirtyRef.current = true;
        recordSettledOpIds(conflict.sessionId, [
          settledStopConflictMarker(stopConflictId(conflict)),
        ]);
        await persistDetachedRevChain(
          conflict.ownerId,
          expectedEpoch,
          conflict.sessionId
        );
        if (detachedEpochRef.current !== expectedEpoch) return;
        scheduleDetachedRetry(expectedEpoch);
      }
    },
    [
      persistDetachedRevChain,
      persistDetachedStopConflicts,
      recordSettledOpIds,
      scheduleDetachedRetry,
    ]
  );

  const recordRecoverableStopConflict = useCallback(
    async (
      stopOp: Extract<DetachedQueuedOp, { kind: 'stop' }>,
      latestSession: PresetSessionResponse,
      expectedEpoch: number
    ): Promise<boolean> => {
      if (detachedEpochRef.current !== expectedEpoch) return false;
      if (!stopConflictsRestoredRef.current) {
        const restored = await ensureStopConflictsRestored(
          stopOp.ownerId,
          expectedEpoch
        );
        if (!restored || detachedEpochRef.current !== expectedEpoch) {
          return false;
        }
      }
      const previous = detachedStopConflictsRef.current.get(stopOp.sessionId);
      const conflict: DetachedStopConflict = {
        opId: stopOp.opId,
        ownerId: stopOp.ownerId,
        sessionId: stopOp.sessionId,
        payload: stopOp.payload,
        ...summarizeStopConflictSession(latestSession),
        detectedAt: Math.max(Date.now(), (previous?.detectedAt ?? 0) + 1),
      };
      detachedStopConflictsRef.current.set(stopOp.sessionId, conflict);
      const saved = await persistDetachedStopConflicts(
        stopOp.ownerId,
        expectedEpoch
      );
      if (!saved || detachedEpochRef.current !== expectedEpoch) {
        if (
          detachedEpochRef.current === expectedEpoch &&
          detachedStopConflictsRef.current.get(stopOp.sessionId) === conflict
        ) {
          if (previous) {
            detachedStopConflictsRef.current.set(stopOp.sessionId, previous);
          } else {
            detachedStopConflictsRef.current.delete(stopOp.sessionId);
          }
        }
        return false;
      }
      const currentAfterSave = detachedStopConflictsRef.current.get(
        stopOp.sessionId
      );
      if (
        !currentAfterSave ||
        currentAfterSave.detectedAt < conflict.detectedAt
      ) {
        return false;
      }
      if (
        previous &&
        pendingLiveStopsRef.current.get(stopOp.sessionId)?.conflictRecord ===
          previous
      ) {
        pendingLiveStopsRef.current.delete(stopOp.sessionId);
      }
      presentNextStopConflictRef.current();
      return true;
    },
    [ensureStopConflictsRestored, persistDetachedStopConflicts]
  );

  const resolveActiveOwnerForDetached = useCallback(
    async (payloadOwnerId: string | undefined): Promise<string | null> => {
      const trimmed = payloadOwnerId?.trim();
      if (!trimmed) return null;
      const cached = ownerRef.current;
      if (cached != null) {
        return cached === trimmed ? trimmed : null;
      }
      try {
        const activeId = await getActiveServerConfigId();
        return activeId != null && activeId === trimmed ? trimmed : null;
      } catch {
        return null;
      }
    },
    []
  );

  const resolvePinnedServerConfig = useCallback(
    async (expectedOwnerId: string): Promise<PinnedConfigResolution> => {
      if (!expectedOwnerId) return { status: 'mismatch' };
      if (ownerRef.current != null && ownerRef.current !== expectedOwnerId) {
        return { status: 'mismatch' };
      }
      try {
        const config = await getActiveServerConfig();
        if (!config) return { status: 'unavailable' };
        if (config.id !== expectedOwnerId) return { status: 'mismatch' };
        return { status: 'ok', config };
      } catch {
        return { status: 'unavailable' };
      }
    },
    []
  );

  const enqueueDetachedSessionWork = useCallback(
    (sessionId: string, work: () => Promise<void>): Promise<void> => {
      const prev =
        detachedSyncQueuesRef.current.get(sessionId) ?? Promise.resolve();
      const next = prev.catch(() => undefined).then(work);
      detachedSyncQueuesRef.current.set(sessionId, next);
      void next.finally(() => {
        if (detachedSyncQueuesRef.current.get(sessionId) === next) {
          detachedSyncQueuesRef.current.delete(sessionId);
        }
      });
      return next;
    },
    []
  );

  const patchDetachedServerSession = useCallback(
    async (
      sessionId: string,
      expectedOwnerId: string,
      expectedEpoch: number,
      buildPatch: (serverSession: PresetSessionResponse) =>
        | {
            status: 'put';
            patch: {
              exercises?: PresetSessionExerciseRequest[];
              finished_at?: string;
              activity_details?: UpdatePresetSessionRequest['activity_details'];
            };
          }
        | { status: 'noop' }
        | { status: 'conflict' }
        | { status: 'cannot_apply' },
      options?: {
        checkBeforePut?: (
          serverSession: PresetSessionResponse,
          attempt: number,
          firstRevision?: number
        ) => boolean | 'retryable' | Promise<boolean | 'retryable'>;
        onCommittedSteps?: (steps: number[]) => void;
        onConflict?: (
          fetchedRev: number | undefined,
          attempt: number
        ) => void | Promise<void>;
      }
    ): Promise<DetachedWriteResult> => {
      let firstRevision: number | undefined;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (detachedEpochRef.current !== expectedEpoch) {
          return 'aborted';
        }
        const pinnedResult = await resolvePinnedServerConfig(expectedOwnerId);
        if (detachedEpochRef.current !== expectedEpoch) {
          return 'aborted';
        }
        if (pinnedResult.status === 'mismatch') {
          return 'aborted';
        }
        if (pinnedResult.status === 'unavailable') {
          return 'retryable';
        }
        let serverSession: PresetSessionResponse;
        try {
          serverSession = await getWorkout(sessionId, pinnedResult.config);
        } catch (error) {
          const status =
            error instanceof ApiError ? error.statusCode : undefined;
          addLog(
            `Watch detached workout sync failed to fetch session ${sessionId} (${status ?? 'network'}): ${String(error)}`,
            'WARNING'
          );
          return isTerminalClientError(error) ? 'terminal' : 'retryable';
        }
        if (detachedEpochRef.current !== expectedEpoch) {
          return 'aborted';
        }
        const rawFetchedRev =
          serverSession.revision != null
            ? Number(serverSession.revision)
            : undefined;
        const fetchedRev =
          rawFetchedRev != null &&
          Number.isInteger(rawFetchedRev) &&
          rawFetchedRev > 0
            ? rawFetchedRev
            : undefined;
        if (attempt === 0) {
          firstRevision = fetchedRev;
        }
        const plan = buildPatch(serverSession);
        if (plan.status === 'noop') {
          return 'applied';
        }
        if (plan.status === 'conflict') {
          return 'conflict';
        }
        if (plan.status === 'cannot_apply') {
          return 'retryable';
        }
        const putResult = await resolvePinnedServerConfig(expectedOwnerId);
        if (detachedEpochRef.current !== expectedEpoch) {
          return 'aborted';
        }
        if (putResult.status === 'mismatch') {
          return 'aborted';
        }
        if (putResult.status === 'unavailable') {
          return 'retryable';
        }
        if (options?.checkBeforePut) {
          const checkOutcome = await options.checkBeforePut(
            serverSession,
            attempt,
            firstRevision
          );
          if (checkOutcome === 'retryable') {
            return 'retryable';
          }
          if (!checkOutcome) {
            return 'aborted';
          }
        }
        try {
          const updated = await updateWorkout(
            sessionId,
            {
              ...plan.patch,
              ...(fetchedRev != null ? { revision: fetchedRev } : {}),
            },
            putResult.config
          );
          if (fetchedRev != null) {
            const postPutRev =
              updated?.revision != null
                ? Number(updated.revision)
                : fetchedRev + 1;
            const steps: number[] = [];
            for (let r = fetchedRev; r < postPutRev; r += 1) {
              steps.push(r);
            }
            if (steps.length > 0) {
              if (detachedEpochRef.current === expectedEpoch) {
                recordProvenRevSteps(sessionId, steps);
              }
              options?.onCommittedSteps?.(steps);
            }
          }
          const entryDate = entryDateOf(serverSession);
          if (entryDate != null) {
            invalidateExerciseCache(queryClient, entryDate);
          }
          return 'applied';
        } catch (error) {
          if (error instanceof ApiError && error.statusCode === 409) {
            await options?.onConflict?.(fetchedRev, attempt);
            if (detachedEpochRef.current !== expectedEpoch) {
              return 'aborted';
            }
            if (attempt === 0) {
              continue;
            }
          }
          addLog(
            `Watch detached workout sync failed to update session ${sessionId}: ${String(error)}`,
            'WARNING'
          );
          return isTerminalClientError(error) ? 'terminal' : 'retryable';
        }
      }
      return 'retryable';
    },
    [recordProvenRevSteps, resolvePinnedServerConfig]
  );

  const applyDetachedMutationsToExercises = useCallback(
    (
      serverSession: PresetSessionResponse,
      mutations: DetachedSetMutationOp[],
      elapsedSeconds?: number,
      allowDurationBackfill = false
    ): {
      exercises: PresetSessionExerciseRequest[];
      unmatchedSetOpIds: Set<string>;
      appliedOpIds: Set<string>;
      anySetChanged: boolean;
    } => {
      const bySetId = new Map<string, DetachedSetMutationOp[]>();
      for (const m of mutations) {
        const id = m.payload.setId;
        const list = bySetId.get(id) ?? [];
        list.push(m);
        bySetId.set(id, list);
      }

      const matchedSetIds = new Set<string>();
      const appliedOpIds = new Set<string>();
      let anyDuration = false;
      let anySetChanged = false;
      const completedExerciseIndices: number[] = [];
      const affectsCalorieEstimateFlags: boolean[] = [];
      const derivedZeroCaloriesFlags: boolean[] = [];
      const explicitManualCaloriesFlags: boolean[] = [];

      const exercises: PresetSessionExerciseRequest[] =
        serverSession.exercises.map((exercise, index) => {
          const dur = exercise.duration_minutes ?? 0;
          if (dur > 0) anyDuration = true;
          let hasCompleted = false;
          let exerciseAffectsCalories = false;

          const sets = exercise.sets.map((set, setIndex) => {
            const setIdStr = String(set.id);
            const pendingForSet = bySetId.get(setIdStr);

            let reps: number | null = set.reps ?? null;
            let weight: number | null = set.weight ?? null;
            let duration: number | null = set.duration ?? null;
            let distance: number | null = set.distance ?? null;
            let rpe: number | null = set.rpe ?? null;
            let completedAt: string | null = set.completed_at ?? null;
            let isPr = set.is_pr ?? false;

            if (pendingForSet && pendingForSet.length > 0) {
              matchedSetIds.add(setIdStr);
              for (const item of pendingForSet) {
                if (item.kind === 'uncomplete') {
                  if (completedAt != null || isPr) {
                    anySetChanged = true;
                    appliedOpIds.add(item.opId);
                  }
                  completedAt = null;
                  isPr = false;
                } else {
                  const p = item.payload;
                  const alreadyCompleted = completedAt != null;
                  if (
                    alreadyCompleted &&
                    p.replay === true &&
                    p.rpeOnly !== true
                  ) {
                    continue;
                  }
                  if (
                    p.rpeOnly === true &&
                    p.requireAlreadyCompleted === true &&
                    !alreadyCompleted
                  ) {
                    continue;
                  }
                  const applyRpeOnly = p.rpeOnly === true && alreadyCompleted;
                  const validRpe =
                    p.rpe != null &&
                    Number.isFinite(p.rpe) &&
                    p.rpe >= 1 &&
                    p.rpe <= 10
                      ? p.rpe
                      : undefined;
                  if (!applyRpeOnly) {
                    const prevReps = reps;
                    const prevWeight = weight;
                    const prevDuration = duration;
                    if (p.reps != null) reps = p.reps;
                    if (p.weightKg != null) weight = p.weightKg;
                    if (p.duration != null) duration = Math.round(p.duration);
                    if (p.distanceKm != null) distance = p.distanceKm;
                    completedAt = p.completedAt ?? new Date().toISOString();
                    if (
                      reps !== prevReps ||
                      weight !== prevWeight ||
                      duration !== prevDuration
                    ) {
                      exerciseAffectsCalories = true;
                    }
                    anySetChanged = true;
                    appliedOpIds.add(item.opId);
                  }
                  if (validRpe !== undefined && validRpe !== rpe) {
                    rpe = validRpe;
                    anySetChanged = true;
                    appliedOpIds.add(item.opId);
                  }
                }
              }
            }

            if (completedAt != null) hasCompleted = true;
            return {
              ...(set.id != null ? { id: set.id } : {}),
              set_number: set.set_number ?? setIndex + 1,
              set_type: set.set_type ?? null,
              reps,
              weight,
              duration,
              distance,
              rest_time: set.rest_time ?? null,
              notes: set.notes ?? null,
              rpe,
              rir: set.rir ?? null,
              completed_at: completedAt,
              ...(set.started_at ? { started_at: set.started_at } : {}),
              is_pr: isPr,
            };
          });

          if (hasCompleted) completedExerciseIndices.push(index);
          affectsCalorieEstimateFlags.push(exerciseAffectsCalories);
          const rawActiveCalories =
            exercise.active_calories != null
              ? Number(exercise.active_calories)
              : undefined;
          const hasActiveCalories =
            rawActiveCalories != null &&
            Number.isFinite(rawActiveCalories) &&
            rawActiveCalories >= 0;
          const rawCalories =
            exercise.calories_burned != null
              ? Number(exercise.calories_burned)
              : undefined;
          const finiteCalories =
            rawCalories != null &&
            Number.isFinite(rawCalories) &&
            rawCalories >= 0;
          const derivedZeroCalories =
            !hasActiveCalories &&
            dur <= 0 &&
            finiteCalories &&
            rawCalories === 0;
          const explicitManualCaloriesOverride =
            !hasActiveCalories &&
            finiteCalories &&
            ((dur > 0 && rawCalories === 0) || (dur <= 0 && rawCalories > 0));
          derivedZeroCaloriesFlags.push(derivedZeroCalories);
          explicitManualCaloriesFlags.push(explicitManualCaloriesOverride);
          const preserveManualCalories =
            !hasActiveCalories &&
            finiteCalories &&
            (explicitManualCaloriesOverride || !exerciseAffectsCalories);

          return {
            id: exercise.id,
            exercise_id: exercise.exercise_id,
            sort_order: index,
            duration_minutes: dur,
            ...(preserveManualCalories ? { calories_burned: rawCalories } : {}),
            notes: exercise.notes ?? null,
            superset_group: exercise.superset_group ?? null,
            ...(exercise.entry_time ? { entry_time: exercise.entry_time } : {}),
            sets,
          };
        });

      if (
        allowDurationBackfill &&
        !anyDuration &&
        elapsedSeconds != null &&
        elapsedSeconds > 0 &&
        exercises.length > 0
      ) {
        const totalTenths = Math.round((elapsedSeconds / 60) * 10);
        if (totalTenths > 0) {
          const targetIndices =
            completedExerciseIndices.length > 0
              ? completedExerciseIndices
              : exercises.map((_, i) => i);
          const baseTenths = Math.floor(totalTenths / targetIndices.length);
          const remainderTenths = totalTenths % targetIndices.length;
          for (let pos = 0; pos < targetIndices.length; pos += 1) {
            const idx = targetIndices[pos];
            const tenths = baseTenths + (pos < remainderTenths ? 1 : 0);
            if (tenths > 0) {
              exercises[idx].duration_minutes = tenths / 10;
              if (
                !explicitManualCaloriesFlags[idx] &&
                (affectsCalorieEstimateFlags[idx] ||
                  derivedZeroCaloriesFlags[idx])
              ) {
                delete exercises[idx].calories_burned;
              }
            }
          }
        }
      }

      const unmatchedSetOpIds = new Set<string>();
      for (const m of mutations) {
        if (!matchedSetIds.has(m.payload.setId)) {
          unmatchedSetOpIds.add(m.opId);
        }
      }
      return {
        exercises,
        unmatchedSetOpIds,
        appliedOpIds,
        anySetChanged,
      };
    },
    []
  );

  const removeDetachedOps = useCallback(
    async (
      sessionId: string,
      ownerId: string,
      expectedEpoch: number,
      opIds: Set<string>
    ): Promise<void> => {
      if (detachedEpochRef.current !== expectedEpoch) return;
      const current = pendingDetachedOpsRef.current.get(sessionId);
      if (!current) return;
      const removedOpIds: string[] = [];
      const remaining: DetachedQueuedOp[] = [];
      for (const op of current) {
        if (opIds.has(op.opId)) {
          removedOpIds.push(op.opId);
          detachedStopHandoffRunKeyByOpIdRef.current.delete(op.opId);
        } else {
          remaining.push(op);
        }
      }
      if (remaining.length === 0) {
        pendingDetachedOpsRef.current.delete(sessionId);
      } else {
        pendingDetachedOpsRef.current.set(sessionId, remaining);
      }
      if (removedOpIds.length > 0) {
        pinUnpersistedQueueRemovals(sessionId, removedOpIds);
      }
      const persisted = await persistDetachedOps(ownerId, expectedEpoch);
      if (detachedEpochRef.current !== expectedEpoch) return;
      let allNativeAcked = true;
      for (const opId of removedOpIds) {
        const ack = pendingNativeAcksRef.current.get(sessionId)?.get(opId);
        if (ack) {
          ack.readyToAck = true;
          const acked = await attemptNativeAck(ack);
          if (detachedEpochRef.current !== expectedEpoch) return;
          if (!acked) allNativeAcked = false;
        }
      }
      if (!persisted || !allNativeAcked) {
        scheduleDetachedRetry(expectedEpoch);
      } else if (isDetachedWorkDrained(ownerId)) {
        clearDetachedRetryTimer();
      }
      syncPendingRef.current();
    },
    [
      attemptNativeAck,
      clearDetachedRetryTimer,
      isDetachedWorkDrained,
      persistDetachedOps,
      pinUnpersistedQueueRemovals,
      scheduleDetachedRetry,
    ]
  );

  // Persists revision proofs and settles (or marks proof-only) already-confirmed
  // watch replays immediately—independent of whether a companion PUT or guarded
  // delete succeeds—so a later edit on another device cannot cause a confirmed
  // completion/undo to be re-applied on retry.
  const retainConfirmedReplays = useCallback(
    async (
      sessionId: string,
      ownerId: string,
      expectedEpoch: number,
      settledReplayIds: ReadonlySet<string>,
      proofOpIds: ReadonlySet<string>,
      proofStepsByOpId: ReadonlyMap<string, ReadonlySet<number>>
    ): Promise<boolean> => {
      const allConfirmedIds = new Set<string>([
        ...settledReplayIds,
        ...proofOpIds,
      ]);
      if (allConfirmedIds.size === 0) return true;
      // Mark confirmed/settled ops as proof-only in memory BEFORE awaiting
      // storage so disabling the bridge while the proof write is pending can
      // never leave them executable on re-enable.
      const markedAnyProofOnly = markOpsConfirmedProofOnly(
        sessionId,
        ownerId,
        expectedEpoch,
        allConfirmedIds,
        proofStepsByOpId
      );
      if (detachedEpochRef.current !== expectedEpoch) return false;
      recordSettledOpIds(sessionId, allConfirmedIds);
      let chainSaved = true;
      if (!isSessionProofPersisted(sessionId)) {
        chainSaved = await persistDetachedRevChain(
          ownerId,
          expectedEpoch,
          sessionId
        );
        if (detachedEpochRef.current !== expectedEpoch) return false;
      }
      const currentSessionOps = pendingDetachedOpsRef.current.get(sessionId);
      const toRemove = new Set<string>();
      for (const id of allConfirmedIds) {
        if (!chainSaved) {
          continue;
        }
        confirmedProofOpIdsRef.current.delete(id);
        toRemove.add(id);
        if (currentSessionOps) {
          const op = currentSessionOps.find((entry) => entry.opId === id);
          if (op && (op.kind === 'complete' || op.kind === 'uncomplete')) {
            handledSetClientIdsRef.current.add(op.payload.clientId);
          }
        }
      }
      if (toRemove.size > 0) {
        await removeDetachedOps(sessionId, ownerId, expectedEpoch, toRemove);
      } else if (markedAnyProofOnly) {
        await persistDetachedOps(ownerId, expectedEpoch);
      }
      return chainSaved;
    },
    [
      isSessionProofPersisted,
      markOpsConfirmedProofOnly,
      persistDetachedOps,
      persistDetachedRevChain,
      recordSettledOpIds,
      removeDetachedOps,
    ]
  );

  const flushDetachedSessionOps = useCallback(
    (
      sessionId: string,
      ownerId: string,
      expectedEpoch = detachedEpochRef.current,
      allowedOpIds?: ReadonlySet<string>
    ): Promise<void> =>
      enqueueDetachedSessionWork(sessionId, async () => {
        while (true) {
          if (
            !detachedRestoredRef.current ||
            detachedEpochRef.current !== expectedEpoch
          ) {
            return;
          }
          const pinnedResult = await resolvePinnedServerConfig(ownerId);
          if (
            detachedEpochRef.current !== expectedEpoch ||
            pinnedResult.status === 'mismatch'
          ) {
            return;
          }
          if (pinnedResult.status === 'unavailable') {
            scheduleDetachedRetry(expectedEpoch);
            return;
          }
          const pinnedConfig = pinnedResult.config;
          const queue = (
            pendingDetachedOpsRef.current.get(sessionId) ?? []
          ).filter(
            (op) =>
              op.ownerId === ownerId &&
              (allowedOpIds == null || allowedOpIds.has(op.opId))
          );
          if (queue.length === 0) return;

          const confirmDiscardRemoved = async (): Promise<void> => {
            if (detachedEpochRef.current !== expectedEpoch) return;
            discardedSessionsRef.current.add(sessionId);
            const hadSteps = detachedRevStepsRef.current.delete(sessionId);
            const hadSettled =
              detachedSettledOpIdsRef.current.delete(sessionId);
            if (hadSteps || hadSettled) {
              revChainVersionBySessionRef.current.delete(sessionId);
              persistedRevChainVersionBySessionRef.current.delete(sessionId);
              void persistDetachedRevChain(ownerId, expectedEpoch);
            }
            const hadTelemetry = sessionsRef.current.delete(sessionId);
            const heldBatches =
              pendingDetachedBatchesRef.current.get(sessionId) ?? [];
            const hadDetachedTelemetry =
              hadTelemetry ||
              heldBatches.length > 0 ||
              resolvingDetachedSessionsRef.current.has(sessionId) ||
              retryDetachedSessionsRef.current.has(sessionId) ||
              detachedTelemetryRetryTimersRef.current.has(sessionId) ||
              replayRequestedDuringResolveRef.current.has(sessionId);
            pendingDetachedBatchesRef.current.delete(sessionId);
            clearDetachedChunkArrivalsForSession(sessionId);
            resolvingDetachedSessionsRef.current.delete(sessionId);
            retryDetachedSessionsRef.current.delete(sessionId);
            clearDetachedTelemetryRetryTimer(sessionId, true);
            clearFlushRetryTimer(sessionId, true);
            replayRequestedDuringResolveRef.current.delete(sessionId);
            const heldAckIds = heldBatches
              .map(({ payload: b }) => b.clientId || b.queueId)
              .filter((id): id is string => Boolean(id));
            if (heldAckIds.length > 0) {
              const ack = WatchConnectivity?.ackHeartRateBatches?.(heldAckIds);
              if (ack) void ack.catch(() => undefined);
            }
            if (hadDetachedTelemetry) {
              syncPendingRef.current();
            }
            if (hadTelemetry && restoredRef.current) {
              await writeWatchTelemetry(
                sessionsRef.current,
                ownerRef.current,
                inFlightFlushSessionsRef.current
              ).catch(() => undefined);
              if (detachedEpochRef.current !== expectedEpoch) return;
            }
            if (
              hadTelemetry &&
              retryDetachedSessionsRef.current.size > 0 &&
              mountedRef.current &&
              restoredRef.current
            ) {
              void replayPendingRef.current();
            }
            const currentOps =
              pendingDetachedOpsRef.current.get(sessionId) ?? [];
            const allOpIds = new Set(
              currentOps
                .filter((op) => op.ownerId === ownerId)
                .map((op) => op.opId)
            );
            await removeDetachedOps(
              sessionId,
              ownerId,
              expectedEpoch,
              allOpIds
            );
          };

          // Attempt any queued discard first without discarding prior or late
          // queued edits until deletion is confirmed; if the discard is refused
          // (e.g. session already finished, resumed on phone, or edited on
          // another device), drop only the discard so queued edits still run.
          const discardIdx = queue.findIndex(
            (op): op is Extract<DetachedQueuedOp, { kind: 'discard' }> =>
              op.kind === 'discard'
          );
          const discardOp =
            discardIdx >= 0
              ? (queue[discardIdx] as Extract<
                  DetachedQueuedOp,
                  { kind: 'discard' }
                >)
              : undefined;
          if (discardOp) {
            // Wait for the active-workout store to finish hydrating before
            // checking whether the phone has resumed this session locally.
            if (!useActiveWorkoutStore.persist.hasHydrated()) {
              scheduleDetachedRetry(expectedEpoch);
              return;
            }
            if (useActiveWorkoutStore.getState().sessionId === sessionId) {
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                new Set([discardOp.opId])
              );
              continue;
            }
            const pinnedExpectedRev =
              discardOp.expectedRevision != null &&
              Number.isInteger(discardOp.expectedRevision) &&
              discardOp.expectedRevision > 0
                ? discardOp.expectedRevision
                : discardOp.payload.expectedRevision != null &&
                    Number.isInteger(discardOp.payload.expectedRevision) &&
                    discardOp.payload.expectedRevision > 0
                  ? discardOp.payload.expectedRevision
                  : undefined;
            if (pinnedExpectedRev == null) {
              // Without a watch-observed revision recorded before discard, we
              // cannot distinguish an untouched session from one edited on
              // another device before this phone's first GET. Leave the
              // workout in the diary for explicit user confirmation.
              addLog(
                `Watch detached workout discard skipped auto-delete for session ${sessionId}: no watch-observed revision`,
                'WARNING'
              );
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                new Set([discardOp.opId])
              );
              continue;
            }
            let serverSession: PresetSessionResponse;
            try {
              serverSession = await getWorkout(sessionId, pinnedConfig);
            } catch (error) {
              if (error instanceof ApiError && error.statusCode === 404) {
                await confirmDiscardRemoved();
                continue;
              }
              if (isTerminalClientError(error)) {
                await removeDetachedOps(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  new Set([discardOp.opId])
                );
                continue;
              }
              addLog(
                `Failed to inspect detached workout before discard (${sessionId}): ${String(error)}`,
                'WARNING'
              );
              scheduleDetachedRetry(expectedEpoch);
              return;
            }
            if (detachedEpochRef.current !== expectedEpoch) return;
            // Reconcile any preceding uncertain watch completion/undo replays
            // against the fetched session BEFORE evaluating the discard so an
            // uncertain watch commit (e.g. rev 1 -> 2) is not misclassified as
            // a foreign edit, while still refusing unverified revision jumps.
            if (discardIdx > 0) {
              const discardReconcile = reconcileMatchedWatchReplays(
                sessionId,
                serverSession,
                queue.slice(0, discardIdx),
                new Set<string>()
              );
              if (
                discardReconcile.settledReplayOpIds.size > 0 ||
                discardReconcile.proofOpIds.size > 0
              ) {
                await retainConfirmedReplays(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  discardReconcile.settledReplayOpIds,
                  discardReconcile.proofOpIds,
                  discardReconcile.proofStepsByOpId
                );
                if (detachedEpochRef.current !== expectedEpoch) return;
              }
            }
            const effectiveExpectedRev = resolveWatchRevisionChain(
              sessionId,
              pinnedExpectedRev
            );
            const serverRev =
              serverSession.revision != null
                ? Number(serverSession.revision)
                : undefined;
            if (
              useActiveWorkoutStore.getState().sessionId === sessionId ||
              serverSession.finished_at != null ||
              serverRev == null ||
              serverRev !== effectiveExpectedRev
            ) {
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                new Set([discardOp.opId])
              );
              continue;
            }
            const deleteConfigResult = await resolvePinnedServerConfig(ownerId);
            if (
              detachedEpochRef.current !== expectedEpoch ||
              deleteConfigResult.status === 'mismatch'
            ) {
              return;
            }
            if (deleteConfigResult.status === 'unavailable') {
              scheduleDetachedRetry(expectedEpoch);
              return;
            }
            if (useActiveWorkoutStore.getState().sessionId === sessionId) {
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                new Set([discardOp.opId])
              );
              continue;
            }
            try {
              const entryDate = entryDateOf(serverSession);
              await guardedDeleteWorkout(sessionId, {
                expectedRevision: effectiveExpectedRev,
                onlyIfUnfinished: true,
                serverConfig: deleteConfigResult.config,
              });
              if (entryDate != null) {
                invalidateExerciseCache(queryClient, entryDate);
              }
              await confirmDiscardRemoved();
              continue;
            } catch (error) {
              if (isSessionNotFoundApiError(error)) {
                await confirmDiscardRemoved();
                continue;
              }
              if (
                error instanceof ApiError &&
                (error.statusCode === 404 || error.statusCode === 405)
              ) {
                // Fail closed on older servers that do not expose /guarded-delete
                // instead of falling back to an unconditional DELETE.
                addLog(
                  `Server does not support guarded workout delete for session ${sessionId}; leaving workout in diary for manual confirmation`,
                  'WARNING'
                );
                await removeDetachedOps(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  new Set([discardOp.opId])
                );
                continue;
              }
              if (error instanceof ApiError && error.statusCode === 409) {
                // Another client modified or finished the session under lock;
                // inspect current state. If confirmed absent, clear all ops; if
                // finished or revision changed, settle only the discard so
                // intervening edits are preserved; if inspection fails
                // transiently, retry with the SAME effective expectedRevision.
                try {
                  const latest = await getWorkout(
                    sessionId,
                    deleteConfigResult.config
                  );
                  if (detachedEpochRef.current !== expectedEpoch) return;
                  const latestRev =
                    latest.revision != null
                      ? Number(latest.revision)
                      : undefined;
                  if (
                    latest.finished_at != null ||
                    useActiveWorkoutStore.getState().sessionId === sessionId ||
                    (latestRev != null && latestRev !== effectiveExpectedRev)
                  ) {
                    await removeDetachedOps(
                      sessionId,
                      ownerId,
                      expectedEpoch,
                      new Set([discardOp.opId])
                    );
                    continue;
                  }
                } catch (inspectError) {
                  if (
                    inspectError instanceof ApiError &&
                    inspectError.statusCode === 404
                  ) {
                    await confirmDiscardRemoved();
                    continue;
                  }
                }
                scheduleDetachedRetry(expectedEpoch);
                return;
              }
              if (isTerminalClientError(error)) {
                await removeDetachedOps(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  new Set([discardOp.opId])
                );
                continue;
              }
              addLog(
                `Failed to delete detached workout discarded on the watch: ${String(error)}`,
                'ERROR'
              );
              scheduleDetachedRetry(expectedEpoch);
              return;
            }
          }

          const head = queue[0];
          if (head.kind === 'effort') {
            const preferredEntryId =
              head.payload.exerciseEntryId?.trim() || undefined;
            try {
              const serverSession = await getWorkout(sessionId, pinnedConfig);
              if (detachedEpochRef.current !== expectedEpoch) return;
              const entryDate = entryDateOf(serverSession) ?? getTodayDate();
              const serverExercises = Array.isArray(serverSession.exercises)
                ? serverSession.exercises
                : [];
              const entryId =
                preferredEntryId &&
                serverExercises.some((ex) => ex.id === preferredEntryId)
                  ? preferredEntryId
                  : serverExercises[0]?.id;
              if (!entryId) {
                await removeDetachedOps(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  new Set([head.opId])
                );
                continue;
              }
              const effortConfigResult =
                await resolvePinnedServerConfig(ownerId);
              if (
                detachedEpochRef.current !== expectedEpoch ||
                effortConfigResult.status === 'mismatch'
              ) {
                return;
              }
              if (effortConfigResult.status === 'unavailable') {
                scheduleDetachedRetry(expectedEpoch);
                return;
              }
              await setExerciseEntryEffort(
                entryId,
                head.payload.rating,
                effortConfigResult.config
              );
              invalidateExerciseCache(queryClient, entryDate);
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                new Set([head.opId])
              );
              continue;
            } catch (error) {
              if (isTerminalClientError(error)) {
                await removeDetachedOps(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  new Set([head.opId])
                );
                continue;
              }
              addLog(
                `Failed to save detached watch workout effort for session ${sessionId}: ${String(error)}`,
                'WARNING'
              );
              scheduleDetachedRetry(expectedEpoch);
              return;
            }
          }

          // Collect leading set mutations (capped at MAX_WATCH_SYNC_RECEIPTS so
          // every applied mutation in one PUT keeps a durable receipt) plus an
          // immediately following stop only once all preceding set mutations
          // fit in this batch.
          const setBatch: DetachedSetMutationOp[] = [];
          let stopOp: Extract<DetachedQueuedOp, { kind: 'stop' }> | undefined;
          for (const op of queue) {
            if (op.kind === 'complete' || op.kind === 'uncomplete') {
              if (setBatch.length >= MAX_WATCH_SYNC_RECEIPTS) {
                break;
              }
              setBatch.push(op);
            } else if (op.kind === 'stop') {
              stopOp = op;
              break;
            } else {
              break;
            }
          }

          // Merge carried proof steps and settled opIds from any already-confirmed
          // set ops into the current epoch BEFORE checking durability or stop
          // revisions: an earlier epoch's in-flight PUT can finish after this
          // epoch restored and mark a surviving op `confirmedProofOnly` without
          // updating this epoch's proof maps.
          for (const op of setBatch) {
            if (
              op.confirmedProofOnly === true ||
              confirmedProofOpIdsRef.current.has(op.opId)
            ) {
              const opSteps = getOpProvenRevisionSteps(op);
              if (opSteps.length > 0) {
                recordProvenRevSteps(sessionId, opSteps);
              }
              recordSettledOpIds(sessionId, [op.opId]);
            }
          }

          if (stopOp) {
            if (!useActiveWorkoutStore.persist.hasHydrated()) {
              scheduleDetachedRetry(expectedEpoch);
              return;
            }
            const ensureStopConsumedMarker = async (): Promise<boolean> => {
              if (!stopOp.consumedConflictId) return true;
              if (
                stopConflictsRestoredRef.current &&
                !stopConflictsDirtyRef.current
              ) {
                return true;
              }
              recordSettledOpIds(sessionId, [
                settledStopConflictMarker(stopOp.consumedConflictId),
              ]);
              if (isSessionProofPersisted(sessionId)) return true;
              return persistDetachedRevChain(ownerId, expectedEpoch, sessionId);
            };
            if (isLiveStopSettled(ownerId, sessionId, stopOp.opId)) {
              const settledSaved = await markLiveStopSettled(
                stopOp,
                expectedEpoch
              );
              if (detachedEpochRef.current !== expectedEpoch) return;
              if (!settledSaved) {
                scheduleDetachedRetry(expectedEpoch);
                return;
              }
              const markerSaved = await ensureStopConsumedMarker();
              if (detachedEpochRef.current !== expectedEpoch) return;
              if (!markerSaved) {
                scheduleDetachedRetry(expectedEpoch);
                return;
              }
              detachedStopHandoffRunKeyByOpIdRef.current.delete(stopOp.opId);
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                new Set([stopOp.opId])
              );
              continue;
            }
            if (detachedStopHandoffRunKeyByOpIdRef.current.has(stopOp.opId)) {
              const handoffRunKey =
                detachedStopHandoffRunKeyByOpIdRef.current.get(stopOp.opId) ??
                null;
              const liveOutcome = await finishLiveWorkoutRef.current(
                stopOp.payload,
                {
                  expectedRunKey: handoffRunKey,
                  postStampHandoffOnly: true,
                  handoffStop: stopOp,
                  handoffEpoch: expectedEpoch,
                }
              );
              if (detachedEpochRef.current !== expectedEpoch) return;
              if (liveOutcome === 'settled') {
                const settledSaved = await markLiveStopSettled(
                  stopOp,
                  expectedEpoch
                );
                if (detachedEpochRef.current !== expectedEpoch) return;
                if (!settledSaved) {
                  scheduleDetachedRetry(expectedEpoch);
                  return;
                }
                const markerSaved = await ensureStopConsumedMarker();
                if (detachedEpochRef.current !== expectedEpoch) return;
                if (!markerSaved) {
                  scheduleDetachedRetry(expectedEpoch);
                  return;
                }
                await removeDetachedOps(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  new Set([stopOp.opId])
                );
                continue;
              }
              scheduleDetachedRetry(expectedEpoch);
              return;
            }
            const liveAfterHydration = useActiveWorkoutStore.getState();
            if (liveAfterHydration.sessionId === sessionId) {
              const stopFinishedAtMs = stopOp.payload.finishedAt
                ? Date.parse(stopOp.payload.finishedAt)
                : Number.NaN;
              const stopRev =
                stopOp.payload.expectedRevision != null &&
                Number.isInteger(stopOp.payload.expectedRevision) &&
                stopOp.payload.expectedRevision > 0
                  ? resolveWatchRevisionChain(
                      sessionId,
                      stopOp.payload.expectedRevision
                    )
                  : undefined;
              const liveRev =
                liveAfterHydration.session?.revision != null
                  ? Number(liveAfterHydration.session.revision)
                  : undefined;
              const persistedConfirmedStamp =
                stopOp.preHydration === true &&
                hasMatchingConfirmedWatchStampHandoff(liveAfterHydration)
                  ? liveAfterHydration.confirmedWatchStampHandoff
                  : null;
              const matchesPersistedConfirmedStamp =
                persistedConfirmedStamp != null &&
                (persistedConfirmedStamp.ownerId == null
                  ? ownerId == null
                  : persistedConfirmedStamp.ownerId === ownerId) &&
                (persistedConfirmedStamp.stopOpId == null ||
                  persistedConfirmedStamp.stopOpId === stopOp.opId) &&
                (stopRev == null ||
                  persistedConfirmedStamp.fromRevision == null ||
                  stopRev === persistedConfirmedStamp.fromRevision ||
                  (persistedConfirmedStamp.stampedRevision != null &&
                    stopRev === persistedConfirmedStamp.stampedRevision));
              const resumedAfterStop =
                !matchesPersistedConfirmedStamp &&
                (!stopOp.preHydration ||
                  (stopRev != null && liveRev != null && liveRev > stopRev) ||
                  (liveAfterHydration.startedAt != null &&
                    Number.isFinite(stopFinishedAtMs) &&
                    liveAfterHydration.startedAt > stopFinishedAtMs + 2_000));
              if (resumedAfterStop) {
                if (
                  stopOp.payload.conflictRetryConfirmed === true &&
                  liveAfterHydration.session != null
                ) {
                  const conflictSaved = await recordRecoverableStopConflict(
                    stopOp,
                    liveAfterHydration.session,
                    expectedEpoch
                  );
                  if (detachedEpochRef.current !== expectedEpoch) return;
                  if (!conflictSaved) {
                    scheduleDetachedRetry(expectedEpoch);
                    return;
                  }
                } else {
                  const markerSaved = await ensureStopConsumedMarker();
                  if (detachedEpochRef.current !== expectedEpoch) return;
                  if (!markerSaved) {
                    scheduleDetachedRetry(expectedEpoch);
                    return;
                  }
                }
                await removeDetachedOps(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  new Set([stopOp.opId])
                );
                continue;
              }
              // Stop arrived before hydration and matches the restored live
              // workout rather than a post-stop phone resume: run the live-only
              // finish helper while keeping the stop durable until settled.
              const expectedRunKey = activeWorkoutRunKey(liveAfterHydration);
              const liveOutcome = await finishLiveWorkoutRef.current(
                stopOp.payload,
                {
                  expectedRunKey,
                  handoffStop: stopOp,
                  handoffEpoch: expectedEpoch,
                }
              );
              if (detachedEpochRef.current !== expectedEpoch) return;
              if (liveOutcome === 'settled') {
                const settledSaved = await markLiveStopSettled(
                  stopOp,
                  expectedEpoch
                );
                if (detachedEpochRef.current !== expectedEpoch) return;
                if (!settledSaved) {
                  scheduleDetachedRetry(expectedEpoch);
                  return;
                }
                const markerSaved = await ensureStopConsumedMarker();
                if (detachedEpochRef.current !== expectedEpoch) return;
                if (!markerSaved) {
                  detachedStopHandoffRunKeyByOpIdRef.current.set(
                    stopOp.opId,
                    expectedRunKey
                  );
                  scheduleDetachedRetry(expectedEpoch);
                  return;
                }
                await removeDetachedOps(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  new Set([stopOp.opId])
                );
                continue;
              }
              if (
                typeof liveOutcome === 'object' &&
                liveOutcome.status === 'conflict'
              ) {
                const conflictSaved = await recordRecoverableStopConflict(
                  stopOp,
                  liveOutcome.latestSession,
                  expectedEpoch
                );
                if (detachedEpochRef.current !== expectedEpoch) return;
                if (!conflictSaved) {
                  scheduleDetachedRetry(expectedEpoch);
                  return;
                }
                await removeDetachedOps(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  new Set([stopOp.opId])
                );
                continue;
              }
              if (liveOutcome === 'retryable_handoff') {
                detachedStopHandoffRunKeyByOpIdRef.current.set(
                  stopOp.opId,
                  expectedRunKey
                );
                scheduleDetachedRetry(expectedEpoch);
                return;
              }
              if (liveOutcome === 'retryable') {
                scheduleDetachedRetry(expectedEpoch);
                return;
              }
              // Live session changed before/during finish: loop to re-evaluate
              // this stop inside the current session worker without re-enqueueing.
              continue;
            }
            await flushHeartRateRef.current();
            if (detachedEpochRef.current !== expectedEpoch) {
              return;
            }
            const liveAfterHr = useActiveWorkoutStore.getState();
            if (liveAfterHr.sessionId === sessionId) {
              if (
                stopOp.payload.conflictRetryConfirmed === true &&
                liveAfterHr.session != null
              ) {
                const conflictSaved = await recordRecoverableStopConflict(
                  stopOp,
                  liveAfterHr.session,
                  expectedEpoch
                );
                if (detachedEpochRef.current !== expectedEpoch) return;
                if (!conflictSaved) {
                  scheduleDetachedRetry(expectedEpoch);
                  return;
                }
              } else if (
                stopOp.consumedConflictId &&
                (!stopConflictsRestoredRef.current ||
                  stopConflictsDirtyRef.current)
              ) {
                recordSettledOpIds(sessionId, [
                  settledStopConflictMarker(stopOp.consumedConflictId),
                ]);
                if (!isSessionProofPersisted(sessionId)) {
                  const markerSaved = await persistDetachedRevChain(
                    ownerId,
                    expectedEpoch,
                    sessionId
                  );
                  if (detachedEpochRef.current !== expectedEpoch) return;
                  if (!markerSaved) {
                    scheduleDetachedRetry(expectedEpoch);
                    return;
                  }
                }
              }
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                new Set([stopOp.opId])
              );
              continue;
            }
          }

          // If every queued set op in this batch is already confirmed on the
          // server and retained solely to finish persisting its revision proof
          // (with no stop pending), retry chain persistence without re-fetching
          // or re-mutating sets.
          if (
            !stopOp &&
            setBatch.length > 0 &&
            setBatch.every(
              (op) =>
                op.confirmedProofOnly === true ||
                confirmedProofOpIdsRef.current.has(op.opId)
            )
          ) {
            const chainSaved = isSessionProofPersisted(sessionId)
              ? true
              : await persistDetachedRevChain(
                  ownerId,
                  expectedEpoch,
                  sessionId
                );
            if (detachedEpochRef.current !== expectedEpoch) return;
            if (!chainSaved) {
              scheduleDetachedRetry(expectedEpoch);
              return;
            }
            const proofIds = new Set(setBatch.map((op) => op.opId));
            for (const id of proofIds) {
              confirmedProofOpIdsRef.current.delete(id);
            }
            await removeDetachedOps(
              sessionId,
              ownerId,
              expectedEpoch,
              proofIds
            );
            continue;
          }

          const finishedAt =
            stopOp?.payload.finishedAt ?? new Date().toISOString();
          const elapsedSeconds = stopOp?.payload.elapsedSeconds;
          const rawStopExpectedRev =
            stopOp?.pinnedStopRevision != null &&
            Number.isInteger(stopOp.pinnedStopRevision) &&
            stopOp.pinnedStopRevision > 0
              ? stopOp.pinnedStopRevision
              : stopOp?.payload.expectedRevision != null &&
                  Number.isInteger(stopOp.payload.expectedRevision) &&
                  stopOp.payload.expectedRevision > 0
                ? stopOp.payload.expectedRevision
                : undefined;
          let unmatchedToReport = new Set<string>();
          let abortedByResume = false;
          const stopConflictBox: { session: PresetSessionResponse | null } = {
            session: null,
          };
          let stopWithheldOnConflict = false;
          let revisionlessStopConflicted =
            stopOp?.revisionlessConflict === true;
          let patchAttempt = 0;
          const confirmedBatchReplayIds = new Set<string>();
          const chainProofOpIds = new Set<string>();
          const chainProofStepsByOpId = new Map<string, Set<number>>();
          let committedPutSteps: number[] = [];
          const result = await patchDetachedServerSession(
            sessionId,
            ownerId,
            expectedEpoch,
            (serverSession) => {
              const attempt = patchAttempt++;
              const rawServerRev =
                serverSession.revision != null
                  ? Number(serverSession.revision)
                  : undefined;
              const serverRev =
                rawServerRev != null &&
                Number.isInteger(rawServerRev) &&
                rawServerRev > 0
                  ? rawServerRev
                  : undefined;
              // Reconcile confirmed watch replays on every GET (recording any
              // exact proven `r -> r + 1` steps even if first observed on a 409
              // retry, and accumulating positively confirmed IDs so a later 409
              // retry never re-applies a set another device subsequently edited).
              const replayAnalysis =
                setBatch.length > 0
                  ? reconcileMatchedWatchReplays(
                      sessionId,
                      serverSession,
                      setBatch,
                      confirmedBatchReplayIds
                    )
                  : {
                      settledReplayOpIds: new Set<string>(),
                      proofOpIds: new Set<string>(),
                      proofStepsByOpId: new Map<string, Set<number>>(),
                      chainUpdated: false,
                    };
              for (const id of replayAnalysis.settledReplayOpIds) {
                confirmedBatchReplayIds.add(id);
              }
              for (const id of replayAnalysis.proofOpIds) {
                chainProofOpIds.add(id);
                confirmedBatchReplayIds.add(id);
              }
              for (const [
                id,
                steps,
              ] of replayAnalysis.proofStepsByOpId.entries()) {
                addProofSteps(chainProofStepsByOpId, id, steps);
              }
              const effectiveSetBatch =
                replayAnalysis.settledReplayOpIds.size > 0
                  ? setBatch.filter(
                      (op) => !replayAnalysis.settledReplayOpIds.has(op.opId)
                    )
                  : setBatch;
              const stopExpectedRev =
                rawStopExpectedRev != null
                  ? resolveWatchRevisionChain(sessionId, rawStopExpectedRev)
                  : undefined;
              const alreadyFinished = serverSession.finished_at != null;
              const allowConfirmedStopRetry =
                stopOp?.payload.conflictRetryConfirmed === true &&
                rawStopExpectedRev == null &&
                (stopOp.consumedConflictId == null || serverRev == null) &&
                attempt === 0 &&
                !revisionlessStopConflicted;
              // Require an exact watch-proven revision baseline whenever the
              // server tracks revisions — and require a valid matching server
              // revision whenever a confirmed stop carries a numbered reviewed
              // baseline — while preserving the separate legacy first-attempt
              // policy for revisionless stops without a numbered baseline.
              const resumedOrEditedElsewhere =
                stopOp != null &&
                (useActiveWorkoutStore.getState().sessionId === sessionId ||
                  (!allowConfirmedStopRetry &&
                    (serverRev != null
                      ? stopExpectedRev == null || serverRev !== stopExpectedRev
                      : (stopOp.payload.conflictRetryConfirmed === true &&
                          rawStopExpectedRev != null) ||
                        attempt > 0 ||
                        revisionlessStopConflicted)));
              const stampFinish =
                stopOp != null && !alreadyFinished && !resumedOrEditedElsewhere;
              const isConfirmedStopConflictMismatch =
                stopOp != null &&
                stopOp.payload.conflictRetryConfirmed === true &&
                !alreadyFinished &&
                resumedOrEditedElsewhere;
              stopWithheldOnConflict = isConfirmedStopConflictMismatch;
              const totalTenths =
                stampFinish && elapsedSeconds != null && elapsedSeconds > 0
                  ? Math.round((elapsedSeconds / 60) * 10)
                  : 0;
              const needsDuration =
                totalTenths > 0 &&
                serverSession.exercises.length > 0 &&
                serverSession.exercises.every(
                  (e) => (e.duration_minutes ?? 0) <= 0
                );
              if (effectiveSetBatch.length === 0) {
                if (!stampFinish) {
                  if (isConfirmedStopConflictMismatch) {
                    stopConflictBox.session = serverSession;
                    return { status: 'conflict' };
                  }
                  return { status: 'noop' };
                }
                if (!needsDuration) {
                  return {
                    status: 'put',
                    patch: { finished_at: finishedAt },
                  };
                }
              }
              const {
                exercises,
                unmatchedSetOpIds,
                appliedOpIds,
                anySetChanged,
              } = applyDetachedMutationsToExercises(
                serverSession,
                effectiveSetBatch,
                elapsedSeconds,
                stampFinish
              );
              unmatchedToReport = unmatchedSetOpIds;
              if (!stampFinish && !anySetChanged) {
                if (isConfirmedStopConflictMismatch) {
                  stopConflictBox.session = serverSession;
                  return { status: 'conflict' };
                }
                return { status: 'noop' };
              }
              const newReceipts: WatchMutationReceipt[] = [];
              if (
                serverRev != null &&
                Number.isInteger(serverRev) &&
                serverRev > 0
              ) {
                for (const op of effectiveSetBatch) {
                  if (!appliedOpIds.has(op.opId)) continue;
                  const cleanClient = op.payload.clientId?.trim();
                  const cleanSet = op.payload.setId?.trim();
                  if (!cleanClient || !cleanSet) continue;
                  newReceipts.push({
                    client_id: cleanClient,
                    set_id: cleanSet,
                    action:
                      op.kind === 'uncomplete'
                        ? 'uncomplete'
                        : op.payload.rpeOnly === true
                          ? 'rpe'
                          : 'complete',
                    base_revision: serverRev,
                  });
                }
              }
              return {
                status: 'put',
                patch: {
                  exercises,
                  ...(stampFinish ? { finished_at: finishedAt } : {}),
                  ...(newReceipts.length > 0
                    ? {
                        activity_details:
                          buildMergedWatchReceiptActivityDetails(
                            serverSession,
                            newReceipts
                          ),
                      }
                    : {}),
                },
              };
            },
            {
              ...(stopOp != null
                ? {
                    checkBeforePut: async (
                      serverSession,
                      attempt,
                      firstRevision
                    ) => {
                      if (
                        useActiveWorkoutStore.getState().sessionId === sessionId
                      ) {
                        abortedByResume = true;
                        if (stopOp.payload.conflictRetryConfirmed === true) {
                          stopConflictBox.session =
                            useActiveWorkoutStore.getState().session ??
                            serverSession;
                        }
                        return false;
                      }
                      const curRev =
                        serverSession.revision != null
                          ? Number(serverSession.revision)
                          : undefined;
                      const resolvedStopRev =
                        rawStopExpectedRev != null
                          ? resolveWatchRevisionChain(
                              sessionId,
                              rawStopExpectedRev
                            )
                          : undefined;
                      if (
                        attempt > 0 &&
                        firstRevision != null &&
                        curRev != null &&
                        curRev !== firstRevision &&
                        (resolvedStopRev == null || curRev !== resolvedStopRev)
                      ) {
                        // Another device modified or resumed the session during
                        // a 409 conflict; do not adopt the newer revision to
                        // stamp finished_at onto a potentially resumed arm.
                        abortedByResume = true;
                        if (stopOp.payload.conflictRetryConfirmed === true) {
                          stopConflictBox.session = serverSession;
                        }
                        return false;
                      }
                      if (
                        stopOp.payload.conflictRetryConfirmed === true &&
                        serverSession.finished_at == null &&
                        curRev != null &&
                        Number.isInteger(curRev) &&
                        curRev > 0 &&
                        (rawStopExpectedRev == null ||
                          stopOp.pinnedStopRevisionUnpersisted === true)
                      ) {
                        if (stopOp.pinnedStopRevision == null) {
                          stopOp.pinnedStopRevision = curRev;
                        }
                        delete stopOp.pinnedStopRevisionUnpersisted;
                        const pinPersisted = await persistDetachedOps(
                          ownerId,
                          expectedEpoch
                        );
                        if (!pinPersisted) {
                          stopOp.pinnedStopRevisionUnpersisted = true;
                        }
                        if (detachedEpochRef.current !== expectedEpoch) {
                          return false;
                        }
                        if (!pinPersisted) {
                          return 'retryable';
                        }
                        if (
                          useActiveWorkoutStore.getState().sessionId ===
                          sessionId
                        ) {
                          abortedByResume = true;
                          stopConflictBox.session =
                            useActiveWorkoutStore.getState().session ??
                            serverSession;
                          return false;
                        }
                      }
                      return true;
                    },
                  }
                : {}),
              onCommittedSteps: (steps) => {
                committedPutSteps = steps;
              },
              onConflict: async (conflictRev) => {
                if (stopOp != null && conflictRev == null) {
                  revisionlessStopConflicted = true;
                  stopOp.revisionlessConflict = true;
                  if (stopOp.payload.conflictRetryConfirmed === true) {
                    delete stopOp.revisionlessConflictUnpersisted;
                    const persisted = await persistDetachedOps(
                      ownerId,
                      expectedEpoch
                    );
                    if (!persisted) {
                      stopOp.revisionlessConflictUnpersisted = true;
                    }
                  }
                }
              },
            }
          );

          if (result === 'applied') {
            const settledSetOps = setBatch.filter(
              (op) => !unmatchedToReport.has(op.opId)
            );
            for (const op of settledSetOps) {
              chainProofOpIds.add(op.opId);
            }
            if (committedPutSteps.length > 0 && setBatch.length > 0) {
              const appliedSetOps = settledSetOps.filter(
                (op) => !confirmedBatchReplayIds.has(op.opId)
              );
              const putProofCarrier =
                appliedSetOps[0] ?? settledSetOps[0] ?? setBatch[0];
              chainProofOpIds.add(putProofCarrier.opId);
              addProofSteps(
                chainProofStepsByOpId,
                putProofCarrier.opId,
                committedPutSteps
              );
            }
          }

          if (detachedEpochRef.current !== expectedEpoch) {
            // Even if the bridge was disabled while GET or PUT was in flight,
            // mark confirmed/committed ops in memory before exiting so
            // re-enabling for the same owner never re-executes them. Account
            // switches already clear `pendingDetachedOpsRef`.
            const confirmedIds = new Set<string>([
              ...confirmedBatchReplayIds,
              ...chainProofOpIds,
            ]);
            if (confirmedIds.size > 0) {
              markOpsConfirmedProofOnly(
                sessionId,
                ownerId,
                expectedEpoch,
                confirmedIds,
                chainProofStepsByOpId
              );
            }
            return;
          }

          if (result === 'conflict') {
            await retainConfirmedReplays(
              sessionId,
              ownerId,
              expectedEpoch,
              confirmedBatchReplayIds,
              chainProofOpIds,
              chainProofStepsByOpId
            );
            if (detachedEpochRef.current !== expectedEpoch) return;
            if (stopOp != null && stopConflictBox.session != null) {
              const conflictSaved = await recordRecoverableStopConflict(
                stopOp,
                stopConflictBox.session,
                expectedEpoch
              );
              if (detachedEpochRef.current !== expectedEpoch) return;
              if (!conflictSaved) {
                if (stopOp.revisionlessConflictUnpersisted === true) {
                  delete stopOp.revisionlessConflictUnpersisted;
                  const persistedRefusal = await persistDetachedOps(
                    ownerId,
                    expectedEpoch
                  );
                  if (!persistedRefusal) {
                    stopOp.revisionlessConflictUnpersisted = true;
                  }
                  if (detachedEpochRef.current !== expectedEpoch) return;
                }
                scheduleDetachedRetry(expectedEpoch);
                return;
              }
              const toRemove = new Set<string>([
                stopOp.opId,
                ...unmatchedToReport,
              ]);
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                toRemove
              );
              continue;
            }
            scheduleDetachedRetry(expectedEpoch);
            return;
          }

          if (result === 'aborted') {
            if (abortedByResume && stopOp != null) {
              await retainConfirmedReplays(
                sessionId,
                ownerId,
                expectedEpoch,
                confirmedBatchReplayIds,
                chainProofOpIds,
                chainProofStepsByOpId
              );
              if (detachedEpochRef.current !== expectedEpoch) return;
              if (
                stopOp.payload.conflictRetryConfirmed === true &&
                stopConflictBox.session != null &&
                stopConflictBox.session.finished_at == null
              ) {
                const conflictSaved = await recordRecoverableStopConflict(
                  stopOp,
                  stopConflictBox.session,
                  expectedEpoch
                );
                if (detachedEpochRef.current !== expectedEpoch) return;
                if (!conflictSaved) {
                  scheduleDetachedRetry(expectedEpoch);
                  return;
                }
              } else if (
                stopOp.consumedConflictId &&
                (!stopConflictsRestoredRef.current ||
                  stopConflictsDirtyRef.current)
              ) {
                recordSettledOpIds(sessionId, [
                  settledStopConflictMarker(stopOp.consumedConflictId),
                ]);
                if (!isSessionProofPersisted(sessionId)) {
                  const markerSaved = await persistDetachedRevChain(
                    ownerId,
                    expectedEpoch,
                    sessionId
                  );
                  if (detachedEpochRef.current !== expectedEpoch) return;
                  if (!markerSaved) {
                    scheduleDetachedRetry(expectedEpoch);
                    return;
                  }
                }
              }
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                new Set([stopOp.opId])
              );
              continue;
            }
            return;
          }

          if (unmatchedToReport.size > 0) {
            addLog(
              `Watch detached workout sync skipped ${unmatchedToReport.size} unmapped or removed set operation(s) for session ${sessionId} so remaining updates can finish`,
              'WARNING'
            );
          }

          if (result === 'retryable') {
            await retainConfirmedReplays(
              sessionId,
              ownerId,
              expectedEpoch,
              confirmedBatchReplayIds,
              chainProofOpIds,
              chainProofStepsByOpId
            );
            if (detachedEpochRef.current !== expectedEpoch) return;
            const retryableToRemove = new Set<string>(unmatchedToReport);
            if (
              revisionlessStopConflicted &&
              stopOp != null &&
              stopOp.payload.conflictRetryConfirmed !== true
            ) {
              // An unguarded finish PUT on a revisionless server returned 409
              // and retry failed transiently: settle only this stop so later
              // scheduled retries cannot stamp finished_at onto a resumed
              // session, while keeping pending set edits retryable.
              retryableToRemove.add(stopOp.opId);
            }
            if (retryableToRemove.size > 0) {
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                retryableToRemove
              );
              if (detachedEpochRef.current !== expectedEpoch) return;
            } else if (
              revisionlessStopConflicted &&
              stopOp != null &&
              stopOp.payload.conflictRetryConfirmed === true &&
              stopOp.revisionlessConflictUnpersisted === true
            ) {
              delete stopOp.revisionlessConflictUnpersisted;
              const persistedRefusal = await persistDetachedOps(
                ownerId,
                expectedEpoch
              );
              if (!persistedRefusal) {
                stopOp.revisionlessConflictUnpersisted = true;
              }
              if (detachedEpochRef.current !== expectedEpoch) return;
            }
            if (
              (pendingDetachedOpsRef.current.get(sessionId)?.length ?? 0) > 0
            ) {
              scheduleDetachedRetry(expectedEpoch);
            }
            return;
          }
          const settledIds = new Set<string>(setBatch.map((op) => op.opId));
          if (stopOp && !stopWithheldOnConflict) settledIds.add(stopOp.opId);
          if (result === 'applied') {
            for (const op of setBatch) {
              if (!unmatchedToReport.has(op.opId)) {
                handledSetClientIdsRef.current.add(op.payload.clientId);
              }
            }
          }
          const needsStopConsumedMarker =
            stopOp != null &&
            !stopWithheldOnConflict &&
            stopOp.consumedConflictId != null &&
            (!stopConflictsRestoredRef.current ||
              stopConflictsDirtyRef.current);
          if (needsStopConsumedMarker && stopOp?.consumedConflictId) {
            recordSettledOpIds(sessionId, [
              settledStopConflictMarker(stopOp.consumedConflictId),
            ]);
          }
          // Mark confirmed/settled ops as confirmedProofOnly and record their
          // settled opIds BEFORE awaiting proof persistence so disabling the
          // bridge while storage is pending never leaves them executable and
          // saving the proof atomically records settled opIds for restarts.
          if (chainProofOpIds.size > 0) {
            markOpsConfirmedProofOnly(
              sessionId,
              ownerId,
              expectedEpoch,
              chainProofOpIds,
              chainProofStepsByOpId
            );
            recordSettledOpIds(sessionId, chainProofOpIds);
          }
          if (!isSessionProofPersisted(sessionId)) {
            const chainSaved = await persistDetachedRevChain(
              ownerId,
              expectedEpoch,
              sessionId
            );
            if (detachedEpochRef.current !== expectedEpoch) return;
            if (
              !chainSaved &&
              (chainProofOpIds.size > 0 || needsStopConsumedMarker)
            ) {
              const retainedIds = new Set<string>(chainProofOpIds);
              if (needsStopConsumedMarker && stopOp) {
                retainedIds.add(stopOp.opId);
              }
              const nonProofSettled = new Set<string>(
                [...settledIds].filter((id) => !retainedIds.has(id))
              );
              if (nonProofSettled.size > 0) {
                await removeDetachedOps(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  nonProofSettled
                );
              } else {
                await persistDetachedOps(ownerId, expectedEpoch);
              }
              scheduleDetachedRetry(expectedEpoch);
              return;
            }
          }
          for (const id of chainProofOpIds) {
            confirmedProofOpIdsRef.current.delete(id);
          }
          await removeDetachedOps(
            sessionId,
            ownerId,
            expectedEpoch,
            settledIds
          );
        }
      }),
    [
      applyDetachedMutationsToExercises,
      clearDetachedChunkArrivalsForSession,
      clearDetachedTelemetryRetryTimer,
      clearFlushRetryTimer,
      enqueueDetachedSessionWork,
      isLiveStopSettled,
      isSessionProofPersisted,
      markLiveStopSettled,
      markOpsConfirmedProofOnly,
      patchDetachedServerSession,
      persistDetachedOps,
      persistDetachedRevChain,
      reconcileMatchedWatchReplays,
      recordProvenRevSteps,
      recordRecoverableStopConflict,
      recordSettledOpIds,
      removeDetachedOps,
      resolvePinnedServerConfig,
      resolveWatchRevisionChain,
      retainConfirmedReplays,
      scheduleDetachedRetry,
    ]
  );

  const mergeDetachedOpIntoMap = useCallback((op: DetachedQueuedOp): void => {
    // Only confirmed discards (204/404 or phone-live discard) populate
    // `discardedSessionsRef`; while a detached discard is still pending, keep
    // late edits in the queue so they still run if the server refuses discard.
    if (
      op.kind !== 'discard' &&
      discardedSessionsRef.current.has(op.sessionId)
    ) {
      return;
    }
    const existing = pendingDetachedOpsRef.current.get(op.sessionId) ?? [];
    if (!existing.some((item) => item.opId === op.opId)) {
      pendingDetachedOpsRef.current.set(op.sessionId, [...existing, op]);
    }
  }, []);

  const ensureDetachedOpsRestored = useCallback(
    async (ownerId: string, expectedEpoch: number): Promise<boolean> => {
      if (!ownerId || detachedEpochRef.current !== expectedEpoch) return false;
      if (detachedRestoredRef.current) return true;
      const inFlight = detachedRestorePromiseRef.current;
      if (
        inFlight &&
        inFlight.ownerId === ownerId &&
        inFlight.epoch === expectedEpoch
      ) {
        return inFlight.promise;
      }
      if (
        !detachedStorageGenerationRef.current ||
        detachedStorageGenerationRef.current.ownerId !== ownerId
      ) {
        detachedStorageGenerationRef.current = {
          ownerId,
          generation: getWatchDetachedStorageGeneration(ownerId),
        };
      }
      const expectedStorageGen =
        detachedStorageGenerationRef.current.generation;
      let restorePromise: Promise<boolean> | undefined;
      restorePromise = (async (): Promise<boolean> => {
        try {
          const rawDetached = await AsyncStorage.getItem(
            watchDetachedWorkoutOpsKey(ownerId)
          );
          if (
            detachedEpochRef.current !== expectedEpoch ||
            getWatchDetachedStorageGeneration(ownerId) !== expectedStorageGen
          ) {
            return false;
          }
          const rawRevChain = await AsyncStorage.getItem(
            watchDetachedRevChainKey(ownerId)
          );
          if (
            detachedEpochRef.current !== expectedEpoch ||
            getWatchDetachedStorageGeneration(ownerId) !== expectedStorageGen
          ) {
            return false;
          }
          if (rawRevChain) {
            try {
              const parsedChain = JSON.parse(rawRevChain) as unknown;
              if (Array.isArray(parsedChain)) {
                for (const entry of parsedChain) {
                  if (
                    Array.isArray(entry) &&
                    typeof entry[0] === 'string' &&
                    entry[1] &&
                    typeof entry[1] === 'object'
                  ) {
                    const base = Number(
                      (entry[1] as { baseRevision?: unknown }).baseRevision
                    );
                    const cur = Number(
                      (entry[1] as { currentRevision?: unknown })
                        .currentRevision
                    );
                    const rawSteps = (entry[1] as { provenSteps?: unknown })
                      .provenSteps;
                    const rawSettled = (entry[1] as { settledOpIds?: unknown })
                      .settledOpIds;
                    const stepSet = new Set<number>();
                    if (
                      Number.isInteger(base) &&
                      base > 0 &&
                      Number.isInteger(cur) &&
                      cur > base
                    ) {
                      for (let r = base; r < cur; r += 1) {
                        stepSet.add(r);
                      }
                    }
                    if (Array.isArray(rawSteps)) {
                      for (const v of rawSteps) {
                        const n = Number(v);
                        if (Number.isInteger(n) && n > 0) stepSet.add(n);
                      }
                    }
                    const settledSet = new Set<string>();
                    if (Array.isArray(rawSettled)) {
                      for (const v of rawSettled) {
                        if (typeof v === 'string' && v.trim().length > 0) {
                          settledSet.add(v.trim());
                        }
                      }
                    }
                    if (stepSet.size > 0) {
                      detachedRevStepsRef.current.set(entry[0], stepSet);
                    }
                    if (settledSet.size > 0) {
                      detachedSettledOpIdsRef.current.set(entry[0], settledSet);
                    }
                    if (stepSet.size > 0 || settledSet.size > 0) {
                      revChainVersionBySessionRef.current.set(entry[0], 1);
                      persistedRevChainVersionBySessionRef.current.set(
                        entry[0],
                        1
                      );
                    }
                  }
                }
              }
            } catch {
              // Ignore malformed cached revision chain.
            }
          }
          let droppedSettledFromDisk = false;
          if (rawDetached) {
            const parsed = JSON.parse(rawDetached) as unknown;
            if (Array.isArray(parsed)) {
              for (const item of parsed) {
                if (
                  item &&
                  typeof item === 'object' &&
                  (item as DetachedQueuedOp).ownerId === ownerId &&
                  typeof (item as DetachedQueuedOp).sessionId === 'string' &&
                  typeof (item as DetachedQueuedOp).opId === 'string'
                ) {
                  const op = item as DetachedQueuedOp;
                  if (isOpDurablySettled(op)) {
                    droppedSettledFromDisk = true;
                    pinUnpersistedQueueRemovals(op.sessionId, [op.opId]);
                    continue;
                  }
                  mergeDetachedOpIntoMap(op);
                }
              }
            }
          }
          const buffered = bufferedDetachedOpsRef.current.splice(0);
          const mergedOps: DetachedQueuedOp[] = [];
          const settledBufferedAcks: PendingNativeAck[] = [];
          for (const op of buffered) {
            if (op.ownerId === ownerId) {
              if (isOpDurablySettled(op)) {
                const ack = trackPendingNativeAck(op, true);
                if (ack) settledBufferedAcks.push(ack);
                continue;
              }
              trackPendingNativeAck(op, false);
              mergeDetachedOpIntoMap(op);
              mergedOps.push(op);
            }
          }
          // Pass 1: drop any surviving in-memory ops whose settlement and steps
          // are already durably persisted in `watchDetachedRevChainKey`.
          for (const [sid, ops] of [
            ...pendingDetachedOpsRef.current.entries(),
          ]) {
            const remaining: DetachedQueuedOp[] = [];
            for (const op of ops) {
              if (op.ownerId === ownerId && isOpDurablySettled(op)) {
                droppedSettledFromDisk = true;
                pinUnpersistedQueueRemovals(op.sessionId, [op.opId]);
                confirmedProofOpIdsRef.current.delete(op.opId);
                continue;
              }
              remaining.push(op);
            }
            if (remaining.length === 0) {
              pendingDetachedOpsRef.current.delete(sid);
            } else if (remaining.length !== ops.length) {
              pendingDetachedOpsRef.current.set(sid, remaining);
            }
          }
          // Pass 2: rebuild proof tracking from the entire merged pending queue
          // (not only ops loaded from disk) so operations surviving an enable
          // toggle in memory keep their confirmedProofOnly + proven revision
          // steps even when both proof and fallback queue persistence failed.
          for (const [sid, ops] of pendingDetachedOpsRef.current.entries()) {
            for (const op of ops) {
              if (
                op.ownerId === ownerId &&
                (op.kind === 'complete' || op.kind === 'uncomplete') &&
                op.confirmedProofOnly === true
              ) {
                confirmedProofOpIdsRef.current.add(op.opId);
                const steps = getOpProvenRevisionSteps(op);
                if (steps.length > 0) {
                  recordProvenRevSteps(sid, steps);
                }
                recordSettledOpIds(sid, [op.opId]);
              }
            }
          }
          detachedRestoredRef.current = true;
          const pendingSettledPromoted = await promotePendingSettledWatchStops(
            ownerId,
            expectedEpoch
          );
          if (detachedEpochRef.current !== expectedEpoch) return false;
          if (!pendingSettledPromoted) {
            scheduleDetachedRetry(expectedEpoch);
          }
          let allAcked = true;
          if (mergedOps.length > 0 || droppedSettledFromDisk) {
            const persisted = await persistDetachedOps(ownerId, expectedEpoch);
            if (detachedEpochRef.current !== expectedEpoch) return false;
            if (persisted) {
              for (const op of mergedOps) {
                if (shouldDeferNativeAckUntilSettled(op)) continue;
                const ack = trackPendingNativeAck(op, true);
                if (ack && !(await attemptNativeAck(ack))) {
                  allAcked = false;
                }
              }
            } else if (droppedSettledFromDisk) {
              scheduleDetachedRetry(expectedEpoch);
            }
          }
          for (const ack of settledBufferedAcks) {
            if (detachedEpochRef.current !== expectedEpoch) return false;
            if (!(await attemptNativeAck(ack))) {
              allAcked = false;
            }
          }
          if (!allAcked) {
            scheduleDetachedRetry(expectedEpoch);
          }
          syncPendingRef.current();
          if (deferredLivePreflightEventsRef.current.size > 0) {
            scheduleDetachedRetry(expectedEpoch);
          }
          // Restore saved stop conflicts independently so a conflict-key read
          // failure never stalls unrelated detached set sync.
          await ensureStopConflictsRestored(ownerId, expectedEpoch);
          return true;
        } catch (error) {
          addLog(
            `Watch detached workout queue restore failed; keeping buffered events for retry: ${String(error)}`,
            'WARNING'
          );
          scheduleDetachedRetry(expectedEpoch);
          return false;
        } finally {
          if (detachedRestorePromiseRef.current?.promise === restorePromise) {
            detachedRestorePromiseRef.current = null;
          }
        }
      })();
      detachedRestorePromiseRef.current = {
        ownerId,
        epoch: expectedEpoch,
        promise: restorePromise,
      };
      return restorePromise;
    },
    [
      attemptNativeAck,
      ensureStopConflictsRestored,
      isOpDurablySettled,
      mergeDetachedOpIntoMap,
      persistDetachedOps,
      pinUnpersistedQueueRemovals,
      promotePendingSettledWatchStops,
      recordProvenRevSteps,
      recordSettledOpIds,
      scheduleDetachedRetry,
      trackPendingNativeAck,
    ]
  );

  const presentNextStopConflict = useCallback((): void => {
    if (!stopConflictsRestoredRef.current) return;
    if (activeStopConflictAlertTokenRef.current != null) return;
    const activeOwner = ownerRef.current;
    if (!activeOwner) return;
    const genEntry = detachedStorageGenerationRef.current;
    if (
      !genEntry ||
      genEntry.ownerId !== activeOwner ||
      getWatchDetachedStorageGeneration(activeOwner) !== genEntry.generation
    ) {
      return;
    }
    let nextConflict: DetachedStopConflict | null = null;
    for (const conflict of detachedStopConflictsRef.current.values()) {
      if (conflict.ownerId === activeOwner) {
        nextConflict = conflict;
        break;
      }
    }
    if (!nextConflict) return;
    const conflict = nextConflict;
    const alertEpoch = detachedEpochRef.current;
    const alertConflictGen = genEntry.generation;
    const isConflictGenerationCurrent = (): boolean =>
      detachedStorageGenerationRef.current?.ownerId === conflict.ownerId &&
      detachedStorageGenerationRef.current.generation === alertConflictGen &&
      getWatchDetachedStorageGeneration(conflict.ownerId) === alertConflictGen;
    const alertToken = ++stopConflictAlertSeqRef.current;
    activeStopConflictAlertTokenRef.current = alertToken;
    const clearActiveAlert = (): void => {
      if (activeStopConflictAlertTokenRef.current === alertToken) {
        activeStopConflictAlertTokenRef.current = null;
      }
    };
    const workoutName =
      conflict.latestServerName ??
      i18n.t('workout.watchFinishConflictFallbackName', {
        defaultValue: 'Workout',
      });
    const completedText = formatLocalizedNumber(conflict.latestCompletedSets);
    const totalText = formatLocalizedNumber(conflict.latestTotalSets);
    const statusLabel = i18n.t('workout.watchFinishConflictStatusInProgress', {
      defaultValue: 'In progress',
    });
    const message =
      conflict.latestFinishedAt != null
        ? conflict.latestServerRevision != null
          ? i18n.t('workout.watchFinishConflictFinishedMessage', {
              defaultValue:
                '{{name}} was already finished on another device ({{completed}}/{{total}} sets, revision {{revision}}).',
              name: workoutName,
              completed: completedText,
              total: totalText,
              revision: formatLocalizedNumber(conflict.latestServerRevision),
            })
          : i18n.t('workout.watchFinishConflictFinishedMessageNoRevision', {
              defaultValue:
                '{{name}} was already finished on another device ({{completed}}/{{total}} sets).',
              name: workoutName,
              completed: completedText,
              total: totalText,
            })
        : conflict.latestServerRevision != null
          ? i18n.t('workout.watchFinishConflictMessage', {
              defaultValue:
                '{{name}} changed since the watch tried to finish it ({{status}}, {{completed}}/{{total}} sets, revision {{revision}}). Finish this workout anyway?',
              name: workoutName,
              status: statusLabel,
              completed: completedText,
              total: totalText,
              revision: formatLocalizedNumber(conflict.latestServerRevision),
            })
          : i18n.t('workout.watchFinishConflictMessageNoRevision', {
              defaultValue:
                '{{name}} changed since the watch tried to finish it ({{status}}, {{completed}}/{{total}} sets). Finish this workout anyway?',
              name: workoutName,
              status: statusLabel,
              completed: completedText,
              total: totalText,
            });
    const dismissConflict = async (): Promise<void> => {
      clearActiveAlert();
      if (
        detachedEpochRef.current !== alertEpoch ||
        !isConflictGenerationCurrent()
      ) {
        return;
      }
      if (
        detachedStopConflictsRef.current.get(conflict.sessionId) !== conflict
      ) {
        presentNextStopConflictRef.current();
        return;
      }
      if (
        pendingLiveStopsRef.current.get(conflict.sessionId)?.conflictRecord ===
        conflict
      ) {
        pendingLiveStopsRef.current.delete(conflict.sessionId);
      }
      detachedStopConflictsRef.current.delete(conflict.sessionId);
      const persisted = await persistDetachedStopConflicts(
        conflict.ownerId,
        alertEpoch
      );
      if (
        detachedEpochRef.current !== alertEpoch ||
        !isConflictGenerationCurrent()
      ) {
        return;
      }
      if (!persisted) {
        if (!detachedStopConflictsRef.current.has(conflict.sessionId)) {
          detachedStopConflictsRef.current.set(conflict.sessionId, conflict);
        }
        presentNextStopConflictRef.current();
        return;
      }
      presentNextStopConflictRef.current();
    };
    const finishConflict = async (): Promise<void> => {
      clearActiveAlert();
      if (
        detachedEpochRef.current !== alertEpoch ||
        !isConflictGenerationCurrent()
      ) {
        return;
      }
      if (
        detachedStopConflictsRef.current.get(conflict.sessionId) !== conflict
      ) {
        presentNextStopConflictRef.current();
        return;
      }
      const reviewedPayload: WatchWorkoutStopPayload = {
        ...conflict.payload,
        conflictRetryConfirmed: true,
        ...(conflict.latestServerRevision != null
          ? { expectedRevision: conflict.latestServerRevision }
          : {}),
      };
      if (conflict.latestServerRevision == null) {
        delete reviewedPayload.expectedRevision;
      }
      const liveState = useActiveWorkoutStore.getState();
      if (liveState.sessionId === conflict.sessionId) {
        const liveRunKey = activeWorkoutRunKey(liveState);
        let retryPayload = reviewedPayload;
        const outcome = await finishLiveWorkoutRef.current(reviewedPayload, {
          allowDirtyLiveSave: true,
          expectedRunKey: liveRunKey,
          handoffStop: {
            kind: 'stop',
            opId: conflict.opId,
            ownerId: conflict.ownerId,
            sessionId: conflict.sessionId,
            payload: reviewedPayload,
          },
          handoffEpoch: alertEpoch,
          onSavedRevision: (savedRev) => {
            retryPayload = {
              ...reviewedPayload,
              expectedRevision: savedRev,
            };
          },
        });
        if (
          detachedEpochRef.current !== alertEpoch ||
          !isConflictGenerationCurrent()
        ) {
          return;
        }
        if (outcome === 'settled') {
          if (
            pendingLiveStopsRef.current.get(conflict.sessionId)?.liveRunKey ===
            liveRunKey
          ) {
            pendingLiveStopsRef.current.delete(conflict.sessionId);
          }
          await consumeLiveStopConflict(conflict, alertEpoch);
          if (detachedEpochRef.current === alertEpoch) {
            presentNextStopConflictRef.current();
          }
        } else if (outcome === 'retryable' || outcome === 'retryable_handoff') {
          if (
            detachedStopConflictsRef.current.get(conflict.sessionId) ===
            conflict
          ) {
            pendingLiveStopsRef.current.set(conflict.sessionId, {
              op: {
                kind: 'stop',
                opId: conflict.opId,
                ownerId: conflict.ownerId,
                sessionId: conflict.sessionId,
                payload: retryPayload,
              },
              liveRunKey,
              allowDirtyLiveSave: true,
              conflictRecord: conflict,
              ...(outcome === 'retryable_handoff'
                ? { postStampHandoffOnly: true }
                : {}),
            });
            scheduleDetachedRetry(alertEpoch);
          } else {
            presentNextStopConflictRef.current();
          }
        } else if (
          typeof outcome === 'object' &&
          outcome.status === 'conflict'
        ) {
          if (
            pendingLiveStopsRef.current.get(conflict.sessionId)?.liveRunKey ===
            liveRunKey
          ) {
            pendingLiveStopsRef.current.delete(conflict.sessionId);
          }
          await recordRecoverableStopConflict(
            {
              kind: 'stop',
              opId: conflict.opId,
              ownerId: conflict.ownerId,
              sessionId: conflict.sessionId,
              payload: retryPayload,
            },
            outcome.latestSession,
            alertEpoch
          );
        } else if (
          detachedStopConflictsRef.current.get(conflict.sessionId) !== conflict
        ) {
          presentNextStopConflictRef.current();
        }
        return;
      }
      const conflictId = stopConflictId(conflict);
      const requeuedOp: DetachedQueuedOp = {
        kind: 'stop',
        opId: `${conflict.opId}:retry:${conflict.latestServerRevision ?? 'unrev'}:${Date.now()}`,
        ownerId: conflict.ownerId,
        sessionId: conflict.sessionId,
        payload: reviewedPayload,
        consumedConflictId: conflictId,
      };
      let shouldFlushRequeued = false;
      await enqueueDetachedSessionWork(conflict.sessionId, async () => {
        if (
          detachedEpochRef.current !== alertEpoch ||
          !isConflictGenerationCurrent()
        ) {
          return;
        }
        if (
          detachedStopConflictsRef.current.get(conflict.sessionId) !== conflict
        ) {
          return;
        }
        mergeDetachedOpIntoMap(requeuedOp);
        const persistedOp = await persistDetachedOps(
          conflict.ownerId,
          alertEpoch
        );
        if (
          detachedEpochRef.current !== alertEpoch ||
          !isConflictGenerationCurrent()
        ) {
          return;
        }
        if (!persistedOp) {
          const existing =
            pendingDetachedOpsRef.current.get(conflict.sessionId) ?? [];
          const rolledBack = existing.filter(
            (item) => item.opId !== requeuedOp.opId
          );
          if (rolledBack.length === 0) {
            pendingDetachedOpsRef.current.delete(conflict.sessionId);
          } else {
            pendingDetachedOpsRef.current.set(conflict.sessionId, rolledBack);
          }
          return;
        }
        if (
          detachedStopConflictsRef.current.get(conflict.sessionId) === conflict
        ) {
          detachedStopConflictsRef.current.delete(conflict.sessionId);
          const removedConflict = await persistDetachedStopConflicts(
            conflict.ownerId,
            alertEpoch
          );
          if (detachedEpochRef.current !== alertEpoch) return;
          if (!removedConflict) {
            stopConflictsDirtyRef.current = true;
            recordSettledOpIds(conflict.sessionId, [
              settledStopConflictMarker(conflictId),
            ]);
            const markerSaved = await persistDetachedRevChain(
              conflict.ownerId,
              alertEpoch,
              conflict.sessionId
            );
            if (detachedEpochRef.current !== alertEpoch) return;
            scheduleDetachedRetry(alertEpoch);
            if (!markerSaved) {
              syncPendingRef.current();
              return;
            }
          }
        }
        shouldFlushRequeued = true;
      });
      if (detachedEpochRef.current !== alertEpoch) return;
      if (!shouldFlushRequeued) {
        if (
          detachedStopConflictsRef.current.get(conflict.sessionId) !== conflict
        ) {
          presentNextStopConflictRef.current();
        }
        return;
      }
      syncPendingRef.current();
      await flushDetachedSessionOps(
        conflict.sessionId,
        conflict.ownerId,
        alertEpoch
      );
      if (detachedEpochRef.current === alertEpoch) {
        presentNextStopConflictRef.current();
      }
    };
    const buttons: {
      text: string;
      style?: 'default' | 'cancel' | 'destructive';
      onPress?: () => void;
    }[] = [];
    if (conflict.latestFinishedAt == null) {
      buttons.push({
        text: i18n.t('workout.watchFinishConflictActionFinish', {
          defaultValue: 'Finish Workout',
        }),
        onPress: () => {
          void finishConflict();
        },
      });
    }
    buttons.push({
      text: i18n.t('workout.watchFinishConflictActionDismiss', {
        defaultValue: 'Dismiss',
      }),
      style: 'destructive',
      onPress: () => {
        void dismissConflict();
      },
    });
    buttons.push({
      text: i18n.t('workout.watchFinishConflictActionLater', {
        defaultValue: 'Later',
      }),
      style: 'cancel',
      onPress: clearActiveAlert,
    });
    Alert.alert(
      i18n.t('workout.watchFinishConflictTitle', {
        defaultValue: 'Watch finish needs review',
      }),
      message,
      buttons,
      {
        cancelable: true,
        onDismiss: clearActiveAlert,
      }
    );
  }, [
    consumeLiveStopConflict,
    enqueueDetachedSessionWork,
    flushDetachedSessionOps,
    mergeDetachedOpIntoMap,
    persistDetachedOps,
    persistDetachedRevChain,
    persistDetachedStopConflicts,
    recordRecoverableStopConflict,
    recordSettledOpIds,
    scheduleDetachedRetry,
  ]);

  const enqueueAndFlushDetachedOp = useCallback(
    async (op: DetachedQueuedOp): Promise<void> => {
      const epoch = detachedEpochRef.current;
      if (!detachedRestoredRef.current) {
        if (
          !bufferedDetachedOpsRef.current.some(
            (existing) =>
              existing.sessionId === op.sessionId && existing.opId === op.opId
          )
        ) {
          bufferedDetachedOpsRef.current.push(op);
        }
        return;
      }
      if (isOpDurablySettled(op)) {
        const ack = trackPendingNativeAck(op, true);
        if (ack && !(await attemptNativeAck(ack))) {
          scheduleDetachedRetry(epoch);
        }
        return;
      }
      const ack = trackPendingNativeAck(op, false);
      mergeDetachedOpIntoMap(op);
      const persisted = await persistDetachedOps(op.ownerId, epoch);
      if (detachedEpochRef.current !== epoch) return;
      if (persisted && ack && !shouldDeferNativeAckUntilSettled(op)) {
        ack.readyToAck = true;
        if (!(await attemptNativeAck(ack))) {
          scheduleDetachedRetry(epoch);
        }
      }
      syncPendingRef.current();
      await flushDetachedSessionOps(op.sessionId, op.ownerId, epoch);
    },
    [
      attemptNativeAck,
      flushDetachedSessionOps,
      isOpDurablySettled,
      mergeDetachedOpIntoMap,
      persistDetachedOps,
      scheduleDetachedRetry,
      trackPendingNativeAck,
    ]
  );

  const settleLiveDetachedOp = useCallback(
    async (op: DetachedQueuedOp, expectedEpoch: number): Promise<void> => {
      const key = liveDetachedOpKey(op.sessionId, op.opId);
      if (detachedEpochRef.current !== expectedEpoch) {
        if (ownerRef.current === op.ownerId) {
          pendingLiveDetachedOpsRef.current.set(key, {
            op,
            saveConfirmed: true,
          });
        }
        return;
      }
      // Pin the current operation BEFORE recording settlement (without marking
      // it ready to acknowledge yet) so 128 older pinned native acks cannot
      // prune this op's settlement ID before its proof persists.
      trackPendingNativeAck(op, false);
      pendingLiveDetachedOpsRef.current.set(key, {
        op,
        saveConfirmed: true,
      });
      if (op.kind === 'complete' || op.kind === 'uncomplete') {
        recordSettledOpIds(op.sessionId, [op.opId]);
        const chainSaved = isSessionProofPersisted(op.sessionId)
          ? true
          : await persistDetachedRevChain(
              op.ownerId,
              expectedEpoch,
              op.sessionId
            );
        if (detachedEpochRef.current !== expectedEpoch) {
          if (ownerRef.current === op.ownerId) {
            pendingLiveDetachedOpsRef.current.set(key, {
              op,
              saveConfirmed: true,
            });
          }
          return;
        }
        if (!chainSaved) {
          const proofOp: DetachedQueuedOp = {
            ...op,
            confirmedProofOnly: true,
          };
          confirmedProofOpIdsRef.current.add(op.opId);
          mergeDetachedOpIntoMap(proofOp);
          markOpsConfirmedProofOnly(
            op.sessionId,
            op.ownerId,
            expectedEpoch,
            new Set([op.opId]),
            new Map()
          );
          await persistDetachedOps(op.ownerId, expectedEpoch);
          if (detachedEpochRef.current !== expectedEpoch) return;
          scheduleDetachedRetry(expectedEpoch);
          return;
        }
        confirmedProofOpIdsRef.current.delete(op.opId);
        if (
          pendingDetachedOpsRef.current
            .get(op.sessionId)
            ?.some((item) => item.opId === op.opId)
        ) {
          await removeDetachedOps(
            op.sessionId,
            op.ownerId,
            expectedEpoch,
            new Set([op.opId])
          );
          if (detachedEpochRef.current !== expectedEpoch) return;
        }
      }
      pendingLiveDetachedOpsRef.current.delete(key);
      const ack = pendingNativeAcksRef.current.get(op.sessionId)?.get(op.opId);
      if (ack) {
        ack.readyToAck = true;
        if (!(await attemptNativeAck(ack))) {
          scheduleDetachedRetry(expectedEpoch);
        }
      }
    },
    [
      attemptNativeAck,
      isSessionProofPersisted,
      markOpsConfirmedProofOnly,
      mergeDetachedOpIntoMap,
      persistDetachedOps,
      persistDetachedRevChain,
      recordSettledOpIds,
      removeDetachedOps,
      scheduleDetachedRetry,
      trackPendingNativeAck,
    ]
  );

  const flushPendingLiveDetachedOps = useCallback(
    async (
      ownerId: string,
      expectedEpoch: number,
      allowedEntries?: ReadonlyMap<string, PendingLiveDetachedOp>
    ): Promise<void> => {
      for (const [key, entry] of [
        ...pendingLiveDetachedOpsRef.current.entries(),
      ]) {
        if (detachedEpochRef.current !== expectedEpoch) return;
        if (entry.op.ownerId !== ownerId) continue;
        if (allowedEntries != null && allowedEntries.get(key) !== entry) {
          continue;
        }
        if (entry.needsReplayVerification && entry.op.kind === 'uncomplete') {
          const cur = useActiveWorkoutStore.getState();
          const resolvedSetId =
            cur.sessionId === entry.op.sessionId
              ? resolveLiveSetId(cur, entry.op.payload.setId)
              : null;
          const sameCompletion =
            cur.sessionId === entry.op.sessionId &&
            cur.startedAt === entry.needsReplayVerification.liveStartedAt &&
            resolvedSetId != null &&
            cur.completedSetIds[resolvedSetId] ===
              entry.needsReplayVerification.completedAt;
          if (pendingLiveDetachedOpsRef.current.get(key) === entry) {
            pendingLiveDetachedOpsRef.current.delete(key);
          }
          if (!sameCompletion) {
            if (discardedSessionsRef.current.has(entry.op.sessionId)) {
              await settleLiveDetachedOp(entry.op, expectedEpoch);
            }
            continue;
          }
          const activeDrain = deferredPreflightDrainRef.current;
          const tracksActiveSession =
            activeDrain != null &&
            activeDrain.ownerId === ownerId &&
            activeDrain.epoch === expectedEpoch;
          const pendingOpIdentity = {
            kind: entry.op.kind,
            ownerId: entry.op.ownerId,
            sessionId: entry.op.sessionId,
            opId: entry.op.opId,
          } as const;
          if (tracksActiveSession) {
            activeDrain.activeSessionId = entry.op.sessionId;
            activeDrain.activePendingOp = pendingOpIdentity;
          }
          try {
            await handleSetUncompletedRef.current(
              entry.op.payload,
              entry.needsReplayVerification,
              activeWorkoutRunKey(cur)
            );
          } finally {
            if (tracksActiveSession) {
              if (activeDrain.activeSessionId === entry.op.sessionId) {
                activeDrain.activeSessionId = null;
              }
              if (activeDrain.activePendingOp === pendingOpIdentity) {
                activeDrain.activePendingOp = null;
              }
            }
          }
          continue;
        }
        if (entry.saveConfirmed) {
          const activeDrain = deferredPreflightDrainRef.current;
          const tracksActiveSession =
            activeDrain != null &&
            activeDrain.ownerId === ownerId &&
            activeDrain.epoch === expectedEpoch;
          const pendingOpIdentity = {
            kind: entry.op.kind,
            ownerId: entry.op.ownerId,
            sessionId: entry.op.sessionId,
            opId: entry.op.opId,
          } as const;
          if (tracksActiveSession) {
            activeDrain.activeSessionId = entry.op.sessionId;
            activeDrain.activePendingOp = pendingOpIdentity;
          }
          try {
            await settleLiveDetachedOp(entry.op, expectedEpoch);
          } finally {
            if (tracksActiveSession) {
              if (activeDrain.activeSessionId === entry.op.sessionId) {
                activeDrain.activeSessionId = null;
              }
              if (activeDrain.activePendingOp === pendingOpIdentity) {
                activeDrain.activePendingOp = null;
              }
            }
          }
          continue;
        }
        const cur = useActiveWorkoutStore.getState();
        if (cur.sessionId === entry.op.sessionId) {
          const activeDrain = deferredPreflightDrainRef.current;
          const tracksActiveSession =
            activeDrain != null &&
            activeDrain.ownerId === ownerId &&
            activeDrain.epoch === expectedEpoch;
          const pendingOpIdentity = {
            kind: entry.op.kind,
            ownerId: entry.op.ownerId,
            sessionId: entry.op.sessionId,
            opId: entry.op.opId,
          } as const;
          if (tracksActiveSession) {
            activeDrain.activeSessionId = entry.op.sessionId;
            activeDrain.activePendingOp = pendingOpIdentity;
          }
          try {
            let outcome: 'saved' | 'clean' | 'failed' = 'clean';
            if (cur.hasUnsavedChanges) {
              outcome = await saveActiveWorkoutSession(queryClient);
              if (detachedEpochRef.current !== expectedEpoch) return;
            }
            if (isLiveWorkoutSaveConfirmed(outcome, entry.op.sessionId)) {
              entry.saveConfirmed = true;
              await settleLiveDetachedOp(entry.op, expectedEpoch);
            } else {
              scheduleDetachedRetry(expectedEpoch);
            }
          } finally {
            if (tracksActiveSession) {
              if (activeDrain.activeSessionId === entry.op.sessionId) {
                activeDrain.activeSessionId = null;
              }
              if (activeDrain.activePendingOp === pendingOpIdentity) {
                activeDrain.activePendingOp = null;
              }
            }
          }
        } else if (discardedSessionsRef.current.has(entry.op.sessionId)) {
          pendingLiveDetachedOpsRef.current.delete(key);
          await settleLiveDetachedOp(entry.op, expectedEpoch);
        }
      }
    },
    [scheduleDetachedRetry, settleLiveDetachedOp]
  );

  const flushPendingLiveStops = useCallback(
    async (
      ownerId: string,
      expectedEpoch: number,
      allowedEntries?: ReadonlyMap<string, PendingLiveStopOp>
    ): Promise<void> => {
      for (const [sid, entry] of [...pendingLiveStopsRef.current.entries()]) {
        if (detachedEpochRef.current !== expectedEpoch) return;
        if (entry.op.ownerId !== ownerId) continue;
        if (allowedEntries != null && allowedEntries.get(sid) !== entry) {
          continue;
        }
        if (
          !entry.postStampHandoffOnly &&
          hasPendingLiveVerificationForSession(ownerId, sid)
        ) {
          scheduleDetachedRetry(expectedEpoch);
          continue;
        }
        const cur = useActiveWorkoutStore.getState();
        const sameRun =
          cur.sessionId === sid &&
          activeWorkoutRunKey(cur) === entry.liveRunKey;
        if (!sameRun) {
          if (entry.postStampHandoffOnly) {
            const handoffKey = clearHandoffKey(
              entry.op.ownerId,
              entry.op.sessionId,
              entry.op.opId
            );
            const clearEntry = pendingClearHandoffsRef.current.get(handoffKey);
            let persisted: boolean;
            if (clearEntry?.persistPromise != null) {
              persisted = await clearEntry.persistPromise;
            } else {
              const retryPromise = persistActiveWorkoutStoreNow();
              if (clearEntry) {
                clearEntry.persistPromise = retryPromise;
              }
              persisted = await retryPromise;
            }
            if (detachedEpochRef.current !== expectedEpoch) return;
            if (!persisted) {
              if (clearEntry) {
                clearEntry.failed = true;
                clearEntry.persistPromise = null;
              }
              scheduleDetachedRetry(expectedEpoch);
              continue;
            }
            const settledSaved = await markLiveStopSettled(
              entry.op,
              expectedEpoch
            );
            if (detachedEpochRef.current !== expectedEpoch) return;
            if (!settledSaved) {
              if (clearEntry) {
                clearEntry.failed = true;
                clearEntry.persistPromise = null;
              }
              scheduleDetachedRetry(expectedEpoch);
              continue;
            }
            if (
              clearEntry &&
              pendingClearHandoffsRef.current.get(handoffKey) === clearEntry
            ) {
              pendingClearHandoffsRef.current.delete(handoffKey);
            }
            if (pendingLiveStopsRef.current.get(sid) === entry) {
              pendingLiveStopsRef.current.delete(sid);
            }
            if (entry.conflictRecord) {
              await consumeLiveStopConflict(
                entry.conflictRecord,
                expectedEpoch
              );
              if (detachedEpochRef.current === expectedEpoch) {
                presentNextStopConflictRef.current();
              }
            } else {
              const ack = trackPendingNativeAck(entry.op, true);
              if (ack && !(await attemptNativeAck(ack))) {
                scheduleDetachedRetry(expectedEpoch);
              }
            }
            continue;
          }
          if (pendingLiveStopsRef.current.get(sid) === entry) {
            pendingLiveStopsRef.current.delete(sid);
          }
          if (!entry.conflictRecord && discardedSessionsRef.current.has(sid)) {
            const ack = trackPendingNativeAck(entry.op, true);
            if (ack && !(await attemptNativeAck(ack))) {
              scheduleDetachedRetry(expectedEpoch);
            }
          }
          continue;
        }
        const outcome = await finishLiveWorkoutRef.current(entry.op.payload, {
          expectedRunKey: entry.liveRunKey,
          handoffStop: entry.op,
          handoffEpoch: expectedEpoch,
          ...(entry.postStampHandoffOnly ? { postStampHandoffOnly: true } : {}),
          ...(entry.allowDirtyLiveSave
            ? {
                allowDirtyLiveSave: true,
                onSavedRevision: (savedRev) => {
                  entry.op = {
                    ...entry.op,
                    payload: {
                      ...entry.op.payload,
                      expectedRevision: savedRev,
                    },
                  };
                },
              }
            : {}),
        });
        if (detachedEpochRef.current !== expectedEpoch) return;
        if (outcome === 'settled') {
          const settledSaved = await markLiveStopSettled(
            entry.op,
            expectedEpoch
          );
          if (detachedEpochRef.current !== expectedEpoch) return;
          if (!settledSaved) {
            entry.postStampHandoffOnly = true;
            scheduleDetachedRetry(expectedEpoch);
            continue;
          }
          if (pendingLiveStopsRef.current.get(sid) === entry) {
            pendingLiveStopsRef.current.delete(sid);
          }
          if (entry.conflictRecord) {
            await consumeLiveStopConflict(entry.conflictRecord, expectedEpoch);
            if (detachedEpochRef.current === expectedEpoch) {
              presentNextStopConflictRef.current();
            }
          } else {
            const ack = trackPendingNativeAck(entry.op, true);
            if (ack && !(await attemptNativeAck(ack))) {
              scheduleDetachedRetry(expectedEpoch);
            }
          }
        } else if (outcome === 'retryable' || outcome === 'retryable_handoff') {
          if (outcome === 'retryable_handoff') {
            entry.postStampHandoffOnly = true;
          }
          scheduleDetachedRetry(expectedEpoch);
        } else if (
          typeof outcome === 'object' &&
          outcome.status === 'conflict'
        ) {
          const saved = await recordRecoverableStopConflict(
            entry.op,
            outcome.latestSession,
            expectedEpoch
          );
          if (detachedEpochRef.current !== expectedEpoch) return;
          if (saved) {
            if (pendingLiveStopsRef.current.get(sid) === entry) {
              pendingLiveStopsRef.current.delete(sid);
            }
            if (!entry.conflictRecord) {
              const ack = trackPendingNativeAck(entry.op, true);
              if (ack && !(await attemptNativeAck(ack))) {
                scheduleDetachedRetry(expectedEpoch);
              }
            }
          } else {
            scheduleDetachedRetry(expectedEpoch);
          }
        } else if (pendingLiveStopsRef.current.get(sid) === entry) {
          pendingLiveStopsRef.current.delete(sid);
        }
      }
    },
    [
      attemptNativeAck,
      consumeLiveStopConflict,
      hasPendingLiveVerificationForSession,
      markLiveStopSettled,
      recordRecoverableStopConflict,
      scheduleDetachedRetry,
      trackPendingNativeAck,
    ]
  );

  const drainDeferredLivePreflightEvents = useCallback(
    async (
      activeOwner: string,
      epoch: number,
      allowedPendingLiveOps?: ReadonlyMap<string, PendingLiveDetachedOp>
    ): Promise<void> => {
      if (!detachedRestoredRef.current) return;
      while (
        deferredPreflightDrainRef.current != null &&
        deferredPreflightDrainRef.current.ownerId === activeOwner &&
        deferredPreflightDrainRef.current.epoch === epoch
      ) {
        await deferredPreflightDrainRef.current.promise;
        if (detachedEpochRef.current !== epoch) return;
      }
      const hasAllowedPendingLiveOps =
        allowedPendingLiveOps != null &&
        allowedPendingLiveOps.size > 0 &&
        pendingLiveDetachedOpsRef.current.size > 0;
      if (
        !hasAllowedPendingLiveOps &&
        deferredLivePreflightEventsRef.current.size === 0
      ) {
        return;
      }
      const drainRecord: {
        ownerId: string;
        epoch: number;
        activeSessionId: string | null;
        activeEntry: DeferredLivePreflightEvent | null;
        activePendingOp: {
          kind: DetachedQueuedOp['kind'];
          ownerId: string;
          sessionId: string;
          opId: string;
        } | null;
        promise: Promise<void>;
      } = {
        ownerId: activeOwner,
        epoch,
        activeSessionId: null,
        activeEntry: null,
        activePendingOp: null,
        promise: Promise.resolve(),
      };
      deferredPreflightDrainRef.current = drainRecord;
      const drainPromise = (async () => {
        try {
          if (hasAllowedPendingLiveOps) {
            await flushPendingLiveDetachedOps(
              activeOwner,
              epoch,
              allowedPendingLiveOps
            );
            if (detachedEpochRef.current !== epoch) return;
          }
          while (detachedEpochRef.current === epoch) {
            const nextEntry = [
              ...deferredLivePreflightEventsRef.current.entries(),
            ].find(
              ([, entry]) =>
                entry.ownerId === activeOwner &&
                !hasPendingLiveVerificationForSession(
                  activeOwner,
                  entry.payload.sessionId
                )
            );
            if (!nextEntry) break;
            const [key, entry] = nextEntry;
            if (deferredLivePreflightEventsRef.current.get(key) === entry) {
              deferredLivePreflightEventsRef.current.delete(key);
            }
            drainRecord.activeEntry = entry;
            drainRecord.activeSessionId = entry.payload.sessionId;
            try {
              if (entry.kind === 'complete') {
                await handleSetCompletedRef.current(
                  entry.payload,
                  entry.expectedRunKey,
                  (appliedCompletedAt) => {
                    if (detachedEpochRef.current === epoch) {
                      replayedDeferredCompleteAtRef.current.set(
                        entry.opId,
                        appliedCompletedAt
                      );
                    }
                  }
                );
              } else if (entry.kind === 'uncomplete') {
                let pairedCompletedAt: number | undefined;
                if (entry.pairedDeferredCompleteOpIds != null) {
                  for (const pairedOpId of entry.pairedDeferredCompleteOpIds) {
                    const appliedAt =
                      replayedDeferredCompleteAtRef.current.get(pairedOpId);
                    if (appliedAt != null) {
                      pairedCompletedAt = appliedAt;
                      break;
                    }
                  }
                }
                const undoTarget =
                  pairedCompletedAt != null
                    ? {
                        liveStartedAt: entry.expectedCompletion.liveStartedAt,
                        completedAt: pairedCompletedAt,
                      }
                    : entry.expectedCompletion;
                await handleSetUncompletedRef.current(
                  entry.payload,
                  undoTarget,
                  entry.expectedRunKey
                );
              } else {
                await handleWorkoutStopRef.current(
                  entry.payload,
                  entry.expectedRunKey
                );
              }
            } finally {
              drainRecord.activeEntry = null;
              drainRecord.activeSessionId = null;
            }
          }
        } finally {
          drainRecord.activeEntry = null;
          drainRecord.activePendingOp = null;
          drainRecord.activeSessionId = null;
          if (deferredPreflightDrainRef.current === drainRecord) {
            deferredPreflightDrainRef.current = null;
          }
          if (detachedEpochRef.current === epoch) {
            const hasBlockedDeferredForOwner = [
              ...deferredLivePreflightEventsRef.current.values(),
            ].some((entry) => entry.ownerId === activeOwner);
            if (hasBlockedDeferredForOwner) {
              scheduleDetachedRetry(epoch);
            } else if (deferredLivePreflightEventsRef.current.size === 0) {
              replayedDeferredCompleteAtRef.current.clear();
            }
          }
        }
      })();
      drainRecord.promise = drainPromise;
      await drainPromise;
    },
    [
      flushPendingLiveDetachedOps,
      hasPendingLiveVerificationForSession,
      scheduleDetachedRetry,
    ]
  );

  const flushAllDetachedOps = useCallback(async (): Promise<void> => {
    const activeOwner = ownerRef.current;
    if (!activeOwner) return;
    const epoch = detachedEpochRef.current;
    let ranRestore = false;
    if (!detachedRestoredRef.current) {
      ranRestore = true;
      const ok = await ensureDetachedOpsRestored(activeOwner, epoch);
      if (!ok || detachedEpochRef.current !== epoch) return;
    }
    if (!ranRestore) {
      const promoted = await promotePendingSettledWatchStops(
        activeOwner,
        epoch
      );
      if (detachedEpochRef.current !== epoch) return;
      if (!promoted) {
        scheduleDetachedRetry(epoch);
      }
    }
    if (!stopConflictsRestoredRef.current) {
      await ensureStopConflictsRestored(activeOwner, epoch);
      if (detachedEpochRef.current !== epoch) return;
    }
    if (stopConflictsRestoredRef.current && stopConflictsDirtyRef.current) {
      const cleaned = await persistDetachedStopConflicts(activeOwner, epoch);
      if (detachedEpochRef.current !== epoch) return;
      if (cleaned) {
        stopConflictsDirtyRef.current = false;
      } else {
        scheduleDetachedRetry(epoch);
      }
    }
    const preExistingPendingLiveOps = new Map(
      pendingLiveDetachedOpsRef.current.entries()
    );
    const preExistingPendingLiveStops = new Map(
      pendingLiveStopsRef.current.entries()
    );
    const hadPreExistingUnpersistedRemovals =
      unpersistedQueueRemovalsRef.current.size > 0;
    const hadPreExistingReadyNativeAcks =
      hasReadyPendingNativeAcks(activeOwner);
    const preExistingDetachedOpIdsBySession = new Map<string, Set<string>>();
    for (const [sid, ops] of pendingDetachedOpsRef.current.entries()) {
      const ids = new Set<string>();
      for (const op of ops) {
        if (op.ownerId === activeOwner) ids.add(op.opId);
      }
      if (ids.size > 0) {
        preExistingDetachedOpIdsBySession.set(sid, ids);
      }
    }
    if (detachedRestoredRef.current) {
      await drainDeferredLivePreflightEvents(
        activeOwner,
        epoch,
        preExistingPendingLiveOps
      );
      if (detachedEpochRef.current !== epoch) return;
    }
    if (
      preExistingPendingLiveStops.size > 0 &&
      pendingLiveStopsRef.current.size > 0
    ) {
      await flushPendingLiveStops(
        activeOwner,
        epoch,
        preExistingPendingLiveStops
      );
      if (detachedEpochRef.current !== epoch) return;
    }
    if (
      hadPreExistingUnpersistedRemovals &&
      unpersistedQueueRemovalsRef.current.size > 0
    ) {
      const cleanupSaved = await persistDetachedOps(activeOwner, epoch);
      if (detachedEpochRef.current !== epoch) return;
      if (!cleanupSaved) {
        scheduleDetachedRetry(epoch);
      }
    }
    if (
      hadPreExistingReadyNativeAcks &&
      hasReadyPendingNativeAcks(activeOwner)
    ) {
      const acksSaved = await flushReadyPendingNativeAcks(activeOwner, epoch);
      if (detachedEpochRef.current !== epoch) return;
      if (!acksSaved) {
        scheduleDetachedRetry(epoch);
      }
    }
    for (const [sid, allowedOpIds] of preExistingDetachedOpIdsBySession) {
      if (detachedEpochRef.current !== epoch) return;
      await flushDetachedSessionOps(sid, activeOwner, epoch, allowedOpIds);
    }
    if (detachedEpochRef.current === epoch) {
      if (isDetachedWorkDrained(activeOwner)) {
        clearDetachedRetryTimer();
      } else if (hasPendingSettledStopsForOwner(activeOwner)) {
        scheduleDetachedRetry(epoch);
      }
    }
  }, [
    clearDetachedRetryTimer,
    drainDeferredLivePreflightEvents,
    ensureDetachedOpsRestored,
    ensureStopConflictsRestored,
    flushDetachedSessionOps,
    flushPendingLiveStops,
    flushReadyPendingNativeAcks,
    hasPendingSettledStopsForOwner,
    hasReadyPendingNativeAcks,
    isDetachedWorkDrained,
    persistDetachedOps,
    persistDetachedStopConflicts,
    promotePendingSettledWatchStops,
    scheduleDetachedRetry,
  ]);

  const retryDetachedOps = useCallback(async (): Promise<void> => {
    await flushAllDetachedOps();
  }, [flushAllDetachedOps]);
  const [accountEpoch, setAccountEpoch] = useState(0);
  // Set while replay applies the native queue. Batches then collect their
  // acks here instead of each writing the whole buffer and acking alone;
  // replay writes once and acks them together.
  const replayRef = useRef<{
    stored: string[];
    dropped: string[];
    flush: boolean;
  } | null>(null);

  // Drops ended sessions that have nothing left to post and are past the
  // retention window, then the oldest completed ended ones beyond the cap.
  // Live sessions, unposted sessions, and sessions with an in-flight flush are never dropped.
  const pruneSessions = useCallback((): void => {
    const sessions = sessionsRef.current;
    const inFlight = inFlightFlushSessionsRef.current;
    const now = Date.now();
    const releasedSessionIds: string[] = [];
    for (const [sessionId, session] of sessions) {
      if (
        pruneExpiredIncompleteChunkGroups(session, sessionId, now, true)
          .released
      ) {
        releasedSessionIds.push(sessionId);
      }
      if (
        session.endedAt != null &&
        !session.unposted &&
        (inFlight.get(sessionId) ?? 0) === 0 &&
        now - session.endedAt > ENDED_SESSION_RETENTION_MS
      ) {
        sessions.delete(sessionId);
      }
    }
    if (sessions.size > MAX_TRACKED_SESSIONS) {
      const completedEnded = [...sessions.entries()]
        .filter(
          ([sessionId, session]) =>
            session.endedAt != null &&
            !session.unposted &&
            (inFlight.get(sessionId) ?? 0) === 0
        )
        .sort(([, a], [, b]) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
      for (const [sessionId] of completedEnded) {
        if (sessions.size <= MAX_TRACKED_SESSIONS) break;
        sessions.delete(sessionId);
      }
      syncPendingRef.current();
    }
    if (
      releasedSessionIds.length > 0 &&
      mountedRef.current &&
      restoredRef.current
    ) {
      for (const sessionId of releasedSessionIds) {
        void flushHeartRateRef.current({ sessionId });
      }
    }
  }, []);

  // Checks durable settlement for owned detached-capable set events before
  // choosing the live or detached path so a previously settled redelivery
  // after restart cannot mutate a resumed live workout.
  const resolveOwnedDetachedSetEvent = useCallback(
    async (
      kind: 'complete' | 'uncomplete',
      payload: WatchSetCompletedPayload | WatchSetUncompletedPayload,
      expectedCompletion?: {
        liveStartedAt: number | null;
        completedAt: number | null;
      },
      expectedRunKey?: ActiveWorkoutRunKey
    ): Promise<
      | { status: 'handled' }
      | {
          status: 'continue_live';
          op: DetachedQueuedOp;
          epoch: number;
          expectedRunKey?: ActiveWorkoutRunKey;
        }
    > => {
      const epoch = detachedEpochRef.current;
      const arrivalLive = useActiveWorkoutStore.getState();
      const arrivalRunKey =
        expectedRunKey ??
        (arrivalLive.sessionId === payload.sessionId
          ? activeWorkoutRunKey(arrivalLive)
          : undefined);
      const arrivalResolvedSetId =
        kind === 'uncomplete' &&
        expectedCompletion == null &&
        arrivalLive.sessionId === payload.sessionId
          ? resolveLiveSetId(arrivalLive, payload.setId)
          : null;
      const arrivalCompletion =
        kind === 'uncomplete' &&
        expectedCompletion == null &&
        arrivalLive.sessionId === payload.sessionId
          ? {
              liveStartedAt: arrivalLive.startedAt,
              completedAt:
                arrivalResolvedSetId != null
                  ? (arrivalLive.completedSetIds[arrivalResolvedSetId] ?? null)
                  : null,
            }
          : undefined;
      const ownerId = await resolveActiveOwnerForDetached(payload.ownerId);
      if (detachedEpochRef.current !== epoch) {
        return { status: 'handled' };
      }
      if (!ownerId) {
        addLog(
          `Watch detached set-${kind === 'complete' ? 'completed' : 'uncompleted'} ignored: owner mismatch for session ${payload.sessionId}`,
          'WARNING'
        );
        return { status: 'handled' };
      }
      let effectiveExpectedRunKey: ActiveWorkoutRunKey | undefined =
        arrivalRunKey;
      let effectiveExpectedCompletion:
        | { liveStartedAt: number | null; completedAt: number | null }
        | undefined = expectedCompletion ?? arrivalCompletion;
      const matchesExpectedCompletion = (): boolean => {
        if (effectiveExpectedCompletion == null) return true;
        const live = useActiveWorkoutStore.getState();
        const resolvedSetId =
          live.sessionId === payload.sessionId
            ? resolveLiveSetId(live, payload.setId)
            : null;
        if (
          live.sessionId !== payload.sessionId ||
          live.startedAt !== effectiveExpectedCompletion.liveStartedAt
        ) {
          return false;
        }
        if (effectiveExpectedCompletion.completedAt === null) {
          return (
            resolvedSetId == null || live.completedSetIds[resolvedSetId] == null
          );
        }
        return (
          resolvedSetId != null &&
          live.completedSetIds[resolvedSetId] ===
            effectiveExpectedCompletion.completedAt
        );
      };
      const op: DetachedQueuedOp =
        kind === 'complete'
          ? {
              kind: 'complete',
              opId: payload.clientId,
              ownerId,
              sessionId: payload.sessionId,
              payload: payload as WatchSetCompletedPayload,
            }
          : {
              kind: 'uncomplete',
              opId: payload.clientId,
              ownerId,
              sessionId: payload.sessionId,
              payload: payload as WatchSetUncompletedPayload,
            };
      const collectPairedDeferredCompleteOpIds = (
        liveSnapshot: ReturnType<typeof useActiveWorkoutStore.getState>,
        resolvedSetId: string | null,
        runKey: ActiveWorkoutRunKey
      ): string[] => {
        const activeDrain = deferredPreflightDrainRef.current;
        const activeEntry =
          activeDrain != null &&
          activeDrain.ownerId === ownerId &&
          activeDrain.epoch === epoch &&
          activeDrain.activeEntry != null
            ? activeDrain.activeEntry
            : null;
        const deferredEntries = [
          ...(activeEntry != null ? [activeEntry] : []),
          ...deferredLivePreflightEventsRef.current.values(),
        ];
        const paired: string[] = [];
        for (let i = deferredEntries.length - 1; i >= 0; i -= 1) {
          const candidate = deferredEntries[i]!;
          if (
            candidate.kind === 'stop' ||
            candidate.ownerId !== ownerId ||
            candidate.expectedRunKey !== runKey ||
            candidate.payload.sessionId !== payload.sessionId
          ) {
            continue;
          }
          const candidateResolvedSetId = resolveLiveSetId(
            liveSnapshot,
            candidate.payload.setId
          );
          const sameSet =
            candidate.payload.setId === payload.setId ||
            (resolvedSetId != null && candidateResolvedSetId === resolvedSetId);
          if (!sameSet) continue;
          if (candidate.kind === 'uncomplete') {
            break;
          }
          if (
            candidate.payload.rpeOnly !== true ||
            candidate.payload.requireAlreadyCompleted !== true
          ) {
            paired.push(candidate.opId);
          }
        }
        return paired;
      };
      const settleStaleSetOp = async (
        staleOp: DetachedQueuedOp,
        targetEpoch: number
      ): Promise<void> => {
        handledSetClientIdsRef.current.add(staleOp.opId);
        if (!detachedRestoredRef.current) {
          const restored = await ensureDetachedOpsRestored(
            staleOp.ownerId,
            targetEpoch
          );
          if (detachedEpochRef.current !== targetEpoch) return;
          if (!restored) {
            pendingLiveDetachedOpsRef.current.set(
              liveDetachedOpKey(staleOp.sessionId, staleOp.opId),
              { op: staleOp, saveConfirmed: true }
            );
            scheduleDetachedRetry(targetEpoch);
            return;
          }
        }
        await settleLiveDetachedOp(staleOp, targetEpoch);
      };
      if (!detachedRestoredRef.current) {
        const preRestoreLive = useActiveWorkoutStore.getState();
        if (preRestoreLive.sessionId !== payload.sessionId) {
          if (effectiveExpectedRunKey != null) {
            await settleStaleSetOp(op, epoch);
            return { status: 'handled' };
          }
          if (!discardedSessionsRef.current.has(payload.sessionId)) {
            await enqueueAndFlushDetachedOp(op);
          } else {
            if (kind === 'uncomplete') {
              handledSetClientIdsRef.current.add(payload.clientId);
            }
            addLog(
              `Watch set-${kind === 'complete' ? 'completed' : 'uncompleted'} ignored: no matching active session (${payload.sessionId})`,
              'WARNING'
            );
          }
          return { status: 'handled' };
        }
        if (
          effectiveExpectedRunKey != null &&
          activeWorkoutRunKey(preRestoreLive) !== effectiveExpectedRunKey
        ) {
          await settleStaleSetOp(op, epoch);
          return { status: 'handled' };
        }
        if (!matchesExpectedCompletion()) {
          if (kind === 'uncomplete' && effectiveExpectedCompletion != null) {
            await settleStaleSetOp(op, epoch);
          }
          return { status: 'handled' };
        }
        effectiveExpectedRunKey =
          effectiveExpectedRunKey ?? activeWorkoutRunKey(preRestoreLive);
        const preResolvedSetIdForDefer =
          kind === 'uncomplete'
            ? resolveLiveSetId(preRestoreLive, payload.setId)
            : null;
        if (kind === 'uncomplete' && effectiveExpectedCompletion == null) {
          effectiveExpectedCompletion = arrivalCompletion ?? {
            liveStartedAt: preRestoreLive.startedAt,
            completedAt:
              preResolvedSetIdForDefer != null
                ? (preRestoreLive.completedSetIds[preResolvedSetIdForDefer] ??
                  null)
                : null,
          };
        }
        const pairedDeferredCompleteOpIds =
          kind === 'uncomplete' && expectedCompletion == null
            ? collectPairedDeferredCompleteOpIds(
                preRestoreLive,
                preResolvedSetIdForDefer,
                effectiveExpectedRunKey
              )
            : [];
        // Queue synchronously BEFORE awaiting `ensureDetachedOpsRestored` so
        // concurrent `complete` + `uncomplete` (and `stop`) arriving on the
        // first restore preserve strict FIFO ordering and completion pairing
        // whether the initial read succeeds or fails.
        const deferKey = `${kind}:${ownerId}:${payload.sessionId}:${payload.clientId}`;
        if (
          !isDeferredPreflightEventActiveOrQueued(
            kind,
            ownerId,
            payload.sessionId,
            payload.clientId,
            epoch
          )
        ) {
          deferredLivePreflightEventsRef.current.set(
            deferKey,
            kind === 'complete'
              ? {
                  kind: 'complete',
                  ownerId,
                  opId: payload.clientId,
                  expectedRunKey: effectiveExpectedRunKey,
                  payload: payload as WatchSetCompletedPayload,
                }
              : {
                  kind: 'uncomplete',
                  ownerId,
                  opId: payload.clientId,
                  expectedRunKey: effectiveExpectedRunKey,
                  payload: payload as WatchSetUncompletedPayload,
                  expectedCompletion: effectiveExpectedCompletion!,
                  ...(pairedDeferredCompleteOpIds.length > 0
                    ? { pairedDeferredCompleteOpIds }
                    : {}),
                }
          );
        }
        const restored = await ensureDetachedOpsRestored(ownerId, epoch);
        if (detachedEpochRef.current !== epoch) {
          return { status: 'handled' };
        }
        if (!restored) {
          scheduleDetachedRetry(epoch);
          return { status: 'handled' };
        }
        await drainDeferredLivePreflightEvents(ownerId, epoch);
        if (
          detachedEpochRef.current === epoch &&
          isDetachedWorkDrained(ownerId)
        ) {
          clearDetachedRetryTimer();
        }
        return { status: 'handled' };
      }
      const knownSettledOrProofOnly =
        detachedSettledOpIdsRef.current.get(op.sessionId)?.has(op.opId) ===
          true || confirmedProofOpIdsRef.current.has(op.opId);
      if (knownSettledOrProofOnly) {
        if (isOpDurablySettled(op)) {
          handledSetClientIdsRef.current.add(payload.clientId);
          const ack = trackPendingNativeAck(op, true);
          if (ack && !(await attemptNativeAck(ack))) {
            scheduleDetachedRetry(epoch);
          }
        }
        return { status: 'handled' };
      }
      const postRestoreLive = useActiveWorkoutStore.getState();
      if (
        effectiveExpectedRunKey != null &&
        (postRestoreLive.sessionId !== payload.sessionId ||
          activeWorkoutRunKey(postRestoreLive) !== effectiveExpectedRunKey)
      ) {
        // Run-bound live event belonged to an earlier run that has since ended
        // or been replaced; durably settle and ack so redelivery cannot mutate
        // a resumed run or route into detached sync.
        await settleStaleSetOp(op, epoch);
        return { status: 'handled' };
      }
      if (!matchesExpectedCompletion()) {
        if (kind === 'uncomplete' && effectiveExpectedCompletion != null) {
          await settleStaleSetOp(op, epoch);
        }
        return { status: 'handled' };
      }
      if (postRestoreLive.sessionId !== payload.sessionId) {
        if (!discardedSessionsRef.current.has(payload.sessionId)) {
          await enqueueAndFlushDetachedOp(op);
        } else {
          if (kind === 'uncomplete') {
            handledSetClientIdsRef.current.add(payload.clientId);
          }
          addLog(
            `Watch set-${kind === 'complete' ? 'completed' : 'uncompleted'} ignored: no matching active session (${payload.sessionId})`,
            'WARNING'
          );
        }
        return { status: 'handled' };
      }
      if (
        expectedRunKey == null &&
        expectedCompletion == null &&
        (isDeferredDrainActiveForSession(ownerId, epoch, payload.sessionId) ||
          hasDeferredPreflightForSession(ownerId, payload.sessionId) ||
          hasPendingLiveVerificationForSession(ownerId, payload.sessionId))
      ) {
        const queuedRunKey =
          effectiveExpectedRunKey ?? activeWorkoutRunKey(postRestoreLive);
        const queuedResolvedSetId =
          kind === 'uncomplete'
            ? resolveLiveSetId(postRestoreLive, payload.setId)
            : null;
        const queuedExpectedCompletion =
          kind === 'uncomplete'
            ? (effectiveExpectedCompletion ??
              arrivalCompletion ?? {
                liveStartedAt: postRestoreLive.startedAt,
                completedAt:
                  queuedResolvedSetId != null
                    ? (postRestoreLive.completedSetIds[queuedResolvedSetId] ??
                      null)
                    : null,
              })
            : undefined;
        const pairedDeferredCompleteOpIds =
          kind === 'uncomplete'
            ? collectPairedDeferredCompleteOpIds(
                postRestoreLive,
                queuedResolvedSetId,
                queuedRunKey
              )
            : [];
        const deferKey = `${kind}:${ownerId}:${payload.sessionId}:${payload.clientId}`;
        if (
          !isDeferredPreflightEventActiveOrQueued(
            kind,
            ownerId,
            payload.sessionId,
            payload.clientId,
            epoch
          )
        ) {
          deferredLivePreflightEventsRef.current.set(
            deferKey,
            kind === 'complete'
              ? {
                  kind: 'complete',
                  ownerId,
                  opId: payload.clientId,
                  expectedRunKey: queuedRunKey,
                  payload: payload as WatchSetCompletedPayload,
                }
              : {
                  kind: 'uncomplete',
                  ownerId,
                  opId: payload.clientId,
                  expectedRunKey: queuedRunKey,
                  payload: payload as WatchSetUncompletedPayload,
                  expectedCompletion: queuedExpectedCompletion!,
                  ...(pairedDeferredCompleteOpIds.length > 0
                    ? { pairedDeferredCompleteOpIds }
                    : {}),
                }
          );
        }
        if (hasPendingLiveVerificationForSession(ownerId, payload.sessionId)) {
          scheduleDetachedRetry(epoch);
        } else if (
          !isDeferredDrainActiveForSession(ownerId, epoch, payload.sessionId)
        ) {
          void drainDeferredLivePreflightEvents(ownerId, epoch);
        }
        return { status: 'handled' };
      }
      return {
        status: 'continue_live',
        op,
        epoch,
        expectedRunKey: effectiveExpectedRunKey,
      };
    },
    [
      attemptNativeAck,
      clearDetachedRetryTimer,
      drainDeferredLivePreflightEvents,
      enqueueAndFlushDetachedOp,
      ensureDetachedOpsRestored,
      hasDeferredPreflightForSession,
      hasPendingLiveVerificationForSession,
      isDeferredDrainActiveForSession,
      isDeferredPreflightEventActiveOrQueued,
      isDetachedWorkDrained,
      isOpDurablySettled,
      resolveActiveOwnerForDetached,
      scheduleDetachedRetry,
      settleLiveDetachedOp,
      trackPendingNativeAck,
    ]
  );

  const handleSetCompleted = useCallback(
    async (
      payload: WatchSetCompletedPayload,
      expectedRunKey?: ActiveWorkoutRunKey,
      onAppliedCompletedAt?: (completedAt: number) => void
    ): Promise<void> => {
      if (!WatchConnectivity) return;
      if (handledSetClientIdsRef.current.has(payload.clientId)) {
        if (payload.allowDetachedSync === true) {
          const epoch = detachedEpochRef.current;
          const ownerId = await resolveActiveOwnerForDetached(payload.ownerId);
          if (ownerId && detachedEpochRef.current === epoch) {
            const pendingKey = liveDetachedOpKey(
              payload.sessionId,
              payload.clientId
            );
            const pendingEntry =
              pendingLiveDetachedOpsRef.current.get(pendingKey);
            if (pendingEntry != null) {
              if (expectedRunKey != null) {
                scheduleDetachedRetry(epoch);
              } else if (
                !isDeferredPreflightEventActiveOrQueued(
                  'complete',
                  ownerId,
                  payload.sessionId,
                  payload.clientId,
                  epoch
                )
              ) {
                const singlePendingOp = new Map([[pendingKey, pendingEntry]]);
                if (detachedRestoredRef.current) {
                  await drainDeferredLivePreflightEvents(
                    ownerId,
                    epoch,
                    singlePendingOp
                  );
                } else {
                  await flushPendingLiveDetachedOps(
                    ownerId,
                    epoch,
                    singlePendingOp
                  );
                }
              }
            } else if (detachedRestoredRef.current) {
              const settledOp: DetachedQueuedOp = {
                kind: 'complete',
                opId: payload.clientId,
                ownerId,
                sessionId: payload.sessionId,
                payload,
              };
              if (isOpDurablySettled(settledOp)) {
                const ack = trackPendingNativeAck(settledOp, true);
                if (ack && !(await attemptNativeAck(ack))) {
                  scheduleDetachedRetry(epoch);
                }
              }
            }
          }
        }
        return;
      }
      let liveDetachedOp: { op: DetachedQueuedOp; epoch: number } | null = null;
      let effectiveRunKey = expectedRunKey;
      if (payload.allowDetachedSync === true && payload.ownerId?.trim()) {
        const decision = await resolveOwnedDetachedSetEvent(
          'complete',
          payload,
          undefined,
          expectedRunKey
        );
        if (decision.status === 'handled') {
          return;
        }
        if (handledSetClientIdsRef.current.has(payload.clientId)) {
          return;
        }
        liveDetachedOp = { op: decision.op, epoch: decision.epoch };
        effectiveRunKey = decision.expectedRunKey ?? effectiveRunKey;
      }
      handledSetClientIdsRef.current.add(payload.clientId);

      const state = useActiveWorkoutStore.getState();
      if (
        effectiveRunKey != null &&
        (state.sessionId !== payload.sessionId ||
          activeWorkoutRunKey(state) !== effectiveRunKey)
      ) {
        if (liveDetachedOp) {
          await settleLiveDetachedOp(liveDetachedOp.op, liveDetachedOp.epoch);
        } else {
          handledSetClientIdsRef.current.delete(payload.clientId);
        }
        return;
      }
      if (state.sessionId !== payload.sessionId) {
        if (
          payload.allowDetachedSync === true &&
          !discardedSessionsRef.current.has(payload.sessionId)
        ) {
          handledSetClientIdsRef.current.delete(payload.clientId);
          const ownerId = await resolveActiveOwnerForDetached(payload.ownerId);
          if (ownerId) {
            await enqueueAndFlushDetachedOp({
              kind: 'complete',
              opId: payload.clientId,
              ownerId,
              sessionId: payload.sessionId,
              payload,
            });
          } else {
            addLog(
              `Watch detached set-completed ignored: owner mismatch for session ${payload.sessionId}`,
              'WARNING'
            );
          }
          return;
        }
        // The watch is reporting a set for a session this phone no longer
        // considers live (finished, discarded, or superseded by a new live
        // start) — nothing to complete it against.
        addLog(
          `Watch set-completed ignored: no matching active session (${payload.sessionId})`,
          'WARNING'
        );
        return;
      }
      const resolvedSetId = resolveLiveSetId(state, payload.setId);
      if (resolvedSetId == null) {
        // Stale or unknown set ID (e.g. retired temp ID without an alias):
        // reject without marking handled, saving, or acknowledging so the
        // sender can retry using the current set ID.
        handledSetClientIdsRef.current.delete(payload.clientId);
        addLog(
          `Watch set-completed rejected: unresolved set ${payload.setId} in session ${payload.sessionId}`,
          'WARNING'
        );
        return;
      }
      const alreadyCompleted = state.completedSetIds[resolvedSetId] != null;
      // Bundled Wear OS `workoutStop` replays only recover completions the
      // phone missed; if the set is already complete (e.g. after a restart
      // cleared `handledSetClientIdsRef`), do not overwrite phone edits.
      if (
        alreadyCompleted &&
        payload.replay === true &&
        payload.rpeOnly !== true
      ) {
        if (liveDetachedOp) {
          await settleLiveDetachedOp(liveDetachedOp.op, liveDetachedOp.epoch);
        }
        return;
      }
      if (
        payload.rpeOnly === true &&
        payload.requireAlreadyCompleted === true &&
        !alreadyCompleted
      ) {
        if (liveDetachedOp) {
          await settleLiveDetachedOp(liveDetachedOp.op, liveDetachedOp.epoch);
        }
        return;
      }
      const applyRpeOnly = payload.rpeOnly === true && alreadyCompleted;
      // Values the wearer typed on the watch land first: `completeSet` runs
      // the store's assumed-value adoption, which only fills a field that is
      // still empty, so patching afterwards would be overwriting a value the
      // store had already committed. Each field is omitted unless the watch
      // actually had one — writing null would clear the planned value.
      // Only Wear OS's explicit `rpeOnly` follow-up skips value fields on an
      // already-completed set so phone-side edits stay intact; normal
      // completions without `rpeOnly` (including Apple Watch) keep their
      // original behavior where watch values win.
      const patch: ActiveSetPatch = {};
      if (!applyRpeOnly) {
        if (payload.weightKg != null) patch.weight = payload.weightKg;
        if (payload.reps != null) patch.reps = payload.reps;
        if (payload.duration != null)
          patch.duration = Math.round(payload.duration);
        if (payload.distanceKm != null) patch.distance = payload.distanceKm;
      }
      if (
        payload.rpe != null &&
        Number.isFinite(payload.rpe) &&
        payload.rpe >= 1 &&
        payload.rpe <= 10
      ) {
        patch.rpe = payload.rpe;
      }
      if (Object.keys(patch).length > 0) {
        state.updateSetField(resolvedSetId, patch);
      }
      if (!applyRpeOnly) {
        // The watch has reported the duration it timed. The phone's own
        // stopwatch for this set (started from the watch's) is done.
        state.clearSetTimer(resolvedSetId);
        const renderKey = state.setRenderKeys?.[resolvedSetId];
        clampedWatchTimerStart.delete(resolvedSetId);
        clampedWatchTimerStart.delete(payload.setId);
        if (renderKey != null) clampedWatchTimerStart.delete(renderKey);

        const appliedCompletedAt = boundedWatchCompletedAt(
          payload.completedAt,
          state.startedAt,
          Date.now()
        );
        state.completeSet(resolvedSetId, appliedCompletedAt);
        if (!alreadyCompleted) {
          const recordedCompletedAt =
            useActiveWorkoutStore.getState().completedSetIds[resolvedSetId];
          if (recordedCompletedAt != null) {
            onAppliedCompletedAt?.(recordedCompletedAt);
          }
        }
      }
      if (applyRpeOnly && Object.keys(patch).length === 0) {
        if (liveDetachedOp) {
          await settleLiveDetachedOp(liveDetachedOp.op, liveDetachedOp.epoch);
        }
        return;
      }
      // Flushed immediately rather than left to the debounced autosave: the
      // phone screen that normally drives that debounce may not even be
      // open while the wearer is logging entirely from the watch.
      const saveOutcome = await saveActiveWorkoutSession(queryClient);
      if (liveDetachedOp) {
        if (isLiveWorkoutSaveConfirmed(saveOutcome, payload.sessionId)) {
          await settleLiveDetachedOp(liveDetachedOp.op, liveDetachedOp.epoch);
        } else {
          pendingLiveDetachedOpsRef.current.set(
            liveDetachedOpKey(
              liveDetachedOp.op.sessionId,
              liveDetachedOp.op.opId
            ),
            { op: liveDetachedOp.op, saveConfirmed: false }
          );
          scheduleDetachedRetry(liveDetachedOp.epoch);
        }
      }
    },
    [
      attemptNativeAck,
      drainDeferredLivePreflightEvents,
      enqueueAndFlushDetachedOp,
      flushPendingLiveDetachedOps,
      isDeferredPreflightEventActiveOrQueued,
      isOpDurablySettled,
      resolveActiveOwnerForDetached,
      resolveOwnedDetachedSetEvent,
      scheduleDetachedRetry,
      settleLiveDetachedOp,
      trackPendingNativeAck,
    ]
  );

  // The wearer un-logged a set on the watch. Mirrors `handleSetCompleted`:
  // deduped by client id, matched to the live session, saved at once.
  const handleSetUncompleted = useCallback(
    async (
      payload: WatchSetUncompletedPayload,
      expectedCompletion?: {
        liveStartedAt: number | null;
        completedAt: number | null;
      },
      expectedRunKey?: ActiveWorkoutRunKey
    ): Promise<void> => {
      if (handledSetClientIdsRef.current.has(payload.clientId)) {
        if (payload.allowDetachedSync === true) {
          const epoch = detachedEpochRef.current;
          const ownerId = await resolveActiveOwnerForDetached(payload.ownerId);
          if (ownerId && detachedEpochRef.current === epoch) {
            const pendingKey = liveDetachedOpKey(
              payload.sessionId,
              payload.clientId
            );
            const pendingEntry =
              pendingLiveDetachedOpsRef.current.get(pendingKey);
            if (pendingEntry != null) {
              if (expectedRunKey != null) {
                scheduleDetachedRetry(epoch);
              } else if (
                !isDeferredPreflightEventActiveOrQueued(
                  'uncomplete',
                  ownerId,
                  payload.sessionId,
                  payload.clientId,
                  epoch
                )
              ) {
                const singlePendingOp = new Map([[pendingKey, pendingEntry]]);
                if (detachedRestoredRef.current) {
                  await drainDeferredLivePreflightEvents(
                    ownerId,
                    epoch,
                    singlePendingOp
                  );
                } else {
                  await flushPendingLiveDetachedOps(
                    ownerId,
                    epoch,
                    singlePendingOp
                  );
                }
              }
            } else if (detachedRestoredRef.current) {
              const settledOp: DetachedQueuedOp = {
                kind: 'uncomplete',
                opId: payload.clientId,
                ownerId,
                sessionId: payload.sessionId,
                payload,
              };
              if (isOpDurablySettled(settledOp)) {
                const ack = trackPendingNativeAck(settledOp, true);
                if (ack && !(await attemptNativeAck(ack))) {
                  scheduleDetachedRetry(epoch);
                }
              }
            }
          }
        }
        return;
      }
      let liveDetachedOp: { op: DetachedQueuedOp; epoch: number } | null = null;
      let effectiveRunKey = expectedRunKey;
      if (payload.allowDetachedSync === true && payload.ownerId?.trim()) {
        const decision = await resolveOwnedDetachedSetEvent(
          'uncomplete',
          payload,
          expectedCompletion,
          expectedRunKey
        );
        if (decision.status === 'handled') {
          return;
        }
        if (handledSetClientIdsRef.current.has(payload.clientId)) {
          return;
        }
        liveDetachedOp = { op: decision.op, epoch: decision.epoch };
        effectiveRunKey = decision.expectedRunKey ?? effectiveRunKey;
      }

      const state = useActiveWorkoutStore.getState();
      if (
        effectiveRunKey != null &&
        (state.sessionId !== payload.sessionId ||
          activeWorkoutRunKey(state) !== effectiveRunKey)
      ) {
        if (liveDetachedOp) {
          handledSetClientIdsRef.current.add(payload.clientId);
          await settleLiveDetachedOp(liveDetachedOp.op, liveDetachedOp.epoch);
        }
        return;
      }
      if (expectedCompletion != null) {
        const expectedResolvedSetId =
          state.sessionId === payload.sessionId
            ? resolveLiveSetId(state, payload.setId)
            : null;
        if (
          state.sessionId !== payload.sessionId ||
          state.startedAt !== expectedCompletion.liveStartedAt ||
          (expectedCompletion.completedAt === null
            ? expectedResolvedSetId != null &&
              state.completedSetIds[expectedResolvedSetId] != null
            : expectedResolvedSetId == null ||
              state.completedSetIds[expectedResolvedSetId] !==
                expectedCompletion.completedAt)
        ) {
          if (liveDetachedOp) {
            handledSetClientIdsRef.current.add(payload.clientId);
            await settleLiveDetachedOp(liveDetachedOp.op, liveDetachedOp.epoch);
          }
          return;
        }
      }
      if (state.sessionId !== payload.sessionId) {
        if (
          payload.allowDetachedSync === true &&
          !discardedSessionsRef.current.has(payload.sessionId)
        ) {
          const ownerId = await resolveActiveOwnerForDetached(payload.ownerId);
          if (ownerId) {
            await enqueueAndFlushDetachedOp({
              kind: 'uncomplete',
              opId: payload.clientId,
              ownerId,
              sessionId: payload.sessionId,
              payload,
            });
          } else {
            addLog(
              `Watch detached set-uncompleted ignored: owner mismatch for session ${payload.sessionId}`,
              'WARNING'
            );
          }
          return;
        }
        handledSetClientIdsRef.current.add(payload.clientId);
        addLog(
          `Watch set-uncompleted ignored: no matching active session (${payload.sessionId})`,
          'WARNING'
        );
        return;
      }
      const resolvedSetId = resolveLiveSetId(state, payload.setId);
      if (resolvedSetId == null) {
        addLog(
          `Watch set-uncompleted rejected: unresolved set ${payload.setId} in session ${payload.sessionId}`,
          'WARNING'
        );
        return;
      }
      // Completion and un-log can take different WatchConnectivity paths, so
      // the un-log can arrive first. Recording the id now would drop the
      // redelivery that arrives after the set is actually logged.
      if (state.completedSetIds[resolvedSetId] == null) return;
      // Reconcile uncertain undo replays (and any undo with an existing local
      // watch receipt) before clearing a live set, so an undo whose direct PUT
      // already committed before the phone re-completed the set cannot clear
      // the newer completion.
      if (
        payload.replay === true ||
        (state.session?.activity_details?.length ?? 0) > 0
      ) {
        const resolvedPayload =
          resolvedSetId === payload.setId
            ? payload
            : { ...payload, setId: resolvedSetId };
        const liveCheckOp: DetachedSetMutationOp = {
          kind: 'uncomplete',
          opId: payload.clientId,
          ownerId: liveDetachedOp?.op.ownerId ?? '',
          sessionId: payload.sessionId,
          payload: resolvedPayload,
        };
        const settleSuppressedUndo = async (
          matchedRawRevs: ReadonlySet<number>
        ): Promise<void> => {
          if (matchedRawRevs.size > 0) {
            recordProvenRevSteps(payload.sessionId, matchedRawRevs);
          }
          handledSetClientIdsRef.current.add(payload.clientId);
          if (liveDetachedOp) {
            const opToSettle: DetachedQueuedOp =
              matchedRawRevs.size > 0 && liveDetachedOp.op.kind === 'uncomplete'
                ? {
                    ...liveDetachedOp.op,
                    provenRevisionSteps: [...matchedRawRevs],
                  }
                : liveDetachedOp.op;
            await settleLiveDetachedOp(opToSettle, liveDetachedOp.epoch);
          }
        };
        if (state.session != null) {
          const localAnalysis = analyzeWatchReplayOps(
            state.session,
            [liveCheckOp],
            (rawRev) => resolveWatchRevisionChain(payload.sessionId, rawRev),
            confirmedProofOpIdsRef.current,
            new Set<string>()
          );
          // Only fast-path suppress from local state when a matching local
          // receipt/proof exists; a cached revision mismatch alone must verify
          // against the server first.
          if (localAnalysis.proofOpIds.has(liveCheckOp.opId)) {
            await settleSuppressedUndo(localAnalysis.matchedRawRevs);
            return;
          }
        }
        if (payload.replay === true && state.pendingCreate == null) {
          const capturedStartedAt = state.startedAt;
          const capturedCompletedAt = state.completedSetIds[resolvedSetId];
          const retainReplayUndoForRetry = (): void => {
            if (
              !liveDetachedOp ||
              detachedEpochRef.current !== liveDetachedOp.epoch
            ) {
              return;
            }
            pendingLiveDetachedOpsRef.current.set(
              liveDetachedOpKey(
                liveDetachedOp.op.sessionId,
                liveDetachedOp.op.opId
              ),
              {
                op: liveDetachedOp.op,
                saveConfirmed: false,
                needsReplayVerification: {
                  liveStartedAt: capturedStartedAt,
                  completedAt: capturedCompletedAt,
                },
              }
            );
            scheduleDetachedRetry(liveDetachedOp.epoch);
          };
          let pinnedConfig: ServerConfig | undefined;
          let serverSession: PresetSessionResponse | undefined;
          try {
            if (liveDetachedOp) {
              const pinned = await resolvePinnedServerConfig(
                liveDetachedOp.op.ownerId
              );
              if (
                detachedEpochRef.current !== liveDetachedOp.epoch ||
                pinned.status === 'mismatch'
              ) {
                return;
              }
              if (pinned.status === 'unavailable') {
                retainReplayUndoForRetry();
                return;
              }
              pinnedConfig = pinned.config;
              serverSession = await getWorkout(
                payload.sessionId,
                pinned.config
              );
              if (detachedEpochRef.current !== liveDetachedOp.epoch) {
                return;
              }
            } else {
              serverSession = await getWorkout(payload.sessionId);
            }
          } catch {
            // Cannot verify whether an uncertain replay already committed on
            // the server; keep the live set intact, leave native unacked, and
            // schedule a run-bound retry on backoff/reconnect.
            retainReplayUndoForRetry();
            return;
          }
          const refreshed = useActiveWorkoutStore.getState();
          const refreshedSetId =
            refreshed.sessionId === payload.sessionId
              ? resolveLiveSetId(refreshed, resolvedSetId)
              : null;
          const refreshedCheckOp: DetachedSetMutationOp =
            refreshedSetId != null &&
            refreshedSetId !== liveCheckOp.payload.setId
              ? {
                  ...liveCheckOp,
                  payload: { ...liveCheckOp.payload, setId: refreshedSetId },
                }
              : liveCheckOp;
          if (serverSession != null) {
            const serverAnalysis = analyzeWatchReplayOps(
              serverSession,
              [refreshedCheckOp],
              (rawRev) => resolveWatchRevisionChain(payload.sessionId, rawRev),
              confirmedProofOpIdsRef.current,
              new Set<string>()
            );
            if (serverAnalysis.settledReplayOpIds.has(refreshedCheckOp.opId)) {
              await settleSuppressedUndo(serverAnalysis.matchedRawRevs);
              return;
            }
          }
          if (
            refreshed.sessionId !== payload.sessionId ||
            refreshed.startedAt !== capturedStartedAt ||
            refreshedSetId == null ||
            refreshed.completedSetIds[refreshedSetId] !== capturedCompletedAt ||
            refreshed.completedSetIds[refreshedSetId] == null ||
            handledSetClientIdsRef.current.has(payload.clientId)
          ) {
            return;
          }
          const rawVerifiedRev =
            serverSession?.revision != null
              ? Number(serverSession.revision)
              : undefined;
          const verifiedUndoRev =
            rawVerifiedRev != null &&
            Number.isInteger(rawVerifiedRev) &&
            rawVerifiedRev > 0
              ? rawVerifiedRev
              : undefined;
          if (
            verifiedUndoRev != null &&
            serverSession != null &&
            serverSession.exercises.length > 0
          ) {
            const { exercises, unmatchedSetOpIds } =
              applyDetachedMutationsToExercises(serverSession, [
                refreshedCheckOp,
              ]);
            if (unmatchedSetOpIds.has(refreshedCheckOp.opId)) {
              retainReplayUndoForRetry();
              return;
            }
            const cleanClient = payload.clientId.trim();
            const cleanSet = refreshedSetId.trim();
            const guardedBody: UpdatePresetSessionRequest = {
              exercises,
              revision: verifiedUndoRev,
              ...(cleanClient && cleanSet
                ? {
                    activity_details: buildMergedWatchReceiptActivityDetails(
                      serverSession,
                      [
                        {
                          client_id: cleanClient,
                          set_id: cleanSet,
                          action: 'uncomplete',
                          base_revision: verifiedUndoRev,
                        },
                      ]
                    ),
                  }
                : {}),
            };
            const sentRevision = refreshed.sessionRevision;
            const hadUnsavedLocalEdits = refreshed.hasUnsavedChanges;
            const sentEntryIds =
              refreshed.session?.exercises.map((e) => e.id) ?? [];
            const sentSetIds =
              refreshed.session?.exercises.map((e) =>
                e.sets.map((s) => String(s.id))
              ) ?? [];
            try {
              const updated = pinnedConfig
                ? await updateWorkout(
                    payload.sessionId,
                    guardedBody,
                    pinnedConfig
                  )
                : await updateWorkout(payload.sessionId, guardedBody);
              const after = useActiveWorkoutStore.getState();
              if (
                after.sessionId === payload.sessionId &&
                after.startedAt === capturedStartedAt
              ) {
                const noUnsavedLocalEdits =
                  !hadUnsavedLocalEdits &&
                  after.sessionRevision === sentRevision;
                const afterSetId = resolveLiveSetId(after, refreshedSetId);
                if (
                  afterSetId != null &&
                  after.completedSetIds[afterSetId] === capturedCompletedAt
                ) {
                  after.uncompleteSet(afterSetId);
                }
                const postUndo = useActiveWorkoutStore.getState();
                if (noUnsavedLocalEdits) {
                  postUndo.applyServerSession(
                    updated,
                    postUndo.sessionRevision,
                    sentEntryIds,
                    sentSetIds
                  );
                  if (postUndo.offlineBaseRevision != null) {
                    useActiveWorkoutStore.setState({
                      offlineBaseRevision: null,
                    });
                  }
                }
              }
              syncExerciseSessionInCache(queryClient, updated);
              const entryDate =
                entryDateOf(updated) ?? entryDateOf(serverSession);
              if (entryDate != null) {
                invalidateExerciseCache(queryClient, entryDate);
              }
              const rawUpdatedRev =
                updated?.revision != null
                  ? Number(updated.revision)
                  : undefined;
              const provenUndoSteps: number[] = [];
              if (
                rawUpdatedRev != null &&
                Number.isInteger(rawUpdatedRev) &&
                rawUpdatedRev > verifiedUndoRev
              ) {
                for (let r = verifiedUndoRev; r < rawUpdatedRev; r += 1) {
                  provenUndoSteps.push(r);
                }
              }
              if (provenUndoSteps.length > 0) {
                recordProvenRevSteps(payload.sessionId, provenUndoSteps);
              }
              handledSetClientIdsRef.current.add(payload.clientId);
              if (liveDetachedOp) {
                const opToSettle: DetachedQueuedOp =
                  provenUndoSteps.length > 0 &&
                  liveDetachedOp.op.kind === 'uncomplete'
                    ? {
                        ...liveDetachedOp.op,
                        provenRevisionSteps: provenUndoSteps,
                      }
                    : liveDetachedOp.op;
                await settleLiveDetachedOp(opToSettle, liveDetachedOp.epoch);
              }
              return;
            } catch (error) {
              if (error instanceof ApiError && error.statusCode === 409) {
                try {
                  const latestServer = liveDetachedOp
                    ? await getWorkout(payload.sessionId, pinnedConfig)
                    : await getWorkout(payload.sessionId);
                  if (
                    liveDetachedOp &&
                    detachedEpochRef.current !== liveDetachedOp.epoch
                  ) {
                    return;
                  }
                  const latestAnalysis = analyzeWatchReplayOps(
                    latestServer,
                    [refreshedCheckOp],
                    (rawRev) =>
                      resolveWatchRevisionChain(payload.sessionId, rawRev),
                    confirmedProofOpIdsRef.current,
                    new Set<string>()
                  );
                  if (
                    latestAnalysis.settledReplayOpIds.has(refreshedCheckOp.opId)
                  ) {
                    await settleSuppressedUndo(latestAnalysis.matchedRawRevs);
                    return;
                  }
                } catch {
                  // Transient error reconciling after 409; retry without mutating live state.
                }
              }
              retainReplayUndoForRetry();
              return;
            }
          }
          // Verification returned no revision (and no matching receipt): fail
          // closed instead of falling through to the unguarded ordinary undo.
          retainReplayUndoForRetry();
          return;
        }
      }
      const liveState = useActiveWorkoutStore.getState();
      const liveResolvedSetId =
        liveState.sessionId === payload.sessionId
          ? resolveLiveSetId(liveState, payload.setId)
          : null;
      if (
        liveState.sessionId !== payload.sessionId ||
        liveResolvedSetId == null ||
        liveState.completedSetIds[liveResolvedSetId] == null
      ) {
        return;
      }
      handledSetClientIdsRef.current.add(payload.clientId);
      liveState.uncompleteSet(liveResolvedSetId);
      const saveOutcome = await saveActiveWorkoutSession(queryClient);
      if (liveDetachedOp) {
        if (isLiveWorkoutSaveConfirmed(saveOutcome, payload.sessionId)) {
          await settleLiveDetachedOp(liveDetachedOp.op, liveDetachedOp.epoch);
        } else {
          pendingLiveDetachedOpsRef.current.set(
            liveDetachedOpKey(
              liveDetachedOp.op.sessionId,
              liveDetachedOp.op.opId
            ),
            { op: liveDetachedOp.op, saveConfirmed: false }
          );
          scheduleDetachedRetry(liveDetachedOp.epoch);
        }
      }
    },
    [
      applyDetachedMutationsToExercises,
      attemptNativeAck,
      drainDeferredLivePreflightEvents,
      enqueueAndFlushDetachedOp,
      flushPendingLiveDetachedOps,
      isDeferredPreflightEventActiveOrQueued,
      isOpDurablySettled,
      recordProvenRevSteps,
      resolveActiveOwnerForDetached,
      resolveOwnedDetachedSetEvent,
      resolvePinnedServerConfig,
      resolveWatchRevisionChain,
      scheduleDetachedRetry,
      settleLiveDetachedOp,
      trackPendingNativeAck,
    ]
  );

  const handleHeartRateBatch = useCallback(
    (
      payload: WatchHeartRateBatchPayload,
      receivedAtOverride?: number
    ): void => {
      // A batch delivered while the saved buffer is still loading may already
      // be in that buffer. Mutating now lets mergeEnergy add it twice.
      // The native queue keeps it for the replay after the merge.
      if (!restoredRef.current) return;
      const nowMs = Date.now();
      const nativeReceivedAt =
        typeof payload.receivedAtMs === 'number' &&
        Number.isFinite(payload.receivedAtMs) &&
        payload.receivedAtMs > 0
          ? Math.min(payload.receivedAtMs, nowMs)
          : undefined;
      const arrivalAt =
        receivedAtOverride != null && nativeReceivedAt != null
          ? Math.min(receivedAtOverride, nativeReceivedAt)
          : (receivedAtOverride ?? nativeReceivedAt ?? nowMs);
      // Only a batch stamped with the active server config is applied. One
      // for another config stays in the native queue for that config to
      // replay; acking would discard it. The native module stamps every
      // batch it receives, so a batch with no owner arrived while no config
      // was active, and nothing can prove which config it belongs to.
      if (!ownerRef.current || payload.ownerId !== ownerRef.current) return;
      const ackId = payload.clientId || payload.queueId;
      const persistHeartRate = (): void => {
        // The map may hold only this batch. Writing it replaces the saved
        // buffer, and acking drops the native copy the restore still needs.
        if (!restoredRef.current) return;
        if (replayRef.current) {
          if (ackId) replayRef.current.stored.push(ackId);
          return;
        }
        void writeWatchTelemetry(
          sessionsRef.current,
          ownerRef.current,
          inFlightFlushSessionsRef.current
        )
          .then(() => {
            if (!ackId) return undefined;
            return WatchConnectivity?.ackHeartRateBatches?.([ackId]);
          })
          .catch(() => {
            // Save or ack failed. The native queue still has the batch when
            // the ack did not land. A stored client id keeps its energy from
            // being added twice on the next launch.
          });
      };
      const acknowledgeDropped = (): void => {
        if (!ackId) return;
        if (replayRef.current) {
          replayRef.current.dropped.push(ackId);
          return;
        }
        const ack = WatchConnectivity?.ackHeartRateBatches?.([ackId]);
        if (ack) void ack.catch(() => undefined);
      };
      const liveState = useActiveWorkoutStore.getState();
      // Restore can go ahead without the workout store when that store never
      // finishes loading. Until it has, the phone cannot tell which session
      // is live or which exercises belong to it, so any batch could be
      // filtered wrongly and then acked. Leave it in the native queue; the
      // replay after the store loads applies it.
      if (
        liveState.sessionId == null &&
        !useActiveWorkoutStore.persist.hasHydrated()
      ) {
        return;
      }
      let session = sessionsRef.current.get(payload.sessionId);
      if (session == null) {
        const isLive = payload.sessionId === liveState.sessionId;
        if (!isLive) {
          const canVerifyDetached =
            payload.allowDetachedSync === true &&
            DETACHED_SESSION_UUID_RE.test(payload.sessionId) &&
            !discardedSessionsRef.current.has(payload.sessionId);
          if (!canVerifyDetached) {
            // Neither live nor tracked: the watch does not get to name an
            // exercise entry, so the batch is dropped.
            addLog(
              `Watch heart-rate batch dropped: unknown session ${payload.sessionId}`,
              'WARNING',
              [
                `exerciseEntryId=${payload.exerciseEntryId}`,
                `samples=${payload.samples.length}`,
                `activeEnergyKcal=${payload.activeEnergyKcal ?? 'none'}`,
              ]
            );
            acknowledgeDropped();
            return;
          }

          const sessionId = payload.sessionId;
          const expectedOwner = ownerRef.current;
          const startEpoch = accountEpochRef.current;
          const detachedChunkMeta = validChunkMeta(payload);
          if (detachedChunkMeta != null) {
            const arrivalKey = `${sessionId}:${payload.exerciseEntryId}:${detachedChunkMeta.groupId}`;
            const prevArrival =
              detachedChunkArrivalAtRef.current.get(arrivalKey);
            detachedChunkArrivalAtRef.current.set(
              arrivalKey,
              prevArrival != null ? Math.min(prevArrival, arrivalAt) : arrivalAt
            );
          }
          if (!resolvingDetachedSessionsRef.current.has(sessionId)) {
            pruneSessions();
            if (
              countNonEvictableSessions(
                sessionsRef.current,
                inFlightFlushSessionsRef.current
              ) >= MAX_TRACKED_SESSIONS
            ) {
              // Keep overflow detached batches unacked in the native queue until
              // an existing unposted session finishes uploading and frees capacity.
              markDetachedTelemetryRetry(sessionId);
              syncPendingRef.current();
              return;
            }
          }
          const heldList =
            pendingDetachedBatchesRef.current.get(sessionId) ?? [];
          const batchKey = payload.clientId || payload.queueId;
          const existingHeld = batchKey
            ? heldList.find(
                (entry) =>
                  (entry.payload.clientId || entry.payload.queueId) === batchKey
              )
            : undefined;
          if (existingHeld) {
            existingHeld.receivedAt = Math.min(
              existingHeld.receivedAt,
              arrivalAt
            );
          } else {
            heldList.push({ payload, receivedAt: arrivalAt });
            pendingDetachedBatchesRef.current.set(sessionId, heldList);
          }
          if (resolvingDetachedSessionsRef.current.has(sessionId)) {
            if (replayRef.current != null) {
              replayRequestedDuringResolveRef.current.add(sessionId);
            }
            return;
          }
          const opToken = Symbol(sessionId);
          const ownsResolver = (): boolean =>
            resolvingDetachedSessionsRef.current.get(sessionId) === opToken &&
            accountEpochRef.current === startEpoch;
          resolvingDetachedSessionsRef.current.set(sessionId, opToken);
          retryDetachedSessionsRef.current.delete(sessionId);
          clearDetachedTelemetryRetryTimer(sessionId, false);
          replayRequestedDuringResolveRef.current.delete(sessionId);
          syncPendingRef.current();

          void (async () => {
            let shouldReplayAfterError = false;
            try {
              const pinned = await resolvePinnedServerConfig(expectedOwner);
              if (
                !ownsResolver() ||
                !mountedRef.current ||
                !restoredRef.current ||
                ownerRef.current !== expectedOwner
              ) {
                if (ownsResolver()) {
                  pendingDetachedBatchesRef.current.delete(sessionId);
                }
                return;
              }
              if (pinned.status === 'mismatch') {
                // Active server config already switched before accountEpoch
                // advanced; leave native batches unacked for their owner.
                pendingDetachedBatchesRef.current.delete(sessionId);
                return;
              }
              if (pinned.status === 'unavailable') {
                pendingDetachedBatchesRef.current.delete(sessionId);
                markDetachedTelemetryRetry(sessionId);
                if (replayRequestedDuringResolveRef.current.delete(sessionId)) {
                  shouldReplayAfterError = true;
                } else {
                  scheduleDetachedTelemetryRetry(
                    sessionId,
                    expectedOwner,
                    startEpoch
                  );
                }
                return;
              }
              const workout = await getWorkout(sessionId, pinned.config);
              if (
                !ownsResolver() ||
                !mountedRef.current ||
                !restoredRef.current ||
                ownerRef.current !== expectedOwner
              ) {
                if (ownsResolver()) {
                  pendingDetachedBatchesRef.current.delete(sessionId);
                }
                return;
              }
              clearDetachedTelemetryRetryTimer(sessionId, true);
              const held =
                pendingDetachedBatchesRef.current.get(sessionId) ?? [];
              pendingDetachedBatchesRef.current.delete(sessionId);
              if (held.length === 0) return;

              const heldAckIds = held
                .map(({ payload: b }) => b.clientId || b.queueId)
                .filter((id): id is string => Boolean(id));
              if (discardedSessionsRef.current.has(sessionId)) {
                clearDetachedChunkArrivalsForSession(sessionId);
                if (heldAckIds.length > 0) {
                  const ack =
                    WatchConnectivity?.ackHeartRateBatches?.(heldAckIds);
                  if (ack) void ack.catch(() => undefined);
                }
                return;
              }

              const verifiedIds = new Set<string>(
                workout.type === 'preset' && Array.isArray(workout.exercises)
                  ? workout.exercises
                      .map((ex) => ex.id)
                      .filter(
                        (id): id is string =>
                          typeof id === 'string' && id.length > 0
                      )
                  : []
              );
              if (verifiedIds.size === 0) {
                clearDetachedChunkArrivalsForSession(sessionId);
                for (const { payload: b } of held) {
                  addLog(
                    `Watch heart-rate batch dropped: unknown session ${sessionId}`,
                    'WARNING',
                    [
                      `exerciseEntryId=${b.exerciseEntryId}`,
                      `samples=${b.samples.length}`,
                      `activeEnergyKcal=${b.activeEnergyKcal ?? 'none'}`,
                    ]
                  );
                }
                if (heldAckIds.length > 0) {
                  const ack =
                    WatchConnectivity?.ackHeartRateBatches?.(heldAckIds);
                  if (ack) void ack.catch(() => undefined);
                }
                return;
              }

              let tracked = sessionsRef.current.get(sessionId);
              if (!tracked) {
                pruneSessions();
                if (
                  countNonEvictableSessions(
                    sessionsRef.current,
                    inFlightFlushSessionsRef.current
                  ) >= MAX_TRACKED_SESSIONS
                ) {
                  // Capacity filled while verification was in flight: leave
                  // batches unacked in native queue so they replay once a slot clears.
                  markDetachedTelemetryRetry(sessionId);
                  syncPendingRef.current();
                  return;
                }
                tracked = createSessionTelemetry(entryDateOf(workout));
                tracked.endedAt = Date.now();
                tracked.ownerId = expectedOwner;
                tracked.verifiedEntryIds = verifiedIds;
                sessionsRef.current.set(sessionId, tracked);
                pruneSessions();
              } else {
                const nextVerified = new Set(tracked.verifiedEntryIds ?? []);
                for (const id of verifiedIds) nextVerified.add(id);
                tracked.verifiedEntryIds = nextVerified;
                tracked.ownerId = tracked.ownerId ?? expectedOwner;
                if (tracked.entryDate == null) {
                  tracked.entryDate = entryDateOf(workout);
                }
              }

              const replay = {
                stored: [] as string[],
                dropped: [] as string[],
                flush: false,
              };
              replayRef.current = replay;
              try {
                for (const { payload: heldBatch, receivedAt } of held) {
                  handleHeartRateBatchRef.current(heldBatch, receivedAt);
                }
              } finally {
                replayRef.current = null;
              }
              if (replay.dropped.length > 0) {
                const dropAck = WatchConnectivity?.ackHeartRateBatches?.(
                  replay.dropped
                );
                if (dropAck) void dropAck.catch(() => undefined);
              }
              // Persist the dirty replay snapshot and ack native copies BEFORE
              // starting `flushHeartRate` (which clears `session.unposted`
              // synchronously before its first await).
              if (replay.stored.length > 0) {
                try {
                  await writeWatchTelemetry(
                    sessionsRef.current,
                    expectedOwner,
                    inFlightFlushSessionsRef.current
                  );
                  if (
                    ownsResolver() &&
                    mountedRef.current &&
                    restoredRef.current &&
                    ownerRef.current === expectedOwner
                  ) {
                    await WatchConnectivity?.ackHeartRateBatches?.(
                      replay.stored
                    );
                  }
                } catch {
                  // Leave queued in native store if persistence or ack fails.
                }
              }
              if (
                replay.flush &&
                ownsResolver() &&
                mountedRef.current &&
                restoredRef.current &&
                ownerRef.current === expectedOwner
              ) {
                void flushHeartRateRef.current();
              }
            } catch (error) {
              if (
                !ownsResolver() ||
                !mountedRef.current ||
                ownerRef.current !== expectedOwner
              ) {
                if (ownsResolver()) {
                  pendingDetachedBatchesRef.current.delete(sessionId);
                }
                return;
              }
              const held =
                pendingDetachedBatchesRef.current.get(sessionId) ?? [];
              pendingDetachedBatchesRef.current.delete(sessionId);
              const status =
                error instanceof ApiError ? error.statusCode : undefined;
              if (
                status != null &&
                status >= 400 &&
                status < 500 &&
                !RETRYABLE_CLIENT_STATUSES.has(status)
              ) {
                clearDetachedTelemetryRetryTimer(sessionId, true);
                clearDetachedChunkArrivalsForSession(sessionId);
                for (const { payload: b } of held) {
                  addLog(
                    `Watch heart-rate batch dropped: unknown session ${sessionId}`,
                    'WARNING',
                    [
                      `exerciseEntryId=${b.exerciseEntryId}`,
                      `samples=${b.samples.length}`,
                      `activeEnergyKcal=${b.activeEnergyKcal ?? 'none'}`,
                      `status=${status}`,
                    ]
                  );
                }
                const heldAckIds = held
                  .map(({ payload: b }) => b.clientId || b.queueId)
                  .filter((id): id is string => Boolean(id));
                if (heldAckIds.length > 0) {
                  const ack =
                    WatchConnectivity?.ackHeartRateBatches?.(heldAckIds);
                  if (ack) void ack.catch(() => undefined);
                }
              } else {
                // Offline, 5xx, or retryable 4xx: leave batches unacked in the
                // native queue and schedule scoped exponential backoff so
                // recovery succeeds even while `serverConnected` stays true.
                markDetachedTelemetryRetry(sessionId);
                if (replayRequestedDuringResolveRef.current.delete(sessionId)) {
                  shouldReplayAfterError = true;
                } else {
                  scheduleDetachedTelemetryRetry(
                    sessionId,
                    expectedOwner,
                    startEpoch
                  );
                }
                addLog(
                  `Deferred watch heart-rate batch verification for session ${sessionId}: ${
                    error instanceof Error ? error.message : String(error)
                  }`,
                  'WARNING'
                );
              }
            } finally {
              if (ownsResolver()) {
                resolvingDetachedSessionsRef.current.delete(sessionId);
                replayRequestedDuringResolveRef.current.delete(sessionId);
                syncPendingRef.current();
                if (
                  shouldReplayAfterError &&
                  mountedRef.current &&
                  restoredRef.current &&
                  ownerRef.current === expectedOwner
                ) {
                  void replayPendingRef.current();
                }
              }
            }
          })();
          return;
        }
        session = createSessionTelemetry(entryDateOf(liveState.session));
        session.armedAt = liveState.watchArmedAt ?? null;
        sessionsRef.current.set(payload.sessionId, session);
      }
      const owned = phoneOwnedEntryIds(
        session,
        payload.sessionId === liveState.sessionId
          ? liveState.session?.exercises
          : undefined
      );
      if (owned.size === 0) {
        const dropChunkMeta = validChunkMeta(payload);
        if (dropChunkMeta != null) {
          detachedChunkArrivalAtRef.current.delete(
            `${payload.sessionId}:${payload.exerciseEntryId}:${dropChunkMeta.groupId}`
          );
        }
        addLog(
          `Watch heart-rate batch dropped: session ${payload.sessionId} has no phone-owned exercise`,
          'WARNING',
          [`exerciseEntryId=${payload.exerciseEntryId}`]
        );
        acknowledgeDropped();
        return;
      }
      if (payload.clientId) {
        if (session.handledBatchClientIds.has(payload.clientId)) {
          // Already applied. Ack only after this snapshot is stored, so a
          // kill during the original write still leaves the native queue.
          persistHeartRate();
          return;
        }
        session.handledBatchClientIds.add(payload.clientId);
      }
      // A drain that arrives after the phone ends the workout uses the copy
      // taken as the store was cleared. While the session is live, the store
      // itself is that copy.
      const live = payload.sessionId === liveState.sessionId ? liveState : null;
      const context = live
        ? {
            steps: attributionSteps(live),
            completedAtBySetId: live.completedSetIds,
            startedAt: live.startedAt,
            activeSetId: live.activeSetId,
            now: Date.now(),
          }
        : session.attribution
          ? {
              ...session.attribution,
              // The open exercise ends when the phone ended the workout, not
              // when this delayed batch happens to arrive.
              now: session.endedAt ?? Date.now(),
            }
          : null;
      const attributed = context
        ? attributeWatchBatch({
            samples: payload.samples,
            activeEnergyKcal: payload.activeEnergyKcal,
            taggedExerciseEntryId: payload.exerciseEntryId,
            steps: context.steps,
            completedAtBySetId: context.completedAtBySetId,
            startedAt: context.startedAt,
            activeSetId: context.activeSetId,
            now: context.now,
            forceTimeline: session.durationFromTimeline,
          })
        : null;
      const samplesByExercise =
        attributed?.samplesByExercise ??
        new Map([[payload.exerciseEntryId, payload.samples]]);
      for (const exerciseEntryId of [...samplesByExercise.keys()]) {
        if (!owned.has(exerciseEntryId))
          samplesByExercise.delete(exerciseEntryId);
      }
      const energyByExercise = attributed?.energyByExercise;
      if (energyByExercise) {
        for (const exerciseEntryId of [...energyByExercise.keys()]) {
          if (!owned.has(exerciseEntryId))
            energyByExercise.delete(exerciseEntryId);
        }
      }
      // The newest reading goes straight to the active-workout screen; the
      // rest of this handler only fills the upload buffer, which renders
      // nothing. Live session only: a late drain for an ended workout has
      // nothing on screen to update.
      if (live) {
        const newest = newestHeartRateSample(samplesByExercise);
        if (newest) {
          useLiveHeartRateStore
            .getState()
            .record({ sessionId: payload.sessionId, ...newest });
        }
      }
      const chunkMeta = validChunkMeta(payload);
      const shouldSortMerged =
        payload.allowDetachedSync === true || chunkMeta != null;
      for (const [exerciseEntryId, incoming] of samplesByExercise) {
        if (incoming.length === 0) continue;
        const existing = session.samples.get(exerciseEntryId) ?? [];
        const seen = new Set(existing.map((sample) => sample.t));
        const added = incoming.filter(
          (sample) => sample?.t && !seen.has(sample.t)
        );
        if (added.length > 0) {
          const merged = existing.concat(added);
          if (shouldSortMerged && merged.length > 1) {
            merged.sort(compareSampleTime);
          }
          session.samples.set(exerciseEntryId, merged);
          noteHeartRateSource(session, exerciseEntryId, 'watch');
          bumpEntryDirtyVersion(session, exerciseEntryId, 'hr');
          session.unposted = true;
        }
      }
      if (chunkMeta != null) {
        const groupKey = `${payload.exerciseEntryId}:${chunkMeta.groupId}`;
        const arrivalKey = `${payload.sessionId}:${groupKey}`;
        const rememberedArrival =
          detachedChunkArrivalAtRef.current.get(arrivalKey);
        detachedChunkArrivalAtRef.current.delete(arrivalKey);
        if (owned.has(payload.exerciseEntryId)) {
          const groups = { ...(session.pendingChunkGroups ?? {}) };
          if (session.releasedChunkGroups?.includes(groupKey)) {
            delete groups[groupKey];
          } else {
            const effectiveArrival =
              rememberedArrival != null
                ? Math.min(rememberedArrival, arrivalAt)
                : arrivalAt;
            const existingGroup = groups[groupKey];
            const receivedSet = new Set<number>(existingGroup?.received ?? []);
            receivedSet.add(chunkMeta.index);
            if (receivedSet.size >= chunkMeta.count) {
              delete groups[groupKey];
            } else {
              groups[groupKey] = {
                exerciseEntryId: payload.exerciseEntryId,
                count: chunkMeta.count,
                received: [...receivedSet].sort((a, b) => a - b),
                firstSeenAt:
                  existingGroup?.firstSeenAt != null
                    ? Math.min(existingGroup.firstSeenAt, effectiveArrival)
                    : effectiveArrival,
              };
            }
          }
          session.pendingChunkGroups =
            Object.keys(groups).length > 0 ? groups : undefined;
          session.unposted = true;
        }
      }
      // Energy is a delta. A redelivered batch without a clientId cannot be
      // distinguished from a new one, so skip calories rather than double
      // them. Samples still merge via the timestamp set above.
      if (payload.clientId && payload.activeEnergyKcal != null) {
        const shares =
          energyByExercise != null && energyByExercise.size > 0
            ? energyByExercise
            : (payload.samples.length === 0 || energyByExercise == null) &&
                owned.has(payload.exerciseEntryId)
              ? new Map([[payload.exerciseEntryId, payload.activeEnergyKcal]])
              : new Map();
        for (const [exerciseEntryId, kcal] of shares) {
          if (kcal < 0) {
            // Deduct pause calorie trim from the tagged exercise first; if phone timeline
            // attribution had moved earlier calories onto another entry, deduct any remaining
            // trim from populated entries in reverse order so live & uploaded totals agree.
            let remainingTrim = Math.round(-kcal * 100) / 100;
            let totalDeducted = 0;
            const candidates = [
              exerciseEntryId,
              ...[...session.energy.keys()]
                .reverse()
                .filter((id) => id !== exerciseEntryId),
            ];
            for (const targetEntryId of candidates) {
              if (remainingTrim <= 0) break;
              const existing = session.energy.get(targetEntryId) ?? 0;
              if (existing <= 0) continue;
              const deducted =
                Math.round(Math.min(existing, remainingTrim) * 100) / 100;
              if (deducted <= 0) continue;
              const nextKcal =
                Math.round(Math.max(0, existing - deducted) * 100) / 100;
              session.energy.set(targetEntryId, nextKcal);
              bumpEntryDirtyVersion(session, targetEntryId);
              session.unposted = true;
              remainingTrim =
                Math.round((remainingTrim - deducted) * 100) / 100;
              totalDeducted =
                Math.round((totalDeducted + deducted) * 100) / 100;
            }
            if (live?.startedAt != null && totalDeducted > 0) {
              useLiveWorkoutEnergyStore
                .getState()
                .add(payload.sessionId, live.startedAt, -totalDeducted);
            }
            continue;
          }
          const existing = session.energy.get(exerciseEntryId) ?? 0;
          const nextKcal = Math.max(
            0,
            Math.round((existing + kcal) * 100) / 100
          );
          session.energy.set(exerciseEntryId, nextKcal);
          bumpEntryDirtyVersion(session, exerciseEntryId);
          session.unposted = true;
          if (live?.startedAt != null && kcal > 0) {
            useLiveWorkoutEnergyStore
              .getState()
              .add(payload.sessionId, live.startedAt, kcal);
          }
        }
      }
      if (attributed?.durationsByExercise) {
        session.durationFromTimeline = true;
        session.durations = new Map();
        for (const [
          exerciseEntryId,
          minutes,
        ] of attributed.durationsByExercise) {
          if (minutes > 0 && owned.has(exerciseEntryId)) {
            session.durations.set(exerciseEntryId, minutes);
            bumpEntryDirtyVersion(session, exerciseEntryId);
          }
        }
        session.unposted = true;
      } else if (
        !session.durationFromTimeline &&
        typeof payload.durationMinutes === 'number' &&
        payload.durationMinutes > 0
      ) {
        const previous = session.durations.get(payload.exerciseEntryId) ?? 0;
        if (
          payload.durationMinutes > previous &&
          owned.has(payload.exerciseEntryId)
        ) {
          session.durations.set(
            payload.exerciseEntryId,
            payload.durationMinutes
          );
          bumpEntryDirtyVersion(session, payload.exerciseEntryId);
          session.unposted = true;
        }
      }
      const appleZones = appleWorkoutZonesFromWire(payload.appleZones);
      if (appleZones && owned.has(payload.exerciseEntryId)) {
        session.appleZones = appleZones;
        session.appleZoneEntryId = payload.exerciseEntryId;
        bumpEntryDirtyVersion(session, payload.exerciseEntryId, 'zones');
        session.unposted = true;
      }
      syncPendingRef.current();
      persistHeartRate();
      // Arrived after the workout already ended, so nothing else is coming to
      // trigger a flush — attach it now. This is the ordinary path for a
      // workout finished on the PHONE: the stop signal and the flush both go
      // out before the watch has had a chance to answer with its last minute.
      // For a chunked detached batch whose chunks are still arriving, wait for
      // the remaining chunks so an out-of-order tail chunk never advances the
      // server's observed timestamp ahead of earlier samples.
      if (payload.sessionId !== liveState.sessionId) {
        if (
          chunkMeta != null &&
          hasIncompleteChunkGroup(session, payload.exerciseEntryId)
        ) {
          const remainingWaitMs = earliestIncompleteChunkGroupWaitMs(
            session,
            payload.exerciseEntryId
          );
          if (remainingWaitMs != null && remainingWaitMs > 0) {
            scheduleFlushRetry(
              payload.sessionId,
              ownerRef.current,
              accountEpochRef.current,
              remainingWaitMs
            );
          } else if (replayRef.current) {
            replayRef.current.flush = true;
          } else {
            void flushHeartRateRef.current({ respectEntryBackoff: true });
          }
        } else if (replayRef.current) {
          replayRef.current.flush = true;
        } else {
          void flushHeartRateRef.current({ respectEntryBackoff: true });
        }
      }
    },
    [
      bumpEntryDirtyVersion,
      clearDetachedChunkArrivalsForSession,
      clearDetachedTelemetryRetryTimer,
      markDetachedTelemetryRetry,
      pruneSessions,
      resolvePinnedServerConfig,
      scheduleDetachedTelemetryRetry,
      scheduleFlushRetry,
    ]
  );

  // Files each rating the wearer gave a strength workout on the watch. The
  // server applies it to the whole session from any one of its entries, so a
  // single entry id is enough. It waits until the phone has ended (and so
  // saved) the session; one that never finds an entry is dropped after the
  // same retention as the telemetry.
  const settleEfforts = useCallback(async (): Promise<void> => {
    for (const [sessionId, effort] of [
      ...pendingEffortsRef.current.entries(),
    ]) {
      const session = sessionsRef.current.get(sessionId);
      const expired = Date.now() - effort.at > ENDED_SESSION_RETENTION_MS;
      if (discardedSessionsRef.current.has(sessionId) || expired) {
        pendingEffortsRef.current.delete(sessionId);
        continue;
      }
      if (!session || session.endedAt == null) continue;
      const [exerciseEntryId] = phoneOwnedEntryIds(session, undefined);
      if (!exerciseEntryId) continue;
      try {
        await setExerciseEntryEffort(exerciseEntryId, effort.rating);
        pendingEffortsRef.current.delete(sessionId);
        if (session.entryDate) {
          invalidateExerciseCache(queryClient, session.entryDate);
        }
      } catch (error) {
        const status = error instanceof ApiError ? error.statusCode : undefined;
        if (
          status != null &&
          status >= 400 &&
          status < 500 &&
          !RETRYABLE_CLIENT_STATUSES.has(status)
        ) {
          pendingEffortsRef.current.delete(sessionId);
          addLog(
            `Dropped watch workout effort for session ${sessionId}: server rejected it (${status})`,
            'WARNING',
            [String(error)]
          );
        } else {
          addLog(
            `Failed to save watch workout effort for session ${sessionId}: ${String(error)}`,
            'WARNING'
          );
        }
      }
    }
    syncPendingRef.current();
  }, []);

  const handleWorkoutEffort = useCallback(
    async (payload: WatchWorkoutEffortPayload): Promise<void> => {
      if (
        !payload.sessionId ||
        !Number.isInteger(payload.rating) ||
        payload.rating < 1 ||
        payload.rating > 10
      ) {
        return;
      }
      if (
        payload.allowDetachedSync === true &&
        useActiveWorkoutStore.getState().sessionId !== payload.sessionId
      ) {
        const ownerId = await resolveActiveOwnerForDetached(payload.ownerId);
        if (ownerId) {
          await enqueueAndFlushDetachedOp({
            kind: 'effort',
            opId: `effort:${payload.sessionId}:${payload.rating}`,
            ownerId,
            sessionId: payload.sessionId,
            payload,
          });
        } else {
          addLog(
            `Watch detached workout effort ignored: owner mismatch for session ${payload.sessionId}`,
            'WARNING'
          );
        }
        return;
      }
      pendingEffortsRef.current.set(payload.sessionId, {
        rating: payload.rating,
        at: Date.now(),
      });
      await settleEfforts();
    },
    [enqueueAndFlushDetachedOp, resolveActiveOwnerForDetached, settleEfforts]
  );

  // Attaches everything buffered for every session that has something new,
  // and leaves the buffers intact. Safe to call repeatedly: a session with
  // nothing new since the last call costs nothing, which is what makes it
  // harmless for the watch's `workoutStop` to arrive after the phone has
  // already ended the same session itself. When something HAS arrived since
  // — the watch's final drain, typically — the re-post carries the whole
  // accumulated series rather than the tail, so the server recomputes
  // avg/max, calories and the zone rows over the full exercise instead of
  // overwriting them with its last minute.
  const flushHeartRate = useCallback(
    async (options?: {
      respectEntryBackoff?: boolean;
      sessionId?: string;
    }): Promise<void> => {
      const respectEntryBackoff = options?.respectEntryBackoff ?? true;
      const targetSessionId = options?.sessionId;
      const flushEpoch = accountEpochRef.current;
      let clearedAnyUnposted = false;
      let triggerFollowUpFlush = false;
      const entriesToFlush: [string, SessionTelemetry][] =
        targetSessionId != null
          ? (() => {
              const target = sessionsRef.current.get(targetSessionId);
              return target ? [[targetSessionId, target]] : [];
            })()
          : [...sessionsRef.current.entries()];
      for (const [sessionId, session] of entriesToFlush) {
        if (accountEpochRef.current !== flushEpoch) break;
        if (discardedSessionsRef.current.has(sessionId)) {
          sessionsRef.current.delete(sessionId);
          clearFlushRetryTimer(sessionId, true);
          continue;
        }
        const hasPendingChunks =
          session.pendingChunkGroups != null &&
          Object.keys(session.pendingChunkGroups).length > 0;
        if (!session.unposted && !hasPendingChunks) continue;
        const wasUnposted = session.unposted;
        const { released: releasedExpiredChunks, earliestReleaseAtMs } =
          pruneExpiredIncompleteChunkGroups(session, sessionId, Date.now());
        if (!wasUnposted && !releasedExpiredChunks) {
          if (earliestReleaseAtMs != null) {
            scheduleFlushRetry(
              sessionId,
              ownerRef.current,
              flushEpoch,
              Math.max(0, earliestReleaseAtMs - Date.now())
            );
          }
          continue;
        }
        const inFlightCount =
          (inFlightFlushSessionsRef.current.get(sessionId) ?? 0) + 1;
        inFlightFlushSessionsRef.current.set(sessionId, inFlightCount);
        try {
          // Cleared up front so a batch arriving mid-flush re-arms it rather than
          // being marked posted by this pass, which never saw it.
          session.unposted = false;
          let attachedAnyEntry = false;
          let hadSessionRetryableFailure = false;
          let earliestEntryBackoffAtMs: number | null = null;
          let heldForIncompleteChunks = false;

          // One post per exercise entry carrying whichever of the two the watch
          // actually produced, so an entry with energy but no usable series still
          // gets its measured calories.
          const entryIds = new Set([
            ...session.samples.keys(),
            ...session.energy.keys(),
            ...session.durations.keys(),
          ]);
          if (
            session.appleZones &&
            session.appleZoneEntryId &&
            !entryIds.has(session.appleZoneEntryId)
          ) {
            entryIds.add(session.appleZoneEntryId);
          }
          const ordered = [...entryIds];
          if (session.appleZones && session.appleZoneEntryId) {
            const target = session.appleZoneEntryId;
            ordered.sort((a, b) => (a === target ? 1 : b === target ? -1 : 0));
          }
          for (const exerciseEntryId of ordered) {
            if (hasIncompleteChunkGroup(session, exerciseEntryId)) {
              // Hold attachment until all chunks `0..chunkCount-1` for this
              // exercise arrive (up to INCOMPLETE_CHUNK_GROUP_MAX_WAIT_MS) so
              // out-of-order tails cannot trigger server stale drops.
              session.unposted = true;
              heldForIncompleteChunks = true;
              continue;
            }
            const currentVersion = getEntryDirtyVersion(
              session,
              exerciseEntryId
            );
            const ackedVersion = getEntryAckedVersion(session, exerciseEntryId);
            if (ackedVersion !== undefined && ackedVersion >= currentVersion) {
              continue;
            }
            const entryBackoffKey = `${sessionId}:${exerciseEntryId}`;
            const inFlightEntryKey = `${flushEpoch}:${entryBackoffKey}`;
            const inFlightVersion =
              inFlightFlushEntriesRef.current.get(inFlightEntryKey);
            if (inFlightVersion !== undefined) {
              // Another flush pass already has this entry's POST in flight.
              // Keep session.unposted armed if newer telemetry arrived since
              // that pass claimed/built its snapshot; continue to remaining entries.
              if (currentVersion > inFlightVersion) {
                session.unposted = true;
              }
              continue;
            }
            if (respectEntryBackoff) {
              const entryBackoff =
                flushEntryBackoffRef.current.get(entryBackoffKey);
              if (entryBackoff != null && Date.now() < entryBackoff.retryAtMs) {
                session.unposted = true;
                earliestEntryBackoffAtMs =
                  earliestEntryBackoffAtMs == null
                    ? entryBackoff.retryAtMs
                    : Math.min(
                        earliestEntryBackoffAtMs,
                        entryBackoff.retryAtMs
                      );
                continue;
              }
            }
            if (!hasUploadableTelemetry(session, exerciseEntryId)) {
              continue;
            }
            // Discarded while an earlier entry of this session was posting.
            if (discardedSessionsRef.current.has(sessionId)) break;
            // Claim before pre-POST awaits so a concurrent flush cannot enter
            // the same entry while awaiting offline/server checks, and build
            // the live payload snapshot after those awaits.
            inFlightFlushEntriesRef.current.set(
              inFlightEntryKey,
              currentVersion
            );
            try {
              // Logged with no connection and not on the server yet: its entries
              // would answer 404, which drops the readings for good. Kept for a
              // later flush, after the workout itself has been uploaded.
              if (await isSessionAwaitingServer(sessionId)) {
                session.unposted = true;
                break;
              }
              const activeConfig = await getActiveServerConfig().catch(
                () => null
              );
              // Discarded, replaced, or switched account while checking pending
              // offline uploads or resolving the pinned server config.
              if (
                accountEpochRef.current !== flushEpoch ||
                discardedSessionsRef.current.has(sessionId) ||
                sessionsRef.current.get(sessionId) !== session
              ) {
                break;
              }
              if (hasIncompleteChunkGroup(session, exerciseEntryId)) {
                session.unposted = true;
                heldForIncompleteChunks = true;
                const waitMs = earliestIncompleteChunkGroupWaitMs(
                  session,
                  exerciseEntryId
                );
                if (waitMs != null) {
                  scheduleFlushRetry(
                    sessionId,
                    ownerRef.current,
                    flushEpoch,
                    waitMs
                  );
                }
                continue;
              }
              const expectedOwnerId = session.ownerId ?? ownerRef.current;
              if (expectedOwnerId == null) {
                session.unposted = true;
                break;
              }
              if (activeConfig == null) {
                session.unposted = true;
                hadSessionRetryableFailure = true;
                break;
              }
              if (activeConfig.id !== expectedOwnerId) {
                session.unposted = true;
                break;
              }
              const samples = session.samples.get(exerciseEntryId) ?? [];
              // Taken with the samples: a phone reading can land while the
              // flush waits, and must not relabel the readings already read.
              const hrSource = session.hrSources.get(exerciseEntryId);
              const kcal = session.energy.get(exerciseEntryId);
              const minutes = session.durations.get(exerciseEntryId);
              // The zone calculator needs at least two samples to derive a duration
              // between them; a lone reading has nothing to attach, and the server
              // rejects a one-sample series outright.
              const rawHrSamples = samples.length >= 2 ? samples : undefined;
              const rawDurationMinutes =
                minutes != null && minutes > 0 ? minutes : undefined;
              const appleZones =
                session.appleZones &&
                exerciseEntryId === session.appleZoneEntryId
                  ? session.appleZones
                  : undefined;
              const sentGeneration = getSessionVersionState(session).generation;
              const sentVersion = getEntryDirtyVersion(
                session,
                exerciseEntryId
              );
              const sentHrVersion = getEntryHrDirtyVersion(
                session,
                exerciseEntryId
              );
              const sentDataVersion = getEntryDataDirtyVersion(
                session,
                exerciseEntryId
              );
              const hrAckedVersion = getEntryHrAckedVersion(
                session,
                exerciseEntryId
              );
              const dataAckedVersion = getEntryDataAckedVersion(
                session,
                exerciseEntryId
              );
              const hrSamplesAlreadyAcked =
                rawHrSamples == null ||
                (hrAckedVersion !== undefined &&
                  hrAckedVersion >= sentHrVersion);
              const dataAlreadyAcked =
                dataAckedVersion !== undefined &&
                dataAckedVersion >= sentDataVersion;
              // When posting/reposting device zones for an entry whose HR series
              // was already acknowledged, omit the unchanged `hrSamples` (and send
              // a zones-only repair when no other telemetry changed) so the server's
              // stale-snapshot check does not suppress clearing sibling zones.
              const zonesOnlyRepair =
                appleZones != null && hrSamplesAlreadyAcked && dataAlreadyAcked;
              const hrSamples =
                appleZones != null && hrSamplesAlreadyAcked
                  ? undefined
                  : rawHrSamples;
              const activeEnergyKcal = zonesOnlyRepair ? undefined : kcal;
              const durationMinutes = zonesOnlyRepair
                ? undefined
                : rawDurationMinutes;
              // All absent means there is nothing to say; the server rejects that
              // body, so don't spend a request discovering it.
              if (
                !hrSamples &&
                activeEnergyKcal == null &&
                durationMinutes == null &&
                !appleZones
              ) {
                continue;
              }
              inFlightFlushEntriesRef.current.set(
                inFlightEntryKey,
                sentVersion
              );
              const pinnedConfig: ServerConfig = activeConfig;
              try {
                const telemetryBody = {
                  ...(hrSamples ? { hrSamples } : {}),
                  ...(hrSamples && hrSource ? { hrSource } : {}),
                  ...(activeEnergyKcal != null ? { activeEnergyKcal } : {}),
                  ...(durationMinutes != null ? { durationMinutes } : {}),
                  ...(appleZones ? { appleZones } : {}),
                };
                await attachExerciseEntryWatchTelemetry(
                  exerciseEntryId,
                  telemetryBody,
                  pinnedConfig
                );
                if (
                  accountEpochRef.current !== flushEpoch ||
                  discardedSessionsRef.current.has(sessionId) ||
                  sessionsRef.current.get(sessionId) !== session
                ) {
                  break;
                }
                const currentVersionState =
                  sessionEntryVersionsRef.current.get(session);
                if (
                  currentVersionState != null &&
                  currentVersionState.generation === sentGeneration
                ) {
                  markEntryAckedVersion(session, exerciseEntryId, sentVersion);
                  if (hrSamples) {
                    markEntryHrAckedVersion(
                      session,
                      exerciseEntryId,
                      sentHrVersion
                    );
                  }
                  if (!zonesOnlyRepair) {
                    markEntryDataAckedVersion(
                      session,
                      exerciseEntryId,
                      sentDataVersion
                    );
                  }
                } else {
                  // A restore advanced this session's version generation while
                  // this POST was in flight; never acknowledge across generations
                  // and re-flush so any samples merged by restore are uploaded.
                  session.unposted = true;
                  triggerFollowUpFlush = true;
                }
                if (
                  hrSamples &&
                  session.appleZones &&
                  session.appleZoneEntryId &&
                  session.appleZoneEntryId !== exerciseEntryId
                ) {
                  // A sibling HR upload recreates computed zones on the server;
                  // bump the device-zones entry and arm a follow-up flush so it
                  // reposts last even if absent from this pass's `ordered` list
                  // or concurrently acknowledged earlier (no-op if this pass
                  // already posts and clears `session.unposted`).
                  bumpEntryDirtyVersion(
                    session,
                    session.appleZoneEntryId,
                    'zones'
                  );
                  session.unposted = true;
                  triggerFollowUpFlush = true;
                }
                flushEntryBackoffRef.current.delete(entryBackoffKey);
                attachedAnyEntry = true;
                if (
                  getEntryDirtyVersion(session, exerciseEntryId) > sentVersion
                ) {
                  session.unposted = true;
                  triggerFollowUpFlush = true;
                }
              } catch (error) {
                if (
                  accountEpochRef.current !== flushEpoch ||
                  discardedSessionsRef.current.has(sessionId) ||
                  sessionsRef.current.get(sessionId) !== session
                ) {
                  break;
                }
                const status =
                  error instanceof ApiError ? error.statusCode : undefined;
                if (
                  status != null &&
                  status >= 400 &&
                  status < 500 &&
                  !RETRYABLE_CLIENT_STATUSES.has(status)
                ) {
                  // The server will refuse this entry however often it is asked
                  // (deleted entry → 404, malformed or oversized series → 400), and
                  // retrying would keep the connection poll alive for nothing.
                  session.samples.delete(exerciseEntryId);
                  session.energy.delete(exerciseEntryId);
                  session.durations.delete(exerciseEntryId);
                  if (session.appleZoneEntryId === exerciseEntryId) {
                    session.appleZones = undefined;
                    session.appleZoneEntryId = undefined;
                  }
                  const versionState =
                    sessionEntryVersionsRef.current.get(session);
                  versionState?.acked.delete(exerciseEntryId);
                  versionState?.hrAcked.delete(exerciseEntryId);
                  versionState?.dataAcked.delete(exerciseEntryId);
                  flushEntryBackoffRef.current.delete(entryBackoffKey);
                  addLog(
                    `Dropped watch telemetry for exercise entry ${exerciseEntryId}: server rejected it (${status})`,
                    'WARNING',
                    [`sessionId=${sessionId}`, String(error)]
                  );
                  continue;
                }
                // Offline, a server fault, or a retryable 4xx: left dirty so the
                // next flush retries.
                // The buffer still holds every sample, so that retry posts the full
                // series, not a remnant of it.
                session.unposted = true;
                const prevAttempt =
                  flushEntryBackoffRef.current.get(entryBackoffKey)?.attempts ??
                  0;
                const delayMs =
                  DETACHED_TELEMETRY_RETRY_DELAYS_MS[
                    Math.min(
                      prevAttempt,
                      DETACHED_TELEMETRY_RETRY_DELAYS_MS.length - 1
                    )
                  ];
                const retryAtMs = Date.now() + delayMs;
                flushEntryBackoffRef.current.set(entryBackoffKey, {
                  attempts: prevAttempt + 1,
                  retryAtMs,
                });
                earliestEntryBackoffAtMs =
                  earliestEntryBackoffAtMs == null
                    ? retryAtMs
                    : Math.min(earliestEntryBackoffAtMs, retryAtMs);
                scheduleFlushRetry(
                  sessionId,
                  ownerRef.current,
                  flushEpoch,
                  delayMs
                );
                addLog(
                  `Failed to attach watch telemetry to exercise entry ${exerciseEntryId}: ${String(error)}`,
                  'ERROR'
                );
              }
            } finally {
              inFlightFlushEntriesRef.current.delete(inFlightEntryKey);
            }
          }
          if (attachedAnyEntry && session.entryDate) {
            invalidateExerciseCache(queryClient, session.entryDate);
          }
          if (
            accountEpochRef.current === flushEpoch &&
            !discardedSessionsRef.current.has(sessionId) &&
            sessionsRef.current.get(sessionId) === session
          ) {
            const isLastActivePass =
              (inFlightFlushSessionsRef.current.get(sessionId) ?? 0) <= 1;
            if (isLastActivePass) {
              session.unposted =
                hadSessionRetryableFailure ||
                hasPendingTelemetryForSession(session);
            }
            if (hadSessionRetryableFailure) {
              scheduleFlushRetry(sessionId, ownerRef.current, flushEpoch);
            }
            if (earliestEntryBackoffAtMs != null) {
              scheduleFlushRetry(
                sessionId,
                ownerRef.current,
                flushEpoch,
                Math.max(0, earliestEntryBackoffAtMs - Date.now())
              );
            }
            if (heldForIncompleteChunks && earliestReleaseAtMs != null) {
              scheduleFlushRetry(
                sessionId,
                ownerRef.current,
                flushEpoch,
                Math.max(0, earliestReleaseAtMs - Date.now())
              );
            }
            if (
              isLastActivePass &&
              !hadSessionRetryableFailure &&
              earliestEntryBackoffAtMs == null &&
              !(heldForIncompleteChunks && earliestReleaseAtMs != null) &&
              !session.unposted
            ) {
              clearFlushRetryTimer(sessionId, true);
            }
          }
        } finally {
          if (accountEpochRef.current === flushEpoch) {
            const remaining =
              (inFlightFlushSessionsRef.current.get(sessionId) ?? 1) - 1;
            if (remaining <= 0) {
              inFlightFlushSessionsRef.current.delete(sessionId);
            } else {
              inFlightFlushSessionsRef.current.set(sessionId, remaining);
            }
            if (
              remaining <= 0 &&
              !session.unposted &&
              sessionsRef.current.get(sessionId) === session
            ) {
              clearedAnyUnposted = true;
            }
          }
        }
      }
      await settleEfforts();
      syncPendingRef.current();
      pruneSessions();
      // Before restore finishes, the map does not yet hold the saved buffer.
      // An empty write would delete that ciphertext.
      if (restoredRef.current) {
        void writeWatchTelemetry(
          sessionsRef.current,
          ownerRef.current,
          inFlightFlushSessionsRef.current
        ).catch(() => undefined);
      }
      if (
        clearedAnyUnposted &&
        retryDetachedSessionsRef.current.size > 0 &&
        mountedRef.current &&
        restoredRef.current
      ) {
        void replayPendingRef.current();
      }
      if (
        triggerFollowUpFlush &&
        accountEpochRef.current === flushEpoch &&
        mountedRef.current &&
        restoredRef.current
      ) {
        void flushHeartRateRef.current({
          respectEntryBackoff: true,
          ...(targetSessionId != null ? { sessionId: targetSessionId } : {}),
        });
      }
    },
    [
      bumpEntryDirtyVersion,
      clearFlushRetryTimer,
      getEntryAckedVersion,
      getEntryDataAckedVersion,
      getEntryDataDirtyVersion,
      getEntryDirtyVersion,
      getEntryHrAckedVersion,
      getEntryHrDirtyVersion,
      getSessionVersionState,
      hasPendingTelemetryForSession,
      markEntryAckedVersion,
      markEntryDataAckedVersion,
      markEntryHrAckedVersion,
      pruneSessions,
      scheduleFlushRetry,
      settleEfforts,
    ]
  );

  const finishLiveWorkoutFromWatch = useCallback(
    async (
      payload: WatchWorkoutStopPayload,
      options?: {
        allowDirtyLiveSave?: boolean;
        expectedRunKey?: ActiveWorkoutRunKey;
        postStampHandoffOnly?: boolean;
        handoffStop?: Extract<DetachedQueuedOp, { kind: 'stop' }>;
        handoffEpoch?: number;
        onSavedRevision?: (revision: number) => void;
      }
    ): Promise<LiveFinishOutcome> => {
      const isSameLiveRun = (
        liveState: ReturnType<typeof useActiveWorkoutStore.getState>
      ): boolean =>
        liveState.sessionId === payload.sessionId &&
        (options?.expectedRunKey === undefined ||
          activeWorkoutRunKey(liveState) === options.expectedRunKey);
      const initialLive = useActiveWorkoutStore.getState();
      if (
        options?.postStampHandoffOnly === true ||
        (isSameLiveRun(initialLive) &&
          hasMatchingPendingPostStampFinish(initialLive))
      ) {
        // `finished_at` was already stamped for this run; only retry durable
        // local persistence (either the deferred finish marker/revision guard
        // or the successor cleared/reopened store state) without stamping the
        // workout on the server again.
        const handoffKey = options?.handoffStop
          ? clearHandoffKey(
              options.handoffStop.ownerId,
              options.handoffStop.sessionId,
              options.handoffStop.opId
            )
          : null;
        const clearEntry =
          handoffKey != null
            ? pendingClearHandoffsRef.current.get(handoffKey)
            : undefined;
        let persisted: boolean;
        if (clearEntry?.persistPromise != null) {
          persisted = await clearEntry.persistPromise;
        } else {
          const retryPromise = persistActiveWorkoutStoreNow();
          if (clearEntry) {
            clearEntry.persistPromise = retryPromise;
          }
          persisted = await retryPromise;
        }
        if (!persisted) {
          if (clearEntry) {
            clearEntry.failed = true;
            clearEntry.persistPromise = null;
          }
          return 'retryable_handoff';
        }
        if (options?.handoffStop != null) {
          const settledSaved = await markLiveStopSettled(
            options.handoffStop,
            options.handoffEpoch ?? detachedEpochRef.current
          );
          if (!settledSaved) {
            if (clearEntry) {
              clearEntry.failed = true;
              clearEntry.persistPromise = null;
            }
            return 'retryable_handoff';
          }
        }
        if (
          handoffKey != null &&
          clearEntry &&
          pendingClearHandoffsRef.current.get(handoffKey) === clearEntry
        ) {
          pendingClearHandoffsRef.current.delete(handoffKey);
        }
        if (
          isSameLiveRun(initialLive) &&
          hasMatchingPendingPostStampFinish(initialLive)
        ) {
          await settleEfforts();
        }
        return 'settled';
      }
      const registerAndClearLiveWorkout = (
        liveSnapshot: ReturnType<typeof useActiveWorkoutStore.getState>
      ): {
        clearHandoffKey: string | null;
        clearHandoffEntry: PendingClearHandoff | null;
        persistPromise: Promise<boolean>;
      } => {
        // Register the clear handoff BEFORE clearing the live store so a
        // redelivery of this unacknowledged stop joins the persistence barrier
        // instead of routing into detached sync and acking early.
        const registeredHandoffKey = options?.handoffStop
          ? clearHandoffKey(
              options.handoffStop.ownerId,
              options.handoffStop.sessionId,
              options.handoffStop.opId
            )
          : null;
        const registeredHandoffEntry: PendingClearHandoff | null =
          registeredHandoffKey != null && options?.handoffStop != null
            ? {
                epoch: options.handoffEpoch ?? detachedEpochRef.current,
                op: options.handoffStop,
                liveRunKey: activeWorkoutRunKey(liveSnapshot),
                persistPromise: null,
                failed: false,
              }
            : null;
        if (registeredHandoffKey != null && registeredHandoffEntry != null) {
          pendingClearHandoffsRef.current.set(
            registeredHandoffKey,
            registeredHandoffEntry
          );
        }
        useActiveWorkoutStore.getState().clearWorkout(
          options?.handoffStop != null
            ? {
                settledWatchStop: {
                  ownerId: options.handoffStop.ownerId,
                  sessionId: options.handoffStop.sessionId,
                  stopOpId: options.handoffStop.opId,
                },
              }
            : undefined
        );
        const persistPromise = persistActiveWorkoutStoreNow({
          retryIfDirty: false,
        });
        if (registeredHandoffEntry != null) {
          registeredHandoffEntry.persistPromise = persistPromise;
        }
        return {
          clearHandoffKey: registeredHandoffKey,
          clearHandoffEntry: registeredHandoffEntry,
          persistPromise,
        };
      };
      const finishClearedHandoff = async (
        clearKey: string | null,
        clearEntry: PendingClearHandoff | null,
        persistPromise: Promise<boolean>,
        failureLog: string
      ): Promise<'settled' | 'retryable_handoff'> => {
        const persisted = await persistPromise;
        if (!persisted) {
          if (clearEntry != null) {
            clearEntry.failed = true;
            clearEntry.persistPromise = null;
          }
          addLog(failureLog, 'WARNING');
          return 'retryable_handoff';
        }
        if (options?.handoffStop != null) {
          const settledSaved = await markLiveStopSettled(
            options.handoffStop,
            options.handoffEpoch ?? detachedEpochRef.current
          );
          if (!settledSaved) {
            if (clearEntry != null) {
              clearEntry.failed = true;
              clearEntry.persistPromise = null;
            }
            return 'retryable_handoff';
          }
        }
        if (
          clearKey != null &&
          clearEntry != null &&
          pendingClearHandoffsRef.current.get(clearKey) === clearEntry
        ) {
          pendingClearHandoffsRef.current.delete(clearKey);
        }
        return 'settled';
      };
      await flushHeartRate({ respectEntryBackoff: false });
      const state = useActiveWorkoutStore.getState();
      if (!isSameLiveRun(state)) {
        // Already ended on the phone (the usual race), or a stop queued for a
        // workout run that has since been replaced.
        addLog(
          `Watch workout-stop ignored: session ${payload.sessionId} is not the live one`,
          'DEBUG'
        );
        return 'not_live';
      }
      const isConfirmedRetry = payload.conflictRetryConfirmed === true;
      const reviewedRev =
        payload.expectedRevision != null &&
        Number.isInteger(payload.expectedRevision) &&
        payload.expectedRevision > 0
          ? resolveWatchRevisionChain(
              payload.sessionId,
              payload.expectedRevision
            )
          : undefined;
      const buildLiveConflictSnapshot = (
        liveState: ReturnType<typeof useActiveWorkoutStore.getState>
      ): PresetSessionResponse | null => {
        if (!liveState.session) return null;
        return {
          ...liveState.session,
          exercises: liveState.session.exercises.map((ex) => ({
            ...ex,
            sets: ex.sets.map((s) => {
              const completedMs = liveState.completedSetIds[String(s.id)];
              return {
                ...s,
                completed_at:
                  completedMs != null
                    ? new Date(completedMs).toISOString()
                    : null,
              };
            }),
          })),
        };
      };
      let authoritativeStampRev: number | undefined;
      let alreadyFinishedOnServer = false;
      let alreadyFinishedAt: string | null = null;
      let preCheckServerSnapshot: PresetSessionResponse | null = null;
      type InMemoryConfirmedStamp = NonNullable<
        ReturnType<typeof confirmedStampAwaitingConfigRef.current.get>
      >;
      type PendingConfirmedStamp =
        | { source: 'memory'; entry: InMemoryConfirmedStamp }
        | { source: 'persisted'; handoff: ConfirmedWatchStampHandoff };
      type DeferredStampVerifyOutcome =
        | {
            status: 'completed';
            celebration: WorkoutCelebration | null;
            persistPromise: Promise<boolean>;
            clearHandoffKey: string | null;
            clearHandoffEntry: PendingClearHandoff | null;
          }
        | { status: 'deferred_with_edits'; persistPromise: Promise<boolean> }
        | { status: 'stamped_not_live' }
        | { status: 'not_live' }
        | { status: 'unavailable' };
      const incomingStopOwnerId =
        options?.handoffStop?.ownerId ??
        (payload.ownerId?.trim() || ownerRef.current || null);
      const incomingStopOpId =
        options?.handoffStop?.opId ?? (payload.clientId?.trim() || null);
      const getMatchingPendingConfirmedStamp = (
        liveState: ReturnType<typeof useActiveWorkoutStore.getState>
      ): PendingConfirmedStamp | null => {
        const entry = confirmedStampAwaitingConfigRef.current.get(
          payload.sessionId
        );
        if (entry != null) {
          if (entry.runKey !== activeWorkoutRunKey(liveState)) {
            confirmedStampAwaitingConfigRef.current.delete(payload.sessionId);
            return null;
          }
          return { source: 'memory', entry };
        }
        if (!hasMatchingConfirmedWatchStampHandoff(liveState)) {
          return null;
        }
        const handoff = liveState.confirmedWatchStampHandoff;
        if (handoff == null) return null;
        if (handoff.ownerId != null) {
          if (
            incomingStopOwnerId == null ||
            incomingStopOwnerId !== handoff.ownerId
          ) {
            return null;
          }
        } else if (incomingStopOwnerId != null) {
          return null;
        }
        if (handoff.stopOpId != null) {
          if (
            incomingStopOpId == null ||
            incomingStopOpId !== handoff.stopOpId
          ) {
            return null;
          }
        }
        if (reviewedRev != null && handoff.fromRevision != null) {
          const revMatches =
            reviewedRev === handoff.fromRevision ||
            (handoff.stampedRevision != null &&
              reviewedRev === handoff.stampedRevision);
          if (!revMatches) {
            return null;
          }
        }
        return { source: 'persisted', handoff };
      };
      const sameConfirmedStampHandoffIdentity = (
        a: ConfirmedWatchStampHandoff | null | undefined,
        b: ConfirmedWatchStampHandoff
      ): boolean =>
        a != null &&
        a.sessionId === b.sessionId &&
        (a.runId ?? null) === (b.runId ?? null) &&
        (a.ownerId ?? null) === (b.ownerId ?? null) &&
        (a.stopOpId ?? null) === (b.stopOpId ?? null) &&
        (a.fromRevision ?? null) === (b.fromRevision ?? null) &&
        (a.stampedRevision ?? null) === (b.stampedRevision ?? null);
      const clearMatchingPersistedConfirmedStamp = (): void => {
        const cur = useActiveWorkoutStore.getState();
        if (hasMatchingConfirmedWatchStampHandoff(cur)) {
          useActiveWorkoutStore.setState({ confirmedWatchStampHandoff: null });
        }
      };
      const runDeferredConfirmedStampVerifyInLock = async (
        pendingConfirmedStamp: PendingConfirmedStamp,
        verifyEpoch: number
      ): Promise<DeferredStampVerifyOutcome> => {
        let confirmedFinishedAt: string | null;
        if (pendingConfirmedStamp.source === 'memory') {
          const entry = pendingConfirmedStamp.entry;
          if (accountGeneration() !== entry.accountGen) {
            confirmedStampAwaitingConfigRef.current.delete(payload.sessionId);
            clearMatchingPersistedConfirmedStamp();
            return { status: 'not_live' };
          }
          if (
            confirmedStampAwaitingConfigRef.current.get(payload.sessionId) !==
            entry
          ) {
            const curLive = useActiveWorkoutStore.getState();
            if (
              isSameLiveRun(curLive) &&
              hasMatchingPendingPostStampFinish(curLive)
            ) {
              return {
                status: 'deferred_with_edits',
                persistPromise: persistActiveWorkoutStoreNow({
                  retryIfDirty: false,
                }),
              };
            }
            return { status: 'not_live' };
          }
          if (detachedEpochRef.current !== verifyEpoch) {
            return { status: 'unavailable' };
          }
          if (entry.expectedOwnerId) {
            const rechecked = await resolvePinnedServerConfig(
              entry.expectedOwnerId
            );
            if (accountGeneration() !== entry.accountGen) {
              confirmedStampAwaitingConfigRef.current.delete(payload.sessionId);
              clearMatchingPersistedConfirmedStamp();
              return { status: 'not_live' };
            }
            if (
              confirmedStampAwaitingConfigRef.current.get(payload.sessionId) !==
              entry
            ) {
              const curLive = useActiveWorkoutStore.getState();
              if (
                isSameLiveRun(curLive) &&
                hasMatchingPendingPostStampFinish(curLive)
              ) {
                return {
                  status: 'deferred_with_edits',
                  persistPromise: persistActiveWorkoutStoreNow({
                    retryIfDirty: false,
                  }),
                };
              }
              return { status: 'not_live' };
            }
            if (detachedEpochRef.current !== verifyEpoch) {
              return { status: 'unavailable' };
            }
            if (rechecked.status === 'mismatch') {
              confirmedStampAwaitingConfigRef.current.delete(payload.sessionId);
              clearMatchingPersistedConfirmedStamp();
              return { status: 'not_live' };
            }
            if (rechecked.status === 'unavailable') {
              return { status: 'unavailable' };
            }
            if (
              entry.expectedConfig != null &&
              !samePinnedServerConfig(rechecked.config, entry.expectedConfig)
            ) {
              confirmedStampAwaitingConfigRef.current.delete(payload.sessionId);
              clearMatchingPersistedConfirmedStamp();
              return { status: 'not_live' };
            }
          }
          confirmedFinishedAt = entry.finishedAt;
        } else {
          const handoff = pendingConfirmedStamp.handoff;
          const verifyAccountGen = accountGeneration();
          const preLockLive = useActiveWorkoutStore.getState();
          if (
            isSameLiveRun(preLockLive) &&
            hasMatchingPendingPostStampFinish(preLockLive)
          ) {
            return {
              status: 'deferred_with_edits',
              persistPromise: persistActiveWorkoutStoreNow({
                retryIfDirty: false,
              }),
            };
          }
          if (
            !isSameLiveRun(preLockLive) ||
            !hasMatchingConfirmedWatchStampHandoff(preLockLive) ||
            !sameConfirmedStampHandoffIdentity(
              preLockLive.confirmedWatchStampHandoff,
              handoff
            )
          ) {
            return { status: 'not_live' };
          }
          if (detachedEpochRef.current !== verifyEpoch) {
            return { status: 'unavailable' };
          }
          if (handoff.ownerId != null) {
            const rechecked = await resolvePinnedServerConfig(handoff.ownerId);
            if (accountGeneration() !== verifyAccountGen) {
              return { status: 'not_live' };
            }
            if (detachedEpochRef.current !== verifyEpoch) {
              return { status: 'unavailable' };
            }
            if (rechecked.status === 'mismatch') {
              return { status: 'not_live' };
            }
            if (rechecked.status === 'unavailable') {
              return { status: 'unavailable' };
            }
          } else {
            try {
              const activeId = await getActiveServerConfigId();
              if (accountGeneration() !== verifyAccountGen) {
                return { status: 'not_live' };
              }
              if (detachedEpochRef.current !== verifyEpoch) {
                return { status: 'unavailable' };
              }
              if (activeId != null) {
                return { status: 'not_live' };
              }
            } catch {
              return { status: 'unavailable' };
            }
          }
          const postVerifyLive = useActiveWorkoutStore.getState();
          if (
            isSameLiveRun(postVerifyLive) &&
            hasMatchingPendingPostStampFinish(postVerifyLive)
          ) {
            return {
              status: 'deferred_with_edits',
              persistPromise: persistActiveWorkoutStoreNow({
                retryIfDirty: false,
              }),
            };
          }
          if (
            !isSameLiveRun(postVerifyLive) ||
            !hasMatchingConfirmedWatchStampHandoff(postVerifyLive) ||
            !sameConfirmedStampHandoffIdentity(
              postVerifyLive.confirmedWatchStampHandoff,
              handoff
            )
          ) {
            return { status: 'not_live' };
          }
          confirmedFinishedAt = handoff.finishedAt;
        }
        confirmedStampAwaitingConfigRef.current.delete(payload.sessionId);
        const verifiedLive = useActiveWorkoutStore.getState();
        if (!isSameLiveRun(verifiedLive)) {
          return { status: 'stamped_not_live' };
        }
        const verifiedEntryDate = entryDateOf(verifiedLive.session);
        if (verifiedEntryDate != null) {
          invalidateExerciseCache(queryClient, verifiedEntryDate);
        }
        if (verifiedLive.hasUnsavedChanges) {
          if (verifiedLive.session != null) {
            useActiveWorkoutStore.setState({
              pendingWatchPostStampFinish: {
                sessionId: payload.sessionId,
                runId: verifiedLive.runId,
                startedAt: verifiedLive.startedAt,
                finishedAt: confirmedFinishedAt,
              },
              confirmedWatchStampHandoff: null,
            });
            const persistPromise = persistActiveWorkoutStoreNow({
              retryIfDirty: false,
            });
            return { status: 'deferred_with_edits', persistPromise };
          }
          return {
            status: 'deferred_with_edits',
            persistPromise: Promise.resolve(true),
          };
        }
        const finishedAtMs =
          parseFinishedAtMs(confirmedFinishedAt) ??
          parseFinishedAtMs(verifiedLive.session?.finished_at);
        const celebration = buildWorkoutCelebration(verifiedLive, finishedAtMs);
        watchStoppedSessionsRef.current.add(payload.sessionId);
        const {
          clearHandoffKey: registeredHandoffKey,
          clearHandoffEntry: registeredHandoffEntry,
          persistPromise,
        } = registerAndClearLiveWorkout(verifiedLive);
        clearWatchSaveConflictState(payload.sessionId);
        return {
          status: 'completed',
          celebration,
          persistPromise,
          clearHandoffKey: registeredHandoffKey,
          clearHandoffEntry: registeredHandoffEntry,
        };
      };
      const finalizeDeferredStampVerifyOutcome = async (
        deferredOutcome: DeferredStampVerifyOutcome
      ): Promise<
        | 'settled'
        | 'not_live'
        | 'retryable'
        | 'retryable_handoff'
        | { status: 'conflict'; latestSession: PresetSessionResponse }
      > => {
        if (deferredOutcome.status === 'not_live') {
          return 'not_live';
        }
        if (deferredOutcome.status === 'unavailable') {
          return 'retryable';
        }
        if (deferredOutcome.status === 'stamped_not_live') {
          await settleEfforts();
          return 'settled';
        }
        if (deferredOutcome.status === 'deferred_with_edits') {
          const persisted = await deferredOutcome.persistPromise;
          if (!persisted) {
            return 'retryable_handoff';
          }
          if (options?.handoffStop != null) {
            const settledSaved = await markLiveStopSettled(
              options.handoffStop,
              options.handoffEpoch ?? detachedEpochRef.current
            );
            if (!settledSaved) {
              return 'retryable_handoff';
            }
          }
          await settleEfforts();
          return 'settled';
        }
        onWatchFinishedRef.current?.(
          deferredOutcome.celebration,
          payload.sessionId
        );
        await settleEfforts();
        return finishClearedHandoff(
          deferredOutcome.clearHandoffKey,
          deferredOutcome.clearHandoffEntry,
          deferredOutcome.persistPromise,
          `Watch workout-stop verified confirmed stamp for session ${payload.sessionId} but durable persistence of workout clear failed; retaining pending stop for local handoff retry`
        );
      };
      const pendingConfirmedStamp = getMatchingPendingConfirmedStamp(state);
      if (pendingConfirmedStamp != null) {
        const verifyEpoch = options?.handoffEpoch ?? detachedEpochRef.current;
        const deferredOutcome =
          await runSerializedActiveWorkoutSave<DeferredStampVerifyOutcome>(() =>
            runDeferredConfirmedStampVerifyInLock(
              pendingConfirmedStamp,
              verifyEpoch
            )
          );
        return finalizeDeferredStampVerifyOutcome(deferredOutcome);
      }
      if (isConfirmedRetry) {
        const rawLocalRev =
          state.session?.revision != null
            ? Number(state.session.revision)
            : undefined;
        const localRev =
          rawLocalRev != null &&
          Number.isInteger(rawLocalRev) &&
          rawLocalRev > 0
            ? rawLocalRev
            : undefined;
        let fetchedForCheck: PresetSessionResponse | null = null;
        if (
          localRev == null ||
          (reviewedRev != null && localRev < reviewedRev)
        ) {
          try {
            fetchedForCheck = await getWorkout(payload.sessionId);
            preCheckServerSnapshot = fetchedForCheck;
          } catch {
            return 'retryable';
          }
          if (!isSameLiveRun(useActiveWorkoutStore.getState())) {
            return 'not_live';
          }
        }
        const currentLive = useActiveWorkoutStore.getState();
        const postCheckPendingStamp =
          getMatchingPendingConfirmedStamp(currentLive);
        if (postCheckPendingStamp != null) {
          const verifyEpoch = options?.handoffEpoch ?? detachedEpochRef.current;
          const deferredOutcome =
            await runSerializedActiveWorkoutSave<DeferredStampVerifyOutcome>(
              () =>
                runDeferredConfirmedStampVerifyInLock(
                  postCheckPendingStamp,
                  verifyEpoch
                )
            );
          return finalizeDeferredStampVerifyOutcome(deferredOutcome);
        }
        const rawServerRev =
          fetchedForCheck?.revision != null
            ? Number(fetchedForCheck.revision)
            : undefined;
        const serverRev =
          rawServerRev != null &&
          Number.isInteger(rawServerRev) &&
          rawServerRev > 0
            ? rawServerRev
            : undefined;
        if (fetchedForCheck?.finished_at != null) {
          if (!currentLive.hasUnsavedChanges) {
            alreadyFinishedOnServer = true;
            alreadyFinishedAt = fetchedForCheck.finished_at;
          } else {
            return { status: 'conflict', latestSession: fetchedForCheck };
          }
        }
        if (!alreadyFinishedOnServer) {
          const effectiveRev = fetchedForCheck != null ? serverRev : localRev;
          const revisionMismatch =
            effectiveRev != null
              ? reviewedRev == null || effectiveRev !== reviewedRev
              : reviewedRev != null;
          const unreviewedLocalEdits =
            currentLive.hasUnsavedChanges &&
            options?.allowDirtyLiveSave !== true;
          if (revisionMismatch) {
            // Preserve the fresher fetched server snapshot rather than letting
            // a stale or revisionless live cache replace it.
            const snapshot =
              fetchedForCheck ?? buildLiveConflictSnapshot(currentLive);
            if (snapshot) {
              return { status: 'conflict', latestSession: snapshot };
            }
            return 'retryable';
          }
          if (unreviewedLocalEdits) {
            const liveSnapshot = buildLiveConflictSnapshot(currentLive);
            const snapshot =
              liveSnapshot && fetchedForCheck
                ? {
                    ...liveSnapshot,
                    revision: serverRev ?? liveSnapshot.revision,
                  }
                : (liveSnapshot ?? fetchedForCheck);
            if (snapshot) {
              return { status: 'conflict', latestSession: snapshot };
            }
            return 'retryable';
          }
          if (serverRev != null && serverRev === reviewedRev) {
            authoritativeStampRev = serverRev;
          }
        }
      }
      // Finishing from the wrist with no server (#1983): the workout, with
      // its finish time, goes to the upload queue and the phone's live
      // workout ends, as the phone's own Finish does. False when the server
      // is reachable (the failure is then a real one) or the queue could not
      // take it, and the workout stays open as before.
      const finishOffline = async (): Promise<boolean> => {
        const neverReachedServer =
          useActiveWorkoutStore.getState().pendingCreate != null;
        if (!neverReachedServer && (await checkServerConnection())) {
          return false;
        }
        if (!isSameLiveRun(useActiveWorkoutStore.getState())) {
          return false;
        }
        const finishedAtIso = new Date().toISOString();
        const queued = await queueActiveWorkoutForUpload({
          finishedAt: finishedAtIso,
        });
        if (queued == null) return false;
        if (!isSameLiveRun(useActiveWorkoutStore.getState())) {
          return false;
        }
        const celebration = buildWorkoutCelebration(
          useActiveWorkoutStore.getState(),
          parseFinishedAtMs(finishedAtIso)
        );
        useActiveWorkoutStore.getState().clearWorkout();
        onWatchFinishedRef.current?.(celebration, payload.sessionId);
        await settleEfforts();
        return true;
      };
      if (alreadyFinishedOnServer) {
        const entryDate = entryDateOf(useActiveWorkoutStore.getState().session);
        if (entryDate != null) {
          invalidateExerciseCache(queryClient, entryDate);
        }
        const liveForCelebration = useActiveWorkoutStore.getState();
        if (!isSameLiveRun(liveForCelebration)) {
          return 'not_live';
        }
        const celebration = buildWorkoutCelebration(
          liveForCelebration,
          parseFinishedAtMs(alreadyFinishedAt) ??
            parseFinishedAtMs(liveForCelebration.session?.finished_at)
        );
        watchStoppedSessionsRef.current.add(payload.sessionId);
        const {
          clearHandoffKey: clearKey,
          clearHandoffEntry: clearEntry,
          persistPromise,
        } = registerAndClearLiveWorkout(liveForCelebration);
        clearWatchSaveConflictState(payload.sessionId);
        onWatchFinishedRef.current?.(celebration, payload.sessionId);
        await settleEfforts();
        return finishClearedHandoff(
          clearKey,
          clearEntry,
          persistPromise,
          `Watch workout-stop found session ${payload.sessionId} already finished on server but durable persistence of workout clear failed; retaining pending stop for local handoff retry`
        );
      }
      // Finishing on the watch ends the phone's live session too, the same
      // way the phone's own Finish does: flush any dirty sets, snapshot the
      // completion screen's params before the store empties, then clear.
      // Confirmed stop retries with dirty edits on an already-created session
      // must guard that save PUT with the reviewed revision (even when
      // offlineBaseRevision is null) so a newer server edit returns 409 into
      // conflict review rather than being silently overwritten.
      const preSaveCheck = useActiveWorkoutStore.getState();
      let outcome: 'clean' | 'saved' | 'failed';
      let validatedFinishConfig: ServerConfig | undefined;
      let validatedFinishOwnerId: string | null = null;
      let validatedFinishAccountGen: number | null = null;
      if (isConfirmedRetry && preSaveCheck.pendingCreate == null) {
        type SerializedGuardedSaveOutcome =
          | { status: 'clean' }
          | { status: 'saved'; savedRev?: number }
          | { status: 'failed' }
          | { status: 'retryable' }
          | { status: 'not_live' }
          | {
              status: 'deferred_stamp_verify';
              outcome: DeferredStampVerifyOutcome;
            }
          | { status: 'conflict'; latestSession: PresetSessionResponse };
        const serializedResult =
          await runSerializedActiveWorkoutSave<SerializedGuardedSaveOutcome>(
            async () => {
              const preSaveLive = useActiveWorkoutStore.getState();
              if (!isSameLiveRun(preSaveLive)) {
                return { status: 'not_live' };
              }
              const queuedConfirmedStamp =
                getMatchingPendingConfirmedStamp(preSaveLive);
              if (queuedConfirmedStamp != null) {
                return {
                  status: 'deferred_stamp_verify',
                  outcome: await runDeferredConfirmedStampVerifyInLock(
                    queuedConfirmedStamp,
                    options?.handoffEpoch ?? detachedEpochRef.current
                  ),
                };
              }
              if (!preSaveLive.hasUnsavedChanges) {
                return { status: 'clean' };
              }
              if (options?.allowDirtyLiveSave !== true) {
                const liveSnapshot = buildLiveConflictSnapshot(preSaveLive);
                if (liveSnapshot) {
                  const snapRev = parsePositiveRev(liveSnapshot.revision);
                  const effectiveSnapRev =
                    authoritativeStampRev != null &&
                    (snapRev == null || snapRev < authoritativeStampRev)
                      ? authoritativeStampRev
                      : liveSnapshot.revision;
                  return {
                    status: 'conflict',
                    latestSession: {
                      ...liveSnapshot,
                      revision: effectiveSnapRev,
                    },
                  };
                }
                return { status: 'retryable' };
              }
              if (
                preSaveLive.session != null &&
                preSaveLive.session.exercises.length === 0
              ) {
                return { status: 'clean' };
              }
              const rawLocalBaseRev =
                preSaveLive.offlineBaseRevision ??
                preSaveLive.session?.revision;
              const parsedLocalBaseRev =
                rawLocalBaseRev != null ? Number(rawLocalBaseRev) : undefined;
              const localBaseRev =
                parsedLocalBaseRev != null &&
                Number.isInteger(parsedLocalBaseRev) &&
                parsedLocalBaseRev > 0
                  ? parsedLocalBaseRev
                  : undefined;
              const guardedSaveRev = authoritativeStampRev ?? reviewedRev;
              const runKey = activeWorkoutRunKey(preSaveLive);
              const sentRevision = preSaveLive.sessionRevision;
              const sentEntryIds =
                preSaveLive.session?.exercises.map((e) => e.id) ?? [];
              const sentSetIds =
                preSaveLive.session?.exercises.map((e) =>
                  e.sets.map((s) => String(s.id))
                ) ?? [];
              const sentEntrySwapGenerations: Record<string, number> = {
                ...(preSaveLive.exerciseSwapGenerations ?? {}),
              };
              const priorMeta = {
                notes: preSaveLive.session?.notes ?? null,
                description: preSaveLive.session?.description ?? null,
                entry_date: preSaveLive.session?.entry_date ?? undefined,
                finished_at: preSaveLive.session?.finished_at ?? null,
                activity_details: preSaveLive.session?.activity_details ?? [],
              };
              const updateBody =
                preSaveLive.session != null
                  ? buildActiveWorkoutUpdateBody({
                      ...preSaveLive,
                      session: preSaveLive.session,
                    })
                  : null;
              const hasWodScoreEditsSinceSnapshot = (
                before: ReturnType<typeof useActiveWorkoutStore.getState>,
                after: ReturnType<typeof useActiveWorkoutStore.getState>
              ): boolean =>
                before.workoutFormat !== after.workoutFormat ||
                before.intervalRoundsCompleted !==
                  after.intervalRoundsCompleted ||
                before.intervalRepsCompleted !== after.intervalRepsCompleted ||
                before.intervalStatus !== after.intervalStatus ||
                before.intervalScalingNotes !== after.intervalScalingNotes;
              const getMaxKnownLiveRev = (
                state: ReturnType<typeof useActiveWorkoutStore.getState>
              ): number | null => {
                const knownLiveRevs = [
                  parsePositiveRev(state.session?.revision),
                  parsePositiveRev(state.acknowledgedServerRevision),
                  parsePositiveRev(state.offlineBaseRevision),
                ].filter((r): r is number => r != null);
                return knownLiveRevs.length > 0
                  ? Math.max(...knownLiveRevs)
                  : null;
              };
              const applyRecoveredGuardedCommit = (
                recoveredServerCopy: PresetSessionResponse,
                recovered: NonNullable<
                  ReturnType<typeof matchUnacknowledgedAutosaveAttempt>
                >
              ): SerializedGuardedSaveOutcome => {
                const validRecoveredRev = parsePositiveRev(
                  recoveredServerCopy.revision
                );
                const afterRecover = useActiveWorkoutStore.getState();
                if (!isSameLiveRun(afterRecover)) {
                  return { status: 'not_live' };
                }
                const maxKnownLiveRev = getMaxKnownLiveRev(afterRecover);
                if (
                  validRecoveredRev == null ||
                  (maxKnownLiveRev != null &&
                    validRecoveredRev < maxKnownLiveRev)
                ) {
                  // A newer save already advanced this live run beyond the
                  // recovered snapshot: never regress revisions backwards.
                  return { status: 'retryable' };
                }
                if (
                  authoritativeStampRev == null ||
                  validRecoveredRev > authoritativeStampRev
                ) {
                  authoritativeStampRev = validRecoveredRev;
                }
                const attemptSentEntryIds =
                  recovered.matchedAttempt.sentEntryIds;
                const attemptSentSetIds = recovered.matchedAttempt.sentSetIds;
                const sameSentEntryAndSetIds =
                  sentEntryIds.length === attemptSentEntryIds.length &&
                  sentEntryIds.every(
                    (entryId, idx) => entryId === attemptSentEntryIds[idx]
                  ) &&
                  sentSetIds.length === attemptSentSetIds.length &&
                  sentSetIds.every(
                    (ids, idx) =>
                      ids.length === attemptSentSetIds[idx]!.length &&
                      ids.every(
                        (setId, setIdx) =>
                          setId === attemptSentSetIds[idx]![setIdx]
                      )
                  );
                const swappedVsAttempt = collectSwappedEntryIds(
                  afterRecover.session,
                  recoveredServerCopy,
                  afterRecover.exerciseSwapGenerations,
                  recovered.matchedAttempt.sentEntrySwapGenerations
                );
                const liveUpdateBody =
                  afterRecover.session != null
                    ? buildActiveWorkoutUpdateBody({
                        ...afterRecover,
                        session: afterRecover.session,
                      })
                    : null;
                const livePriorMeta = {
                  notes: afterRecover.session?.notes ?? null,
                  description: afterRecover.session?.description ?? null,
                  entry_date: afterRecover.session?.entry_date ?? undefined,
                  finished_at: afterRecover.session?.finished_at ?? null,
                  activity_details:
                    afterRecover.session?.activity_details ?? [],
                };
                const matchesCurrentEditsCleanly =
                  sameSentEntryAndSetIds &&
                  swappedVsAttempt.size === 0 &&
                  liveUpdateBody != null &&
                  afterRecover.sessionRevision === sentRevision &&
                  !hasWodScoreEditsSinceSnapshot(preSaveLive, afterRecover) &&
                  updatePayloadMatchesAttemptAtInputPrecision(
                    liveUpdateBody,
                    livePriorMeta,
                    recovered.matchedAttempt.body,
                    recovered.matchedAttempt.priorMeta
                  ) &&
                  serverSessionStrictlyMatchesPayload(
                    recoveredServerCopy,
                    liveUpdateBody,
                    livePriorMeta,
                    { ignoreWodElapsedSeconds: true }
                  );
                if (matchesCurrentEditsCleanly) {
                  afterRecover.applyServerSession(
                    recoveredServerCopy,
                    sentRevision,
                    sentEntryIds,
                    sentSetIds,
                    sentEntrySwapGenerations
                  );
                  syncExerciseSessionInCache(queryClient, recoveredServerCopy);
                  const postClean = useActiveWorkoutStore.getState();
                  if (
                    isSameLiveRun(postClean) &&
                    !postClean.hasUnsavedChanges
                  ) {
                    const shouldClearOfflineBase =
                      postClean.offlineBaseRevision != null;
                    const shouldAdvanceAckRev =
                      postClean.acknowledgedServerRevision == null ||
                      postClean.acknowledgedServerRevision < validRecoveredRev;
                    const shouldClearPendingAttempts =
                      Array.isArray(postClean.pendingAutosaveAttempts) &&
                      postClean.pendingAutosaveAttempts.length > 0;
                    const shouldClearWatchConflict =
                      postClean.watchSaveConflictBaseRevision != null;
                    if (
                      shouldClearOfflineBase ||
                      shouldAdvanceAckRev ||
                      shouldClearPendingAttempts ||
                      shouldClearWatchConflict
                    ) {
                      useActiveWorkoutStore.setState({
                        ...(shouldClearOfflineBase
                          ? { offlineBaseRevision: null }
                          : {}),
                        ...(shouldAdvanceAckRev
                          ? { acknowledgedServerRevision: validRecoveredRev }
                          : {}),
                        ...(shouldClearPendingAttempts
                          ? { pendingAutosaveAttempts: [] }
                          : {}),
                        ...(shouldClearWatchConflict
                          ? { watchSaveConflictBaseRevision: null }
                          : {}),
                      });
                    }
                    clearWatchSaveConflictState(payload.sessionId);
                    const recoveredEntryDate =
                      entryDateOf(recoveredServerCopy) ??
                      entryDateOf(postClean.session);
                    if (recoveredEntryDate != null) {
                      invalidateExerciseCache(queryClient, recoveredEntryDate);
                    }
                    if (options?.allowDirtyLiveSave === true) {
                      options.onSavedRevision?.(validRecoveredRev);
                    }
                    return { status: 'saved', savedRev: validRecoveredRev };
                  }
                }
                const postDirty = useActiveWorkoutStore.getState();
                if (!isSameLiveRun(postDirty)) {
                  return { status: 'not_live' };
                }
                const swappedEntryIds =
                  recovered.verifiedSetIdMap.size > 0
                    ? collectSwappedEntryIds(
                        postDirty.session,
                        recoveredServerCopy,
                        postDirty.exerciseSwapGenerations,
                        recovered.matchedAttempt.sentEntrySwapGenerations
                      )
                    : undefined;
                if (typeof postDirty.adoptVerifiedServerSetIds === 'function') {
                  postDirty.adoptVerifiedServerSetIds(
                    payload.sessionId,
                    runKey,
                    recovered.verifiedSetIdMap,
                    {
                      nextOfflineBaseRevision: validRecoveredRev,
                      nextAcknowledgedServerRevision: validRecoveredRev,
                      nextSessionRevision: validRecoveredRev,
                      nextWatchSaveConflictBaseRevision: null,
                      clearPendingAutosaveAttempts: true,
                      ...(swappedEntryIds && swappedEntryIds.size > 0
                        ? { swappedEntryIds }
                        : {}),
                    }
                  );
                } else {
                  useActiveWorkoutStore.setState({
                    ...(postDirty.session != null
                      ? {
                          session: {
                            ...postDirty.session,
                            revision: validRecoveredRev,
                          },
                        }
                      : {}),
                    offlineBaseRevision: validRecoveredRev,
                    acknowledgedServerRevision:
                      postDirty.acknowledgedServerRevision != null &&
                      postDirty.acknowledgedServerRevision > validRecoveredRev
                        ? postDirty.acknowledgedServerRevision
                        : validRecoveredRev,
                    watchSaveConflictBaseRevision: null,
                    pendingAutosaveAttempts: [],
                  });
                }
                clearWatchSaveConflictState(payload.sessionId);
                syncExerciseSessionInCache(queryClient, recoveredServerCopy);
                const recoveredEntryDate =
                  entryDateOf(recoveredServerCopy) ??
                  entryDateOf(postDirty.session);
                if (recoveredEntryDate != null) {
                  invalidateExerciseCache(queryClient, recoveredEntryDate);
                }
                if (options?.allowDirtyLiveSave === true) {
                  options.onSavedRevision?.(validRecoveredRev);
                }
                return { status: 'retryable' };
              };
              const expectedGuardedOwnerId =
                payload.ownerId?.trim() || ownerRef.current || undefined;
              const guardedAccountGen = accountGeneration();
              let pinnedGuardedConfig: ServerConfig | undefined;
              let pinnedGuardedOwnerId: string | null = null;
              if (expectedGuardedOwnerId) {
                const resolvedConfig = await resolvePinnedServerConfig(
                  expectedGuardedOwnerId
                );
                if (
                  resolvedConfig.status === 'mismatch' ||
                  accountGeneration() !== guardedAccountGen
                ) {
                  return { status: 'not_live' };
                }
                if (resolvedConfig.status === 'unavailable') {
                  return { status: 'retryable' };
                }
                pinnedGuardedConfig = resolvedConfig.config;
                pinnedGuardedOwnerId = resolvedConfig.config.id;
              } else {
                try {
                  const activeConfig = await getActiveServerConfig();
                  if (accountGeneration() !== guardedAccountGen) {
                    return { status: 'not_live' };
                  }
                  if (activeConfig != null) {
                    pinnedGuardedConfig = activeConfig;
                    pinnedGuardedOwnerId = activeConfig.id;
                  } else {
                    const activeId = await getActiveServerConfigId();
                    if (accountGeneration() !== guardedAccountGen) {
                      return { status: 'not_live' };
                    }
                    if (activeId != null) {
                      return { status: 'retryable' };
                    }
                  }
                } catch {
                  return { status: 'retryable' };
                }
              }
              if (
                accountGeneration() !== guardedAccountGen ||
                !isSameLiveRun(useActiveWorkoutStore.getState())
              ) {
                return { status: 'not_live' };
              }
              validatedFinishConfig = pinnedGuardedConfig;
              validatedFinishOwnerId = pinnedGuardedOwnerId;
              validatedFinishAccountGen = guardedAccountGen;
              const verifyPinnedGuardedConfig = async (): Promise<
                'ok' | 'mismatch' | 'unavailable'
              > => {
                if (accountGeneration() !== guardedAccountGen) {
                  return 'mismatch';
                }
                if (
                  pinnedGuardedConfig == null &&
                  pinnedGuardedOwnerId == null
                ) {
                  try {
                    const activeId = await getActiveServerConfigId();
                    if (accountGeneration() !== guardedAccountGen) {
                      return 'mismatch';
                    }
                    return activeId == null ? 'ok' : 'mismatch';
                  } catch {
                    return 'unavailable';
                  }
                }
                const targetOwnerId =
                  pinnedGuardedConfig?.id ?? pinnedGuardedOwnerId!;
                const rechecked =
                  await resolvePinnedServerConfig(targetOwnerId);
                if (accountGeneration() !== guardedAccountGen) {
                  return 'mismatch';
                }
                if (rechecked.status === 'mismatch') {
                  return 'mismatch';
                }
                if (rechecked.status === 'unavailable') {
                  try {
                    const activeId = await getActiveServerConfigId();
                    if (accountGeneration() !== guardedAccountGen) {
                      return 'mismatch';
                    }
                    if (activeId != null && activeId !== targetOwnerId) {
                      return 'mismatch';
                    }
                  } catch {
                    return 'unavailable';
                  }
                  return 'unavailable';
                }
                if (
                  pinnedGuardedConfig != null &&
                  !samePinnedServerConfig(rechecked.config, pinnedGuardedConfig)
                ) {
                  return 'mismatch';
                }
                return 'ok';
              };
              const callGuardedGetWorkout =
                (): Promise<PresetSessionResponse> =>
                  pinnedGuardedConfig != null
                    ? getWorkout(payload.sessionId, pinnedGuardedConfig)
                    : getWorkout(payload.sessionId);
              const callGuardedUpdateWorkout = (
                body: UpdatePresetSessionRequest
              ): Promise<PresetSessionResponse> =>
                pinnedGuardedConfig != null
                  ? updateWorkout(payload.sessionId, body, pinnedGuardedConfig)
                  : updateWorkout(payload.sessionId, body);
              if (
                guardedSaveRev != null &&
                (localBaseRev == null || localBaseRev !== guardedSaveRev)
              ) {
                // If an earlier guarded watch/autosave PUT at `localBaseRev`
                // committed `guardedSaveRev` and lost its response, recover via
                // its persisted server receipt instead of refusing the finish.
                if (
                  localBaseRev != null &&
                  localBaseRev < guardedSaveRev &&
                  hasUnacknowledgedAutosaveAttempts(
                    payload.sessionId,
                    runKey,
                    localBaseRev
                  )
                ) {
                  let candidateCopy: PresetSessionResponse | null =
                    preCheckServerSnapshot != null &&
                    parsePositiveRev(preCheckServerSnapshot.revision) ===
                      guardedSaveRev
                      ? preCheckServerSnapshot
                      : null;
                  if (candidateCopy == null) {
                    try {
                      candidateCopy = await callGuardedGetWorkout();
                    } catch {
                      return { status: 'retryable' };
                    }
                    const configStatus = await verifyPinnedGuardedConfig();
                    if (configStatus === 'mismatch') {
                      return { status: 'not_live' };
                    }
                    if (configStatus === 'unavailable') {
                      return { status: 'retryable' };
                    }
                    if (!isSameLiveRun(useActiveWorkoutStore.getState())) {
                      return { status: 'not_live' };
                    }
                  }
                  const recovered = matchUnacknowledgedAutosaveAttempt(
                    candidateCopy,
                    payload.sessionId,
                    runKey,
                    localBaseRev,
                    { requireReceipt: true, requireSingleStep: true }
                  );
                  if (recovered != null) {
                    return applyRecoveredGuardedCommit(
                      candidateCopy,
                      recovered
                    );
                  }
                }
                // Local unsaved edits are based on an older (or unknown) revision
                // than the reviewed server revision: never overwrite the newer
                // server copy with a stale local body. Pin offlineBaseRevision so
                // phone autosave stays guarded too, and leave the workout open for
                // the wearer to resolve on the phone.
                if (
                  localBaseRev != null &&
                  preSaveLive.offlineBaseRevision == null
                ) {
                  useActiveWorkoutStore.setState({
                    offlineBaseRevision: localBaseRev,
                  });
                }
                Toast.show({
                  type: 'info',
                  text1: i18n.t('workout.saveError', {
                    defaultValue: 'Could not save your workout',
                  }),
                  text2: i18n.t('workout.failedChangesMessage', {
                    defaultValue:
                      'Some changes have not reached the server yet.',
                  }),
                });
                addLog(
                  `Watch finish kept the phone workout open: unsaved local edits are based on revision ${localBaseRev ?? 'unknown'}, not reviewed revision ${guardedSaveRev}`,
                  'WARNING'
                );
                return { status: 'not_live' };
              }
              if (
                guardedSaveRev == null ||
                preSaveLive.session == null ||
                updateBody == null
              ) {
                return { status: 'failed' };
              }
              const pinWatchConflictBaseline = (): void => {
                const conflictState = useActiveWorkoutStore.getState();
                if (isSameLiveRun(conflictState)) {
                  const currentLiveRev = parsePositiveRev(
                    conflictState.session?.revision
                  );
                  const phoneAlreadyAdvanced =
                    currentLiveRev != null && currentLiveRev > guardedSaveRev;
                  if (
                    conflictState.offlineBaseRevision == null &&
                    !phoneAlreadyAdvanced
                  ) {
                    useActiveWorkoutStore.setState({
                      offlineBaseRevision: guardedSaveRev,
                    });
                  }
                  const conflictPinRev =
                    conflictState.offlineBaseRevision != null
                      ? Number(conflictState.offlineBaseRevision)
                      : !phoneAlreadyAdvanced
                        ? guardedSaveRev
                        : undefined;
                  if (conflictPinRev != null) {
                    recordWatchSaveConflict(
                      payload.sessionId,
                      activeWorkoutRunKey(conflictState),
                      conflictPinRev
                    );
                  }
                }
              };
              if (
                hasUnacknowledgedAutosaveAttempts(
                  payload.sessionId,
                  runKey,
                  guardedSaveRev
                )
              ) {
                // Reconcile prior uncertain guarded PUT proof via GET before
                // issuing another PUT that could evict unresolved evidence.
                let reconciledCopy: PresetSessionResponse;
                try {
                  reconciledCopy = await callGuardedGetWorkout();
                } catch {
                  const retryState = useActiveWorkoutStore.getState();
                  if (isSameLiveRun(retryState)) {
                    const currentLiveRev = parsePositiveRev(
                      retryState.session?.revision
                    );
                    const phoneAlreadyAdvanced =
                      currentLiveRev != null && currentLiveRev > guardedSaveRev;
                    if (
                      retryState.offlineBaseRevision == null &&
                      !phoneAlreadyAdvanced
                    ) {
                      useActiveWorkoutStore.setState({
                        offlineBaseRevision: guardedSaveRev,
                      });
                    }
                  }
                  return { status: 'retryable' };
                }
                const postReconcileConfig = await verifyPinnedGuardedConfig();
                if (postReconcileConfig === 'mismatch') {
                  return { status: 'not_live' };
                }
                if (postReconcileConfig === 'unavailable') {
                  return { status: 'retryable' };
                }
                const postReconcile = useActiveWorkoutStore.getState();
                if (!isSameLiveRun(postReconcile)) {
                  return { status: 'not_live' };
                }
                const reconciledRev = parsePositiveRev(reconciledCopy.revision);
                if (reconciledRev == null) {
                  return { status: 'retryable' };
                }
                if (reconciledRev !== guardedSaveRev) {
                  const recovered = matchUnacknowledgedAutosaveAttempt(
                    reconciledCopy,
                    payload.sessionId,
                    runKey,
                    guardedSaveRev,
                    { requireReceipt: true, requireSingleStep: true }
                  );
                  if (recovered != null) {
                    return applyRecoveredGuardedCommit(
                      reconciledCopy,
                      recovered
                    );
                  }
                  pinWatchConflictBaseline();
                  return { status: 'conflict', latestSession: reconciledCopy };
                }
                const postReconcileMaxRev = getMaxKnownLiveRev(postReconcile);
                if (
                  postReconcileMaxRev != null &&
                  postReconcileMaxRev > guardedSaveRev
                ) {
                  return { status: 'retryable' };
                }
                if (
                  reconciledCopy.finished_at != null &&
                  preSaveLive.session.finished_at == null
                ) {
                  pinWatchConflictBaseline();
                  return { status: 'conflict', latestSession: reconciledCopy };
                }
              }
              const staged = await stageGuardedPutAttempt({
                sessionId: payload.sessionId,
                runKey,
                baseRevision: guardedSaveRev,
                body: updateBody,
                sentEntryIds,
                sentSetIds,
                sentEntrySwapGenerations,
                priorMeta,
              });
              if (staged == null) {
                addLog(
                  'Watch finish guarded save aborted: failed to persist guarded PUT recovery evidence',
                  'WARNING'
                );
                return { status: 'failed' };
              }
              const postStageConfig = await verifyPinnedGuardedConfig();
              if (postStageConfig !== 'ok') {
                dropGuardedPutAttempt(
                  payload.sessionId,
                  runKey,
                  staged.attemptId
                );
                return {
                  status:
                    postStageConfig === 'mismatch' ? 'not_live' : 'retryable',
                };
              }
              if (!isSameLiveRun(useActiveWorkoutStore.getState())) {
                dropGuardedPutAttempt(
                  payload.sessionId,
                  runKey,
                  staged.attemptId
                );
                return { status: 'not_live' };
              }
              try {
                const savedSession = await callGuardedUpdateWorkout({
                  ...staged.guardedBody,
                  revision: guardedSaveRev,
                });
                const postPutConfig = await verifyPinnedGuardedConfig();
                if (postPutConfig === 'mismatch') {
                  return { status: 'not_live' };
                }
                if (postPutConfig === 'unavailable') {
                  return { status: 'retryable' };
                }
                const validSavedRev =
                  parsePositiveRev(savedSession.revision) ?? undefined;
                const afterGuardedSave = useActiveWorkoutStore.getState();
                if (isSameLiveRun(afterGuardedSave)) {
                  const maxKnownLiveRev = getMaxKnownLiveRev(afterGuardedSave);
                  if (
                    validSavedRev != null &&
                    maxKnownLiveRev != null &&
                    validSavedRev < maxKnownLiveRev
                  ) {
                    // A newer save already advanced this live run beyond this
                    // response: drop only this staged attempt without
                    // regressing live revisions, cache, or `authoritativeStampRev`.
                    dropGuardedPutAttempt(
                      payload.sessionId,
                      runKey,
                      staged.attemptId
                    );
                    return { status: 'retryable' };
                  }
                }
                if (
                  validSavedRev != null &&
                  (authoritativeStampRev == null ||
                    validSavedRev > authoritativeStampRev)
                ) {
                  authoritativeStampRev = validSavedRev;
                }
                const dirtyDuringGuardedPut =
                  isSameLiveRun(afterGuardedSave) &&
                  (afterGuardedSave.sessionRevision !== sentRevision ||
                    hasWodScoreEditsSinceSnapshot(
                      preSaveLive,
                      afterGuardedSave
                    ));
                if (isSameLiveRun(afterGuardedSave) && !dirtyDuringGuardedPut) {
                  afterGuardedSave.applyServerSession(
                    savedSession,
                    sentRevision,
                    sentEntryIds,
                    sentSetIds,
                    sentEntrySwapGenerations
                  );
                }
                syncExerciseSessionInCache(queryClient, savedSession);
                const savedEntryDate =
                  entryDateOf(savedSession) ??
                  entryDateOf(afterGuardedSave.session);
                if (savedEntryDate != null) {
                  invalidateExerciseCache(queryClient, savedEntryDate);
                }
                const postApply = useActiveWorkoutStore.getState();
                if (isSameLiveRun(postApply)) {
                  if (dirtyDuringGuardedPut || postApply.hasUnsavedChanges) {
                    // The wearer logged another edit while the guarded save was
                    // in flight (or the reply revealed unsent set starts): adopt
                    // any verified returned server set IDs together with
                    // advancing `session.revision`, `offlineBaseRevision`, and
                    // `acknowledgedServerRevision` and clearing
                    // `pendingAutosaveAttempts` in one atomic store update
                    // before releasing `saveQueue`.
                    const returnedSetIdMap =
                      buildVerifiedServerSetIdMapFromSent(
                        savedSession,
                        sentEntryIds,
                        sentSetIds
                      );
                    const swappedEntryIds =
                      returnedSetIdMap.size > 0
                        ? collectSwappedEntryIds(
                            postApply.session,
                            savedSession,
                            postApply.exerciseSwapGenerations,
                            sentEntrySwapGenerations
                          )
                        : undefined;
                    if (
                      typeof postApply.adoptVerifiedServerSetIds === 'function'
                    ) {
                      postApply.adoptVerifiedServerSetIds(
                        payload.sessionId,
                        runKey,
                        returnedSetIdMap,
                        {
                          ...(validSavedRev != null
                            ? {
                                nextOfflineBaseRevision: validSavedRev,
                                nextAcknowledgedServerRevision: validSavedRev,
                                nextSessionRevision: validSavedRev,
                              }
                            : {}),
                          nextWatchSaveConflictBaseRevision: null,
                          clearPendingAutosaveAttempts: true,
                          ...(swappedEntryIds && swappedEntryIds.size > 0
                            ? { swappedEntryIds }
                            : {}),
                        }
                      );
                    } else if (validSavedRev != null) {
                      useActiveWorkoutStore.setState({
                        ...(postApply.session != null
                          ? {
                              session: {
                                ...postApply.session,
                                revision: validSavedRev,
                              },
                            }
                          : {}),
                        offlineBaseRevision: validSavedRev,
                        acknowledgedServerRevision:
                          postApply.acknowledgedServerRevision != null &&
                          postApply.acknowledgedServerRevision > validSavedRev
                            ? postApply.acknowledgedServerRevision
                            : validSavedRev,
                        watchSaveConflictBaseRevision: null,
                        pendingAutosaveAttempts: [],
                      });
                    }
                    clearWatchSaveConflictState(payload.sessionId);
                    if (
                      options?.allowDirtyLiveSave === true &&
                      validSavedRev != null
                    ) {
                      options.onSavedRevision?.(validSavedRev);
                    }
                    return { status: 'retryable' };
                  }
                  const shouldClearOfflineBase =
                    postApply.offlineBaseRevision != null;
                  const shouldAdvanceAckRev =
                    validSavedRev != null &&
                    (postApply.acknowledgedServerRevision == null ||
                      postApply.acknowledgedServerRevision < validSavedRev);
                  const shouldClearPendingAttempts =
                    Array.isArray(postApply.pendingAutosaveAttempts) &&
                    postApply.pendingAutosaveAttempts.length > 0;
                  const shouldClearWatchConflict =
                    postApply.watchSaveConflictBaseRevision != null;
                  if (
                    shouldClearOfflineBase ||
                    shouldAdvanceAckRev ||
                    shouldClearPendingAttempts ||
                    shouldClearWatchConflict
                  ) {
                    useActiveWorkoutStore.setState({
                      ...(shouldClearOfflineBase
                        ? { offlineBaseRevision: null }
                        : {}),
                      ...(shouldAdvanceAckRev
                        ? { acknowledgedServerRevision: validSavedRev }
                        : {}),
                      ...(shouldClearPendingAttempts
                        ? { pendingAutosaveAttempts: [] }
                        : {}),
                      ...(shouldClearWatchConflict
                        ? { watchSaveConflictBaseRevision: null }
                        : {}),
                    });
                  }
                  clearWatchSaveConflictState(payload.sessionId);
                }
                return { status: 'saved', savedRev: validSavedRev };
              } catch (error) {
                if (error instanceof ApiError && error.statusCode === 409) {
                  // This PUT was definitively rejected with 409 and did not
                  // commit: remove ONLY this attempt before checking prior
                  // lost-response receipt evidence.
                  dropGuardedPutAttempt(
                    payload.sessionId,
                    runKey,
                    staged.attemptId
                  );
                  try {
                    const latest = await callGuardedGetWorkout();
                    const conflictConfig = await verifyPinnedGuardedConfig();
                    if (conflictConfig === 'mismatch') {
                      return { status: 'not_live' };
                    }
                    if (conflictConfig === 'unavailable') {
                      return { status: 'retryable' };
                    }
                    if (!isSameLiveRun(useActiveWorkoutStore.getState())) {
                      return { status: 'not_live' };
                    }
                    const recovered = matchUnacknowledgedAutosaveAttempt(
                      latest,
                      payload.sessionId,
                      runKey,
                      guardedSaveRev,
                      { requireReceipt: true, requireSingleStep: true }
                    );
                    if (recovered != null) {
                      return applyRecoveredGuardedCommit(latest, recovered);
                    }
                    pinWatchConflictBaseline();
                    return { status: 'conflict', latestSession: latest };
                  } catch {
                    pinWatchConflictBaseline();
                    return { status: 'retryable' };
                  }
                }
                if (serverMayBeDown(error)) {
                  recordUncertainGuardedPutAttempt(staged.attempt);
                } else {
                  dropGuardedPutAttempt(
                    payload.sessionId,
                    runKey,
                    staged.attemptId
                  );
                }
                // Pin the presented baseline before returning `failed` so any
                // subsequent phone autosave stays revision-guarded and reconciles
                // on 409 instead of issuing an unguarded PUT.
                const failedState = useActiveWorkoutStore.getState();
                if (isSameLiveRun(failedState)) {
                  const currentLiveRev = parsePositiveRev(
                    failedState.session?.revision
                  );
                  const phoneAlreadyAdvanced =
                    currentLiveRev != null && currentLiveRev > guardedSaveRev;
                  if (
                    failedState.offlineBaseRevision == null &&
                    !phoneAlreadyAdvanced
                  ) {
                    useActiveWorkoutStore.setState({
                      offlineBaseRevision: guardedSaveRev,
                    });
                  }
                }
                return { status: 'failed' };
              }
            }
          );
        if (serializedResult.status === 'not_live') {
          return 'not_live';
        }
        if (serializedResult.status === 'deferred_stamp_verify') {
          return finalizeDeferredStampVerifyOutcome(serializedResult.outcome);
        }
        if (serializedResult.status === 'retryable') {
          return 'retryable';
        }
        if (serializedResult.status === 'conflict') {
          return serializedResult;
        }
        outcome = serializedResult.status;
      } else {
        outcome = await saveActiveWorkoutSession(queryClient);
      }
      if (outcome === 'failed') {
        if (!isSameLiveRun(useActiveWorkoutStore.getState())) {
          return 'not_live';
        }
        if (!isConfirmedRetry && (await finishOffline())) return 'settled';
        // Clearing now would throw away sets the server never received. Keep
        // the session live so the wearer can finish it on the phone, whose
        // Finish flow retries the save.
        addLog(
          `Watch finish kept the phone workout open: saving session ${payload.sessionId} failed`,
          'WARNING'
        );
        return 'retryable';
      }
      // The save was asynchronous: the phone may have ended this workout
      // and started another while it was in flight. A stop that no longer
      // owns the live session is dropped here; the phone's own Finish flow
      // has already stamped the ended session, and continuing could act
      // on ids the store no longer backs.
      const afterSave = useActiveWorkoutStore.getState();
      if (!isSameLiveRun(afterSave)) {
        addLog(
          `Watch workout-stop ignored: session ${payload.sessionId} stopped being the live one during the save`,
          'DEBUG'
        );
        return afterSave.sessionId === payload.sessionId
          ? 'not_live'
          : 'settled';
      }
      if (outcome === 'saved' && options?.allowDirtyLiveSave === true) {
        const savedRev =
          authoritativeStampRev ??
          (afterSave.session?.revision != null
            ? Number(afterSave.session.revision)
            : undefined);
        if (savedRev != null && Number.isInteger(savedRev) && savedRev > 0) {
          options.onSavedRevision?.(savedRev);
        }
      }
      // #1995 phase 1: same lifecycle stamp as the phone's Finish flow,
      // so a session ended from the wrist derives partial/completed from
      // its sets instead of lingering in progress. Serialized through
      // `saveQueue` together with the post-stamp handoff so a concurrent phone
      // autosave cannot advance the revision mid-stamp or flush an unguarded
      // mid-stamp edit before the confirmed stamp revision guard is installed.
      const entryDate = entryDateOf(useActiveWorkoutStore.getState().session);
      type SerializedStampOutcome =
        | {
            status: 'completed';
            celebration: WorkoutCelebration | null;
            persistPromise: Promise<boolean>;
            clearHandoffKey: string | null;
            clearHandoffEntry: PendingClearHandoff | null;
          }
        | { status: 'deferred_with_edits'; persistPromise: Promise<boolean> }
        | {
            status: 'deferred_stamp_verify';
            outcome: DeferredStampVerifyOutcome;
          }
        | { status: 'stamped_config_unavailable' }
        | { status: 'stamped_not_live' }
        | { status: 'failed' }
        | { status: 'not_live' }
        | { status: 'conflict'; latestSession: PresetSessionResponse };
      const stampFromWrist = async (): Promise<SerializedStampOutcome> =>
        runSerializedActiveWorkoutSave<SerializedStampOutcome>(async () => {
          const initialPreStampState = useActiveWorkoutStore.getState();
          if (!isSameLiveRun(initialPreStampState)) {
            return { status: 'not_live' };
          }
          const queuedConfirmedStamp =
            getMatchingPendingConfirmedStamp(initialPreStampState);
          if (queuedConfirmedStamp != null) {
            return {
              status: 'deferred_stamp_verify',
              outcome: await runDeferredConfirmedStampVerifyInLock(
                queuedConfirmedStamp,
                options?.handoffEpoch ?? detachedEpochRef.current
              ),
            };
          }
          const stampEpoch = options?.handoffEpoch ?? detachedEpochRef.current;
          const stampAccountGen =
            validatedFinishAccountGen ?? accountGeneration();
          if (
            detachedEpochRef.current !== stampEpoch ||
            accountGeneration() !== stampAccountGen
          ) {
            return { status: 'not_live' };
          }
          let stampPinnedConfig: ServerConfig | undefined =
            validatedFinishConfig;
          const stampExpectedOwnerId =
            validatedFinishConfig?.id ??
            validatedFinishOwnerId ??
            (isConfirmedRetry
              ? payload.ownerId?.trim() || ownerRef.current || undefined
              : undefined);
          if (stampExpectedOwnerId) {
            const rechecked =
              await resolvePinnedServerConfig(stampExpectedOwnerId);
            if (
              rechecked.status === 'mismatch' ||
              detachedEpochRef.current !== stampEpoch ||
              accountGeneration() !== stampAccountGen
            ) {
              return { status: 'not_live' };
            }
            if (rechecked.status === 'unavailable') {
              return { status: 'failed' };
            }
            if (
              validatedFinishConfig != null &&
              !samePinnedServerConfig(rechecked.config, validatedFinishConfig)
            ) {
              return { status: 'not_live' };
            }
            stampPinnedConfig = validatedFinishConfig ?? rechecked.config;
          }
          const verifyPinnedStampConfig = async (): Promise<
            'ok' | 'mismatch' | 'unavailable'
          > => {
            if (
              detachedEpochRef.current !== stampEpoch ||
              accountGeneration() !== stampAccountGen
            ) {
              return 'mismatch';
            }
            if (!stampExpectedOwnerId) {
              return 'ok';
            }
            const rechecked =
              await resolvePinnedServerConfig(stampExpectedOwnerId);
            if (
              detachedEpochRef.current !== stampEpoch ||
              accountGeneration() !== stampAccountGen
            ) {
              return 'mismatch';
            }
            if (rechecked.status !== 'ok') {
              return rechecked.status;
            }
            if (
              stampPinnedConfig != null &&
              !samePinnedServerConfig(rechecked.config, stampPinnedConfig)
            ) {
              return 'mismatch';
            }
            return 'ok';
          };
          const preStampState = useActiveWorkoutStore.getState();
          if (!isSameLiveRun(preStampState)) {
            return { status: 'not_live' };
          }
          const callStampGetWorkout = (): Promise<PresetSessionResponse> =>
            stampPinnedConfig != null
              ? getWorkout(payload.sessionId, stampPinnedConfig)
              : getWorkout(payload.sessionId);
          const callStampUpdateWorkout = (
            body: UpdatePresetSessionRequest
          ): Promise<PresetSessionResponse> =>
            stampPinnedConfig != null
              ? updateWorkout(payload.sessionId, body, stampPinnedConfig)
              : updateWorkout(payload.sessionId, body);
          const preStampLiveRev = parsePositiveRev(
            preStampState.session?.revision
          );
          if (
            isConfirmedRetry &&
            authoritativeStampRev != null &&
            preStampLiveRev != null &&
            preStampLiveRev > authoritativeStampRev
          ) {
            // This phone's own autosave already advanced past the revision we
            // planned to stamp: surface conflict review for the newer phone-
            // saved state without sending a stale stamp PUT or pinning
            // `offlineBaseRevision` backwards.
            const snapshot = buildLiveConflictSnapshot(preStampState);
            return snapshot
              ? { status: 'conflict', latestSession: snapshot }
              : { status: 'failed' };
          }
          let revision =
            authoritativeStampRev != null
              ? authoritativeStampRev
              : preStampState.session?.revision;
          // A session restored from storage can lack the revision, and a
          // clean save never fetches it: fetch the server's current one
          // first so the very first stamp is guarded too. Refuse rather
          // than stamp unguarded.
          if (revision == null) {
            try {
              const fetched = await callStampGetWorkout();
              if (!isSameLiveRun(useActiveWorkoutStore.getState())) {
                return { status: 'not_live' };
              }
              revision = fetched.revision;
              if (
                isConfirmedRetry &&
                revision != null &&
                (reviewedRev == null || Number(revision) !== reviewedRev)
              ) {
                return { status: 'conflict', latestSession: fetched };
              }
            } catch {
              return { status: 'failed' };
            }
            if (revision == null) return { status: 'failed' };
          } else if (
            isConfirmedRetry &&
            !(outcome === 'saved' && options?.allowDirtyLiveSave === true) &&
            (reviewedRev == null || Number(revision) !== reviewedRev)
          ) {
            const snapshot = buildLiveConflictSnapshot(
              useActiveWorkoutStore.getState()
            );
            return snapshot
              ? { status: 'conflict', latestSession: snapshot }
              : { status: 'failed' };
          }

          const stampBox: {
            session: PresetSessionResponse | null;
            finishedAt: string | null;
            fromRevision: number | null;
          } = { session: null, finishedAt: null, fromRevision: null };

          let stampedOk = false;
          for (let stampAttempt = 0; stampAttempt < 2; stampAttempt += 1) {
            const beforeStamp = useActiveWorkoutStore.getState();
            if (!isSameLiveRun(beforeStamp)) {
              return { status: 'not_live' };
            }
            if (isConfirmedRetry && beforeStamp.hasUnsavedChanges) {
              return { status: 'failed' };
            }
            const beforeStampLiveRev = parsePositiveRev(
              beforeStamp.session?.revision
            );
            const targetStampRev = parsePositiveRev(revision);
            if (
              isConfirmedRetry &&
              beforeStampLiveRev != null &&
              targetStampRev != null &&
              beforeStampLiveRev > targetStampRev
            ) {
              const snapshot = buildLiveConflictSnapshot(beforeStamp);
              return snapshot
                ? { status: 'conflict', latestSession: snapshot }
                : { status: 'failed' };
            }
            try {
              const finishedAtIso = new Date().toISOString();
              const stamped = await callStampUpdateWorkout({
                finished_at: finishedAtIso,
                revision,
              });
              stampBox.session = stamped;
              stampBox.finishedAt = stamped?.finished_at ?? finishedAtIso;
              stampBox.fromRevision = targetStampRev ?? null;
              stampedOk = true;
              break;
            } catch (error) {
              if (error instanceof ApiError && error.statusCode === 409) {
                if (isConfirmedRetry) {
                  const conflictState = useActiveWorkoutStore.getState();
                  const parsedStampRev = parsePositiveRev(revision);
                  const currentLiveRev = parsePositiveRev(
                    conflictState.session?.revision
                  );
                  const phoneAlreadyAdvanced =
                    currentLiveRev != null &&
                    parsedStampRev != null &&
                    currentLiveRev > parsedStampRev;
                  if (isSameLiveRun(conflictState)) {
                    if (
                      conflictState.offlineBaseRevision == null &&
                      !phoneAlreadyAdvanced &&
                      parsedStampRev != null
                    ) {
                      useActiveWorkoutStore.setState({
                        offlineBaseRevision: parsedStampRev,
                      });
                    }
                    const conflictPinRev =
                      conflictState.offlineBaseRevision != null
                        ? Number(conflictState.offlineBaseRevision)
                        : !phoneAlreadyAdvanced
                          ? parsedStampRev
                          : undefined;
                    if (conflictPinRev != null) {
                      recordWatchSaveConflict(
                        payload.sessionId,
                        activeWorkoutRunKey(conflictState),
                        conflictPinRev
                      );
                    }
                  }
                  // Never adopt a newer revision after 409 on a confirmed retry;
                  // fetch latest server state so the wearer can review again.
                  try {
                    const latest = await callStampGetWorkout();
                    const reconcileConfig = await verifyPinnedStampConfig();
                    if (reconcileConfig === 'mismatch') {
                      return { status: 'not_live' };
                    }
                    if (reconcileConfig === 'unavailable') {
                      return { status: 'failed' };
                    }
                    if (!isSameLiveRun(useActiveWorkoutStore.getState())) {
                      return { status: 'not_live' };
                    }
                    if (
                      latest.finished_at != null &&
                      !useActiveWorkoutStore.getState().hasUnsavedChanges
                    ) {
                      stampBox.session = latest;
                      stampBox.finishedAt = latest.finished_at;
                      stampedOk = true;
                      break;
                    }
                    return { status: 'conflict', latestSession: latest };
                  } catch {
                    return { status: 'failed' };
                  }
                }
                if (stampAttempt === 0) {
                  // Another device changed the session after this phone's save:
                  // adopt the server's current revision and retry once instead
                  // of presenting the stale revision again.
                  try {
                    revision = (await callStampGetWorkout()).revision;
                    if (!isSameLiveRun(useActiveWorkoutStore.getState())) {
                      return { status: 'not_live' };
                    }
                    // A session without a revision cannot be guarded:
                    // refuse instead of stamping unguarded.
                    if (revision == null) return { status: 'failed' };
                  } catch {
                    return { status: 'failed' };
                  }
                  continue;
                }
              }
              return { status: 'failed' };
            }
          }
          if (!stampedOk) {
            return { status: 'failed' };
          }
          const postStampConfig = await verifyPinnedStampConfig();
          if (postStampConfig === 'mismatch') {
            return { status: 'not_live' };
          }
          if (postStampConfig === 'unavailable') {
            // The stamp PUT already committed on the server: install the
            // revision guard and persist the confirmed-stamp handoff proof
            // atomically BEFORE releasing `saveQueue` so queued autosaves
            // cannot fire unguarded and a cold restart completes the local
            // clear without re-stamping or opening a false conflict.
            const afterStampUnavailable = useActiveWorkoutStore.getState();
            if (!isSameLiveRun(afterStampUnavailable)) {
              return { status: 'stamped_not_live' };
            }
            const validStampedRev = parsePositiveRev(
              stampBox.session?.revision
            );
            const persistedHandoff: ConfirmedWatchStampHandoff = {
              sessionId: payload.sessionId,
              runId: afterStampUnavailable.runId,
              startedAt: afterStampUnavailable.startedAt,
              ownerId: stampExpectedOwnerId ?? null,
              stopOpId: incomingStopOpId,
              fromRevision: stampBox.fromRevision ?? null,
              stampedRevision: validStampedRev ?? null,
              finishedAt: stampBox.finishedAt,
            };
            if (afterStampUnavailable.session != null) {
              const localPreStampRev = parsePositiveRev(
                afterStampUnavailable.offlineBaseRevision ??
                  afterStampUnavailable.session.revision
              );
              const stampedDirectlyFromLocalBase =
                stampBox.fromRevision != null &&
                localPreStampRev != null &&
                localPreStampRev === stampBox.fromRevision;
              const nextOfflineBaseRevision = (() => {
                if (validStampedRev != null && stampedDirectlyFromLocalBase) {
                  return validStampedRev;
                }
                if (
                  !stampedDirectlyFromLocalBase &&
                  afterStampUnavailable.offlineBaseRevision == null
                ) {
                  return localPreStampRev ?? stampBox.fromRevision;
                }
                return afterStampUnavailable.offlineBaseRevision;
              })();
              const nextSessionRevision =
                validStampedRev != null && stampedDirectlyFromLocalBase
                  ? validStampedRev
                  : afterStampUnavailable.session.revision;
              useActiveWorkoutStore.setState({
                session: {
                  ...afterStampUnavailable.session,
                  ...(stampBox.finishedAt != null
                    ? { finished_at: stampBox.finishedAt }
                    : {}),
                  ...(nextSessionRevision != null
                    ? { revision: nextSessionRevision }
                    : {}),
                },
                offlineBaseRevision: nextOfflineBaseRevision,
                confirmedWatchStampHandoff: persistedHandoff,
              });
              if (validStampedRev != null && stampedDirectlyFromLocalBase) {
                clearWatchSaveConflictState(payload.sessionId);
              }
            } else {
              useActiveWorkoutStore.setState({
                confirmedWatchStampHandoff: persistedHandoff,
              });
            }
            confirmedStampAwaitingConfigRef.current.set(payload.sessionId, {
              runKey: activeWorkoutRunKey(afterStampUnavailable),
              expectedOwnerId: stampExpectedOwnerId,
              expectedConfig: stampPinnedConfig,
              accountGen: stampAccountGen,
              finishedAt: stampBox.finishedAt,
            });
            return { status: 'stamped_config_unavailable' };
          }
          if (entryDate != null) {
            invalidateExerciseCache(queryClient, entryDate);
          }
          // The stamp was one more async gap in which the phone could have
          // ended this workout and started a new one, or the wearer could have
          // logged another edit: recheck BEFORE releasing `saveQueue` so a
          // queued autosave cannot fire ahead of the revision guard or clear.
          const afterStamp = useActiveWorkoutStore.getState();
          if (!isSameLiveRun(afterStamp)) {
            return { status: 'stamped_not_live' };
          }
          if (afterStamp.hasUnsavedChanges) {
            if (afterStamp.session != null) {
              const validStampedRev = parsePositiveRev(
                stampBox.session?.revision
              );
              const localPreStampRev = parsePositiveRev(
                afterStamp.offlineBaseRevision ?? afterStamp.session.revision
              );
              const stampedDirectlyFromLocalBase =
                stampBox.fromRevision != null &&
                localPreStampRev != null &&
                localPreStampRev === stampBox.fromRevision;
              const nextOfflineBaseRevision = (() => {
                if (validStampedRev != null && stampedDirectlyFromLocalBase) {
                  return validStampedRev;
                }
                if (
                  !stampedDirectlyFromLocalBase &&
                  afterStamp.offlineBaseRevision == null
                ) {
                  // Pin behind the newly stamped revision when local baseline
                  // was unknown or differed from the server revision stamped,
                  // forcing conflict review instead of overwriting remote edits.
                  return localPreStampRev ?? stampBox.fromRevision;
                }
                return afterStamp.offlineBaseRevision;
              })();
              const nextSessionRevision =
                validStampedRev != null && stampedDirectlyFromLocalBase
                  ? validStampedRev
                  : afterStamp.session.revision;
              useActiveWorkoutStore.setState({
                session: {
                  ...afterStamp.session,
                  ...(stampBox.finishedAt != null
                    ? { finished_at: stampBox.finishedAt }
                    : {}),
                  ...(nextSessionRevision != null
                    ? { revision: nextSessionRevision }
                    : {}),
                },
                offlineBaseRevision: nextOfflineBaseRevision,
                pendingWatchPostStampFinish: {
                  sessionId: payload.sessionId,
                  runId: afterStamp.runId,
                  startedAt: afterStamp.startedAt,
                  finishedAt: stampBox.finishedAt,
                },
              });
              const persistPromise = persistActiveWorkoutStoreNow({
                retryIfDirty: false,
              });
              if (validStampedRev != null && stampedDirectlyFromLocalBase) {
                clearWatchSaveConflictState(payload.sessionId);
              }
              return { status: 'deferred_with_edits', persistPromise };
            }
            return {
              status: 'deferred_with_edits',
              persistPromise: Promise.resolve(true),
            };
          }
          const finishedAtMs =
            parseFinishedAtMs(stampBox.finishedAt) ??
            parseFinishedAtMs(afterStamp.session?.finished_at);
          const celebration = buildWorkoutCelebration(afterStamp, finishedAtMs);
          watchStoppedSessionsRef.current.add(payload.sessionId);
          const {
            clearHandoffKey: registeredHandoffKey,
            clearHandoffEntry: registeredHandoffEntry,
            persistPromise,
          } = registerAndClearLiveWorkout(afterStamp);
          clearWatchSaveConflictState(payload.sessionId);
          return {
            status: 'completed',
            celebration,
            persistPromise,
            clearHandoffKey: registeredHandoffKey,
            clearHandoffEntry: registeredHandoffEntry,
          };
        });

      const stampResult = await stampFromWrist();
      if (stampResult.status === 'not_live') {
        return 'not_live';
      }
      if (stampResult.status === 'deferred_stamp_verify') {
        return finalizeDeferredStampVerifyOutcome(stampResult.outcome);
      }
      if (stampResult.status === 'conflict') {
        return stampResult;
      }
      if (stampResult.status === 'stamped_config_unavailable') {
        addLog(
          `Watch workout-stop stamped session ${payload.sessionId} but post-stamp config verification was unavailable; retaining revision guard for local handoff retry`,
          'WARNING'
        );
        return 'retryable';
      }
      if (stampResult.status === 'failed') {
        if (!isSameLiveRun(useActiveWorkoutStore.getState())) {
          return 'not_live';
        }
        if (!isConfirmedRetry && (await finishOffline())) return 'settled';
        addLog(
          `Watch finish kept the phone workout open: stamping finished_at for session ${payload.sessionId} failed`,
          'WARNING'
        );
        return 'retryable';
      }
      if (stampResult.status === 'stamped_not_live') {
        addLog(
          `Watch workout-stop stamped session ${payload.sessionId} but left the newer live session untouched`,
          'DEBUG'
        );
        await settleEfforts();
        return 'settled';
      }
      if (stampResult.status === 'deferred_with_edits') {
        const persisted = await stampResult.persistPromise;
        if (!persisted) {
          addLog(
            `Watch workout-stop stamped session ${payload.sessionId} but durable persistence of deferred finish failed; retaining pending stop for local handoff retry`,
            'WARNING'
          );
          return 'retryable_handoff';
        }
        if (options?.handoffStop != null) {
          const settledSaved = await markLiveStopSettled(
            options.handoffStop,
            options.handoffEpoch ?? detachedEpochRef.current
          );
          if (!settledSaved) {
            addLog(
              `Watch workout-stop stamped session ${payload.sessionId} but durable persistence of settled stop proof failed; retaining pending stop for local handoff retry`,
              'WARNING'
            );
            return 'retryable_handoff';
          }
        }
        addLog(
          `Watch workout-stop stamped session ${payload.sessionId} but kept it live to preserve edits made during the stamp`,
          'WARNING'
        );
        await settleEfforts();
        return 'settled';
      }
      onWatchFinishedRef.current?.(stampResult.celebration, payload.sessionId);
      // The wearer may already have rated it while the save was running.
      await settleEfforts();
      return finishClearedHandoff(
        stampResult.clearHandoffKey,
        stampResult.clearHandoffEntry,
        stampResult.persistPromise,
        `Watch workout-stop finished session ${payload.sessionId} but durable persistence of workout clear failed; retaining pending stop for local handoff retry`
      );
    },
    [
      flushHeartRate,
      markLiveStopSettled,
      resolvePinnedServerConfig,
      resolveWatchRevisionChain,
      settleEfforts,
    ]
  );

  const handleWorkoutStop = useCallback(
    async (
      payload: WatchWorkoutStopPayload,
      expectedRunKey?: ActiveWorkoutRunKey
    ): Promise<void> => {
      const settleStaleStopOp = async (
        staleStop: Extract<DetachedQueuedOp, { kind: 'stop' }>,
        targetEpoch: number
      ): Promise<void> => {
        if (!detachedRestoredRef.current) {
          const restored = await ensureDetachedOpsRestored(
            staleStop.ownerId,
            targetEpoch
          );
          if (detachedEpochRef.current !== targetEpoch) return;
          if (!restored) {
            settledLiveStopKeysRef.current.add(
              clearHandoffKey(
                staleStop.ownerId,
                staleStop.sessionId,
                staleStop.opId
              )
            );
            scheduleDetachedRetry(targetEpoch);
            return;
          }
        }
        const settledSaved = await markLiveStopSettled(staleStop, targetEpoch);
        if (detachedEpochRef.current !== targetEpoch) return;
        if (!settledSaved) {
          scheduleDetachedRetry(targetEpoch);
          return;
        }
        const ack = trackPendingNativeAck(staleStop, true);
        if (ack && !(await attemptNativeAck(ack))) {
          scheduleDetachedRetry(targetEpoch);
        }
      };
      // Reserve queue position before awaiting telemetry so a subsequent
      // detached effort rating cannot overtake the stop. Capture hydration
      // state alongside `initialState` before any async owner lookup so
      // hydration finishing mid-await still preserves `preHydration`.
      const initialPreHydration = !useActiveWorkoutStore.persist.hasHydrated();
      const initialState = useActiveWorkoutStore.getState();
      const liveRunKey = expectedRunKey ?? activeWorkoutRunKey(initialState);
      const epoch = detachedEpochRef.current;
      let resolvedOwnerId: string | null | undefined;
      if (
        payload.allowDetachedSync === true &&
        !discardedSessionsRef.current.has(payload.sessionId) &&
        (initialState.sessionId !== payload.sessionId ||
          pendingClearHandoffsRef.current.size > 0 ||
          pendingLiveStopsRef.current.get(payload.sessionId)
            ?.postStampHandoffOnly === true)
      ) {
        const ownerId = await resolveActiveOwnerForDetached(payload.ownerId);
        if (detachedEpochRef.current !== epoch) return;
        resolvedOwnerId = ownerId;
        if (ownerId) {
          const trimmedClientId = payload.clientId?.trim();
          const stopOpId =
            trimmedClientId ||
            `stop:${payload.sessionId}:${payload.finishedAt?.trim() ?? ''}`;
          const handoffKey = clearHandoffKey(
            ownerId,
            payload.sessionId,
            stopOpId
          );
          let handoffEntry = pendingClearHandoffsRef.current.get(handoffKey);
          const matchingPendingStop = pendingLiveStopsRef.current.get(
            payload.sessionId
          );
          const joinsPendingLiveHandoff =
            matchingPendingStop?.postStampHandoffOnly === true &&
            matchingPendingStop.op.ownerId === ownerId &&
            matchingPendingStop.op.opId === stopOpId;
          if (handoffEntry != null || joinsPendingLiveHandoff) {
            if (!handoffEntry && matchingPendingStop) {
              handoffEntry = {
                epoch,
                op: matchingPendingStop.op,
                liveRunKey: matchingPendingStop.liveRunKey,
                persistPromise: null,
                failed: true,
              };
              pendingClearHandoffsRef.current.set(handoffKey, handoffEntry);
            }
            if (handoffEntry?.persistPromise != null) {
              // Original clear or retry is already awaiting persistence; join
              // the barrier without routing into detached sync or acking early.
              await handoffEntry.persistPromise;
              return;
            }
            const retryPromise = persistActiveWorkoutStoreNow();
            if (handoffEntry) {
              handoffEntry.persistPromise = retryPromise;
            }
            const persisted = await retryPromise;
            if (detachedEpochRef.current !== epoch) return;
            if (!persisted) {
              if (handoffEntry) {
                handoffEntry.failed = true;
                handoffEntry.persistPromise = null;
              }
              scheduleDetachedRetry(epoch);
              return;
            }
            const ackOp = handoffEntry?.op ??
              matchingPendingStop?.op ?? {
                kind: 'stop' as const,
                opId: stopOpId,
                ownerId,
                sessionId: payload.sessionId,
                payload,
              };
            if (!detachedRestoredRef.current) {
              await ensureDetachedOpsRestored(ownerId, epoch);
              if (detachedEpochRef.current !== epoch) return;
            }
            const settledSaved = await markLiveStopSettled(ackOp, epoch);
            if (detachedEpochRef.current !== epoch) return;
            if (!settledSaved) {
              if (handoffEntry) {
                handoffEntry.failed = true;
                handoffEntry.persistPromise = null;
              }
              scheduleDetachedRetry(epoch);
              return;
            }
            if (
              handoffEntry &&
              pendingClearHandoffsRef.current.get(handoffKey) === handoffEntry
            ) {
              pendingClearHandoffsRef.current.delete(handoffKey);
            }
            const activePending = pendingLiveStopsRef.current.get(
              payload.sessionId
            );
            if (
              activePending?.postStampHandoffOnly === true &&
              activePending.op.ownerId === ownerId &&
              activePending.op.opId === stopOpId
            ) {
              pendingLiveStopsRef.current.delete(payload.sessionId);
              if (activePending.conflictRecord) {
                await consumeLiveStopConflict(
                  activePending.conflictRecord,
                  epoch
                );
                if (detachedEpochRef.current === epoch) {
                  presentNextStopConflictRef.current();
                }
                return;
              }
            }
            if (
              pendingDetachedOpsRef.current
                .get(payload.sessionId)
                ?.some((op) => op.opId === stopOpId)
            ) {
              await removeDetachedOps(
                payload.sessionId,
                ownerId,
                epoch,
                new Set([stopOpId])
              );
              return;
            }
            const ack = trackPendingNativeAck(ackOp, true);
            if (ack && !(await attemptNativeAck(ack))) {
              scheduleDetachedRetry(epoch);
            }
            return;
          }
          if (isLiveStopSettled(ownerId, payload.sessionId, stopOpId)) {
            const ackOp: Extract<DetachedQueuedOp, { kind: 'stop' }> = {
              kind: 'stop',
              opId: stopOpId,
              ownerId,
              sessionId: payload.sessionId,
              payload,
            };
            if (!detachedRestoredRef.current) {
              await ensureDetachedOpsRestored(ownerId, epoch);
              if (detachedEpochRef.current !== epoch) return;
            }
            const settledSaved = await markLiveStopSettled(ackOp, epoch);
            if (detachedEpochRef.current !== epoch) return;
            if (!settledSaved) {
              scheduleDetachedRetry(epoch);
              return;
            }
            const ack = trackPendingNativeAck(ackOp, true);
            if (ack && !(await attemptNativeAck(ack))) {
              scheduleDetachedRetry(epoch);
            }
            return;
          }
          if (initialState.sessionId !== payload.sessionId) {
            if (expectedRunKey != null) {
              // Deferred live stop belonged to an earlier run that already
              // ended on the phone; durably settle and ack so redelivery never
              // finishes a resumed run or routes into detached sync.
              await settleStaleStopOp(
                {
                  kind: 'stop',
                  opId: stopOpId,
                  ownerId,
                  sessionId: payload.sessionId,
                  payload,
                },
                epoch
              );
              return;
            }
            const preHydration =
              initialPreHydration ||
              !useActiveWorkoutStore.persist.hasHydrated();
            await enqueueAndFlushDetachedOp({
              kind: 'stop',
              opId: stopOpId,
              ownerId,
              sessionId: payload.sessionId,
              payload,
              ...(preHydration ? { preHydration: true } : {}),
            });
            return;
          }
        } else if (
          initialState.sessionId !== payload.sessionId ||
          payload.ownerId?.trim()
        ) {
          addLog(
            `Watch detached workout-stop ignored: owner mismatch for session ${payload.sessionId}`,
            'WARNING'
          );
          return;
        }
      }

      let liveStopOwnerId: string | null = null;
      if (payload.allowDetachedSync === true && payload.ownerId?.trim()) {
        liveStopOwnerId =
          resolvedOwnerId !== undefined
            ? resolvedOwnerId
            : await resolveActiveOwnerForDetached(payload.ownerId);
        if (detachedEpochRef.current !== epoch) return;
        if (!liveStopOwnerId) {
          addLog(
            `Watch detached workout-stop ignored: owner mismatch for session ${payload.sessionId}`,
            'WARNING'
          );
          return;
        }
        if (!detachedRestoredRef.current) {
          const preRestoreLive = useActiveWorkoutStore.getState();
          const deferredStopOpId =
            payload.clientId?.trim() ||
            `stop:${payload.sessionId}:${payload.finishedAt?.trim() ?? ''}`;
          if (preRestoreLive.sessionId !== payload.sessionId) {
            if (
              expectedRunKey != null ||
              initialState.sessionId === payload.sessionId
            ) {
              await settleStaleStopOp(
                {
                  kind: 'stop',
                  opId: deferredStopOpId,
                  ownerId: liveStopOwnerId,
                  sessionId: payload.sessionId,
                  payload,
                },
                epoch
              );
              return;
            }
            if (!discardedSessionsRef.current.has(payload.sessionId)) {
              const preHydration =
                initialPreHydration ||
                !useActiveWorkoutStore.persist.hasHydrated();
              await enqueueAndFlushDetachedOp({
                kind: 'stop',
                opId: deferredStopOpId,
                ownerId: liveStopOwnerId,
                sessionId: payload.sessionId,
                payload,
                ...(preHydration ? { preHydration: true } : {}),
              });
            }
            return;
          }
          if (activeWorkoutRunKey(preRestoreLive) !== liveRunKey) {
            await settleStaleStopOp(
              {
                kind: 'stop',
                opId: deferredStopOpId,
                ownerId: liveStopOwnerId,
                sessionId: payload.sessionId,
                payload,
              },
              epoch
            );
            return;
          }
          const deferKey = `stop:${liveStopOwnerId}:${payload.sessionId}:${deferredStopOpId}`;
          if (
            !isDeferredPreflightEventActiveOrQueued(
              'stop',
              liveStopOwnerId,
              payload.sessionId,
              deferredStopOpId,
              epoch
            )
          ) {
            deferredLivePreflightEventsRef.current.set(deferKey, {
              kind: 'stop',
              ownerId: liveStopOwnerId,
              opId: deferredStopOpId,
              expectedRunKey: liveRunKey,
              payload,
            });
          }
          const restored = await ensureDetachedOpsRestored(
            liveStopOwnerId,
            epoch
          );
          if (detachedEpochRef.current !== epoch) {
            return;
          }
          if (!restored) {
            scheduleDetachedRetry(epoch);
            return;
          }
          await drainDeferredLivePreflightEvents(liveStopOwnerId, epoch);
          if (
            detachedEpochRef.current === epoch &&
            isDetachedWorkDrained(liveStopOwnerId)
          ) {
            clearDetachedRetryTimer();
          }
          return;
        }
      }

      const stopOp: Extract<DetachedQueuedOp, { kind: 'stop' }> | null =
        liveStopOwnerId
          ? {
              kind: 'stop',
              opId:
                payload.clientId?.trim() ||
                `stop:${payload.sessionId}:${payload.finishedAt?.trim() ?? ''}`,
              ownerId: liveStopOwnerId,
              sessionId: payload.sessionId,
              payload,
            }
          : null;

      if (
        stopOp &&
        isLiveStopSettled(stopOp.ownerId, stopOp.sessionId, stopOp.opId)
      ) {
        // This stop already settled an earlier run before its native ack
        // succeeded: ensure proof is durable, then retry ONLY native ack so a
        // redelivery never finishes a resumed run of the same session.
        const settledSaved = await markLiveStopSettled(stopOp, epoch);
        if (detachedEpochRef.current !== epoch) return;
        if (!settledSaved) {
          scheduleDetachedRetry(epoch);
          return;
        }
        const ack = trackPendingNativeAck(stopOp, true);
        if (ack && !(await attemptNativeAck(ack))) {
          scheduleDetachedRetry(epoch);
        }
        return;
      }

      const postPreflightState = useActiveWorkoutStore.getState();
      if (
        (expectedRunKey != null ||
          (stopOp != null && initialState.sessionId === payload.sessionId)) &&
        (postPreflightState.sessionId !== payload.sessionId ||
          activeWorkoutRunKey(postPreflightState) !== liveRunKey)
      ) {
        // Run-bound live stop belonged to an earlier run of this session that
        // has since ended or been replaced; durably settle and ack so
        // redelivery never finishes a resumed run or routes into detached sync.
        if (stopOp) {
          await settleStaleStopOp(stopOp, epoch);
        }
        return;
      }
      if (
        expectedRunKey == null &&
        stopOp != null &&
        postPreflightState.sessionId === payload.sessionId &&
        (isDeferredDrainActiveForSession(
          stopOp.ownerId,
          epoch,
          payload.sessionId
        ) ||
          hasDeferredPreflightForSession(stopOp.ownerId, payload.sessionId) ||
          hasPendingLiveVerificationForSession(
            stopOp.ownerId,
            payload.sessionId
          ))
      ) {
        const deferKey = `stop:${stopOp.ownerId}:${payload.sessionId}:${stopOp.opId}`;
        if (
          !isDeferredPreflightEventActiveOrQueued(
            'stop',
            stopOp.ownerId,
            payload.sessionId,
            stopOp.opId,
            epoch
          )
        ) {
          deferredLivePreflightEventsRef.current.set(deferKey, {
            kind: 'stop',
            ownerId: stopOp.ownerId,
            opId: stopOp.opId,
            expectedRunKey: liveRunKey,
            payload,
          });
        }
        if (
          hasPendingLiveVerificationForSession(
            stopOp.ownerId,
            payload.sessionId
          )
        ) {
          scheduleDetachedRetry(epoch);
        } else if (
          !isDeferredDrainActiveForSession(
            stopOp.ownerId,
            epoch,
            payload.sessionId
          )
        ) {
          void drainDeferredLivePreflightEvents(stopOp.ownerId, epoch);
        }
        return;
      }

      const deleteOwnedPendingLiveStop = (
        allowPostStampHandoff = false
      ): void => {
        const existing = pendingLiveStopsRef.current.get(payload.sessionId);
        if (
          existing &&
          (allowPostStampHandoff || existing.postStampHandoffOnly !== true) &&
          existing.liveRunKey === liveRunKey &&
          (stopOp == null || existing.op.opId === stopOp.opId)
        ) {
          pendingLiveStopsRef.current.delete(payload.sessionId);
        }
      };

      const outcome = await finishLiveWorkoutFromWatch(payload, {
        expectedRunKey: liveRunKey,
        handoffStop: stopOp ?? undefined,
        handoffEpoch: epoch,
      });
      if (outcome === 'settled') {
        deleteOwnedPendingLiveStop(true);
        if (stopOp) {
          if (detachedEpochRef.current === epoch) {
            const ack = trackPendingNativeAck(stopOp, true);
            if (ack && !(await attemptNativeAck(ack))) {
              scheduleDetachedRetry(epoch);
            }
          } else if (ownerRef.current === stopOp.ownerId) {
            trackPendingNativeAck(stopOp, true);
          }
        }
      } else if (outcome === 'retryable' || outcome === 'retryable_handoff') {
        if (stopOp) {
          if (
            detachedEpochRef.current === epoch ||
            ownerRef.current === stopOp.ownerId
          ) {
            const existingPending = pendingLiveStopsRef.current.get(
              payload.sessionId
            );
            const preservePostStampHandoff =
              existingPending?.postStampHandoffOnly === true &&
              existingPending.liveRunKey === liveRunKey &&
              existingPending.op.opId === stopOp.opId;
            pendingLiveStopsRef.current.set(payload.sessionId, {
              op: stopOp,
              liveRunKey,
              ...(outcome === 'retryable_handoff' || preservePostStampHandoff
                ? { postStampHandoffOnly: true }
                : {}),
            });
          }
          scheduleDetachedRetry(epoch);
        }
      } else if (typeof outcome === 'object' && outcome.status === 'conflict') {
        if (stopOp) {
          const saved = await recordRecoverableStopConflict(
            stopOp,
            outcome.latestSession,
            epoch
          );
          if (saved) {
            deleteOwnedPendingLiveStop(true);
            if (detachedEpochRef.current === epoch) {
              const ack = trackPendingNativeAck(stopOp, true);
              if (ack && !(await attemptNativeAck(ack))) {
                scheduleDetachedRetry(epoch);
              }
            } else if (ownerRef.current === stopOp.ownerId) {
              trackPendingNativeAck(stopOp, true);
            }
          } else {
            if (
              detachedEpochRef.current === epoch ||
              ownerRef.current === stopOp.ownerId
            ) {
              pendingLiveStopsRef.current.set(payload.sessionId, {
                op: stopOp,
                liveRunKey,
              });
            }
            scheduleDetachedRetry(epoch);
          }
        }
      } else {
        deleteOwnedPendingLiveStop();
      }
    },
    [
      attemptNativeAck,
      clearDetachedRetryTimer,
      consumeLiveStopConflict,
      drainDeferredLivePreflightEvents,
      enqueueAndFlushDetachedOp,
      ensureDetachedOpsRestored,
      finishLiveWorkoutFromWatch,
      hasDeferredPreflightForSession,
      hasPendingLiveVerificationForSession,
      isDeferredDrainActiveForSession,
      isDeferredPreflightEventActiveOrQueued,
      isDetachedWorkDrained,
      isLiveStopSettled,
      markLiveStopSettled,
      recordRecoverableStopConflict,
      removeDetachedOps,
      resolveActiveOwnerForDetached,
      scheduleDetachedRetry,
      trackPendingNativeAck,
    ]
  );

  // The wearer discarded the workout on the watch. Same outcome as the
  // phone's own Discard on a live-start workout: the heart rate buffered for
  // the session is dropped rather than attached, the live session is cleared
  // without saving, and a session this app created for the watch is removed
  // from the diary. A session that already existed in the diary is only
  // cleared, so discarding never deletes something the user logged earlier.
  const handleWorkoutDiscard = useCallback(
    async (payload: WatchWorkoutDiscardPayload): Promise<void> => {
      const state = useActiveWorkoutStore.getState();
      if (state.sessionId !== payload.sessionId) {
        if (payload.allowDetachedSync === true) {
          if (
            payload.expectedRevision !== undefined &&
            (typeof payload.expectedRevision !== 'number' ||
              !Number.isInteger(payload.expectedRevision) ||
              payload.expectedRevision <= 0)
          ) {
            addLog(
              `Watch detached workout-discard rejected: invalid expectedRevision for session ${payload.sessionId}`,
              'WARNING'
            );
            return;
          }
          const ownerId = await resolveActiveOwnerForDetached(payload.ownerId);
          if (ownerId) {
            await enqueueAndFlushDetachedOp({
              kind: 'discard',
              opId: `discard:${payload.sessionId}:${payload.armedAt ?? ''}`,
              ownerId,
              sessionId: payload.sessionId,
              payload,
              ...(payload.expectedRevision != null
                ? { expectedRevision: payload.expectedRevision }
                : {}),
            });
          } else {
            addLog(
              `Watch detached workout-discard ignored: owner mismatch for session ${payload.sessionId}`,
              'WARNING'
            );
          }
          return;
        }
        const sid = payload.sessionId;
        if (sid) {
          const tracked = sessionsRef.current.get(sid);
          if (
            payload.armedAt != null &&
            tracked?.armedAt != null &&
            Math.abs(payload.armedAt - tracked.armedAt) > 2000
          ) {
            addLog(
              `Watch workout-discard ignored: non-live session ${sid} was re-armed`,
              'DEBUG'
            );
            return;
          }
          const hadTracked = tracked != null;
          const held = pendingDetachedBatchesRef.current.get(sid) ?? [];
          const hadDetachedState =
            hadTracked ||
            held.length > 0 ||
            resolvingDetachedSessionsRef.current.has(sid) ||
            retryDetachedSessionsRef.current.has(sid) ||
            detachedTelemetryRetryTimersRef.current.has(sid) ||
            replayRequestedDuringResolveRef.current.has(sid);
          // Avoid poisoning `discardedSessionsRef` with a stale armed discard
          // when we have no matching tracked/detached state; hold pre-restore
          // armed discards so `attemptRestore` can match them against saved
          // `armedAt`, while direct-watch discards (`armedAt == null`) and
          // matching discards still suppress late telemetry immediately.
          if (hadDetachedState || payload.armedAt == null) {
            discardedSessionsRef.current.add(sid);
          } else if (!restoredRef.current) {
            const pendingSet =
              pendingArmedDiscardsRef.current.get(sid) ?? new Set<number>();
            pendingSet.add(payload.armedAt);
            pendingArmedDiscardsRef.current.set(sid, pendingSet);
          }
          if (hadDetachedState) {
            sessionsRef.current.delete(sid);
            pendingDetachedBatchesRef.current.delete(sid);
            clearDetachedChunkArrivalsForSession(sid);
            resolvingDetachedSessionsRef.current.delete(sid);
            retryDetachedSessionsRef.current.delete(sid);
            clearDetachedTelemetryRetryTimer(sid, true);
            clearFlushRetryTimer(sid, true);
            replayRequestedDuringResolveRef.current.delete(sid);
            const heldAckIds = held
              .map(({ payload: b }) => b.clientId || b.queueId)
              .filter((id): id is string => Boolean(id));
            if (heldAckIds.length > 0) {
              const ack = WatchConnectivity?.ackHeartRateBatches?.(heldAckIds);
              if (ack) void ack.catch(() => undefined);
            }
            syncPendingRef.current();
            if (hadTracked && restoredRef.current && ownerRef.current) {
              void writeWatchTelemetry(
                sessionsRef.current,
                ownerRef.current,
                inFlightFlushSessionsRef.current
              ).catch(() => undefined);
            }
            if (
              hadTracked &&
              retryDetachedSessionsRef.current.size > 0 &&
              mountedRef.current &&
              restoredRef.current
            ) {
              void replayPendingRef.current();
            }
          }
        }
        addLog(
          `Watch workout-discard ignored: session ${payload.sessionId} is not the live one`,
          'DEBUG'
        );
        return;
      }
      // A saved session can be armed again under the same id. A discard
      // queued from the earlier arm must not clear the new one. An older
      // watch sends no stamp, and that still matches.
      if (
        payload.armedAt != null &&
        state.watchArmedAt != null &&
        Math.abs(payload.armedAt - state.watchArmedAt) > 2000
      ) {
        addLog(
          `Watch workout-discard ignored: session ${payload.sessionId} was re-armed`,
          'DEBUG'
        );
        return;
      }
      const sessionId = state.sessionId;
      const entryDate = entryDateOf(state.session);
      const createdByLiveStart = state.createdByLiveStart;
      const heldLive = pendingDetachedBatchesRef.current.get(sessionId) ?? [];
      discardedSessionsRef.current.add(sessionId);
      sessionsRef.current.delete(sessionId);
      pendingDetachedBatchesRef.current.delete(sessionId);
      clearDetachedChunkArrivalsForSession(sessionId);
      resolvingDetachedSessionsRef.current.delete(sessionId);
      retryDetachedSessionsRef.current.delete(sessionId);
      clearDetachedTelemetryRetryTimer(sessionId, true);
      clearFlushRetryTimer(sessionId, true);
      replayRequestedDuringResolveRef.current.delete(sessionId);
      const heldLiveAckIds = heldLive
        .map(({ payload: b }) => b.clientId || b.queueId)
        .filter((id): id is string => Boolean(id));
      if (heldLiveAckIds.length > 0) {
        const ack = WatchConnectivity?.ackHeartRateBatches?.(heldLiveAckIds);
        if (ack) void ack.catch(() => undefined);
      }
      syncPendingRef.current();
      if (restoredRef.current) {
        void writeWatchTelemetry(
          sessionsRef.current,
          ownerRef.current,
          inFlightFlushSessionsRef.current
        ).catch(() => undefined);
      }
      state.clearWorkout({ discarded: true });
      if (!createdByLiveStart) return;
      try {
        await deleteWorkout(sessionId);
      } catch (error) {
        addLog(
          `Failed to delete workout discarded on the watch: ${String(error)}`,
          'ERROR'
        );
        // Same notice the phone's own Discard gives: the workout is gone
        // from the live session but still sits in the diary.
        Toast.show({
          type: 'error',
          text1: i18n.t('workout.couldntDelete', {
            defaultValue: "Couldn't delete workout",
          }),
          text2: i18n.t('workout.remainsInDiary', {
            defaultValue: 'It remains in your diary.',
          }),
        });
      }
      if (entryDate != null) invalidateExerciseCache(queryClient, entryDate);
    },
    [
      clearDetachedChunkArrivalsForSession,
      clearDetachedTelemetryRetryTimer,
      clearFlushRetryTimer,
      enqueueAndFlushDetachedOp,
      resolveActiveOwnerForDetached,
    ]
  );

  // The phone's own readings share the watch's buffer, upload and restore
  // path: they are stored per exercise entry on the live session, posted when
  // the workout ends (or the server comes back) and kept on disk meanwhile.
  // The buffer is written at most every `PHONE_HEART_RATE_PERSIST_MS`, since a
  // reading arrives every few seconds and each write rewrites it whole.
  const lastPhonePersistRef = useRef(0);
  const ingestPhoneHeartRate = useCallback(
    (sessionId: string, sample: { t: string; bpm: number }): boolean => {
      // Before restore has merged the saved buffer, or with no account to
      // file it under, a write would replace what is already stored.
      if (!restoredRef.current || !ownerRef.current) return false;
      const live = useActiveWorkoutStore.getState();
      if (live.sessionId !== sessionId) return true;
      if (discardedSessionsRef.current.has(sessionId)) return true;
      const tagged =
        currentExerciseEntryId(live) ??
        (live.session?.exercises?.[0]
          ? String(live.session.exercises[0].id)
          : null);
      if (tagged == null) return true;
      let session = sessionsRef.current.get(sessionId);
      if (session == null) {
        session = createSessionTelemetry(entryDateOf(live.session));
        sessionsRef.current.set(sessionId, session);
      }
      // A reading can reach here long after it was taken (the phone locks
      // between sets), so the exercise comes from when it was measured, by the
      // same timeline the watch's batches use, not from the set that is active
      // now.
      const attributed = attributeWatchBatch({
        samples: [sample],
        taggedExerciseEntryId: tagged,
        steps: attributionSteps(live),
        completedAtBySetId: live.completedSetIds,
        startedAt: live.startedAt,
        activeSetId: live.activeSetId,
        now: Date.now(),
      });
      let added = false;
      for (const [exerciseEntryId, incoming] of attributed.samplesByExercise) {
        const existing = session.samples.get(exerciseEntryId) ?? [];
        const fresh = incoming.filter(
          (candidate) => !existing.some((have) => have.t === candidate.t)
        );
        if (fresh.length === 0) continue;
        session.samples.set(exerciseEntryId, existing.concat(fresh));
        noteHeartRateSource(session, exerciseEntryId, 'headphones');
        bumpEntryDirtyVersion(session, exerciseEntryId, 'hr');
        added = true;
      }
      if (!added) return true;
      session.unposted = true;
      syncPendingRef.current();
      const now = Date.now();
      if (now - lastPhonePersistRef.current >= PHONE_HEART_RATE_PERSIST_MS) {
        lastPhonePersistRef.current = now;
        void writeWatchTelemetry(
          sessionsRef.current,
          ownerRef.current,
          inFlightFlushSessionsRef.current
        ).catch(() => undefined);
      }
      return true;
    },
    [bumpEntryDirtyVersion]
  );

  const handlersRef = useRef({
    handleSetCompleted,
    handleSetUncompleted,
    handleHeartRateBatch,
    handleWorkoutStop,
    handleWorkoutDiscard,
    handleWorkoutEffort,
    flushHeartRate,
    flushAllDetachedOps,
    ensureDetachedOpsRestored,
    retryDetachedOps,
    clearDetachedRetryTimer,
  });
  useEffect(() => {
    handlersRef.current = {
      handleSetCompleted,
      handleSetUncompleted,
      handleHeartRateBatch,
      handleWorkoutStop,
      handleWorkoutDiscard,
      handleWorkoutEffort,
      flushHeartRate,
      flushAllDetachedOps,
      ensureDetachedOpsRestored,
      retryDetachedOps,
      clearDetachedRetryTimer,
    };
    flushHeartRateRef.current = flushHeartRate;
    retryDetachedOpsRef.current = retryDetachedOps;
    finishLiveWorkoutRef.current = finishLiveWorkoutFromWatch;
    handleSetCompletedRef.current = handleSetCompleted;
    handleSetUncompletedRef.current = handleSetUncompleted;
    handleWorkoutStopRef.current = handleWorkoutStop;
    presentNextStopConflictRef.current = presentNextStopConflict;
    handleHeartRateBatchRef.current = handleHeartRateBatch;
    onPendingChangeRef.current = onTelemetryPendingChange;
    onWatchFinishedRef.current = onWatchFinishedWorkout;
  });

  useEffect(() => {
    if (!enabled || !WatchConnectivity || !WatchConnectivity.isSupported())
      return;

    const setCompletedSub = WatchConnectivity.addListener(
      'onSetCompleted',
      (payload) => {
        void handlersRef.current.handleSetCompleted(payload);
      }
    );
    const setUncompletedSub = WatchConnectivity.addListener(
      'onSetUncompleted',
      (payload) => {
        void handlersRef.current.handleSetUncompleted(payload);
      }
    );
    const restChangedSub = WatchConnectivity.addListener(
      'onRestChanged',
      applyWatchRestChange
    );
    const setTimerStartedSub = WatchConnectivity.addListener(
      'onSetTimerStarted',
      applyWatchSetTimerStart
    );
    const setTimerStoppedSub = WatchConnectivity.addListener(
      'onSetTimerStopped',
      applyWatchSetTimerStop
    );
    const heartRateBatchSub = WatchConnectivity.addListener(
      'onHeartRateBatch',
      (payload) => {
        handlersRef.current.handleHeartRateBatch(payload);
      }
    );
    const workoutEffortSub = WatchConnectivity.addListener(
      'onWorkoutEffort',
      (payload) => {
        void handlersRef.current.handleWorkoutEffort(payload);
      }
    );
    const workoutStopSub = WatchConnectivity.addListener(
      'onWorkoutStop',
      (payload) => {
        void handlersRef.current.handleWorkoutStop(payload);
      }
    );

    // The wrist's current reading, ahead of the minute-old batch. Display
    // only: nothing is buffered, so a dropped message costs nothing.
    const liveHeartRateSub = WatchConnectivity.addListener(
      'onLiveHeartRate',
      (payload) => {
        if (payload.sessionId !== useActiveWorkoutStore.getState().sessionId)
          return;
        if (!(payload.bpm > 0) || !Number.isFinite(payload.at)) return;
        useLiveHeartRateStore.getState().record({
          sessionId: payload.sessionId,
          exerciseEntryId: payload.exerciseEntryId,
          bpm: Math.round(payload.bpm),
          at: payload.at,
        });
      }
    );
    // The wrist's rep count for the open set. Shown, never written to the set:
    // a written value would read on the watch as a number typed here.
    const liveRepsSub = WatchConnectivity.addListener(
      'onLiveReps',
      ({ sessionId, setId, reps }) => {
        if (sessionId !== useActiveWorkoutStore.getState().sessionId) return;
        if (!(reps > 0)) return;
        useLiveRepsStore.getState().record({
          sessionId,
          setId,
          reps: Math.round(reps),
          at: Date.now(),
        });
      }
    );
    const workoutDiscardSub = WatchConnectivity.addListener(
      'onWorkoutDiscard',
      (payload) => {
        void handlersRef.current.handleWorkoutDiscard(payload);
      }
    );

    return () => {
      workoutDiscardSub.remove();
      setCompletedSub.remove();
      setUncompletedSub.remove();
      restChangedSub.remove();
      setTimerStartedSub.remove();
      setTimerStoppedSub.remove();
      heartRateBatchSub.remove();
      liveHeartRateSub.remove();
      liveRepsSub.remove();
      workoutStopSub.remove();
      workoutEffortSub.remove();
    };
  }, [enabled]);

  // A batch can arrive before this hook is listening, and the in-memory
  // buffer dies with the process. The native queue and the saved buffer
  // cover those two gaps. Listeners are attached above, synchronously, so
  // this restore cannot miss one that lands while storage is being read.
  useEffect(() => {
    if (!enabled || !WatchConnectivity || !WatchConnectivity.isSupported())
      return;
    const native = WatchConnectivity;
    let cancelled = false;
    // True once the saved buffer is in the map. A retry must not merge it
    // a second time.
    let merged = false;
    let running = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let hydrationTimer: ReturnType<typeof setTimeout> | undefined;
    let stopHydration: (() => void) | undefined;
    const revSteps = detachedRevStepsRef.current;
    const settledOpIds = detachedSettledOpIdsRef.current;
    const revVersions = revChainVersionBySessionRef.current;
    const persistedRevVersions = persistedRevChainVersionBySessionRef.current;
    const confirmedProofIds = confirmedProofOpIdsRef.current;
    const pendingDetached = pendingDetachedBatchesRef.current;
    const detachedChunkArrivals = detachedChunkArrivalAtRef.current;
    const resolvingDetached = resolvingDetachedSessionsRef.current;
    const replayDuringResolve = replayRequestedDuringResolveRef.current;
    const syncPending = syncPendingRef.current;
    restoredRef.current = false;

    const errorText = (error: unknown): string =>
      error instanceof Error ? error.message : String(error);

    const replayPending = async (): Promise<void> => {
      if (cancelled || !restoredRef.current) return;
      if (typeof native.pendingHeartRateBatches !== 'function') return;
      const expectedOwner = ownerRef.current;
      const startEpoch = accountEpochRef.current;
      try {
        const retrySnapshot = new Map(retryDetachedSessionsRef.current);
        const pending = await native.pendingHeartRateBatches();
        if (cancelled) return;
        const pendingSessionIds = new Set(
          pending.map((batch) => batch.sessionId)
        );
        let clearedRetry = false;
        for (const [sid, snapshotToken] of retrySnapshot) {
          if (
            !pendingSessionIds.has(sid) &&
            retryDetachedSessionsRef.current.get(sid) === snapshotToken
          ) {
            retryDetachedSessionsRef.current.delete(sid);
            clearDetachedTelemetryRetryTimer(sid, true);
            clearedRetry = true;
          }
        }
        if (clearedRetry) syncPendingRef.current();
        // Apply everything, then write once and ack once. Writing per batch
        // re-encrypts the whole buffer each time, so a large backlog would
        // cost time quadratic in its size.
        const replay = {
          stored: [] as string[],
          dropped: [] as string[],
          flush: false,
        };
        replayRef.current = replay;
        try {
          for (const batch of pending) {
            handlersRef.current.handleHeartRateBatch(batch);
          }
        } finally {
          replayRef.current = null;
        }
        // Snapshot the dirty buffer synchronously BEFORE `flushHeartRate`
        // clears `session.unposted` so disk never records `unposted: false`
        // ahead of a successful attach; `writeWatchTelemetry` queues writes in
        // call order while `flushHeartRate` starts without blocking on storage.
        const persistStored =
          replay.stored.length > 0
            ? writeWatchTelemetry(
                sessionsRef.current,
                ownerRef.current,
                inFlightFlushSessionsRef.current
              )
            : null;
        if (persistStored) void persistStored.catch(() => undefined);
        // One flush for every late batch replay applied. It posts from the
        // map, so it does not wait for the save below.
        if (replay.flush) void handlersRef.current.flushHeartRate();
        if (replay.dropped.length > 0) {
          await native.ackHeartRateBatches(replay.dropped);
          if (cancelled) return;
        }
        if (persistStored) {
          // Ack only once the dirty buffer that holds these batches is saved.
          // If the write fails they stay queued, and their stored client ids
          // keep a later replay from adding their energy twice.
          await persistStored;
          if (cancelled) return;
          await native.ackHeartRateBatches(replay.stored);
        }
        if (typeof native.takeDroppedHeartRateBatchCount !== 'function') return;
        const dropped = await native.takeDroppedHeartRateBatchCount();
        if (dropped > 0) {
          addLog(
            `Watch heart-rate queue dropped ${dropped} batch(es): over the queue cap, malformed, or received with no active server config`,
            'WARNING'
          );
        }
      } catch (error) {
        addLog(
          `Watch heart-rate replay failed; batches stay queued: ${errorText(error)}`,
          'WARNING'
        );
        if (
          !cancelled &&
          mountedRef.current &&
          restoredRef.current &&
          expectedOwner != null &&
          ownerRef.current === expectedOwner &&
          accountEpochRef.current === startEpoch
        ) {
          for (const sid of retryDetachedSessionsRef.current.keys()) {
            if (!detachedTelemetryRetryTimersRef.current.has(sid)) {
              scheduleDetachedTelemetryRetry(sid, expectedOwner, startEpoch);
            }
          }
        }
      }
    };
    replayPendingRef.current = replayPending;

    // A failed read must not replay or ack the native queue. Those batches
    // are the copy that survives until storage works again, so try again.
    const scheduleRetry = (reason: string): void => {
      if (cancelled) return;
      const delay =
        RESTORE_RETRY_DELAYS_MS[
          Math.min(attempt, RESTORE_RETRY_DELAYS_MS.length - 1)
        ];
      attempt += 1;
      addLog(
        `Watch telemetry restore failed; native queue kept, retrying in ${Math.round(
          delay / 1000
        )}s: ${reason}`,
        'WARNING'
      );
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        void restore();
      }, delay);
    };

    const finishRestore = (shouldFlush: boolean): void => {
      if (cancelled || restoredRef.current) return;
      if (hydrationTimer) clearTimeout(hydrationTimer);
      const liveId = useActiveWorkoutStore.getState().sessionId;
      for (const [sessionId, session] of sessionsRef.current) {
        if (sessionId === liveId) {
          session.endedAt = null;
        } else if (session.endedAt == null) {
          // Killed while this workout was live. Leaving endedAt null makes
          // pruning treat it as still in progress. If the store loads late
          // and this is the live session, tracking it clears endedAt again.
          session.endedAt = Date.now();
        }
      }
      restoredRef.current = true;
      // Persist the merged buffer before replay. A batch still in the
      // native queue is applied by that replay, which writes again.
      void writeWatchTelemetry(
        sessionsRef.current,
        ownerRef.current,
        inFlightFlushSessionsRef.current
      ).catch(() => undefined);
      const hasUnpostedSession =
        shouldFlush ||
        [...sessionsRef.current.values()].some((session) => session.unposted);
      if (hasUnpostedSession) {
        syncPendingRef.current();
        void handlersRef.current.flushHeartRate();
      }
      void handlersRef.current.flushAllDetachedOps();
      void replayPending();
    };

    const attemptRestore = async (): Promise<void> => {
      // Nothing may be read or replayed until the previous identity's
      // telemetry is gone.
      if (!(await settleWatchTelemetryPurges())) {
        if (!cancelled) {
          scheduleRetry("the previous account's telemetry could not be purged");
        }
        return;
      }
      if (cancelled) return;
      let ownerId: string | null;
      try {
        ownerId = await getActiveServerConfigId();
      } catch (error) {
        scheduleRetry(errorText(error));
        return;
      }
      if (cancelled) return;
      ownerRef.current = ownerId;
      detachedStorageGenerationRef.current = ownerId
        ? { ownerId, generation: getWatchDetachedStorageGeneration(ownerId) }
        : null;
      if (typeof native.setTelemetryOwner === 'function') {
        try {
          await native.setTelemetryOwner(ownerId ?? '');
        } catch (error) {
          // A stale native owner would stamp new batches for the wrong
          // config, so do not go on until it has taken the new one.
          scheduleRetry(errorText(error));
          return;
        }
      }
      if (cancelled) return;
      // No active config: nothing can be posted or saved. An account switch
      // runs this again.
      if (!ownerId) return;
      let saved: Awaited<ReturnType<typeof readWatchTelemetry>>;
      try {
        saved = await readWatchTelemetry(createSessionTelemetry, ownerId);
      } catch (error) {
        scheduleRetry(errorText(error));
        return;
      }
      if (cancelled) return;
      const shouldFlush = mergeWatchTelemetry(
        sessionsRef.current,
        saved,
        createSessionTelemetry
      );
      for (const sid of saved.keys()) {
        const mergedSession = sessionsRef.current.get(sid);
        if (mergedSession) {
          resetSessionVersionsAfterRestore(mergedSession);
        }
      }
      for (const discarded of discardedSessionsRef.current) {
        sessionsRef.current.delete(discarded);
      }
      // Restore any persisted detached watch-started workout fallback ops for
      // this server config BEFORE processing or persisting buffered events, so
      // newer arrivals merge strictly after saved operations. If the read
      // fails, ensureDetachedOpsRestored keeps detachedRestoredRef false and
      // schedules a retry (plus foreground/reconnect retries).
      const restoreEpoch = detachedEpochRef.current;
      await handlersRef.current.ensureDetachedOpsRestored(
        ownerId,
        restoreEpoch
      );
      if (cancelled) return;
      for (const [sid, armedTimestamps] of pendingArmedDiscardsRef.current) {
        const restoredSession = sessionsRef.current.get(sid);
        if (!restoredSession) continue;
        let matched = false;
        for (const armedAt of armedTimestamps) {
          if (
            restoredSession.armedAt == null ||
            Math.abs(armedAt - restoredSession.armedAt) <= 2000
          ) {
            matched = true;
            break;
          }
        }
        if (matched) {
          sessionsRef.current.delete(sid);
          discardedSessionsRef.current.add(sid);
        }
      }
      pendingArmedDiscardsRef.current.clear();
      merged = true;
      // Subscribe before the hydrated check. A finish that lands in between
      // still runs the restore once, and not before the phone knows which
      // session is live.
      stopHydration = useActiveWorkoutStore.persist.onFinishHydration(() => {
        if (restoredRef.current) {
          // Restore went ahead without the store. Batches it left queued
          // for a session it could not recognise yet can be applied now.
          void replayPending();
        } else {
          finishRestore(shouldFlush);
        }
      });
      if (useActiveWorkoutStore.persist.hasHydrated()) {
        finishRestore(shouldFlush);
        return;
      }
      hydrationTimer = setTimeout(() => {
        hydrationTimer = undefined;
        if (restoredRef.current) return;
        addLog(
          'Workout store has not loaded; restoring watch telemetry without it',
          'WARNING'
        );
        finishRestore(shouldFlush);
      }, HYDRATION_WAIT_MS);
    };

    const restore = async (): Promise<void> => {
      if (cancelled || running || merged) return;
      running = true;
      try {
        await attemptRestore();
      } finally {
        running = false;
      }
    };

    // Coming back to the foreground is when a failed read is most likely to
    // work (the phone was unlocked), and when batch files that could not be
    // read before the first unlock become readable.
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || cancelled) return;
      if (restoredRef.current) {
        void replayPending();
        void handlersRef.current.flushAllDetachedOps();
        presentNextStopConflictRef.current();
      } else if (!merged && !running) {
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = undefined;
        void restore();
      }
    });

    void restore();
    return () => {
      cancelled = true;
      restoredRef.current = false;
      pendingDetached.clear();
      detachedChunkArrivals.clear();
      resolvingDetached.clear();
      replayDuringResolve.clear();
      detachedEpochRef.current += 1;
      detachedRestoredRef.current = false;
      detachedRestorePromiseRef.current = null;
      stopConflictsRestoredRef.current = false;
      stopConflictsRestorePromiseRef.current = null;
      stopConflictsDirtyRef.current = false;
      detachedStorageGenerationRef.current = null;
      bufferedDetachedOpsRef.current = [];
      revSteps.clear();
      settledOpIds.clear();
      revVersions.clear();
      persistedRevVersions.clear();
      confirmedProofIds.clear();
      activeStopConflictAlertTokenRef.current = null;
      handlersRef.current.clearDetachedRetryTimer();
      replayPendingRef.current = () => Promise.resolve();
      if (retryTimer) clearTimeout(retryTimer);
      if (hydrationTimer) clearTimeout(hydrationTimer);
      clearAllDetachedTelemetryRetryTimers();
      clearAllFlushRetryTimers();
      stopHydration?.();
      appStateSub.remove();
      syncPending();
    };
  }, [
    clearAllDetachedTelemetryRetryTimers,
    clearAllFlushRetryTimers,
    clearDetachedTelemetryRetryTimer,
    resetSessionVersionsAfterRestore,
    scheduleDetachedTelemetryRetry,
    enabled,
    accountEpoch,
  ]);

  useEffect(() => {
    mountedRef.current = true;
    const pendingDetached = pendingDetachedBatchesRef.current;
    const detachedChunkArrivals = detachedChunkArrivalAtRef.current;
    const resolvingDetached = resolvingDetachedSessionsRef.current;
    const retryDetached = retryDetachedSessionsRef.current;
    const replayDuringResolve = replayRequestedDuringResolveRef.current;
    const inFlightFlushes = inFlightFlushSessionsRef.current;
    const inFlightEntries = inFlightFlushEntriesRef.current;
    const pendingArmedDiscards = pendingArmedDiscardsRef.current;
    return () => {
      mountedRef.current = false;
      pendingDetached.clear();
      detachedChunkArrivals.clear();
      resolvingDetached.clear();
      retryDetached.clear();
      clearAllDetachedTelemetryRetryTimers();
      clearAllFlushRetryTimers();
      replayDuringResolve.clear();
      inFlightFlushes.clear();
      inFlightEntries.clear();
      sessionEntryVersionsRef.current = new WeakMap();
      pendingArmedDiscards.clear();
    };
  }, [clearAllDetachedTelemetryRetryTimers, clearAllFlushRetryTimers]);

  useEffect(() => {
    return setWatchTelemetryAccountSwitchHandler(() => {
      // The purge of the outgoing configs is already queued by the time this
      // runs, and restore waits for it. Drop what memory holds.
      detachedEpochRef.current += 1;
      detachedRestoredRef.current = false;
      detachedRestorePromiseRef.current = null;
      stopConflictsRestoredRef.current = false;
      stopConflictsRestorePromiseRef.current = null;
      stopConflictsDirtyRef.current = false;
      detachedStorageGenerationRef.current = null;
      bufferedDetachedOpsRef.current = [];
      detachedRevStepsRef.current.clear();
      detachedSettledOpIdsRef.current.clear();
      revChainVersionBySessionRef.current.clear();
      persistedRevChainVersionBySessionRef.current.clear();
      confirmedProofOpIdsRef.current.clear();
      handlersRef.current.clearDetachedRetryTimer();
      sessionsRef.current.clear();
      pendingDetachedOpsRef.current.clear();
      pendingLiveDetachedOpsRef.current.clear();
      pendingLiveStopsRef.current.clear();
      deferredLivePreflightEventsRef.current.clear();
      deferredPreflightDrainRef.current = null;
      replayedDeferredCompleteAtRef.current.clear();
      detachedStopHandoffRunKeyByOpIdRef.current.clear();
      pendingClearHandoffsRef.current.clear();
      confirmedStampAwaitingConfigRef.current.clear();
      if (useActiveWorkoutStore.getState().confirmedWatchStampHandoff != null) {
        useActiveWorkoutStore.setState({ confirmedWatchStampHandoff: null });
      }
      settledLiveStopKeysRef.current.clear();
      detachedStopConflictsRef.current.clear();
      activeStopConflictAlertTokenRef.current = null;
      unpersistedQueueRemovalsRef.current.clear();
      pendingNativeAcksRef.current.clear();
      pendingDetachedBatchesRef.current.clear();
      detachedChunkArrivalAtRef.current.clear();
      resolvingDetachedSessionsRef.current.clear();
      retryDetachedSessionsRef.current.clear();
      clearAllDetachedTelemetryRetryTimers();
      clearAllFlushRetryTimers();
      replayRequestedDuringResolveRef.current.clear();
      inFlightFlushSessionsRef.current.clear();
      inFlightFlushEntriesRef.current.clear();
      sessionEntryVersionsRef.current = new WeakMap();
      pendingArmedDiscardsRef.current.clear();
      restoredRef.current = false;
      ownerRef.current = null;
      accountEpochRef.current += 1;
      syncPendingRef.current();
      setAccountEpoch((epoch) => epoch + 1);
    });
  }, [clearAllDetachedTelemetryRetryTimers, clearAllFlushRetryTimers]);

  // Listeners stay on while offline so batches are not dropped. Attach
  // cannot succeed until the API is reachable, so retry the buffered series,
  // any unverified detached watch-started batches, and any pending detached
  // watch workout ops the moment the server returns.
  useEffect(() => {
    if (!enabled || !serverConnected) return;
    handlersRef.current.clearDetachedRetryTimer();
    clearAllFlushRetryTimers();
    void replayPendingRef.current();
    void handlersRef.current.flushHeartRate();
    void handlersRef.current.flushAllDetachedOps();
  }, [clearAllFlushRetryTimers, enabled, serverConnected]);

  // The other way a workout ends: the wearer finished (or discarded) it on
  // the PHONE. The watch has no idea that happened, so without this it keeps
  // an HKWorkoutSession running against a closed session and every sample it
  // captured sits in the buffer until the app is killed. Watching the store
  // rather than hooking the finish screen catches every exit — finish,
  // discard, and "Clear & Start" superseding one workout with another.
  useEffect(() => {
    if (!enabled || !WatchConnectivity || !WatchConnectivity.isSupported())
      return;

    // A newly live session is tracked from the moment it starts rather than
    // when its first batch arrives, so a workout too short to have produced
    // one (they are a minute apart) still has its session recognised when
    // the final drain shows up after the phone has already ended it.
    const track = (
      sessionId: string,
      session: { entry_date?: string | null } | null | undefined,
      watchArmedAt: number | null
    ): void => {
      const existing = sessionsRef.current.get(sessionId);
      if (existing) {
        if (watchArmedAt != null) {
          existing.armedAt = watchArmedAt;
        }
        // Restore may have marked it ended before the store rehydrated.
        if (existing.endedAt != null) {
          existing.endedAt = null;
          void writeWatchTelemetry(
            sessionsRef.current,
            ownerRef.current,
            inFlightFlushSessionsRef.current
          ).catch(() => undefined);
        }
        return;
      }
      const next = createSessionTelemetry(entryDateOf(session));
      next.armedAt = watchArmedAt;
      sessionsRef.current.set(sessionId, next);
      pruneSessions();
    };

    const current = useActiveWorkoutStore.getState();
    if (current.sessionId != null) {
      track(current.sessionId, current.session, current.watchArmedAt);
    }

    const completePendingPostStampFinish = (
      state: ReturnType<typeof useActiveWorkoutStore.getState>
    ): boolean => {
      const pending = state.pendingWatchPostStampFinish;
      if (!pending) return false;
      if (!hasMatchingPendingPostStampFinish(state)) {
        useActiveWorkoutStore.setState({ pendingWatchPostStampFinish: null });
        return false;
      }
      if (
        state.hasUnsavedChanges ||
        state.pendingCreate != null ||
        (state.session?.exercises.length ?? 0) === 0
      ) {
        return false;
      }
      if (state.session?.finished_at == null) {
        useActiveWorkoutStore.setState({ pendingWatchPostStampFinish: null });
        return false;
      }
      const entryDate = entryDateOf(state.session);
      if (entryDate != null) {
        invalidateExerciseCache(queryClient, entryDate);
      }
      const finishedAtMs =
        parseFinishedAtMs(state.session.finished_at) ??
        parseFinishedAtMs(pending.finishedAt);
      const celebration = buildWorkoutCelebration(state, finishedAtMs);
      watchStoppedSessionsRef.current.add(pending.sessionId);
      useActiveWorkoutStore.getState().clearWorkout();
      onWatchFinishedRef.current?.(celebration, pending.sessionId);
      return true;
    };

    const unsubscribe = useActiveWorkoutStore.subscribe((state, prevState) => {
      if (
        state.sessionId != null &&
        state.sessionId === prevState.sessionId &&
        prevState.hasUnsavedChanges &&
        !state.hasUnsavedChanges &&
        state.pendingCreate == null &&
        (state.session?.exercises.length ?? 0) > 0 &&
        pendingLiveDetachedOpsRef.current.size > 0
      ) {
        let markedAny = false;
        for (const entry of pendingLiveDetachedOpsRef.current.values()) {
          if (
            entry.op.sessionId === state.sessionId &&
            !entry.saveConfirmed &&
            !entry.needsReplayVerification
          ) {
            entry.saveConfirmed = true;
            markedAny = true;
          }
        }
        if (markedAny) {
          void handlersRef.current.flushAllDetachedOps();
        }
      }
      if (
        state.pendingWatchPostStampFinish != null &&
        completePendingPostStampFinish(state)
      ) {
        return;
      }
      if (state.sessionId === prevState.sessionId) {
        if (
          state.sessionId != null &&
          state.watchArmedAt !== prevState.watchArmedAt
        ) {
          if (state.watchArmedAt != null) {
            pendingArmedDiscardsRef.current.delete(state.sessionId);
          }
          const tracked = sessionsRef.current.get(state.sessionId);
          if (tracked) tracked.armedAt = state.watchArmedAt;
        }
        return;
      }
      const ended = prevState.sessionId;
      if (ended !== null && consumeWorkoutDiscarded(ended)) {
        // Thrown away on the phone: the watch drops its workout without saving
        // it to Health, and nothing it buffered is attached to a session that
        // no longer exists.
        const heldEnded = pendingDetachedBatchesRef.current.get(ended) ?? [];
        discardedSessionsRef.current.add(ended);
        sessionsRef.current.delete(ended);
        pendingDetachedBatchesRef.current.delete(ended);
        clearDetachedChunkArrivalsForSession(ended);
        resolvingDetachedSessionsRef.current.delete(ended);
        retryDetachedSessionsRef.current.delete(ended);
        clearDetachedTelemetryRetryTimer(ended, true);
        clearFlushRetryTimer(ended, true);
        replayRequestedDuringResolveRef.current.delete(ended);
        const heldEndedAckIds = heldEnded
          .map(({ payload: b }) => b.clientId || b.queueId)
          .filter((id): id is string => Boolean(id));
        if (heldEndedAckIds.length > 0) {
          const ack = WatchConnectivity?.ackHeartRateBatches?.(heldEndedAckIds);
          if (ack) void ack.catch(() => undefined);
        }
        syncPendingRef.current();
        if (
          pendingLiveDetachedOpsRef.current.size > 0 ||
          pendingLiveStopsRef.current.size > 0
        ) {
          void handlersRef.current.flushAllDetachedOps();
        }
        if (isWatchPairedForSend()) {
          void WatchConnectivity?.stopWorkout(
            ended,
            new Date().toISOString(),
            true
          );
        }
        if (retryDetachedSessionsRef.current.size > 0) {
          void replayPendingRef.current();
        }
      } else if (ended !== null) {
        const endedSession = sessionsRef.current.get(ended);
        if (endedSession) {
          endedSession.endedAt = Date.now();
          endedSession.armedAt =
            prevState.watchArmedAt ?? endedSession.armedAt ?? null;
          endedSession.attribution = {
            steps: attributionSteps(prevState),
            completedAtBySetId: { ...prevState.completedSetIds },
            startedAt: prevState.startedAt,
            activeSetId: prevState.activeSetId,
          };
        }
        if (
          !watchStoppedSessionsRef.current.delete(ended) &&
          isWatchPairedForSend()
        ) {
          void WatchConnectivity?.stopWorkout(
            ended,
            new Date().toISOString(),
            false
          );
        }
        // Posts what has arrived so far. The watch answers that stop signal
        // with its own final drain, which lands afterwards and re-posts the
        // completed series — see `handleHeartRateBatch`.
        void handlersRef.current.flushHeartRate();
        if (
          endedSession &&
          !endedSession.unposted &&
          retryDetachedSessionsRef.current.size > 0
        ) {
          void replayPendingRef.current();
        }
      }
      if (state.sessionId !== null) {
        // The same diary session can be opened again after a discard. Its
        // new run is a fresh arm, so an old discard must not drop its data.
        discardedSessionsRef.current.delete(state.sessionId);
        pendingArmedDiscardsRef.current.delete(state.sessionId);
        watchStoppedSessionsRef.current.delete(state.sessionId);
        track(state.sessionId, state.session, state.watchArmedAt);
      }
    });
    completePendingPostStampFinish(useActiveWorkoutStore.getState());
    return unsubscribe;
  }, [
    clearDetachedChunkArrivalsForSession,
    clearDetachedTelemetryRetryTimer,
    clearFlushRetryTimer,
    enabled,
    pruneSessions,
  ]);

  return { ingestPhoneHeartRate };
}
