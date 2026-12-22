/**
 * Derives per-lap aggregates from a workout's GPS and heart-rate series.
 *
 * Mobile clients send laps as bare time windows: HealthKit exposes lap/segment
 * workout *events* with no statistics attached, and Health Connect laps carry
 * only a length. Aggregating here rather than on-device keeps the logic in one
 * place instead of once per platform, and keeps the upload small.
 */

import {
  deriveGpsTrackMetrics,
  evaluateGpsHop,
  hasCoordinates,
  haversineMeters,
  MAX_GPS_HOP_SPEED_MPS,
  PAUSE_GAP_SECONDS,
  type HrSample,
  type TimedGpsPosition,
} from '@workspace/shared';

/** A GPS or indoor trackpoint as it arrives on the wire (short keys). */
export interface TelemetryGpsPoint {
  t: string;
  lat?: number | null;
  lon?: number | null;
  alt?: number | null;
  speed?: number | null;
  hr?: number | null;
  cad?: number | null;
  power?: number | null;
  /** Running dynamics: ground contact (ms), vertical oscillation (mm), stride (cm). */
  gct?: number | null;
  vo?: number | null;
  stride?: number | null;
  dist?: number | null;
  hacc?: number | null;
  vacc?: number | null;
  course?: number | null;
}

/** A lap window as sent by the client. */
export interface LapWindow {
  lap_index: number;
  start_time: string;
  end_time: string;
}

/** A lap window plus everything derivable from the series. */
export interface DerivedLap extends LapWindow {
  duration_seconds: number;
  distance_meters: number | null;
  calories: number | null;
  avg_heart_rate: number | null;
  max_heart_rate: number | null;
  avg_speed_mps: number | null;
  max_speed_mps: number | null;
  avg_cadence: number | null;
  avg_power_watts: number | null;
  elevation_gain_meters: number | null;
  elevation_loss_meters: number | null;
  moving_time_seconds: number | null;
  avg_moving_speed_mps: number | null;
}

// GPS speed below this is treated as "stopped" for moving-time/moving-speed
// purposes (waiting at a crossing, tying a shoelace). Below the noise floor of
// consumer GPS, a stationary device still reports small jitter speeds of a
// few centimetres/second, so a strict `> 0` threshold would count that jitter
// as movement. Exported so deriveLaps and deriveWorkoutTelemetry apply the
// same definition rather than each choosing (and drifting from) their own.
export const STOP_SPEED_THRESHOLD_MPS = 0.1;

// Minimum gap before treating unchanged cumulative distance as a pause rather
// than a normal tick where distance updates less often than speed (e.g. 1 Hz
// wearable tracks stepping `dist` every 2-3 s).
const MIN_PAUSE_GAP_SECONDS = 5;

function validCoords(
  p: TelemetryGpsPoint
): { lat: number; lon: number } | null {
  if (!isNum(p.lat) || !isNum(p.lon)) return null;
  const candidate = { lat: p.lat, lon: p.lon };
  return hasCoordinates(candidate) ? candidate : null;
}

interface MovingTimePoint extends TelemetryGpsPoint {
  /**
   * Original device-reported cumulative distance prior to GPS-hop backfill.
   * Kept distinct from GPS-derived `dist` so device-speed pause detection never
   * mistakes synthetic GPS distance for a device distance counter.
   */
  measuredDist?: number | null;
}

interface MovingLocationObservation {
  ms: number;
  /** Device or GPS-derived cumulative distance (used for GPS-only fallback). */
  dist: number | null;
  /** Original device-reported cumulative distance only (used for device-speed pause guard). */
  measuredDist: number | null;
  coords: { lat: number; lon: number } | null;
}

function measuredDistOf(p: MovingTimePoint): number | null {
  const raw = p.measuredDist !== undefined ? p.measuredDist : p.dist;
  return isNum(raw) && raw >= 0 ? raw : null;
}

function locationObservationOf(
  p: MovingTimePoint,
  ms: number
): MovingLocationObservation | null {
  const dist = isNum(p.dist) && p.dist >= 0 ? p.dist : null;
  const measuredDist = measuredDistOf(p);
  const coords = validCoords(p);
  if (dist === null && measuredDist === null && coords === null) return null;
  return { ms, dist, measuredDist, coords };
}

// Hard cumulative sample-visit budget across all laps in a single `deriveLaps`
// call. Legitimate non-overlapping 50,000-point workouts with 1,000 laps sum to
// <= 50,000 visits and run at full speed; adversarial overlapping full-session
// laps (e.g. 1,000 x 10,000 = 10M visits) exceed this budget in O(laps * log N)
// and fail closed with `LapSampleWorkBudgetError` before per-lap aggregation
// (CWE-400).
export const MAX_LAP_SAMPLE_WORK = 250_000;

/**
 * Thrown by `deriveLaps` when overlapping lap windows exceed
 * `MAX_LAP_SAMPLE_WORK` sample visits. Throwing a typed error instead of
 * returning `[]` keeps a budget rejection distinct from "no laps", so callers
 * that replace stored laps never wipe existing rows on an over-budget payload.
 */
export class LapSampleWorkBudgetError extends Error {
  readonly maxSampleWork: number;

  constructor(maxSampleWork = MAX_LAP_SAMPLE_WORK) {
    super(
      `Lap telemetry derivation exceeded the maximum sample work budget (${maxSampleWork}).`
    );
    this.name = 'LapSampleWorkBudgetError';
    this.maxSampleWork = maxSampleWork;
  }
}

/**
 * Smallest index `i` in `[0, sorted.length]` with `sorted[i] >= target`.
 */
function lowerBound(sorted: readonly number[], target: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Time actually spent moving, integrated over the real (possibly uneven)
 * gaps between samples rather than assumed to be evenly spaced.
 *
 * Expects points whose `speed` carries ONLY device-reported speed (never 30 s
 * trailing smoothed GPS speed, which would bleed pre-stop motion into
 * stationary intervals) and whose `measuredDist` carries ONLY device-reported
 * `dist`. When device `speed` is present, it classifies the interval since the
 * previous speed/location observation (using ONLY `measuredDist` for the
 * pause-gap guard so synthetic GPS distance never vetoes device speed). When
 * device `speed` is absent, falls back to consecutive usable distance or
 * coordinate observations within `PAUSE_GAP_SECONDS` and
 * `MAX_GPS_HOP_SPEED_MPS` (preferring device `measuredDist` when both points
 * carry it, else validated coordinate hops, else derived `dist`), crediting
 * only the uncredited portion after any intervening speed sample.
 */
function movingTimeSeconds(
  points: readonly MovingTimePoint[],
  thresholdMps: number,
  timestampsMs?: readonly number[],
  lo = 0,
  hi = points.length
): number | null {
  if (hi - lo < 2) return null;
  let total = 0;
  let skippedPausedGap = false;
  let lastLoc: MovingLocationObservation | null = null;
  let lastEvaluatedMs: number | null = null;

  const msAt = (index: number): number =>
    timestampsMs !== undefined && index < timestampsMs.length
      ? timestampsMs[index]
      : Date.parse(points[index].t);

  const firstMs = msAt(lo);
  if (Number.isFinite(firstMs)) {
    lastLoc = locationObservationOf(points[lo], firstMs);
    if (isNum(points[lo].speed) || lastLoc !== null) {
      lastEvaluatedMs = firstMs;
    }
  }

  for (let i = lo + 1; i < hi; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const currMs = msAt(i);
    if (!Number.isFinite(currMs)) continue;

    const currLoc = locationObservationOf(curr, currMs);
    const speed = curr.speed;

    if (isNum(speed)) {
      const prevMs = msAt(i - 1);
      const anchorMs =
        lastEvaluatedMs ?? (Number.isFinite(prevMs) ? prevMs : null);
      if (anchorMs !== null && currMs > anchorMs) {
        const gapSeconds = (currMs - anchorMs) / 1000;
        if (speed > thresholdMps) {
          const prevDist =
            lastLoc !== null && lastLoc.ms === anchorMs
              ? lastLoc.measuredDist
              : measuredDistOf(prev);
          const currDist = measuredDistOf(curr);
          // Mobile recordings drop points while auto-paused and do not advance
          // cumulative `dist` across the pause boundary, so the first point after
          // resuming is already moving. Skip intervals longer than a normal sample
          // tick where distance did not keep pace with even the stop threshold
          // (ignoring sub-metre rounding noise), as well as long gaps (> 60 s)
          // lacking distance evidence to confirm continuous movement.
          if (
            (gapSeconds > MIN_PAUSE_GAP_SECONDS &&
              isNum(prevDist) &&
              isNum(currDist) &&
              currDist >= prevDist &&
              (currDist - prevDist) / gapSeconds <= thresholdMps &&
              speed * gapSeconds > 1) ||
            (gapSeconds > PAUSE_GAP_SECONDS &&
              (!isNum(prevDist) || !isNum(currDist)))
          ) {
            skippedPausedGap = true;
          } else {
            total += gapSeconds;
          }
        }
      }
      lastEvaluatedMs = currMs;
      if (currLoc !== null) lastLoc = currLoc;
      continue;
    }

    // No device-reported speed on this point: evaluate consecutive usable
    // distance/coordinate observations, skipping coordinate-free/HR-only points
    // in between and never re-crediting time already evaluated by an
    // intervening speed sample.
    if (currLoc === null) continue;
    if (lastLoc === null) {
      lastLoc = currLoc;
      lastEvaluatedMs = currMs;
      continue;
    }
    const dtSeconds = (currMs - lastLoc.ms) / 1000;
    if (dtSeconds <= 0) continue;
    if (dtSeconds > PAUSE_GAP_SECONDS) {
      lastLoc = currLoc;
      lastEvaluatedMs = currMs;
      continue;
    }

    let hopMeters: number | null = null;
    if (
      isNum(lastLoc.measuredDist) &&
      isNum(currLoc.measuredDist) &&
      currLoc.measuredDist >= lastLoc.measuredDist
    ) {
      hopMeters = currLoc.measuredDist - lastLoc.measuredDist;
    } else if (lastLoc.coords !== null && currLoc.coords !== null) {
      hopMeters = haversineMeters(lastLoc.coords, currLoc.coords);
    } else if (
      lastLoc.dist !== null &&
      currLoc.dist !== null &&
      currLoc.dist >= lastLoc.dist
    ) {
      hopMeters = currLoc.dist - lastLoc.dist;
    }

    if (hopMeters !== null) {
      const hopSpeedMps = hopMeters / dtSeconds;
      if (hopSpeedMps > MAX_GPS_HOP_SPEED_MPS) {
        // Hold `lastLoc` across an isolated spike (left without `dist` by
        // deriveGpsTrackMetrics) so the next real fix bridges cleanly.
        if (currLoc.dist !== null) {
          lastLoc = currLoc;
          lastEvaluatedMs = currMs;
        }
        continue;
      }
      if (hopSpeedMps > thresholdMps) {
        const creditSeconds =
          lastEvaluatedMs !== null && lastEvaluatedMs > lastLoc.ms
            ? (currMs - lastEvaluatedMs) / 1000
            : dtSeconds;
        if (creditSeconds > 0) {
          total += creditSeconds;
        }
      }
    }
    lastLoc = currLoc;
    lastEvaluatedMs = currMs;
  }
  if (total > 0) return Math.round(total);
  return skippedPausedGap ? 0 : null;
}

/** Mean speed across only the samples above the stop threshold. */
function movingSpeedMps(
  points: readonly TelemetryGpsPoint[],
  thresholdMps: number,
  lo = 0,
  hi = points.length
): number | null {
  let sum = 0;
  let count = 0;
  for (let i = lo; i < hi; i += 1) {
    const s = points[i].speed;
    if (isNum(s) && s > thresholdMps) {
      sum += s;
      count += 1;
    }
  }
  return round(count > 0 ? sum / count : null, 3);
}

interface SortedTelemetryPoints {
  /** Chronological un-enriched points (timed prefix first, untimed tail after). */
  original: readonly TelemetryGpsPoint[];
  /** Parsed epoch ms aligned 1-to-1 with the timed prefix `original[0..timestampsMs.length - 1]`. */
  timestampsMs: readonly number[];
}

interface PreparedTelemetryPoints extends SortedTelemetryPoints {
  /** Chronological points with 30 s smoothed GPS speeds + spike-filtered dist. */
  enriched: readonly TelemetryGpsPoint[];
  /**
   * Same chronological points with spike-filtered `dist`, carrying ONLY
   * device-reported `speed` and original `measuredDist` so `movingTimeSeconds`
   * never mistakes synthetic GPS distance or trailing smoothed speed for
   * device measurements.
   */
  forMovingTime: readonly MovingTimePoint[];
}

function sortTelemetryPoints(
  points: readonly TelemetryGpsPoint[]
): SortedTelemetryPoints {
  if (points.length === 0) return { original: [], timestampsMs: [] };
  const timed: Array<{ point: TelemetryGpsPoint; ms: number }> = [];
  const untimed: TelemetryGpsPoint[] = [];
  let isSorted = true;
  for (const point of points) {
    const ms = Date.parse(point.t);
    if (Number.isFinite(ms)) {
      if (timed.length > 0 && ms < timed[timed.length - 1].ms) {
        isSorted = false;
      }
      timed.push({ point, ms });
    } else {
      untimed.push(point);
    }
  }
  if (!isSorted) timed.sort((a, b) => a.ms - b.ms);
  const timestampsMs = timed.map((entry) => entry.ms);
  const original =
    untimed.length === 0 && isSorted
      ? points
      : [...timed.map((entry) => entry.point), ...untimed];
  return { original, timestampsMs };
}

/**
 * Backfills missing per-point speeds (and cumulative distance) using the shared
 * 30 s smoothed GPS-hop helper so tracks without a SpeedRecord (e.g. Health
 * Connect ExerciseRoute) still yield avg/max speed and moving time.
 *
 * Tracks whose points already carry finite non-negative device speeds keep
 * their original readings untouched so existing device telemetry and pause-gap
 * rules behave identically.
 */
function enrichTelemetryPoints(
  sorted: SortedTelemetryPoints
): PreparedTelemetryPoints {
  const { original, timestampsMs } = sorted;
  if (original.length < 2) {
    return {
      original,
      timestampsMs,
      enriched: original,
      forMovingTime: original,
    };
  }
  if (original.every((p) => isNum(p.speed) && p.speed >= 0)) {
    const forMovingTime: MovingTimePoint[] = original.map((p) => ({
      ...p,
      measuredDist: isNum(p.dist) && p.dist >= 0 ? p.dist : null,
    }));
    return { original, timestampsMs, enriched: original, forMovingTime };
  }
  const tagged = original.map((p) => ({
    ...p,
    _deviceSpeed: isNum(p.speed) && p.speed >= 0 ? p.speed : null,
    _measuredDist: isNum(p.dist) && p.dist >= 0 ? p.dist : null,
  }));
  const enrichedTagged = deriveGpsTrackMetrics(tagged);
  const enriched: TelemetryGpsPoint[] = enrichedTagged.map(
    ({ _deviceSpeed: _, _measuredDist: __, ...p }) => p
  );
  const forMovingTime: MovingTimePoint[] = enrichedTagged.map(
    ({ _deviceSpeed, _measuredDist, ...p }) => ({
      ...p,
      speed: _deviceSpeed,
      measuredDist: _measuredDist,
    })
  );
  return { original, timestampsMs, enriched, forMovingTime };
}

function prepareTelemetryPoints(
  points: readonly TelemetryGpsPoint[]
): PreparedTelemetryPoints {
  return enrichTelemetryPoints(sortTelemetryPoints(points));
}

const isNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((sum, v) => sum + v, 0);
  return total / values.length;
}

// Reduces rather than spreads into Math.max/Math.min: a long session's speed,
// cadence, power, or altitude series can run tens of thousands of points, and
// one argument per element risks "RangeError: Maximum call stack size exceeded".
function max(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((m, v) => (v > m ? v : m), values[0]);
}

function min(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((m, v) => (v < m ? v : m), values[0]);
}

const round = (value: number | null, digits = 2): number | null =>
  value === null ? null : Number(value.toFixed(digits));

/**
 * Distance covered across a chronologically sorted slice `[lo, hi)` whose
 * parallel timestamps live in `timestampsMs`.
 *
 * Prefers cumulative `dist` (it accounts for GPS smoothing the raw coordinates
 * don't reflect) and falls back to outlier-filtered great-circle distance
 * computed directly over the already-sorted slice without re-parsing or
 * re-sorting.
 */
function distanceOverSlice(
  points: readonly TelemetryGpsPoint[],
  timestampsMs: readonly number[],
  lo: number,
  hi: number
): number | null {
  if (hi - lo < 2) return null;

  const first = points[lo];
  const last = points[hi - 1];
  if (
    isNum(first.dist) &&
    first.dist >= 0 &&
    isNum(last.dist) &&
    last.dist >= first.dist
  ) {
    return last.dist - first.dist;
  }

  const deduped: TimedGpsPosition[] = [];
  for (let i = lo; i < hi; i += 1) {
    const coords = validCoords(points[i]);
    if (!coords) continue;
    const t = timestampsMs[i];
    const prev = deduped[deduped.length - 1];
    if (prev && t <= prev.t) continue;
    deduped.push({ t, lat: coords.lat, lon: coords.lon });
  }
  if (deduped.length < 2) return null;

  let total = 0;
  let anchor = deduped[0];
  for (let i = 1; i < deduped.length; i += 1) {
    const curr = deduped[i];
    const next = i + 1 < deduped.length ? deduped[i + 1] : null;
    const { hopMeters, nextAnchor } = evaluateGpsHop(
      anchor,
      curr,
      next,
      MAX_GPS_HOP_SPEED_MPS,
      PAUSE_GAP_SECONDS
    );
    total += hopMeters;
    anchor = nextAnchor;
  }
  return total > 0 ? total : null;
}

/**
 * Half-width of the centred moving-average applied to the altitude series
 * before any elevation figure is derived, in seconds (so a 15 s window).
 *
 * Time-based rather than a fixed sample count on purpose: tracks in this
 * database range from ~1 s to ~48 s between samples, and a fixed
 * "average 7 points" window would smooth a 1 s track over 7 s but a 48 s track
 * over five minutes. A sparse track has already averaged its own jitter away
 * by sampling slowly, so this window correctly becomes a no-op for it.
 */
const ELEVATION_SMOOTHING_HALF_WINDOW_SECONDS = 7.5;

/**
 * Minimum sustained altitude change, in metres, before it counts as climb or
 * descent. Sits just above the ~0.7 m median vertical accuracy these tracks
 * report, so sensor jitter does not accumulate as ascent.
 */
const ELEVATION_MIN_DELTA_METERS = 1.0;

/**
 * Altitude series with a centred moving average over
 * ±ELEVATION_SMOOTHING_HALF_WINDOW_SECONDS applied, paired with nothing else —
 * callers use it for gain/loss and for min/max so every elevation figure on a
 * workout comes from the same series.
 */
function smoothedAltitudes(
  points: readonly TelemetryGpsPoint[],
  timestampsMs?: readonly number[],
  lo = 0,
  hi = points.length
): number[] {
  const samples: Array<{ ms: number; alt: number }> = [];
  let isSorted = true;
  for (let i = lo; i < hi; i += 1) {
    const p = points[i];
    if (!isNum(p.alt)) continue;
    const ms =
      timestampsMs !== undefined && i < timestampsMs.length
        ? timestampsMs[i]
        : Date.parse(p.t);
    if (!Number.isFinite(ms)) continue;
    if (samples.length > 0 && ms < samples[samples.length - 1].ms) {
      isSorted = false;
    }
    samples.push({ ms, alt: p.alt });
  }
  if (samples.length === 0) {
    // No usable timestamps: fall back to the raw altitudes so a track with
    // broken time still reports something rather than silently nothing.
    const raw: number[] = [];
    for (let i = lo; i < hi; i += 1) {
      const alt = points[i].alt;
      if (isNum(alt)) raw.push(alt);
    }
    return raw;
  }
  if (!isSorted) samples.sort((a, b) => a.ms - b.ms);

  const halfMs = ELEVATION_SMOOTHING_HALF_WINDOW_SECONDS * 1000;
  const out: number[] = [];
  let loIdx = 0;
  let hiIdx = 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const centre = samples[i].ms;
    while (hiIdx < samples.length && samples[hiIdx].ms <= centre + halfMs) {
      sum += samples[hiIdx].alt;
      hiIdx += 1;
    }
    while (samples[loIdx].ms < centre - halfMs) {
      sum -= samples[loIdx].alt;
      loIdx += 1;
    }
    out.push(sum / (hiIdx - loIdx));
  }
  return out;
}

/**
 * Cumulative positive and negative altitude change across a smoothed altitude
 * series.
 *
 * Summing every positive sample-to-sample delta counts GPS/barometer jitter as
 * climb: on a real Apple Watch walk that produced 34.7 m of "gain" against the
 * 13.1 m Apple Fitness reported for the same track, a 2.6x overstatement. The
 * noise is autocorrelated, so a per-sample threshold alone barely helps —
 * smoothing first is what removes it.
 *
 * So: smooth the series over a time window, then accumulate with hysteresis —
 * a move only counts once it has travelled ELEVATION_MIN_DELTA_METERS from the
 * last committed pivot, which stops an oscillation around one altitude from
 * being banked repeatedly. Calibrated against that Apple Fitness track: this
 * yields 13.0 m against Apple's 13.1 m.
 */
function elevationDeltasFromAltitudes(altitudes: readonly number[]): {
  gain: number | null;
  loss: number | null;
} {
  if (altitudes.length < 2) return { gain: null, loss: null };

  let gain = 0;
  let loss = 0;
  let pivot = altitudes[0];
  // +1 climbing, -1 descending, 0 undecided
  let direction = 0;

  for (let i = 1; i < altitudes.length; i += 1) {
    const delta = altitudes[i] - pivot;
    if (delta >= ELEVATION_MIN_DELTA_METERS && direction >= 0) {
      gain += delta;
      pivot = altitudes[i];
      direction = 1;
    } else if (-delta >= ELEVATION_MIN_DELTA_METERS && direction <= 0) {
      loss += -delta;
      pivot = altitudes[i];
      direction = -1;
    } else if (direction > 0 && -delta >= ELEVATION_MIN_DELTA_METERS) {
      loss += -delta;
      pivot = altitudes[i];
      direction = -1;
    } else if (direction < 0 && delta >= ELEVATION_MIN_DELTA_METERS) {
      gain += delta;
      pivot = altitudes[i];
      direction = 1;
    }
  }
  return { gain, loss };
}

interface PlannedLap {
  lap: LapWindow;
  valid: boolean;
  durationSeconds: number;
  gpsLo: number;
  gpsHi: number;
  hrLo: number;
  hrHi: number;
}

type LapWorkPlan =
  | { budgetExceeded: true }
  | {
      budgetExceeded: false;
      sortedGps: SortedTelemetryPoints;
      orderedHrSamples: readonly HrSample[];
      planned: readonly PlannedLap[];
    };

function planLapWork(
  laps: readonly LapWindow[],
  gpsPoints: readonly TelemetryGpsPoint[],
  hrSamples: readonly HrSample[]
): LapWorkPlan {
  const sortedGps = sortTelemetryPoints(gpsPoints);
  const pointTimestampsMs = sortedGps.timestampsMs;

  const timedHr: Array<{ sample: HrSample; ms: number }> = [];
  let hrSorted = true;
  for (const sample of hrSamples) {
    const ms = Date.parse(sample.t);
    if (!Number.isFinite(ms)) continue;
    if (timedHr.length > 0 && ms < timedHr[timedHr.length - 1].ms) {
      hrSorted = false;
    }
    timedHr.push({ sample, ms });
  }
  if (!hrSorted) timedHr.sort((a, b) => a.ms - b.ms);
  const hrTimestampsMs = timedHr.map((entry) => entry.ms);
  const orderedHrSamples = timedHr.map((entry) => entry.sample);

  const planned: PlannedLap[] = [];
  let totalSampleWork = 0;
  for (const lap of laps) {
    const startMs = Date.parse(lap.start_time);
    const endMs = Date.parse(lap.end_time);
    const valid = Number.isFinite(startMs) && Number.isFinite(endMs);
    const durationSeconds =
      valid && endMs > startMs ? Math.round((endMs - startMs) / 1000) : 0;

    if (!valid || endMs <= startMs) {
      planned.push({
        lap,
        valid,
        durationSeconds,
        gpsLo: 0,
        gpsHi: 0,
        hrLo: 0,
        hrHi: 0,
      });
      continue;
    }

    // Half-open [startMs, endMs) so a boundary point is counted once, by the
    // later lap, rather than inflating both laps around it.
    const gpsLo = lowerBound(pointTimestampsMs, startMs);
    const gpsHi = lowerBound(pointTimestampsMs, endMs);
    const hrLo = lowerBound(hrTimestampsMs, startMs);
    const hrHi = lowerBound(hrTimestampsMs, endMs);

    totalSampleWork += gpsHi - gpsLo + (hrHi - hrLo);
    if (totalSampleWork > MAX_LAP_SAMPLE_WORK) {
      return { budgetExceeded: true };
    }

    planned.push({
      lap,
      valid: true,
      durationSeconds,
      gpsLo,
      gpsHi,
      hrLo,
      hrHi,
    });
  }

  return {
    budgetExceeded: false,
    sortedGps,
    orderedHrSamples,
    planned,
  };
}

/**
 * Returns true when deriving per-lap aggregates for `laps` over `gpsPoints`
 * and `hrSamples` would exceed `MAX_LAP_SAMPLE_WORK` sample visits (CWE-400).
 *
 * Uses an O(1) upper-bound short-circuit for normal workouts and shares the
 * exact pre-sorted binary-search window count with `deriveLaps`, so validation
 * guards can reject over-budget payloads before mutating stored rows.
 */
export function lapSampleWorkExceedsBudget(
  laps: readonly LapWindow[],
  gpsPoints: readonly TelemetryGpsPoint[] = [],
  hrSamples: readonly HrSample[] = []
): boolean {
  if (!Array.isArray(laps) || laps.length === 0) return false;
  if (
    laps.length * (gpsPoints.length + hrSamples.length) <=
    MAX_LAP_SAMPLE_WORK
  ) {
    return false;
  }
  return planLapWork(laps, gpsPoints, hrSamples).budgetExceeded;
}

/**
 * Fills in each lap's aggregates from the workout's GPS and HR series.
 *
 * Laps with no samples in range still come back, carrying their duration and
 * nulls: a lap the device recorded is real even if telemetry is missing for it,
 * and dropping it would silently renumber the rest.
 *
 * Uses O(log N) binary search over pre-sorted timestamp arrays and enforces
 * `MAX_LAP_SAMPLE_WORK` across all laps, throwing `LapSampleWorkBudgetError`
 * before per-lap aggregation so adversarial overlapping lap windows cannot
 * trigger quadratic CPU work (CWE-400) or be confused with an empty lap list.
 */
export function deriveLaps(
  laps: readonly LapWindow[],
  gpsPoints: readonly TelemetryGpsPoint[] = [],
  hrSamples: readonly HrSample[] = []
): DerivedLap[] {
  if (!Array.isArray(laps) || laps.length === 0) return [];

  const plan = planLapWork(laps, gpsPoints, hrSamples);
  if (plan.budgetExceeded) {
    throw new LapSampleWorkBudgetError(MAX_LAP_SAMPLE_WORK);
  }
  const { sortedGps, orderedHrSamples, planned } = plan;
  const pointTimestampsMs = sortedGps.timestampsMs;

  const {
    original: originalPoints,
    enriched: enrichedPoints,
    forMovingTime: movingTimePoints,
  } = enrichTelemetryPoints(sortedGps);

  return planned
    .map(({ lap, valid, durationSeconds, gpsLo, gpsHi, hrLo, hrHi }) => {
      if (!valid) {
        return {
          ...lap,
          duration_seconds: 0,
          distance_meters: null,
          calories: null,
          avg_heart_rate: null,
          max_heart_rate: null,
          avg_speed_mps: null,
          max_speed_mps: null,
          avg_cadence: null,
          avg_power_watts: null,
          elevation_gain_meters: null,
          elevation_loss_meters: null,
          moving_time_seconds: null,
          avg_moving_speed_mps: null,
        };
      }

      // Heart rate comes from the dedicated series when present (indoor
      // workouts have HR but no GPS) and otherwise from the points themselves.
      let hrSum = 0;
      let hrCount = 0;
      let hrMax = -Infinity;
      if (hrHi > hrLo) {
        for (let i = hrLo; i < hrHi; i += 1) {
          const bpm = orderedHrSamples[i].bpm;
          if (isNum(bpm)) {
            hrSum += bpm;
            hrCount += 1;
            if (bpm > hrMax) hrMax = bpm;
          }
        }
      } else {
        for (let i = gpsLo; i < gpsHi; i += 1) {
          const bpm = enrichedPoints[i].hr;
          if (isNum(bpm)) {
            hrSum += bpm;
            hrCount += 1;
            if (bpm > hrMax) hrMax = bpm;
          }
        }
      }

      let speedSum = 0;
      let speedCount = 0;
      let speedMax = -Infinity;
      let cadSum = 0;
      let cadCount = 0;
      let powerSum = 0;
      let powerCount = 0;
      for (let i = gpsLo; i < gpsHi; i += 1) {
        const p = enrichedPoints[i];
        if (isNum(p.speed)) {
          speedSum += p.speed;
          speedCount += 1;
          if (p.speed > speedMax) speedMax = p.speed;
        }
        if (isNum(p.cad)) {
          cadSum += p.cad;
          cadCount += 1;
        }
        if (isNum(p.power)) {
          powerSum += p.power;
          powerCount += 1;
        }
      }

      const altitudes = smoothedAltitudes(
        enrichedPoints,
        pointTimestampsMs,
        gpsLo,
        gpsHi
      );
      const { gain, loss } = elevationDeltasFromAltitudes(altitudes);

      const avgHr = hrCount > 0 ? hrSum / hrCount : null;
      const maxHr = hrCount > 0 ? hrMax : null;

      return {
        ...lap,
        duration_seconds: durationSeconds,
        // Use un-enriched points so a synthetic GPS dist=0 on a lap boundary
        // point is never subtracted from a device cumulative distance counter.
        distance_meters: round(
          distanceOverSlice(originalPoints, pointTimestampsMs, gpsLo, gpsHi)
        ),
        calories: null,
        avg_heart_rate: avgHr === null ? null : Math.round(avgHr),
        max_heart_rate: maxHr === null ? null : Math.round(maxHr),
        avg_speed_mps: round(speedCount > 0 ? speedSum / speedCount : null, 3),
        max_speed_mps: round(speedCount > 0 ? speedMax : null, 3),
        avg_cadence: round(cadCount > 0 ? cadSum / cadCount : null, 1),
        avg_power_watts: round(
          powerCount > 0 ? powerSum / powerCount : null,
          1
        ),
        elevation_gain_meters: round(gain),
        elevation_loss_meters: round(loss),
        // HealthKit and Health Connect expose no per-lap moving/paused split,
        // so derive it from the samples in this lap's window.
        moving_time_seconds: movingTimeSeconds(
          movingTimePoints,
          STOP_SPEED_THRESHOLD_MPS,
          pointTimestampsMs,
          gpsLo,
          gpsHi
        ),
        avg_moving_speed_mps: movingSpeedMps(
          enrichedPoints,
          STOP_SPEED_THRESHOLD_MPS,
          gpsLo,
          gpsHi
        ),
      };
    })
    .sort((a, b) => a.lap_index - b.lap_index);
}

/**
 * Whole-workout telemetry derived from the series, used to fill any summary
 * field the device did not report itself. Client-supplied values win; this only
 * backfills gaps.
 */
export function deriveWorkoutTelemetry(
  gpsPoints: readonly TelemetryGpsPoint[] = [],
  hrSamples: readonly HrSample[] = []
): Record<string, number | null> {
  const {
    enriched: enrichedPoints,
    forMovingTime: movingTimePoints,
    timestampsMs,
  } = prepareTelemetryPoints(gpsPoints);

  const hrValues = hrSamples.length
    ? hrSamples.map((s) => s.bpm).filter(isNum)
    : enrichedPoints.map((p) => p.hr).filter(isNum);

  const speeds = enrichedPoints.map((p) => p.speed).filter(isNum);
  const cadences = enrichedPoints.map((p) => p.cad).filter(isNum);
  const powers = enrichedPoints.map((p) => p.power).filter(isNum);
  // Smoothed, not raw: min/max must describe the same series gain/loss is
  // measured on, or the workout reports a floor it never actually reached.
  // Raw min on a real Apple Watch walk was 6.9 m against Apple's 8.8 m, an
  // artefact of a single noisy sample.
  const altitudes = smoothedAltitudes(enrichedPoints, timestampsMs);
  const { gain, loss } = elevationDeltasFromAltitudes(altitudes);

  const avgHr = mean(hrValues);
  const maxHr = max(hrValues);

  const derived: Record<string, number | null> = {
    avg_heart_rate: avgHr === null ? null : Math.round(avgHr),
    max_heart_rate: maxHr === null ? null : Math.round(maxHr),
    avg_speed_mps: round(mean(speeds), 3),
    max_speed_mps: round(max(speeds), 3),
    avg_cadence: round(mean(cadences), 1),
    max_cadence: round(max(cadences), 1),
    avg_power_watts: round(mean(powers), 1),
    max_power_watts: round(max(powers), 1),
    elevation_gain_meters: round(gain),
    elevation_loss_meters: round(loss),
    min_elevation_meters: round(min(altitudes)),
    max_elevation_meters: round(max(altitudes)),
    // Same definition as deriveLaps, applied to the whole series. Only fills
    // the gap when the device reported neither (HealthKit does not); Strava
    // and Garmin send their own moving_time and win via the caller's merge.
    moving_time_seconds: movingTimeSeconds(
      movingTimePoints,
      STOP_SPEED_THRESHOLD_MPS,
      timestampsMs
    ),
    avg_moving_speed_mps: movingSpeedMps(
      enrichedPoints,
      STOP_SPEED_THRESHOLD_MPS
    ),
  };

  for (const key of Object.keys(derived)) {
    if (derived[key] === null) delete derived[key];
  }
  return derived;
}
