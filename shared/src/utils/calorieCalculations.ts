import {
  ACTIVITY_MULTIPLIERS,
  ADAPTIVE_TDEE_GOAL_MIN_DAYS,
  CALORIE_CALCULATION_CONSTANTS,
  DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR,
  ENERGY_DENSITY_KCAL_PER_KG,
  MAX_CALORIE_SAFETY_FLOOR,
  MIN_CALORIE_SAFETY_FLOOR,
  MIN_MEASURED_BMR_KCAL,
  MAX_MEASURED_BMR_KCAL,
  MEASURED_BMR_MIN_RATIO_OF_FORMULA,
  MEASURED_BMR_MAX_RATIO_OF_FORMULA,
  type CalorieSafetyFloorMode,
} from '../constants/calorieConstants.ts';
import { KJ_PER_KCAL, type EnergyUnit } from './energyUnit.ts';

export function convertEnergyValue(
  value: number,
  fromUnit: EnergyUnit,
  toUnit: EnergyUnit
): number {
  if (fromUnit === toUnit) return value;
  return fromUnit === 'kcal' ? value * KJ_PER_KCAL : value / KJ_PER_KCAL;
}

export type CalorieGoalAdjustmentMode =
  'dynamic' | 'fixed' | 'percentage' | 'tdee' | 'smart' | 'adaptive';

/**
 * Collapses `smart` onto `tdee` for anything that branches on the mode.
 *
 * `smart` is not a separate calculation: `computeCaloriesRemaining` and
 * `computeCalorieBalance` both branch `tdee`/`smart` together, and nothing else in the
 * codebase tells them apart. It also has no UI of its own, so every `=== "tdee"` check
 * silently excluded it and fell through to the *fixed*-mode branch -- which on the Diary
 * meant hiding the TDEE projection the server had already computed and sent.
 *
 * Presentation-only. This never changes what is persisted, so a stored `smart` stays
 * `smart` and keeps behaving as the server intends.
 */
export function normalizeCalorieGoalAdjustmentMode(
  mode: CalorieGoalAdjustmentMode | string | null | undefined
): CalorieGoalAdjustmentMode {
  if (!mode) return 'dynamic';
  return mode === 'smart' ? 'tdee' : (mode as CalorieGoalAdjustmentMode);
}

/** Only Dynamic + Adaptive can replace historical activity with today's activity. */
export function isAdaptiveActivitySeparated(
  mode: string | null | undefined,
  calculationMethod: string | null | undefined,
  separateActivity?: boolean | null
): boolean {
  return (
    separateActivity === true &&
    normalizeCalorieGoalAdjustmentMode(mode) === 'dynamic' &&
    calculationMethod === 'adaptive'
  );
}

/** Adaptive full-day targets already contain the energy earn-back would add. */
export function isAdaptiveEarnBackSuppressed(
  mode: string | null | undefined,
  calculationMethod: string | null | undefined,
  separateActivity?: boolean | null
): boolean {
  const normalizedMode = normalizeCalorieGoalAdjustmentMode(mode);
  return (
    calculationMethod === 'adaptive' &&
    !isAdaptiveActivitySeparated(mode, calculationMethod, separateActivity) &&
    (normalizedMode === 'dynamic' || normalizedMode === 'percentage')
  );
}

export type ExerciseCalorieSource = 'logged' | 'active' | 'steps' | 'none';

export interface ResolvedExerciseCalories {
  calories: number;
  source: ExerciseCalorieSource;
}

/** Derives active energy from total energy that includes resting energy. */
export function deriveActiveCalories(
  totalCalories: number,
  restingCalories: number
): number | null {
  if (
    !Number.isFinite(totalCalories) ||
    !Number.isFinite(restingCalories) ||
    totalCalories < 0 ||
    restingCalories < 0
  ) {
    return null;
  }
  return Math.max(0, totalCalories - restingCalories);
}

/**
 * Returns the calorie contribution from the most complete source.
 * It compares:
 * 1. Summary "Active Calories" from a device (which usually includes steps + workouts).
 * 2. Logged individual workouts + estimated background steps.
 *
 * It returns whichever is larger to ensure we don't under-count, but avoids
 * double-counting by not adding steps on top of a device-wide "Active Calories" summary.
 */
export interface StepCalorieInputs {
  /**
   * Steps that no logged exercise entry already accounts for, i.e. the day's total
   * steps minus the steps attributed to workouts. Passing raw total steps here would
   * double-count the walking a logged workout already charged for.
   */
  backgroundSteps: number;
  weightKg?: number;
  heightCm?: number;
}

/**
 * Net (above-BMR) kcal from background walking, estimated from step count.
 *
 * Step length is approximated from height, distance from step length × steps, and energy
 * from distance × body weight. The per-kg-per-km figure is the measured mean net cost
 * of level walking at a normal pace. Net cost excludes resting energy because the daily
 * calorie balance accounts for BMR separately.
 *
 * Shared because this arithmetic has to agree in four places that each used to carry
 * their own copy: the Diary's per-date step calories, the ranged Reports path, the
 * dashboard stats endpoint, and the frontend's own step estimate. When those drift, the
 * same day's walking is worth a different number of calories depending on which screen
 * is asking -- which is the class of bug this function exists to end.
 */
export function computeStepCalories({
  backgroundSteps,
  weightKg = CALORIE_CALCULATION_CONSTANTS.DEFAULT_WEIGHT_KG,
  heightCm = CALORIE_CALCULATION_CONSTANTS.DEFAULT_HEIGHT_CM,
}: StepCalorieInputs): number {
  if (!Number.isFinite(backgroundSteps) || backgroundSteps <= 0) return 0;

  const stepLengthM =
    (heightCm * CALORIE_CALCULATION_CONSTANTS.STRIDE_LENGTH_MULTIPLIER) / 100;
  const distanceKm = (backgroundSteps * stepLengthM) / 1000;

  return Math.round(
    distanceKm *
      weightKg *
      CALORIE_CALCULATION_CONSTANTS.NET_CALORIES_PER_KG_PER_KM
  );
}

/**
 * Background step kcal from a day's raw totals.
 *
 * Wraps the two rules that always travel together: steps a logged workout already
 * accounted for are not background steps, and a missing or non-positive body
 * measurement falls back to the default rather than zeroing the day. Both the per-date
 * Diary path and the ranged Reports path call this, so they cannot drift apart.
 */
export function resolveBackgroundStepCalories({
  totalSteps,
  activitySteps,
  weightKg,
  heightCm,
}: {
  totalSteps: number;
  activitySteps: number;
  /** Non-positive or nullish values fall back to the default. */
  weightKg?: number | null;
  heightCm?: number | null;
}): number {
  return computeStepCalories({
    backgroundSteps: Math.max(0, (totalSteps || 0) - (activitySteps || 0)),
    weightKg:
      weightKg && weightKg > 0
        ? weightKg
        : CALORIE_CALCULATION_CONSTANTS.DEFAULT_WEIGHT_KG,
    heightCm:
      heightCm && heightCm > 0
        ? heightCm
        : CALORIE_CALCULATION_CONSTANTS.DEFAULT_HEIGHT_CM,
  });
}

/**
 * What an exercise entry adds to the daily balance: the applied override when the
 * person set one (0 included), otherwise the entry's own estimate. `calories_burned`
 * is never rewritten, so the estimate survives next to the figure that is counted.
 */
export function entryCaloriesCounted(entry: {
  calories_burned?: number | null;
  calories_applied?: number | null;
}): number {
  return entry.calories_applied ?? entry.calories_burned ?? 0;
}

export function resolveExerciseCalories(
  loggedExerciseCalories: number,
  activeCaloriesFromExercise: number,
  backgroundStepCalories: number
): ResolvedExerciseCalories {
  const effectiveBackgroundSteps =
    activeCaloriesFromExercise > 0
      ? Math.min(
          backgroundStepCalories,
          Math.max(0, activeCaloriesFromExercise - loggedExerciseCalories)
        )
      : backgroundStepCalories;
  const workoutPlusSteps = loggedExerciseCalories + effectiveBackgroundSteps;

  if (
    activeCaloriesFromExercise > 0 &&
    activeCaloriesFromExercise >= workoutPlusSteps
  ) {
    return {
      calories: activeCaloriesFromExercise,
      source: 'active',
    };
  }

  if (workoutPlusSteps > 0) {
    return {
      calories: workoutPlusSteps,
      source: loggedExerciseCalories > 0 ? 'logged' : 'steps',
    };
  }

  return { calories: 0, source: 'none' };
}

/**
 * TDEE baseline: BMR × activity multiplier.
 */
export function computeSparkyfitnessBurned(
  bmr: number,
  activityLevel: string
): number {
  const multiplier = ACTIVITY_MULTIPLIERS[activityLevel] ?? 1.2;
  return Math.round(bmr * multiplier);
}

/**
 * Projects the current device burn rate to end-of-day.
 * Below MIN_DAY_FRACTION (5% of the day, ~72 min) we skip extrapolation
 * to avoid huge early-morning spikes.
 */
export function computeProjectedBurn(
  bmr: number,
  exerciseCaloriesBurned: number,
  now: Date = new Date()
): number {
  const MIN_DAY_FRACTION = 0.05;
  const minutesSinceMidnight = now.getHours() * 60 + now.getMinutes();
  const dayFraction = minutesSinceMidnight / (24 * 60);

  const projectedDeviceCalories =
    dayFraction >= MIN_DAY_FRACTION && exerciseCaloriesBurned > 0
      ? Math.round(exerciseCaloriesBurned / dayFraction)
      : exerciseCaloriesBurned;

  return bmr + projectedDeviceCalories;
}

/**
 * Adjustment = projected full-day burn minus the TDEE baseline.
 * Positive → device projects more activity than expected.
 * Negative → less active day (only returned when allowNegative is true).
 */
export function computeTdeeAdjustment(
  projectedBurn: number,
  sparkyfitnessBurned: number,
  allowNegative: boolean
): number {
  const raw = projectedBurn - sparkyfitnessBurned;
  return allowNegative ? raw : Math.max(0, raw);
}

export interface CaloriesRemainingParams {
  mode: CalorieGoalAdjustmentMode;
  goalCalories: number;
  eatenCalories: number;
  netCalories: number;
  exerciseCaloriesBurned: number;
  bmrCalories: number;
  exerciseCaloriePercentage: number;
  tdeeAdjustment: number;
  adaptiveTdee?: number;
}

/**
 * Computes remaining calories based on the selected goal adjustment mode.
 */
export function computeCaloriesRemaining({
  mode,
  goalCalories,
  eatenCalories,
  netCalories,
  exerciseCaloriesBurned,
  bmrCalories,
  exerciseCaloriePercentage,
  tdeeAdjustment,
}: CaloriesRemainingParams): number {
  switch (mode) {
    case 'adaptive':
      return goalCalories - eatenCalories;
    case 'tdee':
    case 'smart':
      return goalCalories - eatenCalories + tdeeAdjustment;
    case 'dynamic':
      return goalCalories - netCalories;
    case 'percentage': {
      const adjustedExerciseBurned =
        exerciseCaloriesBurned * (exerciseCaloriePercentage / 100);
      const adjustedTotalBurned = adjustedExerciseBurned + bmrCalories;
      return goalCalories - (eatenCalories - adjustedTotalBurned);
    }
    case 'fixed':
    default:
      return goalCalories - eatenCalories;
  }
}

/**
 * How many calories exercise has added back to the budget.
 */
export function computeExerciseCredited(
  caloriesRemaining: number,
  goalCalories: number,
  eatenCalories: number
): number {
  return Math.max(0, caloriesRemaining - (goalCalories - eatenCalories));
}

/**
 * Food eaten as a percentage (0–100+) of the day's effective food budget.
 * Remaining already includes the selected mode's activity credit, so using
 * eaten + remaining keeps the filled and unfilled portions proportional to food.
 */
export function computeCalorieProgress(
  eatenCalories: number,
  caloriesRemaining: number
): number {
  const budget = eatenCalories + caloriesRemaining;
  if (budget <= 0) return 0;
  return Math.max(0, (eatenCalories / budget) * 100);
}

/** A set row carrying per-set duration and rest, both in SECONDS. */
export interface TimedSetLike {
  duration?: number | null;
  rest_time?: number | null;
}

/**
 * Total workout minutes from per-set duration + rest (both integer seconds).
 * `fallbackMinutes` is returned when the sets sum to 0 or are absent,
 * preserving the legacy "empty preset defaults to 30 minutes" behavior.
 */
export function setsDurationMinutes(
  sets: readonly TimedSetLike[] | null | undefined,
  options?: { fallbackMinutes?: number }
): number {
  const rows = Array.isArray(sets) ? sets : [];
  const totalSeconds = rows.reduce(
    // Values flow through pg drivers and legacy call sites, so coerce defensively.
    (sum, set) =>
      sum + (Number(set.duration) || 0) + (Number(set.rest_time) || 0),
    0
  );
  const minutes = totalSeconds / 60;
  if (minutes === 0 && options?.fallbackMinutes != null) {
    return options.fallbackMinutes;
  }
  return minutes;
}

/** A set row carrying per-set distance in KM. */
export interface DistanceSetLike {
  distance?: number | null;
}

/**
 * Total distance in km across sets, or null when no set carries one.
 * Distinguishing "no distance recorded" (null) from an explicit 0 lets
 * entry-total derivation preserve existing values for distance-less sets.
 */
export function setsDistanceKm(
  sets: readonly DistanceSetLike[] | null | undefined
): number | null {
  const rows = Array.isArray(sets) ? sets : [];
  let total: number | null = null;
  for (const set of rows) {
    // Values flow through pg drivers and legacy call sites, so coerce defensively.
    const km = set.distance == null ? null : Number(set.distance);
    if (km == null || Number.isNaN(km)) continue;
    total = (total ?? 0) + km;
  }
  return total;
}

export type GoalMode =
  | 'maintain'
  | 'recomp'
  | 'cut'
  | 'high_cut'
  | 'lean_bulk'
  | 'bulk'
  | 'manual'
  | 'weekly';
export type GoalModeCalculationMethod = 'adaptive' | 'manual';

/** Largest magnitude, in percent, that a manual goal-mode adjustment may take in either direction. */
export const MAX_GOAL_MODE_PERCENTAGE = 40;

/** Input bound, not a recommended rate. Persist weekly changes in kilograms. */
export const MAX_GOAL_MODE_WEEKLY_CHANGE_KG = 2;

export type WeeklyGoalRateUnit = 'kg' | 'g' | 'lbs' | 'st_lbs';

const WEEKLY_GOAL_KG_PER_LB = 0.45359237;
const WEEKLY_GOAL_LBS_PER_STONE = 14;

/** Use the profile's weight display mode for the initial weekly rate. */
export function getWeeklyGoalRateUnit(
  profileUnit?: string
): WeeklyGoalRateUnit {
  return profileUnit === 'lbs' || profileUnit === 'st_lbs' ? profileUnit : 'kg';
}

/** Format a stored magnitude without changing its canonical kilogram value. */
export function formatWeeklyGoalRate(
  kg: number,
  unit: WeeklyGoalRateUnit,
  locale?: string
): { amount: string; pounds: string } {
  const magnitude = Math.abs(kg);
  const pounds = magnitude / WEEKLY_GOAL_KG_PER_LB;
  const stones = Math.floor(pounds / WEEKLY_GOAL_LBS_PER_STONE);
  const format = (value: number, maximumFractionDigits: number) =>
    new Intl.NumberFormat(locale, {
      numberingSystem: 'latn',
      maximumFractionDigits,
      useGrouping: false,
    }).format(value);
  return {
    amount:
      unit === 'g'
        ? format(magnitude * 1000, 0)
        : unit === 'lbs'
          ? format(pounds, 3)
          : unit === 'st_lbs'
            ? format(stones, 0)
            : format(magnitude, 3),
    pounds: format(pounds - stones * WEEKLY_GOAL_LBS_PER_STONE, 3),
  };
}

/** Parse a positive weekly rate; imperial inputs use the stored gram precision. */
export function parseWeeklyGoalRate(
  text: string,
  unit: WeeklyGoalRateUnit,
  poundsText: string = '0'
): number | null {
  const value = text.trim();
  const decimalPattern = /^(?:\d+(?:[.,]\d{1,3})?|[.,]\d{1,3})$/;
  const pattern = unit === 'g' || unit === 'st_lbs' ? /^\d+$/ : decimalPattern;
  if (!pattern.test(value)) return null;
  const amount = Number(value.replace(',', '.'));
  let kg = unit === 'g' ? amount / 1000 : amount;
  if (unit === 'lbs') kg = amount * WEEKLY_GOAL_KG_PER_LB;
  if (unit === 'st_lbs') {
    const poundsValue = poundsText.trim();
    if (!decimalPattern.test(poundsValue)) return null;
    const pounds = Number(poundsValue.replace(',', '.'));
    if (pounds >= WEEKLY_GOAL_LBS_PER_STONE) return null;
    kg = (amount * WEEKLY_GOAL_LBS_PER_STONE + pounds) * WEEKLY_GOAL_KG_PER_LB;
  }
  if (!Number.isFinite(kg) || kg <= 0 || kg > MAX_GOAL_MODE_WEEKLY_CHANGE_KG) {
    return null;
  }
  const roundedKg = Math.round(kg * 1000) / 1000;
  return roundedKg > 0 ? roundedKg : null;
}

/** Signed kcal added to the chosen baseline: negative cuts, positive adds. */
export function getGoalModeDailyAdjustment(
  goalMode: string,
  customPercentage: number,
  baselineTdee: number,
  weeklyChangeKg: number = 0
): number {
  if (goalMode === 'weekly') {
    const safeRate = Number.isFinite(weeklyChangeKg)
      ? Math.max(
          -MAX_GOAL_MODE_WEEKLY_CHANGE_KG,
          Math.min(MAX_GOAL_MODE_WEEKLY_CHANGE_KG, weeklyChangeKg)
        )
      : 0;
    return (safeRate * ENERGY_DENSITY_KCAL_PER_KG) / 7;
  }
  return -baselineTdee * getGoalModeAdjustment(goalMode, customPercentage);
}

/**
 * Whether a measured BMR may be used in place of a formula estimate.
 *
 * Two layers. The absolute bounds reject readings no adult can produce. The ratio
 * band then rejects readings that are only wrong *for this person* — 2400 kcal is
 * unremarkable on its own but implausible against a 1200 kcal formula estimate —
 * which is what catches unit mismatches and mis-mapped metrics that sit inside the
 * absolute range.
 *
 * When no formula estimate is available (incomplete profile) the absolute bounds
 * alone decide. That is why they must stay meaningful on their own rather than
 * relying on the ratio to do the work.
 *
 * Accepts the loose shapes these values arrive in (numeric strings from the
 * database driver, null/undefined when absent) so callers do not each re-implement
 * the parse.
 */
export function isUsableMeasuredBmr(
  value: number | string | null | undefined,
  formulaBmr?: number | null
): boolean {
  if (value === null || value === undefined || value === '') return false;
  const parsed = typeof value === 'number' ? value : parseFloat(String(value));
  if (
    !Number.isFinite(parsed) ||
    parsed < MIN_MEASURED_BMR_KCAL ||
    parsed > MAX_MEASURED_BMR_KCAL
  ) {
    return false;
  }
  if (
    formulaBmr === null ||
    formulaBmr === undefined ||
    !Number.isFinite(formulaBmr) ||
    formulaBmr <= 0
  ) {
    return true;
  }
  return (
    parsed >= formulaBmr * MEASURED_BMR_MIN_RATIO_OF_FORMULA &&
    parsed <= formulaBmr * MEASURED_BMR_MAX_RATIO_OF_FORMULA
  );
}

/**
 * Signed adjustment applied to the baseline TDEE, as a fraction.
 *
 * **Return value: positive means a deficit, negative means a surplus.** That is
 * the orientation the arithmetic needs, since callers apply it as
 * `baselineTdee * (1 - adjustment)` and the sign flows through without branching.
 *
 * Note this is the *opposite* orientation to the stored user preference. The
 * user-facing `customPercentage` follows the convention people expect from a
 * fitness app — **positive adds calories, negative cuts them** — so it is negated
 * on the way in. Migration `20260816173934` flipped existing stored values to
 * match; anything read from `user_preferences.goal_mode_custom_percentage`
 * already uses the user-facing orientation.
 */
export function getGoalModeAdjustment(
  goalMode: string,
  customPercentage: number = 0
): number {
  switch (goalMode) {
    case 'recomp':
      return 0.1;
    case 'cut':
      return 0.15;
    case 'high_cut':
      return 0.2;
    case 'lean_bulk':
      return -0.1;
    case 'bulk':
      return -0.2;
    case 'manual': {
      const clamped = Math.min(
        MAX_GOAL_MODE_PERCENTAGE,
        Math.max(-MAX_GOAL_MODE_PERCENTAGE, customPercentage)
      );
      // Negated: a positive user percentage means "eat more" = a surplus.
      return -clamped / 100;
    }
    case 'maintain':
    default:
      return 0.0;
  }
}

/**
 * Maps the onboarding "primary goal" answer onto a goal mode.
 *
 * Deliberately conservative: the gentlest option in each direction, since
 * onboarding never asks how fast the user wants to move.
 */
export function goalModeFromPrimaryGoal(primaryGoal: string): GoalMode {
  switch (primaryGoal) {
    case 'lose_weight':
      return 'cut';
    case 'gain_weight':
      return 'lean_bulk';
    case 'maintain_weight':
    default:
      return 'maintain';
  }
}

/** True for goal modes that target weight gain rather than loss. */
export function isGainGoalMode(
  goalMode: string,
  customPercentage: number = 0,
  weeklyChangeKg: number = 0
): boolean {
  if (goalMode === 'weekly') return weeklyChangeKg > 0;
  return getGoalModeAdjustment(goalMode, customPercentage) < 0;
}

export const KCAL_PER_MJ = 239;

/**
 * Oxford (Henry 2005) weight-only BMR equations, in MJ/day, by age band:
 * 18-30, 30-60 and 60+. Younger users get the 18-30 band.
 */
export function getOxfordCoefficients(
  age: number,
  gender: 'male' | 'female'
): { slope: number; intercept: number } {
  if (gender === 'male') {
    if (age < 30) return { slope: 0.0669, intercept: 2.28 };
    if (age < 60) return { slope: 0.0592, intercept: 2.48 };
    return { slope: 0.0563, intercept: 2.15 };
  }
  if (age < 30) return { slope: 0.0546, intercept: 2.33 };
  if (age < 60) return { slope: 0.0407, intercept: 2.9 };
  return { slope: 0.0424, intercept: 2.38 };
}

export type BmrCalculatorFn = (
  algorithm: string,
  weight: number,
  height: number,
  age: number,
  gender: 'male' | 'female',
  bodyFatPercentage?: number | null
) => number;

export function calculateBmr(
  algorithm: string,
  weightKg?: number | null,
  heightCm?: number | null,
  age?: number | null,
  gender?: 'male' | 'female' | null,
  bodyFatPercentage?: number | null
): number {
  if (algorithm === 'Katch-McArdle' || algorithm === 'Cunningham') {
    if (!weightKg || !bodyFatPercentage) {
      return 0;
    }
    const lbm = weightKg * (1 - bodyFatPercentage / 100);
    return algorithm === 'Katch-McArdle' ? 370 + 21.6 * lbm : 500 + 22 * lbm;
  }

  if (!weightKg || !heightCm || !age || !gender) {
    return 0;
  }

  if (algorithm === 'Revised Harris-Benedict') {
    if (gender === 'male') {
      return 13.397 * weightKg + 4.799 * heightCm - 5.677 * age + 88.362;
    } else {
      return 9.247 * weightKg + 3.098 * heightCm - 4.33 * age + 447.593;
    }
  }

  if (algorithm === 'Oxford') {
    const { slope, intercept } = getOxfordCoefficients(age, gender);
    return KCAL_PER_MJ * (slope * weightKg + intercept);
  }

  // Default: Mifflin-St Jeor
  const genderOffset = gender === 'male' ? 5 : -161;
  return 10 * weightKg + 6.25 * heightCm - 5 * age + genderOffset;
}

export function calculateMinimumMetabolism(
  weightKg: number,
  heightCm: number,
  age: number,
  gender: 'male' | 'female',
  bodyFatPercentage?: number | null,
  bmrAlgorithm: string = 'Mifflin-St Jeor',
  calculateBmrFn?: BmrCalculatorFn,
  measuredBmr?: number | null
): number {
  const activeBmrFn = calculateBmrFn || calculateBmr;
  // The formula is computed unconditionally, because a measured value is only
  // trusted once it has been checked against it.
  let formulaBmr: number;
  if (
    (bmrAlgorithm === 'Katch-McArdle' || bmrAlgorithm === 'Cunningham') &&
    bodyFatPercentage &&
    bodyFatPercentage > 0
  ) {
    const lbm = weightKg * (1 - bodyFatPercentage / 100);
    formulaBmr =
      bmrAlgorithm === 'Cunningham' ? 500 + 22 * lbm : 370 + 21.6 * lbm;
  } else {
    formulaBmr = activeBmrFn(
      bmrAlgorithm,
      weightKg,
      heightCm,
      age,
      gender,
      bodyFatPercentage
    );
  }

  return isUsableMeasuredBmr(measuredBmr, formulaBmr)
    ? (measuredBmr as number)
    : formulaBmr;
}

export type WeeklyChangeSafetyZone = 'green' | 'yellow' | 'red';

/**
 * How hard a weekly weight change is, as a share of body weight. Loss tolerates
 * a faster rate than gain: beyond ~0.5%/week, added weight is increasingly fat
 * rather than muscle, so the gain thresholds are much tighter. The one rule for
 * the calorie settings preview and the goal weight target date.
 */
export function weeklyChangeSafetyZone(
  percentOfBodyWeightPerWeek: number,
  isGain: boolean
): WeeklyChangeSafetyZone {
  const percent = Math.abs(percentOfBodyWeightPerWeek);
  const [yellowThreshold, redThreshold] = isGain ? [0.25, 0.5] : [1.0, 1.5];
  if (percent > redThreshold) return 'red';
  if (percent > yellowThreshold) return 'yellow';
  return 'green';
}

export interface CalorieTargetResult {
  target: number;
  rmr: number;
  baselineTdee: number;
  /** Signed: positive is a deficit, negative is a surplus. */
  appliedDeficit: number;
  isBelowRmr: boolean;
  isBelowAbsoluteFloor: boolean;
  absoluteFloorValue: number;
  finalTarget: number;
  insufficientHistory: boolean;
  /** Signed projection: negative is weight loss, positive is weight gain. */
  projectedWeeklyChangeKg: number;
  /** Magnitude of the projection as a percentage of body weight. Always >= 0. */
  projectedWeeklyChangePercent: number;
  /** True when the goal targets weight gain. */
  isGainGoal: boolean;
  /** Rate-of-change safety rating, thresholded per direction. */
  safetyZone: WeeklyChangeSafetyZone;
  /**
   * True when the safety floor overrode the requested target under the adaptive
   * calculation method or the weekly goal mode (including manual calculation).
   */
  wasClampedToFloor: boolean;
  /** Which floor bound: RMR, the flat absolute minimum, or a user override. */
  clampedFloorSource: 'rmr' | 'absolute' | 'custom' | null;
  /** Recommended default (the higher of RMR and the sex-specific absolute floor). */
  recommendedSafetyFloor: number;
  /** Floor that is actually enforced, or null when automatic clamping is disabled. */
  effectiveSafetyFloor: number | null;
  /**
   * Largest deficit, in percent, that still clears the safety floor.
   *
   * Present for adaptive calculation and weekly goals when the floor is enabled
   * and the baseline is known, even when the requested target clears the floor.
   * Under manual calculation this ceiling applies only to weekly targets; a
   * picker must not apply it to percentage options that bypass the floor.
   */
  maxFeasibleDeficitPercent: number | null;
}

/**
 * Whether a measured adaptive TDEE is settled enough to drive a calorie goal.
 *
 * `AdaptiveTdeeService` hands back a raw estimate at 7 qualifying days, but a goal
 * budget wants a stabler number than that. Every consumer that turns adaptive TDEE
 * into a target must ask this same question, so it lives here rather than being
 * re-expressed at each call site — they had already drifted apart once, with the
 * settings preview holding out for a mature estimate while the saved goal took the
 * raw one.
 *
 * Fails closed on an unknown fallback status. The service always populates the
 * flag, but the web types it as optional and pass it through unmodified, so a
 * partial or stale payload could otherwise let an estimate of unknown provenance
 * set someone's calorie target. Requiring an explicit `false` costs nothing when
 * the field is present and degrades to the estimated baseline when it is not.
 */
export function isAdaptiveTdeeMature(
  tdee: number | null | undefined,
  isFallback: boolean | null | undefined,
  daysOfData: number | null | undefined
): tdee is number {
  return (
    typeof tdee === 'number' &&
    Number.isFinite(tdee) &&
    tdee > 0 &&
    isFallback === false &&
    (daysOfData ?? 0) >= ADAPTIVE_TDEE_GOAL_MIN_DAYS
  );
}

export function resolveCalorieSafetyFloor(
  mode: CalorieSafetyFloorMode | string | null | undefined,
  customValue: number | null | undefined,
  standardFloor: number
): number | null {
  if (mode === 'disabled') return null;
  if (
    mode === 'custom' &&
    Number.isInteger(customValue) &&
    Number(customValue) >= MIN_CALORIE_SAFETY_FLOOR &&
    Number(customValue) <= MAX_CALORIE_SAFETY_FLOOR
  ) {
    return Number(customValue);
  }
  return standardFloor;
}

export function getRecommendedCalorieSafetyFloor(
  rmr: number,
  gender: 'male' | 'female'
): number {
  return Math.max(rmr, getClinicalCalorieMinimum(gender));
}

export function getClinicalCalorieMinimum(gender: 'male' | 'female'): number {
  return gender === 'female' ? 1200 : 1500;
}

/**
 * Whether a low-target warning is worth showing at all.
 *
 * Deliberately not gated on the calculation method. The floor only ever clamps
 * under `adaptive`, so gating on `manual` silenced the warning in exactly the
 * configurations that can land below RMR: a custom floor, or a disabled one.
 * Those are also the settings the smallest users depend on, because a clinical
 * minimum of 1200/1500 can sit above their entire maintenance.
 *
 * Callers pair this with the outcome (`finalTarget < rmr` and friends), which is
 * self-limiting: an unclamped adaptive target sits at or above its floor, so the
 * comparison is false and nothing renders.
 */
export function shouldShowCalorieSafetyWarning(goalMode: string): boolean {
  return goalMode !== 'maintain';
}

export function computeCalorieTarget({
  goalMode,
  calculationMethod,
  customPercentage,
  weeklyChangeKg = 0,
  bmr,
  activityLevelMultiplier,
  adaptiveTdee,
  adaptiveTdeeFallback,
  adaptiveTdeeDaysOfData,
  weightKg,
  heightCm,
  age,
  gender,
  bodyFatPercentage,
  bmrAlgorithm,
  currentGoalCalories,
  calculateBmrFn,
  calorieSafetyFloorMode = 'standard',
  calorieSafetyFloorValue = DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR,
  measuredBmr,
}: {
  goalMode: string;
  calculationMethod: string;
  customPercentage: number;
  weeklyChangeKg?: number;
  bmr: number;
  activityLevelMultiplier: number;
  adaptiveTdee: number | null;
  adaptiveTdeeFallback: boolean;
  adaptiveTdeeDaysOfData: number;
  weightKg: number;
  heightCm: number;
  age: number;
  gender: 'male' | 'female';
  bodyFatPercentage?: number | null;
  bmrAlgorithm?: string;
  currentGoalCalories: number;
  calculateBmrFn?: BmrCalculatorFn;
  calorieSafetyFloorMode?: CalorieSafetyFloorMode;
  calorieSafetyFloorValue?: number;
  measuredBmr?: number | null;
}): CalorieTargetResult {
  const rmr = calculateMinimumMetabolism(
    weightKg,
    heightCm,
    age,
    gender,
    bodyFatPercentage,
    bmrAlgorithm,
    calculateBmrFn,
    measuredBmr
  );
  let baselineTdee = currentGoalCalories;
  let insufficientHistory = false;

  if (calculationMethod === 'adaptive') {
    if (
      !isAdaptiveTdeeMature(
        adaptiveTdee,
        adaptiveTdeeFallback,
        adaptiveTdeeDaysOfData
      )
    ) {
      baselineTdee = Math.round(bmr * activityLevelMultiplier);
      insufficientHistory = true;
    } else {
      baselineTdee = adaptiveTdee;
    }
  }

  const dailyAdjustment = getGoalModeDailyAdjustment(
    goalMode,
    customPercentage,
    baselineTdee,
    weeklyChangeKg
  );
  const calculatedTarget = baselineTdee + dailyAdjustment;
  const isGainGoal = dailyAdjustment > 0;
  const isBelowRmr = calculatedTarget < rmr;

  const absoluteFloorValue = getClinicalCalorieMinimum(gender);
  const isBelowAbsoluteFloor = calculatedTarget < absoluteFloorValue;

  // The floor is whichever is higher: the user's own resting metabolism, or the
  // flat minimum below which hitting protein and micronutrient targets is
  // impractical. A surplus can never trip it.
  const recommendedSafetyFloor = getRecommendedCalorieSafetyFloor(rmr, gender);
  const effectiveSafetyFloor = resolveCalorieSafetyFloor(
    calorieSafetyFloorMode,
    calorieSafetyFloorValue,
    recommendedSafetyFloor
  );
  const usesSafetyFloor =
    calculationMethod === 'adaptive' || goalMode === 'weekly';
  const wasClampedToFloor =
    usesSafetyFloor &&
    effectiveSafetyFloor !== null &&
    calculatedTarget < effectiveSafetyFloor;
  const finalTarget = wasClampedToFloor
    ? Math.round(effectiveSafetyFloor)
    : Math.round(calculatedTarget);

  // Name which floor actually bound, so the UI can explain rather than just clamp.
  const usesValidCustomFloor =
    calorieSafetyFloorMode === 'custom' &&
    Number.isInteger(calorieSafetyFloorValue) &&
    calorieSafetyFloorValue >= MIN_CALORIE_SAFETY_FLOOR &&
    calorieSafetyFloorValue <= MAX_CALORIE_SAFETY_FLOOR;
  const clampedFloorSource: 'rmr' | 'absolute' | 'custom' | null =
    wasClampedToFloor
      ? usesValidCustomFloor
        ? 'custom'
        : rmr >= absoluteFloorValue
          ? 'rmr'
          : 'absolute'
      : null;

  // The largest deficit that still clears the floor. Computed whenever the floor
  // could bind — not only once it has. Adaptive calculation applies this ceiling
  // across modes; manual calculation applies it only to the weekly target.
  const maxFeasibleDeficitPercent =
    usesSafetyFloor && baselineTdee > 0 && effectiveSafetyFloor !== null
      ? Math.max(0, (1 - effectiveSafetyFloor / baselineTdee) * 100)
      : null;

  // Signed: negative is loss, positive is gain, matching how weight deltas read
  // elsewhere in the codebase. Uses the same energy density AdaptiveTdeeService
  // measures with, or the app would project consequences under a different
  // assumption than it calculates.
  const dailyEnergyBalance = finalTarget - baselineTdee;
  const projectedWeeklyChangeKg =
    (dailyEnergyBalance * 7) / ENERGY_DENSITY_KCAL_PER_KG;
  const projectedWeeklyChangePercent =
    weightKg > 0 ? (Math.abs(projectedWeeklyChangeKg) / weightKg) * 100 : 0;

  const safetyZone = weeklyChangeSafetyZone(
    projectedWeeklyChangePercent,
    isGainGoal
  );

  return {
    target: Math.round(calculatedTarget),
    rmr: Math.round(rmr),
    baselineTdee: Math.round(baselineTdee),
    appliedDeficit: Math.round(-dailyAdjustment) || 0,
    isBelowRmr,
    isBelowAbsoluteFloor,
    absoluteFloorValue,
    finalTarget,
    insufficientHistory,
    projectedWeeklyChangeKg,
    projectedWeeklyChangePercent,
    isGainGoal,
    safetyZone,
    wasClampedToFloor,
    clampedFloorSource,
    recommendedSafetyFloor: Math.round(recommendedSafetyFloor),
    effectiveSafetyFloor:
      effectiveSafetyFloor === null ? null : Math.round(effectiveSafetyFloor),
    maxFeasibleDeficitPercent,
  };
}
