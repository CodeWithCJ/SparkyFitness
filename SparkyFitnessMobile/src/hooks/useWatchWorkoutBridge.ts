import AsyncStorage from '@react-native-async-storage/async-storage';
import { isSessionAwaitingServer } from '../offline/sessionAwaitingServer';
import { queueActiveWorkoutForUpload } from '../offline/workoutHandOver';
import { checkServerConnection } from '../services/api/healthDataApi';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import Toast from 'react-native-toast-message';
import WatchConnectivity, {
  type WatchSetCompletedPayload,
  type WatchSetUncompletedPayload,
  type WatchRestChangedPayload,
  type WatchSetTimerStartedPayload,
  type WatchSetTimerStoppedPayload,
  type WatchHeartRateBatchPayload,
  type WatchWorkoutEffortPayload,
  type WatchWorkoutStopPayload,
  type WatchWorkoutDiscardPayload,
} from '../../modules/watch-connectivity';
import {
  consumeWorkoutDiscarded,
  useActiveWorkoutStore,
  type ActiveSetPatch,
} from '../stores/activeWorkoutStore';
import {
  newestHeartRateSample,
  useLiveHeartRateStore,
  useLiveWorkoutEnergyStore,
} from '../stores/liveHeartRateStore';
import { saveActiveWorkoutSession } from './useActiveWorkoutAutosave';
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
  type PresetSessionExerciseRequest,
  type PresetSessionResponse,
} from '@workspace/shared';
import i18n from '../localization/i18n';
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
  mergeWatchTelemetry,
  readWatchTelemetry,
  setWatchTelemetryAccountSwitchHandler,
  settleWatchTelemetryPurges,
  watchDetachedRevChainKey,
  watchDetachedWorkoutOpsKey,
  writeWatchTelemetry,
  type WatchTelemetrySessionState,
} from '../utils/watchTelemetryPersistence';
import {
  getActiveServerConfig,
  getActiveServerConfigId,
  type ServerConfig,
} from '../services/storage';

type SessionTelemetry = WatchTelemetrySessionState;

type DetachedSetMutationOp =
  | {
      kind: 'complete';
      opId: string;
      ownerId: string;
      sessionId: string;
      payload: WatchSetCompletedPayload;
    }
  | {
      kind: 'uncomplete';
      opId: string;
      ownerId: string;
      sessionId: string;
      payload: WatchSetUncompletedPayload;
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

type DetachedWriteResult = 'applied' | 'terminal' | 'retryable' | 'aborted';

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

function ackNativeDetachedOp(op: DetachedQueuedOp): void {
  if (typeof WatchConnectivity?.ackDetachedWorkoutEvent !== 'function') return;
  void WatchConnectivity.ackDetachedWorkoutEvent(
    nativeTypeForDetachedOp(op),
    op.ownerId,
    op.opId
  ).catch(() => undefined);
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
// How long restore waits for the workout store to load before going on
// without it. zustand never reports a load that failed as finished.
const HYDRATION_WAIT_MS = 10_000;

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
  const now = Date.now();
  const reason =
    state.sessionId !== payload.sessionId
      ? 'another session'
      : state.completedSetIds[payload.setId] != null
        ? 'set already logged'
        : !Number.isFinite(payload.startedAt)
          ? 'bad start time'
          : now - payload.startedAt > MAX_WATCH_TIMER_AGE_MS
            ? 'too old'
            : null;
  if (reason != null) {
    addLog(
      `Watch timer start ignored: ${reason} (set ${payload.setId})`,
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
  const before = state.setTimerStartedAt[payload.setId];
  const stored = Math.min(payload.startedAt, now);
  state.startSetTimer(payload.setId, stored);
  const after =
    useActiveWorkoutStore.getState().setTimerStartedAt[payload.setId];
  if (before == null && after != null) {
    if (after !== payload.startedAt) {
      clampedWatchTimerStart.set(payload.setId, {
        raw: payload.startedAt,
        stored: after,
      });
    } else {
      clampedWatchTimerStart.delete(payload.setId);
    }
  }
  addLog(`Watch started the timer for set ${payload.setId}`, 'DEBUG');
}

/** The wearer stopped the stopwatch on the watch: stop the phone's too. */
function applyWatchSetTimerStop(payload: WatchSetTimerStoppedPayload): void {
  const state = useActiveWorkoutStore.getState();
  const active = state.setTimerStartedAt[payload.setId];
  const clamped = clampedWatchTimerStart.get(payload.setId);
  const sameRun =
    active != null &&
    Number.isFinite(payload.startedAt) &&
    (sameTimerRun(active, payload.startedAt) ||
      (clamped != null &&
        clamped.stored === active &&
        sameTimerRun(clamped.raw, payload.startedAt)));
  if (
    state.sessionId !== payload.sessionId ||
    state.completedSetIds[payload.setId] != null ||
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
  clampedWatchTimerStart.delete(payload.setId);
  // Drop the running phone timer, then keep the time the wrist measured.
  state.clearSetTimer(payload.setId);
  state.updateSetField(payload.setId, {
    duration: Math.round(payload.seconds),
  });
  addLog(`Watch stopped the timer for set ${payload.setId}`, 'DEBUG');
}

export function useWatchWorkoutBridge(
  enabled: boolean,
  serverConnected: boolean = true,
  onTelemetryPendingChange?: (pending: boolean) => void,
  onWatchFinishedWorkout?: (
    celebration: WorkoutCelebration | null,
    sessionId: string
  ) => void
): void {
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
    // A rating or detached watch-started fallback op still waiting on the
    // server keeps the connection poll alive too.
    if (pendingEffortsRef.current.size > 0) pending = true;
    for (const ops of pendingDetachedOpsRef.current.values()) {
      if (ops.length > 0) {
        pending = true;
        break;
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
  const detachedRevChainRef = useRef<
    Map<string, { baseRevision: number; currentRevision: number }>
  >(new Map());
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
  const flushHeartRateRef = useRef<() => Promise<void>>(() =>
    Promise.resolve()
  );
  const retryDetachedOpsRef = useRef<() => Promise<void>>(() =>
    Promise.resolve()
  );
  const finishLiveWorkoutRef = useRef<
    (
      payload: WatchWorkoutStopPayload
    ) => Promise<'settled' | 'retryable' | 'not_live'>
  >(() => Promise.resolve('not_live'));

  const clearDetachedRetryTimer = useCallback((): void => {
    if (detachedRetryTimerRef.current != null) {
      clearTimeout(detachedRetryTimerRef.current);
      detachedRetryTimerRef.current = null;
    }
    detachedRetryAttemptRef.current = 0;
  }, []);

  const persistDetachedRevChain = useCallback(
    async (ownerId: string, expectedEpoch: number): Promise<void> => {
      if (!ownerId || !detachedRestoredRef.current) return;
      if (detachedEpochRef.current !== expectedEpoch) return;
      const entries = [...detachedRevChainRef.current.entries()].slice(-16);
      try {
        if (detachedEpochRef.current !== expectedEpoch) return;
        const key = watchDetachedRevChainKey(ownerId);
        if (entries.length === 0) {
          await AsyncStorage.removeItem(key);
        } else {
          await AsyncStorage.setItem(key, JSON.stringify(entries));
        }
      } catch {
        // Best-effort cache for revision provenance across restarts.
      }
    },
    []
  );

  const resolveWatchRevisionChain = useCallback(
    (sessionId: string, watchExpectedRev: number): number => {
      const chain = detachedRevChainRef.current.get(sessionId);
      if (chain && chain.baseRevision === watchExpectedRev) {
        return chain.currentRevision;
      }
      return watchExpectedRev;
    },
    []
  );

  const persistDetachedOps = useCallback(
    async (ownerId: string, expectedEpoch: number): Promise<boolean> => {
      if (!ownerId || !detachedRestoredRef.current) return false;
      if (detachedEpochRef.current !== expectedEpoch) return false;
      const flat: DetachedQueuedOp[] = [];
      for (const ops of pendingDetachedOpsRef.current.values()) {
        for (const op of ops) {
          if (op.ownerId === ownerId) flat.push(op);
        }
      }
      try {
        if (detachedEpochRef.current !== expectedEpoch) return false;
        const key = watchDetachedWorkoutOpsKey(ownerId);
        if (flat.length === 0) {
          await AsyncStorage.removeItem(key);
        } else {
          await AsyncStorage.setItem(key, JSON.stringify(flat));
        }
        return true;
      } catch {
        // In-memory queue still retries on reconnect; keep native copy unacked.
        return false;
      }
    },
    []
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
            };
          }
        | { status: 'noop' }
        | { status: 'cannot_apply' },
      options?: {
        checkBeforePut?: (
          serverSession: PresetSessionResponse,
          attempt: number,
          firstRevision?: number
        ) => boolean;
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
        const fetchedRev =
          serverSession.revision != null
            ? Number(serverSession.revision)
            : undefined;
        if (attempt === 0) {
          firstRevision = fetchedRev;
        }
        const plan = buildPatch(serverSession);
        if (plan.status === 'noop') {
          return 'applied';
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
        if (
          options?.checkBeforePut &&
          !options.checkBeforePut(serverSession, attempt, firstRevision)
        ) {
          return 'aborted';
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
          if (
            fetchedRev != null &&
            detachedEpochRef.current === expectedEpoch
          ) {
            const postPutRev =
              updated?.revision != null
                ? Number(updated.revision)
                : fetchedRev + 1;
            const prevChain = detachedRevChainRef.current.get(sessionId);
            if (!prevChain) {
              detachedRevChainRef.current.set(sessionId, {
                baseRevision: fetchedRev,
                currentRevision: postPutRev,
              });
            } else if (prevChain.currentRevision === fetchedRev) {
              prevChain.currentRevision = postPutRev;
            } else {
              // Another device modified the session between watch-handoff PUTs.
              detachedRevChainRef.current.delete(sessionId);
            }
            void persistDetachedRevChain(expectedOwnerId, expectedEpoch);
          }
          const entryDate = entryDateOf(serverSession);
          if (entryDate != null) {
            invalidateExerciseCache(queryClient, entryDate);
          }
          return 'applied';
        } catch (error) {
          if (
            attempt === 0 &&
            error instanceof ApiError &&
            error.statusCode === 409
          ) {
            continue;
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
    [persistDetachedRevChain, resolvePinnedServerConfig]
  );

  const applyDetachedMutationsToExercises = (
    serverSession: PresetSessionResponse,
    mutations: DetachedSetMutationOp[],
    elapsedSeconds?: number,
    allowDurationBackfill = false
  ): {
    exercises: PresetSessionExerciseRequest[];
    unmatchedSetOpIds: Set<string>;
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
    let anyDuration = false;
    let anySetChanged = false;
    const completedExerciseIndices: number[] = [];
    const affectsCalorieEstimateFlags: boolean[] = [];
    const derivedZeroCaloriesFlags: boolean[] = [];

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
                  exerciseAffectsCalories = true;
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
                const applyRpeOnly = p.rpeOnly === true && alreadyCompleted;
                const validRpe =
                  p.rpe != null &&
                  Number.isFinite(p.rpe) &&
                  p.rpe >= 1 &&
                  p.rpe <= 10
                    ? p.rpe
                    : undefined;
                if (!applyRpeOnly) {
                  if (p.reps != null) reps = p.reps;
                  if (p.weightKg != null) weight = p.weightKg;
                  if (p.duration != null) duration = Math.round(p.duration);
                  if (p.distanceKm != null) distance = p.distanceKm;
                  completedAt = p.completedAt ?? new Date().toISOString();
                  exerciseAffectsCalories = true;
                  anySetChanged = true;
                }
                if (validRpe !== undefined && validRpe !== rpe) {
                  rpe = validRpe;
                  anySetChanged = true;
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
        const hasActiveCalories =
          exercise.active_calories != null && exercise.active_calories > 0;
        const finiteCalories =
          exercise.calories_burned != null &&
          Number.isFinite(exercise.calories_burned) &&
          exercise.calories_burned >= 0;
        derivedZeroCaloriesFlags.push(
          !hasActiveCalories &&
            dur <= 0 &&
            finiteCalories &&
            exercise.calories_burned === 0
        );
        const preserveManualCalories =
          !exerciseAffectsCalories && !hasActiveCalories && finiteCalories;

        return {
          id: exercise.id,
          exercise_id: exercise.exercise_id,
          sort_order: index,
          duration_minutes: dur,
          ...(preserveManualCalories
            ? { calories_burned: exercise.calories_burned }
            : {}),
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
              affectsCalorieEstimateFlags[idx] ||
              derivedZeroCaloriesFlags[idx]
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
      anySetChanged,
    };
  };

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
      const remaining = current.filter((op) => !opIds.has(op.opId));
      if (remaining.length === 0) {
        pendingDetachedOpsRef.current.delete(sessionId);
      } else {
        pendingDetachedOpsRef.current.set(sessionId, remaining);
      }
      if (pendingDetachedOpsRef.current.size === 0) {
        clearDetachedRetryTimer();
      }
      await persistDetachedOps(ownerId, expectedEpoch);
      syncPendingRef.current();
    },
    [clearDetachedRetryTimer, persistDetachedOps]
  );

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

  const flushDetachedSessionOps = useCallback(
    (
      sessionId: string,
      ownerId: string,
      expectedEpoch = detachedEpochRef.current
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
          ).filter((op) => op.ownerId === ownerId);
          if (queue.length === 0) return;

          const confirmDiscardRemoved = async (): Promise<void> => {
            if (detachedEpochRef.current !== expectedEpoch) return;
            discardedSessionsRef.current.add(sessionId);
            if (detachedRevChainRef.current.delete(sessionId)) {
              void persistDetachedRevChain(ownerId, expectedEpoch);
            }
            const hadTelemetry = sessionsRef.current.delete(sessionId);
            if (hadTelemetry && restoredRef.current) {
              await writeWatchTelemetry(
                sessionsRef.current,
                ownerRef.current
              ).catch(() => undefined);
              if (detachedEpochRef.current !== expectedEpoch) return;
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
          const discardOp = queue.find(
            (op): op is Extract<DetachedQueuedOp, { kind: 'discard' }> =>
              op.kind === 'discard'
          );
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
            const effectiveExpectedRev = resolveWatchRevisionChain(
              sessionId,
              pinnedExpectedRev
            );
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
            let entryId = head.payload.exerciseEntryId?.trim() || undefined;
            let entryDate: string | null = null;
            try {
              if (!entryId) {
                const serverSession = await getWorkout(sessionId, pinnedConfig);
                if (detachedEpochRef.current !== expectedEpoch) return;
                entryDate = entryDateOf(serverSession);
                entryId = serverSession.exercises[0]?.id;
              }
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
              if (entryDate == null) {
                const serverSession = await getWorkout(
                  sessionId,
                  effortConfigResult.config
                ).catch(() => null);
                entryDate = entryDateOf(serverSession) ?? getTodayDate();
              }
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

          // Collect leading set mutations plus an immediately following stop so
          // pending set changes and finished_at apply atomically in order.
          const setBatch: DetachedSetMutationOp[] = [];
          let stopOp: Extract<DetachedQueuedOp, { kind: 'stop' }> | undefined;
          for (const op of queue) {
            if (op.kind === 'complete' || op.kind === 'uncomplete') {
              setBatch.push(op);
            } else if (op.kind === 'stop') {
              stopOp = op;
              break;
            } else {
              break;
            }
          }

          if (stopOp) {
            if (!useActiveWorkoutStore.persist.hasHydrated()) {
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
              const resumedAfterStop =
                !stopOp.preHydration ||
                (stopRev != null && liveRev != null && liveRev > stopRev) ||
                (liveAfterHydration.startedAt != null &&
                  Number.isFinite(stopFinishedAtMs) &&
                  liveAfterHydration.startedAt > stopFinishedAtMs + 2_000);
              if (resumedAfterStop) {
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
              const liveOutcome = await finishLiveWorkoutRef.current(
                stopOp.payload
              );
              if (detachedEpochRef.current !== expectedEpoch) return;
              if (liveOutcome === 'settled') {
                await removeDetachedOps(
                  sessionId,
                  ownerId,
                  expectedEpoch,
                  new Set([stopOp.opId])
                );
                continue;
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
            if (useActiveWorkoutStore.getState().sessionId === sessionId) {
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                new Set([stopOp.opId])
              );
              continue;
            }
          }

          const finishedAt =
            stopOp?.payload.finishedAt ?? new Date().toISOString();
          const elapsedSeconds = stopOp?.payload.elapsedSeconds;
          const rawStopExpectedRev =
            stopOp?.payload.expectedRevision != null &&
            Number.isInteger(stopOp.payload.expectedRevision) &&
            stopOp.payload.expectedRevision > 0
              ? stopOp.payload.expectedRevision
              : undefined;
          let unmatchedToReport = new Set<string>();
          let abortedByResume = false;
          let revChainReconciled = false;
          const result = await patchDetachedServerSession(
            sessionId,
            ownerId,
            expectedEpoch,
            (serverSession) => {
              const serverRev =
                serverSession.revision != null
                  ? Number(serverSession.revision)
                  : undefined;
              // If an uncertain watch set PUT committed on the server before
              // its response was lost, the watch hands it off with `replay: true`
              // and its pre-write `expectedRevision`. When the server already
              // holds that exact watch-generated `completedAt` timestamp at the
              // matching revision step, advance the local watch revision chain
              // ONCE (first attempt only, never on a 409 retry) so a subsequent
              // stop or discard does not misclassify it as a foreign edit.
              if (
                !revChainReconciled &&
                serverRev != null &&
                setBatch.length > 0
              ) {
                revChainReconciled = true;
                const replayWithRev = setBatch.filter(
                  (
                    op
                  ): op is Extract<
                    DetachedSetMutationOp,
                    { kind: 'complete' }
                  > =>
                    op.kind === 'complete' &&
                    op.payload.replay === true &&
                    typeof op.payload.completedAt === 'string' &&
                    op.payload.completedAt.length > 0 &&
                    op.payload.expectedRevision != null &&
                    Number.isInteger(op.payload.expectedRevision) &&
                    op.payload.expectedRevision > 0
                );
                if (replayWithRev.length > 0) {
                  const serverSetCompletedMs = new Map<string, number>();
                  for (const ex of serverSession.exercises) {
                    for (const s of ex.sets) {
                      if (s.id != null && s.completed_at) {
                        const ms = Date.parse(s.completed_at);
                        if (Number.isFinite(ms)) {
                          serverSetCompletedMs.set(String(s.id), ms);
                        }
                      }
                    }
                  }
                  const matchedReplays = replayWithRev.filter((op) => {
                    const opMs = Date.parse(op.payload.completedAt!);
                    const srvMs = serverSetCompletedMs.get(op.payload.setId);
                    return (
                      Number.isFinite(opMs) && srvMs != null && srvMs === opMs
                    );
                  });
                  if (matchedReplays.length > 0) {
                    const minBase = Math.min(
                      ...matchedReplays.map((op) =>
                        Number(op.payload.expectedRevision)
                      )
                    );
                    const resolvedBase = resolveWatchRevisionChain(
                      sessionId,
                      minBase
                    );
                    if (
                      serverRev > resolvedBase &&
                      serverRev <= resolvedBase + matchedReplays.length
                    ) {
                      const prevChain =
                        detachedRevChainRef.current.get(sessionId);
                      detachedRevChainRef.current.set(sessionId, {
                        baseRevision:
                          prevChain &&
                          prevChain.currentRevision === resolvedBase
                            ? prevChain.baseRevision
                            : minBase,
                        currentRevision: serverRev,
                      });
                      void persistDetachedRevChain(ownerId, expectedEpoch);
                    }
                  }
                }
              }
              const stopExpectedRev =
                rawStopExpectedRev != null
                  ? resolveWatchRevisionChain(sessionId, rawStopExpectedRev)
                  : undefined;
              const alreadyFinished = serverSession.finished_at != null;
              const resumedOrEditedElsewhere =
                stopOp != null &&
                (useActiveWorkoutStore.getState().sessionId === sessionId ||
                  (stopExpectedRev != null &&
                    serverRev != null &&
                    serverRev !== stopExpectedRev));
              const stampFinish =
                stopOp != null && !alreadyFinished && !resumedOrEditedElsewhere;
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
              if (setBatch.length === 0) {
                if (!stampFinish) return { status: 'noop' };
                if (!needsDuration) {
                  return {
                    status: 'put',
                    patch: { finished_at: finishedAt },
                  };
                }
              }
              const { exercises, unmatchedSetOpIds, anySetChanged } =
                applyDetachedMutationsToExercises(
                  serverSession,
                  setBatch,
                  elapsedSeconds,
                  stampFinish
                );
              unmatchedToReport = unmatchedSetOpIds;
              if (!stampFinish && !anySetChanged) {
                return { status: 'noop' };
              }
              return {
                status: 'put',
                patch: {
                  exercises,
                  ...(stampFinish ? { finished_at: finishedAt } : {}),
                },
              };
            },
            stopOp != null
              ? {
                  checkBeforePut: (serverSession, attempt, firstRevision) => {
                    if (
                      useActiveWorkoutStore.getState().sessionId === sessionId
                    ) {
                      abortedByResume = true;
                      return false;
                    }
                    const curRev =
                      serverSession.revision != null
                        ? Number(serverSession.revision)
                        : undefined;
                    if (
                      attempt > 0 &&
                      firstRevision != null &&
                      curRev != null &&
                      curRev !== firstRevision
                    ) {
                      // Another device modified or resumed the session during
                      // a 409 conflict; do not adopt the newer revision to
                      // stamp finished_at onto a potentially resumed arm.
                      abortedByResume = true;
                      return false;
                    }
                    return true;
                  },
                }
              : undefined
          );

          if (result === 'aborted') {
            if (abortedByResume && stopOp != null) {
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
            if (unmatchedToReport.size > 0) {
              await removeDetachedOps(
                sessionId,
                ownerId,
                expectedEpoch,
                unmatchedToReport
              );
            }
            scheduleDetachedRetry(expectedEpoch);
            return;
          }
          const settledIds = new Set<string>(setBatch.map((op) => op.opId));
          if (stopOp) settledIds.add(stopOp.opId);
          if (result === 'applied') {
            for (const op of setBatch) {
              if (!unmatchedToReport.has(op.opId)) {
                handledSetClientIdsRef.current.add(op.payload.clientId);
              }
            }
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
      enqueueDetachedSessionWork,
      patchDetachedServerSession,
      persistDetachedRevChain,
      removeDetachedOps,
      resolvePinnedServerConfig,
      resolveWatchRevisionChain,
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
      let restorePromise: Promise<boolean> | undefined;
      restorePromise = (async (): Promise<boolean> => {
        try {
          const rawDetached = await AsyncStorage.getItem(
            watchDetachedWorkoutOpsKey(ownerId)
          );
          if (detachedEpochRef.current !== expectedEpoch) return false;
          const rawRevChain = await AsyncStorage.getItem(
            watchDetachedRevChainKey(ownerId)
          );
          if (detachedEpochRef.current !== expectedEpoch) return false;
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
                    if (
                      Number.isInteger(base) &&
                      base > 0 &&
                      Number.isInteger(cur) &&
                      cur > 0
                    ) {
                      detachedRevChainRef.current.set(entry[0], {
                        baseRevision: base,
                        currentRevision: cur,
                      });
                    }
                  }
                }
              }
            } catch {
              // Ignore malformed cached revision chain.
            }
          }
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
                  mergeDetachedOpIntoMap(item as DetachedQueuedOp);
                }
              }
            }
          }
          const buffered = bufferedDetachedOpsRef.current.splice(0);
          const mergedOps: DetachedQueuedOp[] = [];
          for (const op of buffered) {
            if (op.ownerId === ownerId) {
              mergeDetachedOpIntoMap(op);
              mergedOps.push(op);
            }
          }
          detachedRestoredRef.current = true;
          if (mergedOps.length > 0) {
            const persisted = await persistDetachedOps(ownerId, expectedEpoch);
            if (persisted) {
              for (const op of mergedOps) {
                ackNativeDetachedOp(op);
              }
            }
          }
          syncPendingRef.current();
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
    [mergeDetachedOpIntoMap, persistDetachedOps, scheduleDetachedRetry]
  );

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
      mergeDetachedOpIntoMap(op);
      const persisted = await persistDetachedOps(op.ownerId, epoch);
      if (persisted) {
        ackNativeDetachedOp(op);
      }
      syncPendingRef.current();
      await flushDetachedSessionOps(op.sessionId, op.ownerId, epoch);
    },
    [flushDetachedSessionOps, mergeDetachedOpIntoMap, persistDetachedOps]
  );

  const flushAllDetachedOps = useCallback(async (): Promise<void> => {
    const activeOwner = ownerRef.current;
    if (!activeOwner) return;
    const epoch = detachedEpochRef.current;
    if (!detachedRestoredRef.current) {
      const ok = await ensureDetachedOpsRestored(activeOwner, epoch);
      if (!ok || detachedEpochRef.current !== epoch) return;
    }
    const sessionIds = [...pendingDetachedOpsRef.current.keys()];
    for (const sid of sessionIds) {
      if (detachedEpochRef.current !== epoch) return;
      await flushDetachedSessionOps(sid, activeOwner, epoch);
    }
  }, [ensureDetachedOpsRestored, flushDetachedSessionOps]);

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
  // retention window, then the oldest ended ones beyond the cap. A live
  // session is never dropped.
  const pruneSessions = useCallback((): void => {
    const sessions = sessionsRef.current;
    const now = Date.now();
    for (const [sessionId, session] of sessions) {
      if (
        session.endedAt != null &&
        !session.unposted &&
        now - session.endedAt > ENDED_SESSION_RETENTION_MS
      ) {
        sessions.delete(sessionId);
      }
    }
    if (sessions.size <= MAX_TRACKED_SESSIONS) return;
    const ended = [...sessions.entries()]
      .filter(([, session]) => session.endedAt != null)
      .sort(([, a], [, b]) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
    for (const [sessionId, session] of ended) {
      if (sessions.size <= MAX_TRACKED_SESSIONS) break;
      if (session.unposted) {
        addLog(
          `Dropping unposted watch telemetry for session ${sessionId}: more than ${MAX_TRACKED_SESSIONS} workouts are waiting on the server`,
          'WARNING'
        );
      }
      sessions.delete(sessionId);
    }
    syncPendingRef.current();
  }, []);

  const handleSetCompleted = useCallback(
    async (payload: WatchSetCompletedPayload): Promise<void> => {
      if (!WatchConnectivity) return;
      if (handledSetClientIdsRef.current.has(payload.clientId)) return;
      handledSetClientIdsRef.current.add(payload.clientId);

      const state = useActiveWorkoutStore.getState();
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
      const alreadyCompleted = state.completedSetIds[payload.setId] != null;
      // Bundled Wear OS `workoutStop` replays only recover completions the
      // phone missed; if the set is already complete (e.g. after a restart
      // cleared `handledSetClientIdsRef`), do not overwrite phone edits.
      if (
        alreadyCompleted &&
        payload.replay === true &&
        payload.rpeOnly !== true
      ) {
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
        state.updateSetField(payload.setId, patch);
      }
      if (!applyRpeOnly) {
        // The watch has reported the duration it timed. The phone's own
        // stopwatch for this set (started from the watch's) is done.
        state.clearSetTimer(payload.setId);
        clampedWatchTimerStart.delete(payload.setId);

        state.completeSet(
          payload.setId,
          boundedWatchCompletedAt(
            payload.completedAt,
            state.startedAt,
            Date.now()
          )
        );
      }
      if (applyRpeOnly && Object.keys(patch).length === 0) return;
      // Flushed immediately rather than left to the debounced autosave: the
      // phone screen that normally drives that debounce may not even be
      // open while the wearer is logging entirely from the watch.
      await saveActiveWorkoutSession(queryClient);
    },
    [enqueueAndFlushDetachedOp, resolveActiveOwnerForDetached]
  );

  // The wearer un-logged a set on the watch. Mirrors `handleSetCompleted`:
  // deduped by client id, matched to the live session, saved at once.
  const handleSetUncompleted = useCallback(
    async (payload: WatchSetUncompletedPayload): Promise<void> => {
      if (handledSetClientIdsRef.current.has(payload.clientId)) return;

      const state = useActiveWorkoutStore.getState();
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
      // Completion and un-log can take different WatchConnectivity paths, so
      // the un-log can arrive first. Recording the id now would drop the
      // redelivery that arrives after the set is actually logged.
      if (state.completedSetIds[payload.setId] == null) return;
      handledSetClientIdsRef.current.add(payload.clientId);
      state.uncompleteSet(payload.setId);
      await saveActiveWorkoutSession(queryClient);
    },
    [enqueueAndFlushDetachedOp, resolveActiveOwnerForDetached]
  );

  const handleHeartRateBatch = useCallback(
    (payload: WatchHeartRateBatchPayload): void => {
      // A batch delivered while the saved buffer is still loading may already
      // be in that buffer. Mutating now lets mergeEnergy add it twice.
      // The native queue keeps it for the replay after the merge.
      if (!restoredRef.current) return;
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
        void writeWatchTelemetry(sessionsRef.current, ownerRef.current)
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
        session = createSessionTelemetry(entryDateOf(liveState.session));
        sessionsRef.current.set(payload.sessionId, session);
      }
      const owned = phoneOwnedEntryIds(
        session,
        payload.sessionId === liveState.sessionId
          ? liveState.session?.exercises
          : undefined
      );
      if (owned.size === 0) {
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
      for (const [exerciseEntryId, incoming] of samplesByExercise) {
        if (incoming.length === 0) continue;
        const existing = session.samples.get(exerciseEntryId) ?? [];
        const seen = new Set(existing.map((sample) => sample.t));
        const added = incoming.filter(
          (sample) => sample?.t && !seen.has(sample.t)
        );
        if (added.length > 0) {
          session.samples.set(exerciseEntryId, existing.concat(added));
          session.unposted = true;
        }
      }
      // Energy is a delta. A redelivered batch without a clientId cannot be
      // distinguished from a new one, so skip calories rather than double
      // them. Samples still merge via the timestamp set above.
      if (payload.clientId && payload.activeEnergyKcal != null) {
        const shares =
          energyByExercise ??
          (owned.has(payload.exerciseEntryId)
            ? new Map([[payload.exerciseEntryId, payload.activeEnergyKcal]])
            : new Map());
        for (const [exerciseEntryId, kcal] of shares) {
          const existing = session.energy.get(exerciseEntryId) ?? 0;
          session.energy.set(exerciseEntryId, existing + kcal);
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
          if (minutes > 0 && owned.has(exerciseEntryId))
            session.durations.set(exerciseEntryId, minutes);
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
          session.unposted = true;
        }
      }
      const appleZones = appleWorkoutZonesFromWire(payload.appleZones);
      if (appleZones && owned.has(payload.exerciseEntryId)) {
        session.appleZones = appleZones;
        session.appleZoneEntryId = payload.exerciseEntryId;
        session.unposted = true;
      }
      syncPendingRef.current();
      persistHeartRate();
      // Arrived after the workout already ended, so nothing else is coming to
      // trigger a flush — attach it now. This is the ordinary path for a
      // workout finished on the PHONE: the stop signal and the flush both go
      // out before the watch has had a chance to answer with its last minute.
      if (payload.sessionId !== liveState.sessionId) {
        if (replayRef.current) replayRef.current.flush = true;
        else void flushHeartRateRef.current();
      }
    },
    []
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
        useActiveWorkoutStore.getState().sessionId !== payload.sessionId &&
        !sessionsRef.current.has(payload.sessionId)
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
  const flushHeartRate = useCallback(async (): Promise<void> => {
    for (const [sessionId, session] of [...sessionsRef.current.entries()]) {
      if (discardedSessionsRef.current.has(sessionId)) {
        sessionsRef.current.delete(sessionId);
        continue;
      }
      if (!session.unposted) continue;
      // Cleared up front so a batch arriving mid-flush re-arms it rather than
      // being marked posted by this pass, which never saw it.
      session.unposted = false;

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
        const samples = session.samples.get(exerciseEntryId) ?? [];
        const kcal = session.energy.get(exerciseEntryId);
        const minutes = session.durations.get(exerciseEntryId);
        // The zone calculator needs at least two samples to derive a duration
        // between them; a lone reading has nothing to attach, and the server
        // rejects a one-sample series outright.
        const hrSamples = samples.length >= 2 ? samples : undefined;
        const durationMinutes =
          minutes != null && minutes > 0 ? minutes : undefined;
        const appleZones =
          session.appleZones && exerciseEntryId === session.appleZoneEntryId
            ? session.appleZones
            : undefined;
        // All absent means there is nothing to say; the server rejects that
        // body, so don't spend a request discovering it.
        if (
          !hrSamples &&
          kcal == null &&
          durationMinutes == null &&
          !appleZones
        )
          continue;
        // Discarded while an earlier entry of this session was posting.
        if (discardedSessionsRef.current.has(sessionId)) break;
        // Logged with no connection and not on the server yet: its entries
        // would answer 404, which drops the readings for good. Kept for a
        // later flush, after the workout itself has been uploaded.
        if (await isSessionAwaitingServer(sessionId)) {
          session.unposted = true;
          break;
        }
        try {
          await attachExerciseEntryWatchTelemetry(exerciseEntryId, {
            ...(hrSamples ? { hrSamples } : {}),
            ...(kcal != null ? { activeEnergyKcal: kcal } : {}),
            ...(durationMinutes != null ? { durationMinutes } : {}),
            ...(appleZones ? { appleZones } : {}),
          });
        } catch (error) {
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
          addLog(
            `Failed to attach watch telemetry to exercise entry ${exerciseEntryId}: ${String(error)}`,
            'ERROR'
          );
        }
      }
      if (session.entryDate) {
        invalidateExerciseCache(queryClient, session.entryDate);
      }
    }
    await settleEfforts();
    syncPendingRef.current();
    pruneSessions();
    // Before restore finishes, the map does not yet hold the saved buffer.
    // An empty write would delete that ciphertext.
    if (restoredRef.current) {
      void writeWatchTelemetry(sessionsRef.current, ownerRef.current).catch(
        () => undefined
      );
    }
  }, [pruneSessions, settleEfforts]);

  const finishLiveWorkoutFromWatch = useCallback(
    async (
      payload: WatchWorkoutStopPayload
    ): Promise<'settled' | 'retryable' | 'not_live'> => {
      await flushHeartRate();
      const state = useActiveWorkoutStore.getState();
      if (state.sessionId !== payload.sessionId) {
        // Already ended on the phone (the usual race), or a stop queued for a
        // workout that has since been replaced.
        addLog(
          `Watch workout-stop ignored: session ${payload.sessionId} is not the live one`,
          'DEBUG'
        );
        return 'not_live';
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
        if (useActiveWorkoutStore.getState().sessionId !== payload.sessionId) {
          return false;
        }
        const queued = await queueActiveWorkoutForUpload({
          finishedAt: new Date().toISOString(),
        });
        if (queued == null) return false;
        const celebration = buildWorkoutCelebration(
          useActiveWorkoutStore.getState()
        );
        useActiveWorkoutStore.getState().clearWorkout();
        onWatchFinishedRef.current?.(celebration, payload.sessionId);
        await settleEfforts();
        return true;
      };
      // Finishing on the watch ends the phone's live session too, the same
      // way the phone's own Finish does: flush any dirty sets, snapshot the
      // completion screen's params before the store empties, then clear.
      const outcome = await saveActiveWorkoutSession(queryClient);
      if (outcome === 'failed') {
        if (await finishOffline()) return 'settled';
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
      if (useActiveWorkoutStore.getState().sessionId !== payload.sessionId) {
        addLog(
          `Watch workout-stop ignored: session ${payload.sessionId} stopped being the live one during the save`,
          'DEBUG'
        );
        return 'settled';
      }
      // #1995 phase 1: same lifecycle stamp as the phone's Finish flow,
      // so a session ended from the wrist derives partial/completed from
      // its sets instead of lingering in progress. The stamp presents the
      // revision the save just adopted from the server (or the one the
      // session was seeded with, when the flush was clean), so it can
      // never finish a newer session that another device resumed or
      // edited in between: the server refuses with 409, the revision is
      // refreshed once, and a stamp that still fails keeps the session
      // live so the wearer can finish on the phone, whose Finish flow
      // retries both the save and the stamp.
      const stampFromWrist = async (): Promise<boolean> => {
        let revision = useActiveWorkoutStore.getState().session?.revision;
        // A session restored from storage can lack the revision, and a
        // clean save never fetches it: fetch the server's current one
        // first so the very first stamp is guarded too. Refuse rather
        // than stamp unguarded.
        if (revision == null) {
          try {
            revision = (await getWorkout(payload.sessionId)).revision;
          } catch {
            return false;
          }
          if (revision == null) return false;
        }
        for (let stampAttempt = 0; stampAttempt < 2; stampAttempt += 1) {
          try {
            await updateWorkout(payload.sessionId, {
              finished_at: new Date().toISOString(),
              revision,
            });
            return true;
          } catch (error) {
            if (
              stampAttempt === 0 &&
              error instanceof ApiError &&
              error.statusCode === 409
            ) {
              // Another device changed the session after this phone's save:
              // adopt the server's current revision and retry once instead
              // of presenting the stale revision again.
              try {
                revision = (await getWorkout(payload.sessionId)).revision;
                // A session without a revision cannot be guarded:
                // refuse instead of stamping unguarded.
                if (revision == null) return false;
              } catch {
                return false;
              }
              continue;
            }
            return false;
          }
        }
        return false;
      };
      // Capture the entry date before the async stamp: the store must not
      // be re-read afterwards, when the session may have been swapped
      // mid-stamp.
      const entryDate = entryDateOf(useActiveWorkoutStore.getState().session);
      const stamped = await stampFromWrist();
      if (!stamped) {
        if (await finishOffline()) return 'settled';
        addLog(
          `Watch finish kept the phone workout open: stamping finished_at for session ${payload.sessionId} failed`,
          'WARNING'
        );
        return 'retryable';
      }
      if (entryDate != null) {
        invalidateExerciseCache(queryClient, entryDate);
      }
      // The stamp was one more async gap in which the phone could have
      // ended this workout and started a new one: recheck before clearing,
      // so a stale stop never clears the newer live session.
      if (useActiveWorkoutStore.getState().sessionId !== payload.sessionId) {
        addLog(
          `Watch workout-stop stamped session ${payload.sessionId} but left the newer live session untouched`,
          'DEBUG'
        );
        await settleEfforts();
        return 'settled';
      }
      const celebration = buildWorkoutCelebration(
        useActiveWorkoutStore.getState()
      );
      watchStoppedSessionsRef.current.add(payload.sessionId);
      useActiveWorkoutStore.getState().clearWorkout();
      onWatchFinishedRef.current?.(celebration, payload.sessionId);
      // The wearer may already have rated it while the save was running.
      await settleEfforts();
      return 'settled';
    },
    [flushHeartRate, settleEfforts]
  );

  const handleWorkoutStop = useCallback(
    async (payload: WatchWorkoutStopPayload): Promise<void> => {
      // Reserve queue position before awaiting telemetry so a subsequent
      // detached effort rating cannot overtake the stop.
      const initialState = useActiveWorkoutStore.getState();
      if (
        initialState.sessionId !== payload.sessionId &&
        payload.allowDetachedSync === true &&
        !discardedSessionsRef.current.has(payload.sessionId)
      ) {
        const ownerId = await resolveActiveOwnerForDetached(payload.ownerId);
        if (ownerId) {
          const preHydration = !useActiveWorkoutStore.persist.hasHydrated();
          await enqueueAndFlushDetachedOp({
            kind: 'stop',
            opId: `stop:${payload.sessionId}:${payload.finishedAt ?? ''}`,
            ownerId,
            sessionId: payload.sessionId,
            payload,
            ...(preHydration ? { preHydration: true } : {}),
          });
        } else {
          addLog(
            `Watch detached workout-stop ignored: owner mismatch for session ${payload.sessionId}`,
            'WARNING'
          );
        }
        return;
      }

      await finishLiveWorkoutFromWatch(payload);
    },
    [
      enqueueAndFlushDetachedOp,
      finishLiveWorkoutFromWatch,
      resolveActiveOwnerForDetached,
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
      discardedSessionsRef.current.add(sessionId);
      sessionsRef.current.delete(sessionId);
      syncPendingRef.current();
      if (restoredRef.current) {
        void writeWatchTelemetry(sessionsRef.current, ownerRef.current).catch(
          () => undefined
        );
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
    [enqueueAndFlushDetachedOp, resolveActiveOwnerForDetached]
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
    const revChain = detachedRevChainRef.current;
    restoredRef.current = false;

    const errorText = (error: unknown): string =>
      error instanceof Error ? error.message : String(error);

    const replayPending = async (): Promise<void> => {
      if (cancelled || !restoredRef.current) return;
      if (typeof native.pendingHeartRateBatches !== 'function') return;
      try {
        const pending = await native.pendingHeartRateBatches();
        if (cancelled) return;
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
        // One flush for every late batch replay applied. It posts from the
        // map, so it does not wait for the save below.
        if (replay.flush) void handlersRef.current.flushHeartRate();
        if (replay.dropped.length > 0) {
          await native.ackHeartRateBatches(replay.dropped);
        }
        if (replay.stored.length > 0) {
          // Ack only once the buffer that holds these batches is saved. If
          // the write fails they stay queued, and their stored client ids
          // keep a later replay from adding their energy twice.
          await writeWatchTelemetry(sessionsRef.current, ownerRef.current);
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
      }
    };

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
      void writeWatchTelemetry(sessionsRef.current, ownerRef.current).catch(
        () => undefined
      );
      if (shouldFlush) {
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
      } else if (!merged && !running) {
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = undefined;
        void restore();
      }
    });

    void restore();
    return () => {
      cancelled = true;
      detachedEpochRef.current += 1;
      detachedRestoredRef.current = false;
      detachedRestorePromiseRef.current = null;
      bufferedDetachedOpsRef.current = [];
      revChain.clear();
      handlersRef.current.clearDetachedRetryTimer();
      if (retryTimer) clearTimeout(retryTimer);
      if (hydrationTimer) clearTimeout(hydrationTimer);
      stopHydration?.();
      appStateSub.remove();
    };
  }, [enabled, accountEpoch]);

  useEffect(() => {
    return setWatchTelemetryAccountSwitchHandler(() => {
      // The purge of the outgoing configs is already queued by the time this
      // runs, and restore waits for it. Drop what memory holds.
      detachedEpochRef.current += 1;
      detachedRestoredRef.current = false;
      detachedRestorePromiseRef.current = null;
      bufferedDetachedOpsRef.current = [];
      detachedRevChainRef.current.clear();
      handlersRef.current.clearDetachedRetryTimer();
      sessionsRef.current.clear();
      pendingDetachedOpsRef.current.clear();
      restoredRef.current = false;
      ownerRef.current = null;
      syncPendingRef.current();
      setAccountEpoch((epoch) => epoch + 1);
    });
  }, []);

  // Listeners stay on while offline so batches are not dropped. Attach
  // cannot succeed until the API is reachable, so retry the buffered series
  // and any pending detached watch workout ops the moment the server returns.
  useEffect(() => {
    if (!enabled || !serverConnected) return;
    handlersRef.current.clearDetachedRetryTimer();
    void handlersRef.current.flushHeartRate();
    void handlersRef.current.flushAllDetachedOps();
  }, [enabled, serverConnected]);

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
      session: { entry_date?: string | null } | null | undefined
    ): void => {
      const existing = sessionsRef.current.get(sessionId);
      if (existing) {
        // Restore may have marked it ended before the store rehydrated.
        if (existing.endedAt != null) {
          existing.endedAt = null;
          void writeWatchTelemetry(sessionsRef.current, ownerRef.current).catch(
            () => undefined
          );
        }
        return;
      }
      sessionsRef.current.set(
        sessionId,
        createSessionTelemetry(entryDateOf(session))
      );
      pruneSessions();
    };

    const current = useActiveWorkoutStore.getState();
    if (current.sessionId != null) track(current.sessionId, current.session);

    return useActiveWorkoutStore.subscribe((state, prevState) => {
      if (state.sessionId === prevState.sessionId) return;
      const ended = prevState.sessionId;
      if (ended !== null && consumeWorkoutDiscarded(ended)) {
        // Thrown away on the phone: the watch drops its workout without saving
        // it to Health, and nothing it buffered is attached to a session that
        // no longer exists.
        discardedSessionsRef.current.add(ended);
        sessionsRef.current.delete(ended);
        syncPendingRef.current();
        void WatchConnectivity?.stopWorkout(
          ended,
          new Date().toISOString(),
          true
        );
      } else if (ended !== null) {
        const endedSession = sessionsRef.current.get(ended);
        if (endedSession) {
          endedSession.endedAt = Date.now();
          endedSession.attribution = {
            steps: attributionSteps(prevState),
            completedAtBySetId: { ...prevState.completedSetIds },
            startedAt: prevState.startedAt,
            activeSetId: prevState.activeSetId,
          };
        }
        if (!watchStoppedSessionsRef.current.delete(ended)) {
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
      }
      if (state.sessionId !== null) {
        // The same diary session can be opened again after a discard. Its
        // new run is a fresh arm, so an old discard must not drop its data.
        discardedSessionsRef.current.delete(state.sessionId);
        watchStoppedSessionsRef.current.delete(state.sessionId);
        track(state.sessionId, state.session);
      }
    });
  }, [enabled, pruneSessions]);
}
