import type { ActivityStreamPoint } from './activityStreams.ts';

/**
 * Effort measures read from a workout's activity streams: grade-adjusted pace
 * (the flat-ground equivalent of a pace on a hill) and heart-rate drift (how
 * far heart rate crept up against pace or power over a steady session).
 */

/** Grades steeper than this are taken as this; beyond it GPS height is mostly noise. */
const MAX_GRADE = 0.25;
/** A point's grade is measured over this much distance, centred on it. */
const GRADE_WINDOW_METERS = 100;
/** Less climb-and-run than this around a point and its grade is unknown. */
const MIN_GRADE_SPAN_METERS = 20;
/** Drift needs at least this much steady data to mean anything. */
const MIN_DRIFT_SECONDS = 20 * 60;

/**
 * Energy cost of running at a grade relative to the flat (1 on the flat, more
 * uphill, less on a gentle descent, more again on a steep one), from Minetti
 * et al. (2002), "Energy cost of walking and running at extreme uphill and
 * downhill slopes". `grade` is rise over run (0.1 is 10 %).
 */
export function gradeCostFactor(grade: number): number {
  const i = Math.max(-MAX_GRADE, Math.min(MAX_GRADE, grade));
  const cost =
    155.4 * i ** 5 -
    30.4 * i ** 4 -
    43.3 * i ** 3 +
    46.3 * i ** 2 +
    19.5 * i +
    3.6;
  return cost / 3.6;
}

/**
 * Each point's grade, rise over run across about `GRADE_WINDOW_METERS` of
 * distance centred on it, which smooths the metre-or-two jitter in GPS and
 * barometric height. Null where the point has no height or distance, or too
 * little track around it; a stop's empty point splits the track.
 */
export function activityStreamGrades(
  points: readonly ActivityStreamPoint[]
): (number | null)[] {
  const grades: (number | null)[] = points.map(() => null);
  // Runs of points with both height and distance, split at stops.
  let runStart = 0;
  for (let i = 0; i <= points.length; i++) {
    const point = points[i];
    const usable =
      point != null && point.elevation != null && point.distanceMeters != null;
    if (usable) continue;
    gradeRun(points, runStart, i, grades);
    runStart = i + 1;
  }
  return grades;
}

function gradeRun(
  points: readonly ActivityStreamPoint[],
  from: number,
  to: number,
  grades: (number | null)[]
): void {
  const half = GRADE_WINDOW_METERS / 2;
  const meters = (i: number) =>
    (points[i] as ActivityStreamPoint).distanceMeters as number;
  const height = (i: number) =>
    (points[i] as ActivityStreamPoint).elevation as number;
  let lo = from;
  let hi = from;
  for (let i = from; i < to; i++) {
    while (lo < i && meters(i) - meters(lo + 1) >= half) lo++;
    if (hi < i) hi = i;
    while (hi + 1 < to && meters(hi) - meters(i) < half) hi++;
    const run = meters(hi) - meters(lo);
    if (run >= MIN_GRADE_SPAN_METERS) {
      grades[i] = (height(hi) - height(lo)) / run;
    }
  }
}

/**
 * Speed on the flat that would take the same effort as each point's speed on
 * its grade (metres per second), or null where speed or grade is unknown.
 */
export function gradeAdjustedSpeeds(
  points: readonly ActivityStreamPoint[]
): (number | null)[] {
  const grades = activityStreamGrades(points);
  return points.map((point, i) => {
    const grade = grades[i];
    return point.speed != null && grade != null
      ? point.speed * gradeCostFactor(grade)
      : null;
  });
}

/**
 * A stop's separator point: no reading at all. The stream builder inserts one
 * wherever the recording paused, so an interval that touches it is not moving
 * time. Chart buckets can be far wider than a minute without being a stop, so
 * the separator, not the interval length, marks the stops.
 */
function isStopPoint(point: ActivityStreamPoint): boolean {
  return (
    point.speed == null &&
    point.heartRate == null &&
    point.elevation == null &&
    point.cadence == null &&
    point.power == null
  );
}

/** Seconds from the point before `i` to point `i`, or null across a stop. */
function movingStep(
  points: readonly ActivityStreamPoint[],
  i: number
): number | null {
  const point = points[i] as ActivityStreamPoint;
  const before = points[i - 1] as ActivityStreamPoint;
  const step = point.elapsedSeconds - before.elapsedSeconds;
  if (!(step > 0) || isStopPoint(before) || isStopPoint(point)) return null;
  return step;
}

/**
 * Time-weighted mean of a reading over moving time: each point counts for the
 * seconds since the one before it, as long as that is not across a stop.
 */
function timeWeighted(
  points: readonly ActivityStreamPoint[],
  read: (point: ActivityStreamPoint) => number | null,
  from = 0,
  to = points.length
): { mean: number; seconds: number } | null {
  let sum = 0;
  let seconds = 0;
  for (let i = Math.max(1, from); i < to; i++) {
    const value = read(points[i] as ActivityStreamPoint);
    if (value == null) continue;
    const step = movingStep(points, i);
    if (step == null) continue;
    sum += value * step;
    seconds += step;
  }
  return seconds > 0 ? { mean: sum / seconds, seconds } : null;
}

/**
 * Seconds of recording the qualifying points cover: each unbroken stretch of
 * them counts from its first raw sample to its last (a bucket's own span when
 * averaged, narrowed to its samples with a heart rate), so a stop or a point
 * that does not qualify ends a stretch.
 */
function recordedSeconds(
  points: readonly ActivityStreamPoint[],
  qualifies: (point: ActivityStreamPoint) => boolean
): number {
  let total = 0;
  let from: number | null = null;
  let to = 0;
  for (const point of points) {
    if (!qualifies(point) || isStopPoint(point)) {
      if (from != null) total += to - from;
      from = null;
      continue;
    }
    if (from == null) {
      from =
        point.heartRateSpanStart ?? point.spanStart ?? point.elapsedSeconds;
    }
    to = point.heartRateSpanEnd ?? point.spanEnd ?? point.elapsedSeconds;
  }
  return from != null ? total + (to - from) : total;
}

/**
 * The session's grade-adjusted speed over its moving time (metres per second),
 * or null when the points carry no grade-adjusted speed.
 */
export function averageGradeAdjustedSpeed(
  points: readonly ActivityStreamPoint[]
): number | null {
  const result = timeWeighted(points, (point) => point.gradeAdjustedSpeed);
  return result && result.mean > 0 ? result.mean : null;
}

export interface HeartRateDrift {
  /**
   * How much the output each heartbeat buys fell from the first half of the
   * moving time to the second, in percent. Positive is drift: the same pace
   * or power cost more heart rate later on. Under about 5 % on a steady
   * session is the usual sign of good aerobic endurance.
   */
  percent: number;
  firstHalf: { output: number; heartRate: number };
  secondHalf: { output: number; heartRate: number };
}

export interface HeartRateDriftOptions {
  /**
   * Leave out stretches slower than this share of the session's median
   * output (0.75: under three quarters of the usual pace), so a walking
   * warm-up, cool-down or walk break does not count as drift. 0 keeps all.
   */
  minShareOfMedian?: number;
}

/**
 * Heart-rate drift (aerobic decoupling) between the first and second half of
 * a session's moving time. `output` reads the effort each point delivered:
 * speed (grade-adjusted on foot) or power. Null when the session has less
 * than 20 minutes with both readings, so a short or patchy track gets no
 * figure rather than a noisy one. Meant for steady sessions; intervals drift
 * by design.
 */
export function heartRateDrift(
  points: readonly ActivityStreamPoint[],
  output: (point: ActivityStreamPoint) => number | null,
  { minShareOfMedian = 0 }: HeartRateDriftOptions = {}
): HeartRateDrift | null {
  const outputs = points
    .map((point) => (point.heartRate != null ? output(point) : null))
    .filter((value): value is number => value != null && value > 0)
    .sort((a, b) => a - b);
  const median = outputs[Math.floor(outputs.length / 2)] ?? 0;
  const floor = median * minShareOfMedian;
  const both = (point: ActivityStreamPoint) => {
    const value = output(point);
    return value != null &&
      value > 0 &&
      value >= floor &&
      point.heartRate != null
      ? 1
      : null;
  };
  const total = timeWeighted(points, both);
  // The recorded span of the qualifying stretches, from each stretch's first
  // to last raw sample: averaged buckets are timestamped at their centres, so
  // the gaps between those would undercount it.
  if (
    !total ||
    recordedSeconds(points, (point) => both(point) != null) < MIN_DRIFT_SECONDS
  ) {
    return null;
  }

  // Split where half of the shared moving time has passed.
  let elapsed = 0;
  let split = points.length;
  for (let i = 1; i < points.length; i++) {
    const step = movingStep(points, i);
    if (step == null || both(points[i] as ActivityStreamPoint) == null) {
      continue;
    }
    elapsed += step;
    if (elapsed >= total.seconds / 2) {
      split = i + 1;
      break;
    }
  }

  const half = (from: number, to: number) => {
    const keep = (read: (point: ActivityStreamPoint) => number | null) =>
      timeWeighted(
        points,
        (point) => (both(point) == null ? null : read(point)),
        from,
        to
      );
    const out = keep(output);
    const heart = keep((point) => point.heartRate);
    return out && heart && heart.mean > 0
      ? { output: out.mean, heartRate: heart.mean }
      : null;
  };
  const firstHalf = half(0, split);
  const secondHalf = half(split, points.length);
  if (!firstHalf || !secondHalf) return null;
  const first = firstHalf.output / firstHalf.heartRate;
  const second = secondHalf.output / secondHalf.heartRate;
  return {
    percent: ((first - second) / first) * 100,
    firstHalf,
    secondHalf,
  };
}
