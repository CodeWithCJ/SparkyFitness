import type { ExerciseSessionResponse } from '../schemas/api/ExerciseEntries.api.zod.ts';
import type { DailyHealthMetrics } from '../schemas/database/DailyHealthMetrics.zod.ts';
import type {
  HealthMetric,
  HealthMetricSamples,
} from '../schemas/database/HealthMetricSamples.zod.ts';
import { localDateTimeToUtc } from './timezone.ts';

/**
 * The Body Battery and stress card (web Diary, mobile Dashboard): one chart with
 * the Body Battery curve over the day's stress, and the sleep and workouts that
 * moved it. Both apps draw what `buildBodyBatteryStressDay` and
 * `bodyBatteryStressPaths` return; neither works out a level, a band, a duration
 * or a shape itself.
 */

export type BodyBatteryLevel = 'low' | 'moderate' | 'good' | 'excellent';

/** The words for a Body Battery value, 0 to 100. */
export function bodyBatteryLevel(value: number): BodyBatteryLevel {
  if (value <= 25) return 'low';
  if (value <= 50) return 'moderate';
  if (value <= 75) return 'good';
  return 'excellent';
}

/** Calmest first, the order both apps list and stack them in. */
export const STRESS_BANDS = ['rest', 'low', 'medium', 'high'] as const;
export type StressBand = (typeof STRESS_BANDS)[number];

/** Garmin's bands: rest to 25, low to 50, medium to 75, high above. */
export function stressBand(level: number): StressBand {
  if (level <= 25) return 'rest';
  if (level <= 50) return 'low';
  if (level <= 75) return 'medium';
  return 'high';
}

/** One stretch of the day; a value is null where the watch has no reading. */
export interface BodyBatteryStressPoint {
  startMs: number;
  bodyBattery: number | null;
  stress: number | null;
}

interface BodyBatteryDay {
  source: string;
  /** The day's last reading; null when only the daily totals were sent. */
  latest: { value: number; atMs: number } | null;
  highest: number | null;
  lowest: number | null;
  charged: number | null;
  drained: number | null;
}

interface StressDay {
  source: string;
  average: number;
  highest: number | null;
  /** Seconds in each band; null when there are no readings to add up. */
  bandSeconds: Record<StressBand, number> | null;
}

export type BodyBatteryEventKind = 'sleep' | 'nap' | 'workout';

/** A sleep or workout of the day, and what it did to the Body Battery. */
export interface BodyBatteryEvent {
  id: string;
  kind: BodyBatteryEventKind;
  /** The workout's own name; null for sleep. */
  name: string | null;
  startMs: number;
  endMs: number;
  seconds: number;
  /** Points gained or lost; null when it cannot be told. */
  change: number | null;
  /** It ends on a later day, so its change is that day's. */
  endsLater: boolean;
}

export interface BodyBatteryStressDay {
  bodyBattery: BodyBatteryDay | null;
  stress: StressDay | null;
  /** Midnight to midnight; empty when there are no readings to chart. */
  points: BodyBatteryStressPoint[];
  /** In the order they started; one may begin before the day or end after it. */
  events: BodyBatteryEvent[];
}

/** The fields of a sleep entry the card reads. */
export interface BodyBatterySleep {
  id: string;
  bedtime: string;
  wake_time: string;
  duration_in_seconds: number;
  source: string;
  body_battery_change?: number | null;
}

/** The calendar day on screen and the instants it starts and ends at. */
export interface LevelDayWindow {
  day: string;
  startMs: number;
  endMs: number;
  /** The zone the day is in, which a workout's clock time is read in. */
  timeZone?: string;
}

interface LevelReading {
  ms: number;
  level: number;
}

const BUCKET_MS = 5 * 60_000;
/**
 * The most the usual spacing counts for, so a sparse series does not stretch
 * every reading. A gap of up to twice that spacing is still filled to the next
 * reading; a longer one is a break, not stress or rest.
 */
const MAX_READING_MS = 15 * 60_000;
const DEFAULT_SPACING_MS = 3 * 60_000;
/** A level this long before a moment still tells what it was then. */
const NEAR_READING_MS = 15 * 60_000;
/** The day's longest sleep, when shorter than this, is only a nap. */
const SHORTEST_SLEEP_SECONDS = 3 * 3600;

const isLevel = (value: unknown): value is number =>
  typeof value === 'number' && value >= 0 && value <= 100;

const levelOrNull = (value: unknown): number | null =>
  isLevel(value) ? value : null;

const dayOf = (value: unknown): string => String(value ?? '').slice(0, 10);

/**
 * The day's readings from the one source that has the most, oldest first. Two
 * devices' levels are on their own scales, so they are never mixed.
 */
function dayReadings(
  rows: readonly HealthMetricSamples[] | null | undefined,
  metric: HealthMetric,
  day: string
): { source: string; readings: LevelReading[] } | null {
  const bySource = new Map<string, LevelReading[]>();
  for (const row of rows ?? []) {
    if (row.metric !== metric || dayOf(row.entry_date) !== day) continue;
    const readings = bySource.get(row.source_provider) ?? [];
    for (const sample of row.samples ?? []) {
      const { t, level } = sample as { t?: unknown; level?: unknown };
      if (typeof t !== 'string' || !isLevel(level)) continue;
      const ms = Date.parse(t);
      if (Number.isFinite(ms)) readings.push({ ms, level });
    }
    bySource.set(row.source_provider, readings);
  }
  let best: { source: string; readings: LevelReading[] } | null = null;
  for (const [source, readings] of bySource) {
    if (readings.length > (best?.readings.length ?? 0)) {
      best = { source, readings };
    }
  }
  best?.readings.sort((a, b) => a.ms - b.ms);
  return best;
}

/** The daily totals of `source`, or of any source holding a value without one. */
function dailyRow(
  metrics: readonly DailyHealthMetrics[] | null | undefined,
  day: string,
  source: string | undefined,
  hasValue: (row: DailyHealthMetrics) => boolean
): DailyHealthMetrics | undefined {
  return (metrics ?? []).find(
    (row) =>
      dayOf(row.entry_date) === day &&
      (source === undefined || row.source_provider === source) &&
      hasValue(row)
  );
}

/** The average level of each five minutes of the day. */
function bucketLevels(
  readings: readonly LevelReading[],
  { startMs, endMs }: LevelDayWindow
): (number | null)[] {
  // From the window, not a fixed 288: a clock-change day is 23 or 25 hours.
  const count = Math.max(0, Math.ceil((endMs - startMs) / BUCKET_MS));
  const sums = Array.from({ length: count }, () => ({ total: 0, n: 0 }));
  for (const { ms, level } of readings) {
    const bucket = sums[Math.floor((ms - startMs) / BUCKET_MS)];
    if (!bucket) continue;
    bucket.total += level;
    bucket.n += 1;
  }
  return sums.map(({ total, n }) => (n > 0 ? Math.round(total / n) : null));
}

/**
 * How long each reading stands for: until the next one, or, where the watch
 * stopped measuring (a workout, off the wrist), the day's usual spacing only, so
 * a gap is not counted as stress or rest.
 */
function standingMs(readings: readonly LevelReading[]): number[] {
  const gaps = readings
    .slice(1)
    .map((reading, index) => reading.ms - (readings[index]?.ms ?? 0))
    .filter((gap) => gap > 0)
    .sort((a, b) => a - b);
  const spacing = Math.min(
    gaps[Math.floor(gaps.length / 2)] ?? DEFAULT_SPACING_MS,
    MAX_READING_MS
  );
  return readings.map(({ ms }, index) => {
    const next = readings[index + 1];
    const gap = next ? next.ms - ms : spacing;
    return gap > spacing * 2 ? spacing : gap;
  });
}

/** Seconds per band, each reading counted only for the part inside the day. */
function secondsInBands(
  readings: readonly LevelReading[],
  window: LevelDayWindow
): Record<StressBand, number> {
  const seconds: Record<StressBand, number> = {
    rest: 0,
    low: 0,
    medium: 0,
    high: 0,
  };
  const standing = standingMs(readings);
  readings.forEach(({ ms, level }, index) => {
    const from = Math.max(ms, window.startMs);
    const until = Math.min(ms + (standing[index] ?? 0), window.endMs);
    seconds[stressBand(level)] += Math.max(0, until - from) / 1000;
  });
  return seconds;
}

/** Stress per five minutes, each reading drawn for as long as it stands. */
function bucketStress(
  readings: readonly LevelReading[],
  window: LevelDayWindow
): (number | null)[] {
  const buckets = bucketLevels(readings, window);
  const standing = standingMs(readings);
  readings.forEach(({ ms, level }, index) => {
    const from = Math.floor((ms - window.startMs) / BUCKET_MS);
    const until = (ms + (standing[index] ?? 0) - window.startMs) / BUCKET_MS;
    for (let i = Math.max(0, from); i < until && i < buckets.length; i += 1) {
      buckets[i] ??= level;
    }
  });
  return buckets;
}

/** The level as of a moment, from the last reading shortly before it. */
function levelAt(
  readings: readonly LevelReading[],
  atMs: number
): number | null {
  let found: LevelReading | undefined;
  for (const reading of readings) {
    if (reading.ms > atMs) break;
    found = reading;
  }
  return found && atMs - found.ms <= NEAR_READING_MS ? found.level : null;
}

const sameSource = (a: string | null | undefined, b: string): boolean =>
  a?.toLowerCase() === b.toLowerCase();

const overlaps = (
  a: { startMs: number; endMs: number },
  b: { startMs: number; endMs: number }
): boolean => a.startMs < b.endMs && b.startMs < a.endMs;

/** Sleep the same watch recorded: another device's night would show twice. */
function sleepEvents(
  sleep: readonly BodyBatterySleep[] | null | undefined,
  source: string,
  window: LevelDayWindow
): BodyBatteryEvent[] {
  const found = (sleep ?? [])
    .filter((entry) => sameSource(entry.source, source))
    .map((entry) => ({
      entry,
      startMs: Date.parse(entry.bedtime),
      endMs: Date.parse(entry.wake_time),
    }))
    .filter((span) => span.endMs > span.startMs && overlaps(span, window));
  return found.map(({ entry, startMs, endMs }) => {
    // A nap is short, or next to a longer sleep that ended the same day.
    const nap =
      entry.duration_in_seconds < SHORTEST_SLEEP_SECONDS ||
      found.some(
        (other) =>
          dayIndex(other.endMs, window) === dayIndex(endMs, window) &&
          other.entry.duration_in_seconds > entry.duration_in_seconds
      );
    return {
      id: entry.id,
      kind: nap ? 'nap' : 'sleep',
      name: null,
      startMs,
      endMs,
      seconds: entry.duration_in_seconds,
      change: entry.body_battery_change ?? null,
      endsLater: endMs > window.endMs,
    };
  });
}

/** 0 for a moment within the day on screen, 1 for one after it. */
const dayIndex = (ms: number, window: LevelDayWindow): number =>
  ms <= window.endMs ? 0 : 1;

/** Workouts with a start time and a length; daily calorie rows have neither. */
function workoutEvents(
  sessions: readonly ExerciseSessionResponse[] | null | undefined,
  source: string,
  readings: readonly LevelReading[],
  window: LevelDayWindow
): BodyBatteryEvent[] {
  const { day, timeZone } = window;
  if (timeZone === undefined) return [];
  const found = (sessions ?? []).flatMap((session) => {
    const parts = session.type === 'preset' ? session.exercises : [session];
    const minutes =
      session.type === 'preset'
        ? session.total_duration_minutes
        : session.duration_minutes;
    const starts = parts.flatMap((part) =>
      part.entry_time
        ? [
            localDateTimeToUtc(
              `${day}T${part.entry_time.slice(0, 5)}`,
              part.record_timezone ?? timeZone
            ).getTime(),
          ]
        : []
    );
    const startMs = Math.min(...starts);
    if (!Number.isFinite(startMs) || !(minutes > 0)) return [];
    const endMs = startMs + minutes * 60_000;
    const before = levelAt(readings, startMs);
    const after = levelAt(readings, endMs);
    return [
      {
        fromWatch: sameSource(session.source, source),
        event: {
          id: session.id,
          kind: 'workout' as const,
          name: session.name,
          startMs,
          endMs,
          seconds: Math.round(minutes * 60),
          change: before === null || after === null ? null : after - before,
          endsLater: endMs > window.endMs,
        },
      },
    ];
  });
  // The same workout may also have come from another app; the watch's own wins.
  found.sort((a, b) => Number(b.fromWatch) - Number(a.fromWatch));
  const kept: BodyBatteryEvent[] = [];
  for (const { event, fromWatch } of found) {
    if (!overlaps(event, window)) continue;
    if (!fromWatch && kept.some((other) => overlaps(other, event))) continue;
    kept.push(event);
  }
  return kept;
}

type DaySeries = ReturnType<typeof dayReadings>;

function bodyBatteryOf(
  found: DaySeries,
  metrics: readonly DailyHealthMetrics[] | null | undefined,
  day: string
): BodyBatteryDay | null {
  const daily = dailyRow(
    metrics,
    day,
    found?.source,
    (row) => levelOrNull(row.body_battery_highest) !== null
  );
  const source = found?.source ?? daily?.source_provider;
  if (source === undefined) return null;

  const readings = found?.readings ?? [];
  const levels = readings.map((reading) => reading.level);
  const last = readings[readings.length - 1];
  return {
    source,
    latest: last ? { value: last.level, atMs: last.ms } : null,
    highest:
      levelOrNull(daily?.body_battery_highest) ??
      (levels.length > 0 ? Math.max(...levels) : null),
    lowest:
      levelOrNull(daily?.body_battery_lowest) ??
      (levels.length > 0 ? Math.min(...levels) : null),
    charged: daily?.body_battery_charged ?? null,
    drained: daily?.body_battery_drained ?? null,
  };
}

function stressOf(
  found: DaySeries,
  metrics: readonly DailyHealthMetrics[] | null | undefined,
  window: LevelDayWindow
): StressDay | null {
  const day = window.day;
  const daily = dailyRow(
    metrics,
    day,
    found?.source,
    (row) => levelOrNull(row.avg_stress_level) !== null
  );
  const source = found?.source ?? daily?.source_provider;
  const levels = (found?.readings ?? []).map((reading) => reading.level);
  const average =
    levelOrNull(daily?.avg_stress_level) ??
    (levels.length > 0
      ? Math.round(
          levels.reduce((sum, level) => sum + level, 0) / levels.length
        )
      : null);
  if (source === undefined || average === null) return null;

  return {
    source,
    average,
    highest:
      levelOrNull(daily?.max_stress_level) ??
      (levels.length > 0 ? Math.max(...levels) : null),
    bandSeconds: found ? secondsInBands(found.readings, window) : null,
  };
}

/** The day's Body Battery and stress, or null when no source reported either. */
export function buildBodyBatteryStressDay(
  input: {
    bodyBatteryRows: readonly HealthMetricSamples[] | null | undefined;
    stressRows: readonly HealthMetricSamples[] | null | undefined;
    metrics: readonly DailyHealthMetrics[] | null | undefined;
    /** The day's sleep and the next day's, which can start before midnight. */
    sleep?: readonly BodyBatterySleep[] | null;
    sessions?: readonly ExerciseSessionResponse[] | null;
  },
  window: LevelDayWindow
): BodyBatteryStressDay | null {
  const batterySeries = dayReadings(
    input.bodyBatteryRows,
    'body_battery',
    window.day
  );
  const stressSeries = dayReadings(input.stressRows, 'stress', window.day);
  const bodyBattery = bodyBatteryOf(batterySeries, input.metrics, window.day);
  const stress = stressOf(stressSeries, input.metrics, window);
  if (!bodyBattery && !stress) return null;

  const battery = bucketLevels(batterySeries?.readings ?? [], window);
  const stressLevels = bucketStress(stressSeries?.readings ?? [], window);
  const hasPoint = [...battery, ...stressLevels].some((v) => v !== null);
  return {
    bodyBattery,
    stress,
    points: hasPoint
      ? battery.map((value, index) => ({
          startMs: window.startMs + index * BUCKET_MS,
          bodyBattery: value,
          stress: stressLevels[index] ?? null,
        }))
      : [],
    events: bodyBattery
      ? [
          ...sleepEvents(input.sleep, bodyBattery.source, window),
          ...workoutEvents(
            input.sessions,
            bodyBattery.source,
            batterySeries?.readings ?? [],
            window
          ),
        ].sort((a, b) => a.startMs - b.startMs)
      : [],
  };
}

/** SVG path strings; the web puts them in an `<svg>`, the app in a Skia canvas. */
export interface BodyBatteryStressPaths {
  line: string;
  area: string;
  bands: Record<StressBand, string>;
}

const px = (value: number): string => String(Math.round(value * 100) / 100);

/** The day's shapes in a box of `width` by `height`, 100 at the top. */
export function bodyBatteryStressPaths(
  points: readonly BodyBatteryStressPoint[],
  width: number,
  height: number
): BodyBatteryStressPaths {
  const step = points.length > 0 ? width / points.length : 0;
  const y = (level: number) => height - (level / 100) * height;

  const curve = points.flatMap((point, index) =>
    point.bodyBattery === null
      ? []
      : [{ x: (index + 0.5) * step, y: y(point.bodyBattery) }]
  );
  const line = curve
    .map((at, index) => `${index === 0 ? 'M' : 'L'}${px(at.x)} ${px(at.y)}`)
    .join('');
  const first = curve[0];
  const last = curve[curve.length - 1];

  const bands: Record<StressBand, string> = {
    rest: '',
    low: '',
    medium: '',
    high: '',
  };
  points.forEach(({ stress }, index) => {
    if (stress === null) return;
    // A stress of 0 is a reading too, so it keeps a sliver.
    const top = px(y(Math.max(stress, 1)));
    const left = px(index * step);
    const right = px((index + 1) * step);
    bands[stressBand(stress)] +=
      `M${left} ${px(height)}V${top}H${right}V${px(height)}Z`;
  });
  return {
    line,
    area:
      first && last && first !== last
        ? `${line}L${px(last.x)} ${px(height)}L${px(first.x)} ${px(height)}Z`
        : '',
    bands,
  };
}

/** Where a moment is across the day, 0 at its start and 1 at its end. */
export function dayFraction(
  ms: number,
  points: readonly BodyBatteryStressPoint[]
): number {
  const start = points[0]?.startMs;
  if (start === undefined) return 0;
  const fraction = (ms - start) / (points.length * BUCKET_MS);
  return Math.min(1, Math.max(0, fraction));
}
