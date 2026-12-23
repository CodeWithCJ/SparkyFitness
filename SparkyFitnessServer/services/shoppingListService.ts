import {
  SHOPPING_LIST_LIMITS,
  type NewShoppingListItem,
  type ShoppingListItem,
} from '@workspace/shared';
import { getMealById } from '../models/mealRepository.js';
import {
  addShoppingItems,
  listShoppingItems,
  ShoppingListQuantityError,
} from '../models/shoppingListRepository.js';

/** Thrown when the recipe is not one the person can see. */
export class ShoppingListMealNotFoundError extends Error {}

/** Thrown when an ingredient's food is one the person cannot read. */
export class ShoppingListIngredientUnavailableError extends Error {}

interface MealFoodRow {
  item_type?: string | null;
  food_id?: string | null;
  food_name?: string | null;
  child_meal_name?: string | null;
  quantity?: number | string | null;
  unit?: string | null;
}

/**
 * The lines a recipe puts on the list: each ingredient at its amount for
 * `servings` (default the recipe's own yield), scaled like the recipe scaler.
 */
export function shoppingItemsForMeal(
  meal: {
    id: string;
    total_servings?: number | string | null;
    foods?: MealFoodRow[];
  },
  servings?: number
): NewShoppingListItem[] {
  const yieldServings =
    Number(meal.total_servings) > 0 ? Number(meal.total_servings) : 1;
  const target = servings ?? yieldServings;
  const items: NewShoppingListItem[] = [];
  for (const food of meal.foods ?? []) {
    const isMeal = food.item_type === 'meal';
    const name = (
      (isMeal ? food.child_meal_name || food.food_name : food.food_name) ?? ''
    ).trim();
    if (!name) {
      // A food the person cannot read has no name: say so rather than leave
      // the ingredient off the list.
      if (!isMeal && food.food_id) {
        throw new ShoppingListIngredientUnavailableError(
          'An ingredient of this recipe is not readable.'
        );
      }
      continue;
    }
    const quantity = Number(food.quantity);
    const scaled =
      Number.isFinite(quantity) && quantity > 0
        ? Math.max(
            0.001,
            Math.round(((quantity * target) / yieldServings) * 1000) / 1000
          )
        : null;
    if (scaled !== null && scaled > SHOPPING_LIST_LIMITS.maxQuantity) {
      throw new ShoppingListQuantityError('That amount is too large.');
    }
    items.push({
      name: name.slice(0, 200),
      quantity: scaled,
      unit: food.unit ? food.unit.slice(0, 40) : null,
      food_id: isMeal ? null : (food.food_id ?? null),
      meal_id: meal.id,
    });
  }
  return items;
}

/** Adds a recipe the person can see (theirs, family or public) to their list. */
export async function addMealToShoppingList(
  userId: string,
  mealId: string,
  servings: number | undefined,
  authenticatedUserId?: string
): Promise<ShoppingListItem[]> {
  const meal = await getMealById(mealId, userId);
  if (!meal) throw new ShoppingListMealNotFoundError('Meal not found.');
  const items = shoppingItemsForMeal(meal, servings);
  if (items.length === 0) return listShoppingItems(userId, authenticatedUserId);
  return addShoppingItems(userId, items, authenticatedUserId);
}
