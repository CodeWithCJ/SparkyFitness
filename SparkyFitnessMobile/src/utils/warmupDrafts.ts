import {
  calculateWarmupSets,
  findWarmupBaseIndex,
  isWarmupSetType,
  type ExerciseEquipmentLinkRef,
  type PlateInventoryConfig,
} from '@workspace/shared';
import { storedWeightInUnit, weightFromKg } from './unitConversions';
import { resolveWarmupOptions } from './warmupSettings';
import {
  isCardioModality,
  isDurationModality,
  resolveSnapshotModality,
  type WorkoutCardExercise,
} from './workoutSession';
import type { AppPreferencesData } from '../stores/appPreferencesStore';

export interface WarmupDraft {
  /** Display-unit weight text, as a draft set row holds it. */
  weight: string;
  reps: string;
}

/**
 * The warm-up ramp for an exercise in a form (preset or workout): built from
 * its first working set's weight, in the lifter's method and rounding, and for
 * a barbell exercise never under the empty bar from `inventory`. Empty for
 * cardio and timed exercises, when the first working set has no weight, or
 * when the calculator is off.
 */
export function buildWarmupDrafts(
  exercise: Pick<WorkoutCardExercise, 'sets' | 'exercise_snapshot' | 'machine'>,
  unit: 'kg' | 'lbs',
  preferences: Pick<
    AppPreferencesData,
    | 'warmupCalculatorEnabled'
    | 'warmupMethod'
    | 'warmupPlateRounding'
    | 'warmupDumbbellRounding'
  >,
  inventory?: Pick<PlateInventoryConfig, 'unit' | 'bars'> | null,
  link?: ExerciseEquipmentLinkRef | null
): WarmupDraft[] {
  if (!preferences.warmupCalculatorEnabled) return [];
  const modality = resolveSnapshotModality(exercise.exercise_snapshot);
  if (isCardioModality(modality) || isDurationModality(modality)) return [];
  const baseIndex = findWarmupBaseIndex(exercise.sets);
  if (baseIndex < 0) return [];
  const workingKg = Number(exercise.sets[baseIndex]!.weight);
  const warmups = calculateWarmupSets(
    workingKg,
    unit,
    resolveWarmupOptions(
      preferences,
      unit,
      exercise.exercise_snapshot?.equipment,
      inventory,
      exercise.machine?.weight_stack,
      link
    )
  );
  // On a machine stack, keep the position's own precision (3.75 kg must not
  // become 3.8, which the machine does not have).
  const onStack = exercise.machine?.weight_stack != null;
  return warmups.map((w) => ({
    weight: onStack
      ? String(storedWeightInUnit(w.weightKg, unit))
      : weightFromKg(w.weightKg, unit).toFixed(1),
    reps: String(w.reps),
  }));
}

/** A warm-up already logged means the ramp is under way. */
export function hasLoggedWarmup(
  sets: readonly { setType?: string | null; completedAt?: string | null }[]
): boolean {
  return sets.some((s) => isWarmupSetType(s.setType) && s.completedAt != null);
}
