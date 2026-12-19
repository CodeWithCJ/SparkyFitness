import { gradeAdjustedSpeeds } from './activityEffort.ts';
import { haversineMeters } from './routeGeometry.ts';

/**
 * Per-second telemetry of one workout, lined up on a single time axis so any
 * metric can be drawn on its own chart or laid over another one.
 *
 * Built from the stored track (`exercise_entry_gps_points.points`), which
 * every source that records telemetry fills: Garmin, FIT import, Apple Health,
 * Health Connect, Zepp and the app's own recording. Cadence is taken as stored
 * (steps per minute for running; the FIT importer already doubles one-leg
 * cadence).
 */

/** Metrics a track can chart, in the order they are shown. */
export const ACTIVITY_STREAM_METRICS = [
  'pace',
  'gradeAdjustedPace',
  'heartRate',
  'elevation',
  'cadence',
  'power',
] as const;

export type ActivityStreamMetric = (typeof ACTIVITY_STREAM_METRICS)[number];

/** One stored trackpoint; every telemetry field is optional. */
export interface ActivityTrackSample {
  /** ISO 8601 instant. */
  t: string;
  lat?: number | null;
  lon?: number | null;
  /** Metres. */
  alt?: number | null;
  /** Metres per second. */
  speed?: number | null;
  hr?: number | null;
  cad?: number | null;
  /** Watts. */
  power?: number | null;
  /** Cumulative metres. */
  dist?: number | null;
}

export interface ActivityStreamPoint {
  /** Wall-clock seconds since the first sample (a stored track has no pause marks). */
  elapsedSeconds: number;
  /** Cumulative metres, or null when the track has no distance. */
  distanceMeters: number | null;
  /** Metres per second; see `activityStreamPace` for pace. */
  speed: number | null;
  /**
   * Speed on the flat for the same effort on this point's grade (metres per
   * second). Only filled when built with `gradeAdjust`.
   */
  gradeAdjustedSpeed: number | null;
  heartRate: number | null;
  /** Metres. */
  elevation: number | null;
  cadence: number | null;
  /** Watts. */
  power: number | null;
  /** Position at the end of the point's time span, for a marker on the route. */
  lat: number | null;
  lon: number | null;
  /**
   * Elapsed seconds of the first and last raw sample an averaged chart bucket
   * stands for; absent on a point that is a single raw sample (its own
   * `elapsedSeconds`). A bucket is timestamped at its centre, so effort
   * measures read the recorded span from these instead.
   */
  spanStart?: number;
  spanEnd?: number;
  /** The same for just the samples in the bucket that have a heart rate. */
  heartRateSpanStart?: number;
  heartRateSpanEnd?: number;
}

export interface ActivityStreams {
  points: ActivityStreamPoint[];
  /** Metrics with enough readings to chart, in `ACTIVITY_STREAM_METRICS` order. */
  available: ActivityStreamMetric[];
  /** Wall-clock length of the track in seconds. */
  durationSeconds: number;
  /** Epoch milliseconds of the first sample, where `elapsedSeconds` is 0. */
  startTime: number | null;
  /**
   * Lowest, highest and mean reading of each measured metric over the raw
   * samples, so a short peak is not averaged away by the chart buckets.
   * Absent when the track has no such reading.
   */
  ranges: Partial<Record<ActivityStreamRangeKey, ActivityStreamRange>>;
}

export type ActivityStreamRangeKey =
  'heartRate' | 'elevation' | 'cadence' | 'power';

export interface ActivityStreamRange {
  min: number;
  max: number;
  average: number;
}

export interface BuildActivityStreamsOptions {
  /** Most points returned; longer tracks are averaged into time buckets. */
  maxPoints?: number;
  /**
   * Fill `gradeAdjustedSpeed` from the track's height and distance. Meant for
   * running, walking and hiking; the cost model is for moving on foot.
   */
  gradeAdjust?: boolean;
}

/** Keeps the chart paths light on long sessions sampled every second. */
const DEFAULT_MAX_POINTS = 600;
/** A gap between samples longer than this is a stop, drawn as a break in the line. */
const PAUSE_GAP_SECONDS = 60;
/** Speed is measured over at least this long when the track has none of its own. */
const SPEED_WINDOW_SECONDS = 30;
/** A track whose height varies less than this is flat; no elevation chart. */
const MIN_ELEVATION_RANGE_M = 1;
/** Slower than this (seconds per unit) is standing still, not a pace. */
const MAX_PACE_SECONDS = 3600;

interface ParsedSample {
  t: number;
  meters: number | null;
  speed: number | null;
  heartRate: number | null;
  elevation: number | null;
  cadence: number | null;
  power: number | null;
  lat: number | null;
  lon: number | null;
}

const finite = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const nonNegative = (value: number | null | undefined): number | null => {
  const v = finite(value);
  return v != null && v >= 0 ? v : null;
};

const positive = (value: number | null | undefined): number | null => {
  const v = finite(value);
  return v != null && v > 0 ? v : null;
};

const hasPosition = (
  sample: ActivityTrackSample
): sample is ActivityTrackSample & { lat: number; lon: number } =>
  finite(sample.lat) != null && finite(sample.lon) != null;

/** Samples in time order with cumulative distance; repeated or unreadable instants dropped. */
function parseSamples(track: readonly ActivityTrackSample[]): ParsedSample[] {
  const timed = track
    .map((sample) => ({ sample, t: Date.parse(sample.t) }))
    .filter((entry) => Number.isFinite(entry.t))
    .sort((a, b) => a.t - b.t);

  const parsed: ParsedSample[] = [];
  let running: number | null = null;
  let previous: ActivityTrackSample | null = null;
  for (const { sample, t } of timed) {
    const last = parsed[parsed.length - 1];
    if (last && t <= last.t) continue;
    const dist = nonNegative(sample.dist);
    if (dist != null) {
      running = dist;
    } else if (previous && hasPosition(previous) && hasPosition(sample)) {
      running =
        (running ?? 0) +
        haversineMeters(
          { lat: previous.lat, lon: previous.lon },
          { lat: sample.lat, lon: sample.lon }
        );
    } else if (running == null && hasPosition(sample)) {
      running = 0;
    }
    previous = sample;
    parsed.push({
      t,
      meters: running,
      speed: nonNegative(sample.speed),
      heartRate: positive(sample.hr),
      elevation: finite(sample.alt),
      cadence: nonNegative(sample.cad),
      power: nonNegative(sample.power),
      lat: hasPosition(sample) ? sample.lat : null,
      lon: hasPosition(sample) ? sample.lon : null,
    });
  }
  return parsed;
}

/**
 * Fills in speed where the track has none: distance covered over the last
 * `SPEED_WINDOW_SECONDS` or more, which smooths GPS jitter the way the pace
 * chart always has.
 */
function fillSpeed(samples: ParsedSample[]): void {
  let anchor = 0;
  for (let i = 1; i < samples.length; i++) {
    const sample = samples[i] as ParsedSample;
    // The window never reaches back across a stop.
    const gap = sample.t - (samples[i - 1] as ParsedSample).t;
    if (gap > PAUSE_GAP_SECONDS * 1000) anchor = i;
    if (sample.speed != null || sample.meters == null) continue;
    while (
      anchor + 1 < i &&
      sample.t - (samples[anchor + 1] as ParsedSample).t >=
        SPEED_WINDOW_SECONDS * 1000
    ) {
      anchor++;
    }
    const from = samples[anchor] as ParsedSample;
    const seconds = (sample.t - from.t) / 1000;
    // Too short a window turns a GPS jitter into a sprint.
    if (from.meters == null || seconds < SPEED_WINDOW_SECONDS) continue;
    // Across a stop the window would average moving and standing time.
    if (seconds > PAUSE_GAP_SECONDS + SPEED_WINDOW_SECONDS) continue;
    const meters = sample.meters - from.meters;
    if (meters >= 0) sample.speed = meters / seconds;
  }
}

type NumericKey = Exclude<keyof ActivityStreamPoint, 'elapsedSeconds'>;

const mean = (values: readonly number[]): number | null =>
  values.length > 0
    ? values.reduce((sum, v) => sum + v, 0) / values.length
    : null;

function averageBucket(
  bucket: readonly ParsedSample[],
  start: number
): ActivityStreamPoint {
  const pick = (read: (s: ParsedSample) => number | null) =>
    mean(bucket.map(read).filter((value): value is number => value != null));
  const lastMeters = [...bucket].reverse().find((s) => s.meters != null);
  const lastPosition = [...bucket].reverse().find((s) => s.lat != null);
  return {
    elapsedSeconds: (pick((s) => s.t) ?? start) / 1000 - start / 1000,
    distanceMeters: lastMeters?.meters ?? null,
    speed: pick((s) => s.speed),
    gradeAdjustedSpeed: null,
    heartRate: pick((s) => s.heartRate),
    elevation: pick((s) => s.elevation),
    cadence: pick((s) => s.cadence),
    power: pick((s) => s.power),
    lat: lastPosition?.lat ?? null,
    lon: lastPosition?.lon ?? null,
  };
}

/** A point with no readings, so a line breaks across a stop. */
function breakPoint(
  elapsedSeconds: number,
  distanceMeters: number | null
): ActivityStreamPoint {
  return {
    elapsedSeconds,
    distanceMeters,
    speed: null,
    gradeAdjustedSpeed: null,
    heartRate: null,
    elevation: null,
    cadence: null,
    power: null,
    lat: null,
    lon: null,
  };
}

function availableMetrics(
  points: readonly ActivityStreamPoint[]
): ActivityStreamMetric[] {
  const values = (key: NumericKey) =>
    points
      .map((point) => point[key])
      .filter((value): value is number => value != null);
  const charted = (key: NumericKey) => {
    const v = values(key);
    return v.length >= 2 && v.some((value) => value > 0);
  };
  const elevations = values('elevation');
  const result: ActivityStreamMetric[] = [];
  const hilly =
    elevations.length >= 2 &&
    Math.max(...elevations) - Math.min(...elevations) >= MIN_ELEVATION_RANGE_M;
  if (charted('speed')) result.push('pace');
  // On flat ground it is the pace line again.
  if (hilly && charted('speed') && charted('gradeAdjustedSpeed')) {
    result.push('gradeAdjustedPace');
  }
  if (charted('heartRate')) result.push('heartRate');
  if (hilly) result.push('elevation');
  if (charted('cadence')) result.push('cadence');
  if (charted('power')) result.push('power');
  return result;
}

/**
 * Lines up a stored track's telemetry on one time axis.
 *
 * A missing reading is null, never 0, so a chart shows a gap. A gap of more
 * than a minute between samples adds a point with no readings so every line
 * breaks across the stop. Tracks longer than `maxPoints` are averaged into
 * equal time buckets, which also smooths GPS noise; empty buckets are skipped.
 * The stop points count against `maxPoints`, and a track with more stops than
 * fit keeps its longest runs.
 */
export function buildActivityStreams(
  track: readonly ActivityTrackSample[],
  options: BuildActivityStreamsOptions = {}
): ActivityStreams {
  const maxPoints = Math.max(2, options.maxPoints ?? DEFAULT_MAX_POINTS);
  const samples = parseSamples(track);
  const first = samples[0];
  const lastSample = samples[samples.length - 1];
  if (!first || !lastSample || samples.length < 2) {
    return {
      points: [],
      available: [],
      durationSeconds: 0,
      startTime: null,
      ranges: {},
    };
  }
  fillSpeed(samples);

  const start = first.t;
  const durationSeconds = (lastSample.t - start) / 1000;
  // A run is a stretch recorded without a gap of more than a minute; a break
  // point separates one from the next.
  let runs: ParsedSample[][] = [[]];
  samples.forEach((sample, i) => {
    const before = samples[i - 1];
    if (before && sample.t - before.t > PAUSE_GAP_SECONDS * 1000) {
      runs.push([]);
    }
    (runs[runs.length - 1] as ParsedSample[]).push(sample);
  });
  // Each run needs a row and a separator, so a track with more stops than the
  // budget holds keeps its longest runs.
  const maxRuns = Math.floor((maxPoints + 1) / 2);
  if (runs.length > maxRuns) {
    const kept = new Set(
      [...runs].sort((a, b) => b.length - a.length).slice(0, maxRuns)
    );
    runs = runs.filter((run) => kept.has(run));
  }
  const budget = maxPoints - (runs.length - 1);
  const total = runs.reduce((sum, run) => sum + run.length, 0);
  const rowsPerRun = runs.map((run) =>
    total <= budget
      ? run.length
      : Math.max(1, Math.floor((budget * run.length) / total))
  );
  let over = rowsPerRun.reduce((sum, rows) => sum + rows, 0) - budget;
  while (over > 0) {
    const widest = rowsPerRun.indexOf(Math.max(...rowsPerRun));
    if ((rowsPerRun[widest] as number) <= 1) break;
    rowsPerRun[widest] = (rowsPerRun[widest] as number) - 1;
    over--;
  }

  const points: ActivityStreamPoint[] = [];
  runs.forEach((run, r) => {
    const head = run[0] as ParsedSample;
    if (r > 0) {
      const earlier = runs[r - 1] as ParsedSample[];
      const before = earlier[earlier.length - 1] as ParsedSample;
      points.push(
        breakPoint((before.t + head.t) / 2000 - start / 1000, before.meters)
      );
    }
    const rows = rowsPerRun[r] as number;
    if (rows >= run.length) {
      for (const sample of run) points.push(averageBucket([sample], start));
      return;
    }
    // Averaged into equal time buckets, which also smooths GPS noise.
    const bucketMs = ((run[run.length - 1] as ParsedSample).t - head.t) / rows;
    const buckets: ParsedSample[][] = Array.from({ length: rows }, () => []);
    for (const sample of run) {
      const index = Math.min(
        rows - 1,
        Math.floor((sample.t - head.t) / bucketMs)
      );
      (buckets[index] as ParsedSample[]).push(sample);
    }
    for (const bucket of buckets) {
      if (bucket.length === 0) continue;
      const point = averageBucket(bucket, start);
      point.spanStart = ((bucket[0] as ParsedSample).t - start) / 1000;
      point.spanEnd =
        ((bucket[bucket.length - 1] as ParsedSample).t - start) / 1000;
      const withHeart = bucket.filter((sample) => sample.heartRate != null);
      if (withHeart.length > 0) {
        point.heartRateSpanStart =
          ((withHeart[0] as ParsedSample).t - start) / 1000;
        point.heartRateSpanEnd =
          ((withHeart[withHeart.length - 1] as ParsedSample).t - start) / 1000;
      }
      points.push(point);
    }
  });

  if (options.gradeAdjust) {
    gradeAdjustedSpeeds(points).forEach((speed, i) => {
      (points[i] as ActivityStreamPoint).gradeAdjustedSpeed = speed;
    });
  }

  return {
    points,
    available: availableMetrics(points),
    durationSeconds,
    startTime: start,
    ranges: sampleRanges(samples),
  };
}

/**
 * Seconds per display unit (`unitMeters`: 1000 for km, 1609.344 for miles) at
 * a speed, or null when standing still or slower than an hour per unit.
 */
export function activityStreamPace(
  speed: number | null,
  unitMeters: number
): number | null {
  if (speed == null || !(speed > 0) || !(unitMeters > 0)) return null;
  const pace = unitMeters / speed;
  return pace <= MAX_PACE_SECONDS ? pace : null;
}

function sampleRanges(
  samples: readonly ParsedSample[]
): ActivityStreams['ranges'] {
  const ranges: ActivityStreams['ranges'] = {};
  const keys: ActivityStreamRangeKey[] = [
    'heartRate',
    'elevation',
    'cadence',
    'power',
  ];
  for (const key of keys) {
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    let count = 0;
    for (const sample of samples) {
      const value = sample[key];
      if (value == null) continue;
      if (value < min) min = value;
      if (value > max) max = value;
      sum += value;
      count++;
    }
    if (count > 0) ranges[key] = { min, max, average: sum / count };
  }
  return ranges;
}

/** A heart-rate reading stored apart from the track: epoch milliseconds, bpm. */
export interface HeartRateSampleLike {
  timestamp: number;
  bpm: number;
}

/** A stored heart-rate reading this far from a trackpoint does not belong to it. */
const HEART_RATE_MATCH_SECONDS = 30;

/**
 * A track with heart rate filled in from readings stored apart from it, for
 * sessions whose watch saved heart rate separately from the route (or saved
 * no track at all: the readings then become the track, so the charts,
 * scrubbing and laps still work on heart rate alone).
 *
 * A track that already carries heart rate is returned as is. Otherwise each
 * trackpoint takes the nearest reading within `HEART_RATE_MATCH_SECONDS`.
 */
export function withHeartRateSamples(
  track: readonly ActivityTrackSample[],
  samples: readonly HeartRateSampleLike[]
): readonly ActivityTrackSample[] {
  const readings = samples
    .filter((s) => Number.isFinite(s.timestamp) && s.bpm > 0)
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp);
  if (readings.length === 0) return track;
  if (track.some((point) => positive(point.hr) != null)) return track;
  if (track.length === 0) {
    return readings.map((s) => ({
      t: new Date(s.timestamp).toISOString(),
      hr: s.bpm,
    }));
  }

  const limitMs = HEART_RATE_MATCH_SECONDS * 1000;
  return track.map((point) => {
    const t = Date.parse(point.t);
    if (!Number.isFinite(t)) return point;
    // First reading at or after t; the nearest is it or the one before.
    let lo = 0;
    let hi = readings.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((readings[mid] as HeartRateSampleLike).timestamp < t) lo = mid + 1;
      else hi = mid;
    }
    const after = readings[lo];
    const before = readings[lo - 1];
    const nearest =
      after && (!before || after.timestamp - t < t - before.timestamp)
        ? after
        : before;
    return nearest && Math.abs(nearest.timestamp - t) <= limitMs
      ? { ...point, hr: nearest.bpm }
      : point;
  });
}
