import type { SleepSeriesPoint } from '../schemas/api/SleepNight.api.zod.ts';

/** Health metric sample rows feeding the night's charts, by metric. */
export const SLEEP_NIGHT_SAMPLE_METRICS = {
  heart_rate: 'bpm',
  hrv: 'rmssd_ms',
  stress: 'level',
  body_battery: 'level',
} as const;
export type SleepNightSampleMetric = keyof typeof SLEEP_NIGHT_SAMPLE_METRICS;

export interface SleepNightSampleRow {
  metric: string;
  source_provider: string | null;
  samples: unknown;
}

/** Most points one overnight series is sent with; more are averaged. */
export const SLEEP_NIGHT_MAX_POINTS = 600;

const readingOf = (
  metric: SleepNightSampleMetric,
  sample: Record<string, unknown>
): number | null => {
  const raw =
    metric === 'hrv'
      ? (sample['rmssd_ms'] ?? sample['sdnn_ms'])
      : sample[SLEEP_NIGHT_SAMPLE_METRICS[metric]];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  // Garmin marks an unmeasurable stress reading with a negative level, and
  // no real heart rate, HRV or Body Battery reading is below zero.
  if (raw < 0) return null;
  if ((metric === 'heart_rate' || metric === 'hrv') && raw === 0) return null;
  return raw;
};

const sameSource = (a: string | null, b: string): boolean =>
  (a ?? '').trim().toLowerCase() === b.trim().toLowerCase();

/**
 * One metric's readings between bedtime and wake time, in time order. The
 * night's own source is used when it recorded any; otherwise every source
 * that did (an Apple Health night takes the phone's heart rate), with a
 * repeated instant kept once.
 */
export function nightSeriesFromSamples(
  rows: readonly SleepNightSampleRow[],
  metric: SleepNightSampleMetric,
  nightSource: string,
  bedtimeMs: number,
  wakeMs: number
): SleepSeriesPoint[] {
  const collect = (keep: (row: SleepNightSampleRow) => boolean) => {
    const byTime = new Map<number, number>();
    for (const row of rows) {
      if (row.metric !== metric || !keep(row)) continue;
      if (!Array.isArray(row.samples)) continue;
      for (const raw of row.samples) {
        if (typeof raw !== 'object' || raw === null) continue;
        const sample = raw as Record<string, unknown>;
        const ms =
          typeof sample['t'] === 'string' ? Date.parse(sample['t']) : NaN;
        if (!Number.isFinite(ms) || ms < bedtimeMs || ms > wakeMs) continue;
        const value = readingOf(metric, sample);
        if (value === null || byTime.has(ms)) continue;
        byTime.set(ms, value);
      }
    }
    return [...byTime.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([ms, v]) => ({ t: new Date(ms).toISOString(), v }));
  };
  const own = collect((row) => sameSource(row.source_provider, nightSource));
  return own.length > 0 ? own : collect(() => true);
}

/** A stored series cut to the night, in time order, unreadable points dropped. */
export function nightSeriesFromStored(
  stored: unknown,
  bedtimeMs: number,
  wakeMs: number
): SleepSeriesPoint[] {
  if (!Array.isArray(stored)) return [];
  const out: { ms: number; point: SleepSeriesPoint }[] = [];
  for (const raw of stored) {
    if (typeof raw !== 'object' || raw === null) continue;
    const point = raw as Record<string, unknown>;
    const ms = typeof point['t'] === 'string' ? Date.parse(point['t']) : NaN;
    if (!Number.isFinite(ms) || ms < bedtimeMs || ms > wakeMs) continue;
    const clean: SleepSeriesPoint = { t: new Date(ms).toISOString() };
    if (typeof point['v'] === 'number' && Number.isFinite(point['v'])) {
      clean.v = point['v'];
    }
    if (
      typeof point['end'] === 'string' &&
      Number.isFinite(Date.parse(point['end']))
    ) {
      clean.end = new Date(Date.parse(point['end'])).toISOString();
    }
    out.push({ ms, point: clean });
  }
  return out.sort((a, b) => a.ms - b.ms).map(({ point }) => point);
}

/**
 * Averages a long series into at most `max` equal time buckets, so a night
 * of one-second heart rate stays light; shorter series are returned as is.
 * Points without a value (events) are never averaged.
 */
export function downsampleSeries(
  points: readonly SleepSeriesPoint[],
  max = SLEEP_NIGHT_MAX_POINTS
): SleepSeriesPoint[] {
  if (points.length <= max || max < 2) return [...points];
  if (points.some((p) => p.v === undefined)) return [...points];
  const first = Date.parse((points[0] as SleepSeriesPoint).t);
  const last = Date.parse((points[points.length - 1] as SleepSeriesPoint).t);
  const span = last - first;
  if (!(span > 0)) return [...points];
  const buckets = new Map<number, { msSum: number; vSum: number; n: number }>();
  for (const point of points) {
    const ms = Date.parse(point.t);
    const index = Math.min(max - 1, Math.floor(((ms - first) / span) * max));
    const bucket = buckets.get(index) ?? { msSum: 0, vSum: 0, n: 0 };
    bucket.msSum += ms;
    bucket.vSum += point.v as number;
    bucket.n += 1;
    buckets.set(index, bucket);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, b]) => ({
      t: new Date(Math.round(b.msSum / b.n)).toISOString(),
      v: Math.round((b.vSum / b.n) * 10) / 10,
    }));
}

/**
 * The parts of these restless spans inside a night's stage window, in epoch ms.
 * Editing a night keeps its stored spans, so some can fall outside its stages;
 * those, and spans that do not end after they start, are left out.
 */
export function restlessSpansInWindow(
  spans: readonly { t: string; end: string }[] | null | undefined,
  windowStartMs: number,
  windowEndMs: number
): { startMs: number; endMs: number }[] {
  return (spans ?? []).flatMap((span) => {
    const startMs = Math.max(Date.parse(span.t), windowStartMs);
    const endMs = Math.min(Date.parse(span.end), windowEndMs);
    // Also false when either date does not parse.
    return endMs > startMs ? [{ startMs, endMs }] : [];
  });
}
