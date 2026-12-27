import { describe, expect, it } from 'vitest';
import {
  RECIPE_SCALE_MAX_SERVINGS,
  RECIPE_SCALE_MIN_SERVINGS,
  RECIPE_TAG_CHIP_LIMIT,
  filterRecipeLibrary,
  isHighProteinServing,
  isQuickRecipe,
  macroEnergyShares,
  recipeTagChips,
  scaleRecipeQuantity,
  stepRecipeServings,
} from '@workspace/shared';

describe('recipe library filters', () => {
  it('counts a recipe as quick only when its total time is known and short', () => {
    expect(isQuickRecipe({ prep_minutes: 5, cook_minutes: 15 })).toBe(true);
    expect(isQuickRecipe({ prep_minutes: 5, cook_minutes: 16 })).toBe(false);
    expect(isQuickRecipe({})).toBe(false);
  });

  it('counts high protein from the share of calories protein gives', () => {
    expect(isHighProteinServing({ calories: 400, protein: 30 })).toBe(true);
    expect(isHighProteinServing({ calories: 400, protein: 29 })).toBe(false);
    expect(isHighProteinServing({ calories: 0, protein: 10 })).toBe(false);
  });

  it('offers the most used tags first, once each ignoring case', () => {
    expect(
      recipeTagChips([
        { tags: ['Dinner', 'quick'] },
        { tags: ['dinner'] },
        { tags: ['Breakfast', 'Quick'] },
        { tags: ['Vegan'] },
      ])
    ).toEqual(['Dinner', 'quick', 'Breakfast', 'Vegan']);
    const many = Array.from({ length: 20 }, (_, i) => ({ tags: [`t${i}`] }));
    expect(recipeTagChips(many)).toHaveLength(RECIPE_TAG_CHIP_LIMIT);
  });

  it('filters by each chip and keeps the order', () => {
    const meals = [
      { name: 'a', tags: ['Dinner'], prep_minutes: 10, cook_minutes: 5 },
      { name: 'b', tags: [], prep_minutes: 40, cook_minutes: null },
      { name: 'c', tags: ['dinner'], prep_minutes: null, cook_minutes: null },
    ];
    const nutrition = { a: [500, 10], b: [300, 40], c: [600, 20] } as const;
    const nutritionOf = (meal: { name: string }) => {
      const [calories, protein] = nutrition[meal.name as 'a' | 'b' | 'c'];
      return { calories, protein };
    };
    const names = (filter: Parameters<typeof filterRecipeLibrary>[1]) =>
      filterRecipeLibrary(meals, filter, nutritionOf).map((m) => m.name);
    expect(names({ kind: 'all' })).toEqual(['a', 'b', 'c']);
    expect(names({ kind: 'quick' })).toEqual(['a']);
    expect(names({ kind: 'highProtein' })).toEqual(['b']);
    expect(names({ kind: 'tag', tag: 'DINNER' })).toEqual(['a', 'c']);
  });
});

describe('recipe scaling', () => {
  it('scales amounts and rounds them for reading', () => {
    expect(scaleRecipeQuantity(250, 2, 4)).toBe(500);
    expect(scaleRecipeQuantity(15, 4, 1)).toBe(3.75);
    expect(scaleRecipeQuantity(100, 3, 1)).toBe(33.3);
    expect(scaleRecipeQuantity(1, 3, 1)).toBe(0.33);
    expect(scaleRecipeQuantity(250, 0, 4)).toBe(250);
  });

  it('steps whole servings within the range', () => {
    expect(stepRecipeServings(2, 1)).toBe(3);
    expect(stepRecipeServings(2.5, 1)).toBe(3);
    expect(stepRecipeServings(2.5, -1)).toBe(2);
    expect(stepRecipeServings(1, -1)).toBe(RECIPE_SCALE_MIN_SERVINGS);
    expect(stepRecipeServings(99, 1)).toBe(RECIPE_SCALE_MAX_SERVINGS);
  });
});

describe('macroEnergyShares', () => {
  it('weighs fat at 9 kcal a gram and the others at 4', () => {
    const shares = macroEnergyShares({ protein: 25, carbs: 25, fat: 20 });
    expect(shares?.protein).toBeCloseTo(100 / 380, 6);
    expect(shares?.fat).toBeCloseTo(180 / 380, 6);
    expect(
      (shares?.protein ?? 0) + (shares?.carbs ?? 0) + (shares?.fat ?? 0)
    ).toBeCloseTo(1, 9);
  });
  it('is null when there is nothing', () => {
    expect(macroEnergyShares({ protein: 0, carbs: 0, fat: 0 })).toBeNull();
  });
});
