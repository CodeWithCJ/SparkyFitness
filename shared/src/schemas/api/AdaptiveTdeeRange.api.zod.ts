import { z } from 'zod';
import { EXPENDITURE_RANGE_MAX_DAYS } from '../../constants/expenditureRange.ts';
import { daysBetween } from '../../utils/timezone.ts';
import { adaptiveTdeeResponseSchema } from './AdaptiveTdee.api.zod.ts';

/**
 * `GET /api/adaptive-tdee/range`: the adaptive TDEE estimate on each day of a range,
 * for the expenditure history chart.
 *
 * Nothing is stored. Each row is what `GET /api/adaptive-tdee?date=` would have
 * answered that day, worked out from the logs and the calorie settings in force then.
 */

export const adaptiveTdeeRangeGranularitySchema = z.enum([
  'auto',
  'daily',
  'weekly',
]);
export type AdaptiveTdeeRangeGranularity = z.infer<
  typeof adaptiveTdeeRangeGranularitySchema
>;

export const adaptiveTdeeRangeQuerySchema = z
  .object({
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    /** `auto` answers every day up to 186 days and one point a week beyond. */
    granularity: adaptiveTdeeRangeGranularitySchema.default('auto'),
  })
  .refine((q) => q.startDate <= q.endDate, {
    message: 'startDate must not be after endDate',
    path: ['startDate'],
  })
  .refine(
    (q) =>
      daysBetween(q.startDate, q.endDate) + 1 <= EXPENDITURE_RANGE_MAX_DAYS,
    {
      message: `Date range must not exceed ${EXPENDITURE_RANGE_MAX_DAYS} days`,
      path: ['endDate'],
    }
  );
export type AdaptiveTdeeRangeQuery = z.infer<
  typeof adaptiveTdeeRangeQuerySchema
>;

/**
 * Derived from the single-day contract with `.pick()`, so a field renamed there stops
 * compiling here instead of drifting. `lastCalculated` is left out on purpose: it is
 * the time of the request, the same on every row.
 */
export const adaptiveTdeeRangeRowSchema = adaptiveTdeeResponseSchema
  .pick({
    tdee: true,
    confidence: true,
    isFallback: true,
    fallbackReason: true,
    estimateStatus: true,
    wasClamped: true,
    rawTdee: true,
    clampMin: true,
    clampMax: true,
    avgIntake: true,
    daysOfData: true,
    historyReliable: true,
    daysSinceLastWeight: true,
    observedWeightDays: true,
    weightTrendMethod: true,
  })
  .extend({
    /** Calendar day, not an instant. */
    date: z.iso.date(),
  });
export type AdaptiveTdeeRangeRow = z.infer<typeof adaptiveTdeeRangeRowSchema>;

export const adaptiveTdeeRangeResponseSchema = z.object({
  /** What was used: `daily` is every day, `weekly` is one point per 7 days ending on `endDate`. */
  granularity: z.enum(['daily', 'weekly']),
  days: z.array(adaptiveTdeeRangeRowSchema),
});
export type AdaptiveTdeeRangeResponse = z.infer<
  typeof adaptiveTdeeRangeResponseSchema
>;
