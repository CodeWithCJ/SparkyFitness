import { z } from 'zod';
import {
  trainingBreakActivitySchema,
  trainingBreakReasonSchema,
  trainingBreakReturnChoiceSchema,
} from '../api/TrainingBreak.api.zod.ts';

/** `training_breaks`: time off from training. Owner-only. */
export const trainingBreaksSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  reason: trainingBreakReasonSchema,
  start_date: z.coerce.date(),
  end_date: z.coerce.date().nullable(),
  activity: trainingBreakActivitySchema,
  checked_on: z.coerce.date().nullable(),
  cleared_on: z.coerce.date().nullable(),
  return_choice: trainingBreakReturnChoiceSchema.nullable(),
  resolved_on: z.coerce.date().nullable(),
  return_program_id: z.string().nullable(),
  return_run_target: z.number().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});
export type TrainingBreaksRow = z.infer<typeof trainingBreaksSchema>;
