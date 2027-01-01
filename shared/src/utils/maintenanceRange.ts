import { addDays, compareDays, daysBetween } from './timezone.ts';
import {
  computeDailyWeightTrend,
  type WeightSample,
  type WeightTrendOptions,
} from './weightTrend.ts';

// Keeping weight off: a range around the weight at the switch to maintenance,
// and a calm heads-up when the trend (never one weigh-in) leaves it. Nothing
// here changes a calorie target. All weights are kilograms except where a name
// says otherwise, so kilograms and pounds give the same days.

/** Either side of the weight at the switch. */
export const MAINTENANCE_RANGE_FRACTION = 0.03;
/** Weigh-ins needed in the last `MAINTENANCE_WINDOW_DAYS` to say anything. */
export const MAINTENANCE_MIN_WEIGH_INS = 5;
export const MAINTENANCE_WINDOW_DAYS = 14;
/** Days in a row the trend must be outside the range. */
export const MAINTENANCE_OUTSIDE_DAYS = 7;
/** How long "Not now" hides the card. */
export const MAINTENANCE_DISMISS_DAYS = 30;
/** A further move of this share of the trend brings a dismissed card back. */
export const MAINTENANCE_DISMISS_MOVE_FRACTION = 0.015;
/** Below this BMI nobody is nudged to weigh less. */
export const UNDERWEIGHT_BMI = 18.5;
/** Body fat up by less than this many points still reads as steady. */
const BODY_FAT_STEADY_POINTS = 0.5;
const BODY_FAT_RECENT_DAYS = 14;
const BODY_FAT_MIN_READINGS = 2;

export interface MaintenanceRange {
  lowKg: number;
  highKg: number;
}

export type MaintenancePosition = 'too_few' | 'in' | 'above' | 'below';

export interface MaintenanceAssessment {
  position: MaintenancePosition;
  /** Latest smoothed weight; null without weigh-ins. */
  trendKg: number | null;
  /**
   * First day of the current run of trend days inside the range, when the
   * latest trend is inside it.
   */
  insideSince: string | null;
}

/**
 * The range offered for `weight`: 3% either side, rounded to whole units of
 * whatever `weight` is in, so a person picks from round numbers.
 */
export function suggestedMaintenanceRange(weight: number): {
  low: number;
  high: number;
} {
  return {
    low: Math.round(weight * (1 - MAINTENANCE_RANGE_FRACTION)),
    high: Math.round(weight * (1 + MAINTENANCE_RANGE_FRACTION)),
  };
}

interface MaintenanceGoalSettings {
  goal_mode?: string | null;
  goal_mode_custom_percentage?: number | null;
  goal_mode_weekly_change_kg?: number | null;
}

/**
 * Whether the day's Goal Mode holds weight: maintain, or a manual or weekly
 * setting of zero (which is how a maintenance diet phase reads). Recomposition
 * is not maintenance: it aims to change the body at a steady weight.
 */
export function isMaintenanceGoal(
  settings: MaintenanceGoalSettings | null | undefined
): boolean {
  switch (settings?.goal_mode ?? 'maintain') {
    case 'maintain':
      return true;
    case 'manual':
      return Number(settings?.goal_mode_custom_percentage ?? 0) === 0;
    case 'weekly':
      return Number(settings?.goal_mode_weekly_change_kg ?? 0) === 0;
    default:
      return false;
  }
}

/** Where the weight trend stands against the range on `today`. */
export function assessMaintenanceRange(
  samples: readonly WeightSample[],
  range: MaintenanceRange,
  today: string,
  options?: WeightTrendOptions
): MaintenanceAssessment {
  const logged = samples.filter(
    (s) => compareDays(s.date, today) <= 0 && s.weight > 0
  );
  const daily = computeDailyWeightTrend(logged, options);
  const last = daily[daily.length - 1];
  const windowStart = addDays(today, -(MAINTENANCE_WINDOW_DAYS - 1));
  const recentDays = new Set(
    logged
      .filter((s) => compareDays(s.date, windowStart) >= 0)
      .map((s) => s.date)
  );
  if (!last || recentDays.size < MAINTENANCE_MIN_WEIGH_INS) {
    return {
      position: 'too_few',
      trendKg: last?.trend ?? null,
      insideSince: null,
    };
  }

  // A hair of tolerance so a trend sitting exactly on an edge is inside.
  const above = (trend: number) => trend > range.highKg + 1e-9;
  const below = (trend: number) => trend < range.lowKg - 1e-9;
  const run = daily.slice(-MAINTENANCE_OUTSIDE_DAYS);
  const full = run.length === MAINTENANCE_OUTSIDE_DAYS;
  const position: MaintenancePosition =
    full && run.every((p) => above(p.trend))
      ? 'above'
      : full && run.every((p) => below(p.trend))
        ? 'below'
        : 'in';

  let insideSince: string | null = null;
  for (let i = daily.length - 1; i >= 0; i--) {
    const point = daily[i]!;
    if (above(point.trend) || below(point.trend)) break;
    insideSince = point.date;
  }
  return { position, trendKg: last.trend, insideSince };
}

/**
 * Full months in the range, for the one line shown on the first of a month.
 * Null on other days, outside the range, or under one month.
 */
export function monthsInMaintenanceRange(
  assessment: MaintenanceAssessment,
  startedOn: string,
  today: string
): number | null {
  if (assessment.position !== 'in' || !assessment.insideSince) return null;
  if (!today.endsWith('-01')) return null;
  const from =
    compareDays(assessment.insideSince, startedOn) > 0
      ? assessment.insideSince
      : startedOn;
  const [fromYear = 0, fromMonth = 0, fromDay = 0] = from
    .split('-')
    .map(Number);
  const [year = 0, month = 0] = today.split('-').map(Number);
  const months =
    (year - fromYear) * 12 + (month - fromMonth) - (fromDay > 1 ? 1 : 0);
  return months >= 1 ? months : null;
}

export interface MaintenanceDismissal {
  /** YYYY-MM-DD the person chose "Not now". */
  on: string;
  /** The trend at that moment. */
  trendKg: number;
}

/**
 * Whether "Not now" still hides the card: for 30 days, unless the trend has
 * moved another 1.5% away from the range or is now on the other side of it.
 */
export function isMaintenanceDismissed(
  position: 'above' | 'below',
  trendKg: number,
  range: MaintenanceRange,
  dismissal: MaintenanceDismissal | null | undefined,
  today: string
): boolean {
  if (!dismissal) return false;
  if (daysBetween(dismissal.on, today) >= MAINTENANCE_DISMISS_DAYS)
    return false;
  const sameSide =
    position === 'above'
      ? dismissal.trendKg > range.highKg
      : dismissal.trendKg < range.lowKg;
  if (!sameSide) return false;
  const moved =
    position === 'above'
      ? trendKg - dismissal.trendKg
      : dismissal.trendKg - trendKg;
  return moved < dismissal.trendKg * MAINTENANCE_DISMISS_MOVE_FRACTION - 1e-9;
}

/**
 * Whether logged body fat is level or falling: the last two weeks against the
 * readings before them. False without at least two readings on each side.
 */
export function isBodyFatSteadyOrDown(
  readings: readonly { date: string; percent: number }[],
  today: string
): boolean {
  const cutoff = addDays(today, -BODY_FAT_RECENT_DAYS);
  const recent = readings.filter((r) => compareDays(r.date, cutoff) > 0);
  const earlier = readings.filter((r) => compareDays(r.date, cutoff) <= 0);
  if (
    recent.length < BODY_FAT_MIN_READINGS ||
    earlier.length < BODY_FAT_MIN_READINGS
  ) {
    return false;
  }
  const mean = (list: typeof recent) =>
    list.reduce((sum, r) => sum + r.percent, 0) / list.length;
  return mean(recent) - mean(earlier) < BODY_FAT_STEADY_POINTS;
}

export function isUnderweight(
  weightKg: number | null | undefined,
  heightCm: number | null | undefined
): boolean {
  if (!weightKg || !heightCm) return false;
  return weightKg / (heightCm / 100) ** 2 < UNDERWEIGHT_BMI;
}

export type MaintenanceCard = 'none' | 'ask' | 'above' | 'below';

export interface MaintenanceCardInput {
  today: string;
  maintaining: boolean;
  /** Pregnancy, the year after birth, or under 18. */
  excluded: boolean;
  range: MaintenanceRange | null;
  /** The person said no to picking a range. */
  declined: boolean;
  assessment: MaintenanceAssessment | null;
  /** Latest trend weight, for offering a range. */
  currentKg: number | null;
  heightCm: number | null;
  goalKg: number | null;
  bodyFatSteadyOrDown: boolean;
  dismissal: MaintenanceDismissal | null;
}

/** The one card to show, if any. */
export function maintenanceCard(input: MaintenanceCardInput): MaintenanceCard {
  const { range, assessment, today } = input;
  if (!input.maintaining || input.excluded) return 'none';
  if (!range) {
    return input.declined || input.currentKg === null ? 'none' : 'ask';
  }
  if (!assessment || assessment.trendKg === null) return 'none';
  const { position, trendKg } = assessment;
  if (position !== 'above' && position !== 'below') return 'none';
  if (
    isMaintenanceDismissed(position, trendKg, range, input.dismissal, today)
  ) {
    return 'none';
  }
  if (position === 'below') return 'below';
  // Never ask someone who is, or whose goal or range would make them,
  // underweight to weigh less.
  const underweight = [trendKg, input.goalKg, range.highKg].some((kg) =>
    isUnderweight(kg, input.heightCm)
  );
  return underweight || input.bodyFatSteadyOrDown ? 'none' : 'above';
}
