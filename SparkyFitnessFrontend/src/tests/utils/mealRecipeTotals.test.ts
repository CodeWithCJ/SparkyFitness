import type { Meal, MealFood } from '@/types/meal';
import { computeMealFullRecipeTotals as computeTotals } from '@/utils/mealRecipeTotals';

const computeMealFullRecipeTotals = (meal: Meal) =>
  computeTotals(meal) as Record<string, unknown>;

const KNOWN_ADDED_SUGARS_G = 5;
const OTHER_ADDED_SUGARS_G = 3;

const ingredient = (overrides: Partial<MealFood>): MealFood =>
  ({
    food_name: 'Ingredient',
    quantity: 100,
    unit: 'g',
    serving_size: 100,
    serving_unit: 'g',
    calories: 100,
    ...overrides,
  }) as MealFood;

const meal = (foods: MealFood[]): Meal =>
  ({ name: 'Child meal', foods }) as Meal;

/**
 * A linked meal row keeps its snapshot after the child meal is deleted, so a
 * partial added-sugars sum would be stored as if it were the whole recipe.
 */
describe('computeMealFullRecipeTotals', () => {
  it('keeps added sugars unknown when any ingredient is unknown', () => {
    const totals = computeMealFullRecipeTotals(
      meal([
        ingredient({ added_sugars: KNOWN_ADDED_SUGARS_G }),
        ingredient({ added_sugars: null }),
      ])
    );

    expect(totals['added_sugars']).toBeNull();
    expect(totals['calories']).toBe(200);
  });

  it('sums added sugars when every ingredient is known', () => {
    const totals = computeMealFullRecipeTotals(
      meal([
        ingredient({ added_sugars: KNOWN_ADDED_SUGARS_G }),
        ingredient({ added_sugars: OTHER_ADDED_SUGARS_G }),
      ])
    );

    expect(totals['added_sugars']).toBe(
      KNOWN_ADDED_SUGARS_G + OTHER_ADDED_SUGARS_G
    );
  });
});
