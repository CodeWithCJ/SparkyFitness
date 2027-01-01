import { z } from 'zod';

export const exerciseEntryEditsSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  exercise_entry_id: z.string().nullable(),
  source: z.string().nullable(),
  source_id: z.string().nullable(),
  kind: z.enum(['trim']),
  keep_from: z.date(),
  keep_to: z.date(),
  original: z.unknown(),
  applied: z.unknown(),
  created_by_user_id: z.string().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});
export type ExerciseEntryEdits = z.infer<typeof exerciseEntryEditsSchema>;
