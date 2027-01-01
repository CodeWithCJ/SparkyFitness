import { easeStartExercises } from './useTrainingBreaks';
import { useCallback, useRef, useState } from 'react';
import { featureOnState } from '../utils/featureOnState';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Alert } from 'react-native';
import Toast from 'react-native-toast-message';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  plateMachineFor,
  type AppliedSessionChange,
  type CreatePresetSessionRequest,
  type ExerciseEquipmentLink,
  type FeatureChoicesResponse,
  type GetExerciseEquipmentLinksResponse,
  type GetPlateInventoryResponse,
  type GymMachineResponse,
  type PlateLoadedMachineFields,
  type PresetSessionExerciseRequest,
  type PresetSessionResponse,
  type WorkoutFormat,
} from '@workspace/shared';
import { createWorkout } from '../services/api/exerciseApi';
import { fetchPlateInventory } from '../services/api/plateInventoryApi';
import { fetchGymMachines } from '../services/api/gymMachinesApi';
import { fetchExerciseEquipmentLinks } from '../services/api/exerciseEquipmentLinkApi';
import { fetchPreferences } from '../services/api/preferencesApi';
import { ApiError } from '../services/api/errors';
import { invalidateExerciseCache } from './invalidateExerciseCache';
import { accountGeneration } from '../offline/accountGeneration';
import { isServerKnownUnreachable } from '../offline/connection';
import { buildOfflineStartSession } from '../offline/startOffline';
import type {
  ActiveWorkoutRunKey,
  PendingSessionCreate,
} from '../stores/activeWorkoutStore';
import { isSplitClockOn, splitOriginMs } from '../utils/splitClock';
import { newUuid } from '../utils/ids';
import { serverMayBeDown } from '../utils/serverErrors';
import { withTimeout } from '../utils/concurrency';
import { flushActiveWorkoutBeforeClear } from './useActiveWorkoutAutosave';
import {
  exerciseEquipmentLinksQueryKey,
  gymMachinesQueryKey,
  plateInventoryQueryKey,
  preferencesQueryKey,
  serverConnectionQueryKey,
  featureChoicesQueryKey,
} from './queryKeys';
import { queryClient } from './queryClient';
import {
  buildWatchPlateConfig,
  watchEquipmentLabel,
} from '../utils/watchPlates';
import { defaultWorkoutName } from './useWorkoutForm';
import {
  activeWorkoutRunKey,
  pinWorkoutRunOutcome,
  syncWatchIntervalTiming,
  unpinWorkoutRunOutcome,
  useActiveWorkoutStore,
  wasWorkoutRunDiscarded,
} from '../stores/activeWorkoutStore';
import {
  getDefaultRestSec,
  useAppPreferencesStore,
} from '../stores/appPreferencesStore';
import { resolveWatchSetTargets } from './useWatchSetTargetsSync';
import WatchConnectivity, {
  type WatchWorkoutStartPayload,
} from '../../modules/watch-connectivity';
import {
  finiteNumberOr,
  finiteNumberOrNull,
  isWatchPairedForSend,
} from '../utils/watchPayload';
import {
  ensureNotificationPermission,
  maybePromptForExactAlarmPermission,
} from '../services/notifications';
import { getActiveServerConfig, type ServerConfig } from '../services/storage';
import { getTodayDate } from '../utils/dateUtils';
import { watchDemoFields } from '../utils/watchExerciseImages';
import {
  expandTimedFormatSets,
  inventoryConfigFrom,
  isBodyweightModality,
  watchCanCount,
  withWarmupScaling as withSharedWarmupScaling,
  workoutWeightUnit,
} from '@workspace/shared';
import {
  extractPlannedSetValues,
  isDurationModality,
  isSideSwitchAfter,
  isWeightDistanceModality,
  isWeightDurationModality,
  resolveSnapshotModality,
  stripPlannedSetValues,
} from '../utils/workoutSession';
import type { LiveExerciseConfig } from '../utils/workoutSession';
import { getSupersetRuns } from '../utils/workoutSupersets';
import type { RootStackParamList } from '../types/navigation';

/**
 * Creates the session for a start. A server from before client-made session
 * ids refuses the `id` field (its schema is strict), so a 400 is retried
 * once without it; the server then assigns the id as it always did.
 */
async function createSessionForStart(
  body: CreatePresetSessionRequest,
  serverConfig?: ServerConfig
): Promise<PresetSessionResponse> {
  // A server that answers slowly or not at all should not keep the person
  // waiting: past this the workout starts on the phone instead, and a create
  // that arrives late is harmless because it carries the same session id.
  const options = {
    timeoutMs: START_CREATE_TIMEOUT_MS,
    ...(serverConfig ? { serverConfig } : {}),
  };
  try {
    return await createWorkout(body, options);
  } catch (error) {
    if (!(error instanceof ApiError) || error.statusCode !== 400) throw error;
    const { id: _clientId, ...withoutId } = body;
    return createWorkout(withoutId, options);
  }
}

/** Identifies the active live run so a start that awaited I/O cannot
 * overwrite another run that became live meanwhile. */
function liveRunIdentity(): string {
  const state = useActiveWorkoutStore.getState();
  return `${state.sessionId ?? ''}|${String(activeWorkoutRunKey(state) ?? '')}`;
}

/** How long a live start waits for the server before starting offline. */
const START_CREATE_TIMEOUT_MS = 5_000;

/** One start at a time, across screens and the watch. */
let liveWorkoutStartInFlight = false;

/** Tests only. A failed start can leave the shared lock set. */
export function __resetLiveWorkoutStartForTests(): void {
  liveWorkoutStartInFlight = false;
  clearPendingWatchArm();
  clearPendingCompensatingStops();
  inFlightArmsBySession.clear();
  lastCompensatingStopMsBySession.clear();
  lastAcceptedWatchStart = null;
}

export { syncWatchIntervalTiming } from '../stores/activeWorkoutStore';

export type StartLiveWorkoutNavigation = Pick<
  NativeStackNavigationProp<RootStackParamList>,
  'replace' | 'isFocused' | 'navigate'
>;

export interface StartLiveWorkoutArgs {
  /** Session name; defaults to the form path's dated name ("Workout - Jul 6"). */
  name?: string;
  exercises: PresetSessionExerciseRequest[];
  /**
   * Preset progression/ramp settings, positional with `exercises`. The server
   * session doesn't store them, so the live store keeps them client-side.
   */
  exerciseConfigs?: LiveExerciseConfig[];
  /**
   * Preset the exercises came from. Recorded in the store (with the active
   * server config id, since preset ids collide across servers) so the finish
   * flow can offer to update the preset. Omit for empty starts.
   */
  sourcePresetId?: number;
  /** Accepted suggested changes to the preset; see `sessionChanges` in the store. */
  sessionChanges?: AppliedSessionChange[];
  /** Plan assignment id if starting from a workout plan session. */
  workoutPlanAssignmentId?: number;
  /** The preset's description, kept on a workout started offline. */
  presetDescription?: string | null;
  workoutFormat?: WorkoutFormat;
  timeCapSeconds?: number | null;
}

/** The saved plate inventory in the query cache; null until one loads. */
function cachedPlateInventory() {
  return (
    queryClient.getQueryData<GetPlateInventoryResponse>(plateInventoryQueryKey)
      ?.inventory ?? null
  );
}

/** How long a start waits for the plates, machines and links before going on. */
const PLATE_EQUIPMENT_START_WAIT_MS = 2_000;

/**
 * The saved plate inventory for a live start, read when the cache has none
 * yet or it was marked stale. A barbell exercise's warm-ups are floored at
 * the bar fixed into its live config at start (and "Update preset?" saves
 * them against it), so it must be the person's own bar, not the standard set
 * a cold cache gives. `fetchPlateInventory` falls back to the phone's offline
 * copy. With nothing cached yet the start waits for the read, as it always
 * did (the request has its own timeout), so a slow answer still gives the
 * person's own bar. A refresh of a cached copy is bounded like the links': a
 * read that fails or is too slow keeps the copy already cached (the cache is
 * cleared on an account change, so it is this account's); null when there is
 * none, and the standard set applies.
 */
async function loadPlateInventoryForStart() {
  const hasCachedCopy =
    queryClient.getQueryData(plateInventoryQueryKey) !== undefined;
  try {
    // fetchQuery, not ensureQueryData, as for the links: a save marks the
    // inventory stale while no screen watches it, and a bar remembered since
    // must be found in it.
    const read = queryClient.fetchQuery({
      queryKey: plateInventoryQueryKey,
      queryFn: fetchPlateInventory,
    });
    const response = hasCachedCopy
      ? await withTimeout(
          read,
          PLATE_EQUIPMENT_START_WAIT_MS,
          'Plate inventory for start'
        )
      : await read;
    return response.inventory ?? null;
  } catch {
    return cachedPlateInventory();
  }
}

/**
 * Reads the gym machines and the exercise equipment links into the cache when
 * it has none yet or they were marked stale, so the watch plan (`watchPlateFields`) and the warm-up bar
 * find the bar or plate-loaded machine linked to an exercise on a cold start
 * too. The wait is bounded, so a slow or unreachable server never holds the
 * start up: the reads go on, and `useWatchPlanSync` sends the plan again when
 * they land. A failure leaves the cache as it is.
 */
async function loadPlateEquipmentForStart(): Promise<void> {
  try {
    await withTimeout(
      // fetchQuery, not ensureQueryData: an edit marks these stale while no
      // screen watches them, and the start must not use the old link.
      Promise.all([
        queryClient.fetchQuery({
          queryKey: [...gymMachinesQueryKey],
          queryFn: fetchGymMachines,
        }),
        queryClient.fetchQuery({
          queryKey: [...exerciseEquipmentLinksQueryKey],
          queryFn: fetchExerciseEquipmentLinks,
        }),
      ]),
      PLATE_EQUIPMENT_START_WAIT_MS,
      'Plate equipment for start'
    );
  } catch {
    // The preset's machine still applies; a linked bar or machine is missed
    // until the reads arrive.
  }
}

/** An exercise's equipment link from the query cache, or null. */
function cachedEquipmentLink(
  exerciseId: string | null | undefined
): ExerciseEquipmentLink | null {
  if (!exerciseId) return null;
  return (
    queryClient
      .getQueryData<GetExerciseEquipmentLinksResponse>([
        ...exerciseEquipmentLinksQueryKey,
      ])
      ?.links.find((link) => link.exercise_id === exerciseId) ?? null
  );
}

/** The display unit for an account's `default_weight_unit` (kg until known). */
function weightUnitOf(
  preferences: { default_weight_unit?: string | null } | null | undefined
): 'kg' | 'lbs' {
  return workoutWeightUnit(preferences?.default_weight_unit);
}

/** The account's weight unit from the cached preferences (kg until known). */
function cachedWeightUnit(): 'kg' | 'lbs' {
  return weightUnitOf(
    queryClient.getQueryData<{ default_weight_unit?: string }>(
      preferencesQueryKey
    )
  );
}

/**
 * The account's weight unit for a live start, read when the cache has none
 * yet (as `loadPlateInventoryForStart` reads the inventory). Each exercise's
 * warm-up step is fixed into its live config at start in this unit, so a
 * start before any screen has loaded preferences (from the watch, say) must
 * not take the kg step for a lifter who uses pounds. `fetchPreferences` falls
 * back to the phone's offline copy; kg when they cannot be read at all.
 */
async function loadWeightUnitForStart(): Promise<'kg' | 'lbs'> {
  try {
    return weightUnitOf(
      await queryClient.ensureQueryData({
        queryKey: preferencesQueryKey,
        queryFn: fetchPreferences,
      })
    );
  } catch {
    return cachedWeightUnit();
  }
}

/**
 * Each exercise's live config with how its planned warm-ups follow the
 * working weight (#3835): the lifter's warm-up rounding step and, for a
 * barbell exercise, the bar from `stored` (the standard set when none is
 * saved). Positional with `session.exercises`.
 */
function withWarmupScaling(
  configs: LiveExerciseConfig[] | undefined,
  session: PresetSessionResponse,
  stored: GetPlateInventoryResponse['inventory'],
  unit: 'kg' | 'lbs'
): LiveExerciseConfig[] | undefined {
  return withSharedWarmupScaling(
    configs,
    session.exercises.map((exercise) => exercise.exercise_snapshot?.equipment),
    useAppPreferencesStore.getState(),
    inventoryConfigFrom(stored, unit),
    unit,
    session.exercises.map((exercise) =>
      cachedEquipmentLink(exercise.exercise_id)
    )
  );
}

/**
 * The equipment line and, for a bar exercise, the plate data the watch's
 * Plates tile needs. The plate inventory comes from the query cache (the
 * standard set when none is saved or loaded yet); `useWatchPlanSync` resends
 * the plan when it arrives.
 */
function watchPlateFields(
  equipment: readonly string[] | null | undefined,
  machine: PlateLoadedMachineFields | null | undefined,
  exerciseId: string | null | undefined
) {
  const label = watchEquipmentLabel(equipment);
  const link = cachedEquipmentLink(exerciseId);
  // The watch's plate maths knows bars only, so a plate-loaded machine's
  // exercise gets no plates there rather than a wrong split. A link to a
  // machine the cached list does not hold (not read yet, or added since)
  // counts as one, since only plate-loaded machines are linked; a known
  // machine no longer plate loaded follows the bar rules.
  const machines = queryClient.getQueryData<GymMachineResponse[]>([
    ...gymMachinesQueryKey,
  ]);
  const linkedMachineId = link?.gym_machine_id;
  const onMachine =
    plateMachineFor(machine, link, machines) != null ||
    (linkedMachineId != null &&
      !machines?.some((known) => known.id === linkedMachineId));
  const plates = onMachine
    ? undefined
    : buildWatchPlateConfig(
        equipment,
        cachedPlateInventory(),
        cachedWeightUnit(),
        link
      );
  return {
    ...(label ? { equipment: label } : {}),
    ...(plates ? { plates } : {}),
  };
}

/** Read from the cache, as this builds plans outside React. Off by default. */
function isRepCountingOn(): boolean {
  const response = queryClient.getQueryData<FeatureChoicesResponse | null>(
    featureChoicesQueryKey
  );
  return featureOnState('repCounting', response) === 'on';
}

/** True when a watch within reach will suggest this exercise's reps. */
export function watchWillCount(exerciseName: string): boolean {
  return (
    isRepCountingOn() &&
    watchCanCount(exerciseName) &&
    WatchConnectivity?.isReachable?.() === true
  );
}

/**
 * Builds the plan a paired Apple Watch's Workout tab is armed with, from the
 * session and derived state `startWorkout` just committed to the store —
 * read back rather than recomputed so the watch's targets and rest agree
 * with whatever the phone's own active-workout screen would show for the
 * same session.
 */
export function buildWatchWorkoutStartPayload(
  session: PresetSessionResponse,
  t: TFunction,
  armedAtMs: number
): WatchWorkoutStartPayload {
  const state = useActiveWorkoutStore.getState();
  const { steps, workoutFormat, timeCapSeconds, startedAt, intervalPhases } =
    state;
  const targets = resolveWatchSetTargets(session, state);
  const restSecBySetId = new Map(
    steps.map((step) => [step.setId, step.restSec])
  );
  const finitePhaseEnds = intervalPhases
    .map((phase) => phase.endsAt)
    .filter(Number.isFinite);
  const safeTimeCapSeconds = finiteNumberOrNull(timeCapSeconds);
  const capEndsAtMs =
    safeTimeCapSeconds != null && finitePhaseEnds.length > 0
      ? Math.max(...finitePhaseEnds)
      : null;
  const repCounting = isRepCountingOn();
  // Timed part by part: the clock runs through, so the watch must not rest.
  const splitClock = isSplitClockOn(state);
  const splitOrigin = splitClock ? splitOriginMs(state) : null;
  const supersetRunByEntryId = new Map<string, number>();
  getSupersetRuns(session.exercises).forEach((run, index) => {
    for (const entryId of run.entryIds) {
      supersetRunByEntryId.set(entryId, index);
    }
  });

  const pausedAtMs =
    state.isIntervalPaused &&
    state.intervalPauseStartedAt != null &&
    Number.isFinite(state.intervalPauseStartedAt)
      ? state.intervalPauseStartedAt
      : null;

  return {
    sessionId: session.id,
    workoutName: session.name,
    exercises: session.exercises.map((exercise) => ({
      exerciseEntryId: exercise.id,
      ...(exercise.exercise_id ? { exerciseId: exercise.exercise_id } : {}),
      name:
        exercise.exercise_snapshot?.name ??
        t('workout.exercise', { defaultValue: 'Exercise' }),
      supersetRun: supersetRunByEntryId.get(exercise.id) ?? null,
      bodyweight: isBodyweightModality(
        resolveSnapshotModality(exercise.exercise_snapshot)
      ),
      ...watchPlateFields(
        exercise.exercise_snapshot?.equipment,
        state.exerciseConfigs[String(exercise.id)]?.machine,
        exercise.exercise_id
      ),
      ...watchDemoFields(exercise.exercise_snapshot),
      // Side controls are only useful on a one-sided exercise, or one that
      // already has a side set so it can still be changed.
      ...(exercise.exercise_snapshot?.load_convention === 'per_side' ||
      exercise.sets.some((set) => set.side)
        ? { perSide: true }
        : {}),
      // The wrist offers a count only for moves where the arm does the work.
      ...(repCounting && watchCanCount(exercise.exercise_snapshot?.name ?? '')
        ? { countReps: true }
        : {}),
      sets: exercise.sets.map((set, setIndex) => {
        const setId = String(set.id);
        const target = targets.get(setId);
        // The other side of this set's pair. The watch skips the rest only
        // when that is the set it moves on to (see `RestRule`).
        const sideSwitchSetId = isSideSwitchAfter(exercise.sets, setIndex)
          ? String(exercise.sets[setIndex + 1].id)
          : null;
        const modality = resolveSnapshotModality(exercise.exercise_snapshot);
        const timed =
          isDurationModality(modality) || isWeightDurationModality(modality);
        const carry = isWeightDistanceModality(modality);
        return {
          setId,
          targetReps: finiteNumberOrNull(target?.reps),
          targetWeightKg: finiteNumberOrNull(target?.weightKg),
          targetDurationSec: finiteNumberOrNull(target?.durationSec),
          previousDurationSec: finiteNumberOrNull(target?.previousDurationSec),
          ...(timed ? { timed: true } : {}),
          ...(carry ? { carry: true } : {}),
          ...(isWeightDurationModality(modality) ? { weighted: true } : {}),
          targetDistanceKm: finiteNumberOrNull(target?.distanceKm),
          restSeconds: splitClock
            ? 0
            : finiteNumberOr(restSecBySetId.get(setId), 0),
          // No rest between the two sides of a pair; the full rest follows the
          // second side.
          restAfterSeconds: splitClock
            ? 0
            : finiteNumberOr(
                set.rest_time,
                finiteNumberOr(getDefaultRestSec(), 0)
              ),
          sideSwitchSetId,
          setType: set.set_type ?? null,
          side: set.side ?? null,
        };
      }),
    })),
    setOrder: steps.map((step) => step.setId),
    workoutFormat,
    timeCapSeconds: safeTimeCapSeconds,
    ...(splitClock ? { splitClock: true } : {}),
    ...(splitOrigin != null
      ? { splitStartedAt: new Date(splitOrigin).toISOString() }
      : {}),
    startedAt:
      startedAt != null && Number.isFinite(startedAt)
        ? new Date(startedAt).toISOString()
        : null,
    armedAt: new Date(finiteNumberOr(armedAtMs, Date.now())).toISOString(),
    capEndsAt: capEndsAtMs != null ? new Date(capEndsAtMs).toISOString() : null,
    ...(state.sourcePresetId != null ? { fromPreset: true } : {}),
    ...(pausedAtMs != null
      ? { pausedAt: new Date(pausedAtMs).toISOString() }
      : {}),
    watchAddEntryId: true,
  };
}

const WATCH_ARM_RETRY_DELAYS_MS = [1_500, 4_000, 10_000, 20_000] as const;

type PendingWatchArm = {
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
  t: TFunction;
  inFlight: boolean;
  retryQueued: boolean;
  retryAttempt: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
  triggerAttempt: () => void;
  cleanup: () => void;
};

let pendingWatchArm: PendingWatchArm | null = null;

/**
 * Snapshot of the most recent accepted `startWorkout` payload so
 * `useWatchPlanSync` can diff against what the watch actually received when
 * structural edits occur while the native start Promise is in flight.
 */
let lastAcceptedWatchStart: {
  runKey: ActiveWorkoutRunKey;
  armedAt: number;
  payload: WatchWorkoutStartPayload;
} | null = null;

export function getAcceptedWatchStartPayload(
  runKey: ActiveWorkoutRunKey,
  armedAt: number
): WatchWorkoutStartPayload | null {
  return lastAcceptedWatchStart?.runKey === runKey &&
    lastAcceptedWatchStart.armedAt === armedAt
    ? lastAcceptedWatchStart.payload
    : null;
}

/**
 * In-flight native `startWorkout` promises grouped by diary session id so a
 * replacement run for the same session waits for an older run's start (and any
 * compensating stop) to settle before arming.
 */
const inFlightArmsBySession = new Map<string, Set<symbol>>();

/**
 * Highest compensating `stoppedAt` timestamp accepted by native `stopWorkout`
 * per diary session id, so a replacement run's `armedAt` is always strictly
 * later than the superseded run's stop.
 */
const lastCompensatingStopMsBySession = new Map<string, number>();

type PendingCompensatingStop = {
  sessionId: string;
  stoppedAtMs: number;
  discarded: boolean;
  inFlight: boolean;
  needsResend: boolean;
  retryAttempt: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
  retryNow: () => void;
  cleanup: () => void;
};

const pendingCompensatingStops = new Map<string, PendingCompensatingStop>();

function addInFlightArm(sessionId: string, token: symbol): void {
  let set = inFlightArmsBySession.get(sessionId);
  if (!set) {
    set = new Set<symbol>();
    inFlightArmsBySession.set(sessionId, set);
  }
  set.add(token);
}

function removeInFlightArm(sessionId: string, token: symbol): void {
  const set = inFlightArmsBySession.get(sessionId);
  if (!set) return;
  set.delete(token);
  if (set.size === 0) {
    inFlightArmsBySession.delete(sessionId);
  }
}

function hasBlockingLifecycleForSession(sessionId: string): boolean {
  return (
    (inFlightArmsBySession.get(sessionId)?.size ?? 0) > 0 ||
    pendingCompensatingStops.has(sessionId)
  );
}

function resumePendingArmIfUnblocked(sessionId: string): void {
  if (
    pendingWatchArm != null &&
    pendingWatchArm.sessionId === sessionId &&
    !hasBlockingLifecycleForSession(sessionId)
  ) {
    pendingWatchArm.triggerAttempt();
  }
}

function recordAcceptedCompensatingStop(
  sessionId: string,
  stoppedAtMs: number
): void {
  const prev = lastCompensatingStopMsBySession.get(sessionId) ?? 0;
  lastCompensatingStopMsBySession.set(sessionId, Math.max(prev, stoppedAtMs));
}

function clearPendingCompensatingStop(sessionId: string): void {
  const existing = pendingCompensatingStops.get(sessionId);
  if (!existing) return;
  pendingCompensatingStops.delete(sessionId);
  existing.cleanup();
}

function clearPendingCompensatingStops(): void {
  for (const sessionId of Array.from(pendingCompensatingStops.keys())) {
    clearPendingCompensatingStop(sessionId);
  }
}

function dispatchCompensatingWatchStop(
  sessionId: string,
  stoppedAtMs: number,
  discarded: boolean
): void {
  if (
    !WatchConnectivity ||
    typeof WatchConnectivity.stopWorkout !== 'function'
  ) {
    resumePendingArmIfUnblocked(sessionId);
    return;
  }

  const existing = pendingCompensatingStops.get(sessionId);
  if (existing) {
    existing.stoppedAtMs = Math.max(existing.stoppedAtMs, stoppedAtMs);
    existing.discarded = existing.discarded || discarded;
    if (existing.inFlight) {
      existing.needsResend = true;
    } else {
      existing.retryNow();
    }
    return;
  }

  let reachSub: { remove?: () => void } | null = null;
  const entry: PendingCompensatingStop = {
    sessionId,
    stoppedAtMs,
    discarded,
    inFlight: false,
    needsResend: false,
    retryAttempt: 0,
    retryTimer: null,
    retryNow: () => {
      entry.retryAttempt = 0;
      tryFlush();
    },
    cleanup: () => {
      if (entry.retryTimer != null) {
        clearTimeout(entry.retryTimer);
        entry.retryTimer = null;
      }
      reachSub?.remove?.();
      reachSub = null;
    },
  };
  pendingCompensatingStops.set(sessionId, entry);

  const clearRetryTimer = (): void => {
    if (entry.retryTimer != null) {
      clearTimeout(entry.retryTimer);
      entry.retryTimer = null;
    }
  };

  const scheduleRetry = (): void => {
    if (pendingCompensatingStops.get(sessionId) !== entry) return;
    if (!isWatchPairedForSend()) return;
    if (entry.retryTimer != null) return;
    const delayIndex = Math.min(
      entry.retryAttempt,
      WATCH_ARM_RETRY_DELAYS_MS.length - 1
    );
    const delayMs = WATCH_ARM_RETRY_DELAYS_MS[delayIndex];
    entry.retryAttempt += 1;
    entry.retryTimer = setTimeout(() => {
      entry.retryTimer = null;
      tryFlush();
    }, delayMs);
  };

  const onAccepted = (sentStoppedAtMs: number): void => {
    if (pendingCompensatingStops.get(sessionId) !== entry) return;
    recordAcceptedCompensatingStop(sessionId, sentStoppedAtMs);
    if (entry.needsResend) {
      entry.needsResend = false;
      entry.retryAttempt = 0;
      tryFlush();
      return;
    }
    clearPendingCompensatingStop(sessionId);
    resumePendingArmIfUnblocked(sessionId);
  };

  const tryFlush = (): void => {
    if (pendingCompensatingStops.get(sessionId) !== entry) return;
    if (entry.inFlight) return;
    if (
      !WatchConnectivity ||
      typeof WatchConnectivity.stopWorkout !== 'function'
    ) {
      clearPendingCompensatingStop(sessionId);
      resumePendingArmIfUnblocked(sessionId);
      return;
    }
    if (!isWatchPairedForSend()) {
      clearRetryTimer();
      if (typeof WatchConnectivity.addListener !== 'function') {
        clearPendingCompensatingStop(sessionId);
        resumePendingArmIfUnblocked(sessionId);
      }
      return;
    }
    clearRetryTimer();
    entry.inFlight = true;
    const sentStoppedAtMs = entry.stoppedAtMs;
    const sentDiscarded = entry.discarded;
    let res: unknown;
    try {
      res = WatchConnectivity.stopWorkout(
        sessionId,
        new Date(sentStoppedAtMs).toISOString(),
        sentDiscarded
      );
    } catch {
      entry.inFlight = false;
      if (pendingCompensatingStops.get(sessionId) === entry) {
        scheduleRetry();
      }
      return;
    }
    if (
      res != null &&
      typeof (res as PromiseLike<unknown>).then === 'function'
    ) {
      void Promise.resolve(res).then(
        (accepted) => {
          entry.inFlight = false;
          if (pendingCompensatingStops.get(sessionId) !== entry) return;
          if (accepted === false) {
            if (entry.needsResend) {
              entry.needsResend = false;
              tryFlush();
            } else {
              scheduleRetry();
            }
            return;
          }
          onAccepted(sentStoppedAtMs);
        },
        () => {
          entry.inFlight = false;
          if (pendingCompensatingStops.get(sessionId) !== entry) return;
          if (entry.needsResend) {
            entry.needsResend = false;
            tryFlush();
          } else {
            scheduleRetry();
          }
        }
      );
      return;
    }

    entry.inFlight = false;
    if (res === false) {
      scheduleRetry();
      return;
    }
    onAccepted(sentStoppedAtMs);
  };

  if (typeof WatchConnectivity.addListener === 'function') {
    reachSub = WatchConnectivity.addListener('onReachabilityChange', () => {
      entry.retryAttempt = 0;
      tryFlush();
    });
  }
  tryFlush();
}

function clearPendingWatchArm(): void {
  if (!pendingWatchArm) return;
  const current = pendingWatchArm;
  pendingWatchArm = null;
  current.cleanup();
}

function isSameUnarmedRun(
  state: ReturnType<typeof useActiveWorkoutStore.getState>,
  targetSessionId: string,
  targetRunKey: ActiveWorkoutRunKey
): boolean {
  const activeId = state.sessionId ?? state.session?.id ?? null;
  return (
    activeId === targetSessionId &&
    activeWorkoutRunKey(state) === targetRunKey &&
    state.session != null &&
    state.session.type === 'preset' &&
    state.watchArmedAt == null
  );
}

function finalizeWatchArm(
  targetSessionId: string,
  targetRunKey: ActiveWorkoutRunKey,
  armedAtMs: number,
  baseExcludedPauseMs: number,
  sentPayload: WatchWorkoutStartPayload
): void {
  const state = useActiveWorkoutStore.getState();
  if (!isSameUnarmedRun(state, targetSessionId, targetRunKey)) return;
  // After the start is accepted: this is what lets `useWatchSetTargetsSync`
  // send, stamped with this arm, so its first update follows the plan.
  // Subtract only the pause duration already baked into the start payload's
  // `capEndsAt`, preserving any pause that completed while arming was in flight.
  const currentExcludedPauseMs = Math.max(
    0,
    finiteNumberOr(state.watchExcludedPauseMs, 0)
  );
  const clampedBaseExcludedPauseMs = Math.max(
    0,
    finiteNumberOr(baseExcludedPauseMs, 0)
  );
  const remainingExcludedPauseMs = Math.max(
    0,
    currentExcludedPauseMs - clampedBaseExcludedPauseMs
  );
  const sentPreArmTiming = finiteNumberOr(state.watchIntervalRevision, 0) > 0;
  lastAcceptedWatchStart = {
    runKey: targetRunKey,
    armedAt: armedAtMs,
    payload: sentPayload,
  };
  useActiveWorkoutStore.setState({
    watchArmedAt: armedAtMs,
    watchExcludedPauseMs: remainingExcludedPauseMs,
  });
  // Sync interval pause state if the workout is currently paused, completed an
  // additional pause while native arming was in flight, or previously sent a
  // pre-arm pause offset that must be superseded now that `capEndsAt` includes it.
  if (
    state.isIntervalPaused &&
    state.intervalPauseStartedAt != null &&
    Number.isFinite(state.intervalPauseStartedAt)
  ) {
    syncWatchIntervalTiming({
      paused: true,
      pausedAtMs: state.intervalPauseStartedAt,
    });
  } else if (
    remainingExcludedPauseMs > 0 ||
    (sentPreArmTiming && clampedBaseExcludedPauseMs > 0)
  ) {
    syncWatchIntervalTiming({ paused: false, pauseDurationMs: 0 });
  }
}

/**
 * Arms a paired watch with whatever session is currently live in the store.
 * No-op off iOS / with no watch. Shared by the instant-start path and by
 * WorkoutDetail's "Start workout here", which used to skip this and leave
 * the watch on "Start a workout on your phone".
 */
export function armWatchForActiveSession(t: TFunction): void {
  if (!WatchConnectivity) {
    clearPendingWatchArm();
    return;
  }
  const supported =
    typeof WatchConnectivity.isSupported === 'function' &&
    WatchConnectivity.isSupported() === true;
  if (!supported) {
    clearPendingWatchArm();
    return;
  }
  const initialState = useActiveWorkoutStore.getState();
  const { sessionId, session } = initialState;
  if (session == null || session.type !== 'preset') {
    clearPendingWatchArm();
    return;
  }

  const targetSessionId = sessionId ?? session.id;
  const targetRunKey = activeWorkoutRunKey(initialState);
  if (
    pendingWatchArm != null &&
    pendingWatchArm.sessionId === targetSessionId &&
    pendingWatchArm.runKey === targetRunKey
  ) {
    pendingWatchArm.t = t;
    pendingWatchArm.retryAttempt = 0;
    if (pendingWatchArm.inFlight) {
      pendingWatchArm.retryQueued = true;
    } else if (pendingCompensatingStops.has(targetSessionId)) {
      pendingCompensatingStops.get(targetSessionId)?.retryNow();
    } else {
      pendingWatchArm.triggerAttempt();
    }
    return;
  }

  clearPendingWatchArm();
  const hasReachListener = typeof WatchConnectivity.addListener === 'function';
  if (
    !isWatchPairedForSend() &&
    !hasReachListener &&
    !hasBlockingLifecycleForSession(targetSessionId)
  ) {
    return;
  }

  let reachSub: { remove?: () => void } | null = null;
  let unsubStore: (() => void) | null = null;

  const clearRetryTimer = (): void => {
    if (entry.retryTimer != null) {
      clearTimeout(entry.retryTimer);
      entry.retryTimer = null;
    }
  };

  const scheduleBackoffRetry = (): void => {
    if (pendingWatchArm !== entry) return;
    if (!isWatchPairedForSend()) return;
    if (entry.retryTimer != null) return;
    const delayIndex = Math.min(
      entry.retryAttempt,
      WATCH_ARM_RETRY_DELAYS_MS.length - 1
    );
    const delayMs = WATCH_ARM_RETRY_DELAYS_MS[delayIndex];
    entry.retryAttempt += 1;
    entry.retryTimer = setTimeout(() => {
      entry.retryTimer = null;
      attemptArm();
    }, delayMs);
  };

  const attemptArm = (): void => {
    if (pendingWatchArm !== entry || !WatchConnectivity) return;
    const state = useActiveWorkoutStore.getState();
    if (
      !isSameUnarmedRun(state, targetSessionId, targetRunKey) ||
      !state.session
    ) {
      clearPendingWatchArm();
      return;
    }
    if (entry.inFlight) {
      entry.retryQueued = true;
      return;
    }
    if (hasBlockingLifecycleForSession(targetSessionId)) {
      clearRetryTimer();
      return;
    }
    if (!isWatchPairedForSend()) {
      clearRetryTimer();
      return;
    }
    clearRetryTimer();

    const lastStopMs =
      lastCompensatingStopMsBySession.get(targetSessionId) ?? 0;
    const armedAtMs = Math.max(Date.now(), lastStopMs + 1);
    const baseExcludedPauseMs = Math.max(
      0,
      finiteNumberOr(state.watchExcludedPauseMs, 0)
    );
    const payload = buildWatchWorkoutStartPayload(
      state.session,
      entry.t,
      armedAtMs
    );
    entry.inFlight = true;
    entry.retryQueued = false;
    const armToken = Symbol('watchArm');
    addInFlightArm(targetSessionId, armToken);
    pinWorkoutRunOutcome(targetRunKey);

    let result: unknown;
    try {
      result = WatchConnectivity.startWorkout(payload);
    } catch {
      removeInFlightArm(targetSessionId, armToken);
      unpinWorkoutRunOutcome(targetRunKey);
      entry.inFlight = false;
      if (pendingWatchArm === entry) {
        scheduleBackoffRetry();
      } else {
        resumePendingArmIfUnblocked(targetSessionId);
      }
      return;
    }
    if (
      result != null &&
      typeof (result as PromiseLike<unknown>).then === 'function'
    ) {
      void Promise.resolve(result).then(
        (accepted) => {
          removeInFlightArm(targetSessionId, armToken);
          const discarded = wasWorkoutRunDiscarded(targetRunKey);
          unpinWorkoutRunOutcome(targetRunKey);
          const liveState = useActiveWorkoutStore.getState();
          const sameActiveRun = isSameUnarmedRun(
            liveState,
            targetSessionId,
            targetRunKey
          );
          if (pendingWatchArm !== entry || !sameActiveRun) {
            if (pendingWatchArm === entry) {
              clearPendingWatchArm();
            }
            const liveSessionId =
              liveState.sessionId ?? liveState.session?.id ?? null;
            const liveRunKey = activeWorkoutRunKey(liveState);
            const stillThisRun =
              liveSessionId === targetSessionId && liveRunKey === targetRunKey;
            if (accepted !== false && !stillThisRun) {
              dispatchCompensatingWatchStop(
                targetSessionId,
                Math.max(Date.now(), armedAtMs + 1),
                discarded
              );
            } else {
              resumePendingArmIfUnblocked(targetSessionId);
            }
            return;
          }
          entry.inFlight = false;
          if (accepted === false) {
            if (entry.retryQueued) {
              entry.retryQueued = false;
              attemptArm();
            } else {
              scheduleBackoffRetry();
            }
            return;
          }
          clearPendingWatchArm();
          finalizeWatchArm(
            targetSessionId,
            targetRunKey,
            armedAtMs,
            baseExcludedPauseMs,
            payload
          );
        },
        () => {
          removeInFlightArm(targetSessionId, armToken);
          unpinWorkoutRunOutcome(targetRunKey);
          if (pendingWatchArm !== entry) {
            resumePendingArmIfUnblocked(targetSessionId);
            return;
          }
          entry.inFlight = false;
          if (entry.retryQueued) {
            entry.retryQueued = false;
            attemptArm();
          } else {
            scheduleBackoffRetry();
          }
        }
      );
      return;
    }

    removeInFlightArm(targetSessionId, armToken);
    const discarded = wasWorkoutRunDiscarded(targetRunKey);
    unpinWorkoutRunOutcome(targetRunKey);
    entry.inFlight = false;
    if (result === false) {
      scheduleBackoffRetry();
      return;
    }
    const liveState = useActiveWorkoutStore.getState();
    if (
      pendingWatchArm !== entry ||
      !isSameUnarmedRun(liveState, targetSessionId, targetRunKey)
    ) {
      if (pendingWatchArm === entry) {
        clearPendingWatchArm();
      }
      const liveSessionId =
        liveState.sessionId ?? liveState.session?.id ?? null;
      const liveRunKey = activeWorkoutRunKey(liveState);
      const stillThisRun =
        liveSessionId === targetSessionId && liveRunKey === targetRunKey;
      if (!stillThisRun) {
        dispatchCompensatingWatchStop(
          targetSessionId,
          Math.max(Date.now(), armedAtMs + 1),
          discarded
        );
      } else {
        resumePendingArmIfUnblocked(targetSessionId);
      }
      return;
    }
    clearPendingWatchArm();
    finalizeWatchArm(
      targetSessionId,
      targetRunKey,
      armedAtMs,
      baseExcludedPauseMs,
      payload
    );
  };

  const entry: PendingWatchArm = {
    sessionId: targetSessionId,
    runKey: targetRunKey,
    t,
    inFlight: false,
    retryQueued: false,
    retryAttempt: 0,
    retryTimer: null,
    triggerAttempt: attemptArm,
    cleanup: () => {
      if (entry.retryTimer != null) {
        clearTimeout(entry.retryTimer);
        entry.retryTimer = null;
      }
      reachSub?.remove?.();
      reachSub = null;
      unsubStore?.();
      unsubStore = null;
    },
  };
  pendingWatchArm = entry;

  unsubStore = useActiveWorkoutStore.subscribe((state) => {
    if (pendingWatchArm !== entry) return;
    if (!isSameUnarmedRun(state, targetSessionId, targetRunKey)) {
      clearPendingWatchArm();
    }
  });

  if (hasReachListener) {
    reachSub = WatchConnectivity.addListener('onReachabilityChange', () => {
      entry.retryAttempt = 0;
      attemptArm();
    });
  }

  if (pendingCompensatingStops.has(targetSessionId)) {
    pendingCompensatingStops.get(targetSessionId)?.retryNow();
  } else {
    attemptArm();
  }
}

/**
 * When another workout is already live, prompt before starting a new one:
 * go to the active workout screen, or clear it and start fresh (with a
 * best-effort save first, mirroring the HUD's Clear action). Returns true
 * when a workout was active — the prompt owns the flow and the caller must
 * bail out; false means no conflict and the caller may start directly.
 */
export function promptForActiveWorkoutConflict(
  queryClient: QueryClient,
  options: {
    /** "Go to Workout": open the ActiveWorkout screen, leaving the session live. */
    onGoToWorkout: () => void;
    /** "Clear & Start": runs after the flush and store clear. */
    onClearAndStart: () => void | Promise<void>;
  },
  t: TFunction
): boolean {
  if (useActiveWorkoutStore.getState().sessionId === null) return false;
  Alert.alert(
    t('liveWorkout.inProgressTitle', { defaultValue: 'Workout in progress' }),
    t('liveWorkout.inProgressMessage', {
      defaultValue:
        'You already have a workout in progress. Starting another clears it here. Any sets already saved stay in your diary.',
    }),
    [
      { text: t('common.cancel', { defaultValue: 'Cancel' }), style: 'cancel' },
      {
        text: t('liveWorkout.goToWorkout', { defaultValue: 'Go to Workout' }),
        onPress: options.onGoToWorkout,
      },
      {
        text: t('liveWorkout.clearAndStart', { defaultValue: 'Clear & Start' }),
        style: 'destructive',
        onPress: () => {
          void (async () => {
            await flushActiveWorkoutBeforeClear(queryClient);
            useActiveWorkoutStore.getState().clearWorkout();
            await options.onClearAndStart();
          })();
        },
      },
    ]
  );
  return true;
}

/**
 * Create a session server-side and enter the live ActiveWorkout screen.
 *
 * Shared by the instant preset start and the empty (first-exercise-first)
 * start. Owns the guard ordering: connection → no-other-workout → non-empty
 * payload → single-flight create → seed the store BEFORE navigating (the
 * ActiveWorkout screen auto-pops when entered without a session) → replace.
 * The single-flight lock is shared by every caller. A screen and the watch
 * each hold their own hook, and two of those could otherwise both create a
 * session while none is active yet.
 * The replace is skipped when the calling screen lost focus mid-create (a
 * replace dispatched from an unfocused route is an unhandled action); the
 * session and store are already live, so the HUD bar covers re-entry.
 */
export function useStartLiveWorkout(navigation: StartLiveWorkoutNavigation): {
  startLiveWorkout: (args: StartLiveWorkoutArgs) => Promise<void>;
  isStarting: boolean;
} {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const inFlightRef = useRef(false);
  const [isStarting, setIsStarting] = useState(false);

  // The actual create → seed store → navigate flow, run once the active-session
  // guard has cleared. Split out so the "Workout in progress" prompt can
  // clear the in-progress session and then call straight through.
  const runStart = useCallback(
    async ({
      name,
      exercises,
      exerciseConfigs,
      sourcePresetId,
      sessionChanges,
      workoutPlanAssignmentId,
      presetDescription,
      workoutFormat,
      timeCapSeconds,
    }: StartLiveWorkoutArgs) => {
      if (exercises.length === 0) {
        Toast.show({
          type: 'error',
          text1: t('liveWorkout.nothingToStart', {
            defaultValue: 'Nothing to start',
          }),
          text2: t('liveWorkout.noExercises', {
            defaultValue: 'This preset has no exercises.',
          }),
        });
        return;
      }
      if (inFlightRef.current || liveWorkoutStartInFlight) return;
      inFlightRef.current = true;
      liveWorkoutStartInFlight = true;
      setIsStarting(true);
      const startAccount = accountGeneration();
      const authorizedRun = liveRunIdentity();
      const assertStartStillValid = () => {
        if (accountGeneration() !== startAccount) {
          throw new Error('Account changed while starting workout');
        }
        if (liveRunIdentity() !== authorizedRun) {
          Toast.show({
            type: 'error',
            text1: t('liveWorkout.inProgressTitle', {
              defaultValue: 'Workout in progress',
            }),
            text2: t('liveWorkout.inProgressMessage', {
              defaultValue:
                'You already have a workout in progress. Starting another clears it here. Any sets already saved stay in your diary.',
            }),
          });
          throw new Error('Another live workout started');
        }
      };
      // Read alongside the create, and awaited before the live configs are
      // built from them (warm-up bar floor and step, #3835).
      const plateInventoryLoad = loadPlateInventoryForStart();
      const weightUnitLoad = loadWeightUnitForStart();
      const plateEquipmentLoad = loadPlateEquipmentForStart();

      const entryDate = getTodayDate();
      try {
        // Resolved before the create so a storage failure can't strand an
        // already-created session. Preset ids collide across servers, so the
        // link is only meaningful scoped to the active config. A null or
        // unreadable binding is refused while this start is still retryable.
        const serverConfig = await getActiveServerConfig().catch(() => null);
        if (serverConfig == null) {
          Toast.show({
            type: 'error',
            text1: t('exerciseMutations.errors.saveWorkout', {
              defaultValue: 'Failed to save workout',
            }),
            text2: t('common.tryAgain', {
              defaultValue: 'Please try again.',
            }),
          });
          throw new Error('Active server configuration unavailable');
        }
        assertStartStillValid();
        // Fewer sets of a saved workout on the way back from time off.
        const startExercises =
          sourcePresetId == null && workoutPlanAssignmentId == null
            ? exercises
            : await easeStartExercises(exercises, workoutFormat);
        assertStartStillValid();
        const resolvedExercises = expandTimedFormatSets(
          startExercises,
          workoutFormat,
          timeCapSeconds
        );

        // Hevy-style start: sets are created with empty weight/reps — the
        // plan renders as gray placeholders and is only recorded when a set
        // is completed or typed over. "Use planned values as placeholders"
        // is read once here, so the whole workout resolves one way even if
        // the setting changes mid-workout.
        const plannedSetValues = extractPlannedSetValues(resolvedExercises, {
          preferOverHistory:
            useAppPreferencesStore.getState().plannedValuesAsPlaceholders,
        });
        // The session id is made here, not by the server, so a workout
        // started with no connection keeps it once uploaded, and a create
        // that is sent twice cannot make two workouts (#1983).
        const sessionName = name ?? defaultWorkoutName(entryDate);
        const createBody: CreatePresetSessionRequest = {
          id: newUuid(),
          name: sessionName,
          entry_date: entryDate,
          source: 'sparky',
          exercises: stripPlannedSetValues(resolvedExercises),
          // Tags the created session to the preset (recentSessions stats
          // scoping, server-side) without changing how it's built — the
          // server keeps the client-supplied exercises verbatim when both
          // fields are present instead of substituting the preset's own.
          workout_preset_id: sourcePresetId,
          workoutPlanAssignmentId,
        };
        let session: PresetSessionResponse | null = null;
        let pendingCreate: PendingSessionCreate | undefined;
        let startedOffline = false;
        const serverReachable =
          queryClient.getQueryData(serverConnectionQueryKey) === true &&
          !isServerKnownUnreachable();
        if (serverReachable) {
          try {
            session = await createSessionForStart(createBody, serverConfig);
            invalidateExerciseCache(queryClient, entryDate);
          } catch (error) {
            if (!serverMayBeDown(error)) {
              Toast.show({
                type: 'error',
                text1: t('exerciseMutations.errors.saveWorkout', {
                  defaultValue: 'Failed to save workout',
                }),
                text2: t('common.tryAgain', {
                  defaultValue: 'Please try again.',
                }),
              });
              throw error;
            }
            // The server went away while starting: start on this phone.
          }
        }
        if (session == null) {
          const offline = await buildOfflineStartSession({
            id: createBody.id!,
            name: sessionName,
            entryDate,
            workoutPresetId: sourcePresetId ?? null,
            workoutPlanAssignmentId: workoutPlanAssignmentId ?? null,
            description: presetDescription ?? null,
            exercises: createBody.exercises ?? [],
          });
          if (!offline.ok) {
            Alert.alert(
              t('offline.notReadyTitle', {
                defaultValue: 'Not ready for offline workouts yet',
              }),
              t('offline.notReadyMessage', {
                defaultValue:
                  'Connect to your server once so this phone can save what a workout needs.',
              })
            );
            throw new Error(`offline start refused: ${offline.reason}`);
          }
          session = offline.session;
          const shortened = offline.session.exercises.flatMap(
            (exercise, index) => {
              const count = resolvedExercises[index]?.planned_set_count;
              const exerciseId = exercise.exercise_id;
              return count === undefined || exerciseId == null
                ? []
                : [[exercise.id, { exerciseId, count }] as const];
            }
          );
          pendingCreate = {
            entryDate,
            workoutPresetId: sourcePresetId ?? null,
            workoutPlanAssignmentId: workoutPlanAssignmentId ?? null,
            ...(shortened.length > 0
              ? { plannedSetCounts: Object.fromEntries(shortened) }
              : {}),
          };
          startedOffline = true;
        }
        const storedPlates = await plateInventoryLoad;
        const startWeightUnit = await weightUnitLoad;
        await plateEquipmentLoad;
        assertStartStillValid();
        if (startedOffline) {
          Toast.show({
            type: 'info',
            text1: t('offline.startedTitle', {
              defaultValue: 'Started offline',
            }),
            text2: t('offline.startedMessage', {
              defaultValue:
                'This workout is kept on this phone and uploads when your server can be reached.',
            }),
          });
        }
        // Chained so the exact-alarm prompt never stacks on top of the OS
        // notification-permission dialog.
        void ensureNotificationPermission().then(() =>
          maybePromptForExactAlarmPermission()
        );
        useActiveWorkoutStore.getState().startWorkout(session, {
          createdByLiveStart: true,
          pendingCreate,
          plannedSetValues,
          exerciseConfigs: withWarmupScaling(
            exerciseConfigs,
            session,
            storedPlates,
            startWeightUnit
          ),
          sourcePresetId,
          sourceServerConfigId: serverConfig.id,
          sessionChanges,
          workoutFormat,
          timeCapSeconds,
        });
        armWatchForActiveSession(t);
        // Released once the store owns the session, so the next caller hits
        // the in-progress prompt instead of creating another one. The
        // instance lock stays set when this screen is replaced away.
        liveWorkoutStartInFlight = false;
        if (navigation.isFocused()) {
          navigation.replace('ActiveWorkout');
          // The lock stays engaged: the replace unmounts the calling screen.
        } else {
          // The caller may still be mounted under a pushed screen — release
          // the lock so it isn't stuck on "Starting…" forever. (A popped
          // caller is unmounted and the resets are harmless no-ops.)
          inFlightRef.current = false;
          setIsStarting(false);
        }
      } catch {
        // The failure was already shown (toast or alert); re-enable the UI.
        inFlightRef.current = false;
        liveWorkoutStartInFlight = false;
        setIsStarting(false);
      }
    },
    [navigation, queryClient, t]
  );

  const startLiveWorkout = useCallback(
    async (args: StartLiveWorkoutArgs) => {
      // A server that is set up but not answering does not stop a start:
      // the workout then begins on this phone (#1983). Only having no
      // server at all does.
      if (
        !queryClient.getQueryData(serverConnectionQueryKey) &&
        (await getActiveServerConfig().catch(() => null)) == null
      ) {
        Alert.alert(
          t('liveWorkout.noServerTitle', {
            defaultValue: 'No Server Connected',
          }),
          t('liveWorkout.noServerMessage', {
            defaultValue:
              'Configure your server connection in Settings to start a workout.',
          })
        );
        return;
      }
      const prompted = promptForActiveWorkoutConflict(
        queryClient,
        {
          onGoToWorkout: () => navigation.navigate('ActiveWorkout'),
          onClearAndStart: () => runStart(args),
        },
        t
      );
      if (prompted) return;
      await runStart(args);
    },
    [queryClient, navigation, runStart, t]
  );

  return { startLiveWorkout, isStarting };
}
