import {
  CALORIE_CALCULATION_CONSTANTS,
  MAX_HEALTH_TOTAL_CALORIES_PER_DAY,
  MIN_CALORIE_SAFETY_FLOOR,
  computeSparkyfitnessBurned,
  isUsableMeasuredBmr,
  type DayInProgressBurn,
} from '@workspace/shared';

/**
 * Device Projection's estimate of a whole day's burn (#3933).
 *
 * A finished day uses what was burned: the device total, or BMR plus activity.
 *
 * A day in progress is built the way Cronometer's Energy Summary builds it:
 * the whole day's resting burn, plus the workouts logged so far, plus the
 * everyday activity recorded so far or the person's usual amount, whichever is
 * larger. Nothing recorded so far is stretched over the rest of the day, so a
 * 7 am run counts once instead of being multiplied until evening, and the
 * morning target already allows for the walking about still to come. What the
 * device has counted so far is a floor, since the day cannot end below it.
 *
 * Pure: every input arrives as an argument.
 */

export interface DayBurnInputs {
  /** The day's BMR, formula or measured. 0 when the profile is incomplete. */
  bmr: number;
  activityLevel: string;
  /** All activity so far, as the balance resolves it (device, workouts, steps). */
  activityCalories: number;
  /** The logged workouts counted inside `activityCalories`. */
  workoutCalories: number;
  /** The device's total burn so far (resting plus active). */
  deviceTotalCalories?: number | null;
  /**
   * The resting part of that total, from the total's own source (see
   * `resolveDeviceProjectionSnapshot`). Null when it gave none, so BMR is used.
   */
  deviceRestingCalories?: number | null;
  /** Fraction of the day elapsed when the device total was captured. */
  deviceTotalDayFraction: number;
  /** Fraction of the day elapsed, 1 for a finished day. */
  dayFraction: number;
  /** The person's usual everyday activity, or null to use their activity level. */
  usualActivityCalories?: number | null;
}

export interface DayBurn {
  burn: number;
  /** Whether the device's own figures decided the burn. */
  fromDevice: boolean;
  /** How a day still in progress was estimated. */
  dayInProgress?: DayInProgressBurn;
}

const { MIN_DAY_FRACTION } = CALORIE_CALCULATION_CONSTANTS;

/** Everyday activity the activity level implies: BMR × (multiplier − 1). */
export function usualActivityFromLevel(
  bmr: number,
  activityLevel: string
): number {
  return Math.max(0, computeSparkyfitnessBurned(bmr, activityLevel) - bmr);
}

/**
 * Activity split into the logged workouts it includes and the everyday rest
 * (walking about, steps, chores). Workouts never exceed the activity total.
 */
export function splitActivity(
  activityCalories: number,
  workoutCalories: number
): { workouts: number; everyday: number } {
  const workouts = Math.min(Math.max(0, workoutCalories), activityCalories);
  return { workouts, everyday: activityCalories - workouts };
}

const positive = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;

/**
 * The resting part of a device total: the device's own resting figure, or its
 * total minus its active calories. A reported zero of active calories makes
 * the whole total resting; missing ones (null) give nothing.
 */
export function deviceRestingSoFar(
  total: number | null | undefined,
  reportedResting: number | null | undefined,
  activeCalories: number | null | undefined
): number | null {
  const sum = positive(total);
  if (sum === null) return null;
  const reported = positive(reportedResting);
  if (reported !== null && reported <= sum) return reported;
  return typeof activeCalories === 'number' &&
    Number.isFinite(activeCalories) &&
    activeCalories >= 0 &&
    activeCalories <= sum
    ? sum - activeCalories
    : null;
}

/**
 * The device's resting burn so far, scaled to the whole day. Resting burn runs
 * at a steady rate, so unlike activity it can be scaled by the time elapsed.
 * Only a resting part captured with the total counts: activity synced later
 * or from another source would understate it. Kept only when it is plausible
 * next to the BMR.
 */
function deviceWholeDayResting(
  total: number,
  { bmr, deviceRestingCalories }: DayBurnInputs,
  capturedFraction: number
): number | null {
  const restingSoFar = positive(deviceRestingCalories);
  if (restingSoFar === null || restingSoFar > total) return null;
  const wholeDay = Math.round(restingSoFar / capturedFraction);
  return isUsableMeasuredBmr(wholeDay, bmr) ? wholeDay : null;
}

export function projectDayBurn(inputs: DayBurnInputs): DayBurn {
  const {
    bmr,
    activityLevel,
    activityCalories,
    workoutCalories,
    deviceTotalDayFraction,
    dayFraction,
    usualActivityCalories,
  } = inputs;
  const total = positive(inputs.deviceTotalCalories);
  // A total below the day's activity is not this day's full count.
  const coversActivity =
    total !== null &&
    total <= MAX_HEALTH_TOTAL_CALORIES_PER_DAY &&
    total >= activityCalories;

  if (dayFraction >= 1) {
    return coversActivity &&
      Math.round(total) >= Math.max(bmr * 0.5, MIN_CALORIE_SAFETY_FLOOR)
      ? { burn: Math.round(total), fromDevice: true }
      : { burn: Math.round(bmr + activityCalories), fromDevice: false };
  }

  // A partial total is usable once it covers enough of the day to mean
  // something, and while the pace it implies is one a day could reach.
  const deviceSoFar =
    coversActivity &&
    deviceTotalDayFraction >= MIN_DAY_FRACTION &&
    total / deviceTotalDayFraction <= MAX_HEALTH_TOTAL_CALORIES_PER_DAY
      ? Math.round(total)
      : null;
  // Checked against the unrounded total: Polar keeps fractions.
  const deviceResting =
    deviceSoFar !== null && total !== null
      ? deviceWholeDayResting(total, inputs, deviceTotalDayFraction)
      : null;
  const resting = deviceResting ?? Math.round(bmr);
  const split = splitActivity(activityCalories, workoutCalories);
  const workouts = Math.round(split.workouts);
  const activity = Math.round(split.everyday);
  const usualActivity = Math.round(
    usualActivityCalories ?? usualActivityFromLevel(bmr, activityLevel)
  );
  const estimate = resting + workouts + Math.max(activity, usualActivity);
  const deviceAhead = deviceSoFar !== null && deviceSoFar > estimate;

  return {
    burn: deviceAhead ? deviceSoFar : estimate,
    fromDevice: deviceResting !== null || deviceAhead,
    dayInProgress: {
      resting,
      restingSource: deviceResting !== null ? 'device' : 'bmr',
      workouts,
      activity,
      usualActivity,
      usualActivitySource:
        usualActivityCalories !== null && usualActivityCalories !== undefined
          ? 'history'
          : 'activity_level',
      ...(deviceAhead ? { deviceSoFar } : {}),
    },
  };
}
