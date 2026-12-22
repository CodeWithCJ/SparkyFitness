import type { DailyFoodEntry } from '@/types/reports';

/**
 * Whether a report row is a food to list. Caffeine samples synced on their own
 * are not, though their caffeine still belongs in the day's totals. An older
 * server sends no flag, so every row is listed.
 */
export const isListedFood = (entry: DailyFoodEntry) =>
  !entry.is_standalone_caffeine;
