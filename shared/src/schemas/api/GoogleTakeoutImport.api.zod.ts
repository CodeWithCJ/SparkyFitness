import { z } from 'zod';
import { calendarDaySchema } from './calendarDay.zod.ts';

export const GOOGLE_TAKEOUT_SOURCE = 'google_fit_takeout' as const;

export const googleTakeoutCategorySchema = z.enum([
  'steps',
  'measurements',
  'sleep',
  'workouts',
  'heart_rate',
  'hydration',
  'calories',
]);
export type GoogleTakeoutCategory = z.infer<typeof googleTakeoutCategorySchema>;

export const googleTakeoutConflictPolicySchema = z.enum([
  'skip_existing',
  'overwrite_takeout',
]);
export type GoogleTakeoutConflictPolicy = z.infer<
  typeof googleTakeoutConflictPolicySchema
>;

export const googleTakeoutFilePayloadSchema = z.object({
  path: z.string().min(1).max(512),
  content: z.string().max(15 * 1024 * 1024),
});
export type GoogleTakeoutFilePayload = z.infer<
  typeof googleTakeoutFilePayloadSchema
>;

export const googleTakeoutPreviewRequestSchema = z.object({
  files: z.array(googleTakeoutFilePayloadSchema).min(1).max(500),
});
export type GoogleTakeoutPreviewRequest = z.infer<
  typeof googleTakeoutPreviewRequestSchema
>;

export const googleTakeoutCategoryCountsSchema = z.object({
  steps: z.number().int().nonnegative(),
  measurements: z.number().int().nonnegative(),
  sleep: z.number().int().nonnegative(),
  workouts: z.number().int().nonnegative(),
  heart_rate: z.number().int().nonnegative(),
  hydration: z.number().int().nonnegative(),
  calories: z.number().int().nonnegative(),
});
export type GoogleTakeoutCategoryCounts = z.infer<
  typeof googleTakeoutCategoryCountsSchema
>;

export const googleTakeoutPreviewResponseSchema = z.object({
  detectedFormat: z.enum(['google_fit', 'google_health', 'mixed', 'unknown']),
  filesRecognized: z.number().int().nonnegative(),
  filesIgnored: z.number().int().nonnegative(),
  minDate: z.string().nullable(),
  maxDate: z.string().nullable(),
  counts: googleTakeoutCategoryCountsSchema,
  warnings: z.array(z.string()),
});
export type GoogleTakeoutPreviewResponse = z.infer<
  typeof googleTakeoutPreviewResponseSchema
>;

export const googleTakeoutImportRequestSchema = z
  .object({
    files: z.array(googleTakeoutFilePayloadSchema).min(1).max(500),
    categories: z.array(googleTakeoutCategorySchema).min(1),
    conflictPolicy: googleTakeoutConflictPolicySchema.default('skip_existing'),
    startDate: calendarDaySchema.optional(),
    endDate: calendarDaySchema.optional(),
  })
  .refine(
    (value) =>
      !value.startDate || !value.endDate || value.startDate <= value.endDate,
    {
      message: 'endDate must be on or after startDate',
      path: ['endDate'],
    }
  );
export type GoogleTakeoutImportRequest = z.infer<
  typeof googleTakeoutImportRequestSchema
>;

export const googleTakeoutImportResponseSchema = z.object({
  imported: googleTakeoutCategoryCountsSchema,
  skipped: googleTakeoutCategoryCountsSchema,
  errors: z.array(z.string()),
});
export type GoogleTakeoutImportResponse = z.infer<
  typeof googleTakeoutImportResponseSchema
>;
