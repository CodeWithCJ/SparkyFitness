import {
  adjustSession,
  calculateDropSetWeightsKg,
  calculateRampedWeightKg,
  findDropSetBaseIndex,
  instantHourMinute,
  isWeightRampActive,
  keyLiveStartInputs,
  liveExerciseConfigFromPreset,
  makeDefaultStartSet,
  progressionIncrementKgFor,
  plannedTargetsFromTemplate,
  resolveExerciseModality,
  resolveLiveSetTargets,
  setsDurationMinutes,
  weightRampStepIndexes,
  withWarmupScaling,
  workoutWeightUnit,
  type AdaptiveAdjustment,
  type AdaptiveAdjustmentKind,
  type AdaptiveReason,
  type CreatePresetSessionRequest,
  type ExerciseCoachingSignal,
  type ExerciseEquipmentLinkRef,
  type ExerciseModality,
  type ExerciseRecentSessionSet,
  type LiveAssumeSources,
  type LiveExerciseConfig,
  type LiveSetTargets,
  type PlateInventoryConfig,
  type PresetExerciseMachine,
  type PresetSessionResponse,
  type SessionAdjustmentChange,
  type SetTargetExercise,
  type UpdatePresetSessionRequest,
  type WorkoutFormat,
  emomRoundCount,
} from '@workspace/shared';
// Function-only cycle: the split clock reads drafts, the builders read it.
import {
  draftSplitClockKind,
  draftSplitSummary,
  splitDurationMinutes,
  withSplitClockDefaults,
} from '@/utils/workoutSplitClock';
import type { WorkoutPreset, WorkoutPresetSet } from '@/types/workout';
import type { Exercise } from '@/types/exercises';
import { defaultSetForModality } from '@/constants/exercises';
import { firstExerciseImage } from '@/utils/exercises';
import { generateClientId } from '@/utils/generateClientId';

export const DEFAULT_REST_SECONDS = 90;
export const WORKOUT_PLAYBACK_SET_GRID_CLASSES =
  'grid w-full grid-cols-4 gap-2 sm:min-w-[48rem] sm:grid-cols-[7rem_10rem_5rem_6rem_6rem_8rem] sm:gap-x-6 sm:gap-y-2';

export type WorkoutPlaybackRestState = 'idle' | 'running' | 'paused';

export interface WorkoutPlaybackRestTimer {
  state: WorkoutPlaybackRestState;
  duration_seconds: number;
  remaining_seconds: number;
  target_end_timestamp_ms?: number | null;
  target_exercise_index?: number;
  target_set_index?: number;
}
export interface WorkoutPlaybackExerciseDraft {
  /** Library exercise id; null when the exercise was deleted from the library. */
  exercise_id: string | null;
  exercise_name: string;
  /**
   * The persisted exercise_entry id when this draft resumes a saved session
   * (#1995 phase 1). Sent back on finish so the server reconciles the child
   * rows in place instead of recreating them (and their telemetry). Absent
   * on fresh drafts, whose finish creates a new session.
   */
  entry_id?: string;
  modality?: ExerciseModality;
  /** Library category; tells the split clock a run from a station. */
  category?: string | null;
  /** How logged weight and reps count toward volume (#3157); absent = total. */
  load_convention?: string | null;
  /** Own distance unit (#4307); absent or null follows the account. */
  distance_unit?: string | null;
  /** Gym machine from the preset (#3990), shown under the exercise name. */
  machine?: PresetExerciseMachine | null;
  image_url?: string;
  /** All of the exercise's library images, for the full-screen viewer. */
  images?: string[];
  /**
   * The exercise's library instruction lines, read aloud in guided mode.
   * Optional so drafts saved before it existed still load.
   */
  instructions?: string[];
  notes: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  workout_plan_assignment_id?: string | number | null;
  /** Working sets planned, when started with fewer on purpose. */
  planned_set_count?: number;
  // Progression fields
  progression_mode?:
    | 'rep_goal'
    | 'fixed'
    | 'step_load'
    | 'manual'
    | 'double_progression'
    | string
    | null;
  rep_goal?: number | null;
  increment_type?: 'weight' | 'reps' | string | null;
  increment_value?: number | null;
  equipment_brand?: string | null;
  /** Within-session per-set ramp, kg (negative ramps down). Null = off. */
  ramp_increment?: number | null;
  /** Failure handling and AMRAP bonus (#3834). Null = off / default. */
  failures_allowed?: number | null;
  deload_percent?: number | null;
  amrap_bonus_reps?: number | null;
  amrap_bonus_multiplier?: number | null;
  /** Double progression: bottom of the rep range and the rep step. */
  rep_range_min?: number | null;
  rep_step?: number | null;
  /**
   * The first working set's weight when the ramp was applied (kg). Sets added
   * later continue the ramp from it, never from a weight typed today.
   */
  ramp_base_weight?: number | null;
  round_sets_count?: number;
  sets: WorkoutPlaybackSetDraft[];
  /** Library mechanic (compound/isolation), for variation hints. */
  mechanic?: string | null;
  /** Library equipment, for the plate calculator. */
  equipment?: string[];
  /** Adaptive coaching applied at load (#1560); null/absent = none. */
  adaptive?: WorkoutPlaybackAdaptiveInfo | null;
  /** Done in most recent sessions; suggest a variation (#1560). */
  suggest_variation?: boolean;
}

/** One version of an exercise's prescribed sets (usual or adapted). */
export interface WorkoutPlaybackAdaptiveVariant {
  sets: WorkoutPlaybackSetDraft[];
  ramp_base_weight: number | null;
}

/**
 * Why and how today's sets differ from the usual suggestion, with both
 * versions kept so "use my usual" can switch back (and forth) without
 * recomputing anything.
 */
export interface WorkoutPlaybackAdaptiveInfo {
  reason: AdaptiveReason;
  kind: AdaptiveAdjustmentKind;
  suggest_alternative: boolean;
  declined: boolean;
  usual: WorkoutPlaybackAdaptiveVariant;
  adapted: WorkoutPlaybackAdaptiveVariant;
}

export interface WorkoutPlaybackSetDraft extends WorkoutPresetSet {
  completed: boolean;
  /** ISO timestamp of when the set was checked off; null while incomplete. */
  completed_at: string | null;
  /** ISO timestamp the set's split started; only the split clock sets it. */
  started_at?: string | null;
  /**
   * Epoch ms a timed/hold set's stopwatch was started. Lives on the draft so a
   * running stopwatch survives re-renders and a page reload; never sent to
   * the server.
   */
  timer_started_at_ms?: number | null;
}

/** Set fields the playback rows edit in place. */
export type WorkoutSetEditableField =
  | 'reps'
  | 'weight'
  | 'duration'
  | 'distance'
  | 'rpe'
  | 'rest_time'
  | 'set_type'
  | 'notes'
  | 'timer_started_at_ms';

interface SavedSplitScore {
  provider_name: string;
  detail_data: Record<string, unknown>;
}

export interface WorkoutPlaybackDraft {
  version: 1;
  preset_id: string;
  name: string;
  description: string | null;
  entry_date: string;
  notes: string | null;
  location?: string | null;
  source: 'sparky';
  workout_format?: WorkoutFormat;
  time_cap_seconds?: number | null;
  interval_rounds_completed?: number;
  interval_reps_completed?: number;
  interval_status?: 'rx' | 'scaled';
  interval_scaling_notes?: string | null;
  /** For Time only: time each set as a part against one clock. */
  split_clock?: boolean;
  /** Time the move between parts too: a tap to end one, a tap to start. */
  split_transitions?: boolean;
  /** When the race clock started; null until Start is pressed. */
  split_started_at?: string | null;
  /** The finish time aimed for, in seconds. */
  split_target_seconds?: number | null;
  /** The score a resumed race was saved with, rewritten on finish. */
  split_saved_score?: SavedSplitScore;
  active_exercise_index: number;
  active_set_index: number;
  rest_timer: WorkoutPlaybackRestTimer;
  exercises: WorkoutPlaybackExerciseDraft[];
  started_at: string;
  updated_at: string;
  workout_plan_assignment_id?: string | number | null;
  /**
   * Set once the load-time progression and ramp pass has run, so reopening a
   * saved draft doesn't re-apply them over the lifter's edits. Absent on
   * drafts saved before it existed (they get one pass).
   */
  load_adjustments_applied?: boolean;
  /**
   * The server session this draft resumes (#1995 phase 1). Present only on
   * drafts rebuilt from a saved partial session; finishing then updates that
   * session (PUT, with optimistic concurrency) instead of creating a new one.
   */
  session_id?: string;
  /** Last-seen write counter of the resumed session; sent back on finish. */
  revision?: number;
}

export interface WorkoutSetPointer {
  exerciseIndex: number;
  setIndex: number;
}

export interface WorkoutPlaybackStats {
  totalSets: number;
  completedSets: number;
  completionRate: number;
}

export interface WorkoutPlaybackRouteState {
  returnTo?: string;
  draft?: WorkoutPlaybackDraft | null;
  /**
   * Whose draft it is (the active profile when it was made). The player only
   * takes a draft for the person it is showing.
   */
  ownerId?: string | null;
}

// Drafts are kept in this browser per person (the diary being logged), so a
// browser a family shares never offers one person's workout to another. The
// older drafts keyed only by date are never read, and are removed when a draft
// is loaded.
const WORKOUT_PLAYBACK_STORAGE_PREFIX = 'sparky.workoutPlaybackDraft.v2';
const UNSCOPED_DRAFT_PREFIX = 'sparky.workoutPlaybackDraft.v1:';

const DEFAULT_REST_TIMER: WorkoutPlaybackRestTimer = {
  state: 'idle',
  duration_seconds: DEFAULT_REST_SECONDS,
  remaining_seconds: DEFAULT_REST_SECONDS,
  target_end_timestamp_ms: null,
};

/** A nullable numeric preset column (pg numerics may arrive as strings). */
function optionalNumber(value: number | string | null | undefined) {
  return value != null ? Number(value) : null;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function getWorkoutPlaybackDraftStorageKey(
  ownerId: string,
  entryDate: string
): string {
  return `${WORKOUT_PLAYBACK_STORAGE_PREFIX}:${ownerId}:${entryDate}`;
}

function removeUnscopedDrafts(): void {
  const stale: string[] = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key?.startsWith(UNSCOPED_DRAFT_PREFIX)) stale.push(key);
  }
  stale.forEach((key) => window.localStorage.removeItem(key));
}

function isWorkoutPlaybackDraft(value: unknown): value is WorkoutPlaybackDraft {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const draft = value as WorkoutPlaybackDraft;
  return (
    draft.version === 1 &&
    typeof draft.preset_id === 'string' &&
    typeof draft.entry_date === 'string' &&
    typeof draft.started_at === 'string' &&
    Array.isArray(draft.exercises) &&
    // session_id, when present, must be a plausible session id; anything
    // else means a corrupted draft and the storage entry is discarded.
    (draft.session_id === undefined || typeof draft.session_id === 'string')
  );
}

export function loadWorkoutPlaybackDraftFromStorage(
  ownerId: string | null,
  entryDate: string
): WorkoutPlaybackDraft | null {
  if (typeof window === 'undefined' || !ownerId) {
    return null;
  }

  const storageKey = getWorkoutPlaybackDraftStorageKey(ownerId, entryDate);

  try {
    removeUnscopedDrafts();
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);
    if (!isWorkoutPlaybackDraft(parsed)) {
      window.localStorage.removeItem(storageKey);
      return null;
    }

    return parsed;
  } catch (error) {
    console.error('Failed to load workout playback draft from storage', error);
    return null;
  }
}

export function saveWorkoutPlaybackDraftToStorage(
  ownerId: string | null,
  draft: WorkoutPlaybackDraft
): void {
  if (typeof window === 'undefined' || !ownerId) {
    return;
  }

  const storageKey = getWorkoutPlaybackDraftStorageKey(
    ownerId,
    draft.entry_date
  );

  try {
    window.localStorage.setItem(storageKey, JSON.stringify(draft));
  } catch (error) {
    console.error('Failed to save workout playback draft to storage', error);
  }
}

export function clearWorkoutPlaybackDraftFromStorage(
  ownerId: string | null,
  entryDate: string
): void {
  if (typeof window === 'undefined' || !ownerId) {
    return;
  }

  try {
    window.localStorage.removeItem(
      getWorkoutPlaybackDraftStorageKey(ownerId, entryDate)
    );
  } catch (error) {
    console.error('Failed to clear workout playback draft from storage', error);
  }
}

function touchDraft(draft: WorkoutPlaybackDraft): WorkoutPlaybackDraft {
  return { ...draft, updated_at: nowIso() };
}

function syncActiveExerciseTiming(
  draft: WorkoutPlaybackDraft,
  previousExerciseIndex: number,
  nextExerciseIndex: number
): WorkoutPlaybackDraft {
  if (previousExerciseIndex === nextExerciseIndex) {
    const timestamp = nowIso();
    const exercises = draft.exercises.map((exercise, index) => {
      if (index !== nextExerciseIndex) {
        return exercise;
      }

      return {
        ...exercise,
        started_at: exercise.started_at ?? timestamp,
        ended_at: null,
      };
    });

    return touchDraft({ ...draft, exercises });
  }

  const timestamp = nowIso();
  const exercises = draft.exercises.map((exercise, index) => {
    if (index === previousExerciseIndex) {
      return {
        ...exercise,
        ended_at: timestamp,
      };
    }

    if (index === nextExerciseIndex) {
      return {
        ...exercise,
        started_at: exercise.started_at ?? timestamp,
        ended_at: null,
      };
    }

    return exercise;
  });

  return touchDraft({ ...draft, exercises });
}

function isValidPointer(
  draft: WorkoutPlaybackDraft,
  pointer: WorkoutSetPointer
): boolean {
  const exercise = draft.exercises[pointer.exerciseIndex];
  if (!exercise) return false;
  return pointer.setIndex >= 0 && pointer.setIndex < exercise.sets.length;
}

function fallbackPointer(draft: WorkoutPlaybackDraft): WorkoutSetPointer {
  for (
    let exerciseIndex = 0;
    exerciseIndex < draft.exercises.length;
    exerciseIndex += 1
  ) {
    const exercise = draft.exercises[exerciseIndex];
    if (exercise && exercise.sets.length > 0) {
      return { exerciseIndex, setIndex: 0 };
    }
  }

  return { exerciseIndex: 0, setIndex: 0 };
}

export function getSetByPointer(
  draft: WorkoutPlaybackDraft,
  pointer: WorkoutSetPointer
): WorkoutPlaybackSetDraft | null {
  const exercise = draft.exercises[pointer.exerciseIndex];
  if (!exercise) return null;
  return exercise.sets[pointer.setIndex] ?? null;
}

export function listWorkoutSetPointers(
  draft: WorkoutPlaybackDraft
): WorkoutSetPointer[] {
  const pointers: WorkoutSetPointer[] = [];
  draft.exercises.forEach((exercise, exerciseIndex) => {
    exercise.sets.forEach((_, setIndex) => {
      pointers.push({ exerciseIndex, setIndex });
    });
  });
  return pointers;
}

export function getCurrentWorkoutSetPointer(
  draft: WorkoutPlaybackDraft
): WorkoutSetPointer {
  const pointer = {
    exerciseIndex: draft.active_exercise_index,
    setIndex: draft.active_set_index,
  };
  if (isValidPointer(draft, pointer)) {
    return pointer;
  }
  return fallbackPointer(draft);
}

export function getWorkoutPlaybackStats(
  draft: WorkoutPlaybackDraft
): WorkoutPlaybackStats {
  let totalSets = 0;
  let completedSets = 0;

  draft.exercises.forEach((exercise) => {
    totalSets += exercise.sets.length;
    completedSets += exercise.sets.filter((set) => set.completed).length;
  });

  return {
    totalSets,
    completedSets,
    completionRate: totalSets > 0 ? completedSets / totalSets : 0,
  };
}

export function isWorkoutPlaybackComplete(
  draft: WorkoutPlaybackDraft
): boolean {
  const stats = getWorkoutPlaybackStats(draft);
  return stats.totalSets > 0 && stats.completedSets === stats.totalSets;
}

export function createWorkoutPlaybackDraftFromPreset(
  preset: WorkoutPreset,
  entryDate: string
): WorkoutPlaybackDraft {
  const createdAt = nowIso();

  const exercises: WorkoutPlaybackExerciseDraft[] = preset.exercises.map(
    (exercise, exerciseIndex) => {
      return {
        exercise_id: exercise.exercise_id,
        exercise_name:
          exercise.exercise_name ||
          exercise.exercise?.name ||
          `Exercise ${exerciseIndex + 1}`,
        machine: exercise.machine ?? null,
        image_url:
          firstExerciseImage(exercise.image_url) ??
          firstExerciseImage(exercise.exercise?.images),
        images: exercise.exercise?.images ?? undefined,
        instructions: exercise.exercise?.instructions ?? undefined,
        mechanic: exercise.exercise?.mechanic ?? null,
        category: exercise.category ?? exercise.exercise?.category ?? null,
        // The presets API sends equipment on the preset exercise, with no
        // nested `exercise`; without it playback hides the plate calculator.
        equipment:
          exercise.equipment ?? exercise.exercise?.equipment ?? undefined,
        modality: resolveExerciseModality(
          exercise.modality ?? exercise.exercise?.modality,
          exercise.category ?? exercise.exercise?.category
        ),
        load_convention:
          exercise.load_convention ??
          exercise.exercise?.load_convention ??
          null,
        distance_unit:
          exercise.distance_unit ?? exercise.exercise?.distance_unit ?? null,
        notes:
          'notes' in exercise
            ? ((exercise as { notes?: string | null }).notes ?? null)
            : null,
        started_at: null,
        ended_at: null,
        ...(exercise.planned_set_count !== undefined
          ? { planned_set_count: exercise.planned_set_count }
          : {}),
        workout_plan_assignment_id:
          'workout_plan_assignment_id' in exercise
            ? ((exercise as { workout_plan_assignment_id?: number | null })
                .workout_plan_assignment_id ?? null)
            : null,
        // Preserve progression settings
        ...('progression_mode' in exercise
          ? {
              progression_mode: (exercise as { progression_mode?: string })
                .progression_mode,
            }
          : {}),
        ...('rep_goal' in exercise
          ? { rep_goal: (exercise as { rep_goal?: number }).rep_goal }
          : {}),
        ...('increment_type' in exercise
          ? {
              increment_type: (
                exercise as { increment_type?: 'weight' | 'reps' }
              ).increment_type,
            }
          : {}),
        ...('increment_value' in exercise
          ? {
              increment_value: Number(
                (exercise as { increment_value?: number }).increment_value
              ),
            }
          : {}),
        ...('equipment_brand' in exercise
          ? {
              equipment_brand: (exercise as { equipment_brand?: string })
                .equipment_brand,
            }
          : {}),
        ramp_increment:
          exercise.ramp_increment != null
            ? Number(exercise.ramp_increment)
            : null,
        failures_allowed: optionalNumber(exercise.failures_allowed),
        deload_percent: optionalNumber(exercise.deload_percent),
        amrap_bonus_reps: optionalNumber(exercise.amrap_bonus_reps),
        amrap_bonus_multiplier: optionalNumber(exercise.amrap_bonus_multiplier),
        rep_range_min: optionalNumber(exercise.rep_range_min),
        rep_step: optionalNumber(exercise.rep_step),
        sets: (() => {
          // An exercise saved without sets starts with one empty set, as on
          // mobile and the server (#4172), so it still gets its targets. The
          // web's set type picker names a normal set 'Working Set'.
          let baseSets: WorkoutPresetSet[] =
            exercise.sets.length > 0
              ? exercise.sets
              : [
                  {
                    ...makeDefaultStartSet(
                      1,
                      resolveExerciseModality(
                        exercise.modality ?? exercise.exercise?.modality,
                        exercise.category ?? exercise.exercise?.category
                      ),
                      DEFAULT_REST_SECONDS
                    ),
                    set_type: 'Working Set',
                  },
                ];
          if (preset.workout_format === 'tabata' && baseSets.length < 8) {
            baseSets = Array.from({ length: 8 }, (_, i) => {
              const templateSet = baseSets[i % baseSets.length]!;
              return {
                ...templateSet,
                set_number: i + 1,
                duration: templateSet.duration ?? 20,
                rest_time: templateSet.rest_time ?? 10,
              };
            });
          } else if (
            preset.workout_format === 'emom' &&
            preset.time_cap_seconds != null &&
            preset.time_cap_seconds >= 60
          ) {
            const emomRounds = emomRoundCount(preset.time_cap_seconds);
            if (emomRounds > baseSets.length) {
              baseSets = Array.from({ length: emomRounds }, (_, i) => {
                const templateSet = baseSets[i % baseSets.length]!;
                return {
                  ...templateSet,
                  set_number: i + 1,
                };
              });
            }
          }

          return baseSets.map((set, setIndex) => {
            const initialWeight = set.weight ?? null;
            const initialReps = set.reps;

            return {
              set_number: set.set_number ?? setIndex + 1,
              set_type: set.set_type ?? 'Working Set',
              reps: initialReps,
              weight: initialWeight,
              duration: set.duration ?? null,
              distance: set.distance ?? null,
              rest_time: set.rest_time ?? DEFAULT_REST_SECONDS,
              notes: set.notes ?? null,
              rpe: set.rpe ?? null,
              planned: plannedTargetsFromTemplate(
                set,
                resolveExerciseModality(
                  exercise.modality ?? exercise.exercise?.modality,
                  exercise.category ?? exercise.exercise?.category
                )
              ),
              completed: false,
              completed_at: null,
            };
          });
        })(),
        round_sets_count: Math.max(1, exercise.sets.length),
      };
    }
  );

  const draft: WorkoutPlaybackDraft = {
    version: 1,
    preset_id: String(preset.id),
    name: preset.name,
    description: preset.description ?? null,
    entry_date: entryDate,
    notes: null,
    source: 'sparky',
    workout_format: preset.workout_format ?? 'standard',
    time_cap_seconds: preset.time_cap_seconds ?? null,
    interval_rounds_completed: 0,
    interval_reps_completed: 0,
    interval_status: 'rx',
    interval_scaling_notes: null,
    active_exercise_index: 0,
    active_set_index: 0,
    rest_timer: DEFAULT_REST_TIMER,
    exercises,
    started_at: createdAt,
    updated_at: createdAt,
  };

  const pointer = fallbackPointer(draft);
  draft.active_exercise_index = pointer.exerciseIndex;
  draft.active_set_index = pointer.setIndex;
  draft.exercises = draft.exercises.map((exercise, index) =>
    index === pointer.exerciseIndex
      ? { ...exercise, started_at: createdAt, ended_at: null }
      : exercise
  );

  return withSplitClockDefaults(draft);
}

/** A saved workout with the suggested changes the person accepted. */
export function adjustPreset(
  preset: WorkoutPreset,
  accepted: readonly SessionAdjustmentChange[]
): WorkoutPreset {
  if (accepted.length === 0) return preset;
  return {
    ...preset,
    exercises: adjustSession(
      preset.exercises,
      accepted.map((change) => ({
        ...change,
        // The presets API sends the same rows, which this app types looser.
        replacement: change.replacement as unknown as
          WorkoutPreset['exercises'][number] | null,
      }))
    ).exercises,
  };
}

export function createWorkoutPlaybackRouteState(
  preset: WorkoutPreset,
  entryDate: string,
  ownerId: string | null,
  returnTo?: string
): WorkoutPlaybackRouteState {
  return {
    returnTo,
    draft: createWorkoutPlaybackDraftFromPreset(preset, entryDate),
    ownerId,
  };
}

export function createWorkoutPlaybackDraftFromExercise(
  exercise: Exercise,
  entryDate: string
): WorkoutPlaybackDraft {
  const modality = resolveExerciseModality(
    exercise.modality,
    exercise.category
  );
  const preset: WorkoutPreset = {
    id: `quick-exercise-${exercise.id}`,
    user_id: exercise.user_id || '',
    name: exercise.name,
    description: exercise.description || undefined,
    exercises: [
      {
        id: generateClientId(),
        exercise_id: exercise.id,
        exercise_name: exercise.name,
        exercise,
        category: exercise.category ?? undefined,
        modality,
        superset_group: null,
        sets: [defaultSetForModality(modality)],
      },
    ],
  };

  return createWorkoutPlaybackDraftFromPreset(preset, entryDate);
}

export function createWorkoutPlaybackRouteStateFromExercise(
  exercise: Exercise,
  entryDate: string,
  ownerId: string | null,
  returnTo?: string
): WorkoutPlaybackRouteState {
  return {
    returnTo,
    draft: createWorkoutPlaybackDraftFromExercise(exercise, entryDate),
    ownerId,
  };
}

export function getWorkoutPlaybackRestRemainingSeconds(
  restTimer: WorkoutPlaybackRestTimer,
  nowMs: number = Date.now()
): number {
  if (restTimer.state !== 'running') {
    return Math.max(0, restTimer.remaining_seconds);
  }

  if (typeof restTimer.target_end_timestamp_ms !== 'number') {
    return Math.max(0, restTimer.remaining_seconds);
  }

  return Math.max(
    0,
    Math.ceil((restTimer.target_end_timestamp_ms - nowMs) / 1000)
  );
}

export function setWorkoutPlaybackPointer(
  draft: WorkoutPlaybackDraft,
  pointer: WorkoutSetPointer
): WorkoutPlaybackDraft {
  if (!isValidPointer(draft, pointer)) {
    return draft;
  }

  return syncActiveExerciseTiming(
    {
      ...draft,
      active_exercise_index: pointer.exerciseIndex,
      active_set_index: pointer.setIndex,
    },
    draft.active_exercise_index,
    pointer.exerciseIndex
  );
}

function getPointerIndex(
  pointers: WorkoutSetPointer[],
  pointer: WorkoutSetPointer
): number {
  return pointers.findIndex(
    (p) =>
      p.exerciseIndex === pointer.exerciseIndex &&
      p.setIndex === pointer.setIndex
  );
}

function updateSetAtPointer(
  draft: WorkoutPlaybackDraft,
  pointer: WorkoutSetPointer,
  updater: (set: WorkoutPlaybackSetDraft) => WorkoutPlaybackSetDraft
): WorkoutPlaybackDraft {
  if (!isValidPointer(draft, pointer)) {
    return draft;
  }

  const exercises = draft.exercises.map((exercise, exerciseIndex) => {
    if (exerciseIndex !== pointer.exerciseIndex) {
      return exercise;
    }

    const sets = exercise.sets.map((set, setIndex) =>
      setIndex === pointer.setIndex ? updater(set) : set
    );
    return { ...exercise, sets };
  });

  return touchDraft({ ...draft, exercises });
}

export function toggleWorkoutSetCompletion(
  draft: WorkoutPlaybackDraft,
  pointer: WorkoutSetPointer
): WorkoutPlaybackDraft {
  return updateSetAtPointer(draft, pointer, (set) => ({
    ...set,
    completed: !set.completed,
    completed_at: set.completed ? null : new Date().toISOString(),
  }));
}

export function updateWorkoutSetAtPointer(
  draft: WorkoutPlaybackDraft,
  pointer: WorkoutSetPointer,
  updates: Partial<WorkoutPlaybackSetDraft>
): WorkoutPlaybackDraft {
  return updateSetAtPointer(draft, pointer, (set) => ({
    ...set,
    ...updates,
  }));
}

/**
 * The weight a set added at the end of the exercise takes from the per-set
 * ramp: the next step from the base captured when the workout opened. Null
 * when no ramp applies (off, non-standard format, no base, or the new set is
 * a warm-up/drop set), in which case the set copies the one above.
 */
function nextRampedWeight(
  draft: WorkoutPlaybackDraft,
  exercise: WorkoutPlaybackExerciseDraft,
  newSetType: string | null | undefined,
  weightUnit: string | undefined
): number | null {
  const ramp = exercise.ramp_increment;
  const base = exercise.ramp_base_weight;
  if (
    weightUnit === undefined ||
    (draft.workout_format ?? 'standard') !== 'standard' ||
    !isWeightRampActive(ramp) ||
    base == null ||
    base <= 0
  ) {
    return null;
  }
  const step = weightRampStepIndexes([
    ...exercise.sets,
    { set_type: newSetType },
  ]).at(-1);
  if (step == null || step === 0) {
    return null;
  }
  return calculateRampedWeightKg(
    base,
    step,
    ramp,
    weightUnit === 'kg' ? 'kg' : 'lbs',
    exercise.machine?.weight_stack
  );
}

/**
 * Append a set that copies the last one. With a per-set ramp (and the
 * lifter's `weightUnit` for rounding), a working set instead continues the
 * ramp: 10 / 12 → a new set at 14.
 */
export function addWorkoutSetToExercise(
  draft: WorkoutPlaybackDraft,
  exerciseIndex: number,
  weightUnit?: string
): WorkoutPlaybackDraft {
  const exercise = draft.exercises[exerciseIndex];
  if (!exercise) {
    return draft;
  }

  const lastSet = exercise.sets[exercise.sets.length - 1];
  const setType = lastSet?.set_type ?? 'Working Set';
  const newSet: WorkoutPlaybackSetDraft = {
    set_number: exercise.sets.length + 1,
    set_type: setType,
    reps: lastSet?.reps ?? null,
    weight:
      nextRampedWeight(draft, exercise, setType, weightUnit) ??
      lastSet?.weight ??
      null,
    duration: lastSet?.duration ?? null,
    distance: lastSet?.distance ?? null,
    rest_time: lastSet?.rest_time ?? DEFAULT_REST_SECONDS,
    notes: lastSet?.notes ?? null,
    rpe: lastSet?.rpe ?? null,
    completed: false,
    completed_at: null,
  };

  const exercises = draft.exercises.map((currentExercise, index) => {
    if (index !== exerciseIndex) {
      return currentExercise;
    }
    return {
      ...currentExercise,
      sets: [...currentExercise.sets, newSet].map((set, setIndex) => ({
        ...set,
        set_number: setIndex + 1,
      })),
    };
  });

  const nextDraft: WorkoutPlaybackDraft = {
    ...draft,
    exercises,
  };

  if (exercise.sets.length === 0) {
    nextDraft.active_exercise_index = exerciseIndex;
    nextDraft.active_set_index = 0;
  }

  return touchDraft(nextDraft);
}

/** Two set lists with the same sets, field for field. */
function sameSets(
  a: readonly WorkoutPlaybackSetDraft[],
  b: readonly WorkoutPlaybackSetDraft[]
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((set, index) => {
    const other = b[index];
    if (set === other) return true;
    if (other === undefined) return false;
    const keys = new Set([...Object.keys(set), ...Object.keys(other)]);
    return [...keys].every(
      (key) =>
        set[key as keyof WorkoutPlaybackSetDraft] ===
        other[key as keyof WorkoutPlaybackSetDraft]
    );
  });
}

/**
 * The load pass's results put into the draft as it is now. The pass waits on
 * the network while the player stays usable. An exercise whose sets the lifter
 * changed after it started (a set logged or edited, the exercise replaced,
 * moved or removed) keeps what the lifter did. Any other exercise takes the
 * fields the pass changed and keeps the rest as they are now, so moving
 * between its sets (which stamps its start time) loses nothing.
 */
export function mergeLoadAdjustments(
  current: readonly WorkoutPlaybackExerciseDraft[],
  started: readonly WorkoutPlaybackExerciseDraft[],
  adjusted: readonly WorkoutPlaybackExerciseDraft[]
): WorkoutPlaybackExerciseDraft[] {
  return current.map((exercise, index) => {
    const before = started[index];
    const result = adjusted[index];
    if (before === undefined || result === undefined) return exercise;
    if (exercise === before) return result;
    if (
      exercise.exercise_id !== before.exercise_id ||
      !sameSets(exercise.sets, before.sets)
    ) {
      return exercise;
    }
    const merged: WorkoutPlaybackExerciseDraft = { ...exercise };
    for (const key of Object.keys(result) as (keyof typeof result)[]) {
      if (result[key] !== before[key]) {
        Object.assign(merged, { [key]: result[key] });
      }
    }
    return merged;
  });
}

/**
 * What a draft exercise's targets are worked out from (#4172): the sets of
 * this exercise's most recent prior session, the sessions before it (newest
 * first, for counting consecutive failures) and its adaptive coaching signal.
 * All empty for an exercise with no history.
 */
export interface DraftExerciseHistory {
  previousSets?: readonly ExerciseRecentSessionSet[];
  earlierSessions?: readonly (readonly ExerciseRecentSessionSet[])[];
  signal?: ExerciseCoachingSignal | null;
}

/** The workout-wide inputs of {@link resolveDraftExerciseTargets}. */
export interface DraftTargetOptions {
  /** The account's weight unit preference (`kg`, `lbs`, `st_lbs`). */
  weightUnit: string | null | undefined;
  workoutFormat: WorkoutFormat;
  /** The plate inventory, for a barbell exercise's empty bar. */
  inventory: Pick<PlateInventoryConfig, 'unit' | 'bars'> | null;
  /** The bar or machine remembered for this exercise, which sets the bar. */
  link?: ExerciseEquipmentLinkRef | null;
  /** Lighter lifting on the way back from time off, while it lasts. */
  returnEase?: LiveAssumeSources['returnEase'];
}

/** One exercise's targets, with and without adaptive coaching. */
export interface DraftExerciseTargets {
  /** The exercise with its targets, adaptive coaching applied. */
  exercise: WorkoutPlaybackExerciseDraft;
  /** The same targets without adaptive coaching ("use my usual"). */
  usual: WorkoutPlaybackExerciseDraft;
  /** The adaptive adjustment that went into `exercise`. */
  adaptive: AdaptiveAdjustment;
  /** Kg the progression engine itself adds, before adaptive coaching. */
  engineIncrementKg: number | null;
}

const PROGRESSION_MODES = [
  'rep_goal',
  'fixed',
  'step_load',
  'manual',
  'double_progression',
] as const;

/** The preset's progression and ramp settings the draft exercise carries. */
function draftExerciseConfig(
  exercise: WorkoutPlaybackExerciseDraft
): LiveExerciseConfig {
  const mode = PROGRESSION_MODES.find((m) => m === exercise.progression_mode);
  return liveExerciseConfigFromPreset({
    machine: exercise.machine ?? null,
    progression_mode: mode ?? null,
    rep_goal: exercise.rep_goal ?? null,
    increment_type:
      exercise.increment_type === 'weight' || exercise.increment_type === 'reps'
        ? exercise.increment_type
        : null,
    increment_value: exercise.increment_value ?? null,
    equipment_brand: exercise.equipment_brand ?? null,
    ramp_increment: exercise.ramp_increment ?? null,
    failures_allowed: exercise.failures_allowed ?? null,
    deload_percent: exercise.deload_percent ?? null,
    amrap_bonus_reps: exercise.amrap_bonus_reps ?? null,
    amrap_bonus_multiplier: exercise.amrap_bonus_multiplier ?? null,
    rep_range_min: exercise.rep_range_min ?? null,
    rep_step: exercise.rep_step ?? null,
  });
}

/**
 * The exercise's sets as `resolveLiveSetTargets` resolved them: each set's
 * weight, reps, duration and distance replaced by its target, and the ramp's
 * base weight kept for sets added later. The plan is one of the sources, so a
 * field only empties when nothing (plan, history or the set before) gives it
 * a value, or when a saved warm-up has no loadable step under today's working
 * weight. In a clock-driven workout (`clockDriven`) the planned work time and
 * reps stay, since the interval timer runs on them. Returns the same object
 * when nothing changes.
 */
function withTargets(
  exercise: WorkoutPlaybackExerciseDraft,
  targets: LiveSetTargets,
  rampActive: boolean,
  clockDriven: boolean
): WorkoutPlaybackExerciseDraft {
  let changed = false;
  const sets = exercise.sets.map((set, index) => {
    const target = targets.values[index];
    if (target == null) return set;
    const next = {
      ...set,
      weight: target.weight,
      // A clock-driven workout's timer runs on the plan's work time and reps,
      // as the mobile interval timer does, not on last session's.
      reps: clockDriven ? set.reps : target.reps,
      duration: clockDriven
        ? (set.duration ?? null)
        : (target.duration ?? null),
      distance: target.distance ?? null,
    };
    if (
      next.weight === set.weight &&
      next.reps === set.reps &&
      next.duration === (set.duration ?? null) &&
      next.distance === (set.distance ?? null)
    ) {
      return set;
    }
    changed = true;
    return next;
  });
  const rampBase = rampActive
    ? (sets[weightRampStepIndexes(sets).indexOf(0)]?.weight ?? null)
    : null;
  const rampBaseWeight = rampBase != null && rampBase > 0 ? rampBase : null;
  if (rampBaseWeight != null && rampBaseWeight !== exercise.ramp_base_weight) {
    changed = true;
  }
  if (!changed) return exercise;
  return rampBaseWeight != null
    ? { ...exercise, sets, ramp_base_weight: rampBaseWeight }
    : { ...exercise, sets };
}

/**
 * A draft exercise's targets per set (#4172), worked out by the shared
 * `resolveLiveSetTargets`, the code the mobile app's live workout and the
 * server's suggested-targets endpoint use, so all three suggest the same
 * weights and reps: last session's values (bumped, deloaded or adapted as its
 * progression settings and coaching signal say), else the preset's, with the
 * ramp, the saved warm-ups and the machine's weight stack applied. The draft's
 * set values are the plan. The web has no warm-up rounding setting, so saved
 * warm-ups round to the default plate or dumbbell step.
 */
export function resolveDraftExerciseTargets(
  exercise: WorkoutPlaybackExerciseDraft,
  history: DraftExerciseHistory,
  options: DraftTargetOptions
): DraftExerciseTargets {
  const unit = workoutWeightUnit(options.weightUnit);
  const sessionExercise: SetTargetExercise = {
    id: '0',
    exercise_id: exercise.exercise_id,
    sets: exercise.sets.map((set, index) => ({
      id: String(index),
      set_type: set.set_type ?? null,
      weight: null,
      reps: null,
      duration: null,
      distance: null,
    })),
  };
  const config = draftExerciseConfig(exercise);
  const { plannedSetValues, exerciseConfigs } = keyLiveStartInputs(
    [sessionExercise],
    [
      exercise.sets.map((set) => ({
        weight: set.weight ?? null,
        reps: set.reps ?? null,
        duration: set.duration ?? null,
        distance: set.distance ?? null,
      })),
    ],
    withWarmupScaling(
      [config],
      [exercise.equipment],
      {},
      options.inventory,
      unit,
      [options.link]
    )
  );
  const sources: LiveAssumeSources = {
    plannedSetValues,
    exerciseConfigs,
    weightUnit: unit,
    workoutFormat: options.workoutFormat,
    coachingSignals:
      exercise.exercise_id != null
        ? { [exercise.exercise_id]: history.signal ?? null }
        : {},
    returnEase: options.returnEase ?? null,
  };
  const earlierSessions = history.earlierSessions ?? [];
  const adapted = resolveLiveSetTargets(
    sessionExercise,
    history.previousSets,
    sources,
    earlierSessions
  );
  const usual = resolveLiveSetTargets(
    sessionExercise,
    history.previousSets,
    { ...sources, declinedAdaptive: { [sessionExercise.id]: true } },
    earlierSessions
  );
  const clockDriven = options.workoutFormat !== 'standard';
  const rampActive = !clockDriven && isWeightRampActive(config.ramp_increment);
  return {
    exercise: withTargets(exercise, adapted, rampActive, clockDriven),
    usual: withTargets(exercise, usual, rampActive, clockDriven),
    adaptive: adapted.adaptive,
    engineIncrementKg: progressionIncrementKgFor(config, adapted.progression),
  };
}

/**
 * Append drop sets after the exercise's last working set with a weight
 * (warm-up and earlier drop sets are skipped), rounded in the lifter's
 * display unit. Weights stay editable like any other set.
 */
export function addDropSetsToWorkoutExercise(
  draft: WorkoutPlaybackDraft,
  exerciseIndex: number,
  weightUnit: 'kg' | 'lbs'
): WorkoutPlaybackDraft {
  const exercise = draft.exercises[exerciseIndex];
  if (!exercise) {
    return draft;
  }
  const baseSet = exercise.sets[findDropSetBaseIndex(exercise.sets)];
  if (!baseSet) {
    return draft;
  }
  const dropWeights = calculateDropSetWeightsKg(
    Number(baseSet.weight),
    weightUnit
  );

  const lastSet = exercise.sets[exercise.sets.length - 1];
  const newSets: WorkoutPlaybackSetDraft[] = dropWeights.map((w, idx) => ({
    set_number: exercise.sets.length + idx + 1,
    set_type: 'Drop Set',
    reps: lastSet?.reps ?? null,
    weight: w,
    duration: null,
    distance: null,
    rest_time: lastSet?.rest_time ?? DEFAULT_REST_SECONDS,
    notes: null,
    rpe: null,
    rir: null,
    completed: false,
    completed_at: null,
  }));

  const exercises = draft.exercises.map((currentExercise, index) => {
    if (index !== exerciseIndex) {
      return currentExercise;
    }
    return {
      ...currentExercise,
      sets: [...currentExercise.sets, ...newSets].map((set, setIndex) => ({
        ...set,
        set_number: setIndex + 1,
      })),
    };
  });

  return touchDraft({
    ...draft,
    exercises,
  });
}

export function removeWorkoutSetFromExercise(
  draft: WorkoutPlaybackDraft,
  pointer: WorkoutSetPointer
): WorkoutPlaybackDraft {
  const exercise = draft.exercises[pointer.exerciseIndex];
  if (!exercise || exercise.sets.length <= 1) {
    return draft;
  }

  const exercises = draft.exercises.map((currentExercise, exerciseIndex) => {
    if (exerciseIndex !== pointer.exerciseIndex) {
      return currentExercise;
    }

    return {
      ...currentExercise,
      sets: currentExercise.sets
        .filter((_, setIndex) => setIndex !== pointer.setIndex)
        .map((set, setIndex) => ({
          ...set,
          set_number: setIndex + 1,
        })),
    };
  });

  const nextDraft: WorkoutPlaybackDraft = {
    ...draft,
    exercises,
  };

  if (nextDraft.active_exercise_index === pointer.exerciseIndex) {
    if (nextDraft.active_set_index > pointer.setIndex) {
      nextDraft.active_set_index -= 1;
    } else if (nextDraft.active_set_index === pointer.setIndex) {
      const remainingSets =
        nextDraft.exercises[pointer.exerciseIndex]?.sets.length ?? 0;
      nextDraft.active_set_index = Math.max(
        0,
        Math.min(pointer.setIndex, remainingSets - 1)
      );
    }
  }

  const nextPointer = getCurrentWorkoutSetPointer(nextDraft);
  const previousActiveExerciseIndex = draft.active_exercise_index;
  nextDraft.active_exercise_index = nextPointer.exerciseIndex;
  nextDraft.active_set_index = nextPointer.setIndex;

  if (nextDraft.rest_timer.target_exercise_index === pointer.exerciseIndex) {
    const targetSetIndex = nextDraft.rest_timer.target_set_index;

    if (targetSetIndex === pointer.setIndex) {
      nextDraft.rest_timer = {
        ...nextDraft.rest_timer,
        state: 'idle',
        remaining_seconds: nextDraft.rest_timer.duration_seconds,
        target_end_timestamp_ms: null,
        target_exercise_index: undefined,
        target_set_index: undefined,
      };
    } else if (
      typeof targetSetIndex === 'number' &&
      targetSetIndex > pointer.setIndex
    ) {
      nextDraft.rest_timer = {
        ...nextDraft.rest_timer,
        target_set_index: targetSetIndex - 1,
      };
    }
  }

  return syncActiveExerciseTiming(
    nextDraft,
    previousActiveExerciseIndex,
    nextPointer.exerciseIndex
  );
}

function getNextIncompletePointer(
  draft: WorkoutPlaybackDraft,
  fromPointer: WorkoutSetPointer
): WorkoutSetPointer | null {
  const pointers = listWorkoutSetPointers(draft);
  const currentIndex = getPointerIndex(pointers, fromPointer);
  if (currentIndex < 0) {
    return null;
  }

  for (let i = currentIndex + 1; i < pointers.length; i += 1) {
    const pointer = pointers[i];
    if (pointer && !getSetByPointer(draft, pointer)?.completed) {
      return pointer;
    }
  }

  for (let i = 0; i < currentIndex; i += 1) {
    const pointer = pointers[i];
    if (pointer && !getSetByPointer(draft, pointer)?.completed) {
      return pointer;
    }
  }

  return null;
}

/**
 * Switch one exercise between its adapted and usual sets ("use my usual").
 * Only sets not yet completed change; a completed set keeps what was done.
 */
export function setWorkoutAdaptiveDeclined(
  draft: WorkoutPlaybackDraft,
  exerciseIndex: number,
  declined: boolean
): WorkoutPlaybackDraft {
  const exercise = draft.exercises[exerciseIndex];
  const adaptive = exercise?.adaptive;
  if (!exercise || !adaptive || adaptive.declined === declined) return draft;
  const variant = declined ? adaptive.usual : adaptive.adapted;
  const sets = exercise.sets.map((set, index) => {
    const target = variant.sets[index];
    if (set.completed || !target) return set;
    return { ...set, weight: target.weight, reps: target.reps };
  });
  const exercises = draft.exercises.map((entry, index) =>
    index === exerciseIndex
      ? {
          ...entry,
          sets,
          ramp_base_weight: variant.ramp_base_weight,
          adaptive: { ...adaptive, declined },
        }
      : entry
  );
  return touchDraft({ ...draft, exercises });
}

/**
 * Swap the exercise at `exerciseIndex` for `exercise` in place, keeping its
 * position and notes. Mirrors mobile's `replaceExercise`: the
 * old sets described a different movement, so they reset to one default set
 * for the new exercise's modality, and the replaced exercise's progression
 * and ramp settings are dropped rather than applied to the new one.
 */
export function replaceExerciseInWorkoutDraft(
  draft: WorkoutPlaybackDraft,
  exerciseIndex: number,
  exercise: Exercise
): WorkoutPlaybackDraft {
  const current = draft.exercises[exerciseIndex];
  if (!current) return draft;
  const modality = resolveExerciseModality(
    exercise.modality,
    exercise.category
  );
  const defaultSet = defaultSetForModality(modality);
  const replaced: WorkoutPlaybackExerciseDraft = {
    exercise_id: exercise.id,
    exercise_name: exercise.name,
    modality,
    load_convention: exercise.load_convention ?? null,
    distance_unit: exercise.distance_unit ?? null,
    image_url: firstExerciseImage(exercise.images),
    images: exercise.images ?? undefined,
    instructions: exercise.instructions ?? undefined,
    notes: current.notes,
    started_at: current.started_at,
    ended_at: current.ended_at,
    workout_plan_assignment_id: current.workout_plan_assignment_id,
    ramp_increment: null,
    ramp_base_weight: null,
    mechanic: exercise.mechanic ?? null,
    category: exercise.category ?? null,
    equipment: exercise.equipment ?? undefined,
    adaptive: null,
    suggest_variation: false,
    round_sets_count: 1,
    sets: [
      {
        ...defaultSet,
        set_number: 1,
        set_type: defaultSet.set_type ?? 'Working Set',
        duration: defaultSet.duration ?? null,
        distance: null,
        rest_time: current.sets[0]?.rest_time ?? DEFAULT_REST_SECONDS,
        notes: null,
        rpe: null,
        completed: false,
        completed_at: null,
      },
    ],
  };
  const exercises = draft.exercises.map((entry, index) =>
    index === exerciseIndex ? replaced : entry
  );
  const isActive = draft.active_exercise_index === exerciseIndex;
  return touchDraft({
    ...draft,
    exercises,
    active_set_index: isActive ? 0 : draft.active_set_index,
  });
}

export function completeCurrentWorkoutSet(
  draft: WorkoutPlaybackDraft
): WorkoutPlaybackDraft {
  const currentPointer = getCurrentWorkoutSetPointer(draft);
  const currentSet = getSetByPointer(draft, currentPointer);
  if (!currentSet || currentSet.completed) {
    return draft;
  }

  let nextDraft = updateSetAtPointer(draft, currentPointer, (set) => ({
    ...set,
    completed: true,
    completed_at: new Date().toISOString(),
  }));

  const nextPointer = getNextIncompletePointer(nextDraft, currentPointer);
  if (!nextPointer) {
    return nextDraft;
  }

  nextDraft = setWorkoutPlaybackPointer(nextDraft, nextPointer);
  return nextDraft;
}

export function setWorkoutPlaybackRestTimer(
  draft: WorkoutPlaybackDraft,
  restTimer: WorkoutPlaybackRestTimer
): WorkoutPlaybackDraft {
  return touchDraft({ ...draft, rest_timer: restTimer });
}

function toNullableNumber(value: number | null | undefined): number | null {
  return value === undefined ? null : value;
}

function deriveExerciseDurationMinutes(
  exercise: WorkoutPlaybackExerciseDraft,
  nowMs: number = Date.now()
): number {
  const startMs = exercise.started_at ? Date.parse(exercise.started_at) : NaN;
  if (!Number.isNaN(startMs)) {
    const endMs = exercise.ended_at ? Date.parse(exercise.ended_at) : nowMs;
    if (!Number.isNaN(endMs) && endMs >= startMs) {
      return (endMs - startMs) / 60000;
    }
  }

  return setsDurationMinutes(exercise.sets);
}

export function addRoundToWorkoutDraft(
  draft: WorkoutPlaybackDraft
): WorkoutPlaybackDraft {
  const exercises = draft.exercises.map((exercise) => {
    const roundSetsCount = Math.max(1, exercise.round_sets_count || 1);
    const templateSets = exercise.sets.slice(-roundSetsCount);
    const fallbackSet: WorkoutPlaybackSetDraft = {
      set_number: 1,
      set_type: 'Working Set',
      reps: 10,
      weight: 0,
      duration: null,
      distance: null,
      rest_time: null,
      notes: null,
      rpe: null,
      completed: false,
      completed_at: null,
    };

    const sources = templateSets.length > 0 ? templateSets : [fallbackSet];
    const newSets: WorkoutPlaybackSetDraft[] = sources.map((set, idx) => ({
      ...set,
      set_number: exercise.sets.length + idx + 1,
      completed: false,
      completed_at: null,
      started_at: undefined,
    }));

    return {
      ...exercise,
      sets: [...exercise.sets, ...newSets],
    };
  });

  const nextRounds = (draft.interval_rounds_completed ?? 0) + 1;

  return touchDraft({
    ...draft,
    exercises,
    interval_rounds_completed: nextRounds,
  });
}

export function decrementRoundFromWorkoutDraft(
  draft: WorkoutPlaybackDraft
): WorkoutPlaybackDraft {
  const currentRounds = draft.interval_rounds_completed ?? 0;
  if (currentRounds <= 0) return draft;

  const exercises = draft.exercises.map((exercise) => {
    const roundSetsCount = Math.max(1, exercise.round_sets_count || 1);
    if (exercise.sets.length > roundSetsCount) {
      return {
        ...exercise,
        sets: exercise.sets.slice(0, -roundSetsCount),
      };
    }
    return exercise;
  });

  const nextDraft: WorkoutPlaybackDraft = {
    ...draft,
    exercises,
    interval_rounds_completed: Math.max(0, currentRounds - 1),
  };

  const nextPointer = getCurrentWorkoutSetPointer(nextDraft);
  nextDraft.active_exercise_index = nextPointer.exerciseIndex;
  nextDraft.active_set_index = nextPointer.setIndex;

  return touchDraft(nextDraft);
}

function buildSessionExercisesFromDraft(
  draft: WorkoutPlaybackDraft,
  timezone: string
): CreatePresetSessionRequest['exercises'] {
  const exercises = draft.exercises
    .map((exercise, exerciseIndex) => {
      const completedSets = exercise.sets.filter((set) => set.completed);
      if (completedSets.length === 0) {
        return null;
      }

      let entryTime: string | null = null;
      const startTimestamp = draft.started_at;
      if (startTimestamp) {
        try {
          const hm = instantHourMinute(startTimestamp, timezone);
          entryTime = `${String(hm.hour).padStart(2, '0')}:${String(hm.minute).padStart(2, '0')}`;
        } catch (e) {
          console.error('Failed to parse draft started_at:', e);
        }
      }

      return {
        // Resumed drafts carry the persisted child-entry id so the finish
        // update reconciles rows in place; fresh drafts omit it.
        ...(exercise.entry_id ? { id: exercise.entry_id } : {}),
        exercise_id: exercise.exercise_id,
        sort_order: exerciseIndex,
        // A split-clock exercise lasted as long as its splits, not from when
        // the player opened until the save.
        duration_minutes:
          splitDurationMinutes(draft, exercise) ??
          deriveExerciseDurationMinutes(exercise),
        notes: exercise.notes ?? null,
        entry_time: entryTime,
        workout_plan_assignment_id: exercise.workout_plan_assignment_id ?? null,
        // Only for one started with fewer sets, as older servers refuse the key.
        ...(exercise.planned_set_count !== undefined
          ? { planned_set_count: exercise.planned_set_count }
          : {}),
        sets: completedSets.map((set, setIndex) => ({
          // A resumed set keeps its stored row (and so its side) on finish.
          ...(set.id != null ? { id: set.id } : {}),
          set_number: setIndex + 1,
          set_type: set.set_type ?? null,
          reps: toNullableNumber(set.reps),
          weight: toNullableNumber(set.weight),
          duration: toNullableNumber(set.duration),
          distance: toNullableNumber(set.distance),
          rest_time: toNullableNumber(set.rest_time),
          notes: set.notes ?? null,
          rpe: toNullableNumber(set.rpe),
          rir: toNullableNumber(set.rir),
          // Sent only for a set that has one, as older servers refuse the key.
          ...(set.side ? { side: set.side } : {}),
          ...(set.planned ? { planned: set.planned } : {}),
          // `?? null` also covers persisted drafts that predate the field.
          completed_at: set.completed_at ?? null,
          // Sent only for a set that has one, as older servers refuse the key.
          ...(set.started_at ? { started_at: set.started_at } : {}),
          // Web playback makes no PR claims — drafts never carry PRs, and the
          // server owns PR detection. Always false on create.
          is_pr: false,
        })),
      };
    })
    .filter((exercise): exercise is NonNullable<typeof exercise> => !!exercise);
  return exercises;
}

export function buildPresetSessionCreateRequestFromDraft(
  draft: WorkoutPlaybackDraft,
  timezone: string
): CreatePresetSessionRequest {
  const exercises = buildSessionExercisesFromDraft(draft, timezone);

  const primaryPlanAssignmentId =
    draft.workout_plan_assignment_id ||
    draft.exercises.find((e) => e.workout_plan_assignment_id)
      ?.workout_plan_assignment_id ||
    null;

  const numericPresetId =
    draft.preset_id && !Number.isNaN(Number(draft.preset_id))
      ? Number(draft.preset_id)
      : null;

  const activityDetails: NonNullable<
    CreatePresetSessionRequest['activity_details']
  > = [];
  if (draft.workout_format && draft.workout_format !== 'standard') {
    const split = draftSplitSummary(draft);
    // A finished split clock is the time; saving later must not add to it.
    const elapsedSeconds = split?.finished
      ? split.totalSeconds
      : draft.started_at
        ? Math.max(
            0,
            Math.floor((Date.now() - Date.parse(draft.started_at)) / 1000)
          )
        : 0;
    const splitKind = draftSplitClockKind(draft);

    let scoreType: 'time' | 'rounds_reps' | 'total_reps' | 'completion' =
      'completion';
    if (draft.workout_format === 'amrap') {
      scoreType = 'rounds_reps';
    } else if (draft.workout_format === 'for_time') {
      scoreType = 'time';
    } else if (
      draft.workout_format === 'emom' ||
      draft.workout_format === 'tabata'
    ) {
      scoreType = 'rounds_reps';
    }

    activityDetails.push({
      provider_name: 'sparky',
      detail_type: 'wod_score',
      detail_data: {
        workout_format: draft.workout_format,
        time_cap_seconds: draft.time_cap_seconds ?? null,
        score_type: scoreType,
        rounds_completed: draft.interval_rounds_completed ?? 0,
        reps_completed: draft.interval_reps_completed ?? 0,
        elapsed_seconds: elapsedSeconds,
        status: draft.interval_status ?? 'rx',
        scaling_notes: draft.interval_scaling_notes ?? null,
        ...(splitKind ? { kind: splitKind } : {}),
        ...(splitKind && draft.split_target_seconds
          ? { target_seconds: draft.split_target_seconds }
          : {}),
      },
    });
  }

  return {
    workout_preset_id: numericPresetId,
    name: draft.name,
    description: draft.description,
    notes: draft.notes,
    location: draft.location?.trim().slice(0, 255) || null,
    entry_date: draft.entry_date,
    source: draft.source,
    exercises,
    workoutPlanAssignmentId: primaryPlanAssignmentId,
    // #1995 phase 1: the web player saves once, at the end, so the created
    // session is born finished and derives completed/partial from its sets.
    finished_at: nowIso(),
    activity_details: activityDetails.length > 0 ? activityDetails : undefined,
  };
}

/**
 * The finish payload for a session resumed from the server (#1995 phase 1).
 * Reuses the same exercise mapping as the create builder, adds the persisted
 * child ids it carries, and presents the last-seen revision so a concurrent
 * edit from another device is refused with 409 instead of overwritten.
 */
export function buildPresetSessionUpdateRequestFromDraft(
  draft: WorkoutPlaybackDraft,
  timezone: string
): UpdatePresetSessionRequest {
  const update: UpdatePresetSessionRequest = {
    notes: draft.notes,
    exercises: buildSessionExercisesFromDraft(draft, timezone),
    finished_at: nowIso(),
  };
  if (draft.revision != null) {
    update.revision = Number(draft.revision);
  }
  // A resumed race keeps its saved score's status and notes but takes the new
  // total, under the provider it was saved with so the old row is replaced.
  const saved = draft.split_saved_score;
  if (saved) {
    const split = draftSplitSummary(draft);
    const elapsed = split?.finished
      ? split.totalSeconds
      : draft.started_at
        ? Math.max(
            0,
            Math.floor((Date.now() - Date.parse(draft.started_at)) / 1000)
          )
        : null;
    update.activity_details = [
      {
        provider_name: saved.provider_name,
        detail_type: 'wod_score',
        detail_data: {
          ...saved.detail_data,
          ...(elapsed != null ? { elapsed_seconds: elapsed } : {}),
        },
      },
    ];
  }
  return update;
}

type SavedSplitData = { kind?: string; target_seconds?: number | null };

/** The split-clock score saved with a session, when it has one. */
function savedSplitClock(
  session: PresetSessionResponse
): SavedSplitScore | null {
  const detail = (session.activity_details ?? []).find(
    (d) => d.detail_type === 'wod_score'
  );
  const data = detail?.detail_data as SavedSplitData | undefined;
  if (!detail || !data) return null;
  if (data.kind !== 'split_clock' && data.kind !== 'hybrid_race') return null;
  return {
    provider_name: detail.provider_name,
    detail_data: data as Record<string, unknown>,
  };
}

/**
 * Rebuilds a playable draft from a saved session (#1995 phase 1), so a
 * partial workout can be resumed in the player. Sets already checked off
 * keep their completion timestamps; the pointer lands on the first
 * incomplete set.
 */
export function createWorkoutPlaybackDraftFromSession(
  session: PresetSessionResponse
): WorkoutPlaybackDraft | null {
  const createdAt = nowIso();
  const exercises: WorkoutPlaybackExerciseDraft[] = (
    session.exercises ?? []
  ).map((exercise, exerciseIndex) => ({
    entry_id: exercise.id,
    exercise_id: exercise.exercise_id ?? null,
    exercise_name:
      exercise.exercise_snapshot?.name ??
      (exercise as { name?: string | null }).name ??
      `Exercise ${exerciseIndex + 1}`,
    image_url: firstExerciseImage(
      (exercise as { image_url?: string | null }).image_url
    ),
    // Without it a resumed cardio session loses its distance and m:ss inputs.
    // Only cardio is restored: the player picks other timed inputs (a loaded
    // hold) from the recorded set values when the modality is unset.
    modality:
      resolveExerciseModality(
        exercise.exercise_snapshot?.modality,
        exercise.exercise_snapshot?.category
      ) === 'duration_distance'
        ? 'duration_distance'
        : undefined,
    load_convention: exercise.exercise_snapshot?.load_convention ?? null,
    distance_unit: exercise.exercise_snapshot?.distance_unit ?? null,
    notes: exercise.notes ?? null,
    started_at: null,
    ended_at: null,
    workout_plan_assignment_id: exercise.workout_plan_assignment_id ?? null,
    sets: (exercise.sets ?? []).map((set, setIndex) => ({
      id: set.id,
      side: set.side ?? null,
      planned: set.planned ?? null,
      set_number: set.set_number ?? setIndex + 1,
      set_type: set.set_type ?? 'Working Set',
      reps: set.reps ?? null,
      weight: set.weight ?? null,
      duration: set.duration ?? null,
      distance: set.distance ?? null,
      rest_time: set.rest_time ?? DEFAULT_REST_SECONDS,
      notes: set.notes ?? null,
      rpe: set.rpe ?? null,
      rir: (set as { rir?: number | null }).rir ?? null,
      completed: set.completed_at != null,
      completed_at: set.completed_at ?? null,
      ...(set.started_at ? { started_at: set.started_at } : {}),
    })),
    round_sets_count: Math.max(1, (exercise.sets ?? []).length),
  }));

  if (exercises.length === 0) {
    return null;
  }

  const firstCompletedAt = exercises
    .flatMap((exercise) => exercise.sets)
    .map((set) => set.completed_at)
    .filter((value): value is string => value != null)
    .sort()[0];

  // A saved split-clock race resumes on its clock, so the parts still to do
  // can be timed too. Only the kind and target are saved with the score.
  const split = savedSplitClock(session);
  const splitStartedAt = exercises
    .flatMap((exercise) => exercise.sets)
    .map((set) => set.started_at)
    .filter((value): value is string => value != null)
    .sort()[0];

  const draft: WorkoutPlaybackDraft = {
    version: 1,
    preset_id: String(session.workout_preset_id ?? ''),
    name: session.name,
    description: session.description ?? null,
    entry_date: session.entry_date ?? new Date().toISOString().slice(0, 10),
    notes: session.notes ?? null,
    location: session.location ?? null,
    source: 'sparky',
    workout_format: split ? 'for_time' : 'standard',
    ...(split
      ? {
          split_clock: true,
          split_started_at: splitStartedAt ?? null,
          split_target_seconds:
            (split.detail_data as SavedSplitData).target_seconds ?? null,
          split_saved_score: split,
        }
      : {}),
    active_exercise_index: 0,
    active_set_index: 0,
    rest_timer: DEFAULT_REST_TIMER,
    exercises,
    // The elapsed clock keeps the original start when any set was already
    // checked off, so a resumed session doesn't look brand new.
    started_at: firstCompletedAt ?? createdAt,
    updated_at: createdAt,
    session_id: session.id,
    revision: session.revision ?? 1,
  };

  const pointer = fallbackPointer(draft);
  draft.active_exercise_index = pointer.exerciseIndex;
  draft.active_set_index = pointer.setIndex;

  return draft;
}
