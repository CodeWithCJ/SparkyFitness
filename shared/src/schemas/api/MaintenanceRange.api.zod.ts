import { z } from 'zod';
import { MAX_GOAL_WEIGHT_KG } from './GoalWeight.api.zod.ts';

const rangeWeightSchema = z
  .number()
  .positive()
  .max(MAX_GOAL_WEIGHT_KG)
  .transform((kg) => Math.round(kg * 100) / 100);

/**
 * `PUT /api/onboarding/maintenance-range`. `null` says "no thanks": the range
 * is removed and the person is not asked again.
 */
export const setMaintenanceRangeBodySchema = z.object({
  range: z
    .object({ lowKg: rangeWeightSchema, highKg: rangeWeightSchema })
    .refine((r) => r.lowKg < r.highKg, {
      message: 'The low end must be under the high end.',
    })
    .nullable(),
});
export type SetMaintenanceRangeBody = z.infer<
  typeof setMaintenanceRangeBodySchema
>;

/** `GET /api/onboarding/maintenance-range` and the answer to both writes. */
export const maintenanceRangeResponseSchema = z.object({
  card: z.enum(['none', 'ask', 'above', 'below']),
  /** Today's Goal Mode (diet phases included) holds weight. */
  maintaining: z.boolean(),
  /** False under 18 or while pregnant: no range is offered at all. */
  available: z.boolean(),
  range: z.object({ lowKg: z.number(), highKg: z.number() }).nullable(),
  startedOn: z.string().nullable(),
  /** Latest trend weight, kg; null without weigh-ins. */
  trendKg: z.number().nullable(),
  /** Full months in the range; set only on the first of a month. */
  monthsInRange: z.number().int().nullable(),
  /** A weight-loss medicine is on file as stopped, with none active. */
  stoppedMedicine: z.boolean(),
});
export type MaintenanceRangeResponse = z.infer<
  typeof maintenanceRangeResponseSchema
>;

const reviewPeriodSchema = z.object({
  /** Average over the days with food logged. */
  averageCalories: z.number().nullable(),
  loggedDays: z.number().int(),
  averageSteps: z.number().nullable(),
  workoutDays: z.number().int(),
});

/** `GET /api/onboarding/maintenance-range/review`: facts only. */
export const maintenanceReviewResponseSchema = z.object({
  maintenanceCalories: z.number().nullable(),
  recent: reviewPeriodSchema,
  previous: reviewPeriodSchema,
});
export type MaintenanceReviewResponse = z.infer<
  typeof maintenanceReviewResponseSchema
>;
export type MaintenanceReviewPeriod = z.infer<typeof reviewPeriodSchema>;
