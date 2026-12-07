import { buildMealDisplayValuesFromFoods } from '../../src/utils/mealNutrition';
import { mealToFoodInfo } from '../../src/types/foodInfo';
import type { Meal, MealFood } from '../../src/types/meals';

const KNOWN_ADDED_SUGARS = 5;

const ingredient = (id: string, addedSugars: number | null): MealFood => ({
  id,
  quantity: 100,
  unit: 'g',
  food_name: id,
  brand: null,
  serving_size: 100,
  serving_unit: 'g',
  calories: 100,
  protein: 1,
  carbs: 10,
  fat: 1,
  added_sugars: addedSugars,
});

const meal = (foods: MealFood[]): Meal => ({
  id: 'meal',
  user_id: 'user',
  name: 'Meal',
  description: null,
  notes: null,
  is_public: false,
  serving_size: 1,
  serving_unit: 'serving',
  total_servings: 1,
  created_at: '',
  updated_at: '',
  foods,
});

/** Added sugars feed the Nutri-Score, so a partial sum must not read as a measured total. */
describe('meal added sugars', () => {
  const partial = [ingredient('a', null), ingredient('b', KNOWN_ADDED_SUGARS)];
  const complete = [ingredient('a', 0), ingredient('b', KNOWN_ADDED_SUGARS)];

  it('stays unknown when any ingredient is unknown', () => {
    expect(
      buildMealDisplayValuesFromFoods(partial, {}).addedSugars
    ).toBeUndefined();
    expect(mealToFoodInfo(meal(partial)).addedSugars).toBeUndefined();
  });

  it('sums when every ingredient is known, zero included', () => {
    expect(buildMealDisplayValuesFromFoods(complete, {}).addedSugars).toBe(
      KNOWN_ADDED_SUGARS
    );
    expect(mealToFoodInfo(meal(complete)).addedSugars).toBe(KNOWN_ADDED_SUGARS);
  });
});
