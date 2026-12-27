import {
  isCardioModality,
  isExerciseDistanceUnit,
  resolveExerciseModality,
  type ExerciseDistanceUnit,
} from '../constants/exercise.ts';
import {
  convertPlateWeight,
  presetInventory,
  type ExerciseEquipmentLinkRef,
  type PlateInventoryConfig,
} from './plateCalculator.ts';

/**
 * Workout-wide display units (#4049). Values stay stored in kg and km; this
 * only says which unit a workout is shown and typed in. The switch applies to
 * every exercise of the workout, and exercises added later follow it. Absent
 * means the account preference. The switch never writes the preference.
 */
export type ExerciseWeightUnit = 'kg' | 'lbs';
export type { ExerciseDistanceUnit };
/** The units an account and the workout-wide switch choose between. */
export type AccountDistanceUnit = Exclude<ExerciseDistanceUnit, 'm'>;
export type ExerciseUnitKind = 'weight' | 'distance';

export interface ExerciseUnitOverride {
  weight?: ExerciseWeightUnit;
  distance?: AccountDistanceUnit;
}

/**
 * Overrides by key. WORKOUT_UNITS_KEY holds the workout-wide switch; a session
 * exercise id holds a per-exercise override (older persisted workouts only).
 * A key exists only while it differs from the preference.
 */
export type ExerciseUnits = Record<string, ExerciseUnitOverride>;

export const WORKOUT_UNITS_KEY = '__workout__';

export function exerciseWeightUnit(
  units: ExerciseUnits | undefined,
  entryId: string,
  preferred: ExerciseWeightUnit
): ExerciseWeightUnit {
  return (
    units?.[entryId]?.weight ?? units?.[WORKOUT_UNITS_KEY]?.weight ?? preferred
  );
}

export function exerciseDistanceUnit(
  units: ExerciseUnits | undefined,
  entryId: string,
  preferred: AccountDistanceUnit
): AccountDistanceUnit {
  return (
    units?.[entryId]?.distance ??
    units?.[WORKOUT_UNITS_KEY]?.distance ??
    preferred
  );
}

/**
 * The distance unit an exercise is set to (#4307), or null when it follows the
 * account's. Only cardio has one: a carry is always in metres or yards. It
 * wins over the workout-wide switch, which is why callers offer no switch for
 * an exercise that has it.
 */
export function ownDistanceUnit(
  exercise:
    | {
        distance_unit?: string | null;
        modality?: string | null;
        category?: string | null;
      }
    | null
    | undefined
): ExerciseDistanceUnit | null {
  if (!exercise || !isExerciseDistanceUnit(exercise.distance_unit)) return null;
  const modality = resolveExerciseModality(
    exercise.modality,
    exercise.category ?? null
  );
  return isCardioModality(modality) ? exercise.distance_unit : null;
}

const KM_PER_MILE = 1.609344;

/** A stored distance (km) in an exercise's unit. */
export function exerciseDistanceFromKm(
  km: number,
  unit: ExerciseDistanceUnit
): number {
  if (unit === 'm') return km * 1000;
  return unit === 'miles' ? km / KM_PER_MILE : km;
}

/** A distance typed in an exercise's unit, back to km. */
export function exerciseDistanceToKm(
  value: number,
  unit: ExerciseDistanceUnit
): number {
  if (unit === 'm') return value / 1000;
  return unit === 'miles' ? value * KM_PER_MILE : value;
}

/** Decimals a distance is shown with: whole metres, two for km and miles. */
export function exerciseDistanceDecimals(unit: ExerciseDistanceUnit): number {
  return unit === 'm' ? 0 : 2;
}

/** Short label for an exercise's distance unit. */
export function exerciseDistanceUnitLabel(
  unit: ExerciseDistanceUnit
): 'km' | 'mi' | 'm' {
  return unit === 'miles' ? 'mi' : unit;
}

const otherWeight = (unit: ExerciseWeightUnit): ExerciseWeightUnit =>
  unit === 'kg' ? 'lbs' : 'kg';
const otherDistance = (unit: AccountDistanceUnit): AccountDistanceUnit =>
  unit === 'km' ? 'miles' : 'km';

/**
 * Switch the whole workout to the other unit of the tapped exercise, for the
 * given kinds, and return the next map. A kind that ends up equal to the
 * preference is dropped. Per-exercise overrides of a switched kind are
 * cleared, so every exercise follows the workout. The input is not mutated.
 */
export function toggleWorkoutUnits(
  units: ExerciseUnits,
  entryId: string,
  kinds: readonly ExerciseUnitKind[],
  preferredWeight: ExerciseWeightUnit,
  preferredDistance: AccountDistanceUnit
): ExerciseUnits {
  const workout = units[WORKOUT_UNITS_KEY] ?? {};
  let weight: ExerciseWeightUnit = exerciseWeightUnit(
    units,
    entryId,
    preferredWeight
  );
  let distance: AccountDistanceUnit = exerciseDistanceUnit(
    units,
    entryId,
    preferredDistance
  );
  const switchesWeight = kinds.includes('weight');
  const switchesDistance = kinds.includes('distance');
  if (switchesWeight) weight = otherWeight(weight);
  if (switchesDistance) distance = otherDistance(distance);
  const nextWorkout: ExerciseUnitOverride = {};
  const nextWeight = switchesWeight ? weight : workout.weight;
  const nextDistance = switchesDistance ? distance : workout.distance;
  if (nextWeight && nextWeight !== preferredWeight) {
    nextWorkout.weight = nextWeight;
  }
  if (nextDistance && nextDistance !== preferredDistance) {
    nextWorkout.distance = nextDistance;
  }
  const next: ExerciseUnits = {};
  for (const [key, value] of Object.entries(units)) {
    if (key === WORKOUT_UNITS_KEY) continue;
    const entry: ExerciseUnitOverride = { ...value };
    if (switchesWeight) delete entry.weight;
    if (switchesDistance) delete entry.distance;
    if (entry.weight || entry.distance) next[key] = entry;
  }
  if (nextWorkout.weight || nextWorkout.distance) {
    next[WORKOUT_UNITS_KEY] = nextWorkout;
  }
  return next;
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

/**
 * The plate inventory the plate calculator loads a switched exercise from:
 * `inventoryForExerciseUnit`, plus the bar the person remembered for the
 * exercise when it is in the saved inventory, its weight converted to the
 * exercise's unit (the plates are never converted). It replaces a standard
 * bar with the same id, so the warm-ups and the calculator load one bar.
 */
export function calculatorInventoryForExerciseUnit(
  inventory: PlateInventoryConfig,
  exerciseUnit: ExerciseWeightUnit,
  preferredUnit: ExerciseWeightUnit,
  link: ExerciseEquipmentLinkRef | null | undefined
): PlateInventoryConfig {
  const shown = inventoryForExerciseUnit(
    inventory,
    exerciseUnit,
    preferredUnit
  );
  if (shown === inventory) return inventory;
  const remembered = link?.bar_id
    ? inventory.bars.find((bar) => bar.id === link.bar_id)
    : undefined;
  if (!remembered) return shown;
  const bar = {
    ...remembered,
    weight: convertPlateWeight(remembered.weight, inventory.unit, shown.unit),
  };
  return {
    ...shown,
    bars: [bar, ...shown.bars.filter((other) => other.id !== bar.id)],
  };
}

/**
 * The plate inventory a switched exercise's warm-ups take their empty bar
 * from: the saved one when the person remembered one of its bars for the
 * exercise (its weight is converted from the saved unit), else
 * `inventoryForExerciseUnit`.
 */
export function warmupInventoryForExerciseUnit(
  inventory: PlateInventoryConfig,
  exerciseUnit: ExerciseWeightUnit,
  preferredUnit: ExerciseWeightUnit,
  link: ExerciseEquipmentLinkRef | null | undefined
): PlateInventoryConfig {
  const barId = link?.bar_id;
  return barId && inventory.bars.some((bar) => bar.id === barId)
    ? inventory
    : inventoryForExerciseUnit(inventory, exerciseUnit, preferredUnit);
}
