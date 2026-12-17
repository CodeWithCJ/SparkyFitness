import {
  DEFAULT_WARMUP_DUMBBELL_ROUNDING,
  DEFAULT_WARMUP_PLATE_ROUNDING,
  buildPresetStartExercises,
  earlierSessionSetsOf,
  expandTimedFormatSets,
  exerciseStatsResponseSchema,
  extractPlannedSetValues,
  historyForExercise,
  inventoryConfigFrom,
  keyLiveStartInputs,
  liveExerciseConfigFromPreset,
  resolveLiveSetTargets,
  storedWeightInUnit,
  withWarmupScaling,
  workoutWeightUnit,
  type ExerciseCoachingSignal,
  type ExerciseRecentSessionSet,
  type ExerciseStatsResponse,
  type LiveAssumeSources,
  type SetTargetExercise,
  type SuggestedSetTargetsResponse,
  type WorkoutPresetResponse,
} from '@workspace/shared';
import { getWorkoutPresetById } from './workoutPresetService.js';
import { getUserPreferences } from './preferenceService.js';
import { getExerciseStats } from './exerciseService.js';
import { getWorkoutCoachingSignals } from './adaptiveWorkoutService.js';
import { getPlateInventory } from '../models/plateInventoryRepository.js';

/**
 * How many exercises' history is read at a time: each read takes three
 * queries, so a long preset doesn't hold a pool connection per query at once
 * (as `getExerciseStatsBatch` does).
 */
const STATS_CONCURRENCY = 5;

/** This preset's recent sessions of each exercise, a few exercises at a time. */
async function statsForExercises(
  userId: string,
  exerciseIds: readonly string[],
  excludePresetEntryId: string | null,
  presetId: number
): Promise<{ exerciseId: string; stats: ExerciseStatsResponse }[]> {
  const results: { exerciseId: string; stats: ExerciseStatsResponse }[] = [];
  for (let start = 0; start < exerciseIds.length; start += STATS_CONCURRENCY) {
    const chunk = exerciseIds.slice(start, start + STATS_CONCURRENCY);
    results.push(
      ...(await Promise.all(
        chunk.map(async (exerciseId) => ({
          exerciseId,
          stats: exerciseStatsResponseSchema.parse(
            await getExerciseStats(
              userId,
              exerciseId,
              excludePresetEntryId,
              presetId
            )
          ),
        }))
      ))
    );
  }
  return results;
}

export class SuggestedTargetsPresetNotFoundError extends Error {
  constructor() {
    super('Workout preset not found.');
    this.name = 'SuggestedTargetsPresetNotFoundError';
  }
}

/**
 * The suggested weight and reps of every set of a preset (#4172), worked out
 * the way the mobile app's live start does: the same sets
 * (`buildPresetStartExercises`, Tabata/EMOM rounds included), the preset's
 * progression settings, the last sessions of this preset, the adaptive
 * signals, the account's weight unit and the plate inventory's bar, all run
 * through `resolveLiveSetTargets`. The phone-only settings ("Use planned
 * values as placeholders", warm-up rounding) take their defaults.
 */
export async function getSuggestedSetTargets(
  userId: string,
  authenticatedUserId: string,
  presetId: number,
  excludePresetEntryId: string | null
): Promise<SuggestedSetTargetsResponse> {
  let preset: WorkoutPresetResponse;
  try {
    // RLS decides who may read the preset (owner, public, family-shared).
    preset = (await getWorkoutPresetById(
      userId,
      presetId
    )) as WorkoutPresetResponse;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'Workout preset not found.'
    ) {
      throw new SuggestedTargetsPresetNotFoundError();
    }
    throw error;
  }

  const [preferences, storedPlates] = await Promise.all([
    getUserPreferences(authenticatedUserId, userId),
    getPlateInventory(userId, authenticatedUserId),
  ]);
  const weightUnit = workoutWeightUnit(preferences?.default_weight_unit);
  const workoutFormat = preset.workout_format ?? 'standard';

  // Rest is not part of a target, so the default rest of an exercise without
  // sets doesn't matter here.
  const startExercises = expandTimedFormatSets(
    buildPresetStartExercises(preset, 0),
    workoutFormat,
    preset.time_cap_seconds ?? null
  );
  // The session the targets are resolved against, as a live start creates it:
  // the plan's values taken off the sets, ids standing in for the server's.
  const sessionExercises: SetTargetExercise[] = startExercises.map(
    (exercise, exerciseIndex) => ({
      id: String(exerciseIndex),
      exercise_id: exercise.exercise_id ?? null,
      sets: exercise.sets.map((set, setIndex) => ({
        id: `${exerciseIndex}:${setIndex}`,
        set_type: set.set_type ?? null,
        weight: null,
        reps: null,
        duration: null,
        distance: null,
      })),
    })
  );
  const { plannedSetValues, exerciseConfigs } = keyLiveStartInputs(
    sessionExercises,
    extractPlannedSetValues(startExercises),
    withWarmupScaling(
      preset.exercises.map(liveExerciseConfigFromPreset),
      preset.exercises.map((exercise) => exercise.equipment),
      {},
      inventoryConfigFrom(storedPlates, weightUnit),
      weightUnit
    )
  );

  const exerciseIds = [
    ...new Set(
      sessionExercises
        .map((exercise) => exercise.exercise_id)
        .filter((id): id is string => typeof id === 'string')
    ),
  ];
  const [statsList, coaching] = await Promise.all([
    statsForExercises(userId, exerciseIds, excludePresetEntryId, presetId),
    exerciseIds.length > 0
      ? getWorkoutCoachingSignals(
          userId,
          authenticatedUserId,
          exerciseIds,
          excludePresetEntryId
        )
      : null,
  ]);

  const previousSessionSets: Record<string, ExerciseRecentSessionSet[]> = {};
  const earlierSessionSets: Record<string, ExerciseRecentSessionSet[][]> = {};
  for (const { exerciseId, stats } of statsList) {
    previousSessionSets[exerciseId] = stats.recentSessions?.[0]?.sets ?? [];
    earlierSessionSets[exerciseId] = earlierSessionSetsOf(stats);
  }
  const signalsById = new Map(
    (coaching?.signals ?? []).map((signal) => [signal.exercise_id, signal])
  );
  const coachingSignals: Record<string, ExerciseCoachingSignal | null> = {};
  for (const exerciseId of exerciseIds) {
    coachingSignals[exerciseId] = signalsById.get(exerciseId) ?? null;
  }

  const sources: LiveAssumeSources = {
    plannedSetValues,
    exerciseConfigs,
    weightUnit,
    workoutFormat,
    coachingSignals,
    earlierSessionSets,
  };

  return {
    preset_id: preset.id,
    workout_format: workoutFormat,
    weight_unit: weightUnit,
    settings: {
      source: 'defaults',
      planned_values_first: false,
      warmup_plate_rounding: DEFAULT_WARMUP_PLATE_ROUNDING[weightUnit],
      warmup_dumbbell_rounding: DEFAULT_WARMUP_DUMBBELL_ROUNDING[weightUnit],
    },
    exercises: sessionExercises.map((exercise, exerciseIndex) => {
      const targets = resolveLiveSetTargets(
        exercise,
        historyForExercise(previousSessionSets, exercise.exercise_id),
        sources
      );
      const startSets = startExercises[exerciseIndex]!.sets;
      return {
        preset_exercise_id: preset.exercises[exerciseIndex]!.id,
        exercise_id: preset.exercises[exerciseIndex]!.exercise_id,
        progression: targets.progression
          ? {
              status: targets.progression.status,
              consecutive_failures:
                targets.progression.consecutiveFailures ?? null,
            }
          : null,
        adaptive: {
          kind: targets.adaptive.kind,
          reason: targets.adaptive.reason,
          load_factor: targets.adaptive.loadFactor,
        },
        increment_kg: targets.progressionIncrementKg,
        deload_factor: targets.progressionLoadFactor,
        sets: targets.values.map((value, setIndex) => ({
          set_number: startSets[setIndex]?.set_number ?? setIndex + 1,
          set_type: startSets[setIndex]?.set_type ?? 'normal',
          weight_kg: value.weight,
          weight:
            typeof value.weight === 'number'
              ? storedWeightInUnit(value.weight, weightUnit)
              : null,
          reps: value.reps,
          duration: value.duration ?? null,
          distance: value.distance ?? null,
        })),
      };
    }),
  };
}
