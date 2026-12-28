import { z } from 'zod';

/**
 * The weekdays a person trains on, 0 = Sunday, sorted and without repeats.
 * Empty means whenever they like. Used by the run program (`run_days`) and by
 * rotating workout plans (`training_days`).
 */
export const trainingDaysSchema = z
  .array(z.number().int().min(0).max(6))
  .max(7)
  .transform((days) => sortedDays(days));

function sortedDays(days: readonly number[]): number[] {
  return [...new Set(days)].sort((a, b) => a - b);
}

/** Flips one weekday on or off. */
export function toggleTrainingDay(
  days: readonly number[],
  day: number
): number[] {
  return days.includes(day)
    ? days.filter((d) => d !== day)
    : sortedDays([...days, day]);
}
