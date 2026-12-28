import { DEFAULT_SLEEP_NEED_HOURS } from './readiness.ts';

/**
 * Sparky's sleep score (#3776): one 0 to 100 number for any night, from any
 * source, scored the same way. It is stored next to a device's own score
 * (`sleep_entries.sparky_sleep_score` against `sleep_score`), never in place of
 * it. Screens headline the device's score when there is one and Sparky's
 * otherwise (`sleepScoreOf`); the parts below always explain Sparky's own.
 *
 *   duration       45  time asleep against the person's sleep need
 *   regularity     25  spread of mid-sleep over the recent nights
 *   interruptions  20  time awake after falling asleep and number of awakenings
 *   stages         10  deep and REM share, from sources that report stages
 *
 * A part with no data drops out and the rest are rescaled, so a source with no
 * stages is not marked down for it. Evidence (rated in the research report):
 * time asleep and regularity carry the evidence (AASM/SRS consensus, Sleep
 * Regularity Index cohorts), interruptions come next, and consumer wearables
 * stage deep and REM sleep poorly against polysomnography, so stages weigh
 * least. Apple's own published score is 50/30/20 on duration, bedtime
 * consistency and interruptions, which this follows with a small stages part.
 */

export const SLEEP_SCORE_WEIGHTS = {
  duration: 45,
  regularity: 25,
  interruptions: 20,
  stages: 10,
} as const;

export type SleepScorePartKey = keyof typeof SLEEP_SCORE_WEIGHTS;

/** The need is never scored below this: a short sleeper's "need" must not make 5 hours score full. */
export const SLEEP_NEED_FLOOR_HOURS = 7;
/** Time asleep at or under this share of the need scores 0 for duration. */
export const DURATION_ZERO_AT_SHARE = 0.5;
/** Mid-sleep spread at or under this scores full for regularity; at or over `REGULARITY_ZERO_AT_MINUTES`, 0. */
export const REGULARITY_FULL_AT_MINUTES = 30;
export const REGULARITY_ZERO_AT_MINUTES = 90;
/** Earlier nights needed before regularity counts. */
export const REGULARITY_MIN_PREVIOUS_NIGHTS = 3;
/** Naps under 3 hours are not judged against main-night mid-sleep timing. */
export const REGULARITY_MIN_DURATION_SECONDS = 3 * 3600;
/** Awake time after falling asleep that costs nothing (minutes), then 1.5 points per minute. */
export const WASO_FREE_MINUTES = 20;
export const WASO_POINTS_PER_MINUTE = 1.5;
/** Awakenings that cost nothing, then 7 points each. */
export const FREE_AWAKENINGS = 2;
export const POINTS_PER_AWAKENING = 7;
/** Sleep efficiency (asleep / in bed) scoring full and 0 when only that is known. */
export const EFFICIENCY_FULL_AT = 0.9;
export const EFFICIENCY_ZERO_AT = 0.7;
/** Share of time asleep that is deep and REM scoring full (adult ranges, wide on purpose). */
export const DEEP_SHARE_RANGE = [0.1, 0.25] as const;
export const REM_SHARE_RANGE = [0.15, 0.3] as const;
/** Points lost per percentage point outside a stage range (of that stage's 100). */
export const STAGE_POINTS_PER_PERCENT = 6;

export interface SleepScoreNight {
  /** Seconds asleep. */
  timeAsleepSeconds: number;
  /** Seconds in bed; null when unknown. */
  inBedSeconds?: number | null;
  /** Seconds awake after falling asleep, when the source reports it. */
  awakeSeconds?: number | null;
  /** Number of awakenings, when the source reports it. */
  awakeCount?: number | null;
  /**
   * Stage seconds, only when the source reported real stages. Sleep a source
   * did not stage (`asleep`, #4126) is in none of them, so an unstaged night
   * has no stages part.
   */
  stages?: {
    deepSeconds: number;
    remSeconds: number;
    lightSeconds: number;
  } | null;
  /** Mid-sleep of this night as minutes after local midnight, 0 to 1439. */
  midSleepMinutes?: number | null;
}

export interface SleepScoreContext {
  /** The person's sleep need in hours; the default when unknown. */
  needHours?: number | null;
  /** Mid-sleep of the previous nights, minutes after local midnight. */
  previousMidSleepMinutes?: readonly number[];
}

export interface SleepScorePart {
  key: SleepScorePartKey;
  weight: number;
  /** 0 to 100 for this part, or null when the source had no data for it. */
  score: number | null;
  /** Points this part adds to the final 0 to 100 after rescaling; 0 when dropped. */
  points: number;
}

export interface SleepScoreResult {
  /** Rounded 0 to 100; null when there is no sleep to score. */
  score: number | null;
  parts: SleepScorePart[];
  /** The need (hours) duration was scored against, after the floor. */
  needHours: number;
}

function clamp100(value: number): number {
  return Math.max(0, Math.min(100, value));
}

/** Linear 0 to 100 between a zero point and a full point (either order). */
function ramp(value: number, zeroAt: number, fullAt: number): number {
  if (zeroAt === fullAt) return value >= fullAt ? 100 : 0;
  return clamp100(((value - zeroAt) / (fullAt - zeroAt)) * 100);
}

/** Circular standard deviation of clock times in minutes (a night that straddles midnight is not spread). */
export function midSleepSpreadMinutes(
  values: readonly number[]
): number | null {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length < 2) return null;
  const toAngle = (minutes: number) => (minutes / 1440) * 2 * Math.PI;
  const sin =
    clean.reduce((s, v) => s + Math.sin(toAngle(v)), 0) / clean.length;
  const cos =
    clean.reduce((s, v) => s + Math.cos(toAngle(v)), 0) / clean.length;
  const resultant = Math.min(1, Math.hypot(sin, cos));
  if (resultant <= 0) return 720;
  const angularSd = Math.sqrt(-2 * Math.log(resultant));
  return (angularSd / (2 * Math.PI)) * 1440;
}

function durationPart(
  night: SleepScoreNight,
  needHours: number
): number | null {
  if (!(night.timeAsleepSeconds > 0)) return null;
  const share = night.timeAsleepSeconds / (needHours * 3600);
  // Sleeping longer than the need is never penalised.
  return ramp(share, DURATION_ZERO_AT_SHARE, 1);
}

function regularityPart(
  night: SleepScoreNight,
  context: SleepScoreContext
): number | null {
  const previous = (context.previousMidSleepMinutes ?? []).filter((v) =>
    Number.isFinite(v)
  );
  if (
    night.timeAsleepSeconds < REGULARITY_MIN_DURATION_SECONDS ||
    night.midSleepMinutes == null ||
    previous.length < REGULARITY_MIN_PREVIOUS_NIGHTS
  ) {
    return null;
  }
  const spread = midSleepSpreadMinutes([...previous, night.midSleepMinutes]);
  if (spread === null) return null;
  return ramp(spread, REGULARITY_ZERO_AT_MINUTES, REGULARITY_FULL_AT_MINUTES);
}

function interruptionsPart(night: SleepScoreNight): number | null {
  const awakeSeconds = night.awakeSeconds ?? null;
  const awakeCount = night.awakeCount ?? null;
  // A 0 for both is how sources with no awake data (Withings, for one) look, so
  // only a positive figure counts as reported; otherwise efficiency answers.
  const reported = (awakeSeconds ?? 0) > 0 || (awakeCount ?? 0) > 0;
  if (reported) {
    const wasoMinutes = (awakeSeconds ?? 0) / 60;
    const penalty =
      Math.max(0, wasoMinutes - WASO_FREE_MINUTES) * WASO_POINTS_PER_MINUTE +
      Math.max(0, (awakeCount ?? 0) - FREE_AWAKENINGS) * POINTS_PER_AWAKENING;
    return clamp100(100 - penalty);
  }
  const inBed = night.inBedSeconds ?? 0;
  if (
    inBed > 0 &&
    night.timeAsleepSeconds > 0 &&
    inBed >= night.timeAsleepSeconds
  ) {
    return ramp(
      night.timeAsleepSeconds / inBed,
      EFFICIENCY_ZERO_AT,
      EFFICIENCY_FULL_AT
    );
  }
  return null;
}

function stagePenalty(share: number, [low, high]: readonly [number, number]) {
  const outside = share < low ? low - share : share > high ? share - high : 0;
  return outside * 100 * STAGE_POINTS_PER_PERCENT;
}

function stagesPart(night: SleepScoreNight): number | null {
  const stages = night.stages;
  if (!stages) return null;
  const total = stages.deepSeconds + stages.remSeconds + stages.lightSeconds;
  // No deep or REM means the source reported no real stages: an unstaged
  // (`asleep`) night has all three at 0, and older nights stored that sleep as
  // light only.
  if (!(total > 0) || stages.deepSeconds + stages.remSeconds <= 0) return null;
  const deep = stages.deepSeconds / total;
  const rem = stages.remSeconds / total;
  const deepScore = clamp100(100 - stagePenalty(deep, DEEP_SHARE_RANGE));
  const remScore = clamp100(100 - stagePenalty(rem, REM_SHARE_RANGE));
  return (deepScore + remScore) / 2;
}

export function computeSleepScore(
  night: SleepScoreNight,
  context: SleepScoreContext = {}
): SleepScoreResult {
  const needHours = Math.max(
    SLEEP_NEED_FLOOR_HOURS,
    Number(context.needHours) > 0
      ? Number(context.needHours)
      : DEFAULT_SLEEP_NEED_HOURS
  );
  const scores: Record<SleepScorePartKey, number | null> = {
    duration: durationPart(night, needHours),
    regularity: regularityPart(night, context),
    interruptions: interruptionsPart(night),
    stages: stagesPart(night),
  };
  if (scores.duration === null) {
    return {
      score: null,
      needHours,
      parts: (Object.keys(SLEEP_SCORE_WEIGHTS) as SleepScorePartKey[]).map(
        (key) => ({
          key,
          weight: SLEEP_SCORE_WEIGHTS[key],
          score: scores[key],
          points: 0,
        })
      ),
    };
  }
  const keys = Object.keys(SLEEP_SCORE_WEIGHTS) as SleepScorePartKey[];
  const available = keys.filter((key) => scores[key] !== null);
  const totalWeight = available.reduce(
    (sum, key) => sum + SLEEP_SCORE_WEIGHTS[key],
    0
  );
  const parts = keys.map((key) => {
    const score = scores[key];
    const points =
      score === null ? 0 : (score * SLEEP_SCORE_WEIGHTS[key]) / totalWeight;
    return {
      key,
      weight: SLEEP_SCORE_WEIGHTS[key],
      score: score === null ? null : Math.round(score),
      points: Math.round(points * 10) / 10,
    };
  });
  const total = parts.reduce((sum, part) => sum + part.points, 0);
  return { score: Math.round(clamp100(total)), parts, needHours };
}

/**
 * The score a screen headlines for a night: the one the person's own device
 * or provider reported (Apple Watch, Garmin, Oura, Polar, ...), else Sparky's
 * own. People trust the number their device gave them, so Sparky's score fills
 * in only for a night the source did not score (Apple Health, Health Connect,
 * manual entries). Always label which one is shown (`sleepScoreSourceOf`), and
 * show the other beside it when both exist.
 */
export type SleepScoreSource = 'device' | 'sparky';

interface SleepScoreFields {
  sparky_sleep_score?: number | string | null;
  sleep_score?: number | string | null;
}

function positiveScore(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function sleepScoreSourceOf(
  entry: SleepScoreFields
): SleepScoreSource | null {
  if (positiveScore(entry.sleep_score) !== null) return 'device';
  if (positiveScore(entry.sparky_sleep_score) !== null) return 'sparky';
  return null;
}

export function sleepScoreOf(entry: SleepScoreFields): number | null {
  return (
    positiveScore(entry.sleep_score) ?? positiveScore(entry.sparky_sleep_score)
  );
}
