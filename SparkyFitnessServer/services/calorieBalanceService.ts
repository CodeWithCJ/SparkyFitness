import bmrService from './bmrService.js';
import { deviceRestingSoFar, projectDayBurn } from './dayBurnProjection.js';
import type { DeviceTotalCaloriesSourceRow } from '../utils/deviceTotalCalories.js';
import { log } from '../config/logging.js';
import { ageOnDay } from '../utils/dateHelpers.js';
import type {
  ExerciseSessionResponse,
  CalorieBalance,
  CalorieGoalAdjustmentMode,
  LactationEnergy,
} from '@workspace/shared';
import {
  CALORIE_CALCULATION_CONSTANTS,
  instantHourMinute,
  instantToDay,
  entryCaloriesCounted,
  countedActivitySteps,
  resolveExerciseCalories,
  computeSparkyfitnessBurned,
  computeCaloriesRemaining,
  computeCalorieProgress,
  getGoalModeDailyAdjustment,
  getClinicalCalorieMinimum,
  getRecommendedCalorieSafetyFloor,
  isUsableMeasuredBmr,
  resolveCalorieSafetyFloor,
  DEFAULT_CALORIE_BURN_DEDUP_MODE,
  deduplicateExerciseCalorieBurn,
  resolveCalorieBurnDedupMode,
  type CalorieBurnDedupEntry,
  type CalorieBurnDedupMode,
  isAdaptiveEarnBackSuppressed,
  isAdaptiveActivitySeparated,
  estimateFatChangeFromDeficit,
} from '@workspace/shared';

/**
 * The one implementation of "what is this day's calorie balance".
 *
 * Extracted from `dailySummaryService` so the per-date path (the Diary, web and mobile)
 * and the ranged path (Reports) cannot compute it differently. Issue #2094 was reopened
 * because the Reports page carried its own copy in the browser: it summed every exercise
 * entry instead of taking `resolveExerciseCalories`' max(), never saw step calories, and
 * ignored `include_bmr_in_net_calories` entirely. Three inputs, three divergences. A
 * second implementation of this rule always drifts, so there is deliberately only one,
 * and it is pure -- every input arrives as an argument.
 */

export interface CalorieBalanceUserProfile {
  date_of_birth?: string | null;
  gender?: string | null;
}

export interface CalorieBalanceUserPreferences {
  adaptive_activity_separate?: boolean | null;
  timezone?: string | null;
  activity_level?: string | null;
  bmr_algorithm?: string | null;
  include_bmr_in_net_calories?: boolean | null;
  /** Opt-in for letting a synced/measured BMR replace the chosen formula. */
  use_external_bmr?: boolean | null;
  calorie_goal_adjustment_mode?: CalorieGoalAdjustmentMode | string | null;
  exercise_calorie_percentage?: number | null;
  tdee_allow_negative_adjustment?: boolean | null;
  goal_mode?: string | null;
  goal_mode_calculation_method?: string | null;
  goal_mode_custom_percentage?: number | null;
  goal_mode_weekly_change_kg?: number | null;
  calorie_safety_floor_mode?: string | null;
  calorie_safety_floor_value?: number | null;
}

export interface CalorieBalanceMeasurements {
  weight?: string | number | null;
  height?: string | number | null;
  body_fat_percentage?: string | number | null;
  bmr?: string | number | null;
}

export interface ExerciseCalorieStats {
  activeCalories: number;
  otherCalories: number;
  activitySteps: number;
}

export interface FoodEntryCalorieLike {
  calories?: number | null;
  quantity?: number;
  serving_size?: number | null;
}

export interface CalorieBalanceInputs {
  /** The calendar day balanced, 'YYYY-MM-DD'. */
  date: string;
  /** Food + supplement kcal for the day, already scaled by quantity/serving size. */
  eatenCalories: number;
  /** The day's exercise entries, split by source. */
  exercise: ExerciseCalorieStats;
  /** kcal from steps no logged workout accounts for. 0 when checkin is not permitted. */
  backgroundStepCalories: number;
  /** The `adjust=true` calorie goal from goalService for this day. */
  adjustedGoalCalories: number;
  userProfile: CalorieBalanceUserProfile | null;
  userPreferences: CalorieBalanceUserPreferences | null;
  /** Latest measurement on or before the day. Drives the BMR formula. */
  measurements: CalorieBalanceMeasurements | null;
  /** Device total (resting + active) calories accumulated for this day, from one source (see `pickDeviceTotalPerDay`). */
  deviceTotalCalories?: number | null;
  /** Fraction of the day elapsed when the cumulative device total was captured. */
  deviceTotalDayFraction?: number | null;
  /**
   * The resting part of the device total, when its own source reports one
   * with it (Garmin). Null otherwise, so BMR is used.
   */
  deviceRestingCalories?: number | null;
  /**
   * The person's usual everyday activity outside workouts, for a day in progress
   * (see `getUsualActivityCalories`). Null uses their activity level.
   */
  usualActivityCalories?: number | null;
  /**
   * Fraction of the day elapsed, 0..1. Used only by the tdee/smart projection.
   * See `resolveDayFraction` -- pass 1 for a completed day.
   */
  dayFraction: number;
  /**
   * Energy the device total cannot include, such as breast milk (#1929). Added
   * to the Device Projection target; other modes already have it in the goal.
   */
  extraGoalKcal?: number;
  /**
   * The weekly calorie budget's change to the day's target. Device Projection
   * replaces the target with its own, so it adds this back on top.
   */
  weeklyBudgetShiftKcal?: number;
  /** Settled Adaptive TDEE for the day, when the goal used it (#1992 estimate). */
  adaptiveTdeeKcal?: number | null;
  /**
   * Whether the caller may see owner-only milk energy in the estimate. Defaults
   * to true; family viewers must not infer it from the new balance (#1992).
   */
  includeExtraGoalKcalInEstimate?: boolean;
  /**
   * Whether the caller may use check-in-derived Adaptive TDEE in the estimate.
   * Defaults to true; viewers without check-in access must not infer it (#1992).
   */
  includeAdaptiveTdeeInEstimate?: boolean;
}

const PROJECTION_EXTRA_KCAL = Symbol('projectionExtraKcal');
const ADAPTIVE_TDEE_FOR_ESTIMATE = Symbol('adaptiveTdeeForEstimate');

/**
 * Attach `extraGoalKcal` on a goals object without exposing owner-only
 * metadata (such as breastfeeding breakdown) in serialized responses.
 */
export function attachProjectionExtraKcal(
  goals: object,
  extraKcal: number
): void {
  if (extraKcal > 0) {
    (goals as Record<symbol, number>)[PROJECTION_EXTRA_KCAL] = extraKcal;
  }
}

/** The `extraGoalKcal` of a day, read from that day's adjusted goals. */
/**
 * Attach the day's settled Adaptive TDEE to its adjusted goals without putting
 * it in the serialized response. The daily summary uses it for the fat-loss
 * estimate so the Diary matches the Adaptive TDEE it shows beside the goal.
 */
export function attachAdaptiveTdeeForEstimate(
  goals: object,
  tdee: number
): void {
  if (Number.isFinite(tdee) && tdee > 0) {
    (goals as Record<symbol, number>)[ADAPTIVE_TDEE_FOR_ESTIMATE] = tdee;
  }
}

/** The Adaptive TDEE attached to adjusted goals, or null when none was settled. */
export function adaptiveTdeeForEstimateOf(goals: unknown): number | null {
  if (goals && typeof goals === 'object') {
    const attached = (goals as Record<symbol, number | undefined>)[
      ADAPTIVE_TDEE_FOR_ESTIMATE
    ];
    if (typeof attached === 'number' && Number.isFinite(attached)) {
      return attached;
    }
  }
  return null;
}

const WEEKLY_BUDGET_SHIFT_KCAL = Symbol('weeklyBudgetShiftKcal');

/**
 * Attach the weekly calorie budget's change to a day's adjusted goals, so
 * Device Projection, which replaces the target with its own, can keep it.
 */
export function attachWeeklyBudgetShiftKcal(
  goals: object,
  shiftKcal: number
): void {
  if (Number.isFinite(shiftKcal) && shiftKcal !== 0) {
    (goals as Record<symbol, number>)[WEEKLY_BUDGET_SHIFT_KCAL] = shiftKcal;
  }
}

/** The weekly budget change attached to adjusted goals, or 0. */
export function weeklyBudgetShiftKcal(goals: unknown): number {
  if (goals && typeof goals === 'object') {
    const attached = (goals as Record<symbol, number | undefined>)[
      WEEKLY_BUDGET_SHIFT_KCAL
    ];
    if (typeof attached === 'number' && Number.isFinite(attached)) {
      return attached;
    }
  }
  return 0;
}

export function projectionExtraKcal(goals: unknown): number {
  if (goals && typeof goals === 'object') {
    const attached = (goals as Record<symbol, number | undefined>)[
      PROJECTION_EXTRA_KCAL
    ];
    if (typeof attached === 'number' && Number.isFinite(attached)) {
      return attached;
    }
  }
  return (
    (goals as { breastfeeding?: LactationEnergy } | null | undefined)
      ?.breastfeeding?.calculatedKcal ?? 0
  );
}

export interface BmrInputs {
  age: number;
  gender: string;
  weightKg: number;
  heightCm: number;
  bodyFatPercentage?: number;
}

/**
 * The body inputs the BMR formula uses on `date`, with the defaults applied.
 * Shared with the daily summary so the Diary explains the BMR with these same
 * values. Age is taken on that day, so a birthday does not move past days.
 */
export function resolveBmrInputs(
  userProfile: CalorieBalanceUserProfile | null,
  measurements: CalorieBalanceMeasurements | null,
  date: string
): BmrInputs {
  return {
    age: ageOnDay(userProfile?.date_of_birth, date) ?? 30,
    gender: userProfile?.gender || 'male',
    weightKg:
      parseFloat(String(measurements?.weight ?? '')) ||
      CALORIE_CALCULATION_CONSTANTS.DEFAULT_WEIGHT_KG,
    heightCm:
      parseFloat(String(measurements?.height ?? '')) ||
      CALORIE_CALCULATION_CONSTANTS.DEFAULT_HEIGHT_CM,
    bodyFatPercentage: measurements?.body_fat_percentage
      ? parseFloat(String(measurements.body_fat_percentage))
      : undefined,
  };
}

/** A synced device summary logs under this exercise name. */
const ACTIVE_CALORIES_EXERCISE_NAME = 'Active Calories';

/**
 * How much of `date` has elapsed, for the tdee/smart end-of-day projection.
 *
 * A finished day needs no extrapolation -- its actual burn *is* its full-day burn -- so
 * any past day returns 1 and is therefore reproducible. Reading the wall clock for a past
 * day (which is what this code did before) made the same historical day report different
 * numbers at 6am and at 11pm, and made it impossible for Reports to ever agree with the
 * Diary. Today keeps the live clock so the last point on a chart matches the Diary at the
 * same instant.
 */
export function resolveDayFraction(
  date: string,
  tz: string,
  now: Date = new Date()
): number {
  const today = instantToDay(now, tz);
  if (date < today) return 1;

  const { hour, minute } = instantHourMinute(now, tz);
  return (hour * 60 + minute) / (24 * 60);
}

export interface DeviceProjectionTotal {
  totalCalories?: number | string | null;
  restingCalories?: number | string | null;
  capturedAt?: Date | string | null;
}

/** The Device Projection input for a day's device total row. */
export function deviceProjectionTotalOf(
  row: DeviceTotalCaloriesSourceRow | undefined
): DeviceProjectionTotal | null {
  return row
    ? {
        totalCalories: row.total_calories,
        restingCalories: row.resting_calories,
        capturedAt: row.captured_at,
      }
    : null;
}

export interface DeviceProjectionSnapshotInputs {
  date: string;
  timezone: string;
  deviceTotal?: DeviceProjectionTotal | null;
  now?: Date;
}

/**
 * Prepares the shared clock-sensitive inputs for Device Projection.
 *
 * The device total is cumulative, so today's resting part is scaled to the
 * whole day from the instant that value was captured. Completed days are final
 * and resolve to a fraction of 1 through `resolveDayFraction`.
 */
export function resolveDeviceProjectionSnapshot({
  date,
  timezone,
  deviceTotal,
  now = new Date(),
}: DeviceProjectionSnapshotInputs): Pick<
  CalorieBalanceInputs,
  | 'deviceTotalCalories'
  | 'deviceRestingCalories'
  | 'deviceTotalDayFraction'
  | 'dayFraction'
> {
  const dayFraction = resolveDayFraction(date, timezone, now);
  const isCompletedDay = date < instantToDay(now, timezone);
  const capturedAt = deviceTotal?.capturedAt
    ? new Date(deviceTotal.capturedAt)
    : null;
  const hasValidCaptureTime =
    capturedAt !== null && Number.isFinite(capturedAt.getTime());
  const totalCalories = Number(deviceTotal?.totalCalories);
  const total =
    Number.isFinite(totalCalories) && totalCalories > 0 ? totalCalories : null;

  return {
    deviceTotalCalories: total,
    deviceRestingCalories: deviceRestingSoFar(
      total,
      Number(deviceTotal?.restingCalories)
    ),
    deviceTotalDayFraction: isCompletedDay
      ? 1
      : hasValidCaptureTime
        ? resolveDayFraction(date, timezone, capturedAt)
        : dayFraction,
    dayFraction,
  };
}

/**
 * Splits a day's exercise sessions into the three sums the balance needs.
 *
 * The device's "Active Calories" summary is kept apart from logged workouts because it
 * already includes them -- adding the two is the double count behind #2094. Preset
 * sessions fold wholesale into `otherCalories`: a preset is a user-built workout, so its
 * children are logged exercise regardless of what any child happens to be named.
 */
interface ExerciseBurnEntrySource {
  id?: string | null;
  entry_date?: string | null;
  entry_time?: string | null;
  duration_minutes?: number | null;
  calories_burned?: number | null;
  calories_applied?: number | null;
  source?: string | null;
  category?: string | null;
  name?: string | null;
  steps?: number | null;
  exercise_snapshot?: {
    name?: string | null;
    category?: string | null;
  } | null;
}

export { resolveCalorieBurnDedupMode };

function toCalorieBurnEntry(
  entry: ExerciseBurnEntrySource,
  fallbackId: string,
  fallbackName: string | null,
  fallbackDate: string | null
): CalorieBurnDedupEntry {
  const snapshot = entry.exercise_snapshot;
  const duration = Number(entry.duration_minutes);
  return {
    id: entry.id ?? fallbackId,
    entryDate: entry.entry_date ?? fallbackDate ?? null,
    startTime: entry.entry_time ?? null,
    durationMinutes:
      Number.isFinite(duration) && duration > 0 ? duration : null,
    caloriesBurned: Number(entry.calories_burned) || 0,
    caloriesApplied:
      entry.calories_applied === null || entry.calories_applied === undefined
        ? null
        : Number(entry.calories_applied),
    source: entry.source ?? null,
    name: entry.name ?? snapshot?.name ?? fallbackName,
    category: entry.category ?? snapshot?.category ?? null,
  };
}

export interface ExerciseCalorieAnnotationResult {
  sessions: ExerciseSessionResponse[];
  stats: ExerciseCalorieStats;
}

/**
 * Applies the user's calorie-burn deduplication mode to a day's session tree
 * (#2613), returning the stats for the calorie balance and copies of the
 * sessions annotated with `calorie_counted` / `deduplicated_by`.
 *
 * The device's daily "Active Calories" summary is left out of the overlap
 * check because the balance already takes max(summary, logged + steps) rather
 * than summing them. Preset children always count as logged workouts, the
 * same split the ranged SQL uses.
 */
export function applyExerciseCalorieBurnDedup(
  sessions: readonly ExerciseSessionResponse[],
  mode: CalorieBurnDedupMode = DEFAULT_CALORIE_BURN_DEDUP_MODE
): ExerciseCalorieAnnotationResult {
  let activeCalories = 0;
  const activitySteps = countedActivitySteps(sessions);
  const burnEntries: CalorieBurnDedupEntry[] = [];
  const refs: Array<{ sessionIndex: number; exerciseIndex: number | null }> =
    [];

  sessions.forEach((session, sessionIndex) => {
    if (session.type === 'individual') {
      const source = session as unknown as ExerciseBurnEntrySource;
      if (session.name === ACTIVE_CALORIES_EXERCISE_NAME) {
        activeCalories += entryCaloriesCounted(session);
        return;
      }
      const index = burnEntries.length;
      burnEntries.push(
        toCalorieBurnEntry(
          source,
          `individual:${index}`,
          session.name ?? null,
          session.entry_date ?? null
        )
      );
      refs.push({ sessionIndex, exerciseIndex: null });
    } else {
      session.exercises.forEach((exercise, exerciseIndex) => {
        const source = exercise as unknown as ExerciseBurnEntrySource;
        burnEntries.push(
          toCalorieBurnEntry(
            source,
            `preset:${sessionIndex}:${exerciseIndex}`,
            session.name ?? null,
            session.entry_date ?? null
          )
        );
        refs.push({ sessionIndex, exerciseIndex });
      });
    }
  });

  const dedup = deduplicateExerciseCalorieBurn(burnEntries, { mode });
  let otherCalories = 0;
  const statusByRef = new Map<
    string,
    { calorieCounted: boolean; deduplicatedBy: string | null }
  >();
  dedup.entriesWithStatus.forEach((status, index) => {
    otherCalories += status.caloriesCounted;
    const ref = refs[index];
    if (!ref) return;
    statusByRef.set(`${ref.sessionIndex}:${ref.exerciseIndex ?? -1}`, {
      calorieCounted: status.calorieCounted,
      deduplicatedBy: status.deduplicatedBy,
    });
  });

  const stats: ExerciseCalorieStats = {
    activeCalories,
    otherCalories,
    activitySteps,
  };

  if (mode === 'off') {
    return { sessions: [...sessions], stats };
  }

  const annotatedSessions = sessions.map(
    (session, sessionIndex): ExerciseSessionResponse => {
      if (session.type === 'individual') {
        const status = statusByRef.get(`${sessionIndex}:-1`);
        if (!status) return session;
        return {
          ...session,
          calorie_counted: status.calorieCounted,
          deduplicated_by: status.deduplicatedBy,
        };
      }
      return {
        ...session,
        exercises: session.exercises.map((exercise, exerciseIndex) => {
          const status = statusByRef.get(`${sessionIndex}:${exerciseIndex}`);
          if (!status) return exercise;
          return {
            ...exercise,
            calorie_counted: status.calorieCounted,
            deduplicated_by: status.deduplicatedBy,
          };
        }),
      };
    }
  );

  return { sessions: annotatedSessions, stats };
}

export function extractExerciseStats(
  sessions: readonly ExerciseSessionResponse[],
  dedupMode: CalorieBurnDedupMode = DEFAULT_CALORIE_BURN_DEDUP_MODE
): ExerciseCalorieStats {
  return applyExerciseCalorieBurnDedup(sessions, dedupMode).stats;
}

export interface ExerciseCalorieEntryRow {
  id: string;
  entry_date: string;
  entry_time?: string | null;
  duration_minutes?: number | null;
  calories_burned?: number | null;
  calories_applied?: number | null;
  source?: string | null;
  exercise_name?: string | null;
  category?: string | null;
  exercise_preset_entry_id?: string | null;
  steps?: number | null;
}

export interface DailyExerciseCalorieSplitRow {
  entry_date: string;
  active_calories: number;
  other_calories: number;
  activity_steps: number;
}

/**
 * Turns ranged per-entry rows into the same per-day active/logged/step split
 * `getDailyExerciseCalorieSplitRange` returns, with overlapping logged
 * workouts deduplicated for the chosen mode (#2613).
 */
export function buildDailyExerciseCalorieSplitRows(
  rows: readonly ExerciseCalorieEntryRow[],
  mode:
    | CalorieBurnDedupMode
    | ((date: string) => CalorieBurnDedupMode) = DEFAULT_CALORIE_BURN_DEDUP_MODE
): DailyExerciseCalorieSplitRow[] {
  const byDate = new Map<string, ExerciseCalorieEntryRow[]>();
  for (const row of rows) {
    const list = byDate.get(row.entry_date);
    if (list) list.push(row);
    else byDate.set(row.entry_date, [row]);
  }

  return [...byDate.keys()].sort().map((date) => {
    const dayRows = byDate.get(date) ?? [];
    let activeCalories = 0;
    let activitySteps = 0;
    const burnEntries: CalorieBurnDedupEntry[] = [];
    for (const row of dayRows) {
      activitySteps += Number(row.steps) || 0;
      const isActiveSummary =
        row.exercise_name === ACTIVE_CALORIES_EXERCISE_NAME &&
        !row.exercise_preset_entry_id;
      if (isActiveSummary) {
        activeCalories +=
          Number(row.calories_applied ?? row.calories_burned) || 0;
        continue;
      }
      const duration = Number(row.duration_minutes);
      burnEntries.push({
        id: row.id,
        entryDate: date,
        startTime: row.entry_time ?? null,
        durationMinutes:
          Number.isFinite(duration) && duration > 0 ? duration : null,
        caloriesBurned: Number(row.calories_burned) || 0,
        caloriesApplied:
          row.calories_applied === null || row.calories_applied === undefined
            ? null
            : Number(row.calories_applied),
        source: row.source ?? null,
        name: row.exercise_name ?? null,
        category: row.category ?? null,
      });
    }
    const dayMode = typeof mode === 'function' ? mode(date) : mode;
    const dedup = deduplicateExerciseCalorieBurn(burnEntries, {
      mode: dayMode,
    });
    return {
      entry_date: date,
      active_calories: activeCalories,
      other_calories: dedup.totalBurnedCalories,
      activity_steps: activitySteps,
    };
  });
}

/**
 * Scales per-serving calorie values by the logged quantity.
 *
 * Split out so the ranged path can feed an already-summed per-day figure from the
 * reports nutrition query instead of re-fetching every food entry for every day.
 */
export function sumFoodEntryCalories(
  entries: readonly FoodEntryCalorieLike[]
): number {
  return entries.reduce((sum, entry) => {
    const cal = entry.calories || 0;
    const qty = entry.quantity || 0;
    const servingSize = entry.serving_size || 100;
    return sum + (cal * qty) / servingSize;
  }, 0);
}

/**
 * Calculates daily energy totals, the effective goal, and remaining calories.
 * Adaptive targets with a positive BMR already include full-day expenditure, so
 * Dynamic and Percentage modes do not add activity or optional BMR credit again.
 * Without a positive BMR, those modes keep their existing earn-back behavior.
 * Explicit Device Projection modes continue to use their device-based goal.
 */
export function computeCalorieBalance({
  date,
  eatenCalories,
  exercise,
  backgroundStepCalories,
  adjustedGoalCalories,
  userProfile,
  userPreferences,
  measurements,
  deviceTotalCalories,
  deviceTotalDayFraction,
  deviceRestingCalories,
  usualActivityCalories,
  dayFraction,
  extraGoalKcal = 0,
  weeklyBudgetShiftKcal: budgetShiftKcal = 0,
  adaptiveTdeeKcal = null,
  includeExtraGoalKcalInEstimate = true,
  includeAdaptiveTdeeInEstimate = true,
}: CalorieBalanceInputs): CalorieBalance {
  // 1. BMR
  let bmr = 0;
  const activityLevel = userPreferences?.activity_level || 'not_much';
  const includeInNet = userPreferences?.include_bmr_in_net_calories || false;

  if (userProfile && userPreferences) {
    const bmrAlgorithm = userPreferences.bmr_algorithm || 'Mifflin-St Jeor';
    const { age, gender, weightKg, heightCm, bodyFatPercentage } =
      resolveBmrInputs(userProfile, measurements, date);

    try {
      bmr = bmrService.calculateBmr(
        bmrAlgorithm,
        weightKg,
        heightCm,
        age,
        gender,
        bodyFatPercentage
      );
    } catch (error: unknown) {
      log(
        'warn',
        `calorieBalanceService: BMR calc failed: ${(error as Error).message}`
      );
    }
  }

  // 1b. Measured BMR override — when a measured BMR was recorded on this day
  // (smart scale, health provider sync, or manual check-in entry), prefer it over
  // the formula. `measurements.bmr` is resolved for this exact date, never carried
  // forward, so "measured" always means a reading actually taken on the day shown.
  // `bmr` still holds the formula estimate here, which is what the measured value
  // is sanity-checked against.
  let bmrSource: 'formula' | 'measured' = 'formula';
  if (
    userPreferences?.use_external_bmr &&
    isUsableMeasuredBmr(measurements?.bmr, bmr)
  ) {
    bmr = parseFloat(String(measurements!.bmr));
    bmrSource = 'measured';
  }

  // 2. Resolve exercise calories (3-tier fallback). max(active, logged + steps) —
  // never the sum, because a device's "Active Calories" already contains both.
  const resolved = resolveExerciseCalories(
    exercise.otherCalories,
    exercise.activeCalories,
    backgroundStepCalories
  );

  const exerciseCaloriesBurned = resolved.calories;
  const bmrCalories = includeInNet && bmr ? bmr : 0;
  const totalBurned = exerciseCaloriesBurned + bmrCalories;
  const netCalories = eatenCalories - totalBurned;

  // 3. Goal adjustment — the goal itself is already calculated by goalService.
  const adjustmentMode = (userPreferences?.calorie_goal_adjustment_mode ||
    'dynamic') as CalorieGoalAdjustmentMode;
  const exerciseCaloriePercentage =
    userPreferences?.exercise_calorie_percentage ?? 100;
  const allowNegativeAdjustment =
    userPreferences?.tdee_allow_negative_adjustment ?? false;

  const sparkyfitnessBurned = computeSparkyfitnessBurned(bmr, activityLevel);
  let goalCalories = adjustedGoalCalories;

  // The whole day's burn: Device Projection's TDEE, and maintenance in every mode.
  const dayBurn = projectDayBurn({
    bmr,
    activityLevel,
    activityCalories: exerciseCaloriesBurned,
    workoutCalories: exercise.otherCalories,
    deviceTotalCalories,
    deviceRestingCalories,
    deviceTotalDayFraction: deviceTotalDayFraction ?? dayFraction,
    dayFraction,
    usualActivityCalories,
  });

  let tdeeAdjustment = 0;
  let tdeeProjection: CalorieBalance['tdeeProjection'] = null;
  if (adjustmentMode === 'tdee' || adjustmentMode === 'smart') {
    const projectedBurn = dayBurn.burn;
    const goalModeAdjustment = getGoalModeDailyAdjustment(
      userPreferences?.goal_mode || 'maintain',
      userPreferences?.goal_mode_custom_percentage ?? 0,
      projectedBurn,
      userPreferences?.goal_mode_weekly_change_kg ?? 0
    );
    let projectedTarget = Math.round(projectedBurn + goalModeAdjustment);
    // The safety floor in force. Adaptive and weekly goals hold the projection
    // at it; a weekly budget reduction respects it in every goal mode.
    const gender = userProfile?.gender === 'female' ? 'female' : 'male';
    const holdsProjectionAtFloor =
      userPreferences?.goal_mode_calculation_method === 'adaptive' ||
      userPreferences?.goal_mode === 'weekly';
    let projectionFloor: number | null = null;
    if (holdsProjectionAtFloor || budgetShiftKcal < 0) {
      const safetyFloor = resolveCalorieSafetyFloor(
        userPreferences?.calorie_safety_floor_mode,
        userPreferences?.calorie_safety_floor_value,
        bmr > 0
          ? getRecommendedCalorieSafetyFloor(bmr, gender)
          : getClinicalCalorieMinimum(gender)
      );
      if (safetyFloor !== null) {
        projectionFloor = Math.round(safetyFloor);
        if (holdsProjectionAtFloor) {
          projectedTarget = Math.max(projectedTarget, projectionFloor);
        }
      }
    }
    projectedTarget += extraGoalKcal;
    // A reduction stops at the floor, but never lifts a target already below it.
    const shiftedTarget = projectedTarget + budgetShiftKcal;
    projectedTarget =
      budgetShiftKcal < 0 && projectionFloor !== null
        ? Math.max(
            shiftedTarget,
            Math.min(projectedTarget, projectionFloor + extraGoalKcal)
          )
        : shiftedTarget;
    const projectedTargetAdjustment = projectedTarget - adjustedGoalCalories;

    // The device's own figures are the TDEE baseline Device Projection selects,
    // so they may move the target in either direction. The BMR-based estimate
    // keeps the existing opt-in for downward moves.
    tdeeAdjustment = dayBurn.fromDevice
      ? projectedTargetAdjustment
      : allowNegativeAdjustment
        ? projectedTargetAdjustment
        : Math.max(0, projectedTargetAdjustment);
    goalCalories = adjustedGoalCalories + tdeeAdjustment;
    tdeeProjection = {
      projectedBurn,
      baselineBurn: sparkyfitnessBurned,
      adjustment: tdeeAdjustment,
      targetCalories: goalCalories,
      // 'health_connect_total' means any device total now (Garmin and Polar
      // too); the value stays because older apps check for it.
      source: dayBurn.fromDevice ? 'health_connect_total' : 'active_plus_bmr',
      ...(dayBurn.dayInProgress
        ? { dayInProgress: dayBurn.dayInProgress }
        : {}),
    };
  }

  // 4. Remaining & progress
  // Adaptive targets already use full-day expenditure, including activity and
  // resting energy (also when falling back to BMR x activity level). Crediting
  // either again would erase the intended deficit. Explicit Device Projection
  // still replaces that target with its own full-day estimate above.
  const budgetMode =
    bmr > 0 &&
    isAdaptiveEarnBackSuppressed(
      adjustmentMode,
      userPreferences?.goal_mode_calculation_method,
      userPreferences?.adaptive_activity_separate
    )
      ? 'adaptive'
      : adjustmentMode;
  const remaining = computeCaloriesRemaining({
    mode: budgetMode,
    // TDEE mode expresses its live target as base goal + adjustment. Passing
    // the already-adjusted live goal here would apply the adjustment twice.
    goalCalories:
      adjustmentMode === 'tdee' || adjustmentMode === 'smart'
        ? adjustedGoalCalories
        : goalCalories,
    eatenCalories,
    // The learned baseline already includes resting expenditure. Only today's
    // resolved activity is earned back; BMR remains in the reporting statistics.
    netCalories:
      bmr > 0 &&
      isAdaptiveActivitySeparated(
        adjustmentMode,
        userPreferences?.goal_mode_calculation_method,
        userPreferences?.adaptive_activity_separate
      )
        ? eatenCalories - exerciseCaloriesBurned
        : netCalories,
    exerciseCaloriesBurned,
    bmrCalories,
    exerciseCaloriePercentage,
    tdeeAdjustment,
  });

  const progress = computeCalorieProgress(eatenCalories, remaining);

  // Maintenance (#3933) and the daily fat-loss estimate (#1992) share one
  // full-day expenditure. Device Projection's burn is what the goal shows in
  // tdee/smart modes, so it comes first. Otherwise the settled Adaptive TDEE
  // when the goal used one, else the same whole-day estimate Device Projection
  // makes (`projectDayBurn`), so a morning reads as the day ahead rather than
  // the burn so far. Device Projection and the estimate add unmeasured milk
  // energy (#1929); Adaptive TDEE already includes it as measured expenditure.
  // Both need a known BMR, and the fat-loss line also needs logged intake,
  // because an empty day would read as a large deficit. Neither may widen what
  // a family viewer can infer: strip milk energy for non-owners and Adaptive
  // TDEE unless the caller may read check-in data.
  const estimateExtraGoalKcal = includeExtraGoalKcalInEstimate
    ? extraGoalKcal
    : 0;
  const estimateAdaptiveTdeeKcal = includeAdaptiveTdeeInEstimate
    ? adaptiveTdeeKcal
    : null;
  const adaptiveMaintenance =
    !tdeeProjection && estimateAdaptiveTdeeKcal && estimateAdaptiveTdeeKcal > 0
      ? estimateAdaptiveTdeeKcal
      : null;
  const estimatedExpenditure =
    bmr > 0 ? (adaptiveMaintenance ?? dayBurn.burn + estimateExtraGoalKcal) : 0;
  const fatLossEstimate =
    bmr > 0
      ? estimateFatChangeFromDeficit(estimatedExpenditure, eatenCalories)
      : null;
  const isPartialDay = dayFraction < 1;

  return {
    eaten: Math.round(eatenCalories),
    burned: Math.round(totalBurned),
    remaining: Math.round(remaining),
    goal: Math.round(goalCalories),
    net: Math.round(netCalories),
    progress: Math.round(progress),
    bmr: Math.round(bmr),
    bmrSource,
    exerciseSource: resolved.source,
    tdeeProjection,
    ...(fatLossEstimate
      ? {
          fatLossEstimate: {
            ...fatLossEstimate,
            isPartialDay,
          },
        }
      : {}),
    ...(estimatedExpenditure > 0
      ? {
          maintenance: {
            calories: Math.round(estimatedExpenditure),
            remaining: Math.round(estimatedExpenditure - eatenCalories),
            source: adaptiveMaintenance !== null ? 'adaptive' : 'day_estimate',
            isPartialDay,
          },
        }
      : {}),
  };
}

/** Positive budget earned from activity, excluding resting-only projection changes. */
export function computeExerciseMacroCredit(
  inputs: CalorieBalanceInputs
): number {
  const activity = resolveExerciseCalories(
    inputs.exercise.otherCalories,
    inputs.exercise.activeCalories,
    inputs.backgroundStepCalories
  ).calories;
  if (activity <= 0) return 0;
  const macroInputs: CalorieBalanceInputs = {
    ...inputs,
    eatenCalories: 0,
    userPreferences: {
      ...inputs.userPreferences,
      include_bmr_in_net_calories: false,
    },
  };
  const actual = computeCalorieBalance(macroInputs);
  // The same day without its activity. The device only counts when it decided
  // the actual day (its resting burn, its total as the floor, or a finished
  // day's total), and then less only the logged activity inside its total:
  // never below its own resting part, so activity it never counted takes
  // nothing off, and everyday movement it counted earns nothing. Device
  // figures the actual day rejected stay rejected.
  const projection = actual.tdeeProjection;
  const usedDevice = projection?.source === 'health_connect_total';
  const deviceResting = usedDevice
    ? deviceRestingSoFar(
        inputs.deviceTotalCalories,
        inputs.deviceRestingCalories
      )
    : null;
  const totalWithoutActivity = usedDevice
    ? Math.max(
        deviceResting ?? 0,
        Number(inputs.deviceTotalCalories) - activity
      )
    : null;
  const withoutActivity = computeCalorieBalance({
    ...macroInputs,
    exercise: { activeCalories: 0, otherCalories: 0, activitySteps: 0 },
    backgroundStepCalories: 0,
    deviceTotalCalories: totalWithoutActivity,
    // Only a resting part the actual day used, so BMR stays BMR.
    deviceRestingCalories:
      projection?.dayInProgress?.restingSource === 'device'
        ? deviceResting
        : null,
  });
  return Math.max(
    0,
    actual.remaining -
      Math.max(inputs.adjustedGoalCalories, withoutActivity.remaining)
  );
}
