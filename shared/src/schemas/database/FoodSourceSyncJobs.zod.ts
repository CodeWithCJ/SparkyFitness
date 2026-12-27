import { z } from 'zod';

export const foodSourceSyncJobStatusValues = [
  'queued',
  'running',
  'done',
  'failed',
  'cancelled',
] as const;

export const foodSourceSyncJobOptionsSchema = z.object({
  update_diary_entries: z.boolean(),
  sync_diary_photos: z.boolean(),
});

/** One bulk refresh-from-source job owned by a single person. */
export const foodSourceSyncJobsSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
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
  created_at: z.coerce.date(),
  started_at: z.coerce.date().nullable(),
  finished_at: z.coerce.date().nullable(),
  updated_at: z.coerce.date(),
});

export type FoodSourceSyncJobs = z.infer<typeof foodSourceSyncJobsSchema>;
export type FoodSourceSyncJobStatus =
  (typeof foodSourceSyncJobStatusValues)[number];
export type FoodSourceSyncOptions = z.infer<
  typeof foodSourceSyncJobOptionsSchema
>;
