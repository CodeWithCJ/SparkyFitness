import { addDays, instantToDay } from '../utils/timezone.ts';
import type { UpdateMedicationStockInput } from './contracts.ts';
import { COUNTABLE_DOSE_UNITS } from './format.ts';
import { isScheduleDueOnDate } from './schedules.ts';
import type { SharedScheduleRule } from './schedules.ts';

/**
 * Medication stock (#4413). The server stores what was counted and when; what
 * is left is that count minus the doses taken since, so logging, editing,
 * deleting and importing doses never have to write stock.
 */

/** How far ahead days-left and the low-stock date are looked for. */
export const STOCK_FORECAST_DAYS = 365;

export interface StockMedication {
  is_active: boolean;
  is_glp1: boolean;
  is_supplement?: boolean;
  type_id: string | null;
  dose_amount: number | null;
  dose_unit: string | null;
  stock_quantity?: number | null;
  stock_remaining?: number | null;
  stock_units_per_dose?: number | null;
  low_stock_threshold?: number | null;
  low_stock_days?: number | null;
  schedules?: SharedScheduleRule[];
}

/** GLP-1 injections keep pen and vial inventory instead. */
export function isStockTrackable(med: {
  is_glp1: boolean;
  type_id: string | null;
}): boolean {
  return !(med.is_glp1 && med.type_id === 'injection');
}

/** Units that are not items but still mean "this many of what is counted". */
const DIMENSIONLESS_DOSE_UNITS = new Set([
  '',
  'count',
  'dose',
  'serving',
  'puff',
  'spray',
  'patch',
  'lozenge',
  'suppository',
]);

/**
 * True when a dose amount is itself a number of counted items ("2 tablet").
 * False for a mass or volume ("500 mg"), which needs `stock_units_per_dose`.
 */
export function isStockCountedByDoseAmount(med: {
  is_supplement?: boolean;
  dose_unit: string | null;
}): boolean {
  if (med.is_supplement) return true;
  let unit = med.dose_unit?.trim().toLowerCase() ?? '';
  if (unit.length > 2 && unit.endsWith('s') && !unit.endsWith('ss')) {
    unit = unit.slice(0, -1);
  }
  return COUNTABLE_DOSE_UNITS.has(unit) || DIMENSIONLESS_DOSE_UNITS.has(unit);
}

/** Stock units one dose of `doseAmount` in `doseUnit` uses up. */
export function stockUnitsForDose(
  med: {
    is_supplement?: boolean;
    dose_unit: string | null;
    stock_units_per_dose?: number | null;
  },
  doseAmount: number | null | undefined,
  doseUnit?: string | null
): number {
  const counted = isStockCountedByDoseAmount({
    is_supplement: med.is_supplement,
    dose_unit: doseUnit ?? med.dose_unit,
  });
  if (counted) return Math.max(doseAmount ?? 1, 0);
  return med.stock_units_per_dose ?? 1;
}

/** Trims floating point noise from stock arithmetic. */
export function roundStock(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Scheduled use per day, index 0 = `today`. As-needed schedules use nothing. */
function dailyUse(
  med: StockMedication,
  today: string,
  tz: string,
  days: number
): number[] {
  const schedules = (med.schedules ?? []).filter(
    (s) => s.schedule_type_id !== 'prn'
  );
  const use: number[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(today, i);
    let total = 0;
    for (const sched of schedules) {
      const fallbackStart = sched.created_at
        ? instantToDay(sched.created_at, tz)
        : null;
      if (!sched.start_date && fallbackStart && day < fallbackStart) continue;
      if (!isScheduleDueOnDate(sched, day)) continue;
      total += stockUnitsForDose(med, sched.dose_amount ?? med.dose_amount);
    }
    use.push(total);
  }
  return use;
}

/** Whole days, from `use[from]`, that `remaining` covers; null if never used. */
function coveredDays(
  use: number[],
  from: number,
  remaining: number
): number | null {
  let left = remaining;
  let used = false;
  for (let i = 0; i < STOCK_FORECAST_DAYS; i++) {
    const today = use[from + i] ?? 0;
    if (today > 0) used = true;
    left = roundStock(left - today);
    if (left < 0) return i;
  }
  return used ? STOCK_FORECAST_DAYS : null;
}

export type StockLevel = 'ok' | 'low' | 'out';

export interface StockStatus {
  /** Never below 0. */
  remaining: number;
  /** Null when nothing is scheduled (as-needed only, or stopped). */
  daysLeft: number | null;
  level: StockLevel;
}

function levelFor(
  med: StockMedication,
  remaining: number,
  daysLeft: number | null
): StockLevel {
  if (remaining <= 0) return 'out';
  const lowByCount =
    med.low_stock_threshold != null && remaining <= med.low_stock_threshold;
  const lowByDays =
    med.low_stock_days != null &&
    daysLeft != null &&
    daysLeft <= med.low_stock_days;
  return lowByCount || lowByDays ? 'low' : 'ok';
}

/** Null when this medication's stock is not tracked. */
export function getStockStatus(
  med: StockMedication,
  today: string,
  tz: string
): StockStatus | null {
  if (!isStockTrackable(med)) return null;
  if (med.stock_quantity == null || med.stock_remaining == null) return null;
  const remaining = Math.max(med.stock_remaining, 0);
  const daysLeft = med.is_active
    ? coveredDays(dailyUse(med, today, tz, STOCK_FORECAST_DAYS), 0, remaining)
    : null;
  return { remaining, daysLeft, level: levelFor(med, remaining, daysLeft) };
}

/**
 * The first day the stock is expected to be low or out, assuming every
 * scheduled dose is taken. `today` when it already is; null when it is not
 * expected within the forecast.
 */
export function getLowStockDay(
  med: StockMedication,
  today: string,
  tz: string
): string | null {
  const status = getStockStatus(med, today, tz);
  if (!status || !med.is_active) return null;
  if (status.level !== 'ok') return today;
  const use = dailyUse(med, today, tz, STOCK_FORECAST_DAYS * 2);
  let remaining = status.remaining;
  for (let i = 1; i <= STOCK_FORECAST_DAYS; i++) {
    remaining = roundStock(remaining - (use[i - 1] ?? 0));
    const level = levelFor(
      med,
      remaining,
      med.low_stock_days == null ? null : coveredDays(use, i, remaining)
    );
    if (level !== 'ok') return addDays(today, i);
  }
  return null;
}

/** The stock form as typed; both apps edit this. */
export interface StockDraft {
  quantity: string;
  unitsPerDose: string;
  lowThreshold: string;
  lowDays: string;
}

export function stockDraftFrom(med: StockMedication): StockDraft {
  const text = (value: number | null | undefined) =>
    value == null ? '' : String(value);
  return {
    quantity:
      med.stock_quantity == null
        ? ''
        : String(Math.max(med.stock_remaining ?? 0, 0)),
    unitsPerDose: text(med.stock_units_per_dose),
    lowThreshold: text(med.low_stock_threshold),
    lowDays: text(med.low_stock_days),
  };
}

/** Empty is null (not set); anything that is not a number at least 0 is NaN. */
export function parseStockNumber(text: string): number | null {
  const trimmed = text.trim().replace(',', '.');
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : NaN;
}

/**
 * The request for an edited stock form, or null when something typed is not
 * usable. The quantity is sent only when it was changed, so editing a warning
 * level never restarts the count.
 */
export function buildStockUpdate(
  med: StockMedication,
  draft: StockDraft
): UpdateMedicationStockInput | null {
  const quantity = parseStockNumber(draft.quantity);
  const unitsPerDose = parseStockNumber(draft.unitsPerDose);
  const lowThreshold = parseStockNumber(draft.lowThreshold);
  const lowDays = parseStockNumber(draft.lowDays);
  const values = [quantity, unitsPerDose, lowThreshold, lowDays];
  if (values.some((v) => Number.isNaN(v))) return null;
  if (quantity === null || unitsPerDose === 0) return null;
  if (lowDays !== null && (!Number.isInteger(lowDays) || lowDays > 365)) {
    return null;
  }
  const body: UpdateMedicationStockInput = {
    units_per_dose: unitsPerDose,
    low_stock_threshold: lowThreshold,
    low_stock_days: lowDays,
  };
  if (
    med.stock_quantity == null ||
    draft.quantity !== stockDraftFrom(med).quantity
  ) {
    body.quantity = quantity;
  }
  return body;
}

/** Turns tracking off and forgets the warning levels. */
export const STOP_STOCK_TRACKING: UpdateMedicationStockInput = {
  quantity: null,
  units_per_dose: null,
  low_stock_threshold: null,
  low_stock_days: null,
};
