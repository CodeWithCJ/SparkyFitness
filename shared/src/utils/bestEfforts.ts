import type { GpsTrackPoint } from '../schemas/database/ExerciseEntryGpsPoints.zod.ts';
import { haversineMeters, hasCoordinates } from './routeGeometry.ts';
import { RACE_DISTANCE_METERS } from './raceTimePredictions.ts';

/**
 * Best efforts: the fastest contiguous stretch of a given length found inside
 * a recorded run ("fastest 1 km of this run"), however long the run was. Pure
 * and timezone-free, so the server's all-time board and the apps' per-run
 * highlight read the same figures.
 */

export const BEST_EFFORT_IDS = [
  '1k',
  '1mi',
  '5k',
  '10k',
  'half_marathon',
] as const;
export type BestEffortId = (typeof BEST_EFFORT_IDS)[number];

export const BEST_EFFORT_METERS: Record<BestEffortId, number> = {
  '1k': RACE_DISTANCE_METERS['1k'],
  '1mi': RACE_DISTANCE_METERS['1mi'],
  '5k': RACE_DISTANCE_METERS['5k'],
  '10k': RACE_DISTANCE_METERS['10k'],
  half_marathon: RACE_DISTANCE_METERS.half_marathon,
};

/** Cumulative distance reached at a moment: `seconds` on any clock that only moves forward. */
export interface EffortSample {
  seconds: number;
  meters: number;
}

export interface BestEffortOptions {
  /**
   * A stretch between two samples longer than this is a pause or a signal
   * loss, so no effort may span it: the clock ran but the distance is unknown.
   */
  maxGapSeconds: number;
  /** A leg faster than this is a GPS jump, not running; no effort may span it. */
  maxSpeedMps: number;
}

/** Defaults for a GPS track (a point every second or few). */
export const GPS_EFFORT_OPTIONS: BestEffortOptions = {
  maxGapSeconds: 30,
  maxSpeedMps: 12,
};

/**
 * No pause or jump exclusion: the elapsed time of the stretch as recorded.
 * Personal records use this, so a record time matches the recorded clock.
 */
export const UNGUARDED_EFFORT_OPTIONS: BestEffortOptions = {
  maxGapSeconds: Number.POSITIVE_INFINITY,
  maxSpeedMps: Number.POSITIVE_INFINITY,
};

/**
 * Whether covering `meters` in `seconds` is faster than `maxSpeedMps`. A speed
 * exactly at the ceiling is allowed; one that is not a number counts as faster.
 */
export function aboveSpeedCeiling(
  meters: number,
  seconds: number,
  maxSpeedMps: number
): boolean {
  return !(meters / seconds <= maxSpeedMps);
}

export interface BestEffort {
  id: BestEffortId;
  distanceMeters: number;
  seconds: number;
  /** Where the stretch starts and ends along the run, in metres from its first sample. */
  startMeters: number;
  endMeters: number;
  /** The same two moments on the samples' own clock, from the run's first sample. */
  startSeconds: number;
  endSeconds: number;
}

const EPSILON = 1e-6;

/** Drops unusable samples, orders them by time, and keeps distance from running backwards. */
function sanitize(samples: readonly EffortSample[]): EffortSample[] {
  const valid = samples.filter(
    (s) => Number.isFinite(s.seconds) && Number.isFinite(s.meters)
  );
  const ordered = [...valid].sort((a, b) => a.seconds - b.seconds);
  const out: EffortSample[] = [];
  for (const sample of ordered) {
    const last = out[out.length - 1];
    // A repeated timestamp adds nothing; the first reading stands.
    if (last && sample.seconds <= last.seconds) continue;
    out.push({
      seconds: sample.seconds,
      meters: last ? Math.max(last.meters, sample.meters) : sample.meters,
    });
  }
  return out;
}

/** Stretches of samples with no pause, signal loss or jump between them. */
function continuousSegments(
  samples: readonly EffortSample[],
  options: BestEffortOptions
): EffortSample[][] {
  const segments: EffortSample[][] = [];
  let current: EffortSample[] = [];
  // Where the runner last gained distance: a stop is a run of samples after it
  // that add none, and a long one is a pause even when the fixes kept coming.
  let lastMoved: EffortSample | null = null;
  samples.forEach((sample, index) => {
    const previous = samples[index - 1];
    if (previous) {
      const dt = sample.seconds - previous.seconds;
      const dm = sample.meters - previous.meters;
      if (dt > options.maxGapSeconds || dm / dt > options.maxSpeedMps) {
        // A pause just before the gap or jump has no movement after it to
        // close the stretch either, so trim it as at the end of the run.
        const closed = withoutStationaryTail(current, lastMoved, options);
        if (closed.length > 1) segments.push(closed);
        current = [];
        lastMoved = null;
      } else if (dm > EPSILON) {
        if (
          lastMoved &&
          previous !== lastMoved &&
          previous.seconds - lastMoved.seconds > options.maxGapSeconds
        ) {
          // Stationary for longer than a gap: end the stretch where the stop
          // began and start the next one where movement resumed.
          const stopStart = current.indexOf(lastMoved);
          const before = current.slice(0, stopStart + 1);
          if (before.length > 1) segments.push(before);
          current = [previous];
        }
        lastMoved = sample;
      }
    }
    if (!lastMoved) lastMoved = sample;
    current.push(sample);
  });
  // The same at the very end of the run.
  const closed = withoutStationaryTail(current, lastMoved, options);
  if (closed.length > 1) segments.push(closed);
  return segments;
}

/**
 * A stretch without a stationary tail longer than a gap: the clock ran but
 * nothing was covered, so it is a pause, not part of an effort.
 */
function withoutStationaryTail(
  segment: EffortSample[],
  lastMoved: EffortSample | null,
  options: BestEffortOptions
): EffortSample[] {
  const end = segment[segment.length - 1];
  if (!lastMoved || !end) return segment;
  if (end.seconds - lastMoved.seconds <= options.maxGapSeconds) return segment;
  const at = segment.indexOf(lastMoved);
  return at < 0 ? segment : segment.slice(0, at + 1);
}

/** Seconds at which a segment has covered `meters`, as early as it first did. */
function secondsFirstReaching(
  segment: readonly EffortSample[],
  meters: number
): number {
  let lo = 0;
  let hi = segment.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((segment[mid] as EffortSample).meters >= meters - EPSILON) hi = mid;
    else lo = mid + 1;
  }
  const hit = segment[lo] as EffortSample;
  const before = segment[lo - 1];
  if (!before || hit.meters - before.meters <= EPSILON) return hit.seconds;
  const ratio = (meters - before.meters) / (hit.meters - before.meters);
  return before.seconds + ratio * (hit.seconds - before.seconds);
}

/** Seconds at which a segment was last at `meters`, as late as it stayed there. */
function secondsLastAt(
  segment: readonly EffortSample[],
  meters: number
): number {
  let lo = 0;
  let hi = segment.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((segment[mid] as EffortSample).meters <= meters + EPSILON) lo = mid;
    else hi = mid - 1;
  }
  const at = segment[lo] as EffortSample;
  const after = segment[lo + 1];
  if (!after || after.meters - at.meters <= EPSILON) return at.seconds;
  const ratio = (meters - at.meters) / (after.meters - at.meters);
  return at.seconds + ratio * (after.seconds - at.seconds);
}

/**
 * The fastest stretch of `targetMeters` in the samples, or null when the run
 * is shorter than that. The time to cover a stretch is piecewise linear in
 * where it starts, so its minimum sits where the start or the end falls on a
 * sample; checking both ends of every sample is exact, not an approximation.
 * A stretch never spans a pause, signal loss or GPS jump.
 */
export function fastestEffort(
  samples: readonly EffortSample[],
  targetMeters: number,
  options: BestEffortOptions = GPS_EFFORT_OPTIONS
): Omit<BestEffort, 'id'> | null {
  if (!(targetMeters > 0)) return null;
  const clean = sanitize(samples);
  if (clean.length < 2) return null;
  const origin = clean[0] as EffortSample;

  let best = null as Omit<BestEffort, 'id'> | null;
  const consider = (
    startMeters: number,
    startSeconds: number,
    endMeters: number,
    endSeconds: number
  ) => {
    const seconds = endSeconds - startSeconds;
    if (!(seconds > 0)) return;
    if (best && seconds >= best.seconds) return;
    best = {
      distanceMeters: targetMeters,
      seconds,
      startMeters: startMeters - origin.meters,
      endMeters: endMeters - origin.meters,
      startSeconds: startSeconds - origin.seconds,
      endSeconds: endSeconds - origin.seconds,
    };
  };

  for (const segment of continuousSegments(clean, options)) {
    const first = segment[0] as EffortSample;
    const last = segment[segment.length - 1] as EffortSample;
    if (last.meters - first.meters < targetMeters - EPSILON) continue;
    for (const sample of segment) {
      const startMeters = sample.meters - targetMeters;
      if (startMeters >= first.meters - EPSILON) {
        consider(
          startMeters,
          secondsLastAt(segment, startMeters),
          sample.meters,
          sample.seconds
        );
      }
      const endMeters = sample.meters + targetMeters;
      if (endMeters <= last.meters + EPSILON) {
        consider(
          sample.meters,
          sample.seconds,
          endMeters,
          secondsFirstReaching(segment, endMeters)
        );
      }
    }
  }
  return best;
}

/** Metres a segment had covered at `seconds`, interpolated between its samples. */
function metersAtSeconds(
  segment: readonly EffortSample[],
  seconds: number
): number {
  let lo = 0;
  let hi = segment.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((segment[mid] as EffortSample).seconds >= seconds) hi = mid;
    else lo = mid + 1;
  }
  const hit = segment[lo] as EffortSample;
  const before = segment[lo - 1];
  if (!before || hit.seconds <= seconds) return hit.meters;
  const ratio = (seconds - before.seconds) / (hit.seconds - before.seconds);
  return before.meters + ratio * (hit.meters - before.meters);
}

/** The farthest any stretch of a fixed length went, and where it sits in the run. */
export interface FarthestWindow {
  durationSeconds: number;
  /** Distance covered inside the stretch. */
  meters: number;
  /** Where the stretch starts and ends, from the run's first sample. */
  startSeconds: number;
  endSeconds: number;
  /**
   * Distance covered inside the stretch after `seconds` of it, for a split
   * inside the window (the 30-minute test's 10-minute mark).
   */
  metersAfter: (seconds: number) => number;
}

/**
 * The stretch of `durationSeconds` that covered the most distance, or null
 * when no stretch without a pause, signal loss or GPS jump is that long. The
 * distance covered is piecewise linear in where the stretch starts, so its
 * maximum sits where the start or the end falls on a sample: checking both
 * ends of every sample is exact, as in `fastestEffort`.
 */
export function farthestInDuration(
  samples: readonly EffortSample[],
  durationSeconds: number,
  options: BestEffortOptions = GPS_EFFORT_OPTIONS
): FarthestWindow | null {
  if (!(durationSeconds > 0)) return null;
  const clean = sanitize(samples);
  if (clean.length < 2) return null;
  const origin = clean[0] as EffortSample;

  let best: {
    segment: EffortSample[];
    startSeconds: number;
    meters: number;
  } | null = null;
  for (const segment of continuousSegments(clean, options)) {
    const first = segment[0] as EffortSample;
    const last = segment[segment.length - 1] as EffortSample;
    if (last.seconds - first.seconds < durationSeconds - EPSILON) continue;
    const consider = (startSeconds: number) => {
      const endSeconds = startSeconds + durationSeconds;
      if (
        startSeconds < first.seconds - EPSILON ||
        endSeconds > last.seconds + EPSILON
      ) {
        return;
      }
      const meters =
        metersAtSeconds(segment, Math.min(endSeconds, last.seconds)) -
        metersAtSeconds(segment, Math.max(startSeconds, first.seconds));
      if (best && meters <= best.meters) return;
      best = { segment, startSeconds, meters };
    };
    for (const sample of segment) {
      consider(sample.seconds);
      consider(sample.seconds - durationSeconds);
    }
  }
  if (!best) return null;
  const { segment, startSeconds, meters } = best as {
    segment: EffortSample[];
    startSeconds: number;
    meters: number;
  };
  const startMeters = metersAtSeconds(segment, startSeconds);
  return {
    durationSeconds,
    meters,
    startSeconds: startSeconds - origin.seconds,
    endSeconds: startSeconds + durationSeconds - origin.seconds,
    metersAfter: (seconds: number) =>
      metersAtSeconds(
        segment,
        startSeconds + Math.min(Math.max(seconds, 0), durationSeconds)
      ) - startMeters,
  };
}

/** The fastest stretch of each requested distance the run is long enough for. */
export function bestEffortsFromSamples(
  samples: readonly EffortSample[],
  options: BestEffortOptions = GPS_EFFORT_OPTIONS,
  ids: readonly BestEffortId[] = BEST_EFFORT_IDS
): BestEffort[] {
  const efforts: BestEffort[] = [];
  for (const id of ids) {
    const effort = fastestEffort(samples, BEST_EFFORT_METERS[id], options);
    if (effort) efforts.push({ id, ...effort });
  }
  return efforts;
}

/**
 * Samples from stored GPS trackpoints: ISO instants and the distance covered.
 * Uses the device's own cumulative distance when at least two points with a
 * GPS fix or a `dist` reading exist and every such point carries a finite,
 * non-negative, non-decreasing `dist` (a watch's figure matches the distance
 * saved on the entry), ignoring unrelated coordinate-free sensor-only points
 * that carry neither coordinates nor `dist`; otherwise sums the great-circle
 * legs between fixes, dropping any leg faster than `maxSpeedMps`. Points with
 * no usable time, position, or distance are skipped and a repeated timestamp
 * is one reading, so the first stands.
 */
export function effortSamplesFromGpsTrack(
  points: readonly Pick<GpsTrackPoint, 't' | 'lat' | 'lon' | 'dist'>[],
  maxSpeedMps = Number.POSITIVE_INFINITY
): EffortSample[] {
  // Ignore coordinate-free sensor-only points (e.g. interleaved HR samples
  // retained by keepTrackPoints) that carry neither a GPS fix nor a `dist`
  // reading, so they never invalidate a track's device distance series or
  // shadow a GPS/distance reading at the same timestamp.
  const timed = points
    .map((p) => ({
      ms: Date.parse(p.t),
      lat: p.lat,
      lon: p.lon,
      dist: p.dist,
    }))
    .filter(
      (p) =>
        Number.isFinite(p.ms) &&
        (hasCoordinates(p) || typeof p.dist === 'number')
    )
    .sort((a, b) => a.ms - b.ms)
    .filter(
      (p, i, all) => i === 0 || p.ms !== (all[i - 1] as { ms: number }).ms
    );
  const first = timed[0];
  if (!first) return [];

  const deviceDistance =
    timed.length >= 2 &&
    timed.every(
      (p, i) =>
        typeof p.dist === 'number' &&
        Number.isFinite(p.dist) &&
        p.dist >= 0 &&
        (i === 0 || p.dist >= (timed[i - 1] as { dist: number }).dist)
    );

  if (!deviceDistance && !timed.some(hasCoordinates)) return [];

  const samples: EffortSample[] = [];
  let meters = 0;
  let lastPositioned:
    ((typeof timed)[number] & { lat: number; lon: number }) | null = null;
  timed.forEach((p) => {
    if (deviceDistance) {
      meters = (p.dist as number) - (first.dist as number);
      samples.push({ seconds: p.ms / 1000, meters });
      return;
    }
    if (!hasCoordinates(p)) return;
    if (lastPositioned) {
      const leg = haversineMeters(lastPositioned, p);
      // A leg faster than the sport can go is a GPS jump (a jump and its
      // return would both count as distance), so its distance is dropped.
      // The device's own distance is trusted as recorded.
      if (leg / ((p.ms - lastPositioned.ms) / 1000) <= maxSpeedMps) {
        meters += leg;
      }
    }
    lastPositioned = p;
    samples.push({ seconds: p.ms / 1000, meters });
  });
  return samples;
}

/** Samples from a stored distance series of `[active seconds, cumulative metres]` rows. */
export function effortSamplesFromDistanceSeries(
  rows: readonly (readonly [number, number])[]
): EffortSample[] {
  return rows.map(([seconds, meters]) => ({ seconds, meters }));
}

/** The better of two efforts at the same distance: the shorter time wins, the earlier keeps a tie. */
export function fasterEffort<T extends { seconds: number }>(
  current: T | undefined,
  candidate: T
): T {
  return current && current.seconds <= candidate.seconds ? current : candidate;
}
