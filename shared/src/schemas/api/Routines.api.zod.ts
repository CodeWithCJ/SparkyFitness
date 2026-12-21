import { z } from 'zod';

export const routineItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  display_name: z.string().nullable(),
  routine_group: z.string().nullable(),
  notes: z.string().nullable(),
  schedule_type: z.string().nullable(),
  schedule_days_of_week: z.array(z.number().int()).nullable(),
  schedule_interval_days: z.number().int().nullable(),
  schedule_start_date: z.string().nullable(),
  reminder_times: z.array(z.string()).nullable(),
  due: z.boolean(),
  done: z.boolean().nullable(),
  streak: z.number().int().nonnegative(),
});

export const routinesResponseSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  routines: z.array(routineItemSchema),
});

export const routineLogRequestSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  done: z.boolean(),
});

export const routineLogResponseSchema = z.object({
  id: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  done: z.boolean(),
  routine: routineItemSchema.nullable(),
});

export type RoutineItem = z.infer<typeof routineItemSchema>;
export type RoutinesResponse = z.infer<typeof routinesResponseSchema>;
export type RoutineLogRequest = z.infer<typeof routineLogRequestSchema>;
export type RoutineLogResponse = z.infer<typeof routineLogResponseSchema>;
