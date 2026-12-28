import type { DailyCompletenessDay } from '../schemas/api/DailyCompleteness.api.zod.ts';

export const NUTRITION_MINIMUM_PERCENTAGES = [0, 25, 50, 75] as const;

export type NutritionDayReason =
  'unfinished' | 'unlogged' | 'partial' | 'belowGoal' | 'included';

/** A completeness estimate for reporting only. A manual choice overrides the percentage,
 * never the calendar cutoff or the requirement for an actual diary entry. */
export function nutritionDayReason(
  date: string,
  today: string,
  calories: number,
  goal: number | null | undefined,
  minimumPercent: number,
  day?: DailyCompletenessDay
): NutritionDayReason {
  if (date >= today) return 'unfinished';
  const food = day?.categories.find((item) => item.category === 'food');
  if (!(food?.derivedHasEntries ?? calories > 0)) return 'unlogged';
  if (food?.explicitStatus === 'partial') return 'partial';
  if (food?.explicitStatus === 'complete') return 'included';
  if (food?.explicitStatus === 'complete_none') return 'unlogged';
  return goal &&
    goal > 0 &&
    minimumPercent > 0 &&
    calories < (goal * minimumPercent) / 100
    ? 'belowGoal'
    : 'included';
}
