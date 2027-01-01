/**
 * `GET /api/v2/reports/logging-streak`: the signed-in person's days logged in a
 * row (food, exercise or check-in), now and at best.
 */
import { z } from 'zod';

export const loggingStreakResponseSchema = z.object({
  current: z.number().int().nonnegative(),
  longest: z.number().int().nonnegative(),
});
export type LoggingStreakResponse = z.infer<typeof loggingStreakResponseSchema>;
