import { z } from 'zod';

export const foodSourceSyncItemStatusValues = [
  'pending',
  'processing',
  'done',
  'cancelled',
] as const;

export const foodSourceSyncItemOutcomeValues = [
  'updated',
  'unchanged',
  'skipped',
  'failed',
] as const;

/** One food queued inside a bulk refresh-from-source job. */
export const foodSourceSyncJobItemsSchema = z.object({
  id: z.string().uuid(),
  job_id: z.string().uuid(),
  user_id: z.string().uuid(),
  food_id: z.string().uuid(),
  food_name: z.string(),
  provider_type: z.string().nullable(),
  status: z.enum(foodSourceSyncItemStatusValues),
  outcome: z.enum(foodSourceSyncItemOutcomeValues).nullable(),
  reason: z.string().nullable(),
  detail: z.unknown().nullable(),
  attempts: z.number().int(),
  diary_entries_updated: z.number().int(),
  locked_at: z.coerce.date().nullable(),
  claim_token: z.string().uuid().nullable(),
  processed_at: z.coerce.date().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export type FoodSourceSyncJobItems = z.infer<
  typeof foodSourceSyncJobItemsSchema
>;
export type FoodSourceSyncItemStatus =
  (typeof foodSourceSyncItemStatusValues)[number];
export type FoodSourceSyncItemOutcome =
  (typeof foodSourceSyncItemOutcomeValues)[number];
