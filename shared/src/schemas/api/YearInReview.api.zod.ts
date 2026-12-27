/**
 * `GET /api/v2/reports/year-in-review?year=`: one year of the signed-in
 * person's own data. A section with nothing logged is null, never zeros, so a
 * screen can leave it out.
 */
import { z } from 'zod';

export const YEAR_IN_REVIEW_MIN_YEAR = 2000;
export const YEAR_IN_REVIEW_MAX_YEAR = 2100;

export const yearInReviewQuerySchema = z.object({
  year: z.coerce
    .number()
    .int()
    .min(YEAR_IN_REVIEW_MIN_YEAR)
    .max(YEAR_IN_REVIEW_MAX_YEAR),
});

const count = z.number().int().nonnegative();

export const yearInReviewResponseSchema = z.object({
  year: z.number().int(),
  workouts: z
    .object({
      /** A preset session is one workout; so is an exercise logged alone. */
      count,
      activeMinutes: z.number().nonnegative(),
      /** January first; always twelve. */
      byMonth: z.array(count).length(12),
      /** Weight times reps over every set; null when nothing was lifted. */
      totalVolumeKg: z.number().positive().nullable(),
      totalDistanceKm: z.number().positive().nullable(),
    })
    .nullable(),
  consistency: z
    .object({
      longestStreakDays: count,
      trainedDays: count,
      /** 0 is January: the month with the most workouts. */
      bestMonth: z.number().int().min(0).max(11),
      /** 0 is Sunday: the weekday trained most often. */
      favouriteWeekday: z.number().int().min(0).max(6),
    })
    .nullable(),
  topExercises: z
    .array(z.object({ name: z.string(), days: count }))
    .min(1)
    .max(3)
    .nullable(),
  food: z
    .object({
      daysLogged: count,
      topFoods: z.array(z.object({ name: z.string(), days: count })).max(3),
    })
    .nullable(),
  stepsAndSleep: z
    .object({
      totalSteps: count.nullable(),
      averageSleepSeconds: count.nullable(),
    })
    .nullable(),
});
export type YearInReviewResponse = z.infer<typeof yearInReviewResponseSchema>;
