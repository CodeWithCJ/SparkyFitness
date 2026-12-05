import {
  adaptiveTdeeRangeRowSchema,
  expenditureSampleDays,
  resolveExpenditureGranularity,
} from '@workspace/shared';
import type {
  AdaptiveTdeeRangeQuery,
  AdaptiveTdeeRangeResponse,
} from '@workspace/shared';
import adaptiveTdeeService from './AdaptiveTdeeService.js';

/**
 * The adaptive TDEE estimate across a range, for the expenditure history chart.
 *
 * Nothing is stored: each day is worked out again from the logs and the calorie settings
 * in force on it, by the same function the Diary's target uses. A range longer than half
 * a year answers one point a week (see `EXPENDITURE_DAILY_MAX_DAYS`), since the estimate
 * cannot move faster than a few dozen kcal a day and every point costs a full recompute.
 *
 * The days are not written to the process cache: a chart asks for hundreds of days no
 * other reader wants, and that cache has no size bound.
 */
export async function getAdaptiveTdeeRange(
  userId: string,
  query: AdaptiveTdeeRangeQuery
): Promise<AdaptiveTdeeRangeResponse> {
  const { startDate, endDate } = query;
  const granularity = resolveExpenditureGranularity(
    startDate,
    endDate,
    query.granularity
  );
  const days = expenditureSampleDays(startDate, endDate, granularity);
  const byDay = await adaptiveTdeeService.calculateAdaptiveTdeeRange(
    userId,
    startDate,
    endDate,
    { days, populateCache: false }
  );
  return {
    granularity,
    // Parsing drops everything the contract does not list, such as the request time.
    days: days.map((date) =>
      adaptiveTdeeRangeRowSchema.parse({ ...byDay[date], date })
    ),
  };
}
