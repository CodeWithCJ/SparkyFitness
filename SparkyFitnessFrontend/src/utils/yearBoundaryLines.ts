import { dayToUtcRange, instantToDay } from '@workspace/shared';
import { parseDateToTimestamp } from '@/utils/chartUtils';

export interface DateAxisPoint {
  date: string;
  timestamp: number | null;
  axisValue?: string | number;
}

/** Retain a year-only bucket label, but remove a year appended to a date label. */
export function withoutYearSuffix(label: string): string {
  return label.replace(/,?\s+\d{4}$/, '');
}

export function dateAxisPoints(dates: readonly string[]): DateAxisPoint[] {
  return dates.map((date) => ({ date, timestamp: parseDateToTimestamp(date) }));
}

export function labeledDateAxisPoints(
  rows: readonly { date: string; label: string }[]
): DateAxisPoint[] {
  return rows.map(({ date, label }) => ({
    date,
    timestamp: parseDateToTimestamp(date),
    axisValue: label,
  }));
}

type DatedAxisPoint = DateAxisPoint & { timestamp: number };

/** The points that carry a usable timestamp, oldest first. */
export function datedAxisPoints(
  points: readonly DateAxisPoint[]
): DatedAxisPoint[] {
  return points
    .filter(
      (point): point is DatedAxisPoint =>
        point.timestamp !== null && Number.isFinite(point.timestamp)
    )
    .sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Where a moment falls on a chart's date axis. A time axis places it itself; a
 * point axis has a slot per reading, so the moment goes on a reading of the same
 * time or between the two readings around it. Undefined outside the readings: a
 * moment from the first reading's day up to the last reading, nothing else, so a
 * chart with one reading places only a moment on that reading's day (its time
 * axis has no width, and would put any moment on the reading).
 */
export function dateAxisPosition(
  dated: readonly DatedAxisPoint[],
  moment: number,
  scale: (value: string | number) => number | undefined,
  mode: 'time' | 'point'
): number | undefined {
  const first = dated[0];
  const last = dated[dated.length - 1];
  if (!first || !last) {
    return undefined;
  }
  const firstDay = new Date(first.timestamp);
  firstDay.setHours(0, 0, 0, 0);
  if (moment < firstDay.getTime() || moment > last.timestamp) {
    return undefined;
  }
  // Earlier on the first reading's day is drawn on that reading.
  const timestamp = Math.max(moment, first.timestamp);

  if (mode === 'time') {
    const position = scale(timestamp);
    return position !== undefined && Number.isFinite(position)
      ? position
      : undefined;
  }

  const nextIndex = dated.findIndex((point) => point.timestamp >= timestamp);
  const after = dated[nextIndex];
  if (!after) {
    return undefined;
  }
  if (after.timestamp === timestamp) {
    const position = scale(after.axisValue ?? after.date);
    return position !== undefined && Number.isFinite(position)
      ? position
      : undefined;
  }
  const before = dated[nextIndex - 1];
  if (!before) {
    return undefined;
  }
  const left = scale(before.axisValue ?? before.date);
  const right = scale(after.axisValue ?? after.date);
  if (left === undefined || right === undefined) {
    return undefined;
  }
  const fraction =
    (timestamp - before.timestamp) / (after.timestamp - before.timestamp);
  const position = left + fraction * (right - left);
  return Number.isFinite(position) ? position : undefined;
}

export function yearBoundaryCoordinates(
  points: readonly DateAxisPoint[],
  scale: (value: string | number) => number | undefined,
  mode: 'time' | 'point',
  timezone?: string
): Array<{ year: number; x: number }> {
  const dated = datedAxisPoints(points);
  if (dated.length < 2) {
    return [];
  }

  const firstPoint = dated[0];
  const lastPoint = dated[dated.length - 1];
  if (!firstPoint || !lastPoint) {
    return [];
  }
  const first = firstPoint.timestamp;
  const last = lastPoint.timestamp;
  const coordinates: Array<{ year: number; x: number }> = [];
  const yearOf = (timestamp: number) =>
    timezone
      ? Number(instantToDay(timestamp, timezone).slice(0, 4))
      : new Date(timestamp).getFullYear();
  for (let year = yearOf(first) + 1; year <= yearOf(last); year++) {
    const boundary = timezone
      ? dayToUtcRange(`${year}-01-01`, timezone).start.getTime()
      : parseDateToTimestamp(`${year}-01-01`);
    if (boundary === null || boundary <= first || boundary > last) {
      continue;
    }
    const position = dateAxisPosition(dated, boundary, scale, mode);
    if (position !== undefined) {
      coordinates.push({ year, x: position });
    }
  }
  return coordinates;
}
