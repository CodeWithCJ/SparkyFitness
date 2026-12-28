import {
  addDays,
  assessMaintenanceRange,
  compareDays,
  computeDailyWeightTrend,
  isBodyFatSteadyOrDown,
  isMaintenanceGoal,
  isUnderEighteen,
  maintenanceCard,
  monthsInMaintenanceRange,
  todayInZone,
} from '@workspace/shared';
import type {
  MaintenanceRange,
  MaintenanceRangeResponse,
  MaintenanceReviewPeriod,
  MaintenanceReviewResponse,
  WeightTrendOptions,
} from '@workspace/shared';
import maintenanceRangeRepository from '../models/maintenanceRangeRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import reportRepository from '../models/reportRepository.js';
import userRepository from '../models/userRepository.js';
import { loadPreferencesByDay } from './calorieRuleHistoryService.js';
import { getCalorieTargetReview } from './calorieTargetReviewService.js';
import { log } from '../config/logging.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

/** Weigh-ins read for the trend and for "in your range for N months". */
const TREND_LOOKBACK_DAYS = 365;
const REVIEW_DAYS = 28;

interface StoredPreferences {
  goal_mode?: string | null;
  goal_mode_custom_percentage?: number | null;
  goal_mode_weekly_change_kg?: number | null;
  weight_trend_smoothing?: WeightTrendOptions['method'];
  weight_trend_ema_alpha?: number | null;
}

/**
 * Where the person stands against their maintenance range. Today's Goal Mode,
 * diet phases included, decides whether they are maintaining at all. Read-only:
 * nothing here changes a calorie target.
 */
async function getMaintenanceRange(
  userId: string
): Promise<MaintenanceRangeResponse> {
  const today = todayInZone(await loadUserTimezone(userId));
  const windowStart = addDays(today, -TREND_LOOKBACK_DAYS);
  const [stored, facts, preferences, profile, readings] = await Promise.all([
    maintenanceRangeRepository.getStored(userId),
    maintenanceRangeRepository.getSafetyFacts(userId, today),
    preferenceRepository.getUserPreferences(userId) as Promise<
      StoredPreferences | undefined
    >,
    userRepository.getUserProfile(userId),
    reportRepository.getBodyWeightReadings(userId, windowStart, today),
  ]);
  const { preferencesOn } = await loadPreferencesByDay(
    userId,
    preferences ?? {},
    today,
    today
  );
  const maintaining = isMaintenanceGoal(preferencesOn(today));

  // The query also returns the nearest weigh-in on either side of the window;
  // neither may stretch the trend.
  const samples = readings
    .filter(
      (r) =>
        compareDays(r.date, windowStart) >= 0 && compareDays(r.date, today) <= 0
    )
    .map((r) => ({ date: r.date, weight: r.weightKg }));
  const trendOptions: WeightTrendOptions = {
    method: preferences?.weight_trend_smoothing,
    alpha: preferences?.weight_trend_ema_alpha ?? undefined,
  };
  const daily = computeDailyWeightTrend(samples, trendOptions);
  const last = daily[daily.length - 1];
  const currentKg = last ? Math.round(last.trend * 100) / 100 : null;

  const range: MaintenanceRange | null =
    stored.lowKg !== null && stored.highKg !== null
      ? { lowKg: stored.lowKg, highKg: stored.highKg }
      : null;
  const assessment = range
    ? assessMaintenanceRange(samples, range, today, trendOptions)
    : null;

  const birthDate = profile?.date_of_birth;
  const available =
    !facts.pregnant &&
    !(typeof birthDate === 'string' && isUnderEighteen(birthDate, today));
  // After a birth (or any ended pregnancy) it stays quiet for a year, unless
  // the person saved a range since.
  const recentPregnancy =
    facts.pregnancyEndedOn !== null &&
    !(
      stored.startedOn !== null &&
      compareDays(stored.startedOn, facts.pregnancyEndedOn) >= 0
    );

  const card = maintenanceCard({
    today,
    maintaining,
    excluded: !available || recentPregnancy,
    range,
    declined: stored.dismissedOn !== null,
    assessment,
    currentKg,
    heightCm: facts.heightCm,
    goalKg: stored.goalKg,
    bodyFatSteadyOrDown: isBodyFatSteadyOrDown(facts.bodyFat, today),
    dismissal:
      stored.dismissedOn !== null && stored.dismissedTrendKg !== null
        ? { on: stored.dismissedOn, trendKg: stored.dismissedTrendKg }
        : null,
  });

  return {
    card,
    maintaining,
    available,
    range,
    startedOn: stored.startedOn,
    trendKg: currentKg,
    monthsInRange:
      maintaining &&
      available &&
      !recentPregnancy &&
      assessment &&
      stored.startedOn
        ? monthsInMaintenanceRange(assessment, stored.startedOn, today)
        : null,
    stoppedMedicine: card === 'above' && facts.stoppedMedicine,
  };
}

/** Saves the range, or (null) records that the person does not want one. */
async function setMaintenanceRange(
  userId: string,
  range: MaintenanceRange | null
): Promise<MaintenanceRangeResponse> {
  const today = todayInZone(await loadUserTimezone(userId));
  await maintenanceRangeRepository.saveRange(userId, range, today);
  return getMaintenanceRange(userId);
}

/** "Not now": quiet for 30 days unless the trend moves further. */
async function dismissMaintenanceCard(
  userId: string
): Promise<MaintenanceRangeResponse> {
  const current = await getMaintenanceRange(userId);
  if (current.trendKg === null || !current.range) return current;
  const today = todayInZone(await loadUserTimezone(userId));
  await maintenanceRangeRepository.saveDismissal(
    userId,
    today,
    current.trendKg
  );
  return getMaintenanceRange(userId);
}

async function reviewPeriod(
  userId: string,
  start: string,
  end: string
): Promise<MaintenanceReviewPeriod> {
  const [nutrition, activity] = await Promise.all([
    reportRepository.getDailyNutritionTotalsRange(userId, start, end),
    maintenanceRangeRepository.getActivity(userId, start, end),
  ]);
  // Supplement-only days are not days of eating.
  const logged = (
    nutrition as { calories: string | number; food_entry_count: number }[]
  ).filter((day) => Number(day.food_entry_count) > 0);
  const total = logged.reduce((sum, day) => sum + Number(day.calories), 0);
  return {
    averageCalories: logged.length ? Math.round(total / logged.length) : null,
    loggedDays: logged.length,
    ...activity,
  };
}

/** The last 4 weeks beside the 4 before, ending yesterday. */
async function getMaintenanceReview(
  userId: string
): Promise<MaintenanceReviewResponse> {
  const today = todayInZone(await loadUserTimezone(userId));
  const [recent, previous, maintenanceCalories] = await Promise.all([
    reviewPeriod(userId, addDays(today, -REVIEW_DAYS), addDays(today, -1)),
    reviewPeriod(
      userId,
      addDays(today, -REVIEW_DAYS * 2),
      addDays(today, -REVIEW_DAYS - 1)
    ),
    getCalorieTargetReview(userId, undefined, { adjusted: true })
      .then((review) =>
        review.maintenanceKcal > 0 ? Math.round(review.maintenanceKcal) : null
      )
      .catch((error: unknown) => {
        log('warn', 'No maintenance estimate for the range review:', error);
        return null;
      }),
  ]);
  return { maintenanceCalories, recent, previous };
}

export default {
  getMaintenanceRange,
  setMaintenanceRange,
  dismissMaintenanceCard,
  getMaintenanceReview,
};
