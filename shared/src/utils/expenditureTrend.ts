import {
  EXPENDITURE_DAILY_MAX_DAYS,
  EXPENDITURE_WEEKLY_STEP_DAYS,
} from '../constants/expenditureRange.ts';
import type {
  AdaptiveTdeeRangeGranularity,
  AdaptiveTdeeRangeRow,
} from '../schemas/api/AdaptiveTdeeRange.api.zod.ts';
import { addDays, compareDays, daysBetween } from './timezone.ts';

// The expenditure history chart (web Reports, mobile Health Trends): which days a
// range is sampled on, and how each answered day is drawn. One implementation, so
// the two apps can never disagree about what counts as a measured estimate.

/**
 * `daily` or `weekly`: what a request resolves to for this range. Daily is only ever
 * served within the budget the server can compute without stalling (`auto` applies it
 * too), so a caller who asks for `daily` over a longer range gets the weekly sampling.
 */
export function resolveExpenditureGranularity(
  startDate: string,
  endDate: string,
  granularity: AdaptiveTdeeRangeGranularity = 'auto'
): 'daily' | 'weekly' {
  if (granularity === 'weekly') return 'weekly';
  return daysBetween(startDate, endDate) + 1 <= EXPENDITURE_DAILY_MAX_DAYS
    ? 'daily'
    : 'weekly';
}

/**
 * The days an answer covers, oldest first. A weekly range steps back from `endDate`,
 * so the newest point is always the most recent day asked for.
 */
export function expenditureSampleDays(
  startDate: string,
  endDate: string,
  granularity: AdaptiveTdeeRangeGranularity = 'auto'
): string[] {
  const step =
    resolveExpenditureGranularity(startDate, endDate, granularity) === 'daily'
      ? 1
      : EXPENDITURE_WEEKLY_STEP_DAYS;
  const days: string[] = [];
  for (
    let day = endDate;
    compareDays(day, startDate) >= 0;
    day = addDays(day, -step)
  ) {
    days.push(day);
  }
  return days.reverse();
}

/**
 * How a day's estimate is drawn. Only `fallback` is not the person's own data: it is
 * the formula (BMR times activity) with nothing learned from weight or food, so it
 * must never look like a measurement.
 */
export type ExpenditureDisplayState =
  'measured' | 'learning' | 'held' | 'fading' | 'fallback';

export function expenditureDisplayState(
  row: Pick<AdaptiveTdeeRangeRow, 'isFallback' | 'estimateStatus'>
): ExpenditureDisplayState {
  if (row.isFallback || row.estimateStatus === 'fallback') return 'fallback';
  switch (row.estimateStatus) {
    case 'learning':
      return 'learning';
    case 'held':
      return 'held';
    case 'fading':
      return 'fading';
    default:
      return 'measured';
  }
}

/** True for every state that carries something learned from the person's own logs. */
export function isMeasuredExpenditure(
  row: Pick<AdaptiveTdeeRangeRow, 'isFallback' | 'estimateStatus'>
): boolean {
  return expenditureDisplayState(row) !== 'fallback';
}

export interface ExpenditureChartPoint {
  date: string;
  state: ExpenditureDisplayState;
  /** The solid line, in kcal. Null on fallback days, so the line breaks there. */
  measured: number | null;
  /** The formula baseline, in kcal, drawn apart and muted. Null on measured days. */
  fallback: number | null;
  /** The estimate was held to within the plausibility cap of the formula baseline. */
  wasClamped: boolean;
  /** Average daily intake over the window the estimate was built from, in kcal. */
  avgIntake: number | null;
}

/** One chart point per answered day. Values stay in kcal; the app converts for display. */
export function buildExpenditureChartPoints(
  rows: readonly AdaptiveTdeeRangeRow[]
): ExpenditureChartPoint[] {
  return rows.map((row) => {
    const state = expenditureDisplayState(row);
    const isFallback = state === 'fallback';
    return {
      date: row.date,
      state,
      measured: isFallback ? null : row.tdee,
      fallback: isFallback ? row.tdee : null,
      wasClamped: row.wasClamped === true,
      avgIntake:
        !isFallback && row.avgIntake !== undefined && row.avgIntake > 0
          ? row.avgIntake
          : null,
    };
  });
}

/** True when no answered day carries an estimate of the person's own: nothing worth charting yet. */
export function hasNoMeasuredExpenditure(
  rows: readonly AdaptiveTdeeRangeRow[]
): boolean {
  return rows.every((row) => !isMeasuredExpenditure(row));
}

/**
 * The least the energy axis spans, in kcal. A chart fitted tightly to a flat estimate
 * would draw a change of a few kcal as a cliff.
 */
export const EXPENDITURE_MIN_AXIS_SPAN_KCAL = 200;

/** `[min, max]`, widened evenly around its middle until it spans at least `minSpan`. */
export function widenToMinSpan(
  min: number,
  max: number,
  minSpan: number
): [number, number] {
  const missing = minSpan - (max - min);
  if (missing <= 0) return [min, max];
  return [min - missing / 2, max + missing / 2];
}

/**
 * Whether a day's estimate is being held at the limit of how far it may sit from the
 * formula baseline, and on which side the person's own logs point. `unknown` when the
 * row does not say. Null when it is not held.
 */
export function expenditureLimit(
  row: Pick<
    AdaptiveTdeeRangeRow,
    'isFallback' | 'wasClamped' | 'rawTdee' | 'clampMin' | 'clampMax'
  >
): 'above' | 'below' | 'unknown' | null {
  if (row.isFallback || row.wasClamped !== true) return null;
  const { rawTdee, clampMin, clampMax } = row;
  if (rawTdee !== undefined && clampMax !== undefined && rawTdee > clampMax)
    return 'above';
  if (rawTdee !== undefined && clampMin !== undefined && rawTdee < clampMin)
    return 'below';
  return 'unknown';
}
