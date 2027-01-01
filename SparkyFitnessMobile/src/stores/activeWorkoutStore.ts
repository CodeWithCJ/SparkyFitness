import { sendWorkoutEvent } from '../services/api/workoutEventsApi';
import { liveRepsFor, useLiveRepsStore } from './liveRepsStore';
import i18n, { formatLocalizedNumber } from '../localization/i18n';
import type { TFunction } from 'i18next';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  type ExerciseEntryResponse,
  type ExerciseEntrySetResponse,
  type ExerciseModality,
  type ExerciseCoachingSignal,
  type ExerciseRecentSessionSet,
  type ExerciseSnapshotResponse,
  type FormCheckSetResult,
  type IntervalEngineStep,
  type IntervalPhase,
  type PresetExerciseMachine,
  type PresetSessionResponse,
  type UpdatePresetSessionRequest,
  type WorkoutFormat,
  type DropSetWeightUnit,
  FORM_CHECK_DETAIL_TYPE,
  formCheckDetailDataSchema,
  buildIntervalPhases,
  calculateDropSetWeightsKg,
  calculateWarmupSets,
  defaultsToTransitions,
  isHybridRacePreset,
  isHybridRaceShape,
  shiftSplit,
  type WarmupOptions,
  isWarmupSetType,
  keyLiveStartInputs,
  WARMUP_REST_SEC,
  shiftPhasesForPause,
  workoutWeightUnit,
} from '@workspace/shared';
import type { Exercise } from '../types/exercise';
import {
  captureResumedDurations,
  describeActiveSetAssumed,
  effectiveSetDurationSec,
  formatDurationSeconds,
  getDefaultRestSec,
  getSupersetRuns,
  historyForExercise,
  isCardioModality,
  isDropSetType,
  isDurationModality,
  isWeightDistanceModality,
  isWeightDurationModality,
  isPrSet,
  moveSessionExerciseItem,
  normalizeSessionSupersetGroups,
  resolveLiveAssumedSetValues,
  resolveSnapshotModality,
  seedPrFromSession,
  sessionStoresSetStart,
  supersetSessionExercises,
  ungroupSessionExercise,
  SIDE_SWITCH_REST_SEC,
  isSideSwitchAfter,
  MAX_REST_SEC,
} from '../utils/workoutSession';
import type {
  LiveExerciseConfig,
  PlannedSetValues,
  PrBaselineEntry,
} from '../utils/workoutSession';
import { newUuid } from '../utils/ids';
import {
  buildSplitParts,
  isSplitClockOn,
  splitOriginMs,
  withSplitDurations,
} from '../utils/splitClock';
import {
  toggleWorkoutUnits,
  type ExerciseUnitKind,
  type ExerciseUnits,
} from '../utils/exerciseUnits';
import { buildExerciseReorderItems } from '../utils/workoutSupersets';
import {
  addNotificationResponseListener,
  cancelScheduledNotification,
  COMPLETE_SET_ACTION,
  dismissDeliveredNotification,
  fireRestCompleteCue,
  scheduleRestNotification,
} from '../services/notifications';
import { fireSelectionHaptic, fireSuccessHaptic } from '../services/haptics';
import { setRestKeepAlive } from '../services/sounds';
import { useAppPreferencesStore } from './appPreferencesStore';
import { addLog } from '../services/LogService';
import WatchConnectivity from '../../modules/watch-connectivity';
import { finiteNumberOr, isWatchPairedForSend } from '../utils/watchPayload';

const STORAGE_KEY = '@SparkyFitness/active-workout';

let activeWorkoutPersistChain: Promise<void> = Promise.resolve();
let inFlightPersistCount = 0;
let lastActiveWorkoutPersistSucceeded = true;
let activeWorkoutPersistDirty = false;

const serializedActiveWorkoutStorage = {
  getItem: (name: string) => AsyncStorage.getItem(name),
  setItem: (name: string, value: string): Promise<void> => {
    const runWrite = async (): Promise<void> => {
      try {
        await AsyncStorage.setItem(name, value);
        lastActiveWorkoutPersistSucceeded = true;
        activeWorkoutPersistDirty = false;
      } catch {
        lastActiveWorkoutPersistSucceeded = false;
        activeWorkoutPersistDirty = true;
      } finally {
        inFlightPersistCount -= 1;
      }
    };
    const wasIdle = inFlightPersistCount === 0;
    inFlightPersistCount += 1;
    // Start immediately when idle so synchronous test callers that write
    // directly to AsyncStorage after `setState` aren't overwritten by a
    // deferred microtask, while still serializing overlapping writes.
    const next = wasIdle
      ? runWrite()
      : activeWorkoutPersistChain.then(runWrite);
    activeWorkoutPersistChain = next;
    return next;
  },
  removeItem: (name: string): Promise<void> => {
    const runRemove = async (): Promise<void> => {
      try {
        await AsyncStorage.removeItem(name);
      } catch {
        // Ignore remove errors during reset.
      } finally {
        inFlightPersistCount -= 1;
      }
    };
    const wasIdle = inFlightPersistCount === 0;
    inFlightPersistCount += 1;
    const next = wasIdle
      ? runRemove()
      : activeWorkoutPersistChain.then(runRemove);
    activeWorkoutPersistChain = next;
    return next;
  },
};

/**
 * Freezes the watch cap while the phone interval is paused. Owned by the
 * store so every pause path tells the watch, not only the HUD button.
 * The revision only goes up and lives in the persisted store, so a JS
 * restart does not send revision 1 against a watch that already applied more.
 */
export function syncWatchIntervalTiming(timing: {
  paused: boolean;
  pausedAtMs?: number;
  pauseDurationMs?: number;
}): void {
  const state = useActiveWorkoutStore.getState();
  if (state.sessionId == null) return;
  const addedPauseMs = timing.paused
    ? 0
    : Math.max(0, finiteNumberOr(timing.pauseDurationMs, 0));
  const currentExcludedPauseMs = finiteNumberOr(state.watchExcludedPauseMs, 0);
  const excludedPauseMs = currentExcludedPauseMs + addedPauseMs;
  if (!WatchConnectivity || !isWatchPairedForSend()) {
    // Retain cumulative pause accounting locally even if the watch is not yet
    // paired/activated so a later timing sync cannot undercount earlier pauses.
    if (excludedPauseMs !== state.watchExcludedPauseMs) {
      useActiveWorkoutStore.setState({ watchExcludedPauseMs: excludedPauseMs });
    }
    return;
  }
  const revision = finiteNumberOr(state.watchIntervalRevision, 0) + 1;
  useActiveWorkoutStore.setState({
    watchIntervalRevision: revision,
    watchExcludedPauseMs: excludedPauseMs,
  });
  void WatchConnectivity.updateIntervalTiming({
    sessionId: state.sessionId,
    revision,
    paused: timing.paused,
    excludedPauseMs,
    ...(timing.paused &&
    timing.pausedAtMs != null &&
    Number.isFinite(timing.pausedAtMs)
      ? { pausedAt: new Date(timing.pausedAtMs).toISOString() }
      : {}),
  });
}

/**
 * What creating a session on the server needs beyond the session the store
 * already holds (its id, name, exercises and sets).
 */
export interface PendingSessionCreate {
  /** Calendar day (YYYY-MM-DD) the workout was started on. */
  entryDate: string;
  workoutPresetId: number | null;
  workoutPlanAssignmentId: number | null;
}

const CLIENT_ENTRY_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Monotonic counter used to reject stale async schedule resolutions. */
let restInstanceCounter = 0;

/** Monotonic counter for live-workout run identifiers (never consumes `newUuid`). */
let workoutRunCounter = 0;

function nextWorkoutRunId(startedMs: number): string {
  workoutRunCounter += 1;
  return `run-${startedMs}-${workoutRunCounter}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Sessions the user threw away, until the watch bridge has been told. */
const discardedWorkoutIds = new Set<string>();
const ENDED_WORKOUT_RUN_OUTCOMES_LIMIT = 50;
const endedWorkoutRunOutcomes = new Map<
  ActiveWorkoutRunKey,
  { discarded: boolean }
>();
const pinnedWorkoutRunOutcomeCounts = new Map<ActiveWorkoutRunKey, number>();

function trimEndedWorkoutRunOutcomes(): void {
  if (endedWorkoutRunOutcomes.size <= ENDED_WORKOUT_RUN_OUTCOMES_LIMIT) return;
  for (const key of Array.from(endedWorkoutRunOutcomes.keys())) {
    if (endedWorkoutRunOutcomes.size <= ENDED_WORKOUT_RUN_OUTCOMES_LIMIT) break;
    if (pinnedWorkoutRunOutcomeCounts.has(key)) continue;
    endedWorkoutRunOutcomes.delete(key);
  }
}

/**
 * Pins a run's outcome against eviction while an asynchronous native start for
 * that run is still in flight.
 */
export function pinWorkoutRunOutcome(runKey: ActiveWorkoutRunKey): void {
  if (runKey == null) return;
  pinnedWorkoutRunOutcomeCounts.set(
    runKey,
    (pinnedWorkoutRunOutcomeCounts.get(runKey) ?? 0) + 1
  );
}

/**
 * Releases one pin on a run's outcome once its native start has settled and
 * trims any excess unpinned outcomes back to the bounded cache cap.
 */
export function unpinWorkoutRunOutcome(runKey: ActiveWorkoutRunKey): void {
  if (runKey == null) return;
  const next = (pinnedWorkoutRunOutcomeCounts.get(runKey) ?? 0) - 1;
  if (next <= 0) {
    pinnedWorkoutRunOutcomeCounts.delete(runKey);
    trimEndedWorkoutRunOutcomes();
  } else {
    pinnedWorkoutRunOutcomeCounts.set(runKey, next);
  }
}

/**
 * True once if `sessionId` was cleared as a discard rather than a finish. The
 * watch bridge reads it when the session ends.
 */
export function consumeWorkoutDiscarded(sessionId: string): boolean {
  return discardedWorkoutIds.delete(sessionId);
}

/**
 * Non-destructive check for whether a specific live workout run (`runId` /
 * `activeWorkoutRunKey`) ended via discard, preserved even if the same diary
 * session is later started again under a new run id.
 */
export function wasWorkoutRunDiscarded(runKey: ActiveWorkoutRunKey): boolean {
  if (runKey == null) return false;
  return endedWorkoutRunOutcomes.get(runKey)?.discarded === true;
}

export interface WorkoutStep {
  exerciseId: string;
  setId: string;
  exerciseName: string;
  exerciseImage: string | null;
  restSec: number;
}

/**
 * Completed set ids → epoch-ms timestamp of when the set was checked off.
 * This map is the local source of truth for completion during an active
 * workout; the autosave payload derives each set's `completed_at` from it.
 */
export type CompletedSetMap = Record<string, number>;

/**
 * Set ids (stringified) that earned a PR this session → `true`. Mirrors the
 * `completedSetIds` map: seeded from the server's `is_pr` flags on start,
 * merged into the autosave payload at build time (a missing key sends
 * `false`, so unchecking a PR set clears it server-side).
 */
export type PrSetMap = Record<string, true>;

/**
 * Set ids → epoch ms the set was started, or `null` to clear a stored start
 * on the next save. See `setStartedAt`.
 */
export type SetStartedMap = Record<string, number | null>;

/**
 * Rest-timer state for the currently-active workout. The rest always
 * represents "the rest period before `activeSetId`" — i.e., when the user
 * completes a set, `activeSetId` immediately advances to the next set and
 * `rest` starts counting down the break before that next set.
 *
 * - `ready`   — no rest timer running; user is ready to tap the active set
 * - `resting` — rest timer counting down before the active set
 * - `paused`  — rest timer paused before the active set
 */
export interface Rest {
  state: 'ready' | 'resting' | 'paused';
  durationSec: number;
  /** Absolute deadline (ms since epoch). Non-null only while `state === 'resting'`. */
  endsAt: number | null;
  /** Remaining ms captured at pause. Non-null only while `state === 'paused'`. */
  pausedRemainingMs: number | null;
  scheduledNotificationId: string | null;
  instanceToken: number;
}

const READY_REST: Rest = {
  state: 'ready',
  durationSec: 0,
  endsAt: null,
  pausedRemainingMs: null,
  scheduledNotificationId: null,
  instanceToken: 0,
};

/**
 * Deferred completion marker persisted when a watch stamps `finished_at` on
 * the server while mid-stamp phone edits keep the live workout open.
 */
interface PendingWatchPostStampFinish {
  sessionId: string;
  runId?: string | null;
  startedAt: number | null;
  finishedAt: string | null;
}

/**
 * Persisted proof that a watch finish stamp already committed on the server
 * for this run while post-stamp active-config verification was temporarily
 * unavailable. Persisted atomically alongside the stamped revision and
 * `finished_at` so a cold restart verifies the owner/run/stop binding and
 * finishes the local clear without re-stamping or opening a false conflict.
 */
export interface ConfirmedWatchStampHandoff {
  sessionId: string;
  runId?: string | null;
  startedAt: number | null;
  ownerId: string | null;
  stopOpId: string | null;
  fromRevision: number | null;
  stampedRevision: number | null;
  finishedAt: string | null;
}

/**
 * Watch workout-stop identity persisted atomically alongside `clearWorkout()`
 * to bridge the crash window before detached rev-chain settlement proof finishes
 * writing. Survives `startWorkout` (e.g. Resume Workout) until detached proof is
 * durable, and is scoped by `ownerId` so account switches ignore it.
 */
export interface PendingSettledWatchStop {
  ownerId: string;
  sessionId: string;
  stopOpId: string;
}

export type ActiveWorkoutRunKey = string | number | null;

export interface PersistedUnacknowledgedAutosave {
  /** Unique client token for this attempt so a definitively rejected 409 removes only itself. */
  attemptId?: string;
  /** Server-recorded mutation receipt ID proving this exact PUT committed. */
  mutationId?: string;
  /** True when the PUT presented `revision` (guarded); false for an unguarded first PUT. */
  guardedPut?: boolean;
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
  baseRevision: number;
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

/**
 * Resolves an incoming set ID (e.g. from an asynchronous watch event) against
 * the live session, following any temporary-to-server set ID alias adopted
 * during this run (`adoptedTempSetIds`) and confirming the target set still
 * exists in `state.session`. Does NOT fall back to `setRenderKeys` (which is
 * purely local UI / focus-hold identity), so a replaced exercise can keep a
 * local hold alive across remapping while stale watch aliases stay invalid.
 */
export function resolveLiveSetId(
  state: Pick<ActiveWorkoutState, 'session' | 'adoptedTempSetIds'>,
  incomingSetId: string
): string | null {
  const session = state.session;
  if (!session) return null;
  const exists = (id: string): boolean =>
    session.exercises.some((e) => e.sets.some((s) => String(s.id) === id));
  if (exists(incomingSetId)) return incomingSetId;
  const aliased = state.adoptedTempSetIds?.[incomingSetId];
  if (aliased != null && exists(aliased)) return aliased;
  return null;
}

/**
 * Stable identity for a live workout run, preferring the immutable `runId`
 * over `startedAt` (which `setWorkoutDurationMinutes` can rebase) while
 * remaining compatible with legacy persisted runs that predate `runId`.
 */
function validPositiveRevision(raw: unknown): number | null {
  if (raw == null) return null;
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function maxPositiveRevision(...values: readonly unknown[]): number | null {
  let max: number | null = null;
  for (const value of values) {
    const rev = validPositiveRevision(value);
    if (rev != null && (max == null || rev > max)) {
      max = rev;
    }
  }
  return max;
}

export function activeWorkoutRunKey(state: {
  runId?: string | null;
  startedAt: number | null;
}): ActiveWorkoutRunKey {
  return state.runId ?? state.startedAt;
}

export function hasMatchingPendingPostStampFinish(
  state: Pick<
    ActiveWorkoutState,
    'sessionId' | 'runId' | 'startedAt' | 'pendingWatchPostStampFinish'
  >
): boolean {
  const pending = state.pendingWatchPostStampFinish;
  if (
    pending == null ||
    typeof pending !== 'object' ||
    typeof pending.sessionId !== 'string' ||
    state.sessionId == null ||
    pending.sessionId !== state.sessionId
  ) {
    return false;
  }
  if (pending.runId != null || state.runId != null) {
    if (pending.runId != null && state.runId != null) {
      return pending.runId === state.runId;
    }
    // Only a legacy marker without `runId` may fall back to `startedAt`.
    if (pending.runId != null) {
      return false;
    }
  }
  return (pending.startedAt ?? null) === (state.startedAt ?? null);
}

export function hasMatchingConfirmedWatchStampHandoff(
  state: Pick<
    ActiveWorkoutState,
    'sessionId' | 'runId' | 'startedAt' | 'confirmedWatchStampHandoff'
  >
): boolean {
  const handoff = state.confirmedWatchStampHandoff;
  if (
    handoff == null ||
    typeof handoff !== 'object' ||
    typeof handoff.sessionId !== 'string' ||
    state.sessionId == null ||
    handoff.sessionId !== state.sessionId
  ) {
    return false;
  }
  if (handoff.runId != null || state.runId != null) {
    if (handoff.runId != null && state.runId != null) {
      return handoff.runId === state.runId;
    }
    if (handoff.runId != null) {
      return false;
    }
  }
  return (handoff.startedAt ?? null) === (state.startedAt ?? null);
}

export interface StoredSetFormCheck {
  exercise: string;
  view: 'front' | 'side' | 'diagonal';
  setResult: Omit<FormCheckSetResult, 'set_id' | 'set_number'>;
}

export type FormCheckMap = Record<string, StoredSetFormCheck>;

function seedFormChecksFromSession(
  session: PresetSessionResponse
): FormCheckMap {
  const details = session.activity_details;
  if (!Array.isArray(details)) return {};
  const found = details.find((d) => d.detail_type === FORM_CHECK_DETAIL_TYPE);
  if (!found) return {};
  const parsed = formCheckDetailDataSchema.safeParse(found.detail_data);
  if (!parsed.success) return {};
  const map: FormCheckMap = {};
  for (const ex of parsed.data.exercises) {
    const entry = session.exercises.find((e) => e.id === ex.exercise_entry_id);
    for (const s of ex.sets) {
      const targetSet =
        s.set_id != null
          ? entry?.sets.find((set) => set.id === s.set_id)
          : entry?.sets.find((set) => set.set_number === s.set_number);
      const key =
        targetSet != null
          ? String(targetSet.id)
          : s.set_id != null
            ? String(s.set_id)
            : null;
      if (!key) continue;
      map[key] = {
        exercise: ex.exercise,
        view: ex.view,
        setResult: {
          reference: s.reference,
          reps: s.reps,
          cues: s.cues,
        },
      };
    }
  }
  return map;
}

function remapFormChecks(
  formChecks: FormCheckMap,
  remap: (id: string) => string
): FormCheckMap {
  const next: FormCheckMap = {};
  for (const id of Object.keys(formChecks)) {
    next[remap(id)] = formChecks[id]!;
  }
  return next;
}

export interface ActiveWorkoutState {
  sessionId: string | null;
  /**
   * Immutable identifier minted per live workout run (`startWorkout` /
   * `startWorkoutAtSet`). Never mutated by `setWorkoutDurationMinutes`, so
   * autosave response ownership and deferred-finish markers remain bound to
   * the same run across duration adjustments while rejecting cleared/resumed runs.
   */
  runId: string | null;
  /**
   * Full session snapshot for the currently-active workout. Persisted alongside
   * `steps` so the HUD can reopen WorkoutDetail after a cold start or from
   * screens where the history cache hasn't been warmed yet.
   */
  session: PresetSessionResponse | null;
  /** Epoch ms when the workout was started. Drives the elapsed clock. */
  startedAt: number | null;
  steps: WorkoutStep[];
  completedSetIds: CompletedSetMap;
  /**
   * The set the user is currently on — the cursor advances strictly forward
   * through `steps`. `null` means the workout is finished (either every step
   * has been completed or there are no steps). `rest` is the rest period
   * before this set.
   */
  activeSetId: string | null;
  rest: Rest;
  /** Set ID whose completion triggered the current rest timer (for watch rest telemetry attribution). */
  restStartedBySetId: string | null;
  /**
   * Stamped when a rest countdown runs out on its own (not Skip / not
   * dismiss), so the screen can move focus to the next set. Transient.
   */
  restExpiredAt: number | null;
  /**
   * Transient monotonic counter bumped on every local session edit (and on
   * `reconcileWithSession`). The autosave hook captures it at send time and
   * hands it back to `applyServerSession` so a response can tell whether
   * edits landed while the request was in flight.
   */
  sessionRevision: number;
  /**
   * True while local session edits haven't been confirmed saved. Persisted so
   * edits made just before a cold exit are flushed on next launch.
   */
  hasUnsavedChanges: boolean;
  /**
   * True when the session was created by a live-start flow (instant preset
   * start / empty start) rather than pre-existing in the diary. Discarding
   * such a workout deletes the session instead of leaving it behind.
   * Persisted so the distinction survives a cold-start resume.
   */
  createdByLiveStart: boolean;
  /**
   * Set while the session exists only on this phone (#1983): it was started
   * with no connection, or its create has not been confirmed. Holds what the
   * create request needs besides the session itself. The next save sends a
   * create (carrying the phone-minted session id) instead of an update, and
   * clears this once the server has the session. Persisted, so a workout
   * started offline survives a restart still knowing it must be created.
   */
  pendingCreate: PendingSessionCreate | null;
  /**
   * True once a create for this session has been sent, whatever came of it.
   * A create whose answer was lost may have reached the server, so a later
   * create can come back with that older stored copy; the save after it then
   * sends the phone's current sets instead of taking the answer as current.
   */
  createAttempted: boolean;
  /**
   * The server revision last seen before this phone lost the connection
   * while changing a session the server already had. Presented with the
   * first save once back online, so a change made elsewhere meanwhile is
   * noticed instead of overwritten. Null when there is nothing to guard.
   */
  offlineBaseRevision: number | null;
  /**
   * Highest server revision acknowledged during this live run (monotonically
   * updated on every acknowledged save/graft/recovery and persisted for the
   * run). Preserves accurate receipt baselines even when an in-flight edit
   * takes the ID-graft path (`graftServerSessionIds`), which keeps
   * `session.revision` at the local snapshot's revision.
   */
  acknowledgedServerRevision: number | null;
  /**
   * Deferred watch-finish completion marker set when the watch stamped
   * `finished_at` on the server while mid-stamp phone edits kept the workout
   * live. Persisted so an app restart before those edits save still clears
   * the finished workout once the edits reach the server (unless reopened).
   */
  pendingWatchPostStampFinish: PendingWatchPostStampFinish | null;
  /**
   * Persisted proof of a confirmed watch stamp PUT whose post-stamp config
   * verification was temporarily unavailable. Cleared on start/clear or once
   * the local handoff completes after config verification recovers.
   */
  confirmedWatchStampHandoff: ConfirmedWatchStampHandoff | null;
  /**
   * Watch workout-stop identities recorded atomically alongside `clearWorkout()`
   * while detached rev-chain settlement proofs are still being persisted, keyed
   * uniquely by `(ownerId, sessionId, stopOpId)`. Never cleared by
   * `startWorkout` or ordinary clears; each record is removed only once its
   * matching detached settlement proof commits, and entries whose `ownerId`
   * does not match the active account are ignored.
   */
  pendingSettledWatchStops: PendingSettledWatchStop[];
  /**
   * Run-scoped evidence of guarded autosave PUTs that may have committed on the
   * server before their response was received. Persisted before sending a
   * guarded PUT so lost-response recovery still works across app restarts.
   */
  pendingAutosaveAttempts: PersistedUnacknowledgedAutosave[];
  /**
   * Persisted revision baseline at which a guarded watch save/stamp hit a 409
   * conflict during this run. Survives app restarts so autosave echo recovery
   * continues enforcing single-step proof (`baseRev + 1`). Cleared on start,
   * clear, or acknowledged save/stamp settlement.
   */
  watchSaveConflictBaseRevision: number | null;
  /**
   * Per-exercise historical best captured once at the start of the session
   * (keyed by `exercise_id`). Key absent = not yet captured; `null` = captured
   * with no history (first-ever exercise). The PR baseline is a store snapshot
   * because detection needs synchronous access; the stats query that fills it
   * excludes this session server-side, so it stays historical. Persisted so a
   * resumed workout keeps a clean baseline.
   */
  prBaseline: Record<string, PrBaselineEntry | null>;
  /** Set ids that earned a PR this session. Persisted; see {@link PrSetMap}. */
  prSetIds: PrSetMap;
  /** Per-set form check results keyed by set id. Persisted across cold starts. */
  formChecks: FormCheckMap;
  /**
   * Stored duration of each strength entry that already had completed sets
   * when this run started (a resumed session), keyed by entry id. Captured
   * once at start so autosaves add this run's time to it instead of
   * replacing it. Persisted so a cold-start resume keeps it.
   */
  resumedDurationMinutes: Record<string, number>;
  /**
   * Current set id → stable React render key. A set's birth id is its render
   * key, so a missing entry means "the id is its own key"; an entry appears
   * only once a set's id has churned (a negative temp id replaced by the
   * server-assigned id on the first autosave). Holding the key stable across
   * that churn keeps the focused row's `TextInput` instance alive, so the
   * keyboard and any uncommitted draft text survive the save.
   *
   * Transient — never persisted. Keys only need stability while the screen is
   * mounted; keyboard focus doesn't survive a cold start anyway, and after a
   * restart the map is empty so keys fall back to ids (correct).
   *
   * DISCIPLINE: any future set-keyed *UI* state (focus, expansion, animation,
   * refs) must key on this render key, not the raw set id — the id is not
   * stable across an autosave.
   */
  setRenderKeys: Record<string, string>;
  /**
   * Lowest negative temporary set ID issued during the current live run (0 when
   * none has been issued yet). Persisted and monotonic so deleting a temp set
   * and adding a replacement never reuses the deleted set's temporary ID.
   */
  lastIssuedTempSetId: number;
  /**
   * Retired temporary set ID → adopted server set ID for the current live run
   * (e.g. `"-1" → "301"`). Persisted for the run and cleared on start/clear so
   * asynchronous watch messages referencing an adopted temporary ID resolve to
   * the current server set ID instead of silently missing the step.
   */
  adoptedTempSetIds: Record<string, string>;
  /**
   * Per-entry swap generation incremented by `replaceExercise`. Persisted for
   * the live run (cleared on start/clear) so both in-flight save adoption and
   * cold-start 409 recovery detect even a double swap (`A -> B -> A`) without
   * false alias suppression or resurrection.
   */
  exerciseSwapGenerations: Record<string, number>;
  /**
   * Epoch ms a timed/hold set's stopwatch was started, by set id. Persisted so
   * a running stopwatch survives the row unmounting, a collapsed card, and a
   * cold start; remapped with the other set-keyed maps when autosave swaps
   * temp ids for server ids.
   */
  setTimerStartedAt: Record<string, number>;
  /**
   * When each set was started, by set id (#2840): epoch ms from the optional
   * start tap or a stopwatch start, seeded from the server's `started_at` on
   * start. Unlike `setTimerStartedAt` it is never shifted or dropped when a
   * stopwatch stops. `null` means "clear the stored start" on the next save; a
   * missing key leaves the server's value alone. Persisted and remapped like
   * `completedSetIds`.
   */
  setStartedAt: SetStartedMap;
  /**
   * True once a server reply for this workout carried `started_at` on its
   * sets, i.e. the server stores a set's start (#2840). Latched for the
   * workout: a local edit that replaces every returned set (an exercise swap
   * to another modality) does not change what the server can store. Read it
   * through `storesSetStart`.
   */
  setStartSupported: boolean;
  /**
   * Planned weight/reps per set id, captured at live start from the preset
   * before the create payload is stripped (see `stripPlannedSetValues`). A
   * placeholder fallback only — never written back to sets except through
   * completion adoption. Keys are birth server ids (live starts create every
   * set server-side), so they survive autosaves. Persisted: the plan can't be
   * recaptured after a cold start. Each value carries `preferOverHistory`
   * when "Use planned values as placeholders" was on at the start.
   */
  plannedSetValues: Record<string, PlannedSetValues>;
  /**
   * Each exercise's most recent prior-session sets (keyed by `exercise_id`),
   * captured once per exercise from the stats query like `prBaseline`. This is
   * the store-side copy placeholder adoption resolves against, so lock-screen
   * completes (Live Activity, rest notification) assume the same values the
   * row renders. Persisted so a cold-start resume keeps resolving.
   */
  previousSessionSets: Record<string, ExerciseRecentSessionSet[]>;
  /**
   * The sessions before that one, newest first, captured with it; progression
   * reads them only to count consecutive failed sessions (#3834).
   */
  earlierSessionSets: Record<string, ExerciseRecentSessionSet[][]>;
  /**
   * Preset progression and ramp settings per session exercise id, captured at
   * live start — session entries on the server don't carry them. Persisted
   * like `plannedSetValues`: the preset payload is gone after a cold start.
   */
  exerciseConfigs: Record<string, LiveExerciseConfig>;
  /**
   * Adaptive coaching signals per library `exercise_id` (issue #1560),
   * captured once per exercise at live start like `previousSessionSets`.
   * `null` = asked, no recent history. Persisted so a cold-start resume
   * keeps suggesting the same values.
   */
  coachingSignals: Record<string, ExerciseCoachingSignal | null>;
  /**
   * Session exercise ids whose adaptive adjustment the lifter declined
   * ("use my usual"); their placeholders fall back to plain progression.
   */
  declinedAdaptive: Record<string, true>;
  /**
   * The lifter's display unit, which ramp rounding and the progression engine
   * work in. Kept current by the live cards (which render before any set can
   * be completed) and kept across clears, so a lock-screen completion rounds
   * the same way the row does.
   */
  weightUnit: 'kg' | 'lbs';
  /**
   * Workout-wide unit switch (#4049) under `WORKOUT_UNITS_KEY`, applied to
   * every exercise, including ones added later. An entry keyed by a session
   * exercise id is a per-exercise override kept only from older persisted
   * workouts. A key exists only while the unit differs from the preference
   * (`weightUnit` here, the distance preference at the call site). Lasts until
   * the workout ends; never written to the preference.
   */
  exerciseUnits: ExerciseUnits;
  /**
   * Preset this live workout was started from, plus the server config it
   * lives on — preset ids are numeric and collide across configured servers,
   * and switching the active server doesn't clear this store. Both feed the
   * update-preset prompt on the completion screen. Persisted so the link
   * survives a cold-start resume.
   */
  sourcePresetId: number | null;
  sourceServerConfigId: string | null;

  /** Interval / WOD format configuration & tracking */
  workoutFormat: WorkoutFormat;
  timeCapSeconds: number | null;
  intervalPhases: IntervalPhase[];
  intervalPhaseIndex: number;
  isIntervalPaused: boolean;
  intervalPauseStartedAt: number | null;
  /**
   * Watch cap snapshot. Persisted so a JS restart does not send revision 1
   * against a watch that already applied a higher one, or forget pauses that
   * already happened. The revision is a counter, never a wall-clock value.
   */
  watchIntervalRevision: number;
  watchExcludedPauseMs: number;
  /**
   * `armedAt` (epoch ms) of the last `startWorkout` sent to the watch for this
   * session, null until one is. Set targets are only sent once armed and
   * carry it, so the watch can tell a re-armed saved session from the
   * earlier arm that used the same session id. Persisted so a JS restart
   * keeps syncing the plan the watch is still running.
   */
  watchArmedAt: number | null;
  intervalRoundsCompleted: number;
  intervalRepsCompleted: number;
  intervalStatus: 'rx' | 'scaled';
  intervalScalingNotes: string;

  /** For Time only: one tap ends each part, and each part keeps its time. */
  splitClockEnabled: boolean;
  /** Time the move between parts too: a tap to end one, a tap to start. */
  splitTransitions: boolean;
  /** The finish time aimed for on the split clock, in seconds. */
  splitTargetSeconds: number | null;
  setSplitTarget: (seconds: number | null) => void;
  /** End run parts by GPS distance. */
  splitGpsRuns: boolean;
  setSplitGpsRuns: (enabled: boolean) => void;
  setSplitClockEnabled: (enabled: boolean) => void;
  setSplitTransitions: (enabled: boolean) => void;
  /** Take back the last split-clock tap. */
  undoSplit: () => void;
  /** Move `deltaSec` into finished part `index` from its neighbor. */
  adjustSplit: (index: number, deltaSec: number) => void;

  startWorkout: (
    session: PresetSessionResponse,
    opts?: {
      createdByLiveStart?: boolean;
      /** Present when the session has not been created on the server yet. */
      pendingCreate?: PendingSessionCreate;
      plannedSetValues?: PlannedSetValues[][];
      /** Positional with `session.exercises`, like `plannedSetValues`. */
      exerciseConfigs?: LiveExerciseConfig[];
      sourcePresetId?: number;
      sourceServerConfigId?: string;
      workoutFormat?: WorkoutFormat;
      timeCapSeconds?: number | null;
    }
  ) => void;
  startWorkoutAtSet: (
    session: PresetSessionResponse,
    setId: string,
    sourceServerConfigId?: string
  ) => void;
  incrementIntervalRound: () => void;
  decrementIntervalRound: () => void;
  setIntervalReps: (reps: number) => void;
  setIntervalStatus: (status: 'rx' | 'scaled') => void;
  setIntervalScalingNotes: (notes: string) => void;
  pauseInterval: () => void;
  resumeInterval: () => void;
  updateIntervalPhaseIndex: (index: number) => void;
  /**
   * Capture the historical PR baseline for an exercise, once. No-op unless a
   * live workout is active and the key is absent — so view/edit renders of the
   * card (which also mount it) can't overwrite it, and idempotency holds even
   * if the stats query resolves twice. `baseline` is the server best (session
   * excluded) or `null` when the exercise has no history.
   */
  capturePrBaseline: (
    exerciseId: string | null,
    baseline: PrBaselineEntry | null
  ) => void;
  /**
   * Capture an exercise's most recent prior-session sets for placeholder
   * resolution, once. Same gating as {@link capturePrBaseline}: no-op unless a
   * live workout is active and the key is absent. Pass `[]` for an exercise
   * with no history — that still marks it captured.
   */
  capturePreviousSessionSets: (
    exerciseId: string | null,
    sets: ExerciseRecentSessionSet[],
    earlierSessions?: ExerciseRecentSessionSet[][]
  ) => void;
  /**
   * Record adaptive signals for exercises not captured yet. No-op outside a
   * live workout; an exercise already captured keeps its first signal so a
   * suggestion doesn't shift mid-workout.
   */
  captureCoachingSignals: (
    exerciseIds: readonly string[],
    signals: readonly ExerciseCoachingSignal[]
  ) => void;
  /** Decline (or restore) the adaptive adjustment for one session exercise. */
  setAdaptiveDeclined: (entryId: string, declined: boolean) => void;
  /** Keep ramp rounding in step with a mid-workout unit preference change. */
  setWeightUnit: (unit: 'kg' | 'lbs') => void;
  /**
   * Switch the whole workout to the other unit of this exercise: kg/lb
   * (`weight`) or km/mi (`distance`). A carry flips both together. `preferredDistance` is the account preference; the
   * store only holds the weight preference.
   */
  switchExerciseUnit: (
    entryId: string,
    kind: ExerciseUnitKind,
    preferredDistance: 'km' | 'miles'
  ) => void;
  /**
   * Ends the live workout. `discarded` marks it as thrown away rather than
   * finished, which the watch bridge reads (`consumeWorkoutDiscarded`) so the
   * watch drops its workout instead of saving it to Health.
   */
  clearWorkout: (options?: {
    discarded?: boolean;
    settledWatchStop?: PendingSettledWatchStop;
  }) => void;
  /**
   * Removes the matching entry from `pendingSettledWatchStops` once detached
   * rev-chain settlement proof for `{ ownerId, sessionId, stopOpId }` is
   * durably persisted.
   */
  clearPendingSettledWatchStop: (
    ownerId: string,
    sessionId: string,
    stopOpId: string
  ) => void;
  /**
   * Complete any set — not just the cursor — and move the next-up highlight to
   * the set right after it, starting the rest before that set. Sets log in any
   * order, so this can leave earlier sets unchecked (holes); each hole stays
   * re-loggable from its own row control.
   * `completedAtMs` is the tap time when the watch logged the set. Omit it
   * and the phone stamps now, which is the right time for a set logged here.
   */
  completeSet: (setId: string, completedAtMs?: number) => void;
  /** Complete the current cursor set. Thin wrapper over {@link completeSet}. */
  completeActiveSet: () => void;
  /**
   * Guarded {@link completeActiveSet} for lock-screen surfaces (the Live
   * Activity button and the rest-notification action): a no-op while a rest
   * is genuinely running or paused, so a press that races — or arrives stale
   * from — a running rest can't complete the set after next. A rest whose
   * deadline has passed counts as ready: backgrounding pauses JS timers, so
   * the resting → ready flip is often still pending when a lock-screen press
   * wakes the app. Returns whether a set was completed.
   */
  completeActiveSetIfReady: () => boolean;
  /**
   * Un-complete a set (undo): drop its completion timestamp and PR stamp. The
   * cursor stays put — every set is independently loggable, so the reopened set
   * is re-logged from its own row control — except when the workout had already
   * finished (no active set), where reopening re-anchors the next-up onto it.
   */
  uncompleteSet: (setId: string) => void;
  /**
   * Un-complete every set of one exercise (checkmarks only; the sets and their
   * values are kept). Restores the cursor invariant like {@link uncompleteSet}.
   */
  clearExerciseCompletions: (entryId: string) => void;
  /** Un-complete every set in the workout and rewind the cursor to the first step. */
  clearAllCompletions: () => void;
  pauseRest: () => void;
  resumeRest: () => void;
  /**
   * Add/remove seconds on the current rest. Resting → shifts the deadline and
   * reschedules the notification; crossing zero behaves like `markRestReady`.
   * Paused → adjusts the captured remaining time. Ready → no-op.
   */
  adjustRest: (deltaSec: number) => void;
  /** Skip the current rest — clears to 'ready' without advancing the cursor. */
  dismissRest: () => void;
  /** Guarded transition fired by the HUD tick when `endsAt` passes. */
  markRestReady: () => void;
  reconcileWithSession: (session: PresetSessionResponse) => void;

  /** Patch value fields on a set. Weight is in kg — UI converts before calling. */
  updateSetField: (setId: string, patch: ActiveSetPatch) => void;
  /**
   * Start a timed/hold set's stopwatch. `startedAt` (epoch ms) is for a timer
   * the watch already started; omitted, it starts now.
   */
  startSetTimer: (setId: string, startedAt?: number) => void;
  /**
   * Record when a set was started (#2840), once per set: later calls for a set
   * that already has a start are ignored. Starting the active set also ends a
   * rest still counting down before it. `startedAt` (epoch ms) defaults to now.
   */
  startSet: (setId: string, startedAt?: number) => void;
  /** Drop a set's stopwatch without writing a duration. */
  clearSetTimer: (setId: string) => void;
  /**
   * Move a running stopwatch's start forward by `deltaMs`, so time spent
   * paused (guided mode's Pause) is not counted. No-op when none is running.
   */
  shiftSetTimer: (setId: string, deltaMs: number) => void;
  /**
   * Stop a running stopwatch and write the elapsed whole seconds (min 1) as
   * the set's duration. Returns the seconds written, or null if none ran.
   */
  stopSetTimer: (setId: string) => number | null;
  /**
   * Append an empty set to an exercise, cloning the last set's structure
   * (rest/type/duration) but not its values. Uses a negative temp id.
   */
  addSetToExercise: (entryId: string) => void;
  /**
   * Insert a copy of a set right after it for the other side (left <-> right).
   * A set with no side becomes left and the copy right. The copy keeps the
   * set's weight/reps/rest/type but none of what describes a performed set
   * (notes/rpe/completed_at/is_pr). No-op when the set is unknown.
   */
  addOtherSideSet: (setId: string) => void;
  /**
   * Append drop sets (3 × -20% by default) stepping down from the base working
   * weight, rounded in the lifter's display unit. The new sets stay editable.
   */
  addDropSetsToExercise: (
    entryId: string,
    baseWeightKg: number,
    unit: DropSetWeightUnit
  ) => void;
  /**
   * Insert ramping warm-up sets (bar, then 50 / 70 / 85% of the working
   * weight) ahead of the exercise's first working set. Warm-ups that have not
   * been logged are replaced, so tapping again does not stack them; one that
   * has been logged stops the action, since the ramp is already under way.
   */
  addWarmupSetsToExercise: (
    entryId: string,
    workingWeightKg: number,
    unit: DropSetWeightUnit,
    options?: WarmupOptions
  ) => void;
  /**
   * Delete a set, renumbering the rest. Deleting an exercise's last remaining
   * set removes the exercise from the session entirely.
   */
  deleteSet: (setId: string) => void;
  /**
   * Set rest_time on every set of an exercise. For a superset member the
   * write covers every set of every member — rest is per-round, so the
   * chips must stay in agreement.
   */
  setExerciseRest: (entryId: string, seconds: number) => void;
  /**
   * Set the rest after a set, and after the sets still to do later in the
   * exercise that share its current rest and kind (warm-up or working), so a
   * change carries on while a rest planned differently is kept. A superset
   * writes whole rounds, for every member.
   */
  setUpcomingRest: (setId: string, seconds: number) => void;
  /**
   * Rebase `startedAt` so the wall-clock span from start to the last completed
   * set equals `minutes` — the end-of-workout "adjust duration" path for a
   * workout left open across a long break. Duration stamping (and the calories
   * the server derives from it) reads `startedAt` at flush time, so this one
   * field is the whole correction. Marks the session dirty so the finish flush
   * rewrites the server durations. No-op without a live session or a
   * post-start completion.
   */
  setWorkoutDurationMinutes: (minutes: number) => void;
  /**
   * Rename the live session. A no-op for an empty or unchanged name; otherwise
   * marks the session dirty so autosave persists the new name to the server.
   */
  renameSession: (name: string) => void;
  /**
   * Set the per-exercise note. A no-op if the entry is missing or the trimmed
   * value is unchanged; an empty (or whitespace-only) string clears it to
   * `null`. Marks the session dirty so autosave persists the note.
   */
  setExerciseNotes: (entryId: string, notes: string | null) => void;
  /**
   * An exercise's library settings were edited while a workout is running: the
   * workout copied them when the exercise was added, so refresh the copy.
   * Today that is its distance unit and how weight and reps count (`load_convention`), which also
   * decides whether the set menu offers left and right sides. A server that
   * does not send the setting (undefined) leaves the workout as it is.
   */
  refreshExerciseSettings: (
    exercise: Pick<Exercise, 'id' | 'load_convention' | 'distance_unit'>,
    options?: { onlyIfMissing?: boolean }
  ) => void;
  /** Append a client-built exercise entry (client uuid) with one default set. */
  addExercise: (exercise: Exercise, preferredEntryId?: string) => void;
  /**
   * Delete an exercise entry entirely, reconciling steps, completion/PR maps,
   * cursor, rest, and superset grouping (a leftover 1-member group dissolves).
   */
  removeExercise: (entryId: string) => void;
  /**
   * Swap an entry's exercise for another, resetting it to a single default set
   * (the old sets no longer describe the new movement). The entry keeps its
   * position and superset grouping.
   */
  setFormCheckForSet: (setId: string, data: StoredSetFormCheck | null) => void;
  replaceExercise: (entryId: string, exercise: Exercise) => void;
  /**
   * Machine settings edited during the workout (#3990): updates the machine
   * copy every exercise of this workout carries, so each of them shows the
   * new settings at once.
   */
  updateMachineInConfigs: (
    machineId: string,
    patch: Partial<PresetExerciseMachine>
  ) => void;
  /**
   * Superset `picked` with `current`: create a group of the two, or add
   * `picked` as a member of current's existing group. `picked` moves to sit
   * immediately after the last member of current's run, and every member's
   * rest_time is harmonized to the anchor's (deliberately lossy — rest is
   * per-round). `picked` must be ungrouped; grouped exercises must be
   * ungrouped first.
   */
  supersetWith: (currentEntryId: string, pickedEntryId: string) => void;
  /**
   * Remove an exercise from its superset. A middle member also moves to
   * just after the run so the remaining members stay adjacent; a remaining
   * 1-member group is dissolved by normalization.
   */
  ungroupExercise: (entryId: string) => void;
  /**
   * Reorder exercises by draggable item — a solo exercise or a whole superset
   * run, which moves as one indivisible block. `fromItemIndex`/`toItemIndex`
   * index the item list from `buildExerciseReorderItems`. A no-op / out-of-range
   * move or a null session leaves state untouched.
   */
  reorderExercises: (fromItemIndex: number, toItemIndex: number) => void;
  /**
   * Do an upcoming exercise now: it moves to sit just before the exercise the
   * cursor is on, and the cursor moves to its first set still to do — for a
   * machine that is taken, or a quick change of order. The exercise that was
   * current comes straight after. A superset moves as one block, as in
   * `reorderExercises`. No-op for the current exercise or an earlier one.
   * `anchorEntryId` overrides "the current exercise" (the watch sends the
   * one it is on).
   */
  doExerciseNow: (entryId: string, anchorEntryId?: string) => void;
  /** Update session location */
  setSessionLocation: (location: string | null) => void;
  /**
   * Fold an autosave response back into the store. `sentRevision` is the
   * `sessionRevision` captured when the request's payload was built: if no
   * edits landed mid-flight the server session is adopted wholesale (and the
   * dirty flag cleared); otherwise only server ids are grafted positionally
   * into the local session, which keeps its newer values and stays dirty.
   * `sentEntryIds` is the exercise-entry id order captured at the same
   * moment: a mid-flight reorder or delete breaks the positional graft, so
   * the graft is skipped when the local prefix no longer matches (the still-
   * dirty session is resent by the pending debounce or trailing save).
   * `sentSetIds`, when captured, is each exercise's set-id order at that
   * same moment. Inserting warm-ups (or any other set-order or set-count
   * change) while the save is in flight would map the server ids onto the
   * new sets, so the graft is skipped and the newer shape gets its own save.
   */
  applyServerSession: (
    serverSession: PresetSessionResponse,
    sentRevision: number,
    sentEntryIds: string[],
    sentSetIds?: string[][],
    sentEntrySwapGenerations?: Readonly<Record<string, number>>
  ) => void;
  /**
   * Atomically adopt verified server set IDs (and optional recovered
   * `offlineBaseRevision`) into the live workout store for matching surviving
   * temporary sets, preserving local values/dirty state and leaving newly
   * added sets unmapped.
   */
  adoptVerifiedServerSetIds: (
    sessionId: string,
    runKey: ActiveWorkoutRunKey,
    verifiedByEntryAndTempSetId: ReadonlyMap<string, number>,
    options?:
      | number
      | {
          nextOfflineBaseRevision?: number | null;
          nextAcknowledgedServerRevision?: number | null;
          nextSessionRevision?: number;
          nextWatchSaveConflictBaseRevision?: number | null;
          clearPendingAutosaveAttempts?: boolean;
          swappedEntryIds?: ReadonlySet<string>;
        }
  ) => void;
}

/** Fields the active-workout screen can edit on a set. */
export type ActiveSetPatch = Partial<
  Pick<
    ExerciseEntrySetResponse,
    | 'weight'
    | 'reps'
    | 'duration'
    | 'distance'
    | 'rpe'
    | 'rir'
    | 'side'
    | 'set_type'
    | 'notes'
    | 'rest_time'
  >
>;

const initialData: Pick<
  ActiveWorkoutState,
  | 'sessionId'
  | 'runId'
  | 'session'
  | 'startedAt'
  | 'steps'
  | 'completedSetIds'
  | 'activeSetId'
  | 'rest'
  | 'restStartedBySetId'
  | 'restExpiredAt'
  | 'sessionRevision'
  | 'hasUnsavedChanges'
  | 'createdByLiveStart'
  | 'pendingCreate'
  | 'createAttempted'
  | 'offlineBaseRevision'
  | 'acknowledgedServerRevision'
  | 'pendingWatchPostStampFinish'
  | 'confirmedWatchStampHandoff'
  | 'pendingSettledWatchStops'
  | 'pendingAutosaveAttempts'
  | 'watchSaveConflictBaseRevision'
  | 'prBaseline'
  | 'prSetIds'
  | 'formChecks'
  | 'resumedDurationMinutes'
  | 'setRenderKeys'
  | 'lastIssuedTempSetId'
  | 'adoptedTempSetIds'
  | 'exerciseSwapGenerations'
  | 'setTimerStartedAt'
  | 'setStartedAt'
  | 'setStartSupported'
  | 'plannedSetValues'
  | 'previousSessionSets'
  | 'earlierSessionSets'
  | 'exerciseConfigs'
  | 'coachingSignals'
  | 'declinedAdaptive'
  | 'weightUnit'
  | 'exerciseUnits'
  | 'sourcePresetId'
  | 'sourceServerConfigId'
  | 'workoutFormat'
  | 'timeCapSeconds'
  | 'intervalPhases'
  | 'intervalPhaseIndex'
  | 'isIntervalPaused'
  | 'intervalPauseStartedAt'
  | 'watchIntervalRevision'
  | 'watchExcludedPauseMs'
  | 'watchArmedAt'
  | 'intervalRoundsCompleted'
  | 'intervalRepsCompleted'
  | 'intervalStatus'
  | 'intervalScalingNotes'
  | 'splitClockEnabled'
  | 'splitTransitions'
  | 'splitTargetSeconds'
  | 'splitGpsRuns'
> = {
  sessionId: null,
  runId: null,
  session: null,
  startedAt: null,
  steps: [],
  completedSetIds: {},
  activeSetId: null,
  rest: READY_REST,
  restStartedBySetId: null,
  restExpiredAt: null,
  sessionRevision: 0,
  hasUnsavedChanges: false,
  createdByLiveStart: false,
  pendingCreate: null,
  createAttempted: false,
  offlineBaseRevision: null,
  acknowledgedServerRevision: null,
  pendingWatchPostStampFinish: null,
  confirmedWatchStampHandoff: null,
  pendingSettledWatchStops: [],
  pendingAutosaveAttempts: [],
  watchSaveConflictBaseRevision: null,
  prBaseline: {},
  prSetIds: {},
  formChecks: {},
  resumedDurationMinutes: {},
  setRenderKeys: {},
  lastIssuedTempSetId: 0,
  adoptedTempSetIds: {},
  exerciseSwapGenerations: {},
  setTimerStartedAt: {},
  setStartedAt: {},
  setStartSupported: false,
  plannedSetValues: {},
  previousSessionSets: {},
  earlierSessionSets: {},
  exerciseConfigs: {},
  coachingSignals: {},
  declinedAdaptive: {},
  weightUnit: 'kg',
  exerciseUnits: {},
  sourcePresetId: null,
  sourceServerConfigId: null,
  workoutFormat: 'standard',
  timeCapSeconds: null,
  intervalPhases: [],
  intervalPhaseIndex: 0,
  isIntervalPaused: false,
  intervalPauseStartedAt: null,
  watchIntervalRevision: 0,
  watchExcludedPauseMs: 0,
  watchArmedAt: null,
  intervalRoundsCompleted: 0,
  intervalRepsCompleted: 0,
  intervalStatus: 'rx',
  intervalScalingNotes: '',
  splitClockEnabled: false,
  splitTransitions: false,
  splitTargetSeconds: null,
  splitGpsRuns: false,
};

/**
 * Flatten a session into the step sequence the cursor walks.
 *
 * Solo exercises contribute one step per set, each carrying its own set's
 * configured `rest_time`. A preset can vary rest per set (e.g. shorter rest
 * after warm-up sets), and every set must speak for itself rather than the
 * exercise's first set standing in for all of them. Superset runs (adjacent
 * 2+ exercises sharing a `superset_group`) are interleaved into rounds: round
 * `n` is one set of each member in order (positional — members whose sets
 * are exhausted drop out). `restSec` is the rest taken *before* a step, so
 * each round's first step carries that round's group rest (the anchor
 * member's same-round set) and the rest of the round carries 0 and rest
 * happens after a full round, not between partners. Drop-set steps always
 * carry 0: a drop continues the previous set with no pause.
 */
export function buildStepsFromSession(
  session: PresetSessionResponse
): WorkoutStep[] {
  const steps: WorkoutStep[] = [];
  const runByFirstEntryId = new Map(
    getSupersetRuns(session.exercises).map((run) => [run.entryIds[0], run])
  );
  const byEntryId = new Map(session.exercises.map((e) => [e.id, e]));
  const consumed = new Set<string>();

  const pushStep = (
    exercise: ExerciseEntryResponse,
    set: ExerciseEntrySetResponse,
    restSec: number
  ) => {
    steps.push({
      exerciseId: exercise.id,
      setId: String(set.id),
      exerciseName:
        exercise.exercise_snapshot?.name ??
        i18n.t('workout.exercise', { defaultValue: 'Exercise' }),
      exerciseImage: exercise.exercise_snapshot?.images?.[0] ?? null,
      restSec: isDropSetType(set.set_type) ? 0 : restSec,
    });
  };

  for (const exercise of session.exercises) {
    if (consumed.has(exercise.id)) continue;

    const run = runByFirstEntryId.get(exercise.id);
    if (!run) {
      exercise.sets.forEach((set, index) => {
        // The second side of a pair starts without a rest.
        const rest = isSideSwitchAfter(exercise.sets, index - 1)
          ? SIDE_SWITCH_REST_SEC
          : (set.rest_time ?? getDefaultRestSec());
        pushStep(exercise, set, rest);
      });
      continue;
    }

    const members = run.entryIds.map((id) => byEntryId.get(id)!);
    for (const id of run.entryIds) consumed.add(id);

    // Rest is per-round; group actions harmonize every member's rest_time
    // within a round, so the anchor's set for that round speaks for the
    // whole group, but different rounds may still carry different rest.
    const roundCount = Math.max(...members.map((m) => m.sets.length));
    for (let round = 0; round < roundCount; round++) {
      const groupRest =
        members[0].sets[round]?.rest_time ?? getDefaultRestSec();
      let firstInRound = true;
      for (const member of members) {
        const set = member.sets[round];
        if (!set) continue;
        pushStep(member, set, firstInRound ? groupRest : 0);
        firstInRound = false;
      }
    }
  }
  return steps;
}

/**
 * Pair each local exercise with the server's copy of it, indexed by the local
 * exercise's position (`undefined` when the server has no copy).
 *
 * Exercises are matched by entry id first: the payload carries the entry id
 * (a client-added exercise sends its own uuid, which the server keeps), so the
 * pairing holds even when the reply comes back in a different order. Only an
 * exercise whose id the server does not know falls back to the server entry at
 * the same position, and only when that entry is not one the local session
 * already holds under its own id. That covers a server that assigns its own id
 * to an added exercise.
 *
 * `positionalFallbacks` counts the exercises paired that way.
 */
function pairExercisesWithServer(
  local: PresetSessionResponse,
  server: PresetSessionResponse
): {
  pairs: (PresetSessionResponse['exercises'][number] | undefined)[];
  positionalFallbacks: number;
} {
  const serverById = new Map(server.exercises.map((e) => [String(e.id), e]));
  const localIds = new Set(local.exercises.map((e) => String(e.id)));
  const claimed = new Set<string>();
  const pairs = local.exercises.map((exercise) => {
    const match = serverById.get(String(exercise.id));
    if (match) claimed.add(String(match.id));
    return match;
  });
  let positionalFallbacks = 0;
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i] != null) continue;
    const candidate = server.exercises[i];
    if (
      candidate != null &&
      !claimed.has(String(candidate.id)) &&
      !localIds.has(String(candidate.id))
    ) {
      pairs[i] = candidate;
      claimed.add(String(candidate.id));
      positionalFallbacks++;
    }
  }
  return { pairs, positionalFallbacks };
}

/**
 * Describe how a save reply differs from what was sent, or null when the reply
 * holds the sent exercises in the sent order. A reply that reorders the
 * exercises is what let a set id cross onto another exercise (#3295), so a
 * mismatch is logged with the ids on both sides.
 */
export function describeSaveReplyMismatch(
  local: PresetSessionResponse,
  server: PresetSessionResponse,
  sentEntryIds: string[]
): string | null {
  const serverIds = server.exercises.map((e) => String(e.id));
  const sent = sentEntryIds.map(String);
  const sameOrder =
    serverIds.length === sent.length &&
    serverIds.every((id, i) => id === sent[i]);
  const { positionalFallbacks } = pairExercisesWithServer(local, server);
  if (sameOrder && positionalFallbacks === 0) return null;
  return (
    `Active workout save reply does not match what was sent: sent exercises [${sent.join(', ')}], ` +
    `reply [${serverIds.join(', ')}], paired by position ${positionalFallbacks}`
  );
}

/**
 * Map local set ids → server set ids. Exercises are paired by entry id (see
 * `pairExercisesWithServer`); sets within a paired exercise are matched by
 * position, which is valid because the payload preserves set order and the
 * server reconciles in order. A change in set order or count while a save is
 * in flight (warm-ups prepended onto `[101, 102]`) breaks that, so
 * `applyServerSession` skips the graft when the local entry-id prefix no
 * longer matches, or when a captured set-id snapshot differs. Callers that
 * omit the snapshot keep grafting an append or a delete, which still share a
 * prefix of the sets that were sent.
 *
 * Sets beyond the shorter side are unmapped — callers keep the local id
 * (temp ids re-save on the next autosave; id churn only, no data loss).
 */
export function buildSetIdMap(
  local: PresetSessionResponse,
  server: PresetSessionResponse
): Map<string, string> {
  const map = new Map<string, string>();
  const { pairs } = pairExercisesWithServer(local, server);
  local.exercises.forEach((exercise, i) => {
    const serverExercise = pairs[i];
    if (!serverExercise) return;
    const setCount = Math.min(exercise.sets.length, serverExercise.sets.length);
    for (let j = 0; j < setCount; j++) {
      map.set(String(exercise.sets[j].id), String(serverExercise.sets[j].id));
    }
  });
  return map;
}

/**
 * Return a copy of `local` whose exercise and set ids are replaced by the ids
 * the server holds for the same exercises. Local values (weight/reps/etc.)
 * are kept untouched; entries the server has no copy of keep their (temp)
 * ids. See `buildSetIdMap` for how exercises and sets are paired.
 */
export function graftServerSessionIds(
  local: PresetSessionResponse,
  server: PresetSessionResponse
): PresetSessionResponse {
  const { pairs } = pairExercisesWithServer(local, server);
  return {
    ...local,
    exercises: local.exercises.map((exercise, i) => {
      const serverExercise = pairs[i];
      if (!serverExercise) return exercise;
      return {
        ...exercise,
        id: serverExercise.id,
        sets: exercise.sets.map((set, j) => {
          const serverSet = serverExercise.sets[j];
          return serverSet ? { ...set, id: serverSet.id } : set;
        }),
      };
    }),
  };
}

/**
 * Next negative placeholder id for a client-added set. Derived from the
 * session (not a module counter) so ids stay unique across cold restarts
 * while unsaved temp sets are still present.
 *
 * Also avoids any numeric value still held in `setRenderKeys`: after a churn
 * frees a negative id from the session (e.g. `-1` → a server id), the freed
 * `-1` lives on as a rendered row's birth key. Minting `-1` again would give
 * two rows the same React key, so the next id sits below every render key too.
 */
function minTempSetIdInSession(
  session: PresetSessionResponse | null | undefined,
  floor = 0
): number {
  let min = Number.isInteger(floor) && floor < 0 ? floor : 0;
  if (!session) return min;
  for (const exercise of session.exercises) {
    for (const set of exercise.sets) {
      if (Number.isInteger(set.id) && set.id < min) min = set.id;
    }
  }
  return min;
}

function nextTempSetId(
  session: PresetSessionResponse,
  setRenderKeys: Record<string, string>,
  lastIssuedTempSetId = 0
): number {
  let min = minTempSetIdInSession(session, lastIssuedTempSetId);
  for (const key of Object.values(setRenderKeys)) {
    const n = Number(key);
    if (Number.isInteger(n) && n < min) min = n;
  }
  return min - 1;
}

function makeDefaultSet(
  id: number,
  setNumber: number,
  modality: ExerciseModality
): ExerciseEntrySetResponse {
  return {
    id,
    set_number: setNumber,
    set_type: 'normal',
    reps: null,
    weight: null,
    duration: null,
    distance: null,
    // Cardio efforts carry no between-set rest; a nonzero value would both
    // start the rest timer and inflate the server's set-derived duration.
    rest_time: isCardioModality(modality) ? 0 : getDefaultRestSec(),
    notes: null,
    rpe: null,
    completed_at: null,
    is_pr: false,
  };
}

/**
 * Locate a set's owning exercise and its index within that exercise. The index
 * doubles as the superset round the set belongs to (round `n` is the `n`th set
 * of each member). Returns null when the id isn't in the session.
 */
function locateSet(
  session: PresetSessionResponse,
  setId: string
): { exercise: ExerciseEntryResponse; setIndex: number } | null {
  for (const exercise of session.exercises) {
    const setIndex = exercise.sets.findIndex((s) => String(s.id) === setId);
    if (setIndex >= 0) return { exercise, setIndex };
  }
  return null;
}

/**
 * Hevy-style completion adoption: a set logged with empty weight/reps commits
 * its assumed (placeholder) values, so what the user saw grayed-in is exactly
 * what gets recorded. Returns the session with the target set patched, or the
 * input session unchanged when there's nothing to adopt. Runs before PR
 * detection so an adopted weight can earn a record, and before the rest
 * notification is built so the next set's cascade sees the adopted values.
 */
function adoptAssumedSetValues(
  state: Pick<
    ActiveWorkoutState,
    | 'session'
    | 'previousSessionSets'
    | 'earlierSessionSets'
    | 'plannedSetValues'
    | 'exerciseConfigs'
    | 'coachingSignals'
    | 'declinedAdaptive'
    | 'weightUnit'
    | 'exerciseUnits'
    | 'workoutFormat'
  >,
  setId: string
): PresetSessionResponse | null {
  const session = state.session;
  if (!session) return session;
  const located = locateSet(session, setId);
  if (!located) return session;
  const { exercise, setIndex } = located;
  const target = exercise.sets[setIndex];

  // Only the fields the modality renders adopt: a duration set must not be
  // stamped with legacy isometric reps from history, and a weighted set must
  // not inherit a duration. Cardio renders duration + distance, so both adopt.
  const modality = resolveSnapshotModality(exercise.exercise_snapshot);
  const durationLike = isDurationModality(modality);
  const cardio = isCardioModality(modality);
  const weightDuration = isWeightDurationModality(modality);
  const weightDistance = isWeightDistanceModality(modality);
  const relevantFilled = cardio
    ? target.duration != null && target.distance != null
    : durationLike
      ? target.duration != null
      : weightDuration
        ? target.weight != null && target.duration != null
        : weightDistance
          ? target.weight != null && target.distance != null
          : modality === 'reps_only'
            ? target.reps != null
            : target.weight != null && target.reps != null;
  if (relevantFilled) return session;

  const assumed = resolveLiveAssumedSetValues(
    exercise,
    historyForExercise(state.previousSessionSets, exercise.exercise_id),
    state
  )[setIndex];
  // The watch's count is what the phone shows in grey, so log that.
  const { sessionId, startedAt } = useActiveWorkoutStore.getState();
  const reps =
    liveRepsFor(
      useLiveRepsStore.getState().reading,
      sessionId,
      startedAt,
      setId
    ) ?? assumed.reps;
  const patch: ActiveSetPatch = cardio
    ? {
        duration: target.duration ?? assumed.duration ?? null,
        distance: target.distance ?? assumed.distance ?? null,
      }
    : durationLike
      ? { duration: target.duration ?? assumed.duration ?? null }
      : weightDuration
        ? {
            weight: target.weight ?? assumed.weight,
            duration: target.duration ?? assumed.duration ?? null,
          }
        : weightDistance
          ? {
              weight: target.weight ?? assumed.weight,
              distance: target.distance ?? assumed.distance ?? null,
            }
          : modality === 'reps_only'
            ? { reps: target.reps ?? reps }
            : {
                weight: target.weight ?? assumed.weight,
                reps: target.reps ?? reps,
              };
  if (Object.values(patch).every((v) => v == null)) return session;

  return {
    ...session,
    exercises: session.exercises.map((e) =>
      e.id !== exercise.id
        ? e
        : {
            ...e,
            sets: e.sets.map((s, i) =>
              i === setIndex ? { ...s, ...patch } : s
            ),
          }
    ),
  };
}

/**
 * The rest to run before `nextSetId` given that `completedSetId` was just
 * logged. Rest is per-round: superset partners in the same round go
 * back-to-back (0), and the group rest is taken before moving on to a new
 * round or exercise. The step-baked `restSec` also encodes this, but only for
 * the planned interleaving — out-of-order logging makes the cursor land on an
 * interior partner (baked 0) when a real between-rounds rest is actually owed,
 * so derive the rest from the true relationship between the two sets instead.
 * Rest recovers from the work just done: the completed set's own `rest_time`
 * speaks for it (not another set's — a preset can vary rest per set), so the
 * timer after an exercise's final set still uses that set's own rest, not the
 * next one's.
 * Drop sets take no rest before them regardless of what was just logged.
 */
function restSecBeforeNextSet(
  session: PresetSessionResponse,
  completedSetId: string,
  nextSetId: string
): number {
  const to = locateSet(session, nextSetId);
  if (!to) return getDefaultRestSec();
  if (isDropSetType(to.exercise.sets[to.setIndex]?.set_type)) return 0;

  const from = locateSet(session, completedSetId);
  if (!from)
    return to.exercise.sets[to.setIndex]?.rest_time ?? getDefaultRestSec();

  // Back-to-back superset partners: same run, different member, same round.
  const toRun = getSupersetRuns(session.exercises).find((r) =>
    r.entryIds.includes(to.exercise.id)
  );
  if (
    toRun != null &&
    toRun.entryIds.includes(from.exercise.id) &&
    from.exercise.id !== to.exercise.id &&
    from.setIndex === to.setIndex
  ) {
    return 0;
  }
  // Left then right (or right then left) of the same set: no rest between the
  // two sides, the full rest comes after the second one.
  if (
    from.exercise.id === to.exercise.id &&
    to.setIndex === from.setIndex + 1 &&
    isSideSwitchAfter(from.exercise.sets, from.setIndex)
  ) {
    return SIDE_SWITCH_REST_SEC;
  }
  return from.exercise.sets[from.setIndex]?.rest_time ?? getDefaultRestSec();
}

/**
 * The step after `setId` once it is logged: the first uncompleted step after
 * it, else the earliest uncompleted hole anywhere, else null when every set is
 * done. `completedSetIds` is the map with `setId` already in it.
 */
function nextStepAfter(
  steps: WorkoutStep[],
  completedSetIds: CompletedSetMap,
  setId: string
): WorkoutStep | null {
  const index = steps.findIndex((s) => s.setId === setId);
  return (
    steps.slice(index + 1).find((s) => completedSetIds[s.setId] == null) ??
    steps.find((s) => completedSetIds[s.setId] == null) ??
    null
  );
}

/**
 * The rest logging `setId` would start: the break before the next-up set, 0
 * when none is owed (back-to-back superset partners, a drop set next), null
 * when it is the last set so no rest follows. The one rule `completeSet` and
 * the focus view's Log set button share.
 */
export function restSecAfterLoggingSet(
  session: PresetSessionResponse,
  steps: WorkoutStep[],
  completedSetIds: CompletedSetMap,
  setId: string
): number | null {
  if (!steps.some((s) => s.setId === setId)) return null;
  const next = nextStepAfter(steps, { ...completedSetIds, [setId]: 0 }, setId);
  return next == null ? null : restSecBeforeNextSet(session, setId, next.setId);
}

/** The exercises that take their rest together: a superset's members, or just it. */
function roundMembers(
  session: PresetSessionResponse,
  exercise: ExerciseEntryResponse
): ExerciseEntryResponse[] {
  const run = getSupersetRuns(session.exercises).find((r) =>
    r.entryIds.includes(exercise.id)
  );
  return run == null
    ? [exercise]
    : session.exercises.filter((e) => run.entryIds.includes(e.id));
}

/** A round's planned rest: the first member that has a set in it speaks for all. */
function roundRestSec(members: ExerciseEntryResponse[], index: number): number {
  const set = members.find((m) => m.sets[index] != null)?.sets[index];
  return set?.rest_time ?? getDefaultRestSec();
}

/**
 * The rest to show on a set still to do, or null when none can follow it (the
 * last set, a drop set or the other side next, a format that times itself).
 * Inside a superset it is the rest after the round.
 */
export function upcomingRestForSet(
  state: Pick<
    ActiveWorkoutState,
    'session' | 'steps' | 'completedSetIds' | 'workoutFormat'
  >,
  setId: string
): { seconds: number; perRound: boolean } | null {
  const { session, steps, completedSetIds, workoutFormat } = state;
  if (session == null || workoutFormat !== 'standard') return null;
  const at = locateSet(session, setId);
  if (at == null || completedSetIds[setId] != null) return null;
  const members = roundMembers(session, at.exercise);
  const perRound = members.length > 1;
  // Log the rest of the round too, so the rest is judged at its end.
  const round = members.flatMap((m) => {
    const set = m.sets[at.setIndex];
    return set != null ? [String(set.id)] : [];
  });
  const lastOfRound = round[round.length - 1];
  const done = { ...completedSetIds };
  for (const id of round) done[id] = 0;
  const owed = restSecAfterLoggingSet(session, steps, done, lastOfRound);
  if (owed == null) return null;
  // What logging the round starts, so the preview, an edit and the countdown
  // agree even when a deleted set left a member with another rest.
  const seconds = owed > 0 ? owed : roundRestSec(members, at.setIndex);
  // Zero is shown, and adjustable, only when it was chosen: a drop set next
  // takes no rest whatever the set before says.
  const next = nextStepAfter(steps, done, lastOfRound);
  const nextAt = next != null ? locateSet(session, next.setId) : null;
  const nextSet = nextAt?.exercise.sets[nextAt.setIndex];
  const dropNext = isDropSetType(nextSet?.set_type);
  if (owed === 0 && (seconds > 0 || dropNext)) return null;
  return { seconds, perRound };
}

/**
 * Seed the completion map from server-persisted `completed_at` timestamps so
 * a workout started from a session with prior progress resumes where it left
 * off. Missing or unparseable timestamps count as not completed. Also used by
 * read-only session views to derive done/upcoming per set.
 */
export function seedCompletionFromSession(
  session: PresetSessionResponse
): CompletedSetMap {
  const seeded: CompletedSetMap = {};
  for (const exercise of session.exercises) {
    for (const s of exercise.sets) {
      if (s.completed_at == null) continue;
      const ms = Date.parse(s.completed_at);
      if (!Number.isNaN(ms)) seeded[String(s.id)] = ms;
    }
  }
  return seeded;
}

/**
 * Seed the set-start map from server-persisted `started_at` timestamps, the
 * same way {@link seedCompletionFromSession} seeds completions.
 */
export function seedSetStartsFromSession(
  session: PresetSessionResponse
): SetStartedMap {
  const seeded: SetStartedMap = {};
  for (const exercise of session.exercises) {
    for (const s of exercise.sets) {
      if (s.started_at == null) continue;
      const ms = Date.parse(s.started_at);
      if (!Number.isNaN(ms)) seeded[String(s.id)] = ms;
    }
  }
  return seeded;
}

/**
 * Session-level wrapper over `normalizeSessionSupersetGroups` — the one choke
 * point that dissolves 1-member remainders after ungroup/member deletion and
 * scrubs stale values from external edits. Returns the input object unchanged
 * when nothing needs clearing.
 *
 * Note this also *preserves* any adjacent 2+ run: making stale same-value
 * singletons adjacent would fuse them into a group here. The reorder helpers
 * (`moveSessionExerciseItem`/`moveDraftExerciseItem`) pre-clear such stale
 * values before moving, so a drag reorder can't trigger that fusion; any future
 * insert-in-middle feature would need the same guard.
 */
function normalizeSupersetGroups(
  session: PresetSessionResponse
): PresetSessionResponse {
  const exercises = normalizeSessionSupersetGroups(session.exercises);
  if (exercises === session.exercises) return session;
  return { ...session, exercises };
}

/**
 * `prev` when `next` holds exactly the same keys and values, otherwise
 * `next`. The session rebuilds below recreate the per-set maps on every edit;
 * keeping the old object when nothing in it changed lets the memoized
 * consumers (exercise cards, the rail) skip a value-only edit's re-render.
 */
function keepIfUnchanged<T extends Record<string, unknown>>(
  prev: T,
  next: T
): T {
  const keys = Object.keys(prev);
  if (keys.length !== Object.keys(next).length) return next;
  for (const key of keys) {
    if (!Object.hasOwn(next, key) || next[key] !== prev[key]) return next;
  }
  return prev;
}

/**
 * Shared tail of every session-edit action: rebuild steps from the edited
 * session, prune/repoint completion and cursor (same rules as
 * `reconcileWithSession`), bump the revision, and mark unsaved changes.
 * Returns the partial state for the caller to `set()`.
 */
/**
 * Moves each set's planned values to the id the server gave the set, so a copy
 * made with a temporary id (Add other side) keeps its plan after autosave.
 */
function remapPlannedSetValues(
  planned: Record<string, PlannedSetValues>,
  setIdMap: ReadonlyMap<string, string>
): Record<string, PlannedSetValues> {
  const next: Record<string, PlannedSetValues> = {};
  for (const id of Object.keys(planned)) {
    next[setIdMap.get(id) ?? id] = planned[id];
  }
  return next;
}

function buildSessionEditState(
  state: Pick<
    ActiveWorkoutState,
    | 'completedSetIds'
    | 'prSetIds'
    | 'formChecks'
    | 'setStartedAt'
    | 'activeSetId'
    | 'rest'
    | 'sessionRevision'
  >,
  editedSession: PresetSessionResponse
): Partial<ActiveWorkoutState> {
  const nextSession = normalizeSupersetGroups(editedSession);
  const newSteps = buildStepsFromSession(nextSession);
  const newSetIds = new Set(newSteps.map((s) => s.setId));

  const nextCompleted: CompletedSetMap = {};
  for (const id of Object.keys(state.completedSetIds)) {
    if (newSetIds.has(id)) nextCompleted[id] = state.completedSetIds[id];
  }

  // Prune PR stamps alongside completions: a set removed from the session (or
  // whose temp id was re-minted) must not resurrect a stale `is_pr: true` into
  // the next payload.
  const nextPr: PrSetMap = {};
  for (const id of Object.keys(state.prSetIds)) {
    if (newSetIds.has(id)) nextPr[id] = true;
  }
  const nextFormChecks: FormCheckMap = {};
  for (const id of Object.keys(state.formChecks ?? {})) {
    if (newSetIds.has(id)) nextFormChecks[id] = state.formChecks[id]!;
  }
  // Same for set starts: a deleted set's start goes with its row.
  const nextStarted: SetStartedMap = {};
  for (const id of Object.keys(state.setStartedAt)) {
    if (newSetIds.has(id)) nextStarted[id] = state.setStartedAt[id];
  }

  // If the cursor's set was deleted (or the workout was finished and a new
  // set appeared), fall back to the first uncompleted step.
  let nextActiveSetId = state.activeSetId;
  if (nextActiveSetId == null || !newSetIds.has(nextActiveSetId)) {
    const fallback = newSteps.find((s) => !nextCompleted[s.setId]);
    nextActiveSetId = fallback?.setId ?? null;
  }

  let nextRest = state.rest;
  if (nextActiveSetId !== state.activeSetId) {
    cancelCurrentRestNotification(state.rest);
    nextRest = READY_REST;
  }

  return {
    session: nextSession,
    steps: newSteps,
    completedSetIds: keepIfUnchanged(state.completedSetIds, nextCompleted),
    prSetIds: keepIfUnchanged(state.prSetIds, nextPr),
    formChecks: keepIfUnchanged(state.formChecks ?? {}, nextFormChecks),
    setStartedAt: keepIfUnchanged(state.setStartedAt, nextStarted),
    activeSetId: nextActiveSetId,
    rest: nextRest,
    sessionRevision: state.sessionRevision + 1,
    hasUnsavedChanges: true,
  };
}

/**
 * Cancel any pending notification attached to the current rest. Safe to call
 * from any action that replaces or clears the rest state.
 */
function cancelCurrentRestNotification(rest: Rest): void {
  if (rest.scheduledNotificationId) {
    void cancelScheduledNotification(rest.scheduledNotificationId);
  }
}

/**
 * Build the rest-complete notification's title/body from the upcoming set, so
 * the alert says what's next (exercise, set N of M, rep target) instead of just
 * the exercise name.
 */
export function buildRestNotificationContent(
  t: TFunction,
  session: PresetSessionResponse | null,
  setId: string | null,
  fallbackExerciseName: string
): { title: string; body: string } {
  // Assumed-aware so an upcoming set with empty fields still announces its
  // placeholder rep target, matching what the row shows grayed-in.
  const desc = describeActiveSetAssumed(
    session,
    setId,
    useActiveWorkoutStore.getState()
  );
  if (desc != null) {
    const name = desc.exerciseName ?? fallbackExerciseName;
    const setProgress = t('notifications.rest.bodySetProgress', {
      defaultValue: '{{name}} · Set {{setNumber}} of {{setCount}}',
      name,
      setNumber: desc.setNumber,
      setCount: desc.setCount,
    });
    let body: string;
    if (desc.durationSec != null) {
      body = t('notifications.rest.bodySetProgressDuration', {
        defaultValue: '{{setProgress}} · {{duration}} target',
        setProgress,
        duration: formatDurationSeconds(desc.durationSec),
      });
    } else if (desc.reps != null) {
      body = t('notifications.rest.bodySetProgressReps', {
        defaultValue: '{{setProgress}} · {{formattedCount}} reps target',
        defaultValue_one: '{{setProgress}} · {{formattedCount}} rep target',
        defaultValue_other: '{{setProgress}} · {{formattedCount}} reps target',
        setProgress,
        count: desc.reps,
        formattedCount: formatLocalizedNumber(desc.reps, {
          maximumFractionDigits: 0,
        }),
      });
    } else {
      body = setProgress;
    }
    return {
      title: t('notifications.rest.nextSetTitle', {
        defaultValue: 'Rest complete: next set up',
      }),
      body,
    };
  }
  return {
    title: t('notifications.rest.title', { defaultValue: 'Rest complete' }),
    body: fallbackExerciseName,
  };
}

/**
 * Schedule the rest-complete notification for the rest identified by `token`,
 * writing the notification id back into state only if that exact rest is still
 * running by the time the async schedule resolves. Otherwise (paused, cleared,
 * dismissed, or replaced) the late-arriving OS notification is cancelled.
 */
function scheduleGuardedRestNotification(
  exerciseName: string,
  seconds: number,
  token: number,
  content?: { title?: string; body?: string }
): void {
  void scheduleRestNotification(exerciseName, seconds, content).then(
    (notifId) => {
      if (!notifId) return;
      const current = useActiveWorkoutStore.getState().rest;
      if (
        current.instanceToken === token &&
        current.state === 'resting' &&
        current.scheduledNotificationId === null
      ) {
        useActiveWorkoutStore.setState({
          rest: { ...current, scheduledNotificationId: notifId },
        });
      } else {
        void cancelScheduledNotification(notifId);
      }
    }
  );
}

/**
 * Schedule the rest-complete notification for the rest identified by `token`,
 * `seconds` from now, describing the active set: the path every running rest
 * other than a fresh start goes through (resume, ±15s, a settings change).
 */
function scheduleActiveSetRestNotification(
  state: Pick<ActiveWorkoutState, 'steps' | 'activeSetId' | 'session'>,
  seconds: number,
  token: number
): void {
  const { steps, activeSetId } = state;
  const step =
    activeSetId != null ? steps.find((s) => s.setId === activeSetId) : null;
  const exerciseName = step?.exerciseName ?? 'Rest';
  const content = buildRestNotificationContent(
    i18n.getFixedT(i18n.language),
    state.session,
    activeSetId,
    exerciseName
  );
  scheduleGuardedRestNotification(exerciseName, seconds, token, content);
}

/**
 * Start a rest timer for the step identified by `setId`, scheduling the local
 * notification and wiring up the stale-resolution guard on the returned
 * promise. Returns the new Rest value the caller should commit to state.
 */
function startRestForStep(
  steps: WorkoutStep[],
  setId: string,
  session: PresetSessionResponse | null,
  durationSecOverride?: number,
  /**
   * When the rest began, if before now: a set the watch logged is only
   * reported once the wearer picks an effort, and the watch's rest has been
   * running since the tap. Starting this one from "now" would put its end
   * later than the watch's and restart the watch's timer.
   */
  startedAtMs?: number
): Rest {
  const step = steps.find((s) => s.setId === setId);
  const durationSec =
    durationSecOverride ?? step?.restSec ?? getDefaultRestSec();
  const now = Date.now();
  const startedAt =
    startedAtMs != null && Number.isFinite(startedAtMs) && startedAtMs < now
      ? startedAtMs
      : now;
  const endsAt = startedAt + durationSec * 1000;
  // The break is already over: nothing to count down.
  if (endsAt <= now) return READY_REST;
  const remainingSec = Math.max(1, Math.ceil((endsAt - now) / 1000));
  const token = ++restInstanceCounter;

  const rest: Rest = {
    state: 'resting',
    durationSec,
    endsAt,
    pausedRemainingMs: null,
    scheduledNotificationId: null,
    instanceToken: token,
  };

  const exerciseName = step?.exerciseName ?? 'Rest';
  const content = buildRestNotificationContent(
    i18n.getFixedT(i18n.language),
    session,
    setId,
    exerciseName
  );
  scheduleGuardedRestNotification(exerciseName, remainingSec, token, content);

  return rest;
}

export const useActiveWorkoutStore = create<ActiveWorkoutState>()(
  persist(
    (set, get) => ({
      ...initialData,

      startWorkout: (session, opts) => {
        cancelCurrentRestNotification(get().rest);
        const steps = buildStepsFromSession(session);
        // Server-persisted completions seed the map, and the cursor lands on
        // the first uncompleted step (null = every step already done). The
        // store stays clean — the server already knows these completions.
        const completedSetIds = seedCompletionFromSession(session);
        // Key the live-start plan and configs (positional, from the stripped
        // create payload) to the created session's ids — same exercise and
        // set order by construction.
        const { plannedSetValues, exerciseConfigs } = keyLiveStartInputs(
          session.exercises,
          opts?.plannedSetValues,
          opts?.exerciseConfigs
        );

        const workoutFormat = opts?.workoutFormat ?? 'standard';
        const timeCapSeconds = opts?.timeCapSeconds ?? null;
        const startedMs = Date.now();
        const partKinds = buildSplitParts({
          session,
          steps,
          completedSetIds: {},
          setStartedAt: {},
        }).map((part) => part.kind);
        let intervalPhases: IntervalPhase[] = [];
        if (workoutFormat !== 'standard') {
          let engineSteps: IntervalEngineStep[] = [];
          if (workoutFormat === 'tabata' || workoutFormat === 'emom') {
            engineSteps = session.exercises.map((ex) => {
              const firstSet = ex.sets[0];
              // A live start strips planned values from the created session,
              // so read them back from the planned snapshot.
              const planned =
                firstSet != null
                  ? plannedSetValues[String(firstSet.id)]
                  : undefined;
              // Legacy `duration`-modality rows keep their seconds in reps.
              const plannedDurationSec = effectiveSetDurationSec(
                {
                  duration: firstSet?.duration ?? planned?.duration,
                  reps: firstSet?.reps ?? planned?.reps,
                },
                resolveSnapshotModality(ex.exercise_snapshot)
              );
              return {
                exerciseName: ex.exercise_snapshot?.name || 'Exercise',
                durationSec:
                  plannedDurationSec ??
                  (workoutFormat === 'tabata' ? 20 : null),
                restSec:
                  firstSet?.rest_time ??
                  (workoutFormat === 'tabata' ? 10 : null),
                reps: firstSet?.reps ?? planned?.reps ?? null,
              };
            });
          } else {
            engineSteps = steps.map((s) => {
              const loc = locateSet(session, s.setId);
              const planned = plannedSetValues[s.setId];
              // Created sessions carry null durations/reps on a live start
              // (planned values are stripped), so fall back to the plan.
              const sessionSet = loc?.exercise.sets[loc.setIndex];
              const reps = sessionSet?.reps ?? planned?.reps ?? null;
              // Legacy `duration`-modality rows keep their seconds in reps.
              const durationSec =
                loc != null
                  ? effectiveSetDurationSec(
                      {
                        duration: sessionSet?.duration ?? planned?.duration,
                        reps,
                      },
                      resolveSnapshotModality(loc.exercise.exercise_snapshot)
                    )
                  : (planned?.duration ?? null);
              const restSec = s.restSec;
              return {
                exerciseName: s.exerciseName,
                durationSec,
                restSec,
                reps,
              };
            });
          }
          intervalPhases = buildIntervalPhases(
            {
              format: workoutFormat,
              timeCapSeconds,
              steps: engineSteps,
            },
            startedMs
          );
        }

        set({
          sessionId: session.id,
          runId: nextWorkoutRunId(startedMs),
          session,
          startedAt: startedMs,
          steps,
          completedSetIds,
          resumedDurationMinutes: captureResumedDurations(
            session,
            completedSetIds,
            startedMs
          ),
          activeSetId:
            steps.find((s) => completedSetIds[s.setId] == null)?.setId ?? null,
          rest: READY_REST,
          sessionRevision: 0,
          hasUnsavedChanges: false,
          createdByLiveStart: opts?.createdByLiveStart ?? false,
          pendingCreate: opts?.pendingCreate ?? null,
          createAttempted: false,
          offlineBaseRevision: null,
          acknowledgedServerRevision: null,
          pendingWatchPostStampFinish: null,
          confirmedWatchStampHandoff: null,
          pendingAutosaveAttempts: [],
          watchSaveConflictBaseRevision: null,
          // A session the server does not have yet is unsaved by definition.
          ...(opts?.pendingCreate ? { hasUnsavedChanges: true } : {}),
          // Baseline is captured lazily per exercise by the live card; stamps
          // resume from the server.
          prBaseline: {},
          prSetIds: seedPrFromSession(session),
          formChecks: seedFormChecksFromSession(session),
          // A fresh start has no id churn yet — every set keys by its own id.
          setRenderKeys: {},
          lastIssuedTempSetId: minTempSetIdInSession(session),
          adoptedTempSetIds: {},
          exerciseSwapGenerations: {},
          setTimerStartedAt: {},
          setStartedAt: seedSetStartsFromSession(session),
          setStartSupported: sessionStoresSetStart(session),
          plannedSetValues,
          // Previous-session sets are captured lazily per exercise by the
          // live card, like the PR baseline.
          previousSessionSets: {},
          earlierSessionSets: {},
          exerciseConfigs,
          exerciseUnits: {},
          // Adaptive signals are fetched after start, like the history.
          coachingSignals: {},
          declinedAdaptive: {},
          sourcePresetId: opts?.sourcePresetId ?? null,
          sourceServerConfigId: opts?.sourceServerConfigId ?? null,
          workoutFormat,
          timeCapSeconds,
          intervalPhases,
          intervalPhaseIndex: 0,
          isIntervalPaused: false,
          intervalPauseStartedAt: null,
          watchIntervalRevision: 0,
          watchExcludedPauseMs: 0,
          watchArmedAt: null,
          intervalRoundsCompleted: 0,
          intervalRepsCompleted: 0,
          intervalStatus: 'rx',
          intervalScalingNotes: '',
          // A workout made as a hybrid race starts on the split clock; other
          // For Time workouts turn it on from the HUD.
          splitClockEnabled:
            workoutFormat === 'for_time' &&
            isHybridRacePreset(session.description) &&
            isHybridRaceShape(partKinds),
          splitTransitions: defaultsToTransitions(partKinds),
          splitTargetSeconds: null,
          splitGpsRuns: false,
        });
        sendWorkoutEvent(get(), 'workout.started', startedMs);
      },

      startWorkoutAtSet: (session, setId, sourceServerConfigId) => {
        cancelCurrentRestNotification(get().rest);
        const steps = buildStepsFromSession(session);
        const targetIndex = steps.findIndex((s) => s.setId === setId);
        if (targetIndex < 0) return;

        // Server-persisted completions are preserved wholesale — restarting
        // at a middle set resumes with holes rather than clearing later
        // checkmarks. Priors the server doesn't know about are stamped now,
        // and only those make the session dirty.
        const completedSetIds = seedCompletionFromSession(session);
        // Backfilled priors are stamped at the start, so only the saved
        // completions mark an entry as resumed.
        const savedCompletedSetIds = { ...completedSetIds };
        let addedPriors = false;
        for (let i = 0; i < targetIndex; i++) {
          const id = steps[i].setId;
          if (completedSetIds[id] == null) {
            completedSetIds[id] = Date.now();
            addedPriors = true;
          }
        }
        const startedMs = Date.now();

        set({
          sessionId: session.id,
          runId: nextWorkoutRunId(startedMs),
          session,
          startedAt: startedMs,
          steps,
          completedSetIds,
          resumedDurationMinutes: captureResumedDurations(
            session,
            savedCompletedSetIds,
            startedMs
          ),
          activeSetId: setId,
          rest: READY_REST,
          sessionRevision: addedPriors ? 1 : 0,
          hasUnsavedChanges: addedPriors,
          createdByLiveStart: false,
          pendingCreate: null,
          createAttempted: false,
          offlineBaseRevision: null,
          acknowledgedServerRevision: null,
          pendingWatchPostStampFinish: null,
          confirmedWatchStampHandoff: null,
          pendingAutosaveAttempts: [],
          watchSaveConflictBaseRevision: null,
          // Backfilled priors are never PRs (detection lives only in
          // completeActiveSet); stamps resume from the server.
          prBaseline: {},
          prSetIds: seedPrFromSession(session),
          formChecks: seedFormChecksFromSession(session),
          // A fresh start has no id churn yet — every set keys by its own id.
          setRenderKeys: {},
          lastIssuedTempSetId: minTempSetIdInSession(session),
          adoptedTempSetIds: {},
          exerciseSwapGenerations: {},
          setTimerStartedAt: {},
          setStartedAt: seedSetStartsFromSession(session),
          setStartSupported: sessionStoresSetStart(session),
          // A resumed diary workout has no live-start plan; its set values
          // are real. Previous-session sets re-capture lazily.
          plannedSetValues: {},
          previousSessionSets: {},
          earlierSessionSets: {},
          // Nor its preset progression/ramp settings — same as the plan.
          exerciseConfigs: {},
          exerciseUnits: {},
          coachingSignals: {},
          declinedAdaptive: {},
          // Nor was it started from a preset this session — no update-preset
          // prompt on finish.
          sourcePresetId: null,
          sourceServerConfigId: sourceServerConfigId ?? null,
          workoutFormat: 'standard',
          splitClockEnabled: false,
          splitTransitions: false,
          splitTargetSeconds: null,
          splitGpsRuns: false,
          timeCapSeconds: null,
          intervalPhases: [],
          intervalPhaseIndex: 0,
          isIntervalPaused: false,
          intervalPauseStartedAt: null,
          watchIntervalRevision: 0,
          watchExcludedPauseMs: 0,
          watchArmedAt: null,
          intervalRoundsCompleted: 0,
          intervalRepsCompleted: 0,
          intervalStatus: 'rx',
          intervalScalingNotes: '',
        });
        sendWorkoutEvent(get(), 'workout.started', startedMs);
      },

      incrementIntervalRound: () => {
        const state = get();
        const nextRounds = state.intervalRoundsCompleted + 1;
        const session = state.session;

        if (!session || session.exercises.length === 0) {
          set({ intervalRoundsCompleted: nextRounds });
          return;
        }

        const renderKeys = { ...state.setRenderKeys };
        let runningSession: PresetSessionResponse = {
          ...session,
          exercises: session.exercises,
        };

        let lastIssuedTempSetId = state.lastIssuedTempSetId;
        const updatedExercises = session.exercises.map((exercise) => {
          const roundSetsCount = Math.max(
            1,
            Math.round(
              exercise.sets.length / (state.intervalRoundsCompleted + 1)
            )
          );
          const templateSets = exercise.sets.slice(-roundSetsCount);
          const sources =
            templateSets.length > 0
              ? templateSets
              : [exercise.sets[exercise.sets.length - 1]!];

          const newSets: ExerciseEntrySetResponse[] = sources.map(
            (set, idx) => {
              const tempId = nextTempSetId(
                runningSession,
                renderKeys,
                lastIssuedTempSetId
              );
              lastIssuedTempSetId = tempId;
              // Update runningSession so nextTempSetId advances
              runningSession = {
                ...runningSession,
                exercises: runningSession.exercises.map((e) =>
                  e.id === exercise.id
                    ? {
                        ...e,
                        sets: [
                          ...e.sets,
                          {
                            ...set,
                            id: tempId,
                            set_number: exercise.sets.length + idx + 1,
                          },
                        ],
                      }
                    : e
                ),
              };
              return {
                ...set,
                id: tempId,
                set_number: exercise.sets.length + idx + 1,
                completed_at: null,
                is_pr: false,
              };
            }
          );

          return {
            ...exercise,
            sets: [...exercise.sets, ...newSets],
          };
        });

        const nextSession: PresetSessionResponse = {
          ...session,
          exercises: updatedExercises,
        };

        const sessionEditState = buildSessionEditState(state, nextSession);
        set({
          ...sessionEditState,
          intervalRoundsCompleted: nextRounds,
          lastIssuedTempSetId,
        });
      },

      decrementIntervalRound: () => {
        const state = get();
        if (state.intervalRoundsCompleted <= 0) return;
        const nextRounds = state.intervalRoundsCompleted - 1;
        const session = state.session;

        if (!session || session.exercises.length === 0) {
          set({ intervalRoundsCompleted: nextRounds });
          return;
        }

        const updatedExercises = session.exercises.map((exercise) => {
          const roundSetsCount = Math.max(
            1,
            Math.round(
              exercise.sets.length / (state.intervalRoundsCompleted + 1)
            )
          );
          if (exercise.sets.length > roundSetsCount) {
            return {
              ...exercise,
              sets: exercise.sets.slice(0, -roundSetsCount),
            };
          }
          return exercise;
        });

        const nextSession: PresetSessionResponse = {
          ...session,
          exercises: updatedExercises,
        };

        const sessionEditState = buildSessionEditState(state, nextSession);
        set({
          ...sessionEditState,
          intervalRoundsCompleted: nextRounds,
        });
      },

      setIntervalReps: (reps) => {
        set({ intervalRepsCompleted: reps });
      },

      setIntervalStatus: (status) => {
        set({ intervalStatus: status });
      },

      setIntervalScalingNotes: (notes) => {
        set({ intervalScalingNotes: notes });
      },

      pauseInterval: () => {
        const state = get();
        if (state.isIntervalPaused || state.workoutFormat === 'standard')
          return;
        const pausedAt = Date.now();
        set({
          isIntervalPaused: true,
          intervalPauseStartedAt: pausedAt,
        });
        syncWatchIntervalTiming({ paused: true, pausedAtMs: pausedAt });
      },

      resumeInterval: () => {
        const state = get();
        if (!state.isIntervalPaused || state.intervalPauseStartedAt == null)
          return;
        const pauseDurationMs = Math.max(
          0,
          Date.now() - state.intervalPauseStartedAt
        );
        const nextPhases = shiftPhasesForPause(
          state.intervalPhases,
          state.intervalPhaseIndex,
          pauseDurationMs
        );
        set({
          isIntervalPaused: false,
          intervalPauseStartedAt: null,
          intervalPhases: nextPhases,
        });
        syncWatchIntervalTiming({ paused: false, pauseDurationMs });
      },

      updateIntervalPhaseIndex: (index) => {
        set({ intervalPhaseIndex: index });
      },

      capturePrBaseline: (exerciseId, baseline) => {
        const state = get();
        // Only capture during a live workout, and only once per exercise —
        // the store owns idempotency so view/edit card renders can't clobber
        // it and a re-resolved stats query is a no-op. Not a session edit:
        // no revision bump, no dirty flag.
        // A deleted library exercise has no history to baseline against, so
        // there is nothing to capture and it can never earn a PR.
        if (exerciseId == null) return;
        if (state.sessionId == null) return;
        if (exerciseId in state.prBaseline) return;
        set({ prBaseline: { ...state.prBaseline, [exerciseId]: baseline } });
      },

      capturePreviousSessionSets: (exerciseId, sets, earlierSessions = []) => {
        const state = get();
        // Same gating as capturePrBaseline: live workout only, once per
        // exercise, not a session edit.
        // As above: no library row, no previous session to show.
        if (exerciseId == null) return;
        if (state.sessionId == null) return;
        if (exerciseId in state.previousSessionSets) return;
        set({
          previousSessionSets: {
            ...state.previousSessionSets,
            [exerciseId]: sets,
          },
          earlierSessionSets: {
            ...state.earlierSessionSets,
            [exerciseId]: earlierSessions,
          },
        });
      },

      captureCoachingSignals: (exerciseIds, signals) => {
        const state = get();
        if (state.sessionId == null) return;
        const byId = new Map(signals.map((s) => [s.exercise_id, s]));
        const next = { ...state.coachingSignals };
        let changed = false;
        for (const exerciseId of exerciseIds) {
          if (exerciseId in next) continue;
          next[exerciseId] = byId.get(exerciseId) ?? null;
          changed = true;
        }
        if (changed) set({ coachingSignals: next });
      },

      setAdaptiveDeclined: (entryId, declined) => {
        const state = get();
        const isDeclined = state.declinedAdaptive[entryId] === true;
        if (isDeclined === declined) return;
        const { [entryId]: _removed, ...rest } = state.declinedAdaptive;
        set({
          declinedAdaptive: declined ? { ...rest, [entryId]: true } : rest,
        });
      },

      setWeightUnit: (unit) => {
        if (get().weightUnit !== unit) set({ weightUnit: unit });
      },

      switchExerciseUnit: (entryId, kind, preferredDistance) => {
        const state = get();
        const entry = state.session?.exercises.find((e) => e.id === entryId);
        if (!entry) return;
        // A carry marks weight and distance as one pair: kg + m or lb + yd.
        const kinds: ExerciseUnitKind[] = isWeightDistanceModality(
          resolveSnapshotModality(entry.exercise_snapshot)
        )
          ? ['weight', 'distance']
          : [kind];
        set({
          exerciseUnits: toggleWorkoutUnits(
            state.exerciseUnits,
            entryId,
            kinds,
            state.weightUnit,
            preferredDistance
          ),
        });
      },

      clearWorkout: (options) => {
        const current = get();
        const endingSessionId = current.sessionId;
        const endingRunKey = activeWorkoutRunKey(current);
        if (endingRunKey != null) {
          endedWorkoutRunOutcomes.delete(endingRunKey);
          endedWorkoutRunOutcomes.set(endingRunKey, {
            discarded: Boolean(options?.discarded),
          });
          trimEndedWorkoutRunOutcomes();
        }
        if (options?.discarded && endingSessionId != null) {
          discardedWorkoutIds.add(endingSessionId);
        }
        cancelCurrentRestNotification(get().rest);
        const existingStops = get().pendingSettledWatchStops;
        const incomingStop = options?.settledWatchStop;
        const nextPendingStops =
          incomingStop != null
            ? existingStops.some(
                (item) =>
                  item.ownerId === incomingStop.ownerId &&
                  item.sessionId === incomingStop.sessionId &&
                  item.stopOpId === incomingStop.stopOpId
              )
              ? existingStops
              : [...existingStops, incomingStop]
            : existingStops;
        // The unit is a preference, not workout state; keep it across clears.
        // Retain all pending settled watch stops across clears until each
        // matching detached rev-chain settlement proof commits.
        set({
          ...initialData,
          weightUnit: get().weightUnit,
          pendingSettledWatchStops: nextPendingStops,
        });
      },

      clearPendingSettledWatchStop: (ownerId, sessionId, stopOpId) => {
        const existing = get().pendingSettledWatchStops;
        if (existing.length === 0) return;
        const filtered = existing.filter(
          (item) =>
            !(
              item.ownerId === ownerId &&
              item.sessionId === sessionId &&
              item.stopOpId === stopOpId
            )
        );
        if (filtered.length !== existing.length) {
          set({ pendingSettledWatchStops: filtered });
        }
      },

      completeSet: (setId, completedAtMs) => {
        const state = get();
        const targetIndex = state.steps.findIndex((s) => s.setId === setId);
        if (targetIndex < 0) return;
        // Already logged — the done row owns its own un-complete control.
        if (state.completedSetIds[setId] != null) return;
        // On the split clock only the part under way can end from the phone,
        // as on the web: a later part has no start yet, and its time would run
        // into the next. A completion with its own time comes from a watch,
        // which has already marked the set done, so it is kept.
        const underWay = state.steps.findIndex(
          (s) => state.completedSetIds[s.setId] == null
        );
        if (
          isSplitClockOn(state) &&
          completedAtMs == null &&
          underWay !== targetIndex
        )
          return;

        cancelCurrentRestNotification(state.rest);

        // Logging a set with empty weight/reps adopts its assumed
        // (placeholder) values — one choke point, so the row's Log control,
        // the rest bar, the notification action, and the Live Activity button
        // all record the same thing the user saw grayed-in.
        const session = adoptAssumedSetValues(state, setId);

        const completedSetIds: CompletedSetMap = {
          ...state.completedSetIds,
          [setId]:
            completedAtMs != null && Number.isFinite(completedAtMs)
              ? completedAtMs
              : Date.now(),
        };

        // On the split clock a part starts when the one before it ended,
        // unless its own start was tapped. The stamp saves with the set.
        let setStartedAt = state.setStartedAt;
        let splitSession = session;
        if (isSplitClockOn(state) && session != null) {
          const previous = state.steps[targetIndex - 1];
          const start =
            state.setStartedAt[setId] ??
            (previous
              ? state.completedSetIds[previous.setId]
              : splitOriginMs(state));
          if (start != null) {
            setStartedAt = { ...setStartedAt, [setId]: start };
            splitSession = withSplitDurations(
              session,
              completedSetIds,
              setStartedAt,
              [setId]
            );
          }
        }

        sendWorkoutEvent(
          state,
          'workout.set.completed',
          completedSetIds[setId],
          setId
        );
        // PR detection runs against the pre-completion map (the candidate is
        // excluded internally). Sets logged within an interval/WOD session are saved as
        // exercise entry sets for record-keeping but excluded from individual lift PRs.
        // On a hit: stamp the set and fire the strong success haptic. A regular log fires
        // only the light selection tick, so the PR buzz still stands out against it.
        let prSetIds = state.prSetIds;
        if (
          state.workoutFormat === 'standard' &&
          session != null &&
          isPrSet(session, setId, state.completedSetIds, state.prBaseline)
        ) {
          prSetIds = { ...state.prSetIds, [setId]: true };
          fireSuccessHaptic();
        } else {
          fireSelectionHaptic();
        }

        // Next-up follows the just-logged set: the first uncompleted step after
        // it (its "next set"), else the earliest uncompleted hole anywhere (so
        // logging the last set with earlier holes circles back to them), else
        // null when every set is done.
        const nextStep = nextStepAfter(state.steps, completedSetIds, setId);

        if (!nextStep) {
          // No uncompleted step remains: workout is done. No final rest timer.
          set({
            session: splitSession,
            setStartedAt,
            completedSetIds,
            prSetIds,
            activeSetId: null,
            rest: READY_REST,
            sessionRevision: state.sessionRevision + 1,
            hasUnsavedChanges: true,
          });
          return;
        }

        // The rest is the break before the next-up set, derived from the true
        // relationship between the two sets rather than the step-baked
        // `restSec` — so out-of-order logging still rests between superset
        // rounds instead of skipping the timer on an interior partner.
        const restSec =
          session != null
            ? restSecBeforeNextSet(session, setId, nextStep.setId)
            : nextStep.restSec;

        const nextRest =
          restSec > 0 && state.workoutFormat === 'standard'
            ? startRestForStep(
                state.steps,
                nextStep.setId,
                session,
                restSec,
                completedSetIds[setId]
              )
            : READY_REST;

        set({
          session: splitSession,
          setStartedAt,
          completedSetIds,
          prSetIds,
          activeSetId: nextStep.setId,
          // Zero rest (back-to-back superset partners, or an explicit rest_time
          // of 0) advances straight to ready — no timer flash.
          // Interval formats own their timing (the HUD's work/rest phases), so
          // no second rest timer runs alongside it.
          rest: nextRest,
          restStartedBySetId: nextRest.state === 'resting' ? setId : null,
          sessionRevision: state.sessionRevision + 1,
          hasUnsavedChanges: true,
        });
        if (nextRest.state === 'resting') {
          sendWorkoutEvent(
            state,
            'workout.rest.started',
            completedSetIds[setId],
            nextStep.setId
          );
        }
      },

      setSplitClockEnabled: (enabled) => {
        set({ splitClockEnabled: enabled });
      },

      setSplitTransitions: (enabled) => {
        set({ splitTransitions: enabled });
      },

      setSplitGpsRuns: (enabled) => {
        set({ splitGpsRuns: enabled });
      },

      setSplitTarget: (seconds) => {
        set((state) => ({
          splitTargetSeconds: seconds,
          sessionRevision: state.sessionRevision + 1,
          hasUnsavedChanges: true,
        }));
      },

      undoSplit: () => {
        const state = get();
        if (!isSplitClockOn(state)) return;
        const undone = state.steps.findIndex(
          (s) => state.completedSetIds[s.setId] == null
        );
        const index = undone < 0 ? state.steps.length : undone;
        const current = state.steps[index];
        // A tapped start is the last tap while the part is under way.
        if (
          current &&
          state.splitTransitions &&
          state.setStartedAt[current.setId] != null
        ) {
          set({
            setStartedAt: { ...state.setStartedAt, [current.setId]: null },
            sessionRevision: state.sessionRevision + 1,
            hasUnsavedChanges: true,
          });
          return;
        }
        const last = state.steps[index - 1];
        if (!last) return;
        const completedSetIds = { ...state.completedSetIds };
        delete completedSetIds[last.setId];
        set({
          completedSetIds,
          ...(current && state.setStartedAt[current.setId] != null
            ? {
                setStartedAt: {
                  ...state.setStartedAt,
                  [current.setId]: null,
                },
              }
            : {}),
          activeSetId: last.setId,
          sessionRevision: state.sessionRevision + 1,
          hasUnsavedChanges: true,
        });
      },

      adjustSplit: (index, deltaSec) => {
        const state = get();
        const origin = splitOriginMs(state);
        if (!isSplitClockOn(state) || origin == null || !state.session) return;
        const changes = shiftSplit(
          buildSplitParts(state),
          origin,
          index,
          deltaSec,
          Date.now()
        );
        if (changes.size === 0) return;
        const completedSetIds = { ...state.completedSetIds };
        const setStartedAt = { ...state.setStartedAt };
        const setIds: string[] = [];
        for (const [i, stamps] of changes) {
          const id = state.steps[i]!.setId;
          setIds.push(id);
          setStartedAt[id] = stamps.startedAtMs;
          if (stamps.endedAtMs != null) completedSetIds[id] = stamps.endedAtMs;
        }
        set({
          session: withSplitDurations(
            state.session,
            completedSetIds,
            setStartedAt,
            setIds
          ),
          completedSetIds,
          setStartedAt,
          sessionRevision: state.sessionRevision + 1,
          hasUnsavedChanges: true,
        });
      },

      completeActiveSet: () => {
        const { activeSetId } = get();
        if (activeSetId != null) get().completeSet(activeSetId);
      },

      completeActiveSetIfReady: () => {
        const { rest, activeSetId } = get();
        if (activeSetId == null) return false;
        // An expired rest can still read 'resting' here: the ready flip runs
        // on a JS timer, which Android pauses while the app is backgrounded.
        const restExpired =
          rest.state === 'resting' &&
          rest.endsAt != null &&
          rest.endsAt <= Date.now();
        if (rest.state !== 'ready' && !restExpired) return false;
        if (restExpired) get().markRestReady();
        get().completeSet(activeSetId);
        return true;
      },

      setFormCheckForSet: (setId, data) => {
        const state = get();
        if (!state.session) return;
        const next = { ...(state.formChecks ?? {}) };
        if (data === null) {
          if (!(setId in next)) return;
          delete next[setId];
        } else {
          next[setId] = data;
        }
        set({
          formChecks: next,
          sessionRevision: state.sessionRevision + 1,
          hasUnsavedChanges: true,
        });
      },

      uncompleteSet: (setId) => {
        const state = get();
        if (state.completedSetIds[setId] == null) return;
        // On the split clock only the latest part can be reopened: a middle
        // one would leave the parts after it starting from a time that is gone.
        if (isSplitClockOn(state)) {
          const index = state.steps.findIndex((s) => s.setId === setId);
          const laterDone = state.steps
            .slice(index + 1)
            .some((s) => state.completedSetIds[s.setId] != null);
          if (laterDone) return;
        }
        const next = { ...state.completedSetIds };
        delete next[setId];
        // Unchecking a set retracts its PR stamp too — a set that isn't
        // completed can't hold a record.
        const nextPr = { ...state.prSetIds };
        delete nextPr[setId];

        // The cursor stays where the user is working: every set is
        // independently loggable, so the reopened set is re-logged from its own
        // row control rather than needing the cursor to rewind onto it. The one
        // exception is a finished workout (no active set) — reopening a set
        // there re-anchors the next-up onto it so there's somewhere to resume.
        // A running rest belongs to the cursor, which isn't moving here, so it
        // is left untouched.
        const nextActiveSetId = state.activeSetId ?? setId;

        set({
          completedSetIds: next,
          prSetIds: nextPr,
          activeSetId: nextActiveSetId,
          sessionRevision: state.sessionRevision + 1,
          hasUnsavedChanges: true,
        });
      },

      clearExerciseCompletions: (entryId) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const exercise = session.exercises.find((e) => e.id === entryId);
        if (!exercise) return;

        const next = { ...state.completedSetIds };
        const nextPr = { ...state.prSetIds };
        let changed = false;
        for (const s of exercise.sets) {
          const id = String(s.id);
          if (next[id] != null) {
            delete next[id];
            delete nextPr[id];
            changed = true;
          }
        }
        if (!changed) return;
        // On the split clock a middle part cannot be cleared while a later one
        // is done, as with uncompleteSet.
        if (isSplitClockOn(state)) {
          const firstCleared = state.steps.findIndex(
            (s) =>
              state.completedSetIds[s.setId] != null && next[s.setId] == null
          );
          const laterDone =
            firstCleared >= 0 &&
            state.steps
              .slice(firstCleared + 1)
              .some((s) => next[s.setId] != null);
          if (laterDone) return;
        }

        // Same cursor invariant as uncompleteSet: land on the earliest
        // uncompleted step, clearing a now-stale rest if the cursor moved.
        const nextActiveSetId =
          state.steps.find((s) => next[s.setId] == null)?.setId ?? null;
        let nextRest = state.rest;
        if (nextActiveSetId !== state.activeSetId) {
          cancelCurrentRestNotification(state.rest);
          nextRest = READY_REST;
        }

        set({
          completedSetIds: next,
          prSetIds: nextPr,
          activeSetId: nextActiveSetId,
          rest: nextRest,
          sessionRevision: state.sessionRevision + 1,
          hasUnsavedChanges: true,
        });
      },

      clearAllCompletions: () => {
        const state = get();
        if (Object.keys(state.completedSetIds).length === 0) return;
        cancelCurrentRestNotification(state.rest);
        set({
          completedSetIds: {},
          prSetIds: {},
          setStartedAt: isSplitClockOn(state) ? {} : state.setStartedAt,
          // Rewind the cursor to the first step and drop any running rest.
          activeSetId: state.steps[0]?.setId ?? null,
          rest: READY_REST,
          sessionRevision: state.sessionRevision + 1,
          hasUnsavedChanges: true,
        });
      },

      pauseRest: () => {
        const { rest } = get();
        if (rest.state !== 'resting' || rest.endsAt == null) return;
        cancelCurrentRestNotification(rest);
        set({
          rest: {
            ...rest,
            state: 'paused',
            endsAt: null,
            pausedRemainingMs: Math.max(0, rest.endsAt - Date.now()),
            scheduledNotificationId: null,
          },
        });
      },

      resumeRest: () => {
        const state = get();
        const { rest } = state;
        if (rest.state !== 'paused' || rest.pausedRemainingMs == null) return;

        const remainingMs = rest.pausedRemainingMs;
        const endsAt = Date.now() + remainingMs;
        const token = ++restInstanceCounter;

        set({
          rest: {
            ...rest,
            state: 'resting',
            endsAt,
            pausedRemainingMs: null,
            scheduledNotificationId: null,
            instanceToken: token,
          },
        });

        scheduleActiveSetRestNotification(
          state,
          Math.max(1, Math.ceil(remainingMs / 1000)),
          token
        );
      },

      adjustRest: (deltaSec) => {
        const state = get();
        const { rest } = state;
        const deltaMs = deltaSec * 1000;

        if (rest.state === 'resting' && rest.endsAt != null) {
          const now = Date.now();
          const newEndsAt = rest.endsAt + deltaMs;
          if (newEndsAt <= now) {
            // Shrunk past zero — same outcome as the countdown hitting zero.
            cancelCurrentRestNotification(rest);
            sendWorkoutEvent(
              state,
              'workout.rest.completed',
              Math.min(rest.endsAt, now),
              state.activeSetId
            );
            set({ rest: READY_REST });
            fireRestCompleteCue();
            return;
          }

          cancelCurrentRestNotification(rest);
          const token = ++restInstanceCounter;
          set({
            rest: {
              ...rest,
              durationSec: Math.max(1, rest.durationSec + deltaSec),
              endsAt: newEndsAt,
              scheduledNotificationId: null,
              instanceToken: token,
            },
          });

          scheduleActiveSetRestNotification(
            state,
            Math.max(1, Math.ceil((newEndsAt - Date.now()) / 1000)),
            token
          );
          return;
        }

        if (rest.state === 'paused' && rest.pausedRemainingMs != null) {
          const newRemainingMs = rest.pausedRemainingMs + deltaMs;
          if (newRemainingMs <= 0) {
            sendWorkoutEvent(
              state,
              'workout.rest.completed',
              Date.now(),
              state.activeSetId
            );
            set({ rest: READY_REST });
            fireRestCompleteCue();
            return;
          }
          set({
            rest: {
              ...rest,
              durationSec: Math.max(1, rest.durationSec + deltaSec),
              pausedRemainingMs: newRemainingMs,
            },
          });
        }
        // 'ready' → no-op.
      },

      markRestReady: () => {
        const { rest } = get();
        if (
          rest.state !== 'resting' ||
          rest.endsAt == null ||
          Date.now() < rest.endsAt
        ) {
          return;
        }
        // The ping is due this instant: cancelling it off screen races the OS
        // delivery and can swallow the only cue there is. In the foreground
        // the chime and haptic own the flip, so the redundant ping goes.
        if (AppState.currentState === 'active') {
          cancelCurrentRestNotification(rest);
        }
        sendWorkoutEvent(
          get(),
          'workout.rest.completed',
          rest.endsAt,
          get().activeSetId
        );
        set({ rest: READY_REST, restExpiredAt: Date.now() });
        fireRestCompleteCue();
      },

      dismissRest: () => {
        const { rest } = get();
        if (rest.state === 'ready') return;
        cancelCurrentRestNotification(rest);
        set({ rest: READY_REST });
      },

      reconcileWithSession: (session) => {
        const state = get();
        if (session.id !== state.sessionId) return;

        const newSteps = buildStepsFromSession(session);
        const newSetIds = new Set(newSteps.map((s) => s.setId));

        const nextCompleted: CompletedSetMap = {};
        for (const id of Object.keys(state.completedSetIds)) {
          if (newSetIds.has(id)) nextCompleted[id] = state.completedSetIds[id];
        }

        // Prune PR stamps to the surviving set ids, same as completions.
        const nextPr: PrSetMap = {};
        for (const id of Object.keys(state.prSetIds)) {
          if (newSetIds.has(id)) nextPr[id] = true;
        }
        const nextFormChecks: FormCheckMap = {};
        for (const id of Object.keys(state.formChecks ?? {})) {
          if (newSetIds.has(id)) nextFormChecks[id] = state.formChecks[id]!;
        }

        // Prune render keys the same way — reconcile keeps ids stable (no
        // remap), so surviving entries carry over and dropped sets fall away.
        const nextRenderKeys: Record<string, string> = {};
        for (const id of Object.keys(state.setRenderKeys)) {
          if (newSetIds.has(id)) nextRenderKeys[id] = state.setRenderKeys[id];
        }
        const nextStarted: SetStartedMap = {};
        for (const id of Object.keys(state.setStartedAt)) {
          if (newSetIds.has(id)) nextStarted[id] = state.setStartedAt[id];
        }

        // If the cursor points at a set that no longer exists, fall back to
        // the first uncompleted step. If every remaining step is already
        // complete (or there are no steps), the workout is done → null.
        let nextActiveSetId = state.activeSetId;
        if (nextActiveSetId == null || !newSetIds.has(nextActiveSetId)) {
          const fallback = newSteps.find((s) => !nextCompleted[s.setId]);
          nextActiveSetId = fallback?.setId ?? null;
        }

        // If the cursor moved during reconcile, the old rest no longer
        // belongs to the active step — clear it.
        let nextRest = state.rest;
        if (nextActiveSetId !== state.activeSetId) {
          cancelCurrentRestNotification(state.rest);
          nextRest = READY_REST;
        }

        set({
          session,
          steps: newSteps,
          completedSetIds: keepIfUnchanged(
            state.completedSetIds,
            nextCompleted
          ),
          prSetIds: keepIfUnchanged(state.prSetIds, nextPr),
          formChecks: keepIfUnchanged(state.formChecks ?? {}, nextFormChecks),
          setRenderKeys: keepIfUnchanged(state.setRenderKeys, nextRenderKeys),
          setStartedAt: keepIfUnchanged(state.setStartedAt, nextStarted),
          setStartSupported:
            state.setStartSupported || sessionStoresSetStart(session),
          lastIssuedTempSetId: minTempSetIdInSession(
            session,
            state.lastIssuedTempSetId
          ),
          activeSetId: nextActiveSetId,
          rest: nextRest,
          // Reconcile is the second session writer (WorkoutDetail edit-save).
          // Bumping the revision forces an in-flight autosave response into
          // applyServerSession's graft branch instead of letting it adopt a
          // stale server session wholesale over the newer reconciled one.
          sessionRevision: state.sessionRevision + 1,
        });
      },

      startSetTimer: (setId, startedAt) => {
        const { setTimerStartedAt } = get();
        if (setTimerStartedAt[setId] != null) return;
        const at = startedAt ?? Date.now();
        set({
          setTimerStartedAt: {
            ...setTimerStartedAt,
            [setId]: at,
          },
        });
        // Starting the stopwatch is the set's start (#2840).
        get().startSet(setId, at);
      },

      startSet: (setId, startedAt) => {
        const state = get();
        if (state.setStartedAt[setId] != null) return;
        if (!state.steps.some((s) => s.setId === setId)) return;
        const at =
          startedAt != null && Number.isFinite(startedAt)
            ? startedAt
            : Date.now();
        // The rest is the break before the active set, so starting that set
        // ends it; a rest before another set is left alone.
        const endsRest =
          setId === state.activeSetId && state.rest.state !== 'ready';
        if (endsRest) cancelCurrentRestNotification(state.rest);
        sendWorkoutEvent(state, 'workout.set.started', at, setId);
        set({
          setStartedAt: { ...state.setStartedAt, [setId]: at },
          ...(endsRest ? { rest: READY_REST } : {}),
          sessionRevision: state.sessionRevision + 1,
          hasUnsavedChanges: true,
        });
      },

      clearSetTimer: (setId) => {
        const { setTimerStartedAt } = get();
        if (setTimerStartedAt[setId] == null) return;
        const rest = { ...setTimerStartedAt };
        delete rest[setId];
        set({ setTimerStartedAt: rest });
      },

      shiftSetTimer: (setId, deltaMs) => {
        const { setTimerStartedAt } = get();
        const startedAt = setTimerStartedAt[setId];
        if (startedAt == null || deltaMs <= 0) return;
        set({
          setTimerStartedAt: {
            ...setTimerStartedAt,
            [setId]: startedAt + deltaMs,
          },
        });
      },

      stopSetTimer: (setId) => {
        const { setTimerStartedAt } = get();
        const startedAt = setTimerStartedAt[setId];
        if (startedAt == null) return null;
        const elapsedSec = Math.max(
          1,
          Math.floor((Date.now() - startedAt) / 1000)
        );
        const rest = { ...setTimerStartedAt };
        delete rest[setId];
        set({ setTimerStartedAt: rest });
        get().updateSetField(setId, { duration: elapsedSec });
        return elapsedSec;
      },

      updateSetField: (setId, patch) => {
        const state = get();
        const session = state.session;
        if (!session) return;

        let changed = false;
        const next: PresetSessionResponse = {
          ...session,
          exercises: session.exercises.map((exercise) => {
            if (!exercise.sets.some((s) => String(s.id) === setId))
              return exercise;
            changed = true;
            return {
              ...exercise,
              sets: exercise.sets.map((s) =>
                String(s.id) === setId ? { ...s, ...patch } : s
              ),
            };
          }),
        };
        if (!changed) return;
        set(buildSessionEditState(state, next));
      },

      addSetToExercise: (entryId) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const exercise = session.exercises.find((e) => e.id === entryId);
        if (!exercise) return;

        const tempId = nextTempSetId(
          session,
          state.setRenderKeys,
          state.lastIssuedTempSetId
        );
        const lastSet = exercise.sets[exercise.sets.length - 1];
        // Clone the last set's structure (rest/type) but not its
        // weight/reps — a new set starts empty and shows the row above's
        // values as its gray placeholder — nor its outcomes
        // (notes/rpe/completed_at/is_pr), which describe a performed set.
        // On duration exercises the duration IS the value, so it empties like
        // weight/reps; elsewhere it's invisible structure and clones along.
        // Cardio distance is likewise a per-set value, never structure.
        const modality = resolveSnapshotModality(exercise.exercise_snapshot);
        const durationLike = isDurationModality(modality);
        const newSet: ExerciseEntrySetResponse = lastSet
          ? {
              ...lastSet,
              id: tempId,
              set_number: exercise.sets.length + 1,
              weight: null,
              reps: null,
              ...(durationLike || isWeightDurationModality(modality)
                ? { duration: null }
                : {}),
              ...(isCardioModality(modality) ||
              isWeightDistanceModality(modality)
                ? { distance: null }
                : {}),
              notes: null,
              rpe: null,
              // An added set was not in the plan.
              planned: null,
              completed_at: null,
              is_pr: false,
            }
          : makeDefaultSet(tempId, 1, modality);

        const next: PresetSessionResponse = {
          ...session,
          exercises: session.exercises.map((e) =>
            e.id === entryId ? { ...e, sets: [...e.sets, newSet] } : e
          ),
        };
        set({
          ...buildSessionEditState(state, next),
          lastIssuedTempSetId: tempId,
        });
      },

      addOtherSideSet: (setId) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const exercise = session.exercises.find((e) =>
          e.sets.some((s) => String(s.id) === setId)
        );
        if (!exercise) return;
        const index = exercise.sets.findIndex((s) => String(s.id) === setId);
        const source = exercise.sets[index];

        const sourceSide: 'left' | 'right' =
          source.side === 'right' ? 'right' : 'left';
        const otherSide: 'left' | 'right' =
          sourceSide === 'left' ? 'right' : 'left';
        const tempId = nextTempSetId(
          session,
          state.setRenderKeys,
          state.lastIssuedTempSetId
        );
        const copy: ExerciseEntrySetResponse = {
          ...source,
          id: tempId,
          side: otherSide,
          notes: null,
          rpe: null,
          rir: null,
          completed_at: null,
          is_pr: false,
        };

        const sets = [
          ...exercise.sets.slice(0, index),
          { ...source, side: sourceSide },
          copy,
          ...exercise.sets.slice(index + 1),
        ].map((s, i) => ({ ...s, set_number: i + 1 }));
        const next: PresetSessionResponse = {
          ...session,
          exercises: session.exercises.map((e) =>
            e.id === exercise.id ? { ...e, sets } : e
          ),
        };
        // The copy starts from what the source was planned at, so it is not
        // given the next set's history in its place.
        const sourcePlan = state.plannedSetValues[setId];
        set({
          ...buildSessionEditState(state, next),
          lastIssuedTempSetId: tempId,
          ...(sourcePlan
            ? {
                plannedSetValues: {
                  ...state.plannedSetValues,
                  [String(tempId)]: sourcePlan,
                },
              }
            : {}),
        });
      },

      addDropSetsToExercise: (entryId, baseWeightKg, unit) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const exercise = session.exercises.find((e) => e.id === entryId);
        if (!exercise) return;

        const dropWeights = calculateDropSetWeightsKg(baseWeightKg, unit);
        if (dropWeights.length === 0) return;

        // Mint ids against the whole session so they can't collide with
        // unsaved temp sets in other exercises; count down from there.
        let tempId = nextTempSetId(
          session,
          state.setRenderKeys,
          state.lastIssuedTempSetId
        );
        const lastSet = exercise.sets[exercise.sets.length - 1];
        const newSets = [...exercise.sets];
        for (const dropWeight of dropWeights) {
          newSets.push({
            id: tempId,
            set_number: newSets.length + 1,
            set_type: 'drop',
            weight: dropWeight,
            reps: lastSet?.reps ?? null,
            duration: null,
            distance: null,
            rest_time: lastSet?.rest_time ?? null,
            notes: null,
            rpe: null,
            rir: null,
            is_pr: false,
            completed_at: null,
          });
          tempId -= 1;
        }

        const next: PresetSessionResponse = {
          ...session,
          exercises: session.exercises.map((e) =>
            e.id === entryId ? { ...e, sets: newSets } : e
          ),
        };
        set({
          ...buildSessionEditState(state, next),
          lastIssuedTempSetId: tempId + 1,
        });
      },

      addWarmupSetsToExercise: (entryId, workingWeightKg, unit, options) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const exercise = session.exercises.find((e) => e.id === entryId);
        if (!exercise) return;

        const warmups = calculateWarmupSets(workingWeightKg, unit, options);
        if (warmups.length === 0) return;

        const isLogged = (s: ExerciseEntrySetResponse) =>
          state.completedSetIds[String(s.id)] != null || s.completed_at != null;
        if (
          exercise.sets.some((s) => isWarmupSetType(s.set_type) && isLogged(s))
        )
          return;

        // None of the old warm-ups is logged (checked above), so all of them go
        // and the new ramp leads the working sets.
        const working = exercise.sets.filter(
          (s) => !isWarmupSetType(s.set_type)
        );

        let tempId = nextTempSetId(
          session,
          state.setRenderKeys,
          state.lastIssuedTempSetId
        );
        const warmupSets: ExerciseEntrySetResponse[] = warmups.map((w) => {
          const created: ExerciseEntrySetResponse = {
            id: tempId,
            set_number: 0,
            set_type: 'warmup',
            weight: w.weightKg,
            reps: w.reps,
            duration: null,
            distance: null,
            rest_time: WARMUP_REST_SEC,
            notes: null,
            rpe: null,
            rir: null,
            is_pr: false,
            completed_at: null,
          };
          tempId -= 1;
          return created;
        });

        const sets = [...warmupSets, ...working].map((s, i) => ({
          ...s,
          set_number: i + 1,
        }));
        const next: PresetSessionResponse = {
          ...session,
          exercises: session.exercises.map((e) =>
            e.id === entryId ? { ...e, sets } : e
          ),
        };
        const edited = buildSessionEditState(state, next);
        // The first working set is still in the session, so the shared edit
        // tail would leave the cursor on it and skip the new warm-ups. Move
        // onto the first warm-up, and drop any rest that belonged to the
        // former cursor. A cursor on a later set, or another exercise, stays.
        const firstWorkingId =
          working.length > 0 ? String(working[0].id) : null;
        if (
          warmupSets.length > 0 &&
          firstWorkingId != null &&
          state.activeSetId === firstWorkingId
        ) {
          cancelCurrentRestNotification(state.rest);
          edited.activeSetId = String(warmupSets[0].id);
          edited.rest = READY_REST;
        }
        set({
          ...edited,
          lastIssuedTempSetId: tempId + 1,
        });
      },

      deleteSet: (setId) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const exercise = session.exercises.find((e) =>
          e.sets.some((s) => String(s.id) === setId)
        );
        if (!exercise) return;

        // Deleting an exercise's last remaining set removes the exercise —
        // this doubles as the escape hatch for a mistakenly added exercise.
        const next: PresetSessionResponse =
          exercise.sets.length <= 1
            ? {
                ...session,
                exercises: session.exercises.filter(
                  (e) => e.id !== exercise.id
                ),
              }
            : {
                ...session,
                exercises: session.exercises.map((e) =>
                  e.id !== exercise.id
                    ? e
                    : {
                        ...e,
                        sets: e.sets
                          .filter((s) => String(s.id) !== setId)
                          .map((s, idx) => ({ ...s, set_number: idx + 1 })),
                      }
                ),
              };
        set(buildSessionEditState(state, next));
      },

      setExerciseRest: (entryId, seconds) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        if (!session.exercises.some((e) => e.id === entryId)) return;

        // Superset rest is per-round: a member's chip writes every member.
        const run = getSupersetRuns(session.exercises).find((r) =>
          r.entryIds.includes(entryId)
        );
        const targetIds = new Set(run ? run.entryIds : [entryId]);

        const next: PresetSessionResponse = {
          ...session,
          exercises: session.exercises.map((e) =>
            targetIds.has(e.id)
              ? {
                  ...e,
                  sets: e.sets.map((s) => ({ ...s, rest_time: seconds })),
                }
              : e
          ),
        };
        set(buildSessionEditState(state, next));
      },

      setUpcomingRest: (setId, seconds) => {
        const state = get();
        const session = state.session;
        const from = session != null ? locateSet(session, setId) : null;
        if (session == null || from == null) return;
        const restSec = Math.max(0, Math.min(MAX_REST_SEC, seconds));
        const members = roundMembers(session, from.exercise);
        const anchor = from.exercise.sets[from.setIndex];
        const currentRest = roundRestSec(members, from.setIndex);
        const warmup = isWarmupSetType(anchor.set_type);
        const applies = (index: number) =>
          index === from.setIndex ||
          (index > from.setIndex &&
            roundRestSec(members, index) === currentRest &&
            members.every((m) => {
              const set = m.sets[index];
              return (
                set == null ||
                (isWarmupSetType(set.set_type) === warmup &&
                  state.completedSetIds[String(set.id)] == null)
              );
            }));
        const memberIds = new Set(members.map((m) => m.id));
        const next: PresetSessionResponse = {
          ...session,
          exercises: session.exercises.map((e) =>
            memberIds.has(e.id)
              ? {
                  ...e,
                  sets: e.sets.map((s, index) =>
                    applies(index) ? { ...s, rest_time: restSec } : s
                  ),
                }
              : e
          ),
        };
        set(buildSessionEditState(state, next));
      },

      setWorkoutDurationMinutes: (minutes) => {
        const state = get();
        if (state.sessionId == null || state.startedAt == null) return;
        let lastCompletedMs = 0;
        for (const ms of Object.values(state.completedSetIds)) {
          if (ms > lastCompletedMs) lastCompletedMs = ms;
        }
        if (lastCompletedMs <= state.startedAt) return;
        const nextStartedAt =
          lastCompletedMs - Math.max(1, Math.round(minutes)) * 60_000;
        set({
          startedAt: nextStartedAt,
          ...(hasMatchingPendingPostStampFinish(state) &&
          state.pendingWatchPostStampFinish != null
            ? {
                pendingWatchPostStampFinish: {
                  ...state.pendingWatchPostStampFinish,
                  startedAt: nextStartedAt,
                },
              }
            : {}),
          ...(hasMatchingConfirmedWatchStampHandoff(state) &&
          state.confirmedWatchStampHandoff != null
            ? {
                confirmedWatchStampHandoff: {
                  ...state.confirmedWatchStampHandoff,
                  startedAt: nextStartedAt,
                },
              }
            : {}),
          sessionRevision: state.sessionRevision + 1,
          hasUnsavedChanges: true,
        });
      },

      renameSession: (name) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const trimmed = name.trim();
        if (trimmed.length === 0 || trimmed === session.name) return;
        set(buildSessionEditState(state, { ...session, name: trimmed }));
      },

      refreshExerciseSettings: (exercise, options) => {
        const state = get();
        const session = state.session;
        if (!session || exercise.load_convention === undefined) return;
        const distanceUnit = exercise.distance_unit ?? null;
        let changed = false;
        const exercises = session.exercises.map((e) => {
          const snapshot = e.exercise_snapshot;
          if (
            snapshot?.id !== exercise.id ||
            (snapshot.load_convention === exercise.load_convention &&
              (snapshot.distance_unit ?? null) === distanceUnit) ||
            // A late answer to a fetch only fills a gap: a value the workout
            // got meanwhile (the exercise was edited) is newer.
            (options?.onlyIfMissing === true &&
              snapshot.load_convention !== undefined)
          ) {
            return e;
          }
          changed = true;
          return {
            ...e,
            exercise_snapshot: {
              ...snapshot,
              load_convention: exercise.load_convention,
              distance_unit: distanceUnit,
            },
          };
        });
        // No workout exercise uses it, or it already matches: skip the
        // revision bump.
        if (!changed) return;
        set(buildSessionEditState(state, { ...session, exercises }));
      },

      setExerciseNotes: (entryId, notes) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const exercise = session.exercises.find((e) => e.id === entryId);
        if (!exercise) return;
        // Empty/whitespace clears to null; a no-op guard skips a spurious
        // revision bump when the note is unchanged.
        const trimmed = notes?.trim() ?? '';
        const nextNotes = trimmed.length === 0 ? null : trimmed;
        if ((exercise.notes ?? null) === nextNotes) return;
        set(
          buildSessionEditState(state, {
            ...session,
            exercises: session.exercises.map((e) =>
              e.id === entryId ? { ...e, notes: nextNotes } : e
            ),
          })
        );
      },

      addExercise: (exercise, preferredEntryId) => {
        const state = get();
        const session = state.session;
        if (!session) return;

        const snapshot: ExerciseSnapshotResponse = {
          id: exercise.id,
          name: exercise.name,
          category: exercise.category ?? null,
          modality: exercise.modality ?? null,
          load_convention: exercise.load_convention,
          distance_unit: exercise.distance_unit ?? null,
          images: exercise.images ?? null,
          primary_muscles: exercise.primary_muscles ?? null,
          secondary_muscles: exercise.secondary_muscles ?? null,
          equipment: exercise.equipment ?? null,
          instructions: exercise.instructions ?? null,
          force: exercise.force ?? null,
          level: exercise.level ?? null,
          mechanic: exercise.mechanic ?? null,
          calories_per_hour: exercise.calories_per_hour ?? null,
        };

        const normalizedPreferredId =
          typeof preferredEntryId === 'string'
            ? preferredEntryId.trim().toLowerCase()
            : '';
        const entryId =
          CLIENT_ENTRY_UUID_RE.test(normalizedPreferredId) &&
          !session.exercises.some(
            (e) => e.id.toLowerCase() === normalizedPreferredId
          )
            ? normalizedPreferredId
            : newUuid();

        const entry: ExerciseEntryResponse = {
          // A client-minted uuid gives the entry a stable identity from birth:
          // the server adopts it via reconcile-create instead of reassigning
          // ids, so the card never collapses on the first autosave after an add.
          id: entryId,
          exercise_id: exercise.id,
          duration_minutes: 0,
          calories_burned: 0,
          entry_date: session.entry_date,
          notes: null,
          distance: null,
          avg_heart_rate: null,
          source: null,
          superset_group: null,
          exercise_snapshot: snapshot,
          activity_details: [],
          sets: [
            makeDefaultSet(
              nextTempSetId(
                session,
                state.setRenderKeys,
                state.lastIssuedTempSetId
              ),
              1,
              resolveSnapshotModality(snapshot)
            ),
          ],
        };

        const next: PresetSessionResponse = {
          ...session,
          exercises: [...session.exercises, entry],
        };
        set({
          ...buildSessionEditState(state, next),
          lastIssuedTempSetId: entry.sets[0]!.id,
        });
      },

      removeExercise: (entryId) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        if (!session.exercises.some((e) => e.id === entryId)) return;
        const next: PresetSessionResponse = {
          ...session,
          exercises: session.exercises.filter((e) => e.id !== entryId),
        };
        const { [entryId]: _removedUnits, ...exerciseUnits } =
          state.exerciseUnits;
        set({ ...buildSessionEditState(state, next), exerciseUnits });
      },

      replaceExercise: (entryId, exercise) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const outgoing = session.exercises.find((e) => e.id === entryId);
        if (!outgoing) return;
        // The watch counted the old movement, not the new one.
        useLiveRepsStore
          .getState()
          .drop(outgoing.sets.map((s) => String(s.id)));

        const snapshot: ExerciseSnapshotResponse = {
          id: exercise.id,
          name: exercise.name,
          category: exercise.category ?? null,
          modality: exercise.modality ?? null,
          load_convention: exercise.load_convention,
          distance_unit: exercise.distance_unit ?? null,
          images: exercise.images ?? null,
          primary_muscles: exercise.primary_muscles ?? null,
          secondary_muscles: exercise.secondary_muscles ?? null,
          equipment: exercise.equipment ?? null,
          instructions: exercise.instructions ?? null,
          force: exercise.force ?? null,
          level: exercise.level ?? null,
          mechanic: exercise.mechanic ?? null,
          calories_per_hour: exercise.calories_per_hour ?? null,
        };

        // Same modality: keep the set structure and the planned weight/reps/
        // duration/distance so a swap doesn't mean re-entering them. What the
        // old movement's sets recorded (notes, rpe, completion, PR) doesn't
        // carry over. A different modality can't reuse the values (a duration
        // set's null reps, a weight_reps set's stale duration), so it resets to
        // one default set — the old sets no longer describe the new movement.
        // `?? null` on distance/heart_rate keeps the entry valid.
        const replaced = session.exercises.find((e) => e.id === entryId);
        const newModality = resolveSnapshotModality(snapshot);
        const preserveSets =
          replaced != null &&
          replaced.sets.length > 0 &&
          resolveSnapshotModality(replaced.exercise_snapshot) === newModality;
        const preservedIds = new Set(
          preserveSets ? replaced.sets.map((s) => String(s.id)) : []
        );
        const replacementTempId = preserveSets
          ? null
          : nextTempSetId(
              session,
              state.setRenderKeys,
              state.lastIssuedTempSetId
            );
        const sets: ExerciseEntrySetResponse[] = preserveSets
          ? replaced.sets.map((s) => ({
              ...s,
              notes: null,
              rpe: null,
              rir: null,
              completed_at: null,
              is_pr: false,
            }))
          : [makeDefaultSet(replacementTempId!, 1, newModality)];
        const next: PresetSessionResponse = {
          ...session,
          exercises: session.exercises.map((e) =>
            e.id === entryId
              ? {
                  ...e,
                  exercise_id: exercise.id,
                  exercise_snapshot: snapshot,
                  sets,
                }
              : e
          ),
        };
        // Preserved sets keep their ids, so clear their completion and PR
        // stamps here or the edit would still treat them as performed.
        const completedSetIds = { ...state.completedSetIds };
        const prSetIds = { ...state.prSetIds };
        const formChecks = { ...(state.formChecks ?? {}) };
        // A running set timer was started on the old exercise; keeping it
        // would write that time as the new exercise's duration on stop.
        const setTimerStartedAt = { ...state.setTimerStartedAt };
        // A start recorded for the old exercise is cleared on the server too,
        // since the preserved set keeps its id (an omitted start is kept).
        const setStartedAt = { ...state.setStartedAt };
        let clearedCompletion = false;
        for (const id of replaced?.sets.map((s) => String(s.id)) ?? []) {
          delete setTimerStartedAt[id];
        }
        for (const id of preservedIds) {
          if (completedSetIds[id] != null) clearedCompletion = true;
          delete completedSetIds[id];
          delete prSetIds[id];
          delete formChecks[id];
          if (setStartedAt[id] != null) setStartedAt[id] = null;
        }
        const replacedSetIds = new Set(
          replaced?.sets.map((s) => String(s.id)) ?? []
        );
        const setRenderKeys = { ...state.setRenderKeys };
        for (const id of replacedSetIds) {
          delete setRenderKeys[id];
        }
        const adoptedTempSetIds: Record<string, string> = {};
        for (const [tempId, serverId] of Object.entries(
          state.adoptedTempSetIds
        )) {
          if (!replacedSetIds.has(tempId) && !replacedSetIds.has(serverId)) {
            adoptedTempSetIds[tempId] = serverId;
          }
        }
        // The entry keeps its id, so drop the replaced exercise's preset
        // progression/ramp settings rather than applying them to the new one.
        const { [entryId]: _replaced, ...exerciseConfigs } =
          state.exerciseConfigs;
        // Same for a declined adaptive suggestion: it was about the old
        // exercise (#1560).
        const { [entryId]: _declined, ...declinedAdaptive } =
          state.declinedAdaptive;
        set({
          ...buildSessionEditState(
            {
              ...state,
              completedSetIds,
              prSetIds,
              formChecks,
              setStartedAt,
              // Un-logged sets are due again, so send the cursor back to the
              // first one still to do.
              activeSetId: clearedCompletion ? null : state.activeSetId,
            },
            next
          ),
          setRenderKeys: keepIfUnchanged(state.setRenderKeys, setRenderKeys),
          adoptedTempSetIds: keepIfUnchanged(
            state.adoptedTempSetIds,
            adoptedTempSetIds
          ),
          exerciseSwapGenerations: {
            ...state.exerciseSwapGenerations,
            [entryId]: (state.exerciseSwapGenerations[entryId] ?? 0) + 1,
          },
          exerciseConfigs,
          declinedAdaptive,
          setTimerStartedAt,
          ...(replacementTempId != null
            ? { lastIssuedTempSetId: replacementTempId }
            : {}),
        });
      },

      updateMachineInConfigs: (machineId, patch) => {
        const configs = get().exerciseConfigs;
        let changed = false;
        const next: Record<string, LiveExerciseConfig> = {};
        for (const [entryId, config] of Object.entries(configs)) {
          if (config.machine?.id === machineId) {
            changed = true;
            next[entryId] = {
              ...config,
              machine: { ...config.machine, ...patch },
            };
          } else {
            next[entryId] = config;
          }
        }
        if (changed) set({ exerciseConfigs: next });
      },

      supersetWith: (currentEntryId, pickedEntryId) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const exercises = supersetSessionExercises(
          session.exercises,
          currentEntryId,
          pickedEntryId
        );
        // Identity return = invalid pick (unknown ids, already grouped):
        // leave state untouched so no spurious revision bump is triggered.
        if (exercises === session.exercises) return;
        set(buildSessionEditState(state, { ...session, exercises }));
      },

      ungroupExercise: (entryId) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const exercises = ungroupSessionExercise(session.exercises, entryId);
        if (exercises === session.exercises) return;
        // buildSessionEditState's normalize pass dissolves a 1-member remainder.
        set(buildSessionEditState(state, { ...session, exercises }));
      },

      reorderExercises: (fromItemIndex, toItemIndex) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        const moved = moveSessionExerciseItem(
          session.exercises,
          fromItemIndex,
          toItemIndex
        );
        // Identity return = no-op / out-of-range move: leave state untouched so
        // no spurious revision bump or autosave is triggered.
        if (moved === session.exercises) return;
        set(buildSessionEditState(state, { ...session, exercises: moved }));
      },

      doExerciseNow: (entryId, anchorEntryId) => {
        const state = get();
        const session = state.session;
        if (!session || state.activeSetId == null) return;
        const currentEntryId =
          anchorEntryId ??
          session.exercises.find((e) =>
            e.sets.some((s) => String(s.id) === state.activeSetId)
          )?.id;
        if (currentEntryId == null) return;
        const items = buildExerciseReorderItems(session.exercises);
        const from = items.findIndex((i) => i.entryIds.includes(entryId));
        const to = items.findIndex((i) => i.entryIds.includes(currentEntryId));
        // The exercise is the current one (or its superset partner): nothing
        // to move in front of.
        if (from < 0 || to < 0 || from === to) return;
        // A finished exercise has nothing left to do.
        const todo = session.exercises
          .find((e) => e.id === entryId)
          ?.sets.some((x) => state.completedSetIds[String(x.id)] == null);
        if (!todo) return;
        // One before the current exercise in the order goes just in front of
        // it (removing it first shifts the current one up a place); one after
        // it moves up into its place. One already right in front stays put.
        const target = from < to ? to - 1 : to;
        const edit = buildSessionEditState(state, {
          ...session,
          exercises:
            from === target
              ? session.exercises
              : moveSessionExerciseItem(session.exercises, from, target),
        });
        const picked = edit.session?.exercises.find((e) => e.id === entryId);
        const firstToDo = picked?.sets
          .map((s) => String(s.id))
          .find((id) => edit.completedSetIds?.[id] == null);
        let restartSeconds: number | null = null;
        let restartToken = 0;
        if (firstToDo != null && firstToDo !== edit.activeSetId) {
          edit.activeSetId = firstToDo;
          // The rest belongs to the set just done, not to the one that comes
          // next (#3989): when a machine is taken and another exercise is
          // pulled forward, the countdown keeps running. Only its alert is
          // scheduled again, so it names the exercise now up next.
          const { rest } = state;
          if (
            rest.state === 'resting' &&
            rest.endsAt != null &&
            rest.endsAt > Date.now()
          ) {
            cancelCurrentRestNotification(rest);
            restartToken = ++restInstanceCounter;
            edit.rest = {
              ...rest,
              scheduledNotificationId: null,
              instanceToken: restartToken,
            };
            restartSeconds = Math.max(
              1,
              Math.ceil((rest.endsAt - Date.now()) / 1000)
            );
          } else if (rest.state === 'paused') {
            edit.rest = rest;
          } else {
            cancelCurrentRestNotification(rest);
            edit.rest = READY_REST;
          }
        }
        set(edit);
        if (restartSeconds != null) {
          const next = get();
          scheduleActiveSetRestNotification(next, restartSeconds, restartToken);
        }
      },

      setSessionLocation: (location) => {
        const state = get();
        const session = state.session;
        if (!session) return;
        if (session.location === location) return;
        set({
          session: { ...session, location },
          sessionRevision: state.sessionRevision + 1,
          hasUnsavedChanges: true,
        });
      },

      applyServerSession: (
        serverSession,
        sentRevision,
        sentEntryIds,
        sentSetIds,
        sentEntrySwapGenerations
      ) => {
        const state = get();
        // The workout may have been cleared or replaced while the save was in
        // flight — a response for a different (or no) session is dropped.
        if (state.sessionId == null || serverSession.id !== state.sessionId)
          return;
        const local = state.session;
        if (!local) return;

        const mismatch = describeSaveReplyMismatch(
          local,
          serverSession,
          sentEntryIds
        );
        if (mismatch) addLog(mismatch, 'WARNING');

        const setIdMap = buildSetIdMap(local, serverSession);

        if (state.sessionRevision !== sentRevision) {
          // Edits landed after the payload was built. If they reordered or
          // deleted exercise entries, the positional assumption behind the
          // graft is broken — compare against the *sent* order (an
          // exercise_id comparison would false-pass when the same exercise
          // appears twice and gets swapped). Skipping leaves the session
          // dirty at the bumped revision; the pending debounce or trailing
          // save resends the current shape, whose response grafts cleanly.
          const prefixLength = Math.min(
            local.exercises.length,
            sentEntryIds.length
          );
          for (let i = 0; i < prefixLength; i++) {
            if (local.exercises[i].id !== sentEntryIds[i]) return;
          }
          if (local.exercises.length < sentEntryIds.length) return;

          // A set inserted, deleted, or reordered after the payload was built
          // (warm-ups prepended onto [101, 102]) would take the server ids of
          // the sets that used to sit there. Skip; the newer shape is resent.
          if (sentSetIds) {
            const comparable = Math.min(
              local.exercises.length,
              sentEntryIds.length
            );
            for (let i = 0; i < comparable; i++) {
              const sent = sentSetIds[i];
              const localIds = local.exercises[i].sets.map((s) => String(s.id));
              if (
                sent == null ||
                sent.length !== localIds.length ||
                sent.some((id, j) => id !== localIds[j])
              ) {
                return;
              }
            }
          }

          // Keep the newer local values; only graft the server-assigned ids
          // into place. Every logical set survives this, so the rest timer
          // is never touched.
          const grafted = graftServerSessionIds(local, serverSession);
          const newSteps = buildStepsFromSession(grafted);

          const nextCompleted: CompletedSetMap = {};
          for (const id of Object.keys(state.completedSetIds)) {
            nextCompleted[setIdMap.get(id) ?? id] = state.completedSetIds[id];
          }
          const nextPr: PrSetMap = {};
          for (const id of Object.keys(state.prSetIds)) {
            nextPr[setIdMap.get(id) ?? id] = true;
          }
          const nextFormChecks = remapFormChecks(
            state.formChecks ?? {},
            (id) => setIdMap.get(id) ?? id
          );
          const nextTimers: Record<string, number> = {};
          for (const id of Object.keys(state.setTimerStartedAt)) {
            nextTimers[setIdMap.get(id) ?? id] = state.setTimerStartedAt[id];
          }
          const nextStarted: SetStartedMap = {};
          for (const id of Object.keys(state.setStartedAt)) {
            nextStarted[setIdMap.get(id) ?? id] = state.setStartedAt[id];
          }

          const swappedExerciseOldSetIds = new Set<string>();
          const pairCount = Math.min(
            local.exercises.length,
            serverSession.exercises.length
          );
          for (let i = 0; i < pairCount; i++) {
            const entryId = local.exercises[i].id;
            const generationChanged =
              sentEntrySwapGenerations != null &&
              (state.exerciseSwapGenerations[entryId] ?? 0) !==
                (sentEntrySwapGenerations[entryId] ?? 0);
            if (
              local.exercises[i].exercise_id !==
                serverSession.exercises[i].exercise_id ||
              generationChanged
            ) {
              for (const s of local.exercises[i].sets) {
                swappedExerciseOldSetIds.add(String(s.id));
              }
            }
          }
          // Carry render keys across the graft: re-key each entry to its
          // server id, and give a churned set with no prior entry its birth
          // (pre-churn local) id as its stable key — that keeps the just-added
          // set's focused row and any replacement exercise's active focus hold
          // keyed identically before and after the save. Only watch aliases
          // (`adoptedTempSetIds`) are suppressed for swapped exercises so stale
          // watch events for the old exercise remain rejected.
          const nextRenderKeys: Record<string, string> = {};
          for (const id of Object.keys(state.setRenderKeys)) {
            nextRenderKeys[setIdMap.get(id) ?? id] = state.setRenderKeys[id];
          }
          const nextAdoptedTempSetIds: Record<string, string> = {
            ...state.adoptedTempSetIds,
          };
          for (const [oldId, newId] of setIdMap) {
            if (oldId !== newId && !(newId in nextRenderKeys)) {
              nextRenderKeys[newId] = oldId;
            }
            if (
              !swappedExerciseOldSetIds.has(oldId) &&
              Number(oldId) < 0 &&
              oldId !== newId
            ) {
              nextAdoptedTempSetIds[oldId] = newId;
            }
          }

          const nextActiveSetId =
            state.activeSetId == null
              ? null
              : (setIdMap.get(state.activeSetId) ?? state.activeSetId);
          const nextRestStartedBySetId =
            state.restStartedBySetId == null
              ? null
              : (setIdMap.get(state.restStartedBySetId) ??
                state.restStartedBySetId);

          set({
            session: grafted,
            steps: newSteps,
            completedSetIds: keepIfUnchanged(
              state.completedSetIds,
              nextCompleted
            ),
            prSetIds: keepIfUnchanged(state.prSetIds, nextPr),
            formChecks: keepIfUnchanged(state.formChecks ?? {}, nextFormChecks),
            setRenderKeys: keepIfUnchanged(state.setRenderKeys, nextRenderKeys),
            adoptedTempSetIds: keepIfUnchanged(
              state.adoptedTempSetIds,
              nextAdoptedTempSetIds
            ),
            setTimerStartedAt: nextTimers,
            plannedSetValues: remapPlannedSetValues(
              state.plannedSetValues,
              setIdMap
            ),
            setStartedAt: keepIfUnchanged(state.setStartedAt, nextStarted),
            setStartSupported:
              state.setStartSupported || sessionStoresSetStart(serverSession),
            activeSetId: nextActiveSetId,
            restStartedBySetId: nextRestStartedBySetId,
            acknowledgedServerRevision: maxPositiveRevision(
              state.acknowledgedServerRevision,
              serverSession.revision
            ),
            // hasUnsavedChanges stays true — the newer edits still need a save.
          });
          return;
        }

        // No edits landed mid-flight: adopt the server session wholesale.
        const newSteps = buildStepsFromSession(serverSession);
        const newSetIds = new Set(newSteps.map((s) => s.setId));

        const nextCompleted: CompletedSetMap = {};
        for (const id of Object.keys(state.completedSetIds)) {
          const mapped = setIdMap.get(id) ?? id;
          if (newSetIds.has(mapped))
            nextCompleted[mapped] = state.completedSetIds[id];
        }

        const nextPr: PrSetMap = {};
        for (const id of Object.keys(state.prSetIds)) {
          const mapped = setIdMap.get(id) ?? id;
          if (newSetIds.has(mapped)) nextPr[mapped] = true;
        }
        const nextFormChecks: FormCheckMap = {};
        for (const id of Object.keys(state.formChecks ?? {})) {
          const mapped = setIdMap.get(id) ?? id;
          if (newSetIds.has(mapped))
            nextFormChecks[mapped] = state.formChecks[id]!;
        }
        const nextTimers: Record<string, number> = {};
        for (const id of Object.keys(state.setTimerStartedAt)) {
          const mapped = setIdMap.get(id) ?? id;
          if (newSetIds.has(mapped))
            nextTimers[mapped] = state.setTimerStartedAt[id];
        }
        // The server now holds what was sent, so a sent clear (`null`) has
        // done its job and drops out; a start stays for the next payload.
        const nextStarted: SetStartedMap = {};
        for (const id of Object.keys(state.setStartedAt)) {
          const mapped = setIdMap.get(id) ?? id;
          const value = state.setStartedAt[id];
          if (newSetIds.has(mapped) && value != null)
            nextStarted[mapped] = value;
        }
        // A start this phone holds that the reply does not carry was never
        // sent: the save was built before support was known (the first save
        // of a workout created offline). Stay dirty so the next save sends it.
        const replyStoresStart = sessionStoresSetStart(serverSession);
        let startUnsent = false;
        if (replyStoresStart) {
          const stored = new Map<string, string | null | undefined>();
          for (const exercise of serverSession.exercises) {
            for (const s of exercise.sets)
              stored.set(String(s.id), s.started_at);
          }
          startUnsent = Object.entries(nextStarted).some(([id, ms]) => {
            const value = stored.get(id);
            // Compared at the precision the payload sends: toISOString()
            // drops fractions of a millisecond (watch starts carry them).
            return (
              value == null ||
              Date.parse(value) !== (ms == null ? null : new Date(ms).getTime())
            );
          });
        }

        // Carry render keys, pruned to the adopted session's set ids so the
        // map can't grow unboundedly: re-key each surviving entry to its
        // server id, and give a churned set its birth id as its stable key.
        const nextRenderKeys: Record<string, string> = {};
        for (const id of Object.keys(state.setRenderKeys)) {
          const mapped = setIdMap.get(id) ?? id;
          if (newSetIds.has(mapped))
            nextRenderKeys[mapped] = state.setRenderKeys[id];
        }
        const nextAdoptedTempSetIds: Record<string, string> = {
          ...state.adoptedTempSetIds,
        };
        for (const [oldId, newId] of setIdMap) {
          if (
            oldId !== newId &&
            newSetIds.has(newId) &&
            !(newId in nextRenderKeys)
          ) {
            nextRenderKeys[newId] = oldId;
          }
          if (Number(oldId) < 0 && oldId !== newId && newSetIds.has(newId)) {
            nextAdoptedTempSetIds[oldId] = newId;
          }
        }

        // Remap the cursor in place: an id change that still points at the
        // same logical set must NOT clear a running rest. Only when the
        // logical target set is gone does the cursor fall back (and the rest
        // clear with it).
        let nextActiveSetId =
          state.activeSetId == null
            ? null
            : (setIdMap.get(state.activeSetId) ?? state.activeSetId);
        let nextRest = state.rest;
        let nextRestStartedBySetId =
          state.restStartedBySetId == null
            ? null
            : (setIdMap.get(state.restStartedBySetId) ??
              state.restStartedBySetId);
        if (
          nextRestStartedBySetId != null &&
          !newSetIds.has(nextRestStartedBySetId)
        ) {
          nextRestStartedBySetId = null;
        }
        if (nextActiveSetId != null && !newSetIds.has(nextActiveSetId)) {
          const fallback = newSteps.find((s) => !nextCompleted[s.setId]);
          nextActiveSetId = fallback?.setId ?? null;
          cancelCurrentRestNotification(state.rest);
          nextRest = READY_REST;
          nextRestStartedBySetId = null;
        }

        set({
          session: serverSession,
          steps: newSteps,
          completedSetIds: keepIfUnchanged(
            state.completedSetIds,
            nextCompleted
          ),
          prSetIds: keepIfUnchanged(state.prSetIds, nextPr),
          formChecks: keepIfUnchanged(state.formChecks ?? {}, nextFormChecks),
          setRenderKeys: keepIfUnchanged(state.setRenderKeys, nextRenderKeys),
          adoptedTempSetIds: keepIfUnchanged(
            state.adoptedTempSetIds,
            nextAdoptedTempSetIds
          ),
          setTimerStartedAt: nextTimers,
          plannedSetValues: remapPlannedSetValues(
            state.plannedSetValues,
            setIdMap
          ),
          setStartedAt: keepIfUnchanged(state.setStartedAt, nextStarted),
          setStartSupported: state.setStartSupported || replyStoresStart,
          activeSetId: nextActiveSetId,
          restStartedBySetId: nextRestStartedBySetId,
          rest: nextRest,
          hasUnsavedChanges: startUnsent,
          acknowledgedServerRevision: maxPositiveRevision(
            state.acknowledgedServerRevision,
            serverSession.revision
          ),
        });
      },

      adoptVerifiedServerSetIds: (
        sessionId,
        runKey,
        verifiedByEntryAndTempSetId,
        options
      ) => {
        const state = get();
        const local = state.session;
        if (
          !local ||
          state.sessionId !== sessionId ||
          activeWorkoutRunKey(state) !== runKey
        ) {
          return;
        }
        const nextOfflineBaseRevision =
          typeof options === 'number'
            ? options
            : options?.nextOfflineBaseRevision;
        const nextAcknowledgedServerRevision =
          typeof options === 'object'
            ? options?.nextAcknowledgedServerRevision
            : undefined;
        const nextSessionRevision =
          typeof options === 'object'
            ? validPositiveRevision(options?.nextSessionRevision)
            : null;
        const currentLocalRev = validPositiveRevision(local.revision);
        const shouldUpdateSessionRevision =
          nextSessionRevision != null &&
          (currentLocalRev == null || nextSessionRevision > currentLocalRev);
        const validNextOfflineBaseRevision =
          typeof nextOfflineBaseRevision === 'number'
            ? validPositiveRevision(nextOfflineBaseRevision)
            : null;
        const resolvedOfflineBaseRevision =
          nextOfflineBaseRevision === undefined
            ? undefined
            : nextOfflineBaseRevision === null
              ? null
              : validNextOfflineBaseRevision != null
                ? maxPositiveRevision(
                    state.offlineBaseRevision,
                    currentLocalRev,
                    state.acknowledgedServerRevision,
                    validNextOfflineBaseRevision
                  )
                : undefined;
        const nextWatchSaveConflictBaseRevision =
          typeof options === 'object'
            ? options?.nextWatchSaveConflictBaseRevision
            : undefined;
        const clearPendingAutosaveAttempts =
          typeof options === 'object' &&
          options?.clearPendingAutosaveAttempts === true;
        const swappedEntryIds =
          typeof options === 'object' ? options?.swappedEntryIds : undefined;
        const existingPositiveIds = new Set<number>();
        for (const exercise of local.exercises) {
          for (const set of exercise.sets) {
            if (set.id > 0) existingPositiveIds.add(set.id);
          }
        }
        const setIdMap = new Map<string, string>();
        const swappedOldSetIds = new Set<string>();
        const claimedIds = new Set<number>(existingPositiveIds);
        let changedAnySet = false;
        const nextExercises = local.exercises.map((exercise) => {
          const entrySwapped =
            swappedEntryIds?.has(String(exercise.id)) === true;
          let exerciseChanged = false;
          const nextSets = exercise.sets.map((set) => {
            if (set.id >= 0) return set;
            const mapped = verifiedByEntryAndTempSetId.get(
              `${exercise.id}:${String(set.id)}`
            );
            if (
              mapped == null ||
              !Number.isInteger(mapped) ||
              mapped <= 0 ||
              claimedIds.has(mapped)
            ) {
              return set;
            }
            claimedIds.add(mapped);
            setIdMap.set(String(set.id), String(mapped));
            if (entrySwapped) {
              swappedOldSetIds.add(String(set.id));
            }
            exerciseChanged = true;
            changedAnySet = true;
            return { ...set, id: mapped };
          });
          return exerciseChanged ? { ...exercise, sets: nextSets } : exercise;
        });

        const mergedAcknowledgedServerRevision = maxPositiveRevision(
          state.acknowledgedServerRevision,
          nextAcknowledgedServerRevision
        );
        const auxUpdate: Partial<ActiveWorkoutState> = {
          ...(resolvedOfflineBaseRevision !== undefined &&
          state.offlineBaseRevision !== resolvedOfflineBaseRevision
            ? { offlineBaseRevision: resolvedOfflineBaseRevision }
            : {}),
          ...(nextAcknowledgedServerRevision !== undefined &&
          mergedAcknowledgedServerRevision !== state.acknowledgedServerRevision
            ? { acknowledgedServerRevision: mergedAcknowledgedServerRevision }
            : {}),
          ...(nextWatchSaveConflictBaseRevision !== undefined &&
          state.watchSaveConflictBaseRevision !==
            nextWatchSaveConflictBaseRevision
            ? {
                watchSaveConflictBaseRevision:
                  nextWatchSaveConflictBaseRevision,
              }
            : {}),
          ...(clearPendingAutosaveAttempts &&
          state.pendingAutosaveAttempts.length > 0
            ? { pendingAutosaveAttempts: [] }
            : {}),
        };

        if (!changedAnySet) {
          const patch: Partial<ActiveWorkoutState> = {
            ...auxUpdate,
            ...(shouldUpdateSessionRevision && nextSessionRevision != null
              ? {
                  session: {
                    ...local,
                    revision: nextSessionRevision,
                  },
                }
              : {}),
          };
          if (Object.keys(patch).length > 0) {
            set(patch);
          }
          return;
        }

        const remappedSession: PresetSessionResponse = {
          ...local,
          ...(shouldUpdateSessionRevision && nextSessionRevision != null
            ? { revision: nextSessionRevision }
            : {}),
          exercises: nextExercises,
        };
        const newSteps = buildStepsFromSession(remappedSession);
        const remapKey = (id: string): string => setIdMap.get(id) ?? id;

        const nextCompleted: CompletedSetMap = {};
        for (const id of Object.keys(state.completedSetIds)) {
          nextCompleted[remapKey(id)] = state.completedSetIds[id];
        }
        const nextPr: PrSetMap = {};
        for (const id of Object.keys(state.prSetIds)) {
          nextPr[remapKey(id)] = true;
        }
        const nextFormChecks = remapFormChecks(
          state.formChecks ?? {},
          remapKey
        );
        const nextTimers: Record<string, number> = {};
        for (const id of Object.keys(state.setTimerStartedAt)) {
          nextTimers[remapKey(id)] = state.setTimerStartedAt[id];
        }
        const nextStarted: SetStartedMap = {};
        for (const id of Object.keys(state.setStartedAt)) {
          nextStarted[remapKey(id)] = state.setStartedAt[id];
        }
        const nextPlanned: Record<string, PlannedSetValues> = {};
        for (const id of Object.keys(state.plannedSetValues)) {
          nextPlanned[remapKey(id)] = state.plannedSetValues[id];
        }
        const nextRenderKeys: Record<string, string> = {};
        for (const id of Object.keys(state.setRenderKeys)) {
          nextRenderKeys[remapKey(id)] = state.setRenderKeys[id];
        }
        const nextAdoptedTempSetIds: Record<string, string> = {
          ...state.adoptedTempSetIds,
        };
        for (const [oldId, newId] of setIdMap) {
          if (oldId !== newId && !(newId in nextRenderKeys)) {
            nextRenderKeys[newId] = oldId;
          }
          if (
            !swappedOldSetIds.has(oldId) &&
            Number(oldId) < 0 &&
            oldId !== newId
          ) {
            nextAdoptedTempSetIds[oldId] = newId;
          }
        }
        const nextActiveSetId =
          state.activeSetId == null ? null : remapKey(state.activeSetId);
        const nextRestStartedBySetId =
          state.restStartedBySetId == null
            ? null
            : remapKey(state.restStartedBySetId);

        set({
          session: remappedSession,
          steps: newSteps,
          completedSetIds: keepIfUnchanged(
            state.completedSetIds,
            nextCompleted
          ),
          prSetIds: keepIfUnchanged(state.prSetIds, nextPr),
          formChecks: keepIfUnchanged(state.formChecks ?? {}, nextFormChecks),
          setRenderKeys: keepIfUnchanged(state.setRenderKeys, nextRenderKeys),
          adoptedTempSetIds: keepIfUnchanged(
            state.adoptedTempSetIds,
            nextAdoptedTempSetIds
          ),
          setTimerStartedAt: keepIfUnchanged(
            state.setTimerStartedAt,
            nextTimers
          ),
          setStartedAt: keepIfUnchanged(state.setStartedAt, nextStarted),
          plannedSetValues: keepIfUnchanged(
            state.plannedSetValues,
            nextPlanned
          ),
          activeSetId: nextActiveSetId,
          restStartedBySetId: nextRestStartedBySetId,
          ...auxUpdate,
        });
      },
    }),
    {
      name: STORAGE_KEY,
      version: 5,
      storage: createJSONStorage(() => serializedActiveWorkoutStorage),
      partialize: (state) => ({
        sessionId: state.sessionId,
        runId: state.runId,
        session: state.session,
        startedAt: state.startedAt,
        steps: state.steps,
        completedSetIds: state.completedSetIds,
        activeSetId: state.activeSetId,
        rest: state.rest,
        restStartedBySetId: state.restStartedBySetId,
        // A running set stopwatch survives a cold start.
        setTimerStartedAt: state.setTimerStartedAt,
        setStartedAt: state.setStartedAt,
        setStartSupported: state.setStartSupported,
        // Persisted so edits made just before a cold exit are flushed on the
        // next launch. sessionRevision is deliberately transient.
        hasUnsavedChanges: state.hasUnsavedChanges,
        createdByLiveStart: state.createdByLiveStart,
        pendingCreate: state.pendingCreate,
        createAttempted: state.createAttempted,
        offlineBaseRevision: state.offlineBaseRevision,
        acknowledgedServerRevision: state.acknowledgedServerRevision,
        pendingWatchPostStampFinish: state.pendingWatchPostStampFinish,
        confirmedWatchStampHandoff: state.confirmedWatchStampHandoff,
        pendingSettledWatchStops: state.pendingSettledWatchStops,
        pendingAutosaveAttempts: state.pendingAutosaveAttempts,
        watchSaveConflictBaseRevision: state.watchSaveConflictBaseRevision,
        lastIssuedTempSetId: state.lastIssuedTempSetId,
        adoptedTempSetIds: state.adoptedTempSetIds,
        exerciseSwapGenerations: state.exerciseSwapGenerations,
        // Baseline and stamps survive a cold-start resume.
        prBaseline: state.prBaseline,
        prSetIds: state.prSetIds,
        formChecks: state.formChecks,
        resumedDurationMinutes: state.resumedDurationMinutes,
        // Placeholder sources survive a cold start: the plan can't be
        // recaptured (the create payload is gone), and lock-screen completes
        // may adopt before any card remounts to re-capture history.
        plannedSetValues: state.plannedSetValues,
        previousSessionSets: state.previousSessionSets,
        earlierSessionSets: state.earlierSessionSets,
        exerciseConfigs: state.exerciseConfigs,
        coachingSignals: state.coachingSignals,
        declinedAdaptive: state.declinedAdaptive,
        weightUnit: state.weightUnit,
        exerciseUnits: state.exerciseUnits,
        // The preset link feeds the finish prompt; survives a cold start.
        sourcePresetId: state.sourcePresetId,
        sourceServerConfigId: state.sourceServerConfigId,
        workoutFormat: state.workoutFormat,
        timeCapSeconds: state.timeCapSeconds,
        intervalPhases: state.intervalPhases,
        intervalPhaseIndex: state.intervalPhaseIndex,
        isIntervalPaused: state.isIntervalPaused,
        intervalPauseStartedAt: state.intervalPauseStartedAt,
        watchIntervalRevision: state.watchIntervalRevision,
        watchExcludedPauseMs: state.watchExcludedPauseMs,
        watchArmedAt: state.watchArmedAt,
        intervalRoundsCompleted: state.intervalRoundsCompleted,
        intervalRepsCompleted: state.intervalRepsCompleted,
        intervalStatus: state.intervalStatus,
        intervalScalingNotes: state.intervalScalingNotes,
        splitClockEnabled: state.splitClockEnabled,
        splitTransitions: state.splitTransitions,
        splitTargetSeconds: state.splitTargetSeconds,
        splitGpsRuns: state.splitGpsRuns,
      }),
      migrate: (persistedState, version) => {
        // v4 changed `completedSetIds` values from `true` to epoch-ms tap
        // timestamps; v5 switched client-added exercise entries from `temp-N`
        // string ids to real client uuids. A pre-v5 in-flight workout could
        // still hold a `temp-N` entry id, which the request schema rejects
        // (`id: uuid().optional()`) — its next autosave would 400 forever. The
        // persisted state only holds local progress for an in-flight workout
        // (the session itself lives on the server), so it is discarded rather
        // than migrated.
        if (version < 5) {
          return { ...initialData } as ActiveWorkoutState;
        }
        return persistedState as ActiveWorkoutState;
      },
      merge: (persisted, current) => {
        const merged = {
          ...current,
          ...(persisted as Partial<ActiveWorkoutState>),
        };
        // Normalize persisted weightUnit so an older stored value (e.g. "lb"
        // from before #4069) never produces NaN in weight-ramp / warm-up math.
        merged.weightUnit = workoutWeightUnit(merged.weightUnit);
        // If rehydration brings back a running rest whose deadline has
        // already passed, snap it to 'ready'. The OS notification either
        // already fired or will never fire — no haptic here because the merge
        // path runs on cold start and a phantom buzz would be confusing.
        const r = merged.rest;
        if (
          r &&
          r.state === 'resting' &&
          r.endsAt != null &&
          r.endsAt < Date.now()
        ) {
          merged.rest = { ...READY_REST };
        }
        const restActiveOnRestore =
          merged.rest?.state === 'resting' || merged.rest?.state === 'paused';
        if (
          !restActiveOnRestore ||
          typeof merged.restStartedBySetId !== 'string' ||
          merged.restStartedBySetId.length === 0 ||
          !merged.steps.some((step) => step.setId === merged.restStartedBySetId)
        ) {
          merged.restStartedBySetId = null;
        }
        const preHydrateRunKey = activeWorkoutRunKey(merged);
        const markerMatched =
          merged.pendingWatchPostStampFinish != null &&
          hasMatchingPendingPostStampFinish(merged);
        const confirmedStampMatched =
          merged.confirmedWatchStampHandoff != null &&
          hasMatchingConfirmedWatchStampHandoff(merged);
        if (merged.sessionId != null && !merged.runId) {
          merged.runId = nextWorkoutRunId(merged.startedAt ?? Date.now());
        }
        if (merged.pendingWatchPostStampFinish != null) {
          if (!markerMatched) {
            merged.pendingWatchPostStampFinish = null;
          } else if (
            merged.runId != null &&
            merged.pendingWatchPostStampFinish.runId == null
          ) {
            merged.pendingWatchPostStampFinish = {
              ...merged.pendingWatchPostStampFinish,
              runId: merged.runId,
            };
          }
        }
        if (merged.confirmedWatchStampHandoff != null) {
          if (!confirmedStampMatched) {
            merged.confirmedWatchStampHandoff = null;
          } else if (
            merged.runId != null &&
            merged.confirmedWatchStampHandoff.runId == null
          ) {
            merged.confirmedWatchStampHandoff = {
              ...merged.confirmedWatchStampHandoff,
              runId: merged.runId,
            };
          }
        }
        const hydratedRunKey = activeWorkoutRunKey(merged);
        if (Array.isArray(merged.pendingAutosaveAttempts)) {
          merged.pendingAutosaveAttempts = merged.pendingAutosaveAttempts
            .filter(
              (attempt) =>
                attempt != null &&
                typeof attempt === 'object' &&
                merged.sessionId != null &&
                attempt.sessionId === merged.sessionId &&
                (attempt.runKey === hydratedRunKey ||
                  (preHydrateRunKey != null &&
                    attempt.runKey === preHydrateRunKey))
            )
            .map((attempt) =>
              attempt.runKey !== hydratedRunKey
                ? { ...attempt, runKey: hydratedRunKey }
                : attempt
            );
        } else {
          merged.pendingAutosaveAttempts = [];
        }
        if (
          merged.sessionId == null ||
          merged.offlineBaseRevision == null ||
          typeof merged.watchSaveConflictBaseRevision !== 'number'
        ) {
          merged.watchSaveConflictBaseRevision = null;
        }
        merged.acknowledgedServerRevision =
          merged.sessionId != null
            ? validPositiveRevision(merged.acknowledgedServerRevision)
            : null;
        const persistedStops = (
          persisted as { pendingSettledWatchStops?: unknown } | null
        )?.pendingSettledWatchStops;
        const rawPendingStops: unknown[] = Array.isArray(persistedStops)
          ? persistedStops
          : [];
        const legacySingleStop = (
          persisted as { pendingSettledWatchStop?: unknown } | null
        )?.pendingSettledWatchStop;
        const combinedStops =
          legacySingleStop != null
            ? [...rawPendingStops, legacySingleStop]
            : rawPendingStops;
        const dedupedStops: PendingSettledWatchStop[] = [];
        const seenStopKeys = new Set<string>();
        for (const item of combinedStops) {
          if (
            item != null &&
            typeof item === 'object' &&
            typeof (item as PendingSettledWatchStop).ownerId === 'string' &&
            (item as PendingSettledWatchStop).ownerId.trim().length > 0 &&
            typeof (item as PendingSettledWatchStop).sessionId === 'string' &&
            (item as PendingSettledWatchStop).sessionId.trim().length > 0 &&
            typeof (item as PendingSettledWatchStop).stopOpId === 'string' &&
            (item as PendingSettledWatchStop).stopOpId.trim().length > 0
          ) {
            const valid = item as PendingSettledWatchStop;
            const key = JSON.stringify([
              valid.ownerId,
              valid.sessionId,
              valid.stopOpId,
            ]);
            if (!seenStopKeys.has(key)) {
              seenStopKeys.add(key);
              dedupedStops.push({
                ownerId: valid.ownerId,
                sessionId: valid.sessionId,
                stopOpId: valid.stopOpId,
              });
            }
          }
        }
        merged.pendingSettledWatchStops = dedupedStops;
        if (
          merged.adoptedTempSetIds == null ||
          typeof merged.adoptedTempSetIds !== 'object'
        ) {
          merged.adoptedTempSetIds = {};
        }
        const persistedSwapGens = (
          persisted as { exerciseSwapGenerations?: unknown } | null
        )?.exerciseSwapGenerations;
        const sanitizedSwapGens: Record<string, number> = {};
        if (
          merged.sessionId != null &&
          persistedSwapGens != null &&
          typeof persistedSwapGens === 'object' &&
          !Array.isArray(persistedSwapGens)
        ) {
          for (const [entryId, gen] of Object.entries(
            persistedSwapGens as Record<string, unknown>
          )) {
            if (typeof gen === 'number' && Number.isInteger(gen) && gen > 0) {
              sanitizedSwapGens[entryId] = gen;
            }
          }
        }
        merged.exerciseSwapGenerations = sanitizedSwapGens;
        if (merged.session != null) {
          merged.lastIssuedTempSetId = minTempSetIdInSession(
            merged.session,
            merged.lastIssuedTempSetId
          );
        }
        return merged;
      },
    }
  )
);

let restDeadlineTimerId: ReturnType<typeof setTimeout> | null = null;

/**
 * Keep exactly one JS timer pointed at the current rest deadline so the
 * resting → ready flip (notification cancel + haptic/sound cue) happens in the store,
 * independent of which screens are mounted. The callback re-checks live state:
 * a timer that fires early (clock drift) reschedules for the remainder instead
 * of stranding the rest in 'resting'.
 */
function syncRestDeadlineTimer(rest: Rest): void {
  if (restDeadlineTimerId != null) {
    clearTimeout(restDeadlineTimerId);
    restDeadlineTimerId = null;
  }
  const running = rest.state === 'resting' && rest.endsAt != null;
  // Keeps this timer firing off screen when the background chime is on.
  setRestKeepAlive(running);
  if (!running || rest.endsAt == null) return;
  restDeadlineTimerId = setTimeout(
    () => {
      restDeadlineTimerId = null;
      const current = useActiveWorkoutStore.getState().rest;
      if (current.state !== 'resting' || current.endsAt == null) return;
      if (Date.now() < current.endsAt) {
        syncRestDeadlineTimer(current);
        return;
      }
      useActiveWorkoutStore.getState().markRestReady();
    },
    Math.max(0, rest.endsAt - Date.now())
  );
}

// Every rest transition replaces the `rest` object, so a reference check is
// enough to keep the deadline timer in sync (including persist rehydration).
useActiveWorkoutStore.subscribe((state, prevState) => {
  if (state.rest !== prevState.rest) syncRestDeadlineTimer(state.rest);
});

// The rest notification's sound and the background keep-alive are decided
// when a rest is scheduled, from the rest-chime settings. Changing those
// mid-rest reschedules the running rest's notification for the time left, so
// it doesn't stay silent for a chime that will no longer play (or ding on top
// of one that now will). Replacing `rest` also re-runs the keep-alive via the
// deadline timer sync above.
useAppPreferencesStore.subscribe((prefs, prevPrefs) => {
  if (
    prefs.restChimeThroughSilent === prevPrefs.restChimeThroughSilent &&
    prefs.restTimerSoundEnabled === prevPrefs.restTimerSoundEnabled
  ) {
    return;
  }
  const state = useActiveWorkoutStore.getState();
  const { rest } = state;
  if (rest.state !== 'resting' || rest.endsAt == null) return;
  const remainingMs = rest.endsAt - Date.now();
  if (remainingMs <= 0) return;
  cancelCurrentRestNotification(rest);
  const token = ++restInstanceCounter;
  useActiveWorkoutStore.setState({
    rest: { ...rest, scheduledNotificationId: null, instanceToken: token },
  });
  scheduleActiveSetRestNotification(
    state,
    Math.max(1, Math.ceil(remainingMs / 1000)),
    token
  );
});

// JS timers pause while the app is backgrounded; re-sync on foreground return
// so an expired rest flips promptly even if the queued timer lags.
AppState.addEventListener('change', (status) => {
  if (status === 'active') {
    syncRestDeadlineTimer(useActiveWorkoutStore.getState().rest);
  }
});

let notificationActionsSubscription: ReturnType<
  typeof addNotificationResponseListener
> | null = null;

/**
 * Wires the rest notification's "Complete Set" action to the store. The press
 * is handled in the background — the app does not open — and the pressed
 * notification is dismissed explicitly because Android leaves it in the tray
 * after an action press. Called once from App startup; re-runs are no-ops.
 */
export function initWorkoutNotificationActions(): void {
  if (notificationActionsSubscription != null) return;
  notificationActionsSubscription = addNotificationResponseListener(
    (response) => {
      if (response.actionIdentifier !== COMPLETE_SET_ACTION) return;
      const completed = useActiveWorkoutStore
        .getState()
        .completeActiveSetIfReady();
      void addLog(
        `[WorkoutNotificationAction] complete-set handled=${completed}`,
        'DEBUG'
      );
      void dismissDeliveredNotification(
        response.notification.request.identifier
      );
    }
  );
}

/**
 * Waits for in-flight active-workout AsyncStorage persistence to commit, and
 * optionally re-writes the current partialized snapshot when a prior write
 * failed (`retryIfDirty`, default `true`). Returns `true` only once the latest
 * state is durably committed to AsyncStorage.
 */
export async function persistActiveWorkoutStoreNow(options?: {
  retryIfDirty?: boolean;
}): Promise<boolean> {
  const retryIfDirty = options?.retryIfDirty ?? true;
  while (inFlightPersistCount > 0) {
    await activeWorkoutPersistChain;
  }
  if (!activeWorkoutPersistDirty && lastActiveWorkoutPersistSucceeded) {
    return true;
  }
  if (!retryIfDirty) {
    return lastActiveWorkoutPersistSucceeded;
  }
  const persistOptions = useActiveWorkoutStore.persist.getOptions();
  const state = useActiveWorkoutStore.getState();
  const partialized = persistOptions.partialize
    ? persistOptions.partialize(state)
    : state;
  const payload = JSON.stringify({
    state: partialized,
    version: persistOptions.version ?? 5,
  });
  await serializedActiveWorkoutStorage.setItem(STORAGE_KEY, payload);
  while (inFlightPersistCount > 0) {
    await activeWorkoutPersistChain;
  }
  return lastActiveWorkoutPersistSucceeded;
}

/**
 * Test-only helper — resets store state to initial data while preserving
 * action references, and clears the persisted AsyncStorage entry.
 */
export function __resetActiveWorkoutStoreForTests(): void {
  restInstanceCounter = 0;
  workoutRunCounter = 0;
  discardedWorkoutIds.clear();
  endedWorkoutRunOutcomes.clear();
  pinnedWorkoutRunOutcomeCounts.clear();
  lastActiveWorkoutPersistSucceeded = true;
  activeWorkoutPersistDirty = false;
  notificationActionsSubscription?.remove();
  notificationActionsSubscription = null;
  useActiveWorkoutStore.setState({ ...initialData });
  void AsyncStorage.removeItem(STORAGE_KEY);
}
