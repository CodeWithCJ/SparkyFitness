import { z } from 'zod';
import {
  foodSourceSyncItemOutcomeValues,
  foodSourceSyncItemStatusValues,
} from '../database/FoodSourceSyncJobItems.zod.ts';
import {
  foodSourceSyncJobOptionsSchema,
  foodSourceSyncJobStatusValues,
} from '../database/FoodSourceSyncJobs.zod.ts';

export const FOOD_SOURCE_SYNC_MAX_FOODS = 500;

/** Options chosen in the bulk sync dialog. Both default to off. */
export const foodSourceSyncOptionsRequestSchema = z.object({
  update_diary_entries: z.boolean().optional(),
  sync_diary_photos: z.boolean().optional(),
});

export const createFoodSourceSyncRequestSchema = z.object({
  food_ids: z.array(z.string().uuid()).min(1).max(FOOD_SOURCE_SYNC_MAX_FOODS),
  update_diary_entries: z.boolean().optional(),
  sync_diary_photos: z.boolean().optional(),
});

export type CreateFoodSourceSyncRequest = z.infer<
  typeof createFoodSourceSyncRequestSchema
>;

export const foodSourceSyncItemSchema = z.object({
  food_id: z.string().uuid(),
  food_name: z.string(),
  provider_type: z.string().nullable(),
  status: z.enum(foodSourceSyncItemStatusValues),
  outcome: z.enum(foodSourceSyncItemOutcomeValues).nullable(),
  reason: z.string().nullable(),
  detail: z.unknown().nullable(),
  diary_entries_updated: z.number().int(),
});

export type FoodSourceSyncItem = z.infer<typeof foodSourceSyncItemSchema>;

export const foodSourceSyncJobSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(foodSourceSyncJobStatusValues),
  cancel_requested: z.boolean(),
  options: foodSourceSyncJobOptionsSchema,
  total_items: z.number().int(),
  processed_items: z.number().int(),
  updated_items: z.number().int(),
  unchanged_items: z.number().int(),
  skipped_items: z.number().int(),
  failed_items: z.number().int(),
  error: z.string().nullable(),
  created_at: z.string(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  items: z.array(foodSourceSyncItemSchema),
});

export type FoodSourceSyncJob = z.infer<typeof foodSourceSyncJobSchema>;

export const foodSourceSyncJobResponseSchema = z.object({
  job: foodSourceSyncJobSchema,
  already_active: z.boolean().optional(),
});

export type FoodSourceSyncJobResponse = z.infer<
  typeof foodSourceSyncJobResponseSchema
>;

export const activeFoodSourceSyncResponseSchema = z.object({
  job: foodSourceSyncJobSchema.nullable(),
});

export type ActiveFoodSourceSyncResponse = z.infer<
  typeof activeFoodSourceSyncResponseSchema
>;

/** User-facing reason codes reported on a skipped or failed item. */
export const foodSourceSyncReasonLabels: Record<string, string> = {
  no_source: 'No source linked',
  food_not_found: 'Food not found in your library',
  no_active_provider: 'No active provider is configured',
  source_not_found: 'Not found at source',
  source_changed: 'Source link changed during sync',
  missing_core_nutrition: 'Source has no core nutrition',
  no_unit_conversion: 'Serving unit cannot be converted',
  missing_variant: 'Food has no serving to update',
  provider_error: 'Could not read from the provider',
  update_failed: 'Could not save the refreshed food',
  worker_timeout: 'Processing timed out',
};
