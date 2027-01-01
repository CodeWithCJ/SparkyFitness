import {
  deriveGpsTrackMetrics,
  trimRatios,
  trimTrack,
  type ExerciseEntryHrZonesInitializer,
  type GpsTrackPoint,
  type TrimWindow,
} from '@workspace/shared';
import {
  deriveLaps,
  deriveWorkoutTelemetry,
} from './workoutTelemetryDerivation.js';

/** Entry columns that grow with how long the recording ran. */
const TIME_SCALED = [
  'duration_minutes',
  'watch_duration_minutes',
  'calories_burned',
  'active_calories',
  'resting_calories',
  'steps',
  'water_estimated',
  'work_time_seconds',
  'training_load',
  'tss_score',
] as const;
/** Wall-clock time: only the span of the removed track comes off. */
const WALL_CLOCK = ['elapsed_time_seconds'] as const;
/** Averages and peaks, worked out again from the samples that are kept. */
const FROM_SAMPLES = [
  'avg_heart_rate',
  'max_heart_rate',
  'avg_respiration_brpm',
  'max_respiration_brpm',
  'avg_speed_mps',
  'max_speed_mps',
  'avg_moving_speed_mps',
  'avg_cadence',
  'max_cadence',
  'avg_power_watts',
  'max_power_watts',
  'min_elevation_meters',
  'max_elevation_meters',
] as const;
/** Sums over the samples: what the cut held is taken off the recorded value. */
const SUBTRACTED = [
  'elevation_gain_meters',
  'elevation_loss_meters',
  'moving_time_seconds',
] as const;
/**
 * The device worked these out from the whole recording and they cannot be
 * redone from the samples, so a trimmed activity goes without them.
 */
const DROPPED = [
  'heart_rate_recovery_1min',
  'normalized_power_watts',
  'intensity_factor',
  'aerobic_training_effect',
  'anaerobic_training_effect',
  'vo2_max_estimate',
] as const;
const INTEGER_COLUMNS: ReadonlySet<string> = new Set([
  'steps',
  'water_estimated',
  'avg_heart_rate',
  'max_heart_rate',
  'elapsed_time_seconds',
  'work_time_seconds',
  'moving_time_seconds',
]);

/** Every entry column a trim writes, and an undo puts back. */
export const TRIMMED_ENTRY_COLUMNS = [
  'distance',
  'entry_time',
  ...TIME_SCALED,
  ...WALL_CLOCK,
  ...FROM_SAMPLES,
  ...SUBTRACTED,
  ...DROPPED,
] as const;
export type TrimmedEntryColumn = (typeof TRIMMED_ENTRY_COLUMNS)[number];

export type EntryValues = Partial<
  Record<TrimmedEntryColumn, number | string | null>
>;

export interface StoredLap {
  lap_index: number;
  entry_date: string;
  start_time: string;
  end_time: string;
  duration_seconds: number;
  distance_meters: number | null;
  calories: number | null;
  [column: string]: unknown;
}

export interface StoredZone {
  entry_date: string;
  zone_index: number;
  zone_lower_bpm: number | null;
  zone_upper_bpm: number | null;
  seconds_in_zone: number;
  zone_method: ExerciseEntryHrZonesInitializer['zone_method'];
}

export interface StoredSet {
  id: string;
  duration: number | null;
  distance: number | null;
}

export interface ActivityParts {
  entry: EntryValues;
  points: GpsTrackPoint[];
  laps: StoredLap[];
  zones: StoredZone[];
  sets: StoredSet[];
}

const round = (value: number, decimals: number) =>
  Math.round(value * 10 ** decimals) / 10 ** decimals;

const numberOrNull = (value: unknown): number | null =>
  value === null || value === undefined || value === ''
    ? null
    : Number.isFinite(Number(value))
      ? Number(value)
      : null;

const rounded = (column: string, value: number) =>
  round(value, INTEGER_COLUMNS.has(column) ? 0 : 3);

function shiftedEntryTime(
  entryTime: number | string | null | undefined,
  removedSeconds: number
): number | string | null | undefined {
  if (typeof entryTime !== 'string' || removedSeconds < 30) return entryTime;
  const [h = 0, m = 0, s = 0] = entryTime.split(':').map(Number);
  const total = h * 3600 + m * 60 + s + Math.round(removedSeconds);
  // The activity stays on the day it was logged on.
  if (total >= 86_400) return entryTime;
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
  return `${two(total / 3600)}:${two((total % 3600) / 60)}:${two(total % 60)}`;
}

function trimEntry(
  original: ActivityParts,
  window: TrimWindow,
  kept: GpsTrackPoint[]
): EntryValues {
  const ratios = trimRatios(original.points, window);
  const before = deriveWorkoutTelemetry(original.points);
  const after = deriveWorkoutTelemetry(kept);
  const result: EntryValues = { ...original.entry };
  const set = (column: TrimmedEntryColumn, value: number | null) => {
    result[column] = value === null ? null : rounded(column, value);
  };

  const distance = numberOrNull(original.entry.distance);
  if (distance !== null) result.distance = round(distance * ratios.distance, 3);
  for (const column of TIME_SCALED) {
    const value = numberOrNull(original.entry[column]);
    if (value !== null) set(column, value * ratios.time);
  }
  const respiration = kept.flatMap((p) =>
    typeof p.resp === 'number' ? [p.resp] : []
  );
  const fromKept = (column: (typeof FROM_SAMPLES)[number]) => {
    if (column === 'avg_respiration_brpm') {
      return respiration.length > 0
        ? respiration.reduce((sum, v) => sum + v, 0) / respiration.length
        : undefined;
    }
    if (column === 'max_respiration_brpm') {
      return respiration.length > 0 ? Math.max(...respiration) : undefined;
    }
    return after[column];
  };
  for (const column of FROM_SAMPLES) {
    if (numberOrNull(original.entry[column]) === null) continue;
    const value = fromKept(column);
    // A summary the kept track cannot supply is cleared, not left as the
    // whole recording had it.
    if (typeof value === 'number') set(column, value);
    else result[column] = null;
  }
  const firstPoint = original.points[0];
  const lastPoint = original.points[original.points.length - 1];
  const keptFirstPoint = kept[0];
  const keptLastPoint = kept[kept.length - 1];
  if (firstPoint && lastPoint && keptFirstPoint && keptLastPoint) {
    const removedSeconds =
      (Date.parse(lastPoint.t) -
        Date.parse(firstPoint.t) -
        (Date.parse(keptLastPoint.t) - Date.parse(keptFirstPoint.t))) /
      1000;
    for (const column of WALL_CLOCK) {
      const value = numberOrNull(original.entry[column]);
      if (value !== null) set(column, Math.max(0, value - removedSeconds));
    }
  }
  for (const column of SUBTRACTED) {
    const value = numberOrNull(original.entry[column]);
    if (value === null) continue;
    const removed = (before[column] ?? 0) - (after[column] ?? 0);
    set(column, Math.max(0, value - removed));
  }
  for (const column of DROPPED) {
    if (column in original.entry) result[column] = null;
  }
  const first = original.points[0];
  const keptFirst = kept[0];
  if (first && keptFirst) {
    result.entry_time = shiftedEntryTime(
      original.entry.entry_time,
      (Date.parse(keptFirst.t) - Date.parse(first.t)) / 1000
    );
  }
  return result;
}

function trimLaps(
  laps: readonly StoredLap[],
  window: TrimWindow,
  kept: GpsTrackPoint[]
): StoredLap[] {
  const from = Date.parse(window.keep_from);
  const to = Date.parse(window.keep_to);
  return laps.flatMap((lap) => {
    const start = Date.parse(lap.start_time);
    const end = Date.parse(lap.end_time);
    if (end <= from || start >= to) return [];
    if (start >= from && end <= to) return [lap];
    const [derived] = deriveLaps(
      [
        {
          lap_index: lap.lap_index,
          start_time: new Date(Math.max(start, from)).toISOString(),
          end_time: new Date(Math.min(end, to)).toISOString(),
        },
      ],
      kept
    );
    if (!derived) return [];
    const share =
      lap.duration_seconds > 0
        ? Math.min(1, derived.duration_seconds / lap.duration_seconds)
        : 0;
    const calories = numberOrNull(lap.calories);
    return [
      {
        ...lap,
        ...derived,
        calories: calories === null ? null : round(calories * share, 2),
      },
    ];
  });
}

/** Seconds each zone holds in the part that was cut, taken off the stored time. */
function trimZones(
  zones: readonly StoredZone[],
  points: readonly GpsTrackPoint[],
  window: TrimWindow
): StoredZone[] {
  const from = Date.parse(window.keep_from);
  const to = Date.parse(window.keep_to);
  const removed = new Map<number, number>();
  for (let i = 0; i < points.length - 1; i++) {
    const point = points[i]!;
    const start = Date.parse(point.t);
    const seconds = (Date.parse(points[i + 1]!.t) - start) / 1000;
    if (point.hr === undefined || !(seconds > 0) || seconds > 60) continue;
    if (start >= from && start < to) continue;
    const zone = [...zones]
      .sort((a, b) => b.zone_index - a.zone_index)
      .find((z) => z.zone_lower_bpm !== null && point.hr! >= z.zone_lower_bpm);
    if (zone) {
      removed.set(
        zone.zone_index,
        (removed.get(zone.zone_index) ?? 0) + seconds
      );
    }
  }
  return zones.flatMap((zone) => {
    const seconds = Math.round(
      zone.seconds_in_zone - (removed.get(zone.zone_index) ?? 0)
    );
    return seconds > 0 ? [{ ...zone, seconds_in_zone: seconds }] : [];
  });
}

/** The kept part's distance readings, counted from its own start. */
function rebasedDistances(points: GpsTrackPoint[]): GpsTrackPoint[] {
  const base = points.find((p) => typeof p.dist === 'number')?.dist;
  if (base === undefined) return points;
  return points.map((p) =>
    typeof p.dist === 'number' ? { ...p, dist: Math.max(0, p.dist - base) } : p
  );
}

/** The recording as it reads with only `window` kept. Changes nothing given. */
export function trimActivity(
  original: ActivityParts,
  window: TrimWindow
): ActivityParts {
  // Filled first, so the kept part carries the distances the whole one had.
  const filled = {
    ...original,
    points: deriveGpsTrackMetrics(original.points),
  };
  const kept = trimTrack(filled.points, window);
  const ratios = trimRatios(filled.points, window);
  return {
    entry: trimEntry(filled, window, kept),
    points: rebasedDistances(trimTrack(original.points, window)),
    laps: trimLaps(original.laps, window, kept),
    zones: trimZones(original.zones, filled.points, window),
    sets: original.sets.map((set) => ({
      id: set.id,
      duration:
        set.duration === null ? null : Math.round(set.duration * ratios.time),
      distance:
        set.distance === null
          ? null
          : round(Number(set.distance) * ratios.distance, 3),
    })),
  };
}
