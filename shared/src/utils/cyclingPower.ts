/**
 * Cycling power: threshold power (FTP), its seven zones and the figures for
 * one ride. Cycling and running power are different numbers, so nothing here
 * reads the running critical power, and the estimate comes only from the ride
 * power curve. Every function is pure and tolerates missing readings.
 */

import {
  normalizedPower,
  round,
  secondsInZones,
  timedSeries,
  weightedMean,
} from './powerSeries.ts';
import { powerCurve, type PowerSample } from './powerCurve.ts';
import type { IntervalStep } from './runIntervals.ts';

export const MIN_CYCLING_FTP_WATTS = 50;
export const MAX_CYCLING_FTP_WATTS = 600;
/** The effort a threshold estimate is taken from. */
export const CYCLING_FTP_WINDOW_SECONDS = 20 * 60;
/** Share of the best 20 minute power counted as threshold power. */
export const CYCLING_FTP_FRACTION = 0.95;
/** How far back the estimate looks. */
export const CYCLING_FTP_ESTIMATE_DAYS = 90;

/**
 * Coggan's power zones as whole percentages of threshold power: zones 1 to 6
 * start at these, and zone 7 is anything above `CYCLING_POWER_TOP_PERCENT`.
 */
export const CYCLING_POWER_ZONE_PERCENTS = [0, 56, 76, 91, 106, 121] as const;
export const CYCLING_POWER_TOP_PERCENT = 150;
export const CYCLING_POWER_ZONE_COUNT = CYCLING_POWER_ZONE_PERCENTS.length + 1;

export const CYCLING_POWER_ZONE_COLORS = [
  '#94a3b8',
  '#3b82f6',
  '#22c55e',
  '#eab308',
  '#f97316',
  '#ef4444',
  '#a855f7',
] as const;

/** Readings above this are sensor spikes, treated as missing. */
const MAX_PLAUSIBLE_WATTS = 2500;

const isValidFtp = (watts: number): boolean =>
  Number.isFinite(watts) &&
  watts >= MIN_CYCLING_FTP_WATTS &&
  watts <= MAX_CYCLING_FTP_WATTS;

/**
 * The lowest whole watt in each of the seven zones. Worked out in whole
 * percentages so an exact edge (56% of 250 W) does not drift up a watt.
 */
export function cyclingPowerZoneFloors(ftp: number): number[] {
  return [
    ...CYCLING_POWER_ZONE_PERCENTS.map((percent) =>
      Math.ceil((percent * ftp) / 100)
    ),
    Math.floor((CYCLING_POWER_TOP_PERCENT * ftp) / 100) + 1,
  ];
}

/** Zone 1 to 7 (as index 0 to 6) a power reading falls in. */
export function cyclingPowerZoneIndex(watts: number, ftp: number): number {
  let zone = 0;
  cyclingPowerZoneFloors(ftp).forEach((floor, index) => {
    if (watts >= floor) zone = index;
  });
  return zone;
}

const plausible = (points: readonly PowerSample[]): PowerSample[] =>
  points.map((point) =>
    typeof point.power === 'number' && point.power > MAX_PLAUSIBLE_WATTS
      ? { t: point.t, power: null }
      : point
  );

/** Seconds of the ride spent in each of the seven zones. */
export function computeTimeInCyclingPowerZones(
  points: readonly PowerSample[],
  ftp: number
): number[] {
  if (!(ftp > 0)) return new Array<number>(CYCLING_POWER_ZONE_COUNT).fill(0);
  return secondsInZones(
    timedSeries(plausible(points), 'power'),
    (watts) => cyclingPowerZoneIndex(watts, ftp),
    CYCLING_POWER_ZONE_COUNT
  );
}

export interface CyclingPowerSummary {
  averageWatts: number;
  maxWatts: number;
  normalizedWatts: number | null;
  /** Seconds of power the figures cover. */
  seconds: number;
}

/** Null when the ride has under a minute of power, or only zeros. */
export function summarizeCyclingPower(
  points: readonly PowerSample[]
): CyclingPowerSummary | null {
  const clean = plausible(points);
  const series = timedSeries(clean, 'power');
  const seconds = series.reduce((sum, s) => sum + s.weight, 0);
  const average = weightedMean(series);
  if (average === null || average <= 0 || seconds < 60) return null;
  const np = normalizedPower(clean);
  return {
    averageWatts: round(average, 0),
    maxWatts: round(
      series.reduce((max, s) => Math.max(max, s.value), 0),
      0
    ),
    normalizedWatts: np === null ? null : round(np, 0),
    seconds: Math.round(seconds),
  };
}

/** Normalized power over threshold power, to two places. */
export function cyclingIntensity(
  normalizedWatts: number | null,
  ftp: number | null
): number | null {
  return normalizedWatts !== null && ftp !== null && ftp > 0
    ? round(normalizedWatts / ftp, 2)
    : null;
}

export function wattsPerKilogram(
  watts: number,
  weightKg: number | null | undefined
): number | null {
  return typeof weightKg === 'number' &&
    Number.isFinite(weightKg) &&
    weightKg > 0
    ? round(watts / weightKg, 2)
    : null;
}

export interface CyclingFtpEstimate {
  watts: number;
  /** The day (YYYY-MM-DD) of the ride it was taken from. */
  entryDate: string;
}

/** The parts of the power curve response the estimate reads. */
export interface CyclingFtpCurve {
  durations: readonly number[];
  recent: readonly ({ watts: number; entryDate: string } | null)[];
}

/**
 * 95% of the best 20 minutes in the recent window of the ride power curve.
 * Null without a 20 minute effort, or when the result is out of range.
 */
export function estimateCyclingFtp(
  curve: CyclingFtpCurve | null | undefined
): CyclingFtpEstimate | null {
  if (!curve) return null;
  const best =
    curve.recent[curve.durations.indexOf(CYCLING_FTP_WINDOW_SECONDS)];
  if (!best) return null;
  const watts = Math.round(best.watts * CYCLING_FTP_FRACTION);
  return isValidFtp(watts) ? { watts, entryDate: best.entryDate } : null;
}

export type ResolvedCyclingFtp =
  | { watts: number; source: 'set' }
  | { watts: number; source: 'estimated'; entryDate: string };

/** The power zone (1 to 4) a ride program's step is ridden in. */
export function rideStepZone(
  step: Pick<IntervalStep, 'kind' | 'effort'>
): 1 | 2 | 3 | 4 {
  if (step.effort === 'zone2') return 2;
  if (step.kind !== 'work') return 1;
  return step.effort === 'tempo' ? 3 : 4;
}

/**
 * The watts a ride program's step sits at for a threshold, from the same zones.
 */
export function rideStepWatts(
  step: Pick<IntervalStep, 'kind' | 'effort'>,
  ftp: number
): { minWatts: number; maxWatts: number } {
  const floors = cyclingPowerZoneFloors(ftp);
  const index = rideStepZone(step) - 1;
  return { minWatts: floors[index]!, maxWatts: floors[index + 1]! - 1 };
}

export interface CyclingTestResult {
  /** Best average power over 20 minutes of this ride. */
  bestWatts: number;
  /** The threshold power it suggests: 95% of that. */
  ftpWatts: number;
}

/**
 * What one ride says about threshold power, as the 20-minute test reads it.
 * Null without 20 minutes of power, or when the result is out of range. It is
 * only ever offered to the person, never saved by itself.
 */
export function cyclingTestResult(
  points: readonly PowerSample[]
): CyclingTestResult | null {
  const best = powerCurve(points, [CYCLING_FTP_WINDOW_SECONDS])[0];
  if (best === null || best === undefined) return null;
  const ftpWatts = Math.round(best * CYCLING_FTP_FRACTION);
  return isValidFtp(ftpWatts) ? { bestWatts: best, ftpWatts } : null;
}

/** The person's own threshold when set and in range, else the estimate. */
export function resolveCyclingFtp(
  setWatts: number | null | undefined,
  estimate: CyclingFtpEstimate | null
): ResolvedCyclingFtp | null {
  if (typeof setWatts === 'number' && isValidFtp(setWatts)) {
    return { watts: Math.round(setWatts), source: 'set' };
  }
  return estimate ? { ...estimate, source: 'estimated' } : null;
}
