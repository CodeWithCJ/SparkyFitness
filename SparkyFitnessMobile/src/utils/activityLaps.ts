import {
  lapTypeFromProvider,
  type ExerciseEntryLaps,
  type LapType,
} from '@workspace/shared';

/** One stored lap, ready to show. */
export interface LapRow {
  /** 1-based, in time order. */
  index: number;
  startMs: number;
  endMs: number;
  durationSeconds: number;
  distanceMeters: number | null;
  avgHeartRate: number | null;
  /** What the lap was for, when the watch said. */
  lapType: LapType | null;
}

/** A lap's stretch along a chart's x axis (minutes or distance). */
export interface LapBand {
  index: number;
  start: number;
  end: number;
}

type StoredLap = Pick<
  ExerciseEntryLaps,
  'lap_index' | 'duration_seconds' | 'distance_meters' | 'avg_heart_rate'
> & {
  /** Missing on laps stored before the kind was kept. */
  lap_type?: string | null;
  // Dates arrive as ISO strings over JSON, whatever the schema type says.
  start_time: Date | string;
  end_time: Date | string;
};

const toMs = (value: Date | string): number =>
  value instanceof Date ? value.getTime() : Date.parse(value);

const positive = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;

/**
 * Stored laps in time order, numbered from 1. A lap with no readable start or
 * end is left out. One lap is the whole workout, so it is not worth a table.
 */
export function lapRows(laps: readonly StoredLap[]): LapRow[] {
  const rows = laps
    .map((lap) => {
      const startMs = toMs(lap.start_time);
      const endMs = toMs(lap.end_time);
      return {
        lapIndex: lap.lap_index,
        startMs,
        endMs,
        durationSeconds:
          positive(lap.duration_seconds) ??
          Math.max(0, (endMs - startMs) / 1000),
        distanceMeters: positive(lap.distance_meters),
        avgHeartRate: positive(lap.avg_heart_rate),
        lapType: lapTypeFromProvider(lap.lap_type),
      };
    })
    .filter(
      (lap) =>
        Number.isFinite(lap.startMs) &&
        Number.isFinite(lap.endMs) &&
        lap.endMs > lap.startMs
    )
    .sort((a, b) => a.startMs - b.startMs || a.lapIndex - b.lapIndex);
  const merged = foldStrayLaps(rows);
  if (merged.length < 2) return [];
  return merged.map(({ lapIndex: _lapIndex, ...lap }, i) => ({
    ...lap,
    index: i + 1,
  }));
}

/** A lap shorter than this is a stray press of the lap button. */
const STRAY_LAP_SECONDS = 15;

type UnnumberedLap = Omit<LapRow, 'index'> & { lapIndex: number };

/**
 * Folds each lap of a few seconds into the one before it: a lap button
 * pressed by accident, or the moment between the last lap and stopping the
 * watch. The first lap has nothing before it, so it stays, and so does a lap
 * of another kind: it is a workout step of its own.
 */
function foldStrayLaps(rows: readonly UnnumberedLap[]): UnnumberedLap[] {
  const out: UnnumberedLap[] = [];
  for (const lap of rows) {
    const previous = out[out.length - 1];
    if (
      !previous ||
      lap.durationSeconds >= STRAY_LAP_SECONDS ||
      lap.lapType !== previous.lapType
    ) {
      out.push({ ...lap });
      continue;
    }
    const seconds = previous.durationSeconds + lap.durationSeconds;
    previous.avgHeartRate =
      previous.avgHeartRate != null && lap.avgHeartRate != null && seconds > 0
        ? (previous.avgHeartRate * previous.durationSeconds +
            lap.avgHeartRate * lap.durationSeconds) /
          seconds
        : (previous.avgHeartRate ?? lap.avgHeartRate);
    previous.distanceMeters =
      previous.distanceMeters != null || lap.distanceMeters != null
        ? (previous.distanceMeters ?? 0) + (lap.distanceMeters ?? 0)
        : null;
    previous.durationSeconds = seconds;
    previous.endMs = Math.max(previous.endMs, lap.endMs);
  }
  return out;
}

/**
 * Where each lap sits on a chart's x axis. `elapsed` and `x` are the chart's
 * points (seconds from `startTime`, and the x value drawn for each); a lap
 * boundary between two points is interpolated, and one outside the track is
 * held at its end.
 */
export function lapBands(
  laps: readonly LapRow[],
  startTime: number | null,
  elapsed: readonly number[],
  x: readonly number[]
): LapBand[] {
  if (startTime == null || elapsed.length < 2 || elapsed.length !== x.length) {
    return [];
  }
  const xAt = (seconds: number): number => {
    const last = elapsed.length - 1;
    if (seconds <= (elapsed[0] as number)) return x[0] as number;
    if (seconds >= (elapsed[last] as number)) return x[last] as number;
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if ((elapsed[mid] as number) <= seconds) lo = mid;
      else hi = mid;
    }
    const t0 = elapsed[lo] as number;
    const t1 = elapsed[hi] as number;
    const x0 = x[lo] as number;
    const x1 = x[hi] as number;
    return t1 > t0 ? x0 + ((seconds - t0) / (t1 - t0)) * (x1 - x0) : x0;
  };
  return laps
    .map((lap) => ({
      index: lap.index,
      start: xAt((lap.startMs - startTime) / 1000),
      end: xAt((lap.endMs - startTime) / 1000),
    }))
    .filter((band) => band.end > band.start);
}

/** The lap a moment of the track falls in, or null. */
export function lapAtTime(
  laps: readonly LapRow[],
  epochMs: number
): LapRow | null {
  return (
    laps.find((lap) => epochMs >= lap.startMs && epochMs < lap.endMs) ?? null
  );
}
