/**
 * Where the quantity starts when a food is opened to log (#3929).
 * - current: the serving's size, as before
 * - serving: the labelled serving when the provider has one, else as before
 * - last_used: the amount and unit last logged for this food, else as before
 * - blank: empty, the person types the amount
 */
export const FOOD_QUANTITY_MODES = [
  'current',
  'serving',
  'last_used',
  'blank',
] as const;
export type FoodQuantityMode = (typeof FOOD_QUANTITY_MODES)[number];
export const DEFAULT_FOOD_QUANTITY_MODE: FoodQuantityMode = 'current';

/** How a day's nutrient totals are shown against their goals (#2792). */
export const NUTRIENT_DISPLAY_MODES = [
  'consumed',
  'remaining',
  'both',
] as const;
export type NutrientDisplayMode = (typeof NUTRIENT_DISPLAY_MODES)[number];
export const DEFAULT_NUTRIENT_DISPLAY_MODE: NutrientDisplayMode = 'consumed';
