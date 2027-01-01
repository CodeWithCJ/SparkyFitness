import { z } from 'zod';

/** Which report a saved load is for: the two pick a day's steps differently. */
export const dailyWalkingLoadKindSchema = z.enum(['training', 'strain']);

export const dailyWalkingLoadsSchema = z.object({
  user_id: z.string(),
  kind: dailyWalkingLoadKindSchema,
  entry_date: z.string(),
  walking_load: z.number(),
  inputs_key: z.string(),
  updated_at: z.coerce.date(),
});

export const dailyWalkingLoadsInitializerSchema = dailyWalkingLoadsSchema
  .omit({ updated_at: true })
  .extend({ updated_at: z.coerce.date().optional() });

export const dailyWalkingLoadsMutatorSchema = dailyWalkingLoadsSchema.partial();

export type DailyWalkingLoadKind = z.infer<typeof dailyWalkingLoadKindSchema>;
export type DailyWalkingLoads = z.infer<typeof dailyWalkingLoadsSchema>;
export type DailyWalkingLoadsInitializer = z.infer<
  typeof dailyWalkingLoadsInitializerSchema
>;
export type DailyWalkingLoadsMutator = z.infer<
  typeof dailyWalkingLoadsMutatorSchema
>;
