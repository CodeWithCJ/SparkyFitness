/**
 * A race pacing plan: when to be where to finish on a goal time, and how a
 * runner stands against it while racing. The race screens draw the splits and
 * the phone's recorder follows the same plan, so both always agree.
 */
import type { RoutePoint } from '../schemas/api/Route.api.zod.ts';
import { gradeCostFactor } from './activityEffort.ts';
import { haversineMeters } from './routeGeometry.ts';

export const RACE_PACING_STRATEGIES = ['even', 'faster_finish'] as const;
export type RacePacingStrategy = (typeof RACE_PACING_STRATEGIES)[number];

/** Goal paces outside this are a typing slip, not a plan. Seconds per km. */
const FASTEST_SECONDS_PER_KM = 100;
const SLOWEST_SECONDS_PER_KM = 1800;

/**
 * How much of a hill's extra energy cost the plan slows down for. At 1 the
 * effort is perfectly even, but a 4% climb then asks for 24% slower and the
 * descent for a sprint, which nobody races. Half is a compromise, not a
 * measured value.
 */
export const HILL_PACE_SHARE = 0.5;

/** `faster_finish` starts this share slower than average and ends as much faster. */
const FINISH_RAMP = 0.02;

/** The plan is worked out over stretches of about this length. */
const STEP_METERS = 100;
const MAX_STEPS = 500;

/** A course may differ this much in length from the race before it is ignored. */
const MAX_COURSE_MISMATCH = 0.1;
/** This share of a course's points must carry a height. */
const MIN_HEIGHT_COVERAGE = 0.8;

/** Whether a course is close enough in length to be this race's. */
export const raceCourseFits = (
  courseMeters: number,
  raceMeters: number
): boolean => Math.abs(courseMeters / raceMeters - 1) <= MAX_COURSE_MISMATCH;

/** Whether a course shaped the plan, or why it could not. */
export type RaceCourseUse =
  'none' | 'used' | 'no_elevation' | 'distance_mismatch';

export interface RacePacePlan {
  distanceMeters: number;
  goalSeconds: number;
  /** One kilometre or one mile. */
  splitMeters: number;
  /** Race time at equally spaced points, from 0 at the start to the goal. */
  timeline: number[];
  course: RaceCourseUse;
}

export interface RacePaceSplit {
  startMeters: number;
  endMeters: number;
  /** Time this split should take. */
  seconds: number;
  secondsPerKm: number;
  /** Race time at the end of the split. */
  totalSeconds: number;
}

/** Grade of each of `steps` equal stretches of the course, or why not. */
function courseGrades(
  points: readonly RoutePoint[],
  distanceMeters: number,
  steps: number
): number[] | 'no_elevation' | 'distance_mismatch' {
  const known: { at: number; height: number }[] = [];
  let length = 0;
  points.forEach((point, i) => {
    const previous = points[i - 1];
    if (previous) length += haversineMeters(previous, point);
    if (point.alt !== undefined) known.push({ at: length, height: point.alt });
  });
  if (!raceCourseFits(length, distanceMeters)) {
    return 'distance_mismatch';
  }
  if (known.length < 2 || known.length < points.length * MIN_HEIGHT_COVERAGE) {
    return 'no_elevation';
  }

  // The course is stretched to the race's own length, so both end together.
  const heights: number[] = [];
  let next = 0;
  for (let i = 0; i <= steps; i++) {
    const at = (i / steps) * length;
    while (next < known.length && known[next]!.at < at) next++;
    const after = known[next] ?? known[known.length - 1]!;
    const before = known[next - 1] ?? after;
    const span = after.at - before.at;
    heights.push(
      span > 0
        ? before.height +
            ((after.height - before.height) * (at - before.at)) / span
        : after.height
    );
  }
  // Recorded heights jitter by a metre or two; averaging neighbours calms them.
  const smooth = heights.map((height, i) => {
    const near = [heights[i - 1] ?? height, height, heights[i + 1] ?? height];
    return near.reduce((sum, value) => sum + value, 0) / near.length;
  });
  const stepMeters = distanceMeters / steps;
  return smooth.slice(1).map((height, i) => (height - smooth[i]!) / stepMeters);
}

/** Null when the goal and distance do not make a pace someone could run. */
export function buildRacePacePlan(options: {
  distanceMeters: number | null | undefined;
  goalSeconds: number | null | undefined;
  splitMeters: number;
  strategy?: RacePacingStrategy | null;
  /** The course, for hills. Absent, the plan is for a flat race. */
  course?: readonly RoutePoint[] | null;
}): RacePacePlan | null {
  const { distanceMeters, goalSeconds, splitMeters } = options;
  if (!distanceMeters || !goalSeconds || !(splitMeters > 0)) return null;
  const pace = goalSeconds / (distanceMeters / 1000);
  if (!(pace >= FASTEST_SECONDS_PER_KM && pace <= SLOWEST_SECONDS_PER_KM)) {
    return null;
  }
  const steps = Math.min(
    MAX_STEPS,
    Math.max(1, Math.ceil(distanceMeters / STEP_METERS))
  );
  const grades = options.course
    ? courseGrades(options.course, distanceMeters, steps)
    : null;

  // How long each stretch takes relative to the others.
  const weights = Array.from({ length: steps }, (_, i) => {
    const middle = (i + 0.5) / steps;
    const ramp =
      options.strategy === 'faster_finish'
        ? 1 + FINISH_RAMP * (1 - 2 * middle)
        : 1;
    const hill = Array.isArray(grades)
      ? 1 + HILL_PACE_SHARE * (gradeCostFactor(grades[i]!) - 1)
      : 1;
    return ramp * hill;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let passed = 0;
  const timeline = [
    0,
    ...weights.map((weight) => {
      passed += weight;
      return Math.round((goalSeconds * passed * 10) / total) / 10;
    }),
  ];
  return {
    distanceMeters,
    goalSeconds,
    splitMeters,
    timeline,
    course: grades === null ? 'none' : Array.isArray(grades) ? 'used' : grades,
  };
}

/** Race time the plan has for a point of the course. */
export function racePlanSecondsAt(plan: RacePacePlan, meters: number): number {
  const steps = plan.timeline.length - 1;
  const at = Math.min(1, Math.max(0, meters / plan.distanceMeters)) * steps;
  const index = Math.min(steps - 1, Math.floor(at));
  const from = plan.timeline[index]!;
  return from + (plan.timeline[index + 1]! - from) * (at - index);
}

function splitAt(plan: RacePacePlan, index: number): RacePaceSplit {
  const startMeters = index * plan.splitMeters;
  const endMeters = Math.min(
    plan.distanceMeters,
    startMeters + plan.splitMeters
  );
  const totalSeconds = racePlanSecondsAt(plan, endMeters);
  const seconds = totalSeconds - racePlanSecondsAt(plan, startMeters);
  return {
    startMeters,
    endMeters,
    seconds,
    secondsPerKm: seconds / ((endMeters - startMeters) / 1000),
    totalSeconds,
  };
}

/** Splits in the plan. A last piece under a metre is rounding, not a split. */
const splitCount = (plan: RacePacePlan): number =>
  Math.max(1, Math.ceil((plan.distanceMeters - 1) / plan.splitMeters));

/** Every kilometre or mile of the plan; the last one can be shorter. */
export const racePaceSplits = (plan: RacePacePlan): RacePaceSplit[] =>
  Array.from({ length: splitCount(plan) }, (_, i) => splitAt(plan, i));

/**
 * Where the runner said they passed a course marker. GPS usually reads long
 * over a race, so without this a runner on pace looks further ahead each mile.
 */
export interface RaceMarkerFix {
  /** What GPS had measured at the marker. */
  recordedMeters: number;
  /** Where the marker stands on the course. */
  courseMeters: number;
}

/** GPS is only trusted to be this wrong going forward from a marker. */
const MAX_GPS_ERROR = 0.03;

/** Place on the course for a GPS distance, corrected at the last marker. */
export function raceCourseMeters(
  recordedMeters: number,
  marker?: RaceMarkerFix | null
): number {
  if (!marker || !(marker.recordedMeters > 0)) return recordedMeters;
  const scale = Math.min(
    1 + MAX_GPS_ERROR,
    Math.max(1 - MAX_GPS_ERROR, marker.courseMeters / marker.recordedMeters)
  );
  return marker.courseMeters + (recordedMeters - marker.recordedMeters) * scale;
}

/**
 * The course marker the runner could be standing at, or null when none is
 * close enough to be sure which one is meant, or it was already used.
 */
export function nearestRaceMarker(
  plan: RacePacePlan,
  courseMeters: number,
  marker?: RaceMarkerFix | null
): number | null {
  const meters = Math.round(courseMeters / plan.splitMeters) * plan.splitMeters;
  if (meters <= 0 || meters >= plan.distanceMeters) return null;
  if (marker && meters <= marker.courseMeters) return null;
  const since = meters - (marker?.courseMeters ?? 0);
  const tolerance = Math.min(
    plan.splitMeters * 0.4,
    Math.max(80, since * 0.04)
  );
  return Math.abs(meters - courseMeters) <= tolerance ? meters : null;
}

/** A projection from less than this much of the race is mostly noise. */
const PROJECTION_MIN_SHARE = 0.1;
const PROJECTION_MIN_METERS = 1000;
/** Closer to the plan than this counts as on pace. */
export const ON_PACE_SECONDS = 5;

export interface RacePacerStatus {
  /** Seconds in hand; negative when behind. */
  aheadSeconds: number;
  state: 'ahead' | 'behind' | 'on_pace';
  /** The plan's pace for the split being run. */
  targetSecondsPerKm: number;
  /** Finish time at this rate, or null too early in the race to say. */
  projectedSeconds: number | null;
}

export function racePacerStatus(
  plan: RacePacePlan,
  courseMeters: number,
  raceSeconds: number
): RacePacerStatus {
  const planned = racePlanSecondsAt(plan, courseMeters);
  const aheadSeconds = Math.round(planned - raceSeconds);
  const index = Math.min(
    splitCount(plan) - 1,
    Math.max(0, Math.floor(courseMeters / plan.splitMeters))
  );
  const early =
    courseMeters <
    Math.max(PROJECTION_MIN_METERS, plan.distanceMeters * PROJECTION_MIN_SHARE);
  return {
    aheadSeconds,
    state:
      Math.abs(aheadSeconds) < ON_PACE_SECONDS
        ? 'on_pace'
        : aheadSeconds > 0
          ? 'ahead'
          : 'behind',
    targetSecondsPerKm: splitAt(plan, index).secondsPerKm,
    projectedSeconds: early
      ? null
      : Math.round((plan.goalSeconds * raceSeconds) / planned),
  };
}
