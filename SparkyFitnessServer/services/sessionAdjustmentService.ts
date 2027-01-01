import {
  HEAVY_LEG_SETS,
  addDays,
  hardSetsByMuscle,
  instantToDay,
  isPlannedEntryRow,
  planSessionAdjustment,
  resolveExerciseModality,
  sessionLegSets,
  withRecoveryCorrections,
  type AdjustableExercise,
  type AdjustmentCandidate,
  type RunAhead,
  type SessionAdjustmentRequest,
  type SessionAdjustmentResponse,
  type WorkoutPresetExerciseResponse,
  type WorkoutPresetResponse,
} from '@workspace/shared';
import {
  getActivePlanPresetIds,
  getExerciseFacts,
  getPerformedExercises,
  getPlannedSessionContext,
  type ExerciseFacts,
  type PerformedExerciseRow,
} from '../models/sessionAdjustmentRepository.js';
import { log } from '../config/logging.js';
import {
  getAdaptiveSuggestionsSetting,
  getSessionAdjustmentsSetting,
} from '../models/workoutFeedbackRepository.js';
import workoutPlanTemplateRepository from '../models/workoutPlanTemplateRepository.js';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { ALTERNATIVES_RECENCY_DAYS } from './exerciseAlternativesService.js';
import { loadMuscleRecovery } from './muscleRecoveryService.js';
import { buildFitnessFatigue } from './reportService.js';
import { getRunAhead } from './runAheadService.js';

export class PlannedWorkoutNotFoundError extends Error {
  constructor() {
    super('Workout not found');
    this.name = 'PlannedWorkoutNotFoundError';
  }
}

type PresetExercise = WorkoutPresetExerciseResponse;

const NOT_ADJUSTABLE: SessionAdjustmentResponse = {
  available: false,
  changes: [],
  fits_time: null,
  estimated_minutes: null,
};

function toAdjustable(
  exercise: PresetExercise,
  facts: ReadonlyMap<string, ExerciseFacts>
): AdjustableExercise {
  const known = facts.get(exercise.exercise_id);
  return {
    exercise_id: exercise.exercise_id,
    exercise_name: exercise.exercise_name,
    primary_muscles: known?.primary_muscles ?? [],
    secondary_muscles: known?.secondary_muscles ?? [],
    equipment: known?.equipment ?? exercise.equipment ?? [],
    modality: resolveExerciseModality(exercise.modality, exercise.category),
    progression_mode: exercise.progression_mode,
    sets: exercise.sets,
  };
}

/** An exercise from the diary, with the sets of the last time it was done. */
function historyCandidate(
  row: PerformedExerciseRow
): AdjustmentCandidate<PresetExercise> {
  const modality = resolveExerciseModality(row.modality, row.category);
  const replacement: PresetExercise = {
    // Takes the replaced exercise's id when it is applied.
    id: 0,
    exercise_id: row.id,
    exercise_name: row.name,
    image_url: null,
    category: row.category,
    modality,
    superset_group: null,
    equipment: row.equipment,
    sets: row.sets.map((set, index) => ({
      id: index + 1,
      set_number: index + 1,
      set_type: set.set_type ?? 'normal',
      reps: set.reps,
      weight: set.weight,
      duration: set.duration,
      distance: set.distance,
      rest_time: set.rest_time,
      notes: null,
    })),
  };
  return {
    source: 'history',
    exercise: {
      exercise_id: row.id,
      exercise_name: row.name,
      primary_muscles: row.primary_muscles,
      equipment: row.equipment,
      modality,
      sets: row.sets,
    },
    replacement,
  };
}

/**
 * Whether the person's own seven-night recovery trend is low today. It comes from sleep
 * and heart data that a diary permission does not cover, so for someone acting
 * for them it is not even read: a suggestion alone would give it away.
 */
async function hasLowReadiness(
  userId: string,
  authenticatedUserId: string,
  today: string
): Promise<boolean> {
  if (userId !== authenticatedUserId) return false;
  try {
    const { readiness } = await buildFitnessFatigue(userId, today);
    return readiness.level === 'low';
  } catch (error) {
    // The other suggestions do not depend on it.
    log('warn', 'Session adjustment: could not read readiness:', error);
    return false;
  }
}

/**
 * The run to keep the legs fresh for, looked up only for a heavy leg session.
 * The run program is the owner's alone, so nobody else gets this suggestion.
 */
async function findRunAhead(
  userId: string,
  authenticatedUserId: string,
  today: string,
  exercises: readonly AdjustableExercise[]
): Promise<RunAhead | null> {
  if (
    userId !== authenticatedUserId ||
    sessionLegSets(exercises) < HEAVY_LEG_SETS
  ) {
    return null;
  }
  try {
    return await getRunAhead(userId, today);
  } catch (error) {
    log('warn', 'Session adjustment: could not read planned runs:', error);
    return null;
  }
}

/**
 * Suggested changes to one planned workout. This only loads what the shared
 * rules (`utils/sessionAdjustment.ts`) read; it saves nothing. A session made
 * of several plan assignments is left alone, because a rotating plan needs
 * every one of them logged, and so are timed formats (EMOM, Tabata, ...).
 */
export async function getSessionAdjustment(
  userId: string,
  authenticatedUserId: string,
  request: SessionAdjustmentRequest,
  now: Date = new Date()
): Promise<SessionAdjustmentResponse> {
  const today = instantToDay(now, await loadUserTimezone(userId));
  let presetId = request.workout_preset_id ?? null;
  let planPresetIds: number[] = [];
  if (request.workout_plan_assignment_id !== undefined) {
    const context = await getPlannedSessionContext(
      userId,
      authenticatedUserId,
      request.workout_plan_assignment_id
    );
    if (!context) throw new PlannedWorkoutNotFoundError();
    if (context.session_assignments !== 1) return NOT_ADJUSTABLE;
    presetId = context.workout_preset_id;
    planPresetIds = context.plan_preset_ids;
  } else if (presetId !== null) {
    planPresetIds = await getActivePlanPresetIds(
      userId,
      authenticatedUserId,
      presetId,
      today
    );
  }
  if (presetId === null) return NOT_ADJUSTABLE;

  const [adaptive, adjustments, preset, ...otherPresets] = await Promise.all([
    getAdaptiveSuggestionsSetting(userId, authenticatedUserId),
    getSessionAdjustmentsSetting(userId, authenticatedUserId),
    ...[presetId, ...planPresetIds.filter((id) => id !== presetId)].map(
      (id) =>
        workoutPresetRepository.getWorkoutPresetById(id, userId) as Promise<
          WorkoutPresetResponse | null | undefined
        >
    ),
  ]);
  if (!preset) throw new PlannedWorkoutNotFoundError();
  if (
    !adaptive ||
    !adjustments ||
    (preset.workout_format ?? 'standard') !== 'standard' ||
    preset.exercises.length === 0
  ) {
    return NOT_ADJUSTABLE;
  }

  const planExercises = otherPresets
    .filter((other) => (other?.workout_format ?? 'standard') === 'standard')
    .flatMap((other) => other?.exercises ?? []);
  const [{ recovery, entries }, performed, factRows, lowReadiness] =
    await Promise.all([
      loadMuscleRecovery(userId, authenticatedUserId, now),
      getPerformedExercises(
        userId,
        authenticatedUserId,
        addDays(today, -ALTERNATIVES_RECENCY_DAYS),
        today
      ),
      getExerciseFacts(userId, authenticatedUserId, [
        ...new Set(
          [...preset.exercises, ...planExercises].map((e) => e.exercise_id)
        ),
      ]),
      hasLowReadiness(userId, authenticatedUserId, today),
    ]);
  const facts = new Map(factRows.map((row) => [row.id, row]));
  const latest = new Map<string, PerformedExerciseRow>();
  for (const row of performed) {
    if (latest.has(row.id)) continue;
    // The newest performance. In a session that was started or finished, a
    // row counts only by its own checked sets, and only those are copied.
    const tracked = row.session?.sets.some(
      (set) => Boolean(set.completed_at) || Boolean(set.started_at)
    );
    if (tracked) {
      const done = row.sets.filter((set) => Boolean(set.completed_at));
      if (done.length > 0) latest.set(row.id, { ...row, sets: done });
    } else if (!isPlannedEntryRow(row)) {
      latest.set(row.id, row);
    }
  }

  const exercises = preset.exercises.map((e) => toAdjustable(e, facts));
  const runAhead = await findRunAhead(
    userId,
    authenticatedUserId,
    today,
    exercises
  );
  const { changes, fits_time, estimated_minutes } = planSessionAdjustment({
    exercises,
    candidates: [
      ...planExercises.map((exercise) => ({
        source: 'plan' as const,
        exercise: toAdjustable(exercise, facts),
        replacement: exercise,
      })),
      ...[...latest.values()].map(historyCandidate),
    ],
    recovery: withRecoveryCorrections(recovery, request.corrections ?? {}),
    weeklySets: hardSetsByMuscle(entries),
    minutes: request.minutes,
    runAhead,
    lowReadiness,
  });
  return { available: true, changes, fits_time, estimated_minutes };
}

/** The same for the workout planned today; null when there is none. */
export async function getTodaysSessionAdjustment(
  userId: string,
  authenticatedUserId: string,
  minutes?: number,
  now: Date = new Date()
): Promise<SessionAdjustmentResponse | null> {
  const plans = await workoutPlanTemplateRepository.getActiveWorkoutPlanForDate(
    userId,
    instantToDay(now, await loadUserTimezone(userId))
  );
  const assignment = plans
    .map((plan) => plan.next_assignment)
    .find((next) => next?.workout_preset_id);
  if (!assignment) return null;
  return getSessionAdjustment(
    userId,
    authenticatedUserId,
    { workout_plan_assignment_id: Number(assignment.id), minutes },
    now
  );
}
