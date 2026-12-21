import { gradeAdjustedSpeeds } from './activityEffort.ts';
import { filterGpsTrackOutliers, haversineMeters } from './routeGeometry.ts';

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
  /**
   * First and last cumulative distance observations from the raw parsed samples
   * prior to time-bucket downsampling, so elapsed-time average speed stays
   * exact even on bucketed tracks. Null when fewer than two distinct timed
   * distance observations exist or distance decreased between endpoints.
   */
  rawDistanceSpan: ActivityStreamDistanceSpan | null;
}

export interface ActivityStreamDistanceSpan {
  startElapsedSeconds: number;
  endElapsedSeconds: number;
  startMeters: number;
  endMeters: number;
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

/** Minimal point shape accepted by `computeRouteDistanceMeters`. */
export interface RouteDistancePoint {
  t?: string | null;
  lat?: number | null;
  lon?: number | null;
}

export interface ComputeRouteDistanceOptions {
  /**
   * Maximum plausible segment speed in metres per second. Hops faster than
   * this are treated as GPS teleport spikes and excluded. Defaults to
   * `MAX_GPS_HOP_SPEED_MPS` (45 m/s).
   */
  maxSpeedMps?: number;
  /**
   * Maximum gap between consecutive coordinate fixes in seconds before the
   * segment is treated as a pause gap and excluded. Defaults to
   * `PAUSE_GAP_SECONDS` (60 s).
   */
  pauseGapSeconds?: number;
}

export interface DeriveGpsTrackMetricsOptions {
  /**
   * Maximum plausible GPS-derived speed in metres per second. Defaults to
   * `MAX_GPS_HOP_SPEED_MPS` (45 m/s).
   */
  maxSpeedMps?: number;
  /**
   * Gap in seconds treated as a pause (resets the speed smoothing window and
   * skips GPS hop distance across the pause). Defaults to `PAUSE_GAP_SECONDS`
   * (60 s).
   */
  pauseGapSeconds?: number;
  /**
   * Minimum window duration in seconds for GPS-derived speed smoothing.
   * Defaults to `SPEED_WINDOW_SECONDS` (30 s).
   */
  speedWindowSeconds?: number;
}

/** Keeps the chart paths light on long sessions sampled every second. */
const DEFAULT_MAX_POINTS = 600;
/** A gap between samples longer than this is a stop, drawn as a break in the line. */
export const PAUSE_GAP_SECONDS = 60;
/** Speed is measured over at least this long when the track has none of its own. */
export const SPEED_WINDOW_SECONDS = 30;
/**
 * Fastest plausible GPS-derived speed in metres per second (~162 km/h).
 * Hops or derived window speeds above this are GPS teleport glitches, not
 * movement, so they are ignored for cumulative distance and derived speed.
 */
export const MAX_GPS_HOP_SPEED_MPS = 45;
/** A track whose height varies less than this is flat; no elevation chart. */
const MIN_ELEVATION_RANGE_M = 1;
/** Slower than this (seconds per unit) is standing still, not a pace. */
const MAX_PACE_SECONDS = 3600;

interface ParsedSample {
  sourceIndex: number;
  t: number;
  meters: number | null;
  /** True only when `meters` came from a device-reported `dist` reading. */
  hasDeviceMeters: boolean;
  speed: number | null;
  heartRate: number | null;
  elevation: number | null;
  cadence: number | null;
  power: number | null;
  lat: number | null;
  lon: number | null;
}

export interface TimedGpsPosition {
  t: number;
  lat: number;
  lon: number;
}

const positiveOption = (value: number | undefined, fallback: number): number =>
  value != null && Number.isFinite(value) && value > 0 ? value : fallback;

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

const hasValidPosition = <
  T extends { lat?: number | null; lon?: number | null },
>(
  sample: T
): sample is T & { lat: number; lon: number } => {
  const lat = finite(sample.lat);
  const lon = finite(sample.lon);
  return (
    lat != null &&
    lon != null &&
    !(lat === 0 && lon === 0) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
};

/**
 * Distance of one timed GPS hop in metres, or null if the interval is not
 * forward, spans a pause gap, or implies an implausible teleport speed.
 */
function timedGpsHopMeters(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
  dtSeconds: number,
  maxSpeedMps: number,
  pauseGapSeconds: number
): number | null {
  if (!(dtSeconds > 0) || dtSeconds > pauseGapSeconds) return null;
  const meters = haversineMeters(from, to);
  if (!Number.isFinite(meters) || meters < 0) return null;
  if (meters / dtSeconds > maxSpeedMps) return null;
  return meters;
}

/**
 * Evaluates one candidate GPS fix against the last accepted fix (`prev`),
 * looking one positioned fix ahead (`next`) to distinguish an isolated
 * mid-track teleport spike from a cold-start glitch or multi-point jump.
 */
export function evaluateGpsHop(
  prev: TimedGpsPosition,
  curr: TimedGpsPosition,
  next: TimedGpsPosition | null,
  maxSpeedMps: number,
  pauseGapSeconds: number
): {
  hopMeters: number;
  nextAnchor: TimedGpsPosition;
  isIsolatedSpike: boolean;
} {
  const dtSeconds = (curr.t - prev.t) / 1000;
  const hop = timedGpsHopMeters(
    prev,
    curr,
    dtSeconds,
    maxSpeedMps,
    pauseGapSeconds
  );
  if (hop != null) {
    return { hopMeters: hop, nextAnchor: curr, isIsolatedSpike: false };
  }
  if (dtSeconds > pauseGapSeconds) {
    return { hopMeters: 0, nextAnchor: curr, isIsolatedSpike: false };
  }
  if (
    next &&
    timedGpsHopMeters(
      prev,
      next,
      (next.t - prev.t) / 1000,
      maxSpeedMps,
      pauseGapSeconds
    ) != null &&
    timedGpsHopMeters(
      curr,
      next,
      (next.t - curr.t) / 1000,
      maxSpeedMps,
      pauseGapSeconds
    ) == null
  ) {
    return { hopMeters: 0, nextAnchor: prev, isIsolatedSpike: true };
  }
  return { hopMeters: 0, nextAnchor: curr, isIsolatedSpike: false };
}

/**
 * Outlier-filtered cumulative Haversine distance in metres over GPS points.
 *
 * When timestamps are present, points are sorted chronologically (dropping
 * duplicate instants) and hops across pause gaps (`> pauseGapSeconds`) or
 * faster than `maxSpeedMps` (GPS teleport spikes) are excluded. When points
 * carry no usable timestamps, spatial outliers (> 500 km from median) are
 * filtered via `filterGpsTrackOutliers` and remaining hops are summed in order.
 *
 * Returns `null` if fewer than 2 valid coordinate points remain or cumulative
 * distance is `<= 0`.
 */
export function computeRouteDistanceMeters(
  points: readonly RouteDistancePoint[],
  options: ComputeRouteDistanceOptions = {}
): number | null {
  const maxSpeedMps = positiveOption(
    options.maxSpeedMps,
    MAX_GPS_HOP_SPEED_MPS
  );
  const pauseGapSeconds = positiveOption(
    options.pauseGapSeconds,
    PAUSE_GAP_SECONDS
  );

  const valid = points.filter(hasValidPosition);
  if (valid.length < 2) return null;

  const timed: TimedGpsPosition[] = [];
  let isSorted = true;
  for (const p of valid) {
    if (typeof p.t === 'string') {
      const ms = Date.parse(p.t);
      if (Number.isFinite(ms)) {
        if (
          timed.length > 0 &&
          ms < (timed[timed.length - 1] as TimedGpsPosition).t
        ) {
          isSorted = false;
        }
        timed.push({ t: ms, lat: p.lat, lon: p.lon });
      }
    }
  }

  if (timed.length >= 2) {
    if (!isSorted) timed.sort((a, b) => a.t - b.t);
    const deduped: TimedGpsPosition[] = [];
    for (const point of timed) {
      const last = deduped[deduped.length - 1];
      if (last && point.t <= last.t) continue;
      deduped.push(point);
    }
    if (deduped.length < 2) return null;

    let total = 0;
    let anchor = deduped[0] as TimedGpsPosition;
    for (let i = 1; i < deduped.length; i++) {
      const curr = deduped[i] as TimedGpsPosition;
      const next =
        i + 1 < deduped.length ? (deduped[i + 1] as TimedGpsPosition) : null;
      const { hopMeters, nextAnchor } = evaluateGpsHop(
        anchor,
        curr,
        next,
        maxSpeedMps,
        pauseGapSeconds
      );
      total += hopMeters;
      anchor = nextAnchor;
    }
    return total > 0 ? total : null;
  }

  const cleaned = filterGpsTrackOutliers(valid);
  if (cleaned.length < 2) return null;
  let total = 0;
  for (let i = 1; i < cleaned.length; i++) {
    total += haversineMeters(
      cleaned[i - 1] as { lat: number; lon: number },
      cleaned[i] as { lat: number; lon: number }
    );
  }
  return total > 0 ? total : null;
}

/** Samples in time order with cumulative distance; repeated or unreadable instants dropped. */
function parseSamples(
  track: readonly ActivityTrackSample[],
  options: { maxSpeedMps: number; pauseGapSeconds: number } = {
    maxSpeedMps: MAX_GPS_HOP_SPEED_MPS,
    pauseGapSeconds: PAUSE_GAP_SECONDS,
  }
): ParsedSample[] {
  const timed: Array<{
    sample: ActivityTrackSample;
    sourceIndex: number;
    t: number;
  }> = [];
  let isSorted = true;
  for (let i = 0; i < track.length; i++) {
    const sample = track[i] as ActivityTrackSample;
    const t = Date.parse(sample.t);
    if (Number.isFinite(t)) {
      if (
        timed.length > 0 &&
        t < (timed[timed.length - 1] as (typeof timed)[number]).t
      ) {
        isSorted = false;
      }
      timed.push({ sample, sourceIndex: i, t });
    }
  }
  if (!isSorted) timed.sort((a, b) => a.t - b.t);

  const unique: Array<{
    sample: ActivityTrackSample;
    sourceIndex: number;
    t: number;
    pos: TimedGpsPosition | null;
  }> = [];
  for (const entry of timed) {
    const last = unique[unique.length - 1];
    if (last && entry.t <= last.t) continue;
    unique.push({
      ...entry,
      pos: hasValidPosition(entry.sample)
        ? { t: entry.t, lat: entry.sample.lat, lon: entry.sample.lon }
        : null,
    });
  }

  const nextPosAfter: Array<TimedGpsPosition | null> =
    new Array<TimedGpsPosition | null>(unique.length).fill(null);
  let upcomingPos: TimedGpsPosition | null = null;
  for (let i = unique.length - 1; i >= 0; i--) {
    nextPosAfter[i] = upcomingPos;
    const pos = (unique[i] as (typeof unique)[number]).pos;
    if (pos) upcomingPos = pos;
  }

  const parsed: ParsedSample[] = [];
  let running: number | null = null;
  let anchorPos: TimedGpsPosition | null = null;
  let anchorMeters: number | null = null;
  for (let i = 0; i < unique.length; i++) {
    const { sample, sourceIndex, t, pos } = unique[
      i
    ] as (typeof unique)[number];
    const dist = nonNegative(sample.dist);
    // Only record cumulative distance on points carrying a real `dist` reading
    // or an accepted GPS fix: stamping carried distance onto coordinate-free
    // (e.g. HR-only) points would let `fillSpeed` anchor on a stale distance at
    // a later timestamp and inflate derived speed.
    let sampleMeters: number | null = null;
    let isSpike = false;
    if (dist != null) {
      running = dist;
      sampleMeters = running;
      if (pos) {
        anchorPos = pos;
        anchorMeters = running;
      }
    } else if (pos) {
      if (anchorPos) {
        const { hopMeters, nextAnchor, isIsolatedSpike } = evaluateGpsHop(
          anchorPos,
          pos,
          nextPosAfter[i] ?? null,
          options.maxSpeedMps,
          options.pauseGapSeconds
        );
        if (isIsolatedSpike) {
          // Leave cumulative distance unset on the corrupted spike fix so
          // later speed windows anchor on a real fix rather than reusing the
          // previous fix's distance at a later timestamp.
          isSpike = true;
          sampleMeters = null;
        } else {
          const baseMeters = anchorMeters ?? running ?? 0;
          running = Math.max(running ?? 0, baseMeters + hopMeters);
          sampleMeters = running;
          anchorMeters = running;
        }
        anchorPos = nextAnchor;
      } else {
        running = running ?? 0;
        sampleMeters = running;
        anchorPos = pos;
        anchorMeters = running;
      }
    }
    parsed.push({
      sourceIndex,
      t,
      meters: sampleMeters,
      hasDeviceMeters: dist != null,
      speed: nonNegative(sample.speed),
      heartRate: positive(sample.hr),
      elevation: finite(sample.alt),
      cadence: nonNegative(sample.cad),
      power: nonNegative(sample.power),
      lat: pos && !isSpike ? pos.lat : null,
      lon: pos && !isSpike ? pos.lon : null,
    });
  }
  return parsed;
}

/**
 * Fills in speed where the track has none: distance covered over the last
 * `speedWindowSeconds` or more, which smooths GPS jitter the way the pace
 * chart always has.
 */
function fillSpeed(
  samples: ParsedSample[],
  options: {
    maxSpeedMps: number;
    pauseGapSeconds: number;
    speedWindowSeconds: number;
  } = {
    maxSpeedMps: MAX_GPS_HOP_SPEED_MPS,
    pauseGapSeconds: PAUSE_GAP_SECONDS,
    speedWindowSeconds: SPEED_WINDOW_SECONDS,
  }
): void {
  const { maxSpeedMps, pauseGapSeconds, speedWindowSeconds } = options;
  let stretchStart = 0;
  let anchor = 0;
  let lastAnchorMetersIndex = samples[0] && samples[0].meters != null ? 0 : -1;
  let lastMetersMs: number | null =
    samples[0] && samples[0].meters != null ? samples[0].t : null;
  for (let i = 1; i < samples.length; i++) {
    const sample = samples[i] as ParsedSample;
    // The window never reaches back across a stop (either between adjacent
    // samples or between usable distance observations when HR-only points
    // sit inside a pause).
    const gap = sample.t - (samples[i - 1] as ParsedSample).t;
    if (gap > pauseGapSeconds * 1000) {
      stretchStart = i;
      anchor = i;
      lastAnchorMetersIndex = sample.meters != null ? i : -1;
    }
    if (sample.meters == null) continue;
    if (
      lastMetersMs !== null &&
      sample.t - lastMetersMs > pauseGapSeconds * 1000
    ) {
      stretchStart = i;
      anchor = i;
      lastAnchorMetersIndex = i;
    }
    lastMetersMs = sample.t;
    if (sample.speed != null) continue;
    while (
      anchor + 1 < i &&
      sample.t - (samples[anchor + 1] as ParsedSample).t >=
        speedWindowSeconds * 1000
    ) {
      anchor++;
      if ((samples[anchor] as ParsedSample).meters != null) {
        lastAnchorMetersIndex = anchor;
      }
    }
    const fromIndex =
      lastAnchorMetersIndex >= stretchStart
        ? lastAnchorMetersIndex
        : stretchStart;
    const from = samples[fromIndex] as ParsedSample;
    const seconds = (sample.t - from.t) / 1000;
    // Too short a window turns a GPS jitter into a sprint.
    if (from.meters == null || seconds < speedWindowSeconds) continue;
    // Across a stop the window would average moving and standing time.
    if (seconds > pauseGapSeconds + speedWindowSeconds) continue;
    const meters = sample.meters - from.meters;
    if (meters >= 0) {
      const speed = meters / seconds;
      if (speed <= maxSpeedMps) sample.speed = speed;
    }
  }
}

/**
 * Returns a chronologically ordered copy of `track` with missing cumulative
 * `dist` (metres) and smoothed `speed` (m/s) filled from GPS coordinates using
 * the shared `SPEED_WINDOW_SECONDS` (30 s) window, `PAUSE_GAP_SECONDS` (60 s)
 * pause-gap reset, and `MAX_GPS_HOP_SPEED_MPS` (45 m/s) outlier cap.
 *
 * Any finite non-negative device-reported `dist` or `speed` is preserved
 * untouched, as are all other fields on each point. Points with unparseable
 * timestamps are preserved unchanged at the end so callers never lose data.
 */
export function deriveGpsTrackMetrics<T extends ActivityTrackSample>(
  track: readonly T[],
  options: DeriveGpsTrackMetricsOptions = {}
): T[] {
  if (track.length === 0) return [];
  const maxSpeedMps = positiveOption(
    options.maxSpeedMps,
    MAX_GPS_HOP_SPEED_MPS
  );
  const pauseGapSeconds = positiveOption(
    options.pauseGapSeconds,
    PAUSE_GAP_SECONDS
  );
  const speedWindowSeconds = positiveOption(
    options.speedWindowSeconds,
    SPEED_WINDOW_SECONDS
  );

  const parsed = parseSamples(track, { maxSpeedMps, pauseGapSeconds });
  fillSpeed(parsed, { maxSpeedMps, pauseGapSeconds, speedWindowSeconds });

  const derivedBySourceIndex = new Map<
    number,
    { dist: number | null; speed: number | null }
  >();
  for (const sample of parsed) {
    derivedBySourceIndex.set(sample.sourceIndex, {
      dist: sample.meters,
      speed: sample.speed,
    });
  }

  const timedIndices: Array<{ index: number; t: number }> = [];
  const untimedIndices: number[] = [];
  for (let i = 0; i < track.length; i++) {
    const t = Date.parse((track[i] as T).t);
    if (Number.isFinite(t)) timedIndices.push({ index: i, t });
    else untimedIndices.push(i);
  }
  timedIndices.sort((a, b) => a.t - b.t);

  const result: T[] = [];
  for (const { index } of timedIndices) {
    const orig = track[index] as T;
    const derived = derivedBySourceIndex.get(index);
    if (!derived) {
      result.push({ ...orig });
      continue;
    }
    const derivedDist =
      nonNegative(orig.dist) == null && derived.dist != null
        ? derived.dist
        : undefined;
    const derivedSpeed =
      nonNegative(orig.speed) == null && derived.speed != null
        ? derived.speed
        : undefined;
    if (derivedDist === undefined && derivedSpeed === undefined) {
      result.push({ ...orig });
      continue;
    }
    result.push({
      ...orig,
      ...(derivedDist !== undefined ? { dist: derivedDist } : {}),
      ...(derivedSpeed !== undefined ? { speed: derivedSpeed } : {}),
    });
  }
  for (const index of untimedIndices) {
    result.push({ ...(track[index] as T) });
  }
  return result;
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
      rawDistanceSpan: null,
    };
  }
  fillSpeed(samples);

  const start = first.t;
  const durationSeconds = (lastSample.t - start) / 1000;
  const rawDistanceSpan = rawDistanceSpanOf(samples, start);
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
    rawDistanceSpan,
  };
}

function rawDistanceSpanOf(
  samples: readonly ParsedSample[],
  start: number
): ActivityStreamDistanceSpan | null {
  let firstDevice: ParsedSample | null = null;
  let lastDevice: ParsedSample | null = null;
  let firstAny: ParsedSample | null = null;
  let lastAny: ParsedSample | null = null;
  for (const sample of samples) {
    if (
      sample.meters != null &&
      Number.isFinite(sample.meters) &&
      sample.meters >= 0
    ) {
      if (firstAny === null) firstAny = sample;
      lastAny = sample;
      if (sample.hasDeviceMeters) {
        if (firstDevice === null) firstDevice = sample;
        lastDevice = sample;
      }
    }
  }
  // Keep distance endpoints within a single provenance frame: when any device
  // `dist` reading exists, only span across device-reported `dist` endpoints
  // so a synthetic GPS `meters = 0` is never subtracted from an offset device
  // cumulative counter (e.g. 5000 m -> 8600 m). Pure GPS tracks have no device
  // `dist` and span their GPS-derived endpoints cleanly.
  const firstWithMeters = firstDevice !== null ? firstDevice : firstAny;
  const lastWithMeters = firstDevice !== null ? lastDevice : lastAny;
  if (
    firstWithMeters === null ||
    lastWithMeters === null ||
    lastWithMeters.t <= firstWithMeters.t
  ) {
    return null;
  }
  const startElapsedSeconds = (firstWithMeters.t - start) / 1000;
  const endElapsedSeconds = (lastWithMeters.t - start) / 1000;
  const startMeters = firstWithMeters.meters as number;
  const endMeters = lastWithMeters.meters as number;
  if (endElapsedSeconds <= startElapsedSeconds || endMeters < startMeters) {
    return null;
  }
  return {
    startElapsedSeconds,
    endElapsedSeconds,
    startMeters,
    endMeters,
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
