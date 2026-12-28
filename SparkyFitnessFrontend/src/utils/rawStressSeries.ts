import type { TFunction } from 'i18next';
import type { StressDataPoint } from '@/types';

/** The fields of a "Raw Stress Data" row the stress chart needs. */
export interface StressSeriesRow {
  entry_date?: string | null;
  source?: string | null;
  value: string | number;
}

/**
 * Whether a row was typed in rather than synced. The table's default source is
 * 'manual', so a row without one counts as manual.
 */
export const isManualSeriesRow = (row: { source?: string | null }): boolean =>
  (row.source ?? 'manual') === 'manual';

/**
 * The readings of one stored stress series. Garmin syncs store a JS array in a
 * text column, so the value is usually a PostgreSQL array literal of quoted
 * JSON objects; plain JSON arrays and objects are read too.
 */
export const parseStressMeasurement = (
  value: string | number
): StressDataPoint[] => {
  if (typeof value !== 'string') return [];

  let cleaned = value.trim();

  if (cleaned.startsWith('{"{') || cleaned.startsWith('{"{\\"')) {
    cleaned = `[${cleaned.substring(1, cleaned.length - 1)}]`;
  }

  cleaned = cleaned.replace(/\\"/g, '"');

  cleaned = cleaned.replace(/"(\{.*?\})"/g, '$1');

  if (cleaned.match(/\}\s*\{/)) {
    cleaned = `[${cleaned.replace(/\}\s*\{/g, '},{')}]`;
  }

  try {
    const parsed: unknown = JSON.parse(cleaned);

    if (Array.isArray(parsed)) {
      const result: StressDataPoint[] = [];
      parsed.forEach((val) => {
        if (Array.isArray(val)) {
          result.push(...(val as StressDataPoint[]));
        } else if (typeof val === 'object' && val !== null) {
          result.push(val as StressDataPoint);
        }
      });
      return result;
    }

    if (typeof parsed === 'object' && parsed !== null) {
      return [parsed as StressDataPoint];
    }

    return [];
  } catch {
    return [];
  }
};

/**
 * What a screen shows in place of a value of a raw series category (a day of
 * Garmin readings is about 20 KB): how many readings it holds, or "Data
 * series" when none can be read. Used by the Check-In recent list and the
 * Reports table; the CSV export keeps the full value.
 */
export const rawSeriesSummary = (
  t: TFunction,
  value: string | number
): string => {
  const readings = parseStressMeasurement(value).length;
  return readings > 0
    ? t('measurements.rawSeriesReadings', {
        count: readings,
        defaultValue_one: 'Data series, {{count}} reading',
        defaultValue_other: 'Data series, {{count}} readings',
      })
    : t('measurements.rawSeries', 'Data series');
};

/** A reading's instant, or Infinity when its time is missing or unreadable. */
const readingInstant = (point: StressDataPoint): number => {
  const instant =
    typeof point?.time === 'string' ? Date.parse(point.time) : Number.NaN;
  return Number.isNaN(instant) ? Number.POSITIVE_INFINITY : instant;
};

/**
 * The readings the stress chart draws, oldest first. Before #3848 the check-in
 * offered the series as a field, and saving it stored a manual copy of the
 * series it showed: next to the synced (Garmin) row of that day, or, through
 * "Use last", on another day. Each reading is drawn once per instant (its
 * time string when that cannot be read): synced rows first, then manual ones,
 * so a manual row only adds readings no synced row has (a day with only a
 * manual series keeps it). The chart draws points in the order given and the
 * rows arrive newest day first, so the readings are then sorted by time; a
 * reading without a time, or with one that cannot be read, is kept, after the
 * others.
 */
export const stressChartPoints = (
  rows: readonly StressSeriesRow[]
): StressDataPoint[] => {
  const ordered = [
    ...rows.filter((row) => !isManualSeriesRow(row)),
    ...rows.filter(isManualSeriesRow),
  ];
  // Garmin records stress every 3 minutes, about 175,000 readings a year, so
  // each time is read once.
  const seen = new Set<number | string>();
  const points: { point: StressDataPoint; instant: number }[] = [];
  for (const row of ordered) {
    for (const point of parseStressMeasurement(row.value)) {
      const instant = readingInstant(point);
      if (typeof point?.time === 'string') {
        const key = Number.isFinite(instant) ? instant : point.time;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      points.push({ point, instant });
    }
  }
  // Array.prototype.sort is stable, so readings without a readable time keep
  // the order above.
  return points
    .sort((a, b) =>
      a.instant === b.instant ? 0 : a.instant < b.instant ? -1 : 1
    )
    .map(({ point }) => point);
};
