import { z } from 'zod/v4';
import {
  CompletenessCategorySchema,
  CompletenessStatusSchema,
} from '../database/DailyCompletenessStatus.zod.ts';

const completenessDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.');

export const dailyCompletenessQuerySchema = z
  .object({
    startDate: completenessDateSchema.optional(),
    endDate: completenessDateSchema.optional(),
    // React Native's fetch appends a cache-busting query key when asked.
    _: z.string().optional(),
  })
  .strict();

export type DailyCompletenessQuery = z.infer<
  typeof dailyCompletenessQuerySchema
>;

export const dailyCompletenessUpsertSchema = z
  .object({
    entryDate: completenessDateSchema,
    category: CompletenessCategorySchema,
    status: CompletenessStatusSchema,
  })
  .strict();

export type DailyCompletenessUpsert = z.infer<
  typeof dailyCompletenessUpsertSchema
>;

export const dailyCompletenessClearQuerySchema = z
  .object({
    entryDate: completenessDateSchema,
    category: CompletenessCategorySchema,
  })
  .strict();

export type DailyCompletenessClearQuery = z.infer<
  typeof dailyCompletenessClearQuerySchema
>;

/**
 * One category on one day. `explicitStatus` is the user's stored choice (null
 * when unconfirmed); `derivedHasEntries` is computed from the day's diary rows
 * so an unconfirmed day shows whether anything was logged.
 */
export const DailyCompletenessCategoryStateSchema = z.object({
  category: CompletenessCategorySchema,
  explicitStatus: CompletenessStatusSchema.nullable(),
  derivedHasEntries: z.boolean(),
});

export const DailyCompletenessDaySchema = z.object({
  date: completenessDateSchema,
  categories: z.array(DailyCompletenessCategoryStateSchema),
});

export const DailyCompletenessResponseSchema = z.object({
  startDate: completenessDateSchema,
  endDate: completenessDateSchema,
  days: z.array(DailyCompletenessDaySchema),
});

export type DailyCompletenessCategoryState = z.infer<
  typeof DailyCompletenessCategoryStateSchema
>;
export type DailyCompletenessDay = z.infer<typeof DailyCompletenessDaySchema>;
export type DailyCompletenessResponse = z.infer<
  typeof DailyCompletenessResponseSchema
>;

export const dailyCompletenessUpsertResponseSchema =
  DailyCompletenessCategoryStateSchema;

export const dailyCompletenessClearResponseSchema = z.object({
  cleared: z.boolean(),
});
