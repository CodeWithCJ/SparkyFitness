import { z } from 'zod';
import { dateSchema, uuidSchema, withDayNote } from './common.js';

export const activitySamplesInput = z.object({
  exercise_entry_id: uuidSchema
    .optional()
    .describe(
      'Exercise entry id from the exercise diary. Takes precedence over date.'
    ),
  date: dateSchema
    .optional()
    .describe(
      withDayNote('Day of the activity, used when no entry id is given')
    ),
  exercise_name: z
    .string()
    .optional()
    .describe(
      'Optional case-insensitive name filter used with date, e.g. "run" or "treadmill".'
    ),
  interval_minutes: z.coerce
    .number()
    .int()
    .min(1)
    .max(60)
    .optional()
    .describe('Length of each row in minutes (default 1).'),
});

export const activitySamplesSchema = activitySamplesInput
  .strict()
  .refine((a) => Boolean(a.exercise_entry_id) || Boolean(a.date), {
    message:
      'Provide exercise_entry_id, or date (optionally with exercise_name).',
  });
