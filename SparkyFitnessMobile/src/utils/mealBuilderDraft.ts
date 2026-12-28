import type { Meal, MealFood, MealIngredientDraft } from '../types/meals';
import type { FoodEntryMealFood } from '../types/foodEntryMeals';
import type { FoodItem } from '../types/foods';
import type { FoodDisplayValues } from './foodDetails';
import { toFiniteNumber } from './numericInput';
import { buildMealDisplayValuesFromFoods } from './mealNutrition';

interface BuildMealIngredientDraftInput {
  // A logged ingredient can outlive either library link.
  foodId: string | undefined;
  variantId: string | undefined;
  quantity: number;
  unit?: string;
  foodName: string;
  brand?: string | null;
  values: FoodDisplayValues;
}

function toFiniteString(value: unknown, fallback: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed ? trimmed : fallback;
}

function normalizeMealIngredientDraft(
  draft: MealIngredientDraft
): MealIngredientDraft {
  return {
    ...draft,
    quantity: toFiniteNumber(draft.quantity),
    unit: toFiniteString(draft.unit, draft.serving_unit || 'serving'),
    serving_size: toFiniteNumber(draft.serving_size),
    serving_unit: toFiniteString(draft.serving_unit, 'serving'),
    calories: toFiniteNumber(draft.calories),
    protein: toFiniteNumber(draft.protein),
    carbs: toFiniteNumber(draft.carbs),
    fat: toFiniteNumber(draft.fat),
    dietary_fiber:
      draft.dietary_fiber == null
        ? undefined
        : toFiniteNumber(draft.dietary_fiber),
    saturated_fat:
      draft.saturated_fat == null
        ? undefined
        : toFiniteNumber(draft.saturated_fat),
    sodium: draft.sodium == null ? undefined : toFiniteNumber(draft.sodium),
    sugars: draft.sugars == null ? undefined : toFiniteNumber(draft.sugars),
    trans_fat:
      draft.trans_fat == null ? undefined : toFiniteNumber(draft.trans_fat),
    potassium:
      draft.potassium == null ? undefined : toFiniteNumber(draft.potassium),
    calcium: draft.calcium == null ? undefined : toFiniteNumber(draft.calcium),
    iron: draft.iron == null ? undefined : toFiniteNumber(draft.iron),
    caffeine_mg:
      draft.caffeine_mg == null ? undefined : toFiniteNumber(draft.caffeine_mg),
    water_ml:
      draft.water_ml == null ? undefined : toFiniteNumber(draft.water_ml),
    alcohol_g:
      draft.alcohol_g == null ? undefined : toFiniteNumber(draft.alcohol_g),
    added_sugars:
      draft.added_sugars == null ? null : toFiniteNumber(draft.added_sugars),
    cholesterol:
      draft.cholesterol == null ? undefined : toFiniteNumber(draft.cholesterol),
    vitamin_a:
      draft.vitamin_a == null ? undefined : toFiniteNumber(draft.vitamin_a),
    vitamin_c:
      draft.vitamin_c == null ? undefined : toFiniteNumber(draft.vitamin_c),
  };
}

export function buildMealIngredientDraft({
  foodId,
  variantId,
  quantity,
  unit,
  foodName,
  brand,
  values,
}: BuildMealIngredientDraftInput): MealIngredientDraft {
  return normalizeMealIngredientDraft({
    food_id: foodId,
    variant_id: variantId,
    quantity,
    unit: unit ?? values.servingUnit,
    food_name: foodName,
    brand: brand ?? null,
    serving_size: values.servingSize,
    serving_unit: values.servingUnit,
    calories: values.calories,
    protein: values.protein,
    carbs: values.carbs,
    fat: values.fat,
    dietary_fiber: values.fiber,
    saturated_fat: values.saturatedFat,
    sodium: values.sodium,
    sugars: values.sugars,
    trans_fat: values.transFat,
    potassium: values.potassium,
    calcium: values.calcium,
    iron: values.iron,
    caffeine_mg: values.caffeineMg,
    water_ml: values.waterMl,
    alcohol_g: values.alcoholG,
    added_sugars: values.addedSugars,
    cholesterol: values.cholesterol,
    vitamin_a: values.vitaminA,
    vitamin_c: values.vitaminC,
  });
}

export function buildMealIngredientDraftFromSavedFood(
  food: FoodItem,
  quantity: number,
  unit?: string
): MealIngredientDraft {
  if (!food.default_variant.id) {
    throw new Error('Server did not return a variant ID for the saved food');
  }

  return normalizeMealIngredientDraft({
    food_id: food.id,
    variant_id: food.default_variant.id,
    quantity,
    unit: unit ?? food.default_variant.serving_unit,
    food_name: food.name,
    brand: food.brand ?? null,
    serving_size: food.default_variant.serving_size,
    serving_unit: food.default_variant.serving_unit,
    calories: food.default_variant.calories,
    protein: food.default_variant.protein,
    carbs: food.default_variant.carbs,
    fat: food.default_variant.fat,
    dietary_fiber: food.default_variant.dietary_fiber,
    saturated_fat: food.default_variant.saturated_fat,
    sodium: food.default_variant.sodium,
    sugars: food.default_variant.sugars,
    trans_fat: food.default_variant.trans_fat,
    potassium: food.default_variant.potassium,
    calcium: food.default_variant.calcium,
    iron: food.default_variant.iron,
    caffeine_mg: food.default_variant.caffeine_mg,
    water_ml: food.default_variant.water_ml,
    alcohol_g: food.default_variant.alcohol_g,
    added_sugars: food.default_variant.added_sugars,
    cholesterol: food.default_variant.cholesterol,
    vitamin_a: food.default_variant.vitamin_a,
    vitamin_c: food.default_variant.vitamin_c,
  });
}

// Logged-meal component foods (FoodEntryMealFood) carry no brand and arrive at
// BASE (unscaled) quantities from the server, which is exactly the shape the
// ingredient editor works in. Spread-then-normalize so the full nutrient
// snapshot (poly/mono fat, glycemic index, custom nutrients) survives a round
// trip rather than being dropped.
export function buildMealIngredientDraftFromEntryMealFood(
  food: FoodEntryMealFood
): MealIngredientDraft {
  return normalizeMealIngredientDraft({
    ...food,
    food_id: food.food_id ?? undefined,
    variant_id: food.variant_id ?? undefined,
    brand: null,
    calories: food.calories ?? 0,
    protein: food.protein ?? 0,
    carbs: food.carbs ?? 0,
    fat: food.fat ?? 0,
  });
}

export function buildMealIngredientDraftFromMealFood(
  food: MealFood
): MealIngredientDraft {
  return normalizeMealIngredientDraft({
    item_type: food.item_type,
    food_id: food.food_id,
    child_meal_id: food.child_meal_id,
    variant_id: food.variant_id,
    quantity: food.quantity,
    unit: food.unit,
    food_name:
      food.item_type === 'meal'
        ? food.child_meal_name || food.food_name
        : food.food_name,
    brand: food.brand,
    serving_size: food.serving_size,
    serving_unit: food.serving_unit,
    calories: food.calories,
    protein: food.protein,
    carbs: food.carbs,
    fat: food.fat,
    dietary_fiber: food.dietary_fiber,
    saturated_fat: food.saturated_fat,
    sodium: food.sodium,
    sugars: food.sugars,
    trans_fat: food.trans_fat,
    potassium: food.potassium,
    calcium: food.calcium,
    iron: food.iron,
    caffeine_mg: food.caffeine_mg,
    water_ml: food.water_ml,
    alcohol_g: food.alcohol_g,
    added_sugars: food.added_sugars,
    cholesterol: food.cholesterol,
    vitamin_a: food.vitamin_a,
    vitamin_c: food.vitamin_c,
    custom_nutrients: food.custom_nutrients,
  });
}

/**
 * A saved meal linked into another meal, exactly as the web meal builder
 * stores it. The quantity is in the child meal's own serving unit; the row is
 * the whole recipe (`serving_size * total_servings`) with full-recipe totals,
 * so the usual `value * quantity / serving_size` math gives the picked share.
 * The server recomputes linked-row nutrition on read, so these are a preview.
 */
export function buildLinkedMealIngredientDraft(
  meal: Meal,
  quantity: number
): MealIngredientDraft {
  const totals = buildMealDisplayValuesFromFoods(
    meal.foods ?? [],
    meal,
    'total'
  );
  const servingUnit = meal.serving_unit || 'serving';
  return normalizeMealIngredientDraft({
    item_type: 'meal',
    child_meal_id: meal.id,
    food_name: meal.name,
    brand: null,
    quantity,
    unit: servingUnit,
    serving_size: (meal.serving_size || 1) * (meal.total_servings || 1),
    serving_unit: servingUnit,
    calories: totals.calories,
    protein: totals.protein,
    carbs: totals.carbs,
    fat: totals.fat,
    dietary_fiber: totals.fiber,
    saturated_fat: totals.saturatedFat,
    sodium: totals.sodium,
    sugars: totals.sugars,
    trans_fat: totals.transFat,
    potassium: totals.potassium,
    calcium: totals.calcium,
    iron: totals.iron,
    caffeine_mg: totals.caffeineMg,
    water_ml: totals.waterMl,
    alcohol_g: totals.alcoholG,
    cholesterol: totals.cholesterol,
    vitamin_a: totals.vitaminA,
    vitamin_c: totals.vitaminC,
    added_sugars: totals.addedSugars,
  });
}

/**
 * The quantity a linked meal row starts from when edited, in the child meal's
 * own unit. Old rows stored "servings" against a meal measured in another
 * unit; the server flattens those the same way (quantity x serving size).
 */
export function linkedMealEditQuantity(
  row: Pick<MealFood, 'quantity' | 'unit'>,
  child: Pick<Meal, 'serving_size' | 'serving_unit'>
): number {
  const childUnit = child.serving_unit || 'serving';
  const rowUnit = row.unit || 'serving';
  if (rowUnit === 'serving' && childUnit !== 'serving') {
    return row.quantity * (child.serving_size || 1);
  }
  return row.quantity;
}
