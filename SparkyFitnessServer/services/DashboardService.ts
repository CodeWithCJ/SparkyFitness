import goalService from './goalService.js';
import reportRepository from '../models/reportRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import { getDedupedDailyExerciseCalorieSplits } from './exerciseCalorieSplitService.js';
import userRepository from '../models/userRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import calorieRuleHistoryRepository from '../models/calorieRuleHistoryRepository.js';
import {
  calorieBurnDedupModeOnDay,
  calorieRuleChangeDays,
  preferencesOnDay,
} from './calorieRuleHistoryService.js';
import nutrientGoalPreferenceService from './nutrientGoalPreferenceService.js';
import * as genericHealthRepository from '../models/genericHealthRepository.js';
import { getUsualActivityCalories } from './adaptiveActivityService.js';
import { log } from '../config/logging.js';
import {
  normalizeCalorieGoalAdjustmentMode,
  resolveBackgroundStepCalories,
} from '@workspace/shared';
import {
  computeCalorieBalance,
  deviceProjectionTotalOf,
  projectionExtraKcal,
  weeklyBudgetShiftKcal,
  resolveDeviceProjectionSnapshot,
} from './calorieBalanceService.js';

/**
 * Aggregates stats for external dashboards (like gethomepage.dev).
 *
 * Delegates the arithmetic to `computeCalorieBalance`, the same function behind
 * `/api/daily-summary` and `/api/daily-summary/range`, so a Homepage widget shows the
 * number the Diary shows. This file used to hand-inline its own copy of that math, which
 * had drifted in four ways: it never subtracted workout steps from check-in steps (its
 * `activitySteps` was always 0 because the query it read does not select `steps`), it
 * carried its own copy of the stride formula, it clamped progress to 100 where the app
 * does not, and it read the wall clock even when asked for a past date.
 */
async function getDashboardStats(
  userId: string,
  date: string,
  includeCheckin = true
) {
  try {
    const [
      goals,
      nutritionData,
      userProfile,
      userPreferences,
      calorieRuleHistory,
      effectiveGoalTypes,
      measurements,
      checkInMeasurements,
      latestWeightHeight,
      deviceTotalRows,
    ] = await Promise.all([
      // `adjust` is unconditionally true, matching `dailySummaryService` and
      // `dailySummaryRangeService`. It used to be tied to `includeCheckin`, which made
      // this endpoint the only one of the three to report an unadjusted goal for a
      // family viewer holding `diary` but not `checkin` — the same class of
      // surface-by-surface divergence as #2094, just one surface further out.
      //
      // Gating it bought no privacy either: `adjust` derives the goal from the target's
      // own measurements, and that same actor can already read the adjusted number from
      // GET /daily-summary and GET /daily-summary/range, both of which pass true.
      goalService.getUserGoals(userId, date, undefined, true),
      reportRepository.getNutritionData(userId, date, date, []),
      userRepository.getUserProfile(userId),
      preferenceRepository.getUserPreferences(userId),
      calorieRuleHistoryRepository.getCalorieRuleHistory(userId, date, date),
      nutrientGoalPreferenceService.getEffectiveGoalTypes(userId, {
        markDefaults: true,
      }),
      includeCheckin
        ? measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate(
            userId,
            date
          )
        : null,
      includeCheckin
        ? measurementRepository.getCheckInMeasurementsByDate(userId, date)
        : null,
      includeCheckin
        ? measurementRepository.getLatestWeightHeight(userId, date)
        : { weightKg: null, heightCm: null },
      includeCheckin
        ? genericHealthRepository
            .getDeviceTotalCaloriesByDateRange(userId, userId, date, date)
            .catch((error: unknown) => {
              log(
                'warn',
                `Device total-calorie dashboard fetch failed for user ${userId} on ${date}:`,
                error
              );
              return [];
            })
        : [],
    ]);

    const exerciseSplits = await getDedupedDailyExerciseCalorieSplits(
      userId,
      date,
      date,
      (day) =>
        calorieBurnDedupModeOnDay(userPreferences, calorieRuleHistory, day),
      calorieRuleChangeDays(calorieRuleHistory, date, date)
    );
    const split = exerciseSplits[0];
    const exercise = {
      activeCalories: Number(split?.active_calories) || 0,
      otherCalories: Number(split?.other_calories) || 0,
      activitySteps: Number(split?.activity_steps) || 0,
    };

    const steps = parseInt(String(checkInMeasurements?.steps ?? '0'), 10) || 0;
    const stepCalories = includeCheckin
      ? resolveBackgroundStepCalories({
          totalSteps: steps,
          activitySteps: exercise.activitySteps,
          weightKg: latestWeightHeight.weightKg,
          heightCm: latestWeightHeight.heightCm,
        })
      : 0;

    const timezone = userPreferences?.timezone || 'UTC';
    const deviceProjectionSnapshot = resolveDeviceProjectionSnapshot({
      date,
      timezone,
      deviceTotal: deviceProjectionTotalOf(deviceTotalRows[0]),
    });
    const dayPreferences =
      userPreferences &&
      preferencesOnDay(userPreferences, calorieRuleHistory, date);
    // The dashboard shows no maintenance, so only Device Projection needs it.
    const usualActivityCalories =
      normalizeCalorieGoalAdjustmentMode(
        dayPreferences?.calorie_goal_adjustment_mode
      ) === 'tdee'
        ? await getUsualActivityCalories(userId, {
            date,
            timezone,
            includeCheckin,
          })
        : null;

    const balance = computeCalorieBalance({
      date,
      eatenCalories:
        nutritionData.length > 0
          ? parseFloat(nutritionData[0].calories) || 0
          : 0,
      exercise,
      backgroundStepCalories: stepCalories,
      adjustedGoalCalories:
        parseFloat(String((goals as { calories?: unknown })?.calories)) || 2000,
      userProfile,
      userPreferences: dayPreferences,
      measurements,
      extraGoalKcal: projectionExtraKcal(goals),
      weeklyBudgetShiftKcal: weeklyBudgetShiftKcal(goals),
      ...deviceProjectionSnapshot,
      usualActivityCalories,
    });

    const calorieGoalType = effectiveGoalTypes?.['calories'];

    return {
      eaten: balance.eaten,
      burned: balance.burned,
      remaining: balance.remaining,
      goal: balance.goal,
      net: balance.net,
      progress: balance.progress,
      steps,
      stepCalories,
      bmr: balance.bmr,
      unit: 'kcal',
      calorieGoalType: calorieGoalType
        ? {
            goalType: calorieGoalType.goalType,
            targetMin: calorieGoalType.targetMin,
            targetMax: calorieGoalType.targetMax,
            ...(calorieGoalType.isDefault ? { isDefault: true } : {}),
          }
        : undefined,
    };
  } catch (error) {
    log(
      'error',
      `Error calculating Dashboard stats for user ${userId}:`,
      error
    );
    throw error;
  }
}

export { getDashboardStats };
export default {
  getDashboardStats,
};
