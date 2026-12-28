import type { DailyWatchMetricsRow } from '../services/api/measurementsApi';
import { addDays } from './dateUtils';

/** Days of history the card reads: four weeks for the score changes. */
export const WATCH_TRAINING_DAYS = 28;
/** Intensity minutes are counted over this many days, ending today. */
export const INTENSITY_WEEK_DAYS = 7;
/** The weekly intensity-minutes goal Garmin and the WHO use by default. */
export const INTENSITY_WEEKLY_GOAL = 150;

export interface WatchScore {
  value: number;
  /** Day of the latest reading. */
  day: string;
  /** Change since the earliest reading in the window; null with one reading. */
  change: number | null;
}

export interface WatchTrainingSummary {
  /** Hours until recovered, from today's sync only; null when none today. */
  recoveryHours: number | null;
  enduranceScore: WatchScore | null;
  hillScore: WatchScore | null;
  /** Intensity minutes over the last seven days, or null with no readings. */
  intensityMinutes: number | null;
  /** Days of the last seven that had an intensity-minutes reading. */
  intensityDays: number;
}

const finite = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * One reading per day for a field. Several sources can each have a row on a
 * day; the first with a reading is kept, and a day without one is left out.
 */
function byDay(
  rows: readonly DailyWatchMetricsRow[],
  read: (row: DailyWatchMetricsRow) => number | null | undefined
): Map<string, number> {
  const days = new Map<string, number>();
  for (const row of rows) {
    const day = row.entry_date.slice(0, 10);
    const value = finite(read(row));
    if (value != null && !days.has(day)) days.set(day, value);
  }
  return days;
}

function score(days: Map<string, number>): WatchScore | null {
  const sorted = [...days.entries()].sort(([a], [b]) => a.localeCompare(b));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (!first || !last) return null;
  return {
    value: last[1],
    day: last[0],
    change: sorted.length > 1 ? last[1] - first[1] : null,
  };
}

/**
 * What the watch said about training over the last four weeks: recovery time
 * as of today's sync (an older one is out of date, as it counts down), the
 * latest endurance and hill scores with their change, and the week's
 * intensity minutes. Null when there is nothing to show.
 */
export function watchTrainingSummary(
  rows: readonly DailyWatchMetricsRow[],
  today: string
): WatchTrainingSummary | null {
  const recovery = byDay(rows, (row) => row.recovery_time_hours);
  const intensity = byDay(rows, (row) => row.exercise_minutes);
  const weekStart = addDays(today, -(INTENSITY_WEEK_DAYS - 1));
  const week = [...intensity.entries()].filter(
    ([day]) => day >= weekStart && day <= today
  );
  const summary: WatchTrainingSummary = {
    recoveryHours: recovery.get(today) ?? null,
    enduranceScore: score(byDay(rows, (row) => row.endurance_score)),
    hillScore: score(byDay(rows, (row) => row.hill_score)),
    intensityMinutes:
      week.length > 0 ? week.reduce((sum, [, value]) => sum + value, 0) : null,
    intensityDays: week.length,
  };
  return summary.recoveryHours == null &&
    summary.enduranceScore == null &&
    summary.hillScore == null &&
    summary.intensityMinutes == null
    ? null
    : summary;
}
