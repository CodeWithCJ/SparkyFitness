import { isWarmupSetType } from './dropSetCalculator.ts';
import {
  computeTimeInZones,
  type HrSample,
  type HrZoneBucket,
} from './heartRateZones.ts';

/**
 * Daily strain (#3776): how much work the day asked of the body, 0 to 100
 * against the person's own hardest days.
 *
 *   raw load = workout load (Edwards zone minutes, or the sets of a lifting
 *              session) + all-day heart rate in zone 2 and above, outside workouts
 *   score    = 100 x ln(1 + K x raw / anchor) / ln(1 + K), at most 100 (K = 4)
 *
 * The anchor is the person's own 95th-percentile day over the last 90 days,
 * never below `STRAIN_ANCHOR_FLOOR`, so a person who trains lightly does not
 * reach 100 by a walk. Until `STRAIN_MIN_HISTORY_DAYS` days with load exist,
 * `STRAIN_DEFAULT_ANCHOR` is used and the result is marked `learning`.
 *
 * Evidence (rated in the research report): zone minutes and session RPE x
 * minutes are the best-supported ways to total a day's load; counting heart
 * rate outside workouts has no validation (vendors only), so only zone 2 and
 * above counts and the breakdown shows it on its own line.
 */

/** Edwards units per session-RPE point and minute. An app convention, not a published constant: Edwards weights zones 1 to 5 while RPE runs 1 to 10. */
export const MUSCULAR_LOAD_PER_RPE_MINUTE = 0.5;
/** Effort assumed for a working set with no RPE or RIR (a hard set, as `isHardSet`). */
export const ASSUMED_SET_RPE = 8;
/** Longest gap one heart rate sample is credited for outside workouts. */
export const ALL_DAY_MAX_GAP_SECONDS = 300;
/** All-day heart rate counts from this zone up; zone 1 is ordinary daily life. */
export const ALL_DAY_MIN_ZONE = 2;
/** A strength entry longer than this counts as this long (a forgotten stop), as `sessionLoad` does for other workouts. */
export const MUSCULAR_MAX_MINUTES = 600;
/**
 * All-day heart rate can add at most this share of the person's anchor. Its
 * history is not part of the anchor (which is built from workout days), so
 * without a cap a day of brisk walking could score as high as a hard workout
 * for someone who rarely trains.
 */
export const STRAIN_ALL_DAY_MAX_SHARE = 0.15;
/**
 * Bend of the score curve. It depends only on how the day compares with the
 * anchor, so a day at a quarter of your hardest scores about 43, half about 68
 * and your hardest 100: gains still get harder toward the top, but an ordinary
 * day is not read as "hard". (The plain ln(1 + raw) / ln(1 + anchor) put half
 * your hardest day at about 89.)
 */
export const STRAIN_CURVE_K = 4;
export const STRAIN_ANCHOR_FLOOR = 100;
export const STRAIN_DEFAULT_ANCHOR = 250;
export const STRAIN_MIN_HISTORY_DAYS = 14;
export const STRAIN_ANCHOR_PERCENTILE = 0.95;
export const STRAIN_HISTORY_DAYS = 90;

export interface StrengthSetInput {
  set_type?: string | null;
  reps?: number | null;
  duration?: number | null;
  rpe?: number | null;
  rir?: number | null;
}

/** How a session's effort was known. */
export type EffortSource = 'recorded' | 'assumed';

export interface MuscularLoad {
  /** Edwards-scale load points. */
  load: number;
  /** Mean RPE of the working sets (recorded ones, else the assumed value). */
  effort: number;
  effortSource: EffortSource;
  workingSets: number;
}

/** One set's effort on the RPE scale: reps in reserve wins, then RPE; null with neither. */
export function setEffortRpe(set: StrengthSetInput): number | null {
  const rir = set.rir == null ? NaN : Number(set.rir);
  if (Number.isFinite(rir) && rir >= 0 && rir <= 10) return 10 - rir;
  const rpe = set.rpe == null ? NaN : Number(set.rpe);
  if (Number.isFinite(rpe) && rpe >= 1 && rpe <= 10) return rpe;
  return null;
}

function isWorkingSet(set: StrengthSetInput): boolean {
  if (isWarmupSetType(set.set_type)) return false;
  return (Number(set.reps) || 0) > 0 || (Number(set.duration) || 0) > 0;
}

/**
 * Load of one strength entry: session RPE (Foster) x minutes x 0.5. Session RPE
 * is the mean effort of the working sets; sets without a recorded effort count
 * as `ASSUMED_SET_RPE`, and `effortSource` says whether any effort was recorded.
 * Null with no working sets, so the caller keeps its own fallback.
 */
export function muscularLoad(
  sets: readonly StrengthSetInput[] | null | undefined,
  durationMinutes: number
): MuscularLoad | null {
  const working = (sets ?? []).filter(isWorkingSet);
  if (working.length === 0 || !(durationMinutes > 0)) return null;
  const recorded = working
    .map(setEffortRpe)
    .filter((effort): effort is number => effort !== null);
  const effort =
    recorded.length > 0
      ? recorded.reduce((sum, value) => sum + value, 0) / recorded.length
      : ASSUMED_SET_RPE;
  const minutes = Math.min(durationMinutes, MUSCULAR_MAX_MINUTES);
  return {
    load: effort * minutes * MUSCULAR_LOAD_PER_RPE_MINUTE,
    effort,
    effortSource: recorded.length > 0 ? 'recorded' : 'assumed',
    workingSets: working.length,
  };
}

export interface TimeWindow {
  startMs: number;
  endMs: number;
}

/**
 * Edwards load of the heart rate recorded outside workouts: samples inside a
 * workout window are dropped (the workout already counts them), and only zone 2
 * and above is weighted. Minutes in a zone are credited as for a workout.
 */
export function allDayHeartRateLoad(
  samples: readonly HrSample[],
  floors: readonly number[],
  workoutWindows: readonly TimeWindow[] = []
): number {
  const outside = samples.filter((sample) => {
    const ms = Date.parse(sample.t);
    return (
      Number.isFinite(ms) &&
      !workoutWindows.some((w) => ms >= w.startMs && ms <= w.endMs)
    );
  });
  const buckets: HrZoneBucket[] = computeTimeInZones(
    outside,
    floors,
    ALL_DAY_MAX_GAP_SECONDS
  );
  return buckets
    .filter((bucket) => bucket.zone_index >= ALL_DAY_MIN_ZONE)
    .reduce(
      (sum, bucket) => sum + (bucket.seconds_in_zone / 60) * bucket.zone_index,
      0
    );
}

/** The person's own hardest-day load: the 95th percentile of days with any load, at least the floor. */
export function strainAnchor(dayLoads: readonly number[]): {
  anchor: number;
  learning: boolean;
} {
  const loads = dayLoads
    .filter((load) => Number.isFinite(load) && load > 0)
    .sort((a, b) => a - b);
  if (loads.length < STRAIN_MIN_HISTORY_DAYS) {
    return { anchor: STRAIN_DEFAULT_ANCHOR, learning: true };
  }
  const position = (loads.length - 1) * STRAIN_ANCHOR_PERCENTILE;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const low = loads[lower] ?? 0;
  const high = loads[upper] ?? low;
  const value = low + (high - low) * (position - lower);
  return { anchor: Math.max(STRAIN_ANCHOR_FLOOR, value), learning: false };
}

/** 0 to 100: gains get harder toward the top, so an easy day is not squeezed to nothing. */
export function strainScore(rawLoad: number, anchor: number): number {
  if (!(rawLoad > 0) || !(anchor > 0)) return 0;
  const score =
    (100 * Math.log(1 + (STRAIN_CURVE_K * rawLoad) / anchor)) /
    Math.log(1 + STRAIN_CURVE_K);
  return Math.min(100, Math.round(score));
}

export type StrainLevel = 'rest' | 'light' | 'moderate' | 'hard' | 'veryHard';

/** Wording bands on the 0 to 100 scale. Descriptive only, never a target. */
export function strainLevel(score: number): StrainLevel {
  if (score < 10) return 'rest';
  if (score < 40) return 'light';
  if (score < 70) return 'moderate';
  if (score < 90) return 'hard';
  return 'veryHard';
}

export interface DayStrainInput {
  /** Edwards load of the day's workouts (zone method, or the muscular part for lifting). */
  workoutLoad: number;
  /** Strength share of `workoutLoad`, for the breakdown. */
  muscularLoad: number;
  /** Heart rate outside workouts, from `allDayHeartRateLoad`. */
  allDayLoad: number;
  /** Raw load of each recent day, for the personal anchor (today excluded). */
  history: readonly number[];
  /** Whether any workout or heart rate data existed, so rest is told apart from no data. */
  hasData: boolean;
  /** Whether any strength effort was assumed rather than recorded. */
  effortAssumed?: boolean;
}

export interface DayStrain {
  score: number | null;
  level: StrainLevel | 'noData';
  status: 'ok' | 'learning' | 'noData';
  raw: number;
  anchor: number;
  /** Edwards points by part, rounded. */
  components: { cardio: number; muscular: number; allDay: number };
  effortAssumed: boolean;
}

export function computeDayStrain(input: DayStrainInput): DayStrain {
  const cardio = Math.max(0, input.workoutLoad - input.muscularLoad);
  const { anchor, learning } = strainAnchor(input.history);
  const allDay = Math.min(
    Math.max(0, input.allDayLoad),
    anchor * STRAIN_ALL_DAY_MAX_SHARE
  );
  const raw = Math.max(0, input.workoutLoad) + allDay;
  const components = {
    cardio: Math.round(cardio),
    muscular: Math.round(input.muscularLoad),
    allDay: Math.round(allDay),
  };
  if (!input.hasData) {
    return {
      score: null,
      level: 'noData',
      status: 'noData',
      raw: 0,
      anchor,
      components,
      effortAssumed: false,
    };
  }
  const score = strainScore(raw, anchor);
  return {
    score,
    level: strainLevel(score),
    status: learning ? 'learning' : 'ok',
    raw: Math.round(raw),
    anchor: Math.round(anchor),
    components,
    effortAssumed: input.effortAssumed ?? false,
  };
}
