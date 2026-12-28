import { z } from 'zod';

/** Categories tracked by the daily completeness bar (#2503). */
export const COMPLETENESS_CATEGORIES = [
  'food',
  'drinks',
  'medication',
  'supplements',
] as const;

export const COMPLETENESS_STATUSES = [
  'complete',
  'complete_none',
  'partial',
] as const;

export const CompletenessCategorySchema = z.enum(COMPLETENESS_CATEGORIES);
export const CompletenessStatusSchema = z.enum(COMPLETENESS_STATUSES);

export type CompletenessCategory = z.infer<typeof CompletenessCategorySchema>;
export type CompletenessStatus = z.infer<typeof CompletenessStatusSchema>;

export const dailyCompletenessStatusSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  entry_date: z.string(),
  category: CompletenessCategorySchema,
  status: CompletenessStatusSchema,
  updated_at: z.coerce.date(),
});

export const dailyCompletenessStatusInitializerSchema = z.object({
  id: z.string().optional(),
  user_id: z.string(),
  entry_date: z.string(),
  category: CompletenessCategorySchema,
  status: CompletenessStatusSchema,
  updated_at: z.coerce.date().optional(),
});

export type DailyCompletenessStatus = z.infer<
  typeof dailyCompletenessStatusSchema
>;
export type DailyCompletenessStatusInitializer = z.infer<
  typeof dailyCompletenessStatusInitializerSchema
>;
