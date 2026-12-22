/**
 * Provider-hosted image URLs for the demo seed rows.
 *
 * The seeded foods and exercises stay custom rows with their own names and
 * numbers. Only their pictures come from the same free providers the app
 * already offers (Open Food Facts and Free Exercise DB), so the demo looks
 * complete without storing copied image files.
 */
export const OPEN_FOOD_FACTS_IMAGE_BASE =
  'https://images.openfoodfacts.org/images/products/';

export const FREE_EXERCISE_DB_IMAGE_BASE =
  'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';

/** Front photo path for an Open Food Facts product, e.g. "00684699/front_en.23.400.jpg". */
export function openFoodFactsImage(productImagePath: string): string {
  return `${OPEN_FOOD_FACTS_IMAGE_BASE}${productImagePath}`;
}

/** Picture for a Free Exercise DB exercise id, e.g. "Barbell_Bench_Press_-_Medium_Grip". */
export function freeExerciseDbImage(exerciseId: string): string {
  return `${FREE_EXERCISE_DB_IMAGE_BASE}${exerciseId}/0.jpg`;
}
