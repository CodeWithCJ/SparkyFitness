import { z } from 'zod';

export const runGoalsIdSchema = z.string();

export const runGoalsSchema = z.object({
  id: runGoalsIdSchema,
  user_id: z.string(),
  weekly_distance_km: z.number().nullable(),
  race_id: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const runGoalsInitializerSchema = z.object({
  id: runGoalsIdSchema.optional(),
  user_id: z.string(),
  weekly_distance_km: z.number().nullable().optional(),
  race_id: z.string().nullable().optional(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
});

export const runGoalsMutatorSchema = z.object({
  id: runGoalsIdSchema.optional(),
  user_id: z.string().optional(),
  weekly_distance_km: z.number().nullable().optional(),
  race_id: z.string().nullable().optional(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
});

export type RunGoalsRow = z.infer<typeof runGoalsSchema>;
export type RunGoalsInitializer = z.infer<typeof runGoalsInitializerSchema>;
export type RunGoalsMutator = z.infer<typeof runGoalsMutatorSchema>;
