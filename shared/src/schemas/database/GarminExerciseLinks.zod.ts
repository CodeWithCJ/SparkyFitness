import { z } from 'zod';

// The exercise last sent to Garmin Connect under each Garmin code, one row per
// user per code. garmin_exercise is '' when only the category was sent.
export const garminExerciseLinksSchema = z.object({
  user_id: z.string(),
  garmin_category: z.string(),
  garmin_exercise: z.string(),
  exercise_id: z.string(),
  sent_at: z.coerce.date(),
});

export const garminExerciseLinksInitializerSchema = garminExerciseLinksSchema
  .omit({ sent_at: true })
  .extend({ sent_at: z.coerce.date().optional() });

export type GarminExerciseLinks = z.infer<typeof garminExerciseLinksSchema>;
export type GarminExerciseLinksInitializer = z.infer<
  typeof garminExerciseLinksInitializerSchema
>;
