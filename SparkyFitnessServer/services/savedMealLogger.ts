import foodEntryService from './foodEntryService.js';

interface SavedMealLog {
  userId: string;
  mealId: string;
  mealTypeId: string | null;
  entryDate: string;
  entryTime: string | null;
  quantity: number;
  unit: string;
  /** Idempotency key of an offline replay. */
  clientId?: string | null;
}

/**
 * Logs a saved meal the way the diary does. One-press paths (action tags,
 * meal-linked drinks) share it. The caller checks that the meal exists:
 * createFoodEntryMeal would log an empty meal for a missing one.
 */
export function logSavedMeal(
  authenticatedUserId: string,
  actingUserId: string,
  meal: SavedMealLog
) {
  return foodEntryService.createFoodEntryMeal(
    authenticatedUserId,
    actingUserId,
    {
      user_id: meal.userId,
      meal_template_id: meal.mealId,
      meal_type_id: meal.mealTypeId,
      entry_date: meal.entryDate,
      entry_time: meal.entryTime,
      quantity: meal.quantity,
      unit: meal.unit,
      ...(meal.clientId ? { client_id: meal.clientId } : {}),
      // The serving model current clients use (issue #1023).
      _clientMealModelVersion: 2,
    }
  );
}
