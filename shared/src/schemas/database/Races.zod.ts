import { z } from 'zod';

export const racesIdSchema = z.string();

export const racesSchema = z.object({
  id: racesIdSchema,
  user_id: z.string(),
  name: z.string().nullable(),
  race_date: z.coerce.date(),
  distance_km: z.number().nullable(),
  surface: z.string(),
  goal_seconds: z.number().int().nullable(),
  official_seconds: z.number().int().nullable(),
  place: z.number().int().nullable(),
  field_size: z.number().int().nullable(),
  category: z.string().nullable(),
  notes: z.string().nullable(),
  exercise_entry_id: z.string().nullable(),
  pacing_strategy: z.string().nullable(),
  pacing_route_id: z.string().nullable(),
  result_prompted_at: z.coerce.date().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const racesInitializerSchema = racesSchema
  .partial()
  .required({ user_id: true, race_date: true });

export const racesMutatorSchema = racesSchema.partial();

export type RacesRow = z.infer<typeof racesSchema>;
export type RacesInitializer = z.infer<typeof racesInitializerSchema>;
export type RacesMutator = z.infer<typeof racesMutatorSchema>;
