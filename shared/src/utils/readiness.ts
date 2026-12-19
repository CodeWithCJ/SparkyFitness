import type { FitnessFatigue } from './fitnessFatigue.ts';
import { BAND_HALF_WIDTH_SD, BAND_MIN_NIGHTS } from './baselineBand.ts';

/**
 * The readiness (Recovery) score: how recovered the body looks this morning,
 * judged against the person's own usual range rather than population norms.
 *
 * The method follows the HRV-guided training trials and the practitioners who
 * run them (Plews, Buchheit, Javaloyes, Altini): a 7-night average of ln(HRV)
 * and of resting heart rate, compared with a band of the median ± 0.5 SD of
 * the nights before it, from the same device. Recent sleep against the
 * person's need is a minority input. Training form is deliberately not
 * weighted: it is behaviour the app already shows, and counting it again made
 * the score follow the training plan instead of the body. The weights are an
 * app convention, published so anyone can check them; no study has validated
 * any vendor's weighting either.
 */

/**
 * Hours of sleep that count as a full night when the person has no personal
 * need yet. Sleep Science uses the same default for its baseline need.
 */
export const DEFAULT_SLEEP_NEED_HOURS = 8.25;

export type ReadinessLevel = 'noData' | 'low' | 'moderate' | 'high';

/** The weighted factors. `form` stays in the type for older clients. */
export type ReadinessFactor = 'form' | 'sleep' | 'restingHeartRate' | 'hrv';

/** Nights of history a baseline needs before any reading of it is shown. */
export const MIN_BASELINE_NIGHTS = 5;
/** Nights in the last seven a 7-night average needs (Plews 2014: three a week). */
export const MIN_RECENT_NIGHTS = 3;
/** Nights the recent average spans. */
export const RECENT_NIGHTS = 7;

/** The numbers behind a resting heart rate or HRV factor, for display. */
export interface ReadinessVital {
  /** The 7-night average (geometric for HRV), or last night for a warning. */
  current: number;
  baseline: number;
  /** Nights the baseline was built from. */
  nights?: number;
  /** Last night on its own, when known. */
  lastNight?: number;
  /** Nights in the last seven that the average was built from. */
  recentNights?: number;
  /** The person's usual range (the band). */
  usualLow?: number;
  usualHigh?: number;
  /** Above the usual range: worth a note, never a penalty for HRV. */
  aboveUsual?: boolean;
  /** Below the usual range: worth a note, never a penalty for resting HR. */
  belowUsual?: boolean;
}

/** The raw numbers behind the sleep factor, in hours. */
export interface ReadinessSleep {
  hours: number;
  needHours: number;
}

/** One watch measure as the server reads it: recent nights and a baseline. */
export interface ReadinessVitalInput {
  /** Mean of the last seven nights: geometric (the mean of ln) for HRV, in ms. */
  current: number;
  /** Last night on its own, for display. */
  lastNight?: number | null;
  /** Nights in the last seven with a reading. */
  recentNights: number;
  /** Median of the baseline nights before the last seven. */
  baseline: number;
  /** Standard deviation of those nights: of ln(HRV) for HRV, of bpm for RHR. */
  spread: number | null;
  /** How many baseline nights there were. */
  nights: number;
}

/** A measurement that only warns: respiration or skin temperature. */
export type ReadinessWarningVital = 'respiration' | 'skinTemperature';

/** Last night's value of a warning measurement and its baseline. */
export interface ReadinessWarningInput {
  current: number;
  /** Median of the earlier nights from the same source. */
  baseline: number;
  /** Standard deviation of those nights; null when unknown. */
  spread: number | null;
  nights: number;
  /**
   * The night before, from the same source. Skin temperature must be raised
   * two nights running, so a single warm night (or the normal rise of the
   * menstrual cycle's luteal phase starting) does not cap the score.
   */
  previous?: number | null;
}

export interface ReadinessInput {
  /** From `computeFitnessFatigue`; context only, never weighted. */
  fitnessFatigue: FitnessFatigue;
  /** Average hours slept over the recent nights with a main sleep; null when none. */
  sleepHours?: number | null;
  sleepNeedHours?: number | null;
  restingHeartRate?: ReadinessVitalInput | null;
  hrv?: ReadinessVitalInput | null;
  /** Breaths per minute during last night's sleep, against the usual. */
  respiration?: ReadinessWarningInput | null;
  /** Last night's skin temperature (°C, or a deviation in °C), against the usual. */
  skinTemperature?: ReadinessWarningInput | null;
}

export interface Readiness {
  /** 0 to 100; null without overnight HRV or resting heart rate to judge. */
  score: number | null;
  level: ReadinessLevel;
  /** Each weighted factor's 0 to 100 sub-score, only for the ones with data. */
  factors: Partial<Record<ReadinessFactor, number>>;
  /** Recent average sleep and the need it was scored against, when scored. */
  sleep?: ReadinessSleep;
  /** The numbers behind the watch measures. */
  vitals?: Partial<
    Record<'restingHeartRate' | 'hrv' | ReadinessWarningVital, ReadinessVital>
  >;
  /**
   * Watch measures not scored yet: the baseline needs `BAND_MIN_NIGHTS`, and
   * the last seven nights need `MIN_RECENT_NIGHTS` readings.
   */
  learning?: Array<'restingHeartRate' | 'hrv'>;
  /** Measurements clearly above the person's usual, which cap the score. */
  warnings?: ReadinessWarningVital[];
  /**
   * HRV above the usual, resting heart rate below it and training well above
   * the usual at once: a pattern overreached athletes show (Le Meur 2013),
   * so a high score should not be read as an all-clear.
   */
  overreachingPattern?: boolean;
  /** The factor pulling the score down the most; null when all are high. */
  weakest: ReadinessFactor | null;
}

/** Relative weight of each factor; the rest are renormalised when one is missing. */
export const READINESS_WEIGHTS: Record<
  Exclude<ReadinessFactor, 'form'>,
  number
> = {
  hrv: 0.45,
  restingHeartRate: 0.3,
  sleep: 0.25,
};

/** Score from which readiness counts as high. */
const HIGH_FROM = 70;
const MODERATE_FROM = 45;
/** The watch factors, and the score under which they cap the level. */
const VITAL_FACTORS = ['restingHeartRate', 'hrv'] as const;
const VITAL_WARNING_BELOW = 40;

/**
 * The smallest standard deviation the band is built from: ln units for HRV
 * (about 5%), bpm for resting heart rate. Wearables measure resting heart rate
 * to within 1 to 1.8 bpm (Dial 2025), so a narrower band would be noise.
 */
const MIN_HRV_LN_SPREAD = 0.05;
const MIN_RESTING_HEART_RATE_SPREAD = 2;
/** Standard deviations outside the band at which a factor reaches 0. */
const BAND_ZERO_AT_SD = 2;
/**
 * A warning measurement counts as raised above median + 2 SD, and at least
 * this far above it (breaths per minute, °C).
 */
const WARNING_SD = 2;
const WARNING_MIN_RISE: Record<ReadinessWarningVital, number> = {
  respiration: 1,
  skinTemperature: 0.3,
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A clearly raised resting heart rate or a low HRV: a warning sign that good
 * sleep and a fresh training form should not average away.
 */
export function hasVitalWarning(
  factors: Partial<Record<ReadinessFactor, number>>
): boolean {
  return VITAL_FACTORS.some(
    (key) => (factors[key] ?? 100) < VITAL_WARNING_BELOW
  );
}

const clamp = (n: number, low = 0, high = 100) =>
  Math.min(high, Math.max(low, n));
const present = (n: number | null | undefined): n is number =>
  n != null && Number.isFinite(n) && n > 0;

/**
 * 100 inside the usual range and on its good side, falling linearly to 0 at
 * `BAND_ZERO_AT_SD` standard deviations past it on the bad side. `badSide` is
 * the distance (in SDs) by which the value sits on the bad side of the centre.
 */
function bandScore(badSide: number): number {
  if (badSide <= BAND_HALF_WIDTH_SD) return 100;
  return clamp(
    ((BAND_ZERO_AT_SD - badSide) / (BAND_ZERO_AT_SD - BAND_HALF_WIDTH_SD)) * 100
  );
}

/** Whether a measure has enough history and recent nights to be scored. */
const scorable = (input: ReadinessVitalInput) =>
  input.nights >= BAND_MIN_NIGHTS &&
  input.spread != null &&
  input.recentNights >= MIN_RECENT_NIGHTS;

/** Whether a measure has enough to show at all (even while learning). */
const showable = (input: ReadinessVitalInput | null | undefined) =>
  !!input &&
  present(input.current) &&
  present(input.baseline) &&
  input.nights >= MIN_BASELINE_NIGHTS;

/**
 * Recent nights from a device whose baseline is still too short to show (a new
 * watch or ring, or one whose history starts this week): the measure is
 * learning, not missing, so Recovery says so instead of "no data".
 */
const isBuildingBaseline = (input: ReadinessVitalInput | null | undefined) =>
  !!input &&
  present(input.current) &&
  input.recentNights > 0 &&
  input.nights < MIN_BASELINE_NIGHTS;

function displayVital(
  input: ReadinessVitalInput,
  band?: { low: number; high: number; above: boolean; below: boolean }
): ReadinessVital {
  return {
    current: round1(input.current),
    baseline: round1(input.baseline),
    nights: input.nights,
    recentNights: input.recentNights,
    ...(present(input.lastNight) ? { lastNight: round1(input.lastNight) } : {}),
    ...(band
      ? {
          usualLow: round1(band.low),
          usualHigh: round1(band.high),
          ...(band.above ? { aboveUsual: true } : {}),
          ...(band.below ? { belowUsual: true } : {}),
        }
      : {}),
  };
}

/** Resting heart rate against the usual range, in bpm. */
function restingHeartRateBand(input: ReadinessVitalInput) {
  const sd = Math.max(input.spread ?? 0, MIN_RESTING_HEART_RATE_SPREAD);
  const z = (input.current - input.baseline) / sd;
  return {
    score: bandScore(z),
    low: input.baseline - BAND_HALF_WIDTH_SD * sd,
    high: input.baseline + BAND_HALF_WIDTH_SD * sd,
    above: z > BAND_HALF_WIDTH_SD,
    // Low is usually good, but falls in overreaching too: note, never penalise.
    below: z < -BAND_HALF_WIDTH_SD,
  };
}

/**
 * HRV against the usual range, judged on ln(HRV) as the literature does.
 * `current` and `baseline` are in ms; the spread is of ln(HRV).
 */
function hrvBand(input: ReadinessVitalInput) {
  const sd = Math.max(input.spread ?? 0, MIN_HRV_LN_SPREAD);
  const z = (Math.log(input.current) - Math.log(input.baseline)) / sd;
  return {
    score: bandScore(-z),
    low: input.baseline * Math.exp(-BAND_HALF_WIDTH_SD * sd),
    high: input.baseline * Math.exp(BAND_HALF_WIDTH_SD * sd),
    // Well above the usual can mean overreaching too (Le Meur 2013): say so.
    above: z > BAND_HALF_WIDTH_SD,
    below: z < -BAND_HALF_WIDTH_SD,
  };
}

/** Whether a warning measurement is clearly above the person's usual. */
function isRaised(key: ReadinessWarningVital, input: ReadinessWarningInput) {
  if (input.nights < BAND_MIN_NIGHTS || input.spread == null) return false;
  const limit = Math.max(WARNING_SD * input.spread, WARNING_MIN_RISE[key]);
  const above = (value: number | null | undefined) =>
    value != null &&
    Number.isFinite(value) &&
    Number.isFinite(input.baseline) &&
    value - input.baseline > limit;
  if (!above(input.current)) return false;
  // Skin temperature has to stay up for two nights running.
  return key === 'skinTemperature' ? above(input.previous) : true;
}

/**
 * A 0 to 100 score for how recovered the body looks this morning: overnight
 * HRV and resting heart rate over the last seven nights against the person's
 * own usual range from the same device, and recent sleep against their need.
 * Respiration or skin temperature clearly above the usual caps it below high.
 * There is no score without HRV or resting heart rate: sleep alone says how
 * much you slept, not how recovered you are. It is a guide built from your own
 * history, not a measurement or a diagnosis. Pure.
 */
export function computeReadiness(input: ReadinessInput): Readiness {
  const factors: Partial<Record<ReadinessFactor, number>> = {};
  const vitals: NonNullable<Readiness['vitals']> = {};
  const learning: NonNullable<Readiness['learning']> = [];

  const rhr = input.restingHeartRate;
  let rhrBelow = false;
  if (rhr && showable(rhr)) {
    if (scorable(rhr)) {
      const band = restingHeartRateBand(rhr);
      vitals.restingHeartRate = displayVital(rhr, band);
      factors.restingHeartRate = Math.round(band.score);
      rhrBelow = band.below;
    } else {
      vitals.restingHeartRate = displayVital(rhr);
      learning.push('restingHeartRate');
    }
  } else if (isBuildingBaseline(rhr)) {
    learning.push('restingHeartRate');
  }
  const hrv = input.hrv;
  let hrvAbove = false;
  if (hrv && showable(hrv)) {
    if (scorable(hrv)) {
      const band = hrvBand(hrv);
      vitals.hrv = displayVital(hrv, band);
      factors.hrv = Math.round(band.score);
      hrvAbove = band.above;
    } else {
      vitals.hrv = displayVital(hrv);
      learning.push('hrv');
    }
  } else if (isBuildingBaseline(hrv)) {
    learning.push('hrv');
  }

  let sleep: ReadinessSleep | undefined;
  if (present(input.sleepHours)) {
    const need = present(input.sleepNeedHours)
      ? input.sleepNeedHours
      : DEFAULT_SLEEP_NEED_HOURS;
    factors.sleep = Math.round(clamp((input.sleepHours / need) * 100));
    sleep = { hours: round2(input.sleepHours), needHours: round2(need) };
  }

  const warnings: ReadinessWarningVital[] = [];
  for (const key of ['respiration', 'skinTemperature'] as const) {
    const reading = input[key];
    if (!reading || !Number.isFinite(reading.current)) continue;
    const raised = isRaised(key, reading);
    if (reading.nights >= BAND_MIN_NIGHTS) {
      vitals[key] = {
        current: round1(reading.current),
        baseline: round1(reading.baseline),
        nights: reading.nights,
        ...(raised ? { aboveUsual: true } : {}),
      };
    }
    if (raised) warnings.push(key);
  }

  const overreachingPattern =
    hrvAbove && rhrBelow && input.fitnessFatigue.status === 'tired';
  const extras = {
    ...(Object.keys(vitals).length > 0 ? { vitals } : {}),
    ...(sleep ? { sleep } : {}),
    ...(learning.length > 0 ? { learning } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(overreachingPattern ? { overreachingPattern: true } : {}),
  };

  // Recovery is about the body: without a watch measure there is no score.
  const hasVital = VITAL_FACTORS.some((key) => factors[key] !== undefined);
  if (!hasVital) {
    return { score: null, level: 'noData', factors, ...extras, weakest: null };
  }
  const keys = (Object.keys(factors) as ReadinessFactor[]).filter(
    (key): key is Exclude<ReadinessFactor, 'form'> => key !== 'form'
  );
  const totalWeight = keys.reduce(
    (sum, key) => sum + READINESS_WEIGHTS[key],
    0
  );
  const weighted = Math.round(
    keys.reduce(
      (sum, key) => sum + (factors[key] ?? 0) * READINESS_WEIGHTS[key],
      0
    ) / totalWeight
  );
  // A clearly raised resting heart rate, a low HRV, or respiration or skin
  // temperature well above the usual is a warning sign that good sleep should
  // not average away.
  const warning = warnings.length > 0 || hasVitalWarning(factors);
  const score = warning ? Math.min(weighted, HIGH_FROM - 1) : weighted;
  const level: ReadinessLevel =
    score >= HIGH_FROM ? 'high' : score >= MODERATE_FROM ? 'moderate' : 'low';
  const lowest = keys.reduce((a, b) =>
    (factors[a] ?? 100) <= (factors[b] ?? 100) ? a : b
  );
  return {
    score,
    level,
    factors,
    ...extras,
    weakest: (factors[lowest] ?? 100) < HIGH_FROM ? lowest : null,
  };
}
