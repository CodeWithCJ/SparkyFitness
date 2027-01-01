import { isWarmupSetType } from './dropSetCalculator.ts';
import {
  computeTimeInZones,
  heartRateZoneFor,
  type HrSample,
  type HrZoneBucket,
} from './heartRateZones.ts';

/**
 * Daily strain (#3776): how much work the day asked of the body, 0 to 100
 * against the person's own hardest days.
 *
 *   raw load = workout load (Edwards zone minutes, or the sets of a lifting
 *              session) + all-day activity outside workouts: each minute is
 *              the larger of its heart rate in zone 2 and above and brisk
 *              walking (at least 100 steps a minute, counted as zone 2)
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
 * All-day heart rate (beyond what walking already counts) can add at most this
 * share of the person's anchor. Its history is not part of the anchor, so
 * without a cap a day of raised heart rate could score as high as a hard
 * workout for someone who rarely trains. Walking is not capped: each past
 * day's walking is in the anchor history, so a big walking day is judged
 * against the person's own walking days.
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
      !workoutWindows.some((w) => ms >= w.startMs && ms < w.endMs)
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

/**
 * Walking cadence from which a minute counts as moderate effort. 100 steps a
 * minute is the cadence most studies put at moderate intensity (about 3 METs)
 * for adults (Tudor-Locke et al., CADENCE-Adults, 2019).
 */
export const BRISK_WALK_STEPS_PER_MINUTE = 100;
/** A brisk walking minute counts as this zone, the bottom of moderate effort. */
export const BRISK_WALK_ZONE = ALL_DAY_MIN_ZONE;
/**
 * Slower walking, below brisk cadence, counts like Edwards zone 1: up to one
 * point a minute, scaled by cadence (one point per 100 steps). Garmin and
 * Apple Health give steps in 15-minute blocks, whose average hides the pauses
 * of a real walk, so the floor is low: 40 a minute is 600 steps in a block,
 * more than moving about the house. This is an app convention, not a
 * published threshold.
 */
export const LIGHT_WALK_STEPS_PER_MINUTE = 40;

/** Steps counted over the interval starting at `t` and lasting `seconds`. */
export interface StepsIntervalSample {
  t: string;
  steps: number;
  seconds: number;
}

export interface AllDayActivityLoad {
  /** Edwards points: per minute, the larger of the heart rate and walking credit. */
  load: number;
  /** The walking share of `load`: each minute's walking credit. */
  walkingLoad: number;
  /** The rest of `load`: what heart rate added above walking in each minute. */
  heartRateLoad: number;
  /** Minutes at brisk walking cadence outside workouts. */
  briskWalkingMinutes: number;
  /** Minutes of slower walking outside workouts. */
  lightWalkingMinutes: number;
}

const MINUTE_MS = 60_000;
const CADENCE_EPSILON = 1e-9;

function insideWindow(ms: number, windows: readonly TimeWindow[]): boolean {
  return windows.some((w) => ms >= w.startMs && ms < w.endMs);
}

/** The parts of [startMs, endMs) that lie outside every window. */
function outsideWindows(
  startMs: number,
  endMs: number,
  windows: readonly TimeWindow[]
): Array<[number, number]> {
  let parts: Array<[number, number]> = [[startMs, endMs]];
  for (const w of windows) {
    // A window that does not run forward (a bad duration) takes nothing out.
    if (!(w.endMs > w.startMs)) continue;
    const next: Array<[number, number]> = [];
    for (const [a, b] of parts) {
      if (w.endMs <= a || w.startMs >= b) {
        next.push([a, b]);
        continue;
      }
      if (w.startMs > a) next.push([a, w.startMs]);
      if (w.endMs < b) next.push([w.endMs, b]);
    }
    parts = next;
  }
  return parts;
}

/** Steps of the intervals that fall outside every window, shared by time. */
export function stepsOutsideWindows(
  steps: readonly StepsIntervalSample[],
  windows: readonly TimeWindow[]
): number {
  let total = 0;
  for (const sample of steps) {
    const startMs = Date.parse(sample.t);
    const seconds = Number(sample.seconds);
    const count = Number(sample.steps);
    if (!Number.isFinite(startMs) || !(seconds > 0) || !(count > 0)) continue;
    const endMs = startMs + seconds * 1000;
    const overlapping = windows.filter(
      (w) => w.endMs > startMs && w.startMs < endMs
    );
    const outsideMs = outsideWindows(startMs, endMs, overlapping).reduce(
      (sum, [from, to]) => sum + (to - from),
      0
    );
    total += count * (outsideMs / (endMs - startMs));
  }
  return total;
}

/** Adds `weight` per minute for the part of [startMs, endMs) in each minute, keeping each minute's largest. */
function creditSpan(
  byMinute: Map<number, number>,
  startMs: number,
  endMs: number,
  weight: number
): void {
  let cursor = startMs;
  while (cursor < endMs) {
    const minute = Math.floor(cursor / MINUTE_MS);
    const minuteEnd = (minute + 1) * MINUTE_MS;
    const sliceEnd = Math.min(endMs, minuteEnd);
    const credit = ((sliceEnd - cursor) / MINUTE_MS) * weight;
    byMinute.set(minute, (byMinute.get(minute) ?? 0) + credit);
    cursor = sliceEnd;
  }
}

/**
 * All-day load outside workouts from heart rate and steps together. Heart rate
 * is credited as `allDayHeartRateLoad` does (zone 2 and up, 5 minute gap cap);
 * an interval walked at `BRISK_WALK_STEPS_PER_MINUTE` or faster is credited as
 * zone 2 for its length. Each minute then counts the larger of the two, never
 * both, so a walk the watch also saw in heart rate is not counted twice. With
 * no steps the result equals `allDayHeartRateLoad`, up to rounding.
 */
export function allDayActivityLoad(
  heartRate: readonly HrSample[],
  steps: readonly StepsIntervalSample[],
  floors: readonly number[],
  workoutWindows: readonly TimeWindow[] = []
): AllDayActivityLoad {
  const heartByMinute = new Map<number, number>();
  const ordered = heartRate
    .map((sample) => ({ ms: Date.parse(sample.t), bpm: sample.bpm }))
    .filter(
      (sample) =>
        Number.isFinite(sample.ms) &&
        Number.isFinite(sample.bpm) &&
        !insideWindow(sample.ms, workoutWindows)
    )
    .sort((a, b) => a.ms - b.ms);
  const zonesUsable =
    floors.length === 5 &&
    floors.every((floor) => Number.isFinite(floor) && floor > 0);
  if (zonesUsable) {
    for (let i = 0; i < ordered.length - 1; i += 1) {
      const current = ordered[i];
      const next = ordered[i + 1];
      if (!current || !next || next.ms <= current.ms) continue;
      const zone = heartRateZoneFor(current.bpm, floors);
      if (zone < ALL_DAY_MIN_ZONE) continue;
      const end = Math.min(
        next.ms,
        current.ms + ALL_DAY_MAX_GAP_SECONDS * 1000
      );
      creditSpan(heartByMinute, current.ms, end, zone);
    }
  }

  const walkByMinute = new Map<number, number>();
  const lightByMinute = new Map<number, number>();
  // Fraction of each minute covered by slower walking, to total its duration.
  const lightSeconds = new Map<number, number>();
  const briskSeconds = new Map<number, number>();
  for (const sample of steps) {
    const startMs = Date.parse(sample.t);
    const seconds = Number(sample.seconds);
    const count = Number(sample.steps);
    if (!Number.isFinite(startMs) || !(seconds > 0) || !(count > 0)) continue;
    // A hair of tolerance, so a split interval at exactly a threshold keeps its class.
    const cadence = count / (seconds / 60) + CADENCE_EPSILON;
    if (cadence < LIGHT_WALK_STEPS_PER_MINUTE) continue;
    const brisk = cadence >= BRISK_WALK_STEPS_PER_MINUTE;
    const target = brisk ? walkByMinute : lightByMinute;
    const weight = brisk ? BRISK_WALK_ZONE : cadence / 100;
    const endMs = startMs + seconds * 1000;
    // Only the time of the interval that falls outside every workout.
    const overlapping = workoutWindows.filter(
      (w) => w.endMs > startMs && w.startMs < endMs
    );
    for (const [from, to] of outsideWindows(startMs, endMs, overlapping)) {
      creditSpan(target, from, to, weight);
      creditSpan(brisk ? briskSeconds : lightSeconds, from, to, 1);
    }
  }

  let load = 0;
  let walkingLoad = 0;
  let briskWeight = 0;
  let lightMinutes = 0; // minutes of slower walking, summed from durations
  const minutes = new Set([
    ...heartByMinute.keys(),
    ...walkByMinute.keys(),
    ...lightByMinute.keys(),
  ]);
  for (const minute of minutes) {
    const heart = Math.min(heartByMinute.get(minute) ?? 0, 5);
    const brisk = Math.min(walkByMinute.get(minute) ?? 0, BRISK_WALK_ZONE);
    // Light walking adds to the brisk credit of the same minute, up to the
    // brisk zone, so a mixed minute keeps both.
    const walk = Math.min(
      brisk + Math.min(lightByMinute.get(minute) ?? 0, 1),
      BRISK_WALK_ZONE
    );
    load += Math.max(heart, walk);
    walkingLoad += walk;
    briskWeight += brisk;
    // Slower walking that shares a minute with brisk walking keeps the part
    // of the minute the brisk walking does not cover.
    const light = lightSeconds.get(minute) ?? 0;
    if (light > 0) {
      const briskTime = briskSeconds.get(minute) ?? 0;
      lightMinutes += Math.min(light, Math.max(0, 1 - briskTime));
    }
  }
  return {
    load,
    walkingLoad,
    heartRateLoad: Math.max(0, load - walkingLoad),
    briskWalkingMinutes: Math.round(briskWeight / BRISK_WALK_ZONE),
    lightWalkingMinutes: Math.round(lightMinutes),
  };
}

/**
 * Walking load of one day outside workouts: the `walkingLoad` of
 * `allDayActivityLoad` (brisk walking as zone 2, slower walking as zone 1)
 * with no heart rate. Strain adds it to each past day of its anchor history,
 * and the training load and the fitness / fatigue curve count it per day, so
 * all three see the same walking. `workoutWindows` are left out, so a walk
 * logged as a workout is counted once, by the workout.
 *
 * The server saves these per day: a change that gives different loads must raise
 * `WALKING_LOAD_VERSION` in its `walkingLoadCache.ts`.
 */
export function dayWalkingLoad(
  steps: readonly StepsIntervalSample[],
  workoutWindows: readonly TimeWindow[] = []
): number {
  return allDayActivityLoad([], steps, [], workoutWindows).walkingLoad;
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

const strainStages = {
  rest: 1,
  light: 2,
  moderate: 3,
  hard: 4,
  veryHard: 5,
} as const satisfies Record<StrainLevel, number>;

/** Ordinal stages for the daily-score overview, based on the displayed integer. */
export function dailyScoreStage(
  score: number | null,
  tone: 'recovery' | 'strain' | 'sleep'
): number | null {
  if (score === null) return null;
  const displayedScore = Math.round(score);
  if (tone === 'strain') return strainStages[strainLevel(displayedScore)];
  return Math.min(5, Math.floor(Math.max(0, displayedScore) / 20) + 1);
}

export interface DayStrainInput {
  /** Edwards load of the day's workouts (zone method, or the muscular part for lifting). */
  workoutLoad: number;
  /** Strength share of `workoutLoad`, for the breakdown. */
  muscularLoad: number;
  /**
   * Heart rate outside workouts beyond what walking already credited (`heartRateLoad`
   * of `allDayActivityLoad`), held to `STRAIN_ALL_DAY_MAX_SHARE` of the anchor.
   */
  allDayLoad: number;
  /** Walking outside workouts (`walkingLoad` of `allDayActivityLoad`); not capped, since walking is in the history. */
  walkingLoad?: number;
  /** Raw load of each recent day, workouts plus walking, for the personal anchor (today excluded). */
  history: readonly number[];
  /** Whether any workout or heart rate data existed, so rest is told apart from no data. */
  hasData: boolean;
  /** Whether any strength effort was assumed rather than recorded. */
  effortAssumed?: boolean;
  /** Minutes of brisk walking outside workouts, from `allDayActivityLoad`. */
  briskWalkingMinutes?: number;
  /** Minutes of light walking outside workouts, from `allDayActivityLoad`. */
  lightWalkingMinutes?: number;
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
  /** Minutes of brisk walking outside workouts that fed the all-day part. */
  briskWalkingMinutes: number;
  /** Minutes of light walking outside workouts that fed the all-day part. */
  lightWalkingMinutes: number;
}

export function computeDayStrain(input: DayStrainInput): DayStrain {
  const cardio = Math.max(0, input.workoutLoad - input.muscularLoad);
  const { anchor, learning } = strainAnchor(input.history);
  const heartRate = Math.min(
    Math.max(0, input.allDayLoad),
    anchor * STRAIN_ALL_DAY_MAX_SHARE
  );
  const allDay = heartRate + Math.max(0, input.walkingLoad ?? 0);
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
      briskWalkingMinutes: 0,
      lightWalkingMinutes: 0,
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
    briskWalkingMinutes: Math.max(
      0,
      Math.round(input.briskWalkingMinutes ?? 0)
    ),
    lightWalkingMinutes: Math.max(
      0,
      Math.round(input.lightWalkingMinutes ?? 0)
    ),
  };
}
