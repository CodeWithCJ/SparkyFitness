import { z } from 'zod';

export const exerciseMovementGuidesSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  exercise_id: z.uuid(),
  source: z.enum(['camera', 'watch']),
  view: z.enum(['front', 'side', 'diagonal', 'wrist']),
  guide: z.record(z.string(), z.unknown()),
  reps_taught: z.number().int(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  created_by_user_id: z.uuid().nullable(),
  updated_by_user_id: z.uuid().nullable(),
});

export type ExerciseMovementGuides = z.infer<
  typeof exerciseMovementGuidesSchema
>;
