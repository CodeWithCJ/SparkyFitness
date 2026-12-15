import { useCallback, useMemo } from 'react';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import type {
  ExerciseDistanceUnit,
  ExerciseUnitKind,
  ExerciseWeightUnit,
} from '../utils/exerciseUnits';

export interface LiveExerciseUnits {
  /** The unit this exercise is shown and typed in (switch, else preference). */
  weightUnit: ExerciseWeightUnit;
  distanceUnit: ExerciseDistanceUnit;
  /** The account preferences, for the plate inventory and the global store unit. */
  preferredWeightUnit: ExerciseWeightUnit;
  preferredDistanceUnit: ExerciseDistanceUnit;
  /** Which kinds differ from the preference right now. */
  switched: { weight: boolean; distance: boolean };
  toggle: (kind: ExerciseUnitKind) => void;
}

/**
 * One live exercise's display units (#4049): the account preference unless the
 * lifter switched this exercise. Values stay stored in kg and km.
 */
export function useLiveExerciseUnits(
  entryId: string,
  preferredWeightUnit: ExerciseWeightUnit,
  preferredDistanceUnit: ExerciseDistanceUnit = 'km'
): LiveExerciseUnits {
  const override = useActiveWorkoutStore((s) => s.exerciseUnits[entryId]);
  const switchExerciseUnit = useActiveWorkoutStore((s) => s.switchExerciseUnit);
  const weightUnit = override?.weight ?? preferredWeightUnit;
  const distanceUnit = override?.distance ?? preferredDistanceUnit;
  const toggle = useCallback(
    (kind: ExerciseUnitKind) =>
      switchExerciseUnit(entryId, kind, preferredDistanceUnit),
    [switchExerciseUnit, entryId, preferredDistanceUnit]
  );
  return useMemo(
    () => ({
      weightUnit,
      distanceUnit,
      preferredWeightUnit,
      preferredDistanceUnit,
      switched: {
        weight: weightUnit !== preferredWeightUnit,
        distance: distanceUnit !== preferredDistanceUnit,
      },
      toggle,
    }),
    [
      weightUnit,
      distanceUnit,
      preferredWeightUnit,
      preferredDistanceUnit,
      toggle,
    ]
  );
}
