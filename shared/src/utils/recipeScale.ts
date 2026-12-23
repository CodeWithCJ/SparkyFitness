/*
 * Scaling a recipe's ingredient amounts to another yield, for cooking. It
 * changes what is shown only: a meal's stored ingredients, its nutrition per
 * serving and what is logged stay as saved.
 */

/** The smallest and largest yield the scaler offers. */
export const RECIPE_SCALE_MIN_SERVINGS = 1;
export const RECIPE_SCALE_MAX_SERVINGS = 99;

/**
 * An ingredient amount for `toServings` when the recipe as saved makes
 * `fromServings`, rounded the way a cook reads it: two decimals under 10, one
 * under 100, whole numbers above. Returns the amount unchanged when either
 * yield is not a positive number.
 */
export function scaleRecipeQuantity(
  quantity: number,
  fromServings: number,
  toServings: number
): number {
  if (!Number.isFinite(quantity)) return quantity;
  if (!(fromServings > 0) || !(toServings > 0)) return quantity;
  const scaled = (quantity * toServings) / fromServings;
  const magnitude = Math.abs(scaled);
  const decimals = magnitude < 10 ? 2 : magnitude < 100 ? 1 : 0;
  const factor = 10 ** decimals;
  return Math.round(scaled * factor) / factor;
}

/** The next yield a − or + step gives, kept within the scaler's range. A
 * fractional saved yield (2.5) steps to whole numbers (2 or 3). */
export function stepRecipeServings(current: number, direction: -1 | 1): number {
  const next = direction > 0 ? Math.floor(current) + 1 : Math.ceil(current) - 1;
  return Math.min(
    RECIPE_SCALE_MAX_SERVINGS,
    Math.max(RECIPE_SCALE_MIN_SERVINGS, next)
  );
}
