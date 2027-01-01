import {
  isWarmupOrDropSetType,
  type DropSetWeightUnit,
} from './dropSetCalculator.ts';
import {
  barForExercise,
  usesBarbell,
  type ExerciseEquipmentLinkRef,
  type PlateInventoryConfig,
} from './plateCalculator.ts';
import {
  hasMachineStack,
  snapToMachineStackKg,
  stepAlongMachineStackKg,
  type MachineWeightStack,
} from './machineWeightStack.ts';

const KG_PER_LB = 0.45359237;

/** Rest after a warm-up set. Short on purpose: it is not a working set. */
export const WARMUP_REST_SEC = 60;

/** One warm-up set of a method: a share of the working weight, and reps. */
export interface WarmupMethodStep {
  /** Percent of the first working set's weight, 1 to 100. */
  percent: number;
  reps: number;
}

/** The ramp used until the lifter edits it: 40% x 5, 60% x 5, 80% x 3. */
export const DEFAULT_WARMUP_METHOD: readonly WarmupMethodStep[] = [
  { percent: 40, reps: 5 },
  { percent: 60, reps: 5 },
  { percent: 80, reps: 3 },
];

export const WARMUP_METHOD_MAX_STEPS = 8;
export const WARMUP_METHOD_PERCENT_MAX = 95;
export const WARMUP_METHOD_REPS_MAX = 30;

/** Loadable steps to round to, per display unit: plates on a bar... */
export const WARMUP_PLATE_ROUNDING_OPTIONS = {
  kg: [1, 1.25, 2.5, 5],
  lbs: [2.5, 5, 10],
} as const;
export const DEFAULT_WARMUP_PLATE_ROUNDING = { kg: 2.5, lbs: 5 } as const;

/** ...and dumbbells, which come in their own steps. */
export const WARMUP_DUMBBELL_ROUNDING_OPTIONS = {
  kg: [1, 2, 2.5, 5],
  lbs: [1, 2, 2.5, 5],
} as const;
export const DEFAULT_WARMUP_DUMBBELL_ROUNDING = { kg: 1, lbs: 2 } as const;

/** Whether an exercise's equipment list includes dumbbells. */
export function usesDumbbells(
  equipment: readonly string[] | string | null | undefined
): boolean {
  if (equipment == null) return false;
  const list = typeof equipment === 'string' ? [equipment] : equipment;
  return list.some((item) => item.toLowerCase().includes('dumbbell'));
}

/**
 * A method read back from storage or typed in: whole-number percents and reps
 * inside the limits, at most `WARMUP_METHOD_MAX_STEPS`, in ascending percent
 * order (a warm-up ramp climbs). Anything unusable gives the default, so a
 * corrupted setting never leaves the lifter with no ramp.
 */
export function normalizeWarmupMethod(raw: unknown): WarmupMethodStep[] {
  if (!Array.isArray(raw)) return DEFAULT_WARMUP_METHOD.map((s) => ({ ...s }));
  const steps: WarmupMethodStep[] = [];
  for (const item of raw) {
    if (item == null || typeof item !== 'object') continue;
    const percent = Math.round(Number((item as WarmupMethodStep).percent));
    const reps = Math.round(Number((item as WarmupMethodStep).reps));
    if (
      !Number.isFinite(percent) ||
      !Number.isFinite(reps) ||
      percent < 1 ||
      reps < 1
    ) {
      continue;
    }
    steps.push({
      percent: Math.min(percent, WARMUP_METHOD_PERCENT_MAX),
      reps: Math.min(reps, WARMUP_METHOD_REPS_MAX),
    });
  }
  if (steps.length === 0) return DEFAULT_WARMUP_METHOD.map((s) => ({ ...s }));
  steps.sort((a, b) => a.percent - b.percent);
  return steps.slice(0, WARMUP_METHOD_MAX_STEPS);
}

export interface WarmupSet {
  weightKg: number;
  reps: number;
}

export interface WarmupOptions {
  /** The method to follow. Defaults to `DEFAULT_WARMUP_METHOD`. */
  method?: readonly WarmupMethodStep[];
  /** Step to round to, in the display unit. Defaults to the plate step. */
  increment?: number;
  /**
   * Weight of the empty bar in kg, for a barbell exercise. No warm-up goes
   * under it: lighter steps are raised to the bar. Leave it out for anything
   * not loaded on a bar.
   */
  barWeightKg?: number;
  /**
   * The weight stack of the gym machine the exercise is done on (#3990).
   * With one, each warm-up is lowered to a weight the machine has (so a
   * warm-up never comes out heavier than planned) instead of being rounded
   * to `increment`, and `barWeightKg` does not apply.
   */
  machineStack?: MachineWeightStack | null;
}

/**
 * The empty bar a barbell exercise's warm-ups start from, in kg: the bar the
 * person linked to the exercise, else the bar from their plate inventory that
 * suits the equipment (`barForExercise`). Undefined when the exercise is not
 * a barbell lift, or also lists dumbbells (it then rounds to the dumbbell step
 * and is not floored), or when no bar is known.
 */
export function warmupBarWeightKg(
  equipment: readonly string[] | string | null | undefined,
  inventory: Pick<PlateInventoryConfig, 'unit' | 'bars'> | null | undefined,
  link?: ExerciseEquipmentLinkRef | null
): number | undefined {
  if (inventory == null) return undefined;
  const onBar = usesBarbell(equipment) || Boolean(link?.bar_id);
  if (!onBar || usesDumbbells(equipment)) return undefined;
  const bar = barForExercise(equipment, link, inventory.bars);
  if (bar == null || !(bar.weight > 0)) return undefined;
  return inventory.unit === 'kg' ? bar.weight : bar.weight * KG_PER_LB;
}

/** A weight in kg that can be used: finite and above zero. */
const usableKg = (value: number | null | undefined): value is number =>
  value != null && Number.isFinite(value) && value > 0;

/**
 * Warm-up sets for a first working set of `workingWeightKg`, following
 * `options.method` (by default 40% x 5, 60% x 5, 80% x 3). Weights are
 * rounded in the lifter's display unit, to `options.increment`, so they land
 * on loadable weights. A step that would not climb (at or under the previous
 * one) or would not stay under the working weight is dropped, so a light
 * working weight gets a shorter ramp. With `options.barWeightKg`, a step under
 * the empty bar is raised to the bar, so the ramp starts with the bar alone and
 * the steps it swallows are merged into that one. No warm-ups when the working
 * weight is missing, or (for a bar) when it is no heavier than the bar.
 */
export function calculateWarmupSets(
  workingWeightKg: number,
  unit: DropSetWeightUnit,
  options: WarmupOptions = {}
): WarmupSet[] {
  if (!Number.isFinite(workingWeightKg) || workingWeightKg <= 0) return [];
  const method = options.method ?? DEFAULT_WARMUP_METHOD;
  if (hasMachineStack(options.machineStack)) {
    return machineWarmupSets(workingWeightKg, method, options.machineStack);
  }
  // Compared in kg, before either is converted for display: in pounds a bar
  // equal to the working weight can round just under it.
  if (
    usableKg(options.barWeightKg) &&
    workingWeightKg <= options.barWeightKg + 0.005
  ) {
    return [];
  }
  const working = unit === 'kg' ? workingWeightKg : workingWeightKg / KG_PER_LB;
  const step =
    options.increment != null && options.increment > 0
      ? options.increment
      : DEFAULT_WARMUP_PLATE_ROUNDING[unit];
  const bar =
    options.barWeightKg != null &&
    Number.isFinite(options.barWeightKg) &&
    options.barWeightKg > 0
      ? toDisplayUnit(options.barWeightKg, unit)
      : 0;

  const sets: { weight: number; reps: number }[] = [];
  for (const { percent, reps } of method) {
    // Floating point leaves 41.250000000000007 where 41.25 was meant.
    const rounded = Math.round((working * percent) / 100 / step + 1e-9) * step;
    // The empty bar is as light as a barbell warm-up gets.
    const weight = Math.max(rounded, bar);
    const previous = sets.length > 0 ? sets[sets.length - 1]!.weight : 0;
    if (weight > previous && weight < working) sets.push({ weight, reps });
  }
  return sets.map(({ weight, reps }) => ({
    weightKg:
      unit === 'kg' ? weight : Math.round(weight * KG_PER_LB * 10000) / 10000,
    reps,
  }));
}

/**
 * {@link calculateWarmupSets} on a machine: each step of the method lowered
 * to a weight the stack has. A step with no position under it, or one that
 * would not climb or not stay under the working weight, is dropped.
 */
function machineWarmupSets(
  workingWeightKg: number,
  method: readonly WarmupMethodStep[],
  stack: MachineWeightStack
): WarmupSet[] {
  const sets: WarmupSet[] = [];
  for (const { percent, reps } of method) {
    const weightKg = snapToMachineStackKg(
      stack,
      (workingWeightKg * percent) / 100,
      'down'
    );
    if (weightKg == null) continue;
    const previous = sets.length > 0 ? sets[sets.length - 1]!.weightKg : 0;
    if (weightKg > previous && weightKg < workingWeightKg - 0.005) {
      sets.push({ weightKg, reps });
    }
  }
  return sets;
}

/** kg in the display unit, without float noise (45 lb stays 45, not 45.0000001). */
function toDisplayUnit(kg: number, unit: DropSetWeightUnit): number {
  if (unit === 'kg') return kg;
  return Math.round((kg / KG_PER_LB) * 10000) / 10000;
}

/** A display-unit weight back in kg, as `calculateWarmupSets` stores it. */
function fromDisplayUnit(weight: number, unit: DropSetWeightUnit): number {
  return unit === 'kg'
    ? weight
    : Math.round(weight * KG_PER_LB * 10000) / 10000;
}

/** Two kg weights the server would store as the same numeric(10,2) value. */
function sameKg(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.01;
}

/**
 * A saved warm-up's weight for today's working weight. A preset stores its
 * warm-ups as plain weights, and each is read as a share of the preset's first
 * working set (a 40 kg warm-up before a 60 kg working set is 2/3 of it), so
 * when progression or the lifter moves the working weight the warm-up moves
 * with it instead of staying where it was saved. The result is rounded in the
 * lifter's display unit to `options.increment` (the plate step by default),
 * as `calculateWarmupSets` rounds, and kept under today's working weight: a
 * warm-up saved at or above the preset's working set (after a deload, say)
 * comes out at the largest loadable step under it.
 *
 * With `options.barWeightKg` (a barbell exercise), a warm-up saved at or under
 * the empty bar is the bar whatever the working weight (as long as that is
 * heavier than the bar), and no scaled warm-up goes under the bar: when no
 * loadable step fits between the bar and the working weight, the result is
 * the bar. Without a bar, when no loadable step fits under the working weight
 * (the share rounds to nothing), the step is dropped as `calculateWarmupSets`
 * drops it: the result is null, a warm-up with no weight to suggest.
 *
 * The saved weight is returned unchanged when there is nothing to scale by:
 * no saved weight, no weight on the preset's first working set, no working
 * weight today, or the same working weight as the preset (the warm-up is
 * then exactly as the lifter saved it).
 */
export function scaleSavedWarmupKg(
  savedWarmupKg: number | null | undefined,
  savedWorkingKg: number | null | undefined,
  workingKg: number | null | undefined,
  unit: DropSetWeightUnit,
  options: Pick<
    WarmupOptions,
    'increment' | 'barWeightKg' | 'machineStack'
  > = {}
): number | null {
  if (!usableKg(savedWarmupKg)) return savedWarmupKg ?? null;
  if (hasMachineStack(options.machineStack)) {
    return scaleSavedMachineWarmupKg(
      savedWarmupKg,
      savedWorkingKg,
      workingKg,
      options.machineStack
    );
  }
  // The empty bar is a floor only while today's working set is heavier than
  // it (or unknown); under the bar, warm-ups scale and round like any other.
  const barKg =
    usableKg(options.barWeightKg) &&
    (!usableKg(workingKg) || workingKg > options.barWeightKg + 0.005)
      ? options.barWeightKg
      : null;
  // A warm-up saved at or under the empty bar is the bar.
  if (barKg != null && savedWarmupKg <= barKg + 0.005) return barKg;
  if (!usableKg(savedWorkingKg) || !usableKg(workingKg)) return savedWarmupKg;
  if (sameKg(savedWorkingKg, workingKg)) return savedWarmupKg;
  // A share of 1 or more (a warm-up saved at or above the working set) is
  // capped below today's working weight by the step-down below.
  const share = savedWarmupKg / savedWorkingKg;

  const step =
    options.increment != null && options.increment > 0
      ? options.increment
      : DEFAULT_WARMUP_PLATE_ROUNDING[unit];
  const working = toDisplayUnit(workingKg, unit);
  const bar = barKg != null ? toDisplayUnit(barKg, unit) : 0;
  // Floating point leaves 41.250000000000007 where 41.25 was meant.
  let weight = Math.max(
    Math.round((working * share) / step + 1e-9) * step,
    bar
  );
  // A warm-up is lighter than the working set: step down to the largest
  // loadable step under it when rounding (or the share) reached it.
  if (weight >= working) weight = Math.floor(working / step - 1e-9) * step;
  if (weight > 0 && weight >= bar) return fromDisplayUnit(weight, unit);
  // No loadable step fits under the working weight: the empty bar when it is
  // still lighter, else the step is dropped (never the saved weight, which
  // can be heavier than today's working set, nor an unloadable share).
  if (barKg != null && bar < working) return barKg;
  return null;
}

/**
 * {@link scaleSavedWarmupKg} on a machine: the same share of today's working
 * weight (the saved warm-up itself when the working weight is unchanged),
 * lowered to a weight the stack has, and kept under the working weight (the
 * next position down when the share reaches it). Null when no position fits
 * under the target, so the step is dropped as the calculator drops it. With
 * nothing to scale by, the saved weight is returned unchanged, as without a
 * stack.
 */
function scaleSavedMachineWarmupKg(
  savedWarmupKg: number,
  savedWorkingKg: number | null | undefined,
  workingKg: number | null | undefined,
  stack: MachineWeightStack
): number | null {
  if (!usableKg(savedWorkingKg) || !usableKg(workingKg)) return savedWarmupKg;
  const targetKg = sameKg(savedWorkingKg, workingKg)
    ? savedWarmupKg
    : workingKg * (savedWarmupKg / savedWorkingKg);
  const weightKg = snapToMachineStackKg(stack, targetKg, 'down');
  if (weightKg == null) return null;
  if (weightKg < workingKg - 0.005) return weightKg;
  // The target reached the working weight: the next position under it.
  return stepAlongMachineStackKg(stack, workingKg, -1);
}

export interface WarmupBaseCandidate {
  weight?: number | null;
  set_type?: string | null;
}

/**
 * Index of the set warm-ups are built from: the first working set (not a
 * warm-up or drop set). `effectiveWeight` lets a caller supply a placeholder
 * weight for a set the user has not typed into. Returns -1 when that set has
 * no weight, since there is nothing to ramp towards.
 */
export function findWarmupBaseIndex<T extends WarmupBaseCandidate>(
  sets: readonly T[],
  effectiveWeight: (set: T) => number | null | undefined = (set) => set.weight
): number {
  const index = sets.findIndex((set) => !isWarmupOrDropSetType(set.set_type));
  if (index < 0) return -1;
  const weight = effectiveWeight(sets[index]!);
  return weight != null && weight > 0 ? index : -1;
}
