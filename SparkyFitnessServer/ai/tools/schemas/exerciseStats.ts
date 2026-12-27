import { z } from 'zod';
import { SESSION_MINUTES_MAX, SESSION_MINUTES_MIN } from '@workspace/shared';
import { optionalDateSchema } from './common.js';

// Trailing window accepted by training_review and run_review.
export const REVIEW_WINDOW_DAYS = { min: 7, max: 90 } as const;

export const EXERCISE_STATS_ACTIONS = [
  'stats_summary',
  'query_activities',
  'personal_records',
  'matched_courses',
  'strength_volume',
  'training_review',
  'run_review',
  'vo2_max_review',
  'session_adjustment',
] as const;

const intervalSchema = z.enum([
  'day',
  'week',
  'month',
  'year',
  'ytd',
  'lifetime',
  'custom',
]);

const unitSystemSchema = z.enum(['metric', 'imperial']);

const distanceStandardSchema = z.enum([
  '1k',
  '1mi',
  '5k',
  '10k',
  '15k',
  'half_marathon',
  'marathon',
  'custom',
]);

const statsSummarySchema = z
  .object({
    action: z.literal('stats_summary'),
    interval: intervalSchema.optional(),
    start_date: optionalDateSchema,
    end_date: optionalDateSchema,
    category: z.string().trim().min(1).optional(),
    unit_system: unitSystemSchema.optional(),
  })
  .strict();

const queryActivitiesSchema = z
  .object({
    action: z.literal('query_activities'),
    category: z.string().trim().min(1).optional(),
    distance_standard: distanceStandardSchema.optional(),
    start_date: optionalDateSchema,
    end_date: optionalDateSchema,
    search_keyword: z.string().trim().min(1).optional(),
    unit_system: unitSystemSchema.optional(),
    page: z.coerce.number().int().min(1).optional(),
    page_size: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

const personalRecordsSchema = z
  .object({
    action: z.literal('personal_records'),
    unit_system: unitSystemSchema.optional(),
  })
  .strict();

const matchedCoursesSchema = z
  .object({
    action: z.literal('matched_courses'),
    unit_system: unitSystemSchema.optional(),
  })
  .strict();

const trainingReviewSchema = z
  .object({
    action: z.literal('training_review'),
    window_days: z.coerce
      .number()
      .int()
      .min(REVIEW_WINDOW_DAYS.min)
      .max(REVIEW_WINDOW_DAYS.max)
      .optional(),
  })
  .strict();

const runReviewSchema = z
  .object({
    action: z.literal('run_review'),
    window_days: z.coerce
      .number()
      .int()
      .min(REVIEW_WINDOW_DAYS.min)
      .max(REVIEW_WINDOW_DAYS.max)
      .optional(),
  })
  .strict();

const vo2MaxReviewSchema = z
  .object({
    action: z.literal('vo2_max_review'),
    window_days: z.coerce.number().int().min(14).max(365).optional(),
  })
  .strict();

const strengthVolumeSchema = z
  .object({
    action: z.literal('strength_volume'),
  })
  .strict();

const sessionAdjustmentSchema = z
  .object({
    action: z.literal('session_adjustment'),
    workout_preset_id: z.coerce.number().int().positive().optional(),
    minutes: z.coerce
      .number()
      .int()
      .min(SESSION_MINUTES_MIN)
      .max(SESSION_MINUTES_MAX)
      .optional(),
  })
  .strict();

export const exerciseStatsSchema = z.discriminatedUnion('action', [
  statsSummarySchema,
  queryActivitiesSchema,
  personalRecordsSchema,
  matchedCoursesSchema,
  strengthVolumeSchema,
  trainingReviewSchema,
  runReviewSchema,
  vo2MaxReviewSchema,
  sessionAdjustmentSchema,
]);

export type ExerciseStatsInput = z.infer<typeof exerciseStatsSchema>;

export const exerciseStatsInput = z.object({
  action: z.enum(EXERCISE_STATS_ACTIONS).optional(),
  interval: intervalSchema.optional(),
  start_date: optionalDateSchema,
  end_date: optionalDateSchema,
  category: z.string().optional(),
  unit_system: unitSystemSchema.optional(),
  distance_standard: distanceStandardSchema.optional(),
  search_keyword: z.string().optional(),
  page: z.coerce.number().int().optional(),
  page_size: z.coerce.number().int().optional(),
  window_days: z.coerce.number().int().optional(),
  workout_preset_id: z.coerce.number().int().optional(),
  minutes: z.coerce.number().int().optional(),
});
