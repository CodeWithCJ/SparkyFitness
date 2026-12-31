import { z } from 'zod';
import { ACTIVITY_SPORTS } from '../../utils/activitySport.ts';

export const exerciseEntryMapLinesSchema = z.object({
  exercise_entry_id: z.string(),
  user_id: z.string(),
  sport: z.enum(ACTIVITY_SPORTS),
  /** Encoded lines; empty for a track with no route. */
  lines: z.array(z.string()),
  distance_meters: z.number(),
  track_revision: z.string(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const exerciseEntryMapLinesInitializerSchema =
  exerciseEntryMapLinesSchema.partial({ created_at: true, updated_at: true });

export const exerciseEntryMapLinesMutatorSchema =
  exerciseEntryMapLinesInitializerSchema.partial();

export type ExerciseEntryMapLines = z.infer<typeof exerciseEntryMapLinesSchema>;
export type ExerciseEntryMapLinesInitializer = z.infer<
  typeof exerciseEntryMapLinesInitializerSchema
>;
export type ExerciseEntryMapLinesMutator = z.infer<
  typeof exerciseEntryMapLinesMutatorSchema
>;
