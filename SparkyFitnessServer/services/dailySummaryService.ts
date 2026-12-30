import goalService from './goalService.js';
import foodEntryService from './foodEntryService.js';
import { getExerciseEntriesByDateV2 } from './exerciseEntryHistoryService.js';
import measurementRepository from '../models/measurementRepository.js';
import hydrationTotalsService from './hydrationTotalsService.js';
import foodRepository from '../models/foodMisc.js';
import userRepository from '../models/userRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import calorieRuleHistoryRepository from '../models/calorieRuleHistoryRepository.js';
import {
  calorieBurnDedupModeOnDay,
  preferencesOnDay,
} from './calorieRuleHistoryService.js';
import * as genericHealthRepository from '../models/genericHealthRepository.js';
import { getUsualActivityCalories } from './adaptiveActivityService.js';
import { log } from '../config/logging.js';
import {
  computeCalorieBalance,
  adaptiveTdeeForEstimateOf,
  applyExerciseCalorieBurnDedup,
  deviceProjectionTotalOf,
  projectionExtraKcal,
  weeklyBudgetShiftKcal,
  resolveBmrInputs,
  resolveDeviceProjectionSnapshot,
  sumFoodEntryCalories,
} from './calorieBalanceService.js';
import type {
  CalorieCyclingDay,
  ExerciseSessionResponse,
  WeeklyCalorieBudgetDay,
  LactationEnergy,
  MacroGrams,
  WorkoutRefuelDay,
} from '@workspace/shared';
import {
  resolveSupplementTotals,
  withCalorieRuleDefaults,
} from '@workspace/shared';

interface DailySummaryOptions {
  actorUserId: string;
  targetUserId: string;
  date: string;
  includeCheckin: boolean;
}

/**
 * The day's calorie settings as the caller may see them: the breastfeeding
 * settings, the baby's birth date among them, are only for the person (#1929).
 */
function rulesFor(
  actorUserId: string,
  targetUserId: string,
  dayPreferences: Parameters<typeof withCalorieRuleDefaults>[0]
) {
  const rules = withCalorieRuleDefaults(dayPreferences);
  if (actorUserId === targetUserId) return rules;
  return {
    ...rules,
    breastfeeding_mode: 'off' as const,
    breastfeeding_baby_birth_date: null,
    breastfeeding_kcal_override: null,
  };
}

export async function getDailySummary({
  actorUserId,
  targetUserId,
  date,
  includeCheckin,
}: DailySummaryOptions) {
  // Each function acquires its own pool client, allowing true parallel execution.
  const [
    goals,
    adjustedGoals,
    diaryRows,
    exerciseSessions,
    waterResult,
    userProfile,
    userPreferences,
    calorieRuleHistory,
    measurements,
    loggedSupplementTotals,
    deviceTotalRows,
  ] = await Promise.all([
    goalService.getUserGoals(targetUserId, date, undefined, false),
    goalService.getUserGoals(targetUserId, date, undefined, true, {
      actorUserId,
      includeCheckin,
    }),
    foodEntryService.getFoodEntriesByDate(actorUserId, targetUserId, date, {
      includeStandaloneCaffeine: true,
    }),
    getExerciseEntriesByDateV2(targetUserId, date),
    includeCheckin
      ? hydrationTotalsService
          .resolveWaterTotalsForDate(targetUserId, actorUserId, date)
          .catch((error: unknown) => {
            log(
              'warn',
              `Water intake fetch failed for user ${targetUserId} on ${date}, defaulting to 0:`,
              error
            );
            return null;
          })
      : null,
    userRepository.getUserProfile(targetUserId),
    preferenceRepository.getUserPreferences(targetUserId),
    calorieRuleHistoryRepository.getCalorieRuleHistory(
      targetUserId,
      date,
      date
    ),
    includeCheckin
      ? measurementRepository
          .getLatestCheckInMeasurementsOnOrBeforeDate(targetUserId, date)
          .catch((error: unknown) => {
            log(
              'warn',
              `Measurements fetch failed for user ${targetUserId} on ${date}:`,
              error
            );
            return null;
          })
      : null,
    // Supplement nutrition is diary data and this whole route is gated on `diary`
    // (dailySummaryRoutes:9), so this adds no reach the caller did not already have
    // through foodEntries. Failure degrades to zeros rather than failing the summary:
    // a missing supplement arm understates the day, a 500 shows the user nothing.
    foodRepository
      .getDailySupplementTotals(targetUserId, date)
      .catch((error: unknown) => {
        log(
          'warn',
          `Supplement totals fetch failed for user ${targetUserId} on ${date}, defaulting to zeros:`,
          error
        );
        // Must stay the same width as the query's own result. A hardcoded five-key
        // literal here would reintroduce #2145 on the degraded path alone, which is
        // the hardest version to notice.
        //
        // Built fresh rather than handing back `EMPTY_SUPPLEMENT_TOTALS` itself: this
        // value goes into the response object, so returning the shared constant would
        // put one process-wide object on every degraded response, and anything that
        // later folded into it would corrupt the constant for every caller after.
        // A shallow spread would not be enough either, since `custom_nutrients` would
        // still alias.
        return resolveSupplementTotals(null);
      }),
    includeCheckin
      ? genericHealthRepository
          .getDeviceTotalCaloriesByDateRange(
            targetUserId,
            actorUserId,
            date,
            date
          )
          .catch((error: unknown) => {
            log(
              'warn',
              `Device total-calorie fetch failed for user ${targetUserId} on ${date}:`,
              error
            );
            return [];
          })
      : [],
  ]);

  // Standalone synced caffeine is intake, not food. Clients work out the day's
  // total as `foodEntries` plus `supplementTotals`, so it travels in the latter.
  // Both parts come from one read: two would let a sync in between count a row
  // twice or not at all.
  const foodEntries = [];
  let standaloneCaffeineMg = 0;
  for (const { is_standalone_caffeine, ...entry } of diaryRows) {
    if (is_standalone_caffeine) {
      // serving_size can be NULL; like the SQL totals, such a row adds nothing.
      const servingSize = Number(entry.serving_size);
      if (servingSize > 0) {
        standaloneCaffeineMg +=
          (Number(entry.caffeine_mg) * Number(entry.quantity)) / servingSize;
      }
    } else {
      foodEntries.push(entry);
    }
  }
  const supplementTotals =
    standaloneCaffeineMg > 0
      ? {
          ...loggedSupplementTotals,
          caffeine_mg:
            loggedSupplementTotals.caffeine_mg + standaloneCaffeineMg,
        }
      : loggedSupplementTotals;

  // Split once and reuse: the step-calorie query needs `activitySteps` to work out which
  // steps a logged workout already charged for, and the balance needs all three sums.
  // Deriving them twice from the same session tree is how the two drift apart.
  // Overlapping cross-source workouts are deduplicated only when the user opted in
  // (#2613); the returned sessions carry the per-entry status for the Diary badge.
  const dedupMode = calorieBurnDedupModeOnDay(
    userPreferences,
    calorieRuleHistory,
    date
  );
  const exerciseBurn = applyExerciseCalorieBurnDedup(
    exerciseSessions as ExerciseSessionResponse[],
    dedupMode
  );
  const exerciseStats = exerciseBurn.stats;

  const timezone = userPreferences?.timezone || 'UTC';
  const dayPreferences =
    userPreferences &&
    preferencesOnDay(userPreferences, calorieRuleHistory, date);
  const [stepCalories, usualActivityCalories] = await Promise.all([
    includeCheckin
      ? measurementRepository.getStepCaloriesForDate(
          targetUserId,
          date,
          exerciseStats.activitySteps
        )
      : 0,
    getUsualActivityCalories(targetUserId, { date, timezone, includeCheckin }),
  ]);

  const deviceProjectionSnapshot = resolveDeviceProjectionSnapshot({
    date,
    timezone,
    deviceTotal: deviceProjectionTotalOf(deviceTotalRows[0]),
  });

  const calorieBalance = computeCalorieBalance({
    date,
    eatenCalories:
      sumFoodEntryCalories(foodEntries) + supplementTotals.calories,
    exercise: exerciseStats,
    backgroundStepCalories: stepCalories,
    adjustedGoalCalories:
      Number((adjustedGoals as Record<string, unknown> | null)?.calories) ||
      2000,
    userProfile,
    userPreferences: dayPreferences,
    measurements,
    extraGoalKcal: projectionExtraKcal(adjustedGoals),
    weeklyBudgetShiftKcal: weeklyBudgetShiftKcal(adjustedGoals),
    adaptiveTdeeKcal: adaptiveTdeeForEstimateOf(adjustedGoals),
    includeExtraGoalKcalInEstimate: actorUserId === targetUserId,
    includeAdaptiveTdeeInEstimate:
      actorUserId === targetUserId || includeCheckin,
    ...deviceProjectionSnapshot,
    usualActivityCalories,
  });
  const bmrInputs = resolveBmrInputs(userProfile, measurements, date);
  const measured = (value: unknown) => {
    const number = parseFloat(String(value ?? ''));
    return number > 0 ? number : null;
  };

  const rawGoalData = goals as Record<string, unknown> | null;
  const adjustedGoalData = adjustedGoals as Record<string, unknown> | null;
  const rawCalories = Number(rawGoalData?.calories) || 2000;
  const adjCalories = Number(adjustedGoalData?.calories) || rawCalories;

  const rawWaterGoal = Number(rawGoalData?.water_goal_ml ?? 0);
  const adjustedWaterGoal = Number(
    adjustedGoalData?.water_goal_ml ?? rawWaterGoal
  );
  const waterGoalChanged = adjustedWaterGoal !== rawWaterGoal;
  const macrosChanged = (['protein', 'carbs', 'fat'] as const).some(
    (nutrient) =>
      Number(adjustedGoalData?.[nutrient] ?? 0) !==
      Number(rawGoalData?.[nutrient] ?? 0)
  );

  const weeklyBudget = adjustedGoalData?.weekly_calorie_budget as
    | WeeklyCalorieBudgetDay
    | undefined;

  const computedAdjustedGoals: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    water_goal_ml?: number;
  } | null =
    adjCalories !== rawCalories || waterGoalChanged || macrosChanged
      ? {
          calories: Math.round(adjCalories),
          protein: Math.round(Number(adjustedGoalData?.protein) || 0),
          carbs: Math.round(Number(adjustedGoalData?.carbs) || 0),
          fat: Math.round(Number(adjustedGoalData?.fat) || 0),
          ...(waterGoalChanged
            ? { water_goal_ml: Math.round(adjustedWaterGoal) }
            : {}),
        }
      : null;

  return {
    // The day's step goal may be Garmin's. It goes in `goals`, where the apps
    // and watches already read it.
    goals:
      rawGoalData && adjustedGoalData?.target_steps
        ? { ...rawGoalData, target_steps: adjustedGoalData.target_steps }
        : goals,
    foodEntries,
    exerciseSessions: exerciseBurn.sessions,
    waterIntake: parseFloat(String(waterResult?.water_ml)) || 0,
    // Present only when includeCheckin fetched water at all, so a caller that
    // opted out of checkin data doesn't get a misleading all-zero breakdown.
    waterIntakeBreakdown: waterResult
      ? {
          water_ml: parseFloat(String(waterResult.water_ml)) || 0,
          manual_ml: parseFloat(String(waterResult.manual_ml)) || 0,
          ledger_ml: parseFloat(String(waterResult.ledger_ml)) || 0,
          food_ml: parseFloat(String(waterResult.food_ml)) || 0,
        }
      : null,
    stepCalories,
    calorieBalance,
    calorieInputs: {
      rules: rulesFor(actorUserId, targetUserId, dayPreferences),
      age: bmrInputs.age,
      gender: bmrInputs.gender,
      weightKg: bmrInputs.weightKg,
      heightCm: bmrInputs.heightCm,
      bodyFatPercentage: bmrInputs.bodyFatPercentage ?? null,
      waistCm: measured(measurements?.waist),
      neckCm: measured(measurements?.neck),
      hipsCm: measured(measurements?.hips),
    },
    adjustedGoals: computedAdjustedGoals,
    // Calorie cycling on this day (#2327), when the user has it switched on.
    ...(adjustedGoalData?.calorie_cycling
      ? {
          calorieCycling: adjustedGoalData.calorie_cycling as CalorieCyclingDay,
        }
      : {}),
    // The weekly calorie budget on this day, when switched on for it. Its
    // target is the day's goal in the balance, which Device Projection may
    // have moved, so the card and the Diary show the same number.
    ...(weeklyBudget
      ? {
          weeklyCalorieBudget: {
            ...weeklyBudget,
            target: calorieBalance.goal,
          },
        }
      : {}),
    // Extra calories while breastfeeding (#1929); no birth date in it.
    ...(adjustedGoalData?.breastfeeding
      ? { breastfeeding: adjustedGoalData.breastfeeding as LactationEnergy }
      : {}),
    // Grams of each macro goal that came from exercise (#1955).
    ...(adjustedGoalData?.exercise_macro_added
      ? {
          exerciseMacroAdded:
            adjustedGoalData.exercise_macro_added as MacroGrams,
        }
      : {}),
    // What the day's workouts added to an adaptive goal (Workout refuel).
    ...(adjustedGoalData?.workout_refuel
      ? { workoutRefuel: adjustedGoalData.workout_refuel as WorkoutRefuelDay }
      : {}),
    // Exposed separately as well as folded into `calorieBalance.eaten`, so the Diary can
    // show what supplements contributed instead of leaving a gap between the headline
    // total and the food rows underneath it.
    supplementTotals,
  };
}
