import { presetInventory, type PlateInventoryConfig } from '@workspace/shared';

/**
 * Per-exercise display units for a live workout (#4049). Values stay stored in
 * kg and km; this only says which unit one exercise is shown and typed in.
 * Absent means the account preference. The switch never writes the preference.
 */
export type ExerciseWeightUnit = 'kg' | 'lbs';
export type ExerciseDistanceUnit = 'km' | 'miles';
export type ExerciseUnitKind = 'weight' | 'distance';

export interface ExerciseUnitOverride {
  weight?: ExerciseWeightUnit;
  distance?: ExerciseDistanceUnit;
}

/** Session exercise id to its overrides; an entry exists only while it differs. */
export type ExerciseUnits = Record<string, ExerciseUnitOverride>;

export function exerciseWeightUnit(
  units: ExerciseUnits | undefined,
  entryId: string,
  preferred: ExerciseWeightUnit
): ExerciseWeightUnit {
  return units?.[entryId]?.weight ?? preferred;
}

export function exerciseDistanceUnit(
  units: ExerciseUnits | undefined,
  entryId: string,
  preferred: ExerciseDistanceUnit
): ExerciseDistanceUnit {
  return units?.[entryId]?.distance ?? preferred;
}

const otherWeight = (unit: ExerciseWeightUnit): ExerciseWeightUnit =>
  unit === 'kg' ? 'lbs' : 'kg';
const otherDistance = (unit: ExerciseDistanceUnit): ExerciseDistanceUnit =>
  unit === 'km' ? 'miles' : 'km';

/**
 * Flip the given kinds for one exercise and return the next map. A kind that
 * ends up equal to the preference is dropped, so "differs" is "key present".
 * The input is not mutated.
 */
export function toggleExerciseUnits(
  units: ExerciseUnits,
  entryId: string,
  kinds: readonly ExerciseUnitKind[],
  preferredWeight: ExerciseWeightUnit,
  preferredDistance: ExerciseDistanceUnit
): ExerciseUnits {
  const current = units[entryId] ?? {};
  let weight: ExerciseWeightUnit = current.weight ?? preferredWeight;
  let distance: ExerciseDistanceUnit = current.distance ?? preferredDistance;
  if (kinds.includes('weight')) weight = otherWeight(weight);
  if (kinds.includes('distance')) distance = otherDistance(distance);
  const next: ExerciseUnitOverride = {};
  if (weight !== preferredWeight) next.weight = weight;
  if (distance !== preferredDistance) next.distance = distance;
  const { [entryId]: _previous, ...rest } = units;
  return next.weight || next.distance ? { ...rest, [entryId]: next } : rest;
}

/**
 * The plate inventory to load a switched exercise from. The saved inventory
 * stays as it is; when the exercise is shown in the other unit and the saved
 * plates are in a different one, the standard plate set of that unit is used
 * (a gym that racks lb plates for one lift), rather than converting kg plates.
 */
export function inventoryForExerciseUnit(
  inventory: PlateInventoryConfig,
  exerciseUnit: ExerciseWeightUnit,
  preferredUnit: ExerciseWeightUnit
): PlateInventoryConfig {
  return exerciseUnit !== preferredUnit && inventory.unit !== exerciseUnit
    ? presetInventory(exerciseUnit)
    : inventory;
}
