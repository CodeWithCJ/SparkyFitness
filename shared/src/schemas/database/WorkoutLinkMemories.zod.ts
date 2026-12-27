import { z } from 'zod';

export const workoutLinkMemoriesIdSchema = z.string();

export const workoutLinkMemoriesSchema = z.object({
  id: workoutLinkMemoriesIdSchema,
  user_id: z.string(),
  surviving_entry_id: z.string(),
  source: z.string(),
  source_ids: z.array(z.string()),
  entry_date: z.string(),
  resolution: z.string(),
  custom_calories: z.number().nullable(),
  surviving_supplies: z.array(z.string()).nullable(),
  created_at: z.coerce.date(),
});

export const workoutLinkMemoriesInitializerSchema = z.object({
  id: workoutLinkMemoriesIdSchema.optional(),
  user_id: z.string(),
  surviving_entry_id: z.string(),
  source: z.string(),
  source_ids: z.array(z.string()),
  entry_date: z.string(),
  resolution: z.string(),
  custom_calories: z.number().optional().nullable(),
  surviving_supplies: z.array(z.string()).optional().nullable(),
  created_at: z.coerce.date().optional(),
});

export const workoutLinkMemoriesMutatorSchema =
  workoutLinkMemoriesInitializerSchema.partial();

export type WorkoutLinkMemories = z.infer<typeof workoutLinkMemoriesSchema>;
export type WorkoutLinkMemoriesInitializer = z.infer<
  typeof workoutLinkMemoriesInitializerSchema
>;
export type WorkoutLinkMemoriesMutator = z.infer<
  typeof workoutLinkMemoriesMutatorSchema
>;
