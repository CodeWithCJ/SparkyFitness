import type { Meal, MealFood } from '@/types/meal';

// Full nutrient snapshot key set (mirrors meal_foods columns), independent of
// the user's visible-nutrient display preferences, so a linked sub-meal's
// stored snapshot is complete.
const ALL_NUTRIENT_KEYS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'saturated_fat',
  'polyunsaturated_fat',
  'monounsaturated_fat',
  'trans_fat',
  'cholesterol',
  'sodium',
  'potassium',
  'dietary_fiber',
  'sugars',
  'vitamin_a',
  'vitamin_c',
  'calcium',
  'iron',
  'caffeine_mg',
  'water_ml',
  'alcohol_g',
  'added_sugars',
] as const;

// Null means unknown for these, so one unknown ingredient makes the total
// unknown instead of a partial sum that outlives the child meal.
const UNKNOWN_WHEN_ANY_UNKNOWN: ReadonlySet<string> = new Set(['added_sugars']);

// Aggregates a meal's full recipe nutrition from its server-resolved foods
// (nested linked meals included), scaled by quantity / serving_size, so the
// parent's linked-meal row works with the per-row nutrition maths unchanged.
export function computeMealFullRecipeTotals(meal: Meal) {
  const totals: Record<string, number | null> = {};
  const customTotals: Record<string, number> = {};
  const foods = meal.foods || [];
  foods.forEach((component) => {
    const scale = component.quantity / (component.serving_size || 1);
    ALL_NUTRIENT_KEYS.forEach((key) => {
      const val = component[key as keyof MealFood];
      if (typeof val === 'number') {
        totals[key] = (totals[key] || 0) + val * scale;
      }
    });
    if (component.custom_nutrients) {
      Object.entries(component.custom_nutrients).forEach(([name, value]) => {
        customTotals[name] =
          (customTotals[name] || 0) +
          (typeof value === 'number' ? value : Number(value) || 0) * scale;
      });
    }
  });
  UNKNOWN_WHEN_ANY_UNKNOWN.forEach((key) => {
    const anyUnknown = foods.some(
      (component) => typeof component[key as keyof MealFood] !== 'number'
    );
    if (anyUnknown) totals[key] = null;
  });
  return { ...totals, custom_nutrients: customTotals };
}
