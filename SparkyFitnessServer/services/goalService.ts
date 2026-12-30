import goalRepository from '../models/goalRepository.js';
import { goalCascadeEnd } from '../utils/goalCascade.js';
import weeklyGoalPlanRepository from '../models/weeklyGoalPlanRepository.js';
import userRepository from '../models/userRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import bmrService from './bmrService.js';
import goalPresetService from './goalPresetService.js';
import adaptiveTdeeService from './AdaptiveTdeeService.js';
import { loadPreferencesByDay } from './calorieRuleHistoryService.js';
import type { AdaptiveTdeeResult } from './AdaptiveTdeeService.js';
import { ageOnDay } from '../utils/dateHelpers.js';
import { log } from '../config/logging.js';
import { addDays, format, getDay, isAfter, parseISO } from 'date-fns';
import { localDateToDay, weeklyGoalPlanInForce } from '@workspace/shared';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  todayInZone,
  CALORIE_CALCULATION_CONSTANTS,
  computeCalorieTarget,
  isAdaptiveTdeeMature,
  resolveCalorieSafetyFloor,
  DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR,
  ACTIVITY_MULTIPLIERS,
  isUsableMeasuredBmr,
  isAdaptiveActivitySeparated,
  calorieCyclingPattern,
  isCalorieCyclingAvailable,
  cycleDayTarget,
  cycleWeekTargets,
  calorieCyclingDayType,
  applyCalorieCyclingMacroDelta,
  getClinicalCalorieMinimum,
  getRecommendedCalorieSafetyFloor,
  hasAnyGPerKgMacro,
  macroModeOf,
  MACRO_KEYS,
  exerciseMacroCreditApplies,
  resolveExerciseMacroTargets,
  DEFAULT_EXERCISE_MACRO_SPLIT,
  lactationEnergy,
  isMeasuredExpenditureGoal,
  normalizeCalorieGoalAdjustmentMode,
  resolveMacroGrams,
  weeklyBudgetDayTarget,
  weeklyBudgetWeek,
  addDays as addDayStrings,
  isWorkoutRefuelOn,
  workoutRefuelForDay,
  type CalorieCyclingDay,
  type WeeklyBudgetLedgerDay,
  type WeeklyCalorieBudgetDay,
  type CalorieTargetResult,
} from '@workspace/shared';
import customNutrientService from './customNutrientService.js';
import { DEFAULT_GOALS } from '../constants/goals.js';
import { Goals } from '../types/goals.js';
import {
  getDailyActivity,
  getUsualActivityCalories,
  type DailyActivity,
} from './adaptiveActivityService.js';
import * as genericHealthRepository from '../models/genericHealthRepository.js';
import {
  attachAdaptiveTdeeForEstimate,
  attachProjectionExtraKcal,
  attachWeeklyBudgetShiftKcal,
  computeCalorieBalance,
  computeExerciseMacroCredit,
  deviceProjectionTotalOf,
  projectionExtraKcal,
  resolveCalorieBurnDedupMode,
  resolveDeviceProjectionSnapshot,
  type CalorieBalanceInputs,
  type DeviceProjectionTotal,
} from './calorieBalanceService.js';
import { dbContextStorage } from '../db/poolManager.js';
import { canAccessUserData } from '../utils/permissionUtils.js';
import { getDailyNutritionTotalsRange } from '../models/reportRepository.js';

interface GoalActivityAccess {
  actorUserId?: string;
  includeCheckin?: boolean;
}

interface GoalMeasurement {
  entry_date: string | Date;
  steps?: string | number | null;
  weight?: string | number | null;
  height?: string | number | null;
  [field: string]: unknown;
}
// Helper function to calculate grams from percentages removed — shared resolveDayMacroTargets / resolveMacroGrams is used.

async function getUserGoalsForRange(
  userId: string,
  requestedStartDate: string,
  endDate: string,
  adjust = false,
  activityAccess: GoalActivityAccess = {}
) {
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const MAX_GOAL_RANGE_MS = 366 * 24 * 60 * 60 * 1000;
  const requestedMs = DATE_RE.test(requestedStartDate)
    ? +parseISO(requestedStartDate)
    : NaN;
  const endMs = DATE_RE.test(endDate) ? +parseISO(endDate) : NaN;
  if (
    Number.isNaN(requestedMs) ||
    Number.isNaN(endMs) ||
    endMs < requestedMs ||
    endMs - requestedMs > MAX_GOAL_RANGE_MS
  ) {
    throw Object.assign(new Error('Invalid or overly large goal date range.'), {
      statusCode: 400,
    });
  }

  // The weekly calorie budget needs the earlier days of the first requested
  // day's week, so the loop may start before the requested range; only the
  // requested days are returned.
  let startDate = requestedStartDate;
  type PreferencesRow = Awaited<
    ReturnType<typeof preferenceRepository.getUserPreferences>
  >;
  let budgetPreferences: PreferencesRow | null = null;
  let rulesLoaded: {
    preferencesOn: (day: string) => PreferencesRow | null;
    candidateDays: string[];
  } | null = null;
  if (adjust) {
    budgetPreferences = await preferenceRepository.getUserPreferences(userId);
    const lookbackStart = addDayStrings(requestedStartDate, -6);
    rulesLoaded = await loadPreferencesByDay(
      userId,
      budgetPreferences,
      lookbackStart,
      endDate
    );
    const rulesOn = rulesLoaded.preferencesOn;
    for (
      let day = requestedStartDate;
      day <= endDate;
      day = addDayStrings(day, 1)
    ) {
      if (rulesOn?.(day)?.weekly_calorie_budget_enabled) {
        // Six days back always covers the start of the day's week, whichever
        // day it starts on; the budget ignores days from another week.
        startDate = lookbackStart;
        break;
      }
    }
  }
  const explicitGoals = await goalRepository.getGoalsInRange(
    userId,
    startDate,
    endDate
  );
  const explicitByDate = Object.fromEntries(
    explicitGoals.map((g: Goals) => [
      // goal_date arrives from pg as a 'YYYY-MM-DD' string; use it directly so the key
      // is not shifted by new Date()/format() on a non-UTC server.
      typeof g.goal_date === 'string'
        ? g.goal_date.slice(0, 10)
        : format(g.goal_date, 'yyyy-MM-dd'),
      g,
    ])
  );
  const weeklyPlans =
    await weeklyGoalPlanRepository.getActiveWeeklyGoalPlansInRange(
      userId,
      startDate,
      // The budget looks at the plans for the rest of the last day's week.
      startDate === requestedStartDate ? endDate : addDayStrings(endDate, 6)
    );
  const presetCache: Record<string, unknown> = {};
  const getPreset = async (presetId: string) => {
    if (!presetCache[presetId]) {
      // Go through the service so the preset's `water_goal` column is mapped to
      // the `water_goal_ml` field every other goal source uses.
      presetCache[presetId] = await goalPresetService.getGoalPreset(
        presetId,
        userId
      );
    }
    return presetCache[presetId];
  };

  const fallback = await goalRepository.getMostRecentGoalBeforeDate(
    userId,
    startDate
  );

  const DAY_PRESETS = [
    'sunday_preset_id',
    'monday_preset_id',
    'tuesday_preset_id',
    'wednesday_preset_id',
    'thursday_preset_id',
    'friday_preset_id',
    'saturday_preset_id',
  ] as const;

  let currentFallback = (fallback ?? DEFAULT_GOALS) as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  let cursor = parseISO(startDate);
  const end = parseISO(endDate);

  let userProfile = null;
  let userPreferences = null;
  let allMeasurements: GoalMeasurement[] = [];

  if (adjust) {
    [userProfile, userPreferences] = await Promise.all([
      userRepository.getUserProfile(userId),
      budgetPreferences ?? preferenceRepository.getUserPreferences(userId),
    ]);
    const [initialMeasurement, rangeMeasurements] = await Promise.all([
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate(
        userId,
        startDate
      ),
      measurementRepository.getCheckInMeasurementsByDateRange(
        userId,
        startDate,
        endDate
      ),
    ]);
    allMeasurements = [
      ...(initialMeasurement ? [initialMeasurement] : []),
      ...(rangeMeasurements || []),
    ].sort(
      (a, b) =>
        new Date(b.entry_date).getTime() - new Date(a.entry_date).getTime()
    );
  }

  // The rules were loaded from six days before the requested start, which
  // covers the loop's start either way.
  const { preferencesOn, candidateDays } =
    adjust && rulesLoaded
      ? rulesLoaded
      : {
          preferencesOn: (): PreferencesRow | null => null,
          candidateDays: [startDate],
        };

  let waterEstimatedMap: Record<string, number> = {};
  let garminStepGoals: Record<string, number> = {};
  let adaptiveTdeeMap: Record<string, AdaptiveTdeeResult> = {};
  let activityByDate = new Map<string, DailyActivity>();
  let deviceTotalsByDate = new Map<string, DeviceProjectionTotal | null>();
  let usualActivityCalories: number | null = null;
  let startedCaloriesByDate: Record<string, number> | null = null;
  const actorUserId =
    activityAccess.actorUserId ??
    dbContextStorage.getStore()?.authenticatedUserId ??
    userId;
  const includeMacroCheckin =
    activityAccess.includeCheckin ??
    (actorUserId === userId
      ? true
      : await canAccessUserData(userId, 'checkin_read', actorUserId));
  // Weekly calorie budget: calories logged per day, and the ledger of the
  // days already worked out (oldest first).
  let eatenByDate = new Map<string, number>();
  let intakeByDate = new Map<string, number>();
  const budgetLedger: WeeklyBudgetLedgerDay[] = [];
  let budgetToday = '';
  if (adjust && userPreferences) {
    let anyAdaptiveDay = false;
    let anyDeviceProjectionDay = false;
    let anyExerciseMacroDay = false;
    let anyBudgetDay = false;
    let anyRefuelDay = false;
    for (
      let day = parseISO(startDate);
      !isAfter(day, end);
      day = addDays(day, 1)
    ) {
      const dayPreferences = preferencesOn(format(day, 'yyyy-MM-dd'));
      const adjustmentMode = dayPreferences?.calorie_goal_adjustment_mode;
      anyExerciseMacroDay ||= !!dayPreferences?.adjust_macros_with_exercise;
      anyBudgetDay ||= !!dayPreferences?.weekly_calorie_budget_enabled;
      anyRefuelDay ||= !!dayPreferences && isWorkoutRefuelOn(dayPreferences);
      anyAdaptiveDay ||=
        adjustmentMode === 'adaptive' ||
        dayPreferences?.goal_mode_calculation_method === 'adaptive';
      anyDeviceProjectionDay ||=
        adjustmentMode === 'tdee' || adjustmentMode === 'smart';
    }
    if (anyBudgetDay) {
      budgetToday = todayInZone(
        userPreferences.timezone || (await loadUserTimezone(userId))
      );
      const rows = (await getDailyNutritionTotalsRange(
        userId,
        startDate,
        endDate
      )) as {
        entry_date: string | Date;
        calories: string | number | null;
        food_entry_count?: number | string | null;
      }[];
      const dayOf = (row: (typeof rows)[number]) =>
        row.entry_date instanceof Date
          ? localDateToDay(row.entry_date)
          : String(row.entry_date).slice(0, 10);
      // A day with only supplements logged has no food: it stays neutral.
      eatenByDate = new Map(
        rows
          .filter((row) => Number(row.food_entry_count ?? 1) > 0)
          .map((row) => [dayOf(row), Number(row.calories) || 0])
      );
      // What was actually taken in, for what the week has used.
      intakeByDate = new Map(
        rows.map((row) => [dayOf(row), Number(row.calories) || 0])
      );
    }
    // The weekly budget counts a day's credited exercise as part of what the
    // day allowed, so it needs the same activity calories as the macro credit.
    if (anyExerciseMacroDay || anyBudgetDay || anyRefuelDay) {
      [activityByDate, usualActivityCalories] = await Promise.all([
        getDailyActivity(
          userId,
          startDate,
          endDate,
          allMeasurements,
          includeMacroCheckin,
          (day) =>
            resolveCalorieBurnDedupMode(
              preferencesOn(day)?.calorie_burn_dedup_mode
            ),
          candidateDays
        ),
        // Today and later days share the current settings, so the range's
        // last day decides whether Device Projection needs the history.
        normalizeCalorieGoalAdjustmentMode(
          preferencesOn(endDate)?.calorie_goal_adjustment_mode
        ) === 'tdee'
          ? getUsualActivityCalories(userId, {
              date: endDate,
              timezone: userPreferences.timezone || 'UTC',
              includeCheckin: includeMacroCheckin,
            })
          : null,
      ]);
      if (includeMacroCheckin && anyDeviceProjectionDay) {
        const totals =
          await genericHealthRepository.getDeviceTotalCaloriesByDateRange(
            userId,
            actorUserId,
            startDate,
            endDate
          );
        deviceTotalsByDate = new Map(
          totals.map((row) => [row.entry_date, deviceProjectionTotalOf(row)])
        );
      }
    }
    if (anyRefuelDay) {
      // Plan rows nobody started carry estimated calories and are not workouts
      // done, so they earn no refuel.
      startedCaloriesByDate =
        (await exerciseEntryRepository.getStartedExerciseCaloriesByDay(
          userId,
          startDate,
          endDate
        )) ?? null;
    }
    if (anyAdaptiveDay) {
      try {
        adaptiveTdeeMap = await adaptiveTdeeService.calculateAdaptiveTdeeRange(
          userId,
          startDate,
          endDate
        );
      } catch (err) {
        log(
          'warn',
          `goalService: Failed to bulk fetch adaptive TDEE range for ${userId} [${startDate}, ${endDate}]: ${(err as Error).message}`
        );
      }
    }
    if (userPreferences.use_garmin_step_goal && includeMacroCheckin) {
      try {
        garminStepGoals =
          await genericHealthRepository.getGarminStepGoalsByDateRange(
            userId,
            actorUserId,
            startDate,
            endDate
          );
      } catch (err) {
        log(
          'warn',
          `goalService: Garmin step goals failed for ${userId}, using the fixed goal: ${(err as Error).message}`
        );
      }
    }
    if (userPreferences.add_exercise_water_to_goal) {
      waterEstimatedMap =
        await exerciseEntryRepository.getWaterEstimatedSumForDateRange(
          userId,
          startDate,
          endDate
        );
    }
  }

  // Carried forward like getLatestCheckInMeasurementsOnOrBeforeDate (the
  // single-day path): only a positive reading counts, so a logged 0 does not
  // replace the last real weight, height or body fat.
  const getMeasurementFieldForDate = (dateStr: string, field: string) => {
    const found = allMeasurements.find((m) => {
      const mDateStr =
        m.entry_date instanceof Date
          ? localDateToDay(m.entry_date)
          : String(m.entry_date).slice(0, 10);
      return (
        mDateStr <= dateStr &&
        m[field] !== null &&
        m[field] !== undefined &&
        m[field] !== '' &&
        parseFloat(String(m[field])) > 0
      );
    });
    return found ? parseFloat(String(found[field])) : null;
  };

  // Same lookup, without carry-forward. Used for measured BMR, which is only valid
  // on the day it was recorded — carrying it forward would keep a stale reading
  // driving the goal long after syncing stopped (issue #2395).
  const getMeasurementFieldOnDate = (dateStr: string, field: string) => {
    const found = allMeasurements.find((m) => {
      const mDateStr =
        m.entry_date instanceof Date
          ? localDateToDay(m.entry_date)
          : String(m.entry_date).slice(0, 10);
      return (
        mDateStr === dateStr &&
        m[field] !== null &&
        m[field] !== undefined &&
        m[field] !== ''
      );
    });
    return found ? parseFloat(String(found[field])) : null;
  };

  // Positive exercise calories the day's adjustment mode credits, with the same
  // policy as the diary (adaptive suppression, Device Projection, active
  // calories and steps). Resting BMR is not exercise earn-back.
  const balanceInputsFor = (
    dateStr: string,
    goalCalories: number,
    dayPreferences: NonNullable<PreferencesRow>,
    extraGoalKcal: number,
    weeklyBudgetShiftKcal = 0
  ): CalorieBalanceInputs => {
    const activity = activityByDate.get(dateStr);
    return {
      date: dateStr,
      eatenCalories: 0,
      adjustedGoalCalories: goalCalories,
      weeklyBudgetShiftKcal,
      exercise: activity?.exercise ?? {
        activeCalories: 0,
        otherCalories: 0,
        activitySteps: 0,
      },
      backgroundStepCalories: activity?.backgroundStepCalories ?? 0,
      userProfile,
      userPreferences: {
        ...dayPreferences,
        include_bmr_in_net_calories: false,
      },
      extraGoalKcal,
      measurements: includeMacroCheckin
        ? {
            weight: getMeasurementFieldForDate(dateStr, 'weight'),
            height: getMeasurementFieldForDate(dateStr, 'height'),
            body_fat_percentage: getMeasurementFieldForDate(
              dateStr,
              'body_fat_percentage'
            ),
            bmr: getMeasurementFieldOnDate(dateStr, 'bmr'),
          }
        : null,
      ...resolveDeviceProjectionSnapshot({
        date: dateStr,
        timezone: userPreferences?.timezone || 'UTC',
        deviceTotal: deviceTotalsByDate.get(dateStr),
      }),
      usualActivityCalories,
    };
  };

  const exerciseCreditFor = (
    dateStr: string,
    goalCalories: number,
    dayPreferences: NonNullable<PreferencesRow>,
    extraGoalKcal: number
  ) =>
    computeExerciseMacroCredit(
      balanceInputsFor(dateStr, goalCalories, dayPreferences, extraGoalKcal)
    );

  // What the day allowed to eat: its target plus whatever the adjustment mode
  // added for the day's activity or Device Projection, with nothing eaten.
  const allowanceFor = (
    dateStr: string,
    goalCalories: number,
    dayPreferences: NonNullable<PreferencesRow>,
    extraGoalKcal: number,
    weeklyBudgetShiftKcal = 0
  ) =>
    computeCalorieBalance(
      balanceInputsFor(
        dateStr,
        goalCalories,
        dayPreferences,
        extraGoalKcal,
        weeklyBudgetShiftKcal
      )
    ).remaining;

  while (!isAfter(cursor, end)) {
    const dateStr = format(cursor, 'yyyy-MM-dd');
    let goals = explicitByDate[dateStr] ?? null;
    // A weekly goal plan already sets this weekday's goal, so calorie cycling
    // leaves the day alone (#2327).
    let usedWeeklyPlanPreset = false;
    // Calorie change from cycling; carbs take it (protein and fat stay fixed).
    let cyclingDeltaKcal = 0;
    // Calorie change from the weekly budget; carbs take it too.
    let budgetDeltaKcal = 0;
    // Calories the day's workouts added (Workout refuel); carbs take them too.
    let refuelKcal = 0;

    if (goals) {
      currentFallback = goals;
    } else {
      const weeklyPlan = weeklyGoalPlanInForce(weeklyPlans, dateStr);
      const presetId = weeklyPlan?.[DAY_PRESETS[getDay(cursor)]];
      if (presetId) {
        goals = await getPreset(presetId);
        usedWeeklyPlanPreset = Boolean(goals);
      }
    }

    if (!goals) {
      goals = currentFallback;
    }

    // Clone to avoid mutating the source in the cache or repository
    let processedGoals = { ...goals };
    // A preset may omit the water goal; keep the one already in effect before
    // falling back to the default.
    if (
      processedGoals.water_goal_ml === null ||
      processedGoals.water_goal_ml === undefined
    ) {
      processedGoals.water_goal_ml =
        currentFallback.water_goal_ml ?? DEFAULT_GOALS.water_goal_ml;
    }

    if (adjust) {
      const dayPreferences = preferencesOn(dateStr);
      let goalCalories =
        parseFloat(String(processedGoals.calories ?? '')) || 2000;
      const adjustmentMode =
        dayPreferences?.calorie_goal_adjustment_mode || 'dynamic';
      const goalMode = dayPreferences?.goal_mode || 'maintain';
      const goalModeCalculationMethod =
        dayPreferences?.goal_mode_calculation_method || 'manual';
      const goalModeCustomPercentage =
        dayPreferences?.goal_mode_custom_percentage ?? 0;
      const activityLevel = dayPreferences?.activity_level || 'not_much';
      const bmrAlgorithm = dayPreferences?.bmr_algorithm || 'Mifflin-St Jeor';
      const gender = (userProfile?.gender || 'male') as 'male' | 'female';

      const weightKg =
        getMeasurementFieldForDate(dateStr, 'weight') ||
        CALORIE_CALCULATION_CONSTANTS.DEFAULT_WEIGHT_KG;
      const heightCm =
        getMeasurementFieldForDate(dateStr, 'height') ||
        CALORIE_CALCULATION_CONSTANTS.DEFAULT_HEIGHT_CM;
      const bodyFat =
        getMeasurementFieldForDate(dateStr, 'body_fat_percentage') || undefined;
      // Exact date, not carry-forward: a measured BMR only counts on its own day.
      const measuredBmr = getMeasurementFieldOnDate(dateStr, 'bmr');

      let formulaBmr = 0;
      if (userProfile && dayPreferences) {
        const age = ageOnDay(userProfile.date_of_birth, dateStr) ?? 30;
        try {
          formulaBmr = bmrService.calculateBmr(
            bmrAlgorithm,
            weightKg,
            heightCm,
            age,
            gender,
            bodyFat
          );
        } catch (err) {
          log(
            'warn',
            `goalService: BMR calc failed for ${userId} on ${dateStr}: ${(err as Error).message}`
          );
        }
      }
      // The measured value is checked against the formula estimate when one could
      // be computed, and on the absolute bounds alone when it could not — a failed
      // or impossible formula must not discard an otherwise good reading.
      const bmr =
        dayPreferences?.use_external_bmr &&
        isUsableMeasuredBmr(measuredBmr, formulaBmr || null)
          ? (measuredBmr as number)
          : formulaBmr;

      // Mirror DashboardService exactly: use user's actual activity multiplier, not hardcoded
      const activityMultiplier = ACTIVITY_MULTIPLIERS[activityLevel] || 1.2;
      const staticTdee = Math.round(bmr * activityMultiplier);
      // Offset = how far the stored goal sits above/below the static TDEE estimate
      const calorieGoalOffset = bmr > 0 ? goalCalories - staticTdee : 0;

      // Always fetch adaptive TDEE when either:
      //   - calorie_goal_adjustment_mode is 'adaptive' (base goal shifts with adaptive TDEE)
      //   - goalModeCalculationMethod is 'adaptive' (deficit applied on top of adaptive TDEE)
      let adaptiveTdeeData: {
        tdee: number;
        isFallback: boolean;
        daysOfData: number;
        activityAdjustedTdee?: number;
      } | null = null;
      if (
        adjustmentMode === 'adaptive' ||
        goalModeCalculationMethod === 'adaptive'
      ) {
        adaptiveTdeeData = adaptiveTdeeMap[dateStr] || null;
        if (!adaptiveTdeeData) {
          try {
            adaptiveTdeeData = (await adaptiveTdeeService.calculateAdaptiveTdee(
              userId,
              dateStr
            )) as { tdee: number; isFallback: boolean; daysOfData: number };
          } catch (err) {
            log(
              'warn',
              `goalService: Adaptive TDEE fetch failed for ${userId} on ${dateStr}: ${(err as Error).message}`
            );
          }
        }
      }

      // Expose the settled Adaptive TDEE to the daily fat-loss estimate (#1992)
      // without adding it to the serialized goals response.
      if (
        includeMacroCheckin &&
        adaptiveTdeeData &&
        isAdaptiveTdeeMature(
          adaptiveTdeeData.tdee,
          adaptiveTdeeData.isFallback,
          adaptiveTdeeData.daysOfData
        )
      ) {
        attachAdaptiveTdeeForEstimate(processedGoals, adaptiveTdeeData.tdee);
      }

      // Apply adaptive TDEE base adjustment.
      if (adjustmentMode === 'adaptive' && adaptiveTdeeData && bmr > 0) {
        // Hold the estimated baseline until the measured estimate is settled, the
        // same test computeCalorieTarget applies below. Without it this path
        // budgeted against a raw 7-day estimate that the settings preview was
        // still rejecting, so the goal and the preview disagreed.
        const adaptiveBaseline = isAdaptiveTdeeMature(
          adaptiveTdeeData.tdee,
          adaptiveTdeeData.isFallback,
          adaptiveTdeeData.daysOfData
        )
          ? adaptiveTdeeData.tdee
          : Math.round(bmr * activityMultiplier);
        const adaptiveGoal = Math.round(adaptiveBaseline + calorieGoalOffset);
        const adaptiveGoalFloor = resolveCalorieSafetyFloor(
          dayPreferences?.calorie_safety_floor_mode,
          dayPreferences?.calorie_safety_floor_value,
          DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR
        );
        goalCalories =
          adaptiveGoalFloor === null
            ? adaptiveGoal
            : Math.max(adaptiveGoalFloor, adaptiveGoal);
      }

      // Apply goal mode deficit AND baseline replacement.
      // Must always run when bmr > 0 — even for 'maintain' — so that
      // calculationMethod='adaptive' replaces the stored goal with the
      // adaptive TDEE baseline (matches CalculationSettings preview).
      // A weekly offset on a saved manual baseline does not need a BMR estimate.
      // Keep the existing prerequisite for adaptive full-day budgeting.
      const hasWeeklyManualBaseline =
        goalMode === 'weekly' &&
        goalModeCalculationMethod === 'manual' &&
        goalCalories > 0;
      const targetBeforeMode = goalCalories;
      let targetResult: CalorieTargetResult | null = null;
      if (bmr > 0 || hasWeeklyManualBaseline) {
        const age = userProfile
          ? (ageOnDay(userProfile.date_of_birth, dateStr) ?? 30)
          : 30;
        targetResult = computeCalorieTarget({
          goalMode,
          calculationMethod: goalModeCalculationMethod,
          customPercentage: goalModeCustomPercentage,
          weeklyChangeKg: dayPreferences?.goal_mode_weekly_change_kg ?? 0,
          bmr,
          activityLevelMultiplier: activityMultiplier,
          adaptiveTdee: adaptiveTdeeData
            ? isAdaptiveActivitySeparated(
                adjustmentMode,
                goalModeCalculationMethod,
                dayPreferences?.adaptive_activity_separate
              )
              ? (adaptiveTdeeData.activityAdjustedTdee ?? adaptiveTdeeData.tdee)
              : adaptiveTdeeData.tdee
            : null,
          adaptiveTdeeFallback: adaptiveTdeeData
            ? (adaptiveTdeeData.isFallback ?? true)
            : true,
          adaptiveTdeeDaysOfData: adaptiveTdeeData
            ? (adaptiveTdeeData.daysOfData ?? 0)
            : 0,
          weightKg,
          heightCm,
          age,
          gender,
          bodyFatPercentage: bodyFat,
          bmrAlgorithm,
          currentGoalCalories: goalCalories,
          calculateBmrFn: bmrService.calculateBmr,
          calorieSafetyFloorMode:
            dayPreferences?.calorie_safety_floor_mode || 'standard',
          calorieSafetyFloorValue:
            dayPreferences?.calorie_safety_floor_value ||
            DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR,
          // computeCalorieTarget re-validates this against its own formula estimate
          // before letting it become the RMR safety floor.
          measuredBmr:
            dayPreferences?.use_external_bmr &&
            isUsableMeasuredBmr(measuredBmr, formulaBmr || null)
              ? measuredBmr
              : undefined,
        });
        goalCalories = targetResult.finalTarget;
      }

      // Extra calories while breastfeeding (#1929). After the safety floor, so
      // a clamped target does not swallow it, and before cycling, so the
      // week's high and low days include it.
      const lactation = lactationEnergy({
        day: dateStr,
        mode: dayPreferences?.breastfeeding_mode,
        babyBirthDate: dayPreferences?.breastfeeding_baby_birth_date,
        overrideKcal: dayPreferences?.breastfeeding_kcal_override,
        expenditureMeasured:
          bmr > 0 &&
          isMeasuredExpenditureGoal({
            adjustmentMode,
            calculationMethod: goalModeCalculationMethod,
            tdee: adaptiveTdeeData?.tdee,
            isFallback: adaptiveTdeeData?.isFallback,
            daysOfData: adaptiveTdeeData?.daysOfData,
          }),
      });
      goalCalories += lactation.addedKcal;
      attachProjectionExtraKcal(processedGoals, lactation.calculatedKcal);
      if (lactation.status !== 'off' && actorUserId === userId) {
        // The amounts encode the mode, the age band and any override, so only
        // the owner receives the breastfeeding breakdown.
        processedGoals.breastfeeding = lactation;
      }

      // Calorie cycling (#2327): spread the weekly budget over the weekdays.
      const cyclingPattern = dayPreferences
        ? calorieCyclingPattern(dayPreferences)
        : null;
      const floor = dayPreferences
        ? (targetResult?.effectiveSafetyFloor ??
          resolveCalorieSafetyFloor(
            dayPreferences.calorie_safety_floor_mode,
            dayPreferences.calorie_safety_floor_value,
            bmr > 0
              ? getRecommendedCalorieSafetyFloor(bmr, gender)
              : getClinicalCalorieMinimum(gender)
          ))
        : null;
      const uncycledTarget = goalCalories;
      if (cyclingPattern && dayPreferences) {
        const baseTarget = Math.round(goalCalories);
        let cycling: CalorieCyclingDay = {
          status: 'active',
          baseTarget,
          target: baseTarget,
          delta: 0,
          dayType: 'even',
          floor,
          clampedToFloor: false,
        };
        if (usedWeeklyPlanPreset) {
          cycling = { ...cycling, status: 'paused_weekly_plan' };
        } else if (!isCalorieCyclingAvailable(dayPreferences)) {
          cycling = { ...cycling, status: 'paused_earn_back' };
        } else {
          const day = cycleDayTarget({
            baseTarget,
            offsets: cyclingPattern,
            weekday: getDay(cursor),
            floor,
          });
          cycling = {
            ...cycling,
            target: day.target,
            delta: day.delta,
            dayType: calorieCyclingDayType(day.delta),
            clampedToFloor: day.clampedToFloor,
          };
          cyclingDeltaKcal = day.target - goalCalories;
          goalCalories = day.target;
        }
        processedGoals.calorie_cycling = cycling;
      }

      // Weekly calorie budget: carry the week's earlier over- or under-eating
      // over the days left. Applied after cycling and weekly plans, so the week's
      // budget is the sum of those days' targets and a planned high day is not
      // overeating.
      const budgeted = !!dayPreferences?.weekly_calorie_budget_enabled;
      const plannedTarget = Math.round(goalCalories);
      let budget: WeeklyCalorieBudgetDay | null = null;
      if (budgeted && dayPreferences) {
        const firstDayOfWeek = Number(dayPreferences.first_day_of_week) || 0;
        // The targets the rest of the week is planned at, from this day's own
        // base target and rules, so a later change never moves a past day.
        const cycledWeek =
          cyclingPattern && isCalorieCyclingAvailable(dayPreferences)
            ? cycleWeekTargets({
                baseTarget: uncycledTarget,
                offsets: cyclingPattern,
                floor,
              })
            : null;
        const { weekEnd } = weeklyBudgetWeek(dateStr, firstDayOfWeek);
        const laterTargets: number[] = [];
        for (
          let later = addDayStrings(dateStr, 1);
          later <= weekEnd;
          later = addDayStrings(later, 1)
        ) {
          const weekday = getDay(parseISO(later));
          const planned = weeklyGoalPlanInForce(weeklyPlans, later)?.[
            DAY_PRESETS[weekday]
          ];
          // A day on a weekly plan keeps the target of its own preset.
          const presetGoals = planned
            ? ((await getPreset(planned)) as { calories?: unknown } | null)
            : null;
          const presetKcal = Math.round(Number(presetGoals?.calories));
          const cycled = planned ? null : cycledWeek?.[weekday]?.target;
          let laterKcal = cycled ?? Math.round(uncycledTarget);
          // The preset's calories count only when they are the baseline (a
          // manual target or none computed); then the goal mode, the safety
          // floor and breastfeeding treat that day as they treat this one.
          if (
            presetKcal > 0 &&
            (targetResult === null || goalModeCalculationMethod === 'manual')
          ) {
            const modeDelta = targetResult
              ? targetResult.finalTarget - targetBeforeMode
              : 0;
            laterKcal =
              Math.max(presetKcal + modeDelta, floor ?? 0) +
              lactation.addedKcal;
          }
          laterTargets.push(laterKcal);
        }
        budget = weeklyBudgetDayTarget({
          date: dateStr,
          today: budgetToday,
          firstDayOfWeek,
          baseTarget: plannedTarget,
          laterTargets,
          floor,
          maxShiftPercent: Number(
            dayPreferences.weekly_calorie_budget_max_shift_percent
          ),
          ledger: budgetLedger,
        });
        budgetDeltaKcal = budget.target - goalCalories;
        goalCalories = budget.target;
        // Device Projection swaps the target for its own: keep the change.
        attachWeeklyBudgetShiftKcal(processedGoals, budgetDeltaKcal);
      }

      // Workout refuel: part of the day's logged workouts on top of an adaptive
      // target, which is the same on a workout day and a rest day. After the
      // safety floor, so a target held at the floor still gets all of it.
      // The day's counted workout calories, but never more than the workouts
      // actually started.
      const countedKcal =
        activityByDate.get(dateStr)?.exercise.otherCalories ?? 0;
      const refuelInput = startedCaloriesByDate
        ? Math.min(countedKcal, startedCaloriesByDate[dateStr] ?? 0)
        : countedKcal;
      const refuel = dayPreferences
        ? workoutRefuelForDay(dayPreferences, refuelInput)
        : null;
      if (refuel) {
        refuelKcal = refuel.addedKcal;
        goalCalories += refuelKcal;
        processedGoals.workout_refuel = refuel;
      }

      if (dayPreferences) {
        const extraKcal = projectionExtraKcal(processedGoals);
        const plannedAllowance = budgeted
          ? Math.round(
              allowanceFor(dateStr, plannedTarget, dayPreferences, extraKcal)
            )
          : plannedTarget;
        // Device Projection may hold a reduction at the safety floor, so the
        // shift that counts is the one the day's balance actually applies.
        let appliedShift = budget?.shift ?? 0;
        if (budget && appliedShift !== 0) {
          appliedShift = Math.round(
            allowanceFor(
              dateStr,
              plannedTarget + appliedShift,
              dayPreferences,
              extraKcal,
              appliedShift
            ) - plannedAllowance
          );
        }
        if (budget && dateStr >= requestedStartDate) {
          // Refuel belongs to the day it was earned on: it raises what the day
          // allows, and the budget never spreads it.
          const heldAtFloor = appliedShift !== budget.shift;
          processedGoals.weekly_calorie_budget = {
            ...budget,
            shift: appliedShift,
            baseTarget: budget.baseTarget + refuelKcal,
            target: budget.baseTarget + appliedShift + refuelKcal,
            weekBudget: budget.weekBudget + refuelKcal,
            limitedBy: heldAtFloor ? 'floor' : budget.limitedBy,
          };
        }
        // What the day allowed counts its credited exercise or refuel, so a
        // workout is counted once, on its own day.
        const eaten = eatenByDate.get(dateStr);
        budgetLedger.push({
          date: dateStr,
          budgeted,
          allowance: refuelKcal + plannedAllowance,
          eaten: eaten === undefined ? null : eaten,
          intake: intakeByDate.get(dateStr) ?? null,
          shift: appliedShift,
          shiftWeekStart: budget?.weekStart,
        });
      }

      processedGoals.calories = goalCalories;
    }

    const hasPercentageMacro = MACRO_KEYS.some(
      (m) => macroModeOf(processedGoals, m) === 'percentage'
    );
    const hasGPerKgMacro = hasAnyGPerKgMacro(processedGoals);
    const dayPreferences = adjust ? preferencesOn(dateStr) : null;
    // A custom split (#1955) also moves gram goals.
    const creditApplies = exerciseMacroCreditApplies(
      processedGoals,
      dayPreferences ?? {}
    );
    if (hasPercentageMacro || hasGPerKgMacro || creditApplies) {
      // Grams follow the day's target before cycling; cycling then moves only carbs.
      const macroCalories =
        Number(processedGoals.calories) -
        cyclingDeltaKcal -
        budgetDeltaKcal -
        refuelKcal;
      let exerciseCredit = 0;
      if (creditApplies && dayPreferences) {
        exerciseCredit = exerciseCreditFor(
          dateStr,
          macroCalories,
          dayPreferences,
          projectionExtraKcal(processedGoals)
        );
      }
      const rawDayWeight =
        adjust &&
        dayPreferences?.auto_update_macros_with_weigh_in &&
        includeMacroCheckin
          ? getMeasurementFieldForDate(dateStr, 'weight')
          : null;
      const dayWeightKg =
        rawDayWeight !== null && rawDayWeight !== undefined
          ? Number(rawDayWeight)
          : null;
      const resolvedMacros = resolveExerciseMacroTargets({
        creditKcal: exerciseCredit,
        splitMode: dayPreferences?.exercise_macro_split_mode ?? 'goal',
        split:
          dayPreferences?.exercise_macro_split ?? DEFAULT_EXERCISE_MACRO_SPLIT,
        goal: processedGoals,
        macroCalories,
        dietaryFiber: Number(processedGoals.dietary_fiber) || 0,
        autoUpdateWithWeighIn:
          !!dayPreferences?.auto_update_macros_with_weigh_in,
        dayWeightKg,
      });
      processedGoals = {
        ...processedGoals,
        protein: resolvedMacros.protein,
        carbs: resolvedMacros.carbs,
        fat: resolvedMacros.fat,
      };
      const { added } = resolvedMacros;
      if (added.protein > 0 || added.carbs > 0 || added.fat > 0) {
        processedGoals.exercise_macro_added = added;
      }
    }
    // Cycling and the weekly budget both move carbs first (then fat, protein).
    const carbDeltaKcal = cyclingDeltaKcal + budgetDeltaKcal;
    if (carbDeltaKcal !== 0 && Number.isFinite(Number(processedGoals.carbs))) {
      const cycledMacros = applyCalorieCyclingMacroDelta(
        {
          protein: Number(processedGoals.protein),
          carbs: Number(processedGoals.carbs),
          fat: Number(processedGoals.fat),
        },
        carbDeltaKcal
      );
      processedGoals.protein = cycledMacros.protein;
      processedGoals.carbs = cycledMacros.carbs;
      processedGoals.fat = cycledMacros.fat;
    }

    // No carb target stays no carb target.
    if (refuelKcal > 0 && Number(processedGoals.carbs) > 0) {
      const addedCarbs = Math.round((refuelKcal / 4) * 10) / 10;
      processedGoals.carbs = Number(processedGoals.carbs) + addedCarbs;
      processedGoals.exercise_macro_added = {
        protein: 0,
        carbs: addedCarbs,
        fat: 0,
      };
    }

    // Adjust water goal by exercise water loss if preference is enabled
    if (adjust && userPreferences?.add_exercise_water_to_goal) {
      const waterLoss = waterEstimatedMap[dateStr] || 0;
      if (waterLoss > 0) {
        const baseWaterGoal =
          processedGoals.water_goal_ml ?? DEFAULT_GOALS.water_goal_ml ?? 1920;
        processedGoals = {
          ...processedGoals,
          water_goal_ml: Number(baseWaterGoal) + waterLoss,
        };
      }
    }

    // Only in adjusted goals: the goal editors read the unadjusted ones, so
    // saving them never replaces the person's own step goal with Garmin's.
    const garminStepGoal = garminStepGoals[dateStr];
    if (garminStepGoal) {
      processedGoals = { ...processedGoals, target_steps: garminStepGoal };
    }

    if (!includeMacroCheckin) {
      processedGoals = {
        ...processedGoals,
        protein_g_per_kg: null,
        carbs_g_per_kg: null,
        fat_g_per_kg: null,
        macro_reference_weight_kg: null,
      };
    }

    if (dateStr >= requestedStartDate) result[dateStr] = processedGoals;
    cursor = addDays(cursor, 1);
  }

  return result;
}

async function getUserGoals(
  targetUserId: string,
  selectedDate: string,
  endDate?: string,
  adjust = false,
  activityAccess: GoalActivityAccess = {}
) {
  try {
    if (!targetUserId) {
      log(
        'error',
        'getUserGoals: targetUserId is undefined. Returning default goals.'
      );
      return DEFAULT_GOALS;
    }
    if (endDate) {
      return getUserGoalsForRange(
        targetUserId,
        selectedDate,
        endDate,
        adjust,
        activityAccess
      );
    }
    const rangeGoals = await getUserGoalsForRange(
      targetUserId,
      selectedDate,
      selectedDate,
      adjust,
      activityAccess
    );
    return rangeGoals[selectedDate] || DEFAULT_GOALS;
  } catch (error) {
    log(
      'error',
      `Error fetching goals for user ${targetUserId} on ${selectedDate}:`,
      error
    );
    throw error;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function manageGoalTimeline(authenticatedUserId: string, goalData: any) {
  try {
    const {
      p_start_date,
      p_cascade,
      p_calories,
      p_protein,
      p_carbs,
      p_fat,
      p_water_goal_ml,
      p_saturated_fat,
      p_polyunsaturated_fat,
      p_monounsaturated_fat,
      p_trans_fat,
      p_cholesterol,
      p_sodium,
      p_potassium,
      p_dietary_fiber,
      p_sugars,
      p_vitamin_a,
      p_vitamin_c,
      p_calcium,
      p_iron,
      p_caffeine_mg,
      p_alcohol_g,
      p_added_sugars,
      p_target_exercise_calories_burned,
      p_target_exercise_duration_minutes,
      p_target_steps,
      p_protein_percentage,
      p_carbs_percentage,
      p_fat_percentage,
      p_protein_g_per_kg,
      p_carbs_g_per_kg,
      p_fat_g_per_kg,
      p_macro_reference_weight_kg,
      p_breakfast_percentage,
      p_lunch_percentage,
      p_dinner_percentage,
      p_snacks_percentage,
      custom_meal_percentages,
      custom_nutrients,
    } = goalData;
    log(
      'debug',
      `manageGoalTimeline - Received goalData: ${JSON.stringify(goalData)}`
    );
    log('debug', `manageGoalTimeline - p_water_goal_ml: ${p_water_goal_ml}`);
    // Helper to convert NaN to 0 for numeric fields, or null if specified
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cleanNumber = (value: any, allow_null = false) => {
      log(
        'debug',
        `cleanNumber: Input value: ${value}, type: ${typeof value}, allow_null: ${allow_null}`
      );
      if (value === null || value === undefined) {
        log(
          'debug',
          `cleanNumber: Value is null/undefined, returning ${allow_null ? null : 0}`
        );
        return allow_null ? null : 0;
      }
      const num = Number(value);
      if (isNaN(num)) {
        log(
          'debug',
          `cleanNumber: Value is NaN, returning ${allow_null ? null : 0}`
        );
        return allow_null ? null : 0;
      }
      log('debug', `cleanNumber: Returning cleaned number: ${num}`);
      return num;
    };
    const cleanedProteinPct = cleanNumber(p_protein_percentage, true);
    const cleanedCarbsPct = cleanNumber(p_carbs_percentage, true);
    const cleanedFatPct = cleanNumber(p_fat_percentage, true);
    const roundGPerKg = (val: number | null) =>
      val === null ? null : Math.round(val * 1000) / 1000;
    let cleanedProteinGPerKg =
      cleanedProteinPct !== null
        ? null
        : roundGPerKg(cleanNumber(p_protein_g_per_kg, true));
    let cleanedCarbsGPerKg =
      cleanedCarbsPct !== null
        ? null
        : roundGPerKg(cleanNumber(p_carbs_g_per_kg, true));
    let cleanedFatGPerKg =
      cleanedFatPct !== null
        ? null
        : roundGPerKg(cleanNumber(p_fat_g_per_kg, true));
    for (const rate of [
      cleanedProteinGPerKg,
      cleanedCarbsGPerKg,
      cleanedFatGPerKg,
    ]) {
      if (rate !== null && (rate < 0 || rate > 999.999)) {
        const err = new Error(
          'g/kg macro rate must be between 0 and 999.999.'
        ) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
    }
    let refWeightKg = cleanNumber(p_macro_reference_weight_kg, true);
    const actorUserId =
      dbContextStorage.getStore()?.authenticatedUserId ?? authenticatedUserId;
    if (
      actorUserId !== authenticatedUserId &&
      cleanedProteinGPerKg === null &&
      cleanedCarbsGPerKg === null &&
      cleanedFatGPerKg === null &&
      refWeightKg === null
    ) {
      const hasCheckinRead = await canAccessUserData(
        authenticatedUserId,
        'checkin_read',
        actorUserId
      );
      if (!hasCheckinRead) {
        const existingGoals = (await getUserGoalsForRange(
          authenticatedUserId,
          p_start_date,
          p_start_date,
          false,
          { includeCheckin: true }
        )) as Record<string, Record<string, unknown>>;
        const existingGoal = existingGoals[p_start_date];
        if (existingGoal) {
          const sameGrams = (incoming: unknown, existing: unknown) =>
            Math.round(Number(incoming) || 0) ===
            Math.round(Number(existing) || 0);
          if (
            cleanedProteinPct === null &&
            existingGoal.protein_g_per_kg !== null &&
            existingGoal.protein_g_per_kg !== undefined &&
            sameGrams(p_protein, existingGoal.protein)
          ) {
            cleanedProteinGPerKg = Number(existingGoal.protein_g_per_kg);
          }
          if (
            cleanedCarbsPct === null &&
            existingGoal.carbs_g_per_kg !== null &&
            existingGoal.carbs_g_per_kg !== undefined &&
            sameGrams(p_carbs, existingGoal.carbs)
          ) {
            cleanedCarbsGPerKg = Number(existingGoal.carbs_g_per_kg);
          }
          if (
            cleanedFatPct === null &&
            existingGoal.fat_g_per_kg !== null &&
            existingGoal.fat_g_per_kg !== undefined &&
            sameGrams(p_fat, existingGoal.fat)
          ) {
            cleanedFatGPerKg = Number(existingGoal.fat_g_per_kg);
          }
          if (
            (cleanedProteinGPerKg !== null ||
              cleanedCarbsGPerKg !== null ||
              cleanedFatGPerKg !== null) &&
            existingGoal.macro_reference_weight_kg !== null &&
            existingGoal.macro_reference_weight_kg !== undefined
          ) {
            refWeightKg = Number(existingGoal.macro_reference_weight_kg);
          }
        }
      }
    }
    const anyGPerKg =
      cleanedProteinGPerKg !== null ||
      cleanedCarbsGPerKg !== null ||
      cleanedFatGPerKg !== null;
    if (anyGPerKg && (!refWeightKg || refWeightKg <= 0)) {
      const latestMeasurement =
        await measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate(
          authenticatedUserId,
          p_start_date
        );
      const latestW = Number(latestMeasurement?.weight);
      refWeightKg = Number.isFinite(latestW) && latestW > 0 ? latestW : null;
    }
    if (!anyGPerKg) {
      refWeightKg = null;
    } else if (refWeightKg !== null) {
      refWeightKg = Math.round(refWeightKg * 1000) / 1000;
      if (refWeightKg <= 0 || refWeightKg > 999.999) {
        const err = new Error(
          'macro_reference_weight_kg must be between 0 and 999.999.'
        ) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
    }

    const resolveOneMacro = (
      macro: 'protein' | 'carbs' | 'fat',
      grams: unknown,
      pct: number | null,
      gPerKg: number | null
    ) => {
      if (pct !== null) {
        return resolveMacroGrams({
          macro,
          mode: 'percentage',
          value: pct,
          calories: Number(p_calories) || 0,
          dietaryFiber: Number(p_dietary_fiber) || 0,
        });
      }
      if (gPerKg !== null && refWeightKg !== null && refWeightKg > 0) {
        return resolveMacroGrams({
          macro,
          mode: 'g_per_kg',
          value: gPerKg,
          referenceWeightKg: refWeightKg,
        });
      }
      return grams;
    };

    const protein_to_store = resolveOneMacro(
      'protein',
      p_protein,
      cleanedProteinPct,
      cleanedProteinGPerKg
    );
    const carbs_to_store = resolveOneMacro(
      'carbs',
      p_carbs,
      cleanedCarbsPct,
      cleanedCarbsGPerKg
    );
    const fat_to_store = resolveOneMacro(
      'fat',
      p_fat,
      cleanedFatPct,
      cleanedFatGPerKg
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const blankToNull = (value: any) =>
      typeof value === 'string' && value.trim() === '' ? null : value;
    const activeCustomNutrients =
      await customNutrientService.getCustomNutrients(authenticatedUserId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const activeNames = new Set(activeCustomNutrients.map((n: any) => n.name));
    const filteredCustomNutrients = {};
    if (custom_nutrients && typeof custom_nutrients === 'object') {
      Object.entries(custom_nutrients).forEach(([name, value]) => {
        if (activeNames.has(name)) {
          // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
          filteredCustomNutrients[name] = value;
        } else {
          log(
            'debug',
            `manageGoalTimeline: Filtering out inactive custom nutrient: ${name}`
          );
        }
      });
    }
    const goalPayload = {
      user_id: authenticatedUserId,
      goal_date: p_start_date,
      calories: cleanNumber(p_calories),
      protein: cleanNumber(protein_to_store),
      carbs: cleanNumber(carbs_to_store),
      fat: cleanNumber(fat_to_store),
      // A blank input means "no water goal", not 0.
      water_goal_ml: cleanNumber(
        typeof p_water_goal_ml === 'string' && p_water_goal_ml.trim() === ''
          ? null
          : p_water_goal_ml,
        true
      ),
      saturated_fat: cleanNumber(p_saturated_fat),
      polyunsaturated_fat: cleanNumber(p_polyunsaturated_fat),
      monounsaturated_fat: cleanNumber(p_monounsaturated_fat),
      trans_fat: cleanNumber(p_trans_fat),
      cholesterol: cleanNumber(p_cholesterol),
      sodium: cleanNumber(p_sodium),
      potassium: cleanNumber(p_potassium),
      dietary_fiber: cleanNumber(p_dietary_fiber),
      sugars: cleanNumber(p_sugars),
      vitamin_a: cleanNumber(p_vitamin_a),
      vitamin_c: cleanNumber(p_vitamin_c),
      calcium: cleanNumber(p_calcium),
      iron: cleanNumber(p_iron),
      // Like water: a missing or blank caffeine/alcohol goal means "no limit set",
      // not a limit of 0 (both are tracked as maximums).
      caffeine_mg: cleanNumber(blankToNull(p_caffeine_mg), true),
      alcohol_g: cleanNumber(blankToNull(p_alcohol_g), true),
      // Omitted (older client) leaves the stored ceiling alone, like steps.
      added_sugars:
        p_added_sugars === undefined
          ? undefined
          : cleanNumber(blankToNull(p_added_sugars), true),
      target_exercise_calories_burned: cleanNumber(
        p_target_exercise_calories_burned
      ),
      target_exercise_duration_minutes: cleanNumber(
        p_target_exercise_duration_minutes
      ),
      // Blank means "no steps goal", not 0; omitted (older client) leaves the
      // stored goal alone.
      target_steps:
        p_target_steps === undefined
          ? undefined
          : cleanNumber(blankToNull(p_target_steps), true),
      protein_percentage: cleanedProteinPct,
      carbs_percentage: cleanedCarbsPct,
      fat_percentage: cleanedFatPct,
      protein_g_per_kg: cleanedProteinGPerKg,
      carbs_g_per_kg: cleanedCarbsGPerKg,
      fat_g_per_kg: cleanedFatGPerKg,
      macro_reference_weight_kg: refWeightKg,
      breakfast_percentage: cleanNumber(p_breakfast_percentage, true),
      lunch_percentage: cleanNumber(p_lunch_percentage, true),
      dinner_percentage: cleanNumber(p_dinner_percentage, true),
      snacks_percentage: cleanNumber(p_snacks_percentage, true),
      custom_meal_percentages: custom_meal_percentages || {},
      custom_nutrients: filteredCustomNutrients,
    };
    // If cascade is false, or if editing a past date, only update that specific date
    if (
      !p_cascade ||
      p_start_date < todayInZone(await loadUserTimezone(authenticatedUserId))
    ) {
      log(
        'debug',
        `manageGoalTimeline - Upserting single goal for date: ${p_start_date}. Final payload before upsert: ${JSON.stringify(goalPayload)}`
      );
      await goalRepository.upsertGoal(goalPayload);
      return { message: 'Goal for the specified date updated successfully.' };
    } else {
      // For today or future dates with cascade: delete 6 months and insert new goals
      log(
        'info',
        `manageGoalTimeline - Updating goal for today or future date: ${p_start_date}. Applying 6-month cascade. Final payload before upsert: ${JSON.stringify(goalPayload)}`
      );
      // An omitted field keeps the stored value only on conflict, and the
      // delete below removes the row it would conflict with: carry the value
      // in force on the start day into the replacement.
      const omittedFields = (['added_sugars', 'target_steps'] as const).filter(
        (field) => goalPayload[field] === undefined
      );
      if (omittedFields.length > 0) {
        const goalInForce =
          (await goalRepository.getGoalByDate(
            authenticatedUserId,
            p_start_date
          )) ??
          (await goalRepository.getMostRecentGoalBeforeDate(
            authenticatedUserId,
            p_start_date
          ));
        for (const field of omittedFields) {
          goalPayload[field] = goalInForce?.[field] ?? null;
        }
      }
      // Delete existing goals in the range to prevent conflicts and ensure clean slate
      await goalRepository.deleteGoalsInRange(
        authenticatedUserId,
        p_start_date,
        goalCascadeEnd(p_start_date)
      );
      // Insert the new goal, which will act as the template for the cascade
      await goalRepository.upsertGoal(goalPayload);
      // The getMostRecentGoalBeforeDate function will now handle the cascading logic,
      // so we don't need to loop and insert for every single day.
      // We also remove the default goal to ensure this new goal becomes the baseline.
      await goalRepository.deleteDefaultGoal(authenticatedUserId);
      return { message: 'Goal timeline managed successfully with cascade.' };
    }
  } catch (error) {
    log(
      'error',
      `Error managing goal timeline for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
export { getUserGoals };
export { getUserGoalsForRange };
export { manageGoalTimeline };
export default {
  getUserGoals,
  getUserGoalsForRange,
  manageGoalTimeline,
};
