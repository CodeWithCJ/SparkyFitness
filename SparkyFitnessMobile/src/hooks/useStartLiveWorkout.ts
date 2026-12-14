import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Alert } from 'react-native';
import Toast from 'react-native-toast-message';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type {
  CreatePresetSessionRequest,
  GetPlateInventoryResponse,
  PresetSessionExerciseRequest,
  PresetSessionResponse,
  WorkoutFormat,
} from '@workspace/shared';
import { createWorkout } from '../services/api/exerciseApi';
import { fetchPlateInventory } from '../services/api/plateInventoryApi';
import { fetchPreferences } from '../services/api/preferencesApi';
import { ApiError } from '../services/api/errors';
import { invalidateExerciseCache } from './invalidateExerciseCache';
import { isServerKnownUnreachable } from '../offline/connection';
import { buildOfflineStartSession } from '../offline/startOffline';
import type { PendingSessionCreate } from '../stores/activeWorkoutStore';
import { newUuid } from '../utils/ids';
import { serverMayBeDown } from '../utils/serverErrors';
import { flushActiveWorkoutBeforeClear } from './useActiveWorkoutAutosave';
import {
  plateInventoryQueryKey,
  preferencesQueryKey,
  serverConnectionQueryKey,
} from './queryKeys';
import { queryClient } from './queryClient';
import {
  buildWatchPlateConfig,
  watchEquipmentLabel,
} from '../utils/watchPlates';
import { defaultWorkoutName } from './useWorkoutForm';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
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
import { getActiveServerConfig } from '../services/storage';
import { getTodayDate } from '../utils/dateUtils';
import { watchDemoFields } from '../utils/watchExerciseImages';
import {
  inventoryConfigFrom,
  isBodyweightModality,
  workoutWeightUnit,
} from '@workspace/shared';
import { resolveWarmupOptions } from '../utils/warmupSettings';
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
  body: CreatePresetSessionRequest
): Promise<PresetSessionResponse> {
  // A server that answers slowly or not at all should not keep the person
  // waiting: past this the workout starts on the phone instead, and a create
  // that arrives late is harmless because it carries the same session id.
  const options = { timeoutMs: START_CREATE_TIMEOUT_MS };
  try {
    return await createWorkout(body, options);
  } catch (error) {
    if (!(error instanceof ApiError) || error.statusCode !== 400) throw error;
    const { id: _clientId, ...withoutId } = body;
    return createWorkout(withoutId, options);
  }
}

/** How long a live start waits for the server before starting offline. */
const START_CREATE_TIMEOUT_MS = 5_000;

/** One start at a time, across screens and the watch. */
let liveWorkoutStartInFlight = false;

/** Tests only. A failed start can leave the shared lock set. */
export function __resetLiveWorkoutStartForTests(): void {
  liveWorkoutStartInFlight = false;
  clearPendingWatchArm();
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
  /** Plan assignment id if starting from a workout plan session. */
  workoutPlanAssignmentId?: number;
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

/**
 * The saved plate inventory for a live start, read when the cache has none
 * yet. A barbell exercise's warm-ups are floored at the bar fixed into its
 * live config at start (and "Update preset?" saves them against it), so it
 * must be the person's own bar, not the standard set a cold cache gives.
 * `fetchPlateInventory` falls back to the phone's offline copy; null when
 * nothing is saved or it cannot be read, and the standard set applies.
 */
async function loadPlateInventoryForStart() {
  try {
    const response = await queryClient.ensureQueryData({
      queryKey: plateInventoryQueryKey,
      queryFn: fetchPlateInventory,
    });
    return response.inventory ?? null;
  } catch {
    return null;
  }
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
  if (configs == null) return configs;
  const inventory = inventoryConfigFrom(stored, unit);
  const preferences = useAppPreferencesStore.getState();
  return configs.map((config, index) => {
    const options = resolveWarmupOptions(
      preferences,
      unit,
      session.exercises[index]?.exercise_snapshot?.equipment,
      inventory
    );
    return {
      ...config,
      warmup_increment: options.increment ?? null,
      warmup_bar_kg: options.barWeightKg ?? null,
    };
  });
}

/**
 * The equipment line and, for a bar exercise, the plate data the watch's
 * Plates tile needs. The plate inventory comes from the query cache (the
 * standard set when none is saved or loaded yet); `useWatchPlanSync` resends
 * the plan when it arrives.
 */
function watchPlateFields(equipment: readonly string[] | null | undefined) {
  const label = watchEquipmentLabel(equipment);
  const plates = buildWatchPlateConfig(
    equipment,
    cachedPlateInventory(),
    cachedWeightUnit()
  );
  return {
    ...(label ? { equipment: label } : {}),
    ...(plates ? { plates } : {}),
  };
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
  const supersetRunByEntryId = new Map<string, number>();
  getSupersetRuns(session.exercises).forEach((run, index) => {
    for (const entryId of run.entryIds) {
      supersetRunByEntryId.set(entryId, index);
    }
  });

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
      ...watchPlateFields(exercise.exercise_snapshot?.equipment),
      ...watchDemoFields(exercise.exercise_snapshot),
      // Side controls are only useful on a one-sided exercise, or one that
      // already has a side set so it can still be changed.
      ...(exercise.exercise_snapshot?.load_convention === 'per_side' ||
      exercise.sets.some((set) => set.side)
        ? { perSide: true }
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
          restSeconds: finiteNumberOr(restSecBySetId.get(setId), 0),
          // No rest between the two sides of a pair; the full rest follows the
          // second side.
          restAfterSeconds: finiteNumberOr(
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
    startedAt:
      startedAt != null && Number.isFinite(startedAt)
        ? new Date(startedAt).toISOString()
        : null,
    armedAt: new Date(finiteNumberOr(armedAtMs, Date.now())).toISOString(),
    capEndsAt: capEndsAtMs != null ? new Date(capEndsAtMs).toISOString() : null,
    ...(state.sourcePresetId != null ? { fromPreset: true } : {}),
    watchAddEntryId: true,
  };
}

type PendingWatchArm = {
  sessionId: string;
  t: TFunction;
  cleanup: () => void;
};

let pendingWatchArm: PendingWatchArm | null = null;

function clearPendingWatchArm(): void {
  if (!pendingWatchArm) return;
  const current = pendingWatchArm;
  pendingWatchArm = null;
  current.cleanup();
}

function sendWatchArmNow(t: TFunction): boolean {
  if (!WatchConnectivity || !isWatchPairedForSend()) return false;
  const { session } = useActiveWorkoutStore.getState();
  if (session == null || session.type !== 'preset') return false;
  const armedAtMs = Date.now();
  void WatchConnectivity.startWorkout(
    buildWatchWorkoutStartPayload(session, t, armedAtMs)
  );
  // After the start is queued: this is what lets `useWatchSetTargetsSync`
  // send, stamped with this arm, so its first update follows the plan.
  useActiveWorkoutStore.setState({ watchArmedAt: armedAtMs });
  return true;
}

/**
 * Arms a paired watch with whatever session is currently live in the store.
 * No-op off iOS / with no watch. Shared by the instant-start path and by
 * WorkoutDetail's "Start workout here", which used to skip this and leave
 * the watch on "Start a workout on your phone".
 */
export function armWatchForActiveSession(t: TFunction): void {
  clearPendingWatchArm();
  if (!WatchConnectivity) return;
  const supported =
    typeof WatchConnectivity.isSupported === 'function' &&
    WatchConnectivity.isSupported() === true;
  if (!supported) return;
  const { sessionId, session } = useActiveWorkoutStore.getState();
  if (session == null || session.type !== 'preset') return;
  if (sendWatchArmNow(t)) return;

  // Pairing discovery on Android (and WCSession activation on iOS) is
  // asynchronous on a cold start without a cached pairing. Retain a
  // session-scoped pending arm so discovery completing mid-workout still
  // arms the watch; cancel automatically if the workout ends or changes.
  if (typeof WatchConnectivity.addListener !== 'function') return;
  const targetSessionId = sessionId ?? session.id;
  let reachSub: { remove?: () => void } | null = null;
  let unsubStore: (() => void) | null = null;

  const entry: PendingWatchArm = {
    sessionId: targetSessionId,
    t,
    cleanup: () => {
      reachSub?.remove?.();
      reachSub = null;
      unsubStore?.();
      unsubStore = null;
    },
  };
  pendingWatchArm = entry;

  const isSameUnarmedSession = (
    state: ReturnType<typeof useActiveWorkoutStore.getState>
  ): boolean => {
    const activeId = state.sessionId ?? state.session?.id ?? null;
    return (
      activeId === targetSessionId &&
      state.session != null &&
      state.session.type === 'preset' &&
      state.watchArmedAt == null
    );
  };

  const tryArm = (): void => {
    if (pendingWatchArm !== entry) return;
    if (!isSameUnarmedSession(useActiveWorkoutStore.getState())) {
      clearPendingWatchArm();
      return;
    }
    if (!isWatchPairedForSend()) return;
    if (sendWatchArmNow(entry.t) && pendingWatchArm === entry) {
      clearPendingWatchArm();
    }
  };

  unsubStore = useActiveWorkoutStore.subscribe((state) => {
    if (pendingWatchArm !== entry) return;
    if (!isSameUnarmedSession(state)) {
      clearPendingWatchArm();
    }
  });

  reachSub = WatchConnectivity.addListener('onReachabilityChange', tryArm);

  // Re-check immediately in case pairing flipped true while registering
  // the listener.
  tryArm();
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
      workoutPlanAssignmentId,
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
      // Read alongside the create, and awaited before the live configs are
      // built from them (warm-up bar floor and step, #3835).
      const plateInventoryLoad = loadPlateInventoryForStart();
      const weightUnitLoad = loadWeightUnitForStart();

      const entryDate = getTodayDate();
      try {
        // Resolved before the create so a storage failure can't strand an
        // already-created session. Preset ids collide across servers, so the
        // link is only meaningful scoped to the active config.
        const sourceServerConfigId =
          sourcePresetId != null
            ? (await getActiveServerConfig())?.id
            : undefined;
        let resolvedExercises = exercises;
        if (workoutFormat === 'tabata') {
          resolvedExercises = exercises.map((ex) => {
            if (ex.sets.length < 8 && ex.sets.length > 0) {
              const baseSets = ex.sets;
              const expandedSets = Array.from({ length: 8 }, (_, i) => {
                const templateSet = baseSets[i % baseSets.length]!;
                return {
                  ...templateSet,
                  set_number: i + 1,
                  duration: templateSet.duration ?? 20,
                  rest_time: templateSet.rest_time ?? 10,
                };
              });
              return { ...ex, sets: expandedSets };
            }
            return ex;
          });
        } else if (
          workoutFormat === 'emom' &&
          timeCapSeconds != null &&
          timeCapSeconds >= 60
        ) {
          const emomRounds = Math.floor(timeCapSeconds / 60);
          if (emomRounds > 1) {
            resolvedExercises = exercises.map((ex) => {
              if (ex.sets.length < emomRounds && ex.sets.length > 0) {
                const baseSets = ex.sets;
                const expandedSets = Array.from(
                  { length: emomRounds },
                  (_, i) => {
                    const templateSet = baseSets[i % baseSets.length]!;
                    return {
                      ...templateSet,
                      set_number: i + 1,
                    };
                  }
                );
                return { ...ex, sets: expandedSets };
              }
              return ex;
            });
          }
        }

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
        const serverReachable =
          queryClient.getQueryData(serverConnectionQueryKey) === true &&
          !isServerKnownUnreachable();
        if (serverReachable) {
          try {
            session = await createSessionForStart(createBody);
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
          pendingCreate = {
            entryDate,
            workoutPresetId: sourcePresetId ?? null,
            workoutPlanAssignmentId: workoutPlanAssignmentId ?? null,
          };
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
        const storedPlates = await plateInventoryLoad;
        const startWeightUnit = await weightUnitLoad;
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
          sourceServerConfigId,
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
        (await getActiveServerConfig()) == null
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
