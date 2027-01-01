import {
  isAdaptiveTdeeMature,
  reviewCalorieTarget,
  todayInZone,
  ADAPTIVE_TDEE_STABILITY_DAYS,
  ADAPTIVE_TDEE_ESTIMATE_WINDOW_DAYS,
} from '@workspace/shared';
import type {
  CalorieTargetReview,
  WeeklyCalorieBudgetDay,
} from '@workspace/shared';
import adaptiveTdeeService from './AdaptiveTdeeService.js';
import goalService from './goalService.js';
import { getEffectiveCalorieSafetyFloor } from './calorieSafetyFloorService.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { log } from '../config/logging.js';

/**
 * Checks the saved calorie goal against what the body did, for the AI
 * assistant. The maintenance estimate is the app's adaptive TDEE (the same
 * number the Goals screen shows), the target is the saved goal, and the
 * arithmetic is the shared `reviewCalorieTarget`, so the assistant only
 * explains it. Read-only: changing the goal is `sparky_manage_goals`.
 *
 * @param desiredKgPerWeek - Weekly change the person wants, negative for loss.
 * @param options.adjusted - Judge the target the goal mode produces for today,
 *   not the stored baseline (a goal mode is applied when goals are read).
 */
async function getCalorieTargetReview(
  userId: string,
  desiredKgPerWeek?: number | null,
  options?: { adjusted?: boolean }
): Promise<CalorieTargetReview> {
  let floorUnknown = false;
  const timezone = await loadUserTimezone(userId);
  const today = todayInZone(timezone);
  const [tdee, goals, safetyFloor] = await Promise.all([
    adaptiveTdeeService.calculateAdaptiveTdee(userId, today),
    (options?.adjusted
      ? goalService.getUserGoals(userId, today, undefined, true)
      : goalService.getUserGoals(userId, today)) as Promise<
      Record<string, unknown>
    >,
    // If the floor lookup fails the review is still returned, but as one that
    // cannot judge a target: a null floor means a confirmed disabled floor, so
    // a failure must not read as one and let an unchecked target pass.
    getEffectiveCalorieSafetyFloor(userId, today).catch((error) => {
      log(
        'warn',
        `Calorie target review: safety floor lookup failed for user ${userId}:`,
        error
      );
      floorUnknown = true;
      return { enforcedKcal: null };
    }),
  ]);
  // The weekly budget's change belongs to this one day, not to the target.
  const budgetShift =
    (goals?.weekly_calorie_budget as WeeklyCalorieBudgetDay | undefined)
      ?.shift ?? 0;
  const target = Number(goals?.calories) - budgetShift;
  const observedSpan = tdee.weightObservationSpanDays;
  // Matched food counts describe the observed interval, not the entire
  // selection window. A shorter fully logged interval is not missing food.
  const coverageDays =
    tdee.weightTrendMethod === 'bounded_daily' &&
    typeof observedSpan === 'number' &&
    Number.isFinite(observedSpan) &&
    observedSpan > 0
      ? observedSpan
      : (tdee.daysInWindow ?? ADAPTIVE_TDEE_ESTIMATE_WINDOW_DAYS);
  const review = reviewCalorieTarget({
    maintenanceKcal: tdee.tdee,
    // Sparse/stale evidence and an unfinished learning window cannot reliably
    // judge a target. Ordinary filtering and weekly logging are not failures.
    maintenanceReliable:
      !floorUnknown &&
      isAdaptiveTdeeMature(tdee.tdee, tdee.isFallback, tdee.daysOfData) &&
      !tdee.wasClamped &&
      tdee.confidence !== 'LOW' &&
      (tdee.weightTrendMethod !== 'bounded_daily' ||
        tdee.historyReliable === true) &&
      (tdee.stabilizationDays === undefined ||
        tdee.stabilizationDays >=
          (tdee.stabilizationWindowDays ?? ADAPTIVE_TDEE_STABILITY_DAYS)),
    daysLogged: tdee.daysOfData,
    windowDays: coverageDays,
    averageIntakeKcal: tdee.avgIntake ?? null,
    dailyWeightChangeKg: tdee.dailyWeightChangeKg ?? null,
    currentTargetKcal: Number.isFinite(target) && target > 0 ? target : null,
    desiredKgPerWeek: floorUnknown ? undefined : desiredKgPerWeek,
    // The floor the engine holds the target at; none when it is turned off, so
    // the review does not warn about a level the engine would never apply.
    floorKcal: safetyFloor.enforcedKcal,
  });
  // Without the floor no pace option can be shown as clear of it.
  return floorUnknown ? { ...review, options: [] } : review;
}

export { getCalorieTargetReview };
export default { getCalorieTargetReview };
