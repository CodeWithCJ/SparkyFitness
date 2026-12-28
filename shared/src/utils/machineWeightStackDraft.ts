import { machineWeightStackSchema } from '../schemas/api/GymMachines.api.zod.ts';
import {
  isMachineStackRangeAligned,
  isValidMachineStackWeight,
  MACHINE_STACK_POSITIONS_MAX,
  MACHINE_STACK_STEP_MIN,
  MACHINE_STACK_WEIGHT_MAX,
  machineStackPositionCount,
  machineStackOverlap,
  machineStackRangeEnds,
  machineStackWeights,
  sortMachineStackRanges,
  type MachineStackRange,
  type MachineWeightStack,
} from './machineWeightStack.ts';
import { parseDecimalInput } from './numericInput.ts';
import type { PlateUnit } from './plateCalculator.ts';

/**
 * The weight stack as the machine forms edit it (#3990, stage 3): the typed
 * text of each field, so web and mobile read and check it the same way.
 */
export interface MachineStackRangeDraft {
  from: string;
  step: string;
  to: string;
}

export interface MachineStackDraft {
  unit: PlateUnit;
  ranges: MachineStackRangeDraft[];
  addOns: string[];
}

/**
 * Why a draft is not a stack yet; each app words it. `incomplete`: a range
 * misses a field, or add-ons were typed without a range. `invalid`: a field
 * is not a weight (not a number, under `MACHINE_STACK_STEP_MIN`, over
 * `MACHINE_STACK_WEIGHT_MAX` or more than three decimals). `range_order`: a
 * range ends below its start. `range_end`: a range's end is not its start
 * plus whole steps (`rangeEnd` names the two ends that would fit).
 * `range_overlap`: two ranges share weights (`rangeOverlap` names them).
 * `too_many_positions`: more than `MACHINE_STACK_POSITIONS_MAX` positions.
 */
export type MachineStackDraftIssue =
  | 'incomplete'
  | 'invalid'
  | 'range_order'
  | 'range_end'
  | 'range_overlap'
  | 'too_many_positions';

/** Two ranges that share weights, by their position in the draft (0-based). */
export interface MachineStackRangeOverlapHint {
  first: number;
  second: number;
}

/** A range whose end its steps miss, with the two ends that would fit. */
export interface MachineStackRangeEndHint {
  /** The range's position in the draft (0-based). */
  index: number;
  below: number;
  above: number;
}

const blank = (value: string) => value.trim() === '';

/** A weight as a form shows it: no float noise, no trailing zeros. */
const draftNumber = (value: number) => String(Math.round(value * 1000) / 1000);

/** A saved stack as form text; no stack gives an empty draft in `unit`. */
export function machineStackToDraft(
  stack: MachineWeightStack | null | undefined,
  unit: PlateUnit
): MachineStackDraft {
  if (stack == null) return { unit, ranges: [], addOns: [] };
  return {
    unit: stack.unit,
    ranges: stack.ranges.map((range) => ({
      from: draftNumber(range.from),
      step: draftNumber(range.step),
      to: draftNumber(range.to),
    })),
    addOns: stack.add_ons.map(draftNumber),
  };
}

/** A typed weight, or NaN when it is not one a stack may hold. */
function draftWeight(text: string): number {
  const value = parseDecimalInput(text);
  return Number.isFinite(value) &&
    value >= MACHINE_STACK_STEP_MIN &&
    value <= MACHINE_STACK_WEIGHT_MAX &&
    isValidMachineStackWeight(value)
    ? value
    : NaN;
}

/**
 * The stack a draft describes. Rows left completely empty are ignored; a
 * draft with nothing typed is no stack (null, no issue), which clears a
 * saved one. A range with one weight (start equal to end) needs no step.
 * The stack's ranges are ordered by their start, whatever order they were
 * typed in, so a saved stack reads lightest range first.
 */
export function machineStackFromDraft(draft: MachineStackDraft): {
  stack: MachineWeightStack | null;
  issue: MachineStackDraftIssue | null;
  rangeEnd?: MachineStackRangeEndHint;
  rangeOverlap?: MachineStackRangeOverlapHint;
} {
  const rows = draft.ranges.filter(
    (row) => !(blank(row.from) && blank(row.step) && blank(row.to))
  );
  const addOnTexts = draft.addOns.filter((text) => !blank(text));
  if (rows.length === 0) {
    return addOnTexts.length === 0
      ? { stack: null, issue: null }
      : { stack: null, issue: 'incomplete' };
  }
  const ranges: MachineStackRange[] = [];
  // Each range's position in the draft, to name it in an overlap.
  const draftIndexes: number[] = [];
  for (const [index, row] of draft.ranges.entries()) {
    if (!rows.includes(row)) continue;
    if (blank(row.from) || blank(row.to)) {
      return { stack: null, issue: 'incomplete' };
    }
    const from = draftWeight(row.from);
    const to = draftWeight(row.to);
    if (Number.isNaN(from) || Number.isNaN(to)) {
      return { stack: null, issue: 'invalid' };
    }
    if (to < from) return { stack: null, issue: 'range_order' };
    // One weight: the step is never used, so any typed step is ignored.
    if (from === to) {
      ranges.push({ from, step: from, to });
      draftIndexes.push(index);
      continue;
    }
    if (blank(row.step)) return { stack: null, issue: 'incomplete' };
    const step = draftWeight(row.step);
    if (Number.isNaN(step)) return { stack: null, issue: 'invalid' };
    const range = { from, step, to };
    if (!isMachineStackRangeAligned(range)) {
      const ends = machineStackRangeEnds(range);
      return {
        stack: null,
        issue: 'range_end',
        ...(ends != null ? { rangeEnd: { index, ...ends } } : {}),
      };
    }
    ranges.push(range);
    draftIndexes.push(index);
  }
  const overlap = machineStackOverlap(ranges);
  if (overlap != null) {
    return {
      stack: null,
      issue: 'range_overlap',
      rangeOverlap: {
        first: draftIndexes[overlap[0]]!,
        second: draftIndexes[overlap[1]]!,
      },
    };
  }
  const addOns = addOnTexts.map(draftWeight);
  if (addOns.some(Number.isNaN)) return { stack: null, issue: 'invalid' };
  if (machineStackPositionCount(ranges) > MACHINE_STACK_POSITIONS_MAX) {
    return { stack: null, issue: 'too_many_positions' };
  }
  const parsed = machineWeightStackSchema.safeParse({
    unit: draft.unit,
    ranges: sortMachineStackRanges(ranges),
    add_ons: addOns,
  });
  return parsed.success
    ? { stack: parsed.data, issue: null }
    : { stack: null, issue: 'invalid' };
}

/** How many weights of a stack its preview lists before the last one. */
export const MACHINE_STACK_PREVIEW_HEAD = 6;

/**
 * What the forms preview of a stack: its first weights, its heaviest one
 * (null when the first weights already show them all) and how many weights
 * it has, add-on combinations included. Each app formats the numbers.
 */
export function machineStackPreview(stack: MachineWeightStack): {
  head: number[];
  last: number | null;
  count: number;
} {
  const weights = machineStackWeights(stack);
  if (weights.length <= MACHINE_STACK_PREVIEW_HEAD + 1) {
    return { head: weights, last: null, count: weights.length };
  }
  return {
    head: weights.slice(0, MACHINE_STACK_PREVIEW_HEAD),
    last: weights[weights.length - 1]!,
    count: weights.length,
  };
}
