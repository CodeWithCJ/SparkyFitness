import { useEffect, useRef } from 'react';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import { hydrateExerciseSettings } from '../utils/hydrateExerciseSettings';

/**
 * Fills in how weight and reps count for every exercise of the running workout
 * that arrived without it, however it got there (picked from a list, started
 * from a saved workout, resumed). Each exercise is asked about once per mount.
 */
export function useHydrateWorkoutExerciseSettings(): void {
  // A string, so the selector returns a stable value between renders.
  const missing = useActiveWorkoutStore((state) =>
    (state.session?.exercises ?? [])
      .filter(
        (e) =>
          e.exercise_snapshot?.id != null &&
          e.exercise_snapshot.load_convention === undefined
      )
      .map((e) => e.exercise_snapshot!.id as string)
      .join(',')
  );
  const asked = useRef(new Set<string>());

  useEffect(() => {
    for (const id of missing.split(',')) {
      if (id === '' || asked.current.has(id)) continue;
      asked.current.add(id);
      void hydrateExerciseSettings({ id });
    }
  }, [missing]);
}
