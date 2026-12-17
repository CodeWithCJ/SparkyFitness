import { useCallback, useMemo } from 'react';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import {
  exerciseDistanceUnit,
  exerciseWeightUnit,
  type ExerciseDistanceUnit,
  type ExerciseUnitKind,
  type ExerciseWeightUnit,
} from '../utils/exerciseUnits';

export interface LiveExerciseUnits {
  /** The unit this exercise is shown and typed in (the workout's switch, else preference). */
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
 * lifter switched the workout; a switch on any exercise applies to all. Values stay stored in kg and km.
 */
export function useLiveExerciseUnits(
  entryId: string,
  preferredWeightUnit: ExerciseWeightUnit,
  preferredDistanceUnit: ExerciseDistanceUnit = 'km'
): LiveExerciseUnits {
  const units = useActiveWorkoutStore((s) => s.exerciseUnits);
  const switchExerciseUnit = useActiveWorkoutStore((s) => s.switchExerciseUnit);
  const weightUnit = exerciseWeightUnit(units, entryId, preferredWeightUnit);
  const distanceUnit = exerciseDistanceUnit(
    units,
    entryId,
    preferredDistanceUnit
  );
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
