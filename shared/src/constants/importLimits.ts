/**
 * Most rows one bulk import request may carry. The server refuses a larger
 * request with 400; clients split bigger imports into requests of this size.
 */
export const FOOD_DIARY_IMPORT_MAX_ROWS = 5000;
export const FOOD_IMPORT_MAX_ROWS = 2000;
export const FOOD_IMPORT_MAX_VARIANTS_PER_FOOD = 100;
export const FOOD_IMPORT_MAX_TOTAL_VARIANTS = 5000;
/** Remote image URLs one imported food may list. */
export const FOOD_IMPORT_MAX_IMAGES_PER_FOOD = 10;
/** Remote image URLs one food import request may download in all. */
export const FOOD_IMPORT_MAX_IMAGES = 200;
export const EXERCISE_IMPORT_MAX_ROWS = 2000;
/** Sets one imported exercise entry may carry. */
export const EXERCISE_IMPORT_MAX_SETS_PER_ENTRY = 200;
/** Activity detail rows one imported exercise entry may carry. */
export const EXERCISE_IMPORT_MAX_ACTIVITY_DETAILS_PER_ENTRY = 100;
/** Sets plus activity detail rows one exercise import request may carry in all. */
export const EXERCISE_IMPORT_MAX_TOTAL_NESTED_ITEMS =
  EXERCISE_IMPORT_MAX_ROWS * 10;
/** Image URLs one imported exercise may list. */
export const EXERCISE_IMPORT_MAX_IMAGES_PER_ROW = 10;
/** Image URLs one exercise import request may list in all. */
export const EXERCISE_IMPORT_MAX_IMAGES = 200;

/**
 * The image URLs an imported exercise lists: its `images` value split on
 * commas, blanks dropped. Anything but text lists none.
 */
export function exerciseImportImageUrls(images: unknown): string[] {
  if (typeof images !== 'string') return [];
  return images
    .split(',')
    .map((url) => url.trim())
    .filter((url) => url.length > 0);
}

interface FoodDiaryImportGroupingRow {
  date?: string;
  meal_type?: string;
  meal_name?: string;
}

/**
 * The key that ties diary import rows into one logged meal: rows with the
 * same day, meal type and meal name (case-insensitive) become one meal.
 * Rows with no meal name are logged on their own and have no key.
 */
export function foodDiaryImportMealKey(
  row: FoodDiaryImportGroupingRow
): string | null {
  const mealName = (row.meal_name || '').trim();
  if (!mealName) return null;
  return `${row.date ?? ''}|${row.meal_type ?? ''}|${mealName.toLowerCase()}`;
}

/**
 * Splits diary import rows into batches of at most `maxRows`, never putting
 * the rows of one meal into two batches (a meal bigger than `maxRows` gets a
 * batch of its own, which the server will refuse). Each batch lists the
 * positions of its rows in `rows`, in their original order.
 */
export function batchFoodDiaryImportRows<T extends FoodDiaryImportGroupingRow>(
  rows: readonly T[],
  maxRows: number = FOOD_DIARY_IMPORT_MAX_ROWS
): number[][] {
  const units: number[][] = [];
  const unitByMeal = new Map<string, number[]>();
  rows.forEach((row, index) => {
    const key = foodDiaryImportMealKey(row);
    if (key === null) {
      units.push([index]);
      return;
    }
    const existing = unitByMeal.get(key);
    if (existing) {
      existing.push(index);
    } else {
      const unit = [index];
      unitByMeal.set(key, unit);
      units.push(unit);
    }
  });

  const batches: number[][] = [];
  let current: number[] = [];
  for (const unit of units) {
    if (current.length > 0 && current.length + unit.length > maxRows) {
      batches.push(current);
      current = [];
    }
    current.push(...unit);
  }
  if (current.length > 0) batches.push(current);
  return batches.map((batch) => batch.sort((a, b) => a - b));
}
