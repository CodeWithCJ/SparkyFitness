import { convertPlateWeight, type PlateUnit } from './plateCalculator.ts';

/**
 * Weight stacks of gym machines (#3990, stage 3): the weights a machine can
 * actually be set to, so a suggestion lands on a pin position instead of a
 * weight the machine does not have (40 + 2.5 on a stack with 40 and 45).
 *
 * A stack is written the way it is printed on the machine, in the machine's
 * own unit: one or more ranges of evenly spaced pin positions (4 kg steps
 * from 4 to 24, then 5 kg steps up to 109) plus optional add-on weights
 * (a 2.5 kg plate on a magnet, an extra pin) that can each be added once.
 */

/** Ranges per stack: enough for any printed stack, small enough to type. */
export const MACHINE_STACK_RANGES_MAX = 6;
/** Add-on weights per stack; every combination of them is loadable. */
export const MACHINE_STACK_ADD_ONS_MAX = 3;
/** Pin positions per stack, the add-on combinations not counted. */
export const MACHINE_STACK_POSITIONS_MAX = 200;
/** Heaviest weight a range may end on, in the machine's unit. */
export const MACHINE_STACK_WEIGHT_MAX = 1000;
/** Lightest step or add-on: lighter ones are typing errors. */
export const MACHINE_STACK_STEP_MIN = 0.1;
/**
 * Decimals a stack weight may have: set weights are stored with two (kg), so
 * a position with more could not be logged as itself.
 */
export const MACHINE_STACK_DECIMALS = 2;

/**
 * Two weights this close (in the machine's unit) are the same position. It
 * absorbs the rounding of a stored kg weight read back in pounds (45 lb is
 * stored as 20.41 kg, which reads as 44.996 lb), and stays well under
 * `MACHINE_STACK_STEP_MIN`, so two real positions are never merged.
 */
const SAME_POSITION = 0.02;

const KG_PER_LB = 0.45359237;

/** Evenly spaced pin positions: `from`, `from + step`, ... up to `to`. */
export interface MachineStackRange {
  from: number;
  step: number;
  to: number;
}

/** A machine's weight stack, in the unit printed on the machine. */
export interface MachineWeightStack {
  unit: PlateUnit;
  ranges: MachineStackRange[];
  /** Weights that can each be added once on top of any pin position. */
  add_ons: number[];
}

/** A weight typed or stored with at most `MACHINE_STACK_DECIMALS` decimals. */
export function isValidMachineStackWeight(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const scaled = value * 10 ** MACHINE_STACK_DECIMALS;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

const SCALE = 10 ** MACHINE_STACK_DECIMALS;
const toUnits = (weight: number) => Math.round(weight * SCALE);

/**
 * Whether a range ends on one of its own steps: `to` is `from` plus a whole
 * number of `step`s (or equals `from`, a range of one weight). An end the
 * steps miss is refused rather than added as an extra position, so a typing
 * error shows instead of becoming a weight the machine does not have; weights
 * beyond the last step go in another range.
 */
export function isMachineStackRangeAligned(range: MachineStackRange): boolean {
  const from = toUnits(range.from);
  const to = toUnits(range.to);
  const step = toUnits(range.step);
  if (from === to) return true;
  return step > 0 && to > from && (to - from) % step === 0;
}

/**
 * The two ends a range could have with its start and step: the last step at
 * or under the typed end, and the next one above it. Null for a range with no
 * usable step or one that ends below its start.
 */
export function machineStackRangeEnds(
  range: MachineStackRange
): { below: number; above: number } | null {
  const from = toUnits(range.from);
  const to = toUnits(range.to);
  const step = toUnits(range.step);
  if (!(step > 0) || to < from) return null;
  const below = from + Math.floor((to - from) / step) * step;
  return { below: below / SCALE, above: (below + step) / SCALE };
}

/**
 * The first two ranges that overlap, as their indexes in `ranges` (lower
 * index first), or null. Taken in order of their start, each range has to
 * start above the end of the one before it: no machine has two ranges
 * sharing weights, so an overlap (touching ends included) is a typing error.
 */
export function machineStackOverlap(
  ranges: readonly MachineStackRange[]
): [number, number] | null {
  const order = ranges
    .map((range, index) => ({ range, index }))
    .sort((a, b) => toUnits(a.range.from) - toUnits(b.range.from));
  for (let i = 1; i < order.length; i += 1) {
    const before = order[i - 1]!;
    const current = order[i]!;
    if (toUnits(current.range.from) <= toUnits(before.range.to)) {
      return before.index < current.index
        ? [before.index, current.index]
        : [current.index, before.index];
    }
  }
  return null;
}

/** The ranges ordered by their start, lightest first. */
export function sortMachineStackRanges(
  ranges: readonly MachineStackRange[]
): MachineStackRange[] {
  return [...ranges].sort((a, b) => toUnits(a.from) - toUnits(b.from));
}

/**
 * The pin positions of one range: `from`, then every `step` up to `to`.
 * Steps past `to` are never added (see `isMachineStackRangeAligned`).
 */
function rangePositions(range: MachineStackRange): number[] {
  const from = toUnits(range.from);
  const to = toUnits(range.to);
  const step = toUnits(range.step);
  if (!(from > 0) || to < from) return [];
  if (!(step > 0) || from === to) return [from];
  const positions: number[] = [];
  for (let value = from; value <= to; value += step) {
    positions.push(value);
    if (positions.length > MACHINE_STACK_POSITIONS_MAX) break;
  }
  return positions;
}

/**
 * How many pin positions the ranges give (duplicates between ranges counted
 * once, add-ons not counted). Used to keep a stack within
 * `MACHINE_STACK_POSITIONS_MAX`.
 */
export function machineStackPositionCount(
  ranges: readonly MachineStackRange[]
): number {
  const positions = new Set<number>();
  for (const range of ranges) {
    for (const position of rangePositions(range)) positions.add(position);
  }
  return positions.size;
}

/**
 * Every weight the machine can be set to, in its own unit, lightest first:
 * each pin position, alone and with every combination of add-ons (each
 * add-on used at most once). Empty when the stack has no valid range.
 */
export function machineStackWeights(stack: MachineWeightStack): number[] {
  // Tolerate a value of another shape (a damaged or cached copy): no ranges
  // is no stack, rather than an error that would stop a workout from starting.
  if (!Array.isArray(stack.ranges)) return [];
  const positions = new Set<number>();
  for (const range of stack.ranges.slice(0, MACHINE_STACK_RANGES_MAX)) {
    if (range == null || typeof range !== 'object') continue;
    for (const position of rangePositions(range)) positions.add(position);
  }
  if (positions.size === 0) return [];
  // Every sum of a subset of the add-ons, the empty one (0) included.
  let addOnSums = [0];
  const addOns = Array.isArray(stack.add_ons) ? stack.add_ons : [];
  for (const addOn of addOns.slice(0, MACHINE_STACK_ADD_ONS_MAX)) {
    if (typeof addOn !== 'number') continue;
    const units = toUnits(addOn);
    if (!(units > 0)) continue;
    addOnSums = [...addOnSums, ...addOnSums.map((sum) => sum + units)];
  }
  const weights = new Set<number>();
  for (const position of positions) {
    for (const sum of addOnSums) weights.add(position + sum);
  }
  return [...weights].sort((a, b) => a - b).map((units) => units / SCALE);
}

/**
 * The lightest and heaviest weight a stack gives (add-ons included), in its
 * own unit, for a one-line summary in machine lists. Null without a usable
 * stack.
 */
export function machineStackSpan(
  stack: MachineWeightStack | null | undefined
): { lightest: number; heaviest: number; unit: PlateUnit } | null {
  if (stack == null) return null;
  const weights = machineStackWeights(stack);
  if (weights.length === 0) return null;
  return {
    lightest: weights[0]!,
    heaviest: weights[weights.length - 1]!,
    unit: stack.unit,
  };
}

/**
 * Every weight the machine can be set to, in kg as the apps store weights,
 * lightest first. Empty without a usable stack.
 */
export function machineStackWeightsKg(
  stack: MachineWeightStack | null | undefined
): number[] {
  const usable = usableStack(stack);
  if (usable == null) return [];
  return usable.weights.map((weight) => stackUnitToKg(weight, usable.unit));
}

/** A stack that gives at least one weight, or null. */
function usableStack(
  stack: MachineWeightStack | null | undefined
): { unit: PlateUnit; weights: number[] } | null {
  if (stack == null || typeof stack !== 'object') return null;
  if (stack.unit !== 'kg' && stack.unit !== 'lbs') return null;
  const weights = machineStackWeights(stack);
  return weights.length > 0 ? { unit: stack.unit, weights } : null;
}

/** Whether a stack is set and gives at least one weight. */
export function hasMachineStack(
  stack: MachineWeightStack | null | undefined
): stack is MachineWeightStack {
  return usableStack(stack) != null;
}

/** A stored kg weight in the stack's unit. */
function kgToStackUnit(weightKg: number, unit: PlateUnit): number {
  return convertPlateWeight(weightKg, 'kg', unit);
}

/**
 * A stack weight in kg, as the apps store weights: exact for a kg stack,
 * four decimals for a pound stack (as the other weight helpers convert).
 */
function stackUnitToKg(weight: number, unit: PlateUnit): number {
  if (unit === 'kg') return weight;
  return Math.round(weight * KG_PER_LB * 10000) / 10000;
}

/** The lightest stack weight at or above `value`, or null above the top. */
function weightAtOrAbove(weights: readonly number[], value: number) {
  return weights.find((w) => w >= value - SAME_POSITION) ?? null;
}

/** The heaviest stack weight at or below `value`, or null under the bottom. */
function weightAtOrBelow(weights: readonly number[], value: number) {
  for (let i = weights.length - 1; i >= 0; i -= 1) {
    if (weights[i]! <= value + SAME_POSITION) return weights[i]!;
  }
  return null;
}

/** The lightest stack weight clearly above `value`, or null. */
function weightAbove(weights: readonly number[], value: number) {
  return weights.find((w) => w > value + SAME_POSITION) ?? null;
}

/** The heaviest stack weight clearly below `value`, or null. */
function weightBelow(weights: readonly number[], value: number) {
  for (let i = weights.length - 1; i >= 0; i -= 1) {
    if (weights[i]! < value - SAME_POSITION) return weights[i]!;
  }
  return null;
}

/**
 * A kg weight on the stack: the lightest weight the machine has at or above
 * it (`'up'`), or the heaviest at or below it (`'down'`). A weight already on
 * the stack comes back as it is. Null when there is no stack, or nothing on
 * that side of the weight (above the top, under the bottom).
 */
export function snapToMachineStackKg(
  stack: MachineWeightStack | null | undefined,
  weightKg: number,
  direction: 'up' | 'down'
): number | null {
  const usable = usableStack(stack);
  if (usable == null || !Number.isFinite(weightKg)) return null;
  const value = kgToStackUnit(weightKg, usable.unit);
  const snapped =
    direction === 'up'
      ? weightAtOrAbove(usable.weights, value)
      : weightAtOrBelow(usable.weights, value);
  return snapped == null ? null : stackUnitToKg(snapped, usable.unit);
}

/**
 * A weight taken over as it is (planned in a preset, or last session's with
 * no progression due) put on the stack: the nearest weight the machine has,
 * the lighter one on a tie (32 on 29/34 is 34, 31 is 29). A weight outside
 * the stack (lighter than its bottom, or heavier than its top, as with extra
 * plates) is returned unchanged. Null when there is no stack.
 */
export function nearestOnMachineStackKg(
  stack: MachineWeightStack | null | undefined,
  weightKg: number
): number | null {
  const usable = usableStack(stack);
  if (usable == null || !Number.isFinite(weightKg)) return null;
  const value = kgToStackUnit(weightKg, usable.unit);
  const below = weightAtOrBelow(usable.weights, value);
  const above = weightAtOrAbove(usable.weights, value);
  if (below == null || above == null) return weightKg;
  // Compared in whole hundredths, so float noise at a midpoint (10.15
  // between 10.1 and 10.2) cannot tip a tie to the heavier position.
  const nearest =
    Math.round((above - value) * SCALE) < Math.round((value - below) * SCALE)
      ? above
      : below;
  return stackUnitToKg(nearest, usable.unit);
}

/**
 * A kg weight brought between the lightest and heaviest weight of the stack.
 * For fixed weights only: a machine can take extra plates above its stack,
 * but nothing is heavier than the heaviest dumbbell of a set (20 kg from
 * another rack is 10 on a 1 to 10 kg set). Unchanged without a stack.
 */
export function clampToMachineStackKg(
  stack: MachineWeightStack | null | undefined,
  weightKg: number
): number {
  const weights = machineStackWeightsKg(stack);
  if (weights.length === 0) return weightKg;
  return Math.min(
    Math.max(weightKg, weights[0]!),
    weights[weights.length - 1]!
  );
}

/**
 * A set's weight taken over as it is, put on the stack: a working set goes to
 * the nearest position ({@link nearestOnMachineStackKg}), while a warm-up or
 * drop set (`lighterSet`) only ever goes down, so it never rounds up onto the
 * working weight (a 97 kg drop on 10 kg steps is 90, not 100). A lighter set
 * outside the stack (under its bottom, or above its top, as with extra
 * plates) is left as it is. Null when there is no stack.
 */
export function keptWeightOnMachineStackKg(
  stack: MachineWeightStack | null | undefined,
  weightKg: number,
  lighterSet: boolean
): number | null {
  if (!hasMachineStack(stack) || !Number.isFinite(weightKg)) return null;
  if (!lighterSet) return nearestOnMachineStackKg(stack, weightKg);
  // Above the top the weight stays, as nearestOnMachineStackKg keeps it.
  if (snapToMachineStackKg(stack, weightKg, 'up') == null) return weightKg;
  return snapToMachineStackKg(stack, weightKg, 'down') ?? weightKg;
}

/**
 * One position along the stack from a kg weight: the next heavier weight the
 * machine has (`1`) or the next lighter one (`-1`). A weight between two
 * positions moves to the neighbour on that side. Null when there is no stack
 * or no position further that way.
 */
export function stepAlongMachineStackKg(
  stack: MachineWeightStack | null | undefined,
  weightKg: number,
  direction: 1 | -1
): number | null {
  const usable = usableStack(stack);
  if (usable == null || !Number.isFinite(weightKg)) return null;
  const value = kgToStackUnit(weightKg, usable.unit);
  const next =
    direction === 1
      ? weightAbove(usable.weights, value)
      : weightBelow(usable.weights, value);
  return next == null ? null : stackUnitToKg(next, usable.unit);
}

/**
 * Progression on a machine: the suggested kg weight (last weight plus the
 * increment) raised to the next weight the machine has, so a step too small
 * for the stack still moves the lift up (40 + 2.5 on 40/45 is 45) rather
 * than holding it forever. Past the top of the stack the top is suggested,
 * or the last weight when that was already heavier (the lifter added
 * weight the stack does not list). Null when there is no stack.
 */
export function progressOnMachineStackKg(
  stack: MachineWeightStack | null | undefined,
  suggestedKg: number,
  lastWeightKg: number
): number | null {
  const usable = usableStack(stack);
  if (usable == null || !Number.isFinite(suggestedKg)) return null;
  const up = snapToMachineStackKg(stack, suggestedKg, 'up');
  if (up != null) return up;
  const top = stackUnitToKg(
    usable.weights[usable.weights.length - 1]!,
    usable.unit
  );
  return Number.isFinite(lastWeightKg) ? Math.max(top, lastWeightKg) : top;
}

/**
 * A lighter session on a machine (deload, a lighter adaptive day): the kg
 * weight times the factor, lowered to a weight the machine has, and at least
 * one position under the weight it started from; a target under the stack
 * takes its lightest position. The weight is kept when no lighter position
 * exists (already at the bottom of the stack). Null when there is no stack,
 * so the caller keeps its own plate-step rounding.
 */
export function reduceOnMachineStackKg(
  stack: MachineWeightStack | null | undefined,
  weightKg: number,
  loadFactor: number
): number | null {
  if (!hasMachineStack(stack)) return null;
  if (!(weightKg > 0) || !(loadFactor < 1)) return weightKg;
  const target = snapToMachineStackKg(stack, weightKg * loadFactor, 'down');
  const oneLighter = stepAlongMachineStackKg(stack, weightKg, -1);
  if (oneLighter == null) return weightKg;
  if (target == null) {
    // The target is under the stack: its lightest position.
    const usable = usableStack(stack);
    return usable == null
      ? oneLighter
      : stackUnitToKg(usable.weights[0]!, usable.unit);
  }
  return Math.min(target, oneLighter);
}

/**
 * A within-session ramp on a machine: the weight `stepIndex` steps after the
 * base set, each step put on the stack (up for a rising ramp, down for a
 * falling one) and at least one position past the step before it, so a ramp
 * finer than the stack still climbs (44, 49, 54 for +2.5 on 5 kg steps)
 * instead of repeating a weight. At the end of the stack the ramp holds. Step
 * 0 returns the base unchanged. Null when there is no stack.
 */
export function rampOnMachineStackKg(
  stack: MachineWeightStack | null | undefined,
  baseWeightKg: number,
  stepIndex: number,
  rampIncrementKg: number
): number | null {
  if (!hasMachineStack(stack)) return null;
  if (stepIndex <= 0 || !(rampIncrementKg !== 0)) return baseWeightKg;
  const rising = rampIncrementKg > 0;
  let previous = baseWeightKg;
  for (let step = 1; step <= stepIndex; step += 1) {
    const snapped = snapToMachineStackKg(
      stack,
      baseWeightKg + step * rampIncrementKg,
      rising ? 'up' : 'down'
    );
    const moved =
      snapped != null &&
      (rising ? snapped > previous + 0.005 : snapped < previous - 0.005);
    const next = moved
      ? snapped
      : stepAlongMachineStackKg(stack, previous, rising ? 1 : -1);
    if (next == null) break;
    previous = next;
  }
  return previous;
}
