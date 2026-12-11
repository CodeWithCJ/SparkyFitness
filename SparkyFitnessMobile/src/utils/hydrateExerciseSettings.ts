import { fetchExerciseById } from '../services/api/exerciseApi';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import type { Exercise } from '../types/exercise';

/**
 * A list row can reach a workout without how weight and reps count for the
 * exercise (`load_convention`): a saved copy from before the setting existed,
 * or a list that does not carry it. Without it the set menu cannot offer left
 * and right sides, so ask the server for the exercise itself and hand the
 * answer to the running workout. Best effort: when the server cannot be
 * reached the workout keeps what it has.
 */
export async function hydrateExerciseSettings(
  exercise: Pick<Exercise, 'id' | 'load_convention'>
): Promise<void> {
  if (exercise.load_convention !== undefined) return;
  try {
    const full = await fetchExerciseById(exercise.id);
    useActiveWorkoutStore.getState().refreshExerciseSettings(full, {
      onlyIfMissing: true,
    });
  } catch {
    // The snapshot stays as it was.
  }
}
