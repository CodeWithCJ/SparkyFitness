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

export function yearBoundaryCoordinates(
  points: readonly DateAxisPoint[],
  scale: (value: string | number) => number | undefined,
  mode: 'time' | 'point',
  timezone?: string
): Array<{ year: number; x: number }> {
  const dated = points
    .filter(
      (point): point is DateAxisPoint & { timestamp: number } =>
        point.timestamp !== null && Number.isFinite(point.timestamp)
    )
    .sort((a, b) => a.timestamp - b.timestamp);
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

    if (mode === 'time') {
      const position = scale(boundary);
      if (position !== undefined && Number.isFinite(position)) {
        coordinates.push({ year, x: position });
      }
      continue;
    }

    const nextIndex = dated.findIndex((point) => point.timestamp >= boundary);
    if (nextIndex < 1) {
      continue;
    }
    const before = dated[nextIndex - 1];
    const after = dated[nextIndex];
    if (!before || !after) {
      continue;
    }
    const left = scale(before.axisValue ?? before.date);
    const right = scale(after.axisValue ?? after.date);
    if (left === undefined || right === undefined) {
      continue;
    }
    const fraction =
      (boundary - before.timestamp) / (after.timestamp - before.timestamp);
    const position = left + fraction * (right - left);
    if (Number.isFinite(position)) {
      coordinates.push({ year, x: position });
    }
  }
  return coordinates;
}
