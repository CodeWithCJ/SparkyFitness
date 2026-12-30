// Workout-wide display units (#4049) live in `@workspace/shared`
// (`utils/exerciseUnits.ts`), since the suggested set targets there resolve
// each exercise's unit; re-exported here so the existing import sites keep
// working.
export {
  WORKOUT_UNITS_KEY,
  calculatorInventoryForExerciseUnit,
  exerciseDistanceUnit,
  exerciseWeightUnit,
  inventoryForExerciseUnit,
  toggleWorkoutUnits,
  warmupInventoryForExerciseUnit,
} from '@workspace/shared';
export type {
  AccountDistanceUnit,
  ExerciseDistanceUnit,
  ExerciseUnitKind,
  ExerciseUnitOverride,
  ExerciseUnits,
  ExerciseWeightUnit,
} from '@workspace/shared';
