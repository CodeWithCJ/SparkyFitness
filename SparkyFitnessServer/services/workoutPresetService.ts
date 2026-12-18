import workoutPresetRepository from '../models/workoutPresetRepository.js';
import exerciseRepository from '../models/exerciseRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import { resolveExerciseIdToUuid } from '../utils/uuidUtils.js';
import { ValidationError } from '../utils/errors.js';
import {
  EXERCISE_ENTRY_MAX_SETS,
  EXERCISE_SESSION_MAX_EXERCISES,
  WORKOUT_PRESET_MAX_TOTAL_SETS,
} from '@workspace/shared';

function assertPresetExerciseBounds(exercises: unknown): void {
  if (!Array.isArray(exercises)) {
    throw new ValidationError('exercises must be an array.');
  }
  if (exercises.length > EXERCISE_SESSION_MAX_EXERCISES) {
    throw new ValidationError(
      `exercises must contain at most ${EXERCISE_SESSION_MAX_EXERCISES} items.`
    );
  }
  let totalSets = 0;
  exercises.forEach((exercise: unknown, index: number) => {
    if (!exercise || typeof exercise !== 'object') return;
    const sets = (exercise as { sets?: unknown }).sets;
    if (
      sets !== undefined &&
      (!Array.isArray(sets) || sets.length > EXERCISE_ENTRY_MAX_SETS)
    ) {
      throw new ValidationError(
        `Exercise ${index + 1}: sets must be an array of at most ${EXERCISE_ENTRY_MAX_SETS} items.`
      );
    }
    totalSets += Array.isArray(sets) ? sets.length : 0;
  });
  if (totalSets > WORKOUT_PRESET_MAX_TOTAL_SETS) {
    throw new ValidationError(
      `Workout preset may contain at most ${WORKOUT_PRESET_MAX_TOTAL_SETS} sets in all.`
    );
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function createWorkoutPreset(userId: any, presetData: any) {
  assertPresetExerciseBounds(presetData.exercises);
  // Validate and resolve exercise_ids
  for (const ex of presetData.exercises) {
    ex.exercise_id = await resolveExerciseIdToUuid(ex.exercise_id, userId); // Resolve to UUID
    const exercise = await exerciseRepository.getExerciseById(
      ex.exercise_id,
      userId
    );
    if (!exercise) {
      throw new Error(`Exercise with ID ${ex.exercise_id} not found.`);
    }
    // Ensure duration is a number if it exists
    if (ex.duration !== undefined && typeof ex.duration !== 'number') {
      throw new Error(
        `Duration for exercise ${ex.exercise_id} must be a number.`
      );
    }
  }
  // Ownership always comes from the authenticated request — the body's
  // user_id (if any) is stripped by the schema and must not be trusted.
  return workoutPresetRepository.createWorkoutPreset({
    ...presetData,
    user_id: userId,
  });
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getWorkoutPresets(userId: any, page: any, limit: any) {
  return workoutPresetRepository.getWorkoutPresets(userId, page, limit);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getWorkoutPresetById(userId: any, presetId: any) {
  // RLS already gates read access (owner, public, or family-shared via
  // can_view_exercise_library). If the row comes back, the caller is allowed to
  // see it; an extra owner/public check here would wrongly 403 shared presets.
  const preset = await workoutPresetRepository.getWorkoutPresetById(
    presetId,
    userId
  );
  if (!preset) {
    throw new Error('Workout preset not found.');
  }
  return preset;
}

async function updateWorkoutPreset(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  presetId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updateData: any
) {
  const ownerId = await workoutPresetRepository.getWorkoutPresetOwnerId(
    userId,
    presetId
  );
  if (ownerId !== userId) {
    throw new Error(
      'Forbidden: You do not have permission to update this workout preset.'
    );
  }
  // Validate and resolve exercise_ids if exercises are being updated
  if (updateData.exercises !== undefined) {
    assertPresetExerciseBounds(updateData.exercises);
    for (const ex of updateData.exercises) {
      ex.exercise_id = await resolveExerciseIdToUuid(ex.exercise_id, userId); // Resolve to UUID
      const exercise = await exerciseRepository.getExerciseById(
        ex.exercise_id,
        userId
      );
      if (!exercise) {
        throw new Error(`Exercise with ID ${ex.exercise_id} not found.`);
      }
      // Ensure duration is a number if it exists
      if (ex.duration !== undefined && typeof ex.duration !== 'number') {
        throw new Error(
          `Duration for exercise ${ex.exercise_id} must be a number.`
        );
      }
    }
  }
  return workoutPresetRepository.updateWorkoutPreset(
    presetId,
    userId,
    updateData
  );
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteWorkoutPreset(userId: any, presetId: any) {
  const ownerId = await workoutPresetRepository.getWorkoutPresetOwnerId(
    userId,
    presetId
  );
  if (ownerId !== userId) {
    throw new Error(
      'Forbidden: You do not have permission to delete this workout preset.'
    );
  }
  const deleted = await workoutPresetRepository.deleteWorkoutPreset(
    presetId,
    userId
  );
  if (!deleted) {
    throw new Error('Workout preset not found or could not be deleted.');
  }
  return { message: 'Workout preset deleted successfully.' };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function searchWorkoutPresets(searchTerm: any, userId: any, limit: any) {
  if (limit === null || limit === undefined) {
    const preferences = await preferenceRepository.getUserPreferences(userId);
    limit = preferences ? preferences.item_display_limit : 10;
  }
  return workoutPresetRepository.searchWorkoutPresets(
    searchTerm,
    userId,
    limit
  );
}
export { createWorkoutPreset };
export { getWorkoutPresets };
export { getWorkoutPresetById };
export { updateWorkoutPreset };
export { deleteWorkoutPreset };
export { searchWorkoutPresets };
export default {
  createWorkoutPreset,
  getWorkoutPresets,
  getWorkoutPresetById,
  updateWorkoutPreset,
  deleteWorkoutPreset,
  searchWorkoutPresets,
};
