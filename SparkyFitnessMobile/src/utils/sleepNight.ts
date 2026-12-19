import type { SleepSeriesPoint } from '@workspace/shared';

/**
 * A device's code, worded: `POSITIVE_LONG_AND_DEEP` → "Long and deep",
 * `NO_CHANGE` → "No change". The tone prefix is dropped; the words carry it.
 */
export const wordDeviceCode = (code: string | undefined): string | null => {
  if (!code) return null;
  const words = code
    .trim()
    .replace(/^(POSITIVE|NEGATIVE|NEUTRAL)_/i, '')
    .replace(/[_\s]+/g, ' ')
    .trim()
    .toLowerCase();
  if (!words) return null;
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The point nearest an instant, when one lies within `withinMs` of it. */
export const nearestPoint = (
  points: readonly SleepSeriesPoint[],
  ms: number,
  withinMs: number
): { index: number; point: SleepSeriesPoint } | null => {
  let best: { index: number; point: SleepSeriesPoint } | null = null;
  let bestGap = Infinity;
  points.forEach((point, index) => {
    const gap = Math.abs(Date.parse(point.t) - ms);
    if (gap < bestGap) {
      bestGap = gap;
      best = { index, point };
    }
  });
  return bestGap <= withinMs ? best : null;
};

/** The average of a series' values, or null without any. */
export const seriesAverage = (
  points: readonly SleepSeriesPoint[]
): number | null => {
  const values = points
    .map((p) => p.v)
    .filter((v): v is number => typeof v === 'number');
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
};

/** Codes that mean "nothing to say", never shown. */
const SILENT_CODES = new Set(['NONE', 'NO_DATA', 'NO_CHANGE', 'UNKNOWN', '']);

export const isSilentCode = (code: string | undefined): boolean =>
  SILENT_CODES.has((code ?? '').trim().toUpperCase());

/**
 * Which way a sleep need adjustment moved it: Garmin's codes start with
 * `INCREAS…` or `DECREAS…` (`DECREASING_HIGH_QUALITY`); anything else did not
 * move it.
 */
export const needAdjustmentDirection = (
  code: string | undefined
): 'up' | 'down' | null => {
  const upper = (code ?? '').trim().toUpperCase();
  if (upper.startsWith('INCREAS')) return 'up';
  if (upper.startsWith('DECREAS')) return 'down';
  return null;
};

/**
 * The kind of day Garmin's insight is about, read from its code and the
 * personalized one (`POSITIVE_EXERCISE` with
 * `MOD_EXERCISE_POS_…_VIGOROUS_DURING_DAY`). Null for a code we can't word,
 * so nothing half-read is ever shown.
 */
export type SleepInsightKind =
  | 'exerciseVigorous'
  | 'exerciseModerate'
  | 'exercise'
  | 'stressfulDay'
  | 'veryStressfulDay';

export const sleepInsightKind = (
  insight: string | undefined,
  personalized: string | undefined
): SleepInsightKind | null => {
  const code = (insight ?? '').toUpperCase();
  const detail = (personalized ?? '').toUpperCase();
  if (code.includes('EXERCISE') || detail.includes('EXERCISE')) {
    if (detail.includes('VIGOROUS')) return 'exerciseVigorous';
    if (detail.includes('MODERATE')) return 'exerciseModerate';
    return 'exercise';
  }
  if (code.includes('STRESS') || detail.includes('STRESS')) {
    return detail.includes('VERY_STRESSFUL')
      ? 'veryStressfulDay'
      : 'stressfulDay';
  }
  return null;
};
