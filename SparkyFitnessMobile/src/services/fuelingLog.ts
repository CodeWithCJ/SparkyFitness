import { createFoodEntry } from './api/foodEntriesApi';
import { fetchMealTypes } from './api/mealTypesApi';
import { queryClient } from '../hooks/queryClient';
import { invalidateFoodCache } from '../hooks/invalidateFoodCache';
import { ApiError } from './api/errors';
import { toLocalDateString } from '../utils/dateUtils';
import {
  buildFuelingEntryPayload,
  pickFuelingMealTypeId,
  type FuelingFoodRef,
} from '../utils/fuelingLog';

export interface LogFuelingPortionInput {
  productName: string;
  portionGrams: number;
  food?: FuelingFoodRef | null;
}

const pad = (value: number) => String(value).padStart(2, '0');

const MISSING_FOOD_STATUSES = [400, 404, 422];

function isMissingFoodError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    MISSING_FOOD_STATUSES.includes(error.statusCode)
  );
}

/**
 * Logs one fueling portion to today's diary, for the reminder's Log it action.
 * Throws when there is no meal to put it in or the server refuses, so the
 * caller can tell the person it did not go through.
 */
export async function logFuelingPortion(
  input: LogFuelingPortionInput,
  now: Date = new Date()
): Promise<void> {
  const mealTypes = (await fetchMealTypes()).filter(
    (mealType) => mealType.is_visible
  );
  const mealTypeId = pickFuelingMealTypeId(mealTypes);
  if (!mealTypeId) throw new Error('No meal type available to log fuel into');

  // One instant gives both the day and the time, so a call that runs past
  // midnight cannot pair the new day with the old clock time.
  const entryDate = toLocalDateString(now);
  const build = (food: LogFuelingPortionInput['food']) =>
    buildFuelingEntryPayload({
      productName: input.productName,
      portionGrams: input.portionGrams,
      food,
      mealTypeId,
      entryDate,
      entryTime: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    });

  let entry;
  try {
    entry = await createFoodEntry(build(input.food));
  } catch (error) {
    // The saved food may have been deleted since the plan was made; the carbs
    // are still worth logging, so fall back to a standalone entry. Only a
    // confirmed refusal of the food counts: after a lost response the first
    // entry may exist, and a second one would double the carbs.
    if (!input.food || !isMissingFoodError(error)) throw error;
    entry = await createFoodEntry(build(null));
  }
  invalidateFoodCache(queryClient, entry.entry_date);
}
