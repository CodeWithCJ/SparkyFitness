import {
  recipeTotalMinutes,
  type MealRecipeDetails,
} from '../schemas/api/Recipe.api.zod.ts';

/*
 * The recipe library's quick filters, shared by web and mobile so a chip means
 * the same thing in both apps. Ids only; each app words the chips.
 */

/** A recipe counts as quick when prep plus cook time is at most this. */
export const RECIPE_QUICK_MAX_MINUTES = 20;

/** A recipe counts as high protein when protein gives at least this share of
 * its calories (4 kcal per gram), the usual threshold for "high protein". */
export const RECIPE_HIGH_PROTEIN_SHARE = 0.3;

/** How many of the most used tags a library offers as chips. */
export const RECIPE_TAG_CHIP_LIMIT = 8;

export type RecipeLibraryFilter =
  | { kind: 'all' }
  | { kind: 'quick' }
  | { kind: 'highProtein' }
  | { kind: 'tag'; tag: string };

/** Per-serving energy and protein, as each app already works them out. */
export interface RecipeServingNutrition {
  calories: number;
  protein: number;
}

export function isQuickRecipe(
  meal: Pick<Partial<MealRecipeDetails>, 'prep_minutes' | 'cook_minutes'>
): boolean {
  const total = recipeTotalMinutes(meal);
  return total !== null && total <= RECIPE_QUICK_MAX_MINUTES;
}

/**
 * Each macro's share of the energy the three give (protein and carbs 4 kcal
 * a gram, fat 9), summing to 1; null when there is none.
 */
export function macroEnergyShares(nutrition: {
  protein: number;
  carbs: number;
  fat: number;
}): { protein: number; carbs: number; fat: number } | null {
  const protein = Math.max(0, nutrition.protein) * 4;
  const carbs = Math.max(0, nutrition.carbs) * 4;
  const fat = Math.max(0, nutrition.fat) * 9;
  const total = protein + carbs + fat;
  if (!(total > 0)) return null;
  return { protein: protein / total, carbs: carbs / total, fat: fat / total };
}

export function isHighProteinServing(
  nutrition: RecipeServingNutrition
): boolean {
  if (!(nutrition.calories > 0) || !(nutrition.protein > 0)) return false;
  return (
    (nutrition.protein * 4) / nutrition.calories >= RECIPE_HIGH_PROTEIN_SHARE
  );
}

/**
 * The tags used on these meals, most used first (ties alphabetical), once
 * each ignoring case and keeping the first spelling seen, at most `limit`.
 */
export function recipeTagChips(
  meals: readonly Pick<Partial<MealRecipeDetails>, 'tags'>[],
  limit: number = RECIPE_TAG_CHIP_LIMIT
): string[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const meal of meals) {
    for (const tag of meal.tags ?? []) {
      const key = tag.toLocaleLowerCase();
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { tag, count: 1 });
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, limit)
    .map((entry) => entry.tag);
}

/** The meals a chip keeps, in their original order. */
export function filterRecipeLibrary<
  T extends Pick<
    Partial<MealRecipeDetails>,
    'tags' | 'prep_minutes' | 'cook_minutes'
  >,
>(
  meals: readonly T[],
  filter: RecipeLibraryFilter,
  nutritionOf: (meal: T) => RecipeServingNutrition
): T[] {
  switch (filter.kind) {
    case 'all':
      return [...meals];
    case 'quick':
      return meals.filter(isQuickRecipe);
    case 'highProtein':
      return meals.filter((meal) => isHighProteinServing(nutritionOf(meal)));
    case 'tag': {
      const key = filter.tag.toLocaleLowerCase();
      return meals.filter((meal) =>
        (meal.tags ?? []).some((tag) => tag.toLocaleLowerCase() === key)
      );
    }
  }
}
