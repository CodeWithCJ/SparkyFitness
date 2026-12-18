import type { Meal, MealFood } from '../../src/types/meals';
import {
  buildLinkedMealIngredientDraft,
  linkedMealEditQuantity,
  buildMealIngredientDraft,
  buildMealIngredientDraftFromSavedFood,
} from '../../src/utils/mealBuilderDraft';

describe('mealBuilderDraft', () => {
  it('maps display values, quantity, unit override, and nullable brand', () => {
    const draft = buildMealIngredientDraft({
      foodId: 'food-1',
      variantId: 'variant-1',
      quantity: 2.5,
      unit: 'cup',
      foodName: 'Greek Yogurt',
      brand: null,
      values: {
        servingSize: 1,
        servingUnit: 'container',
        calories: 120,
        protein: 15,
        carbs: 8,
        fat: 2,
        fiber: 1,
        saturatedFat: 0.5,
        sodium: 55,
        sugars: 6,
        transFat: 0,
        potassium: 120,
        calcium: 180,
        iron: 1,
        cholesterol: 12,
        vitaminA: 30,
        vitaminC: 4,
      },
    });

    expect(draft).toEqual({
      food_id: 'food-1',
      variant_id: 'variant-1',
      quantity: 2.5,
      unit: 'cup',
      food_name: 'Greek Yogurt',
      brand: null,
      serving_size: 1,
      serving_unit: 'container',
      calories: 120,
      protein: 15,
      carbs: 8,
      fat: 2,
      dietary_fiber: 1,
      saturated_fat: 0.5,
      sodium: 55,
      sugars: 6,
      trans_fat: 0,
      potassium: 120,
      calcium: 180,
      iron: 1,
      cholesterol: 12,
      vitamin_a: 30,
      vitamin_c: 4,
      added_sugars: null,
    });
  });

  it('maps the saved default variant correctly', () => {
    const draft = buildMealIngredientDraftFromSavedFood(
      {
        id: 'food-2',
        name: 'Blueberries',
        brand: 'Fresh Farm',
        is_custom: false,
        default_variant: {
          id: 'variant-2',
          serving_size: 140,
          serving_unit: 'g',
          calories: 80,
          protein: 1,
          carbs: 21,
          fat: 0,
          dietary_fiber: 3,
          saturated_fat: 0,
          sodium: 1,
          sugars: 14,
          trans_fat: 0,
          potassium: 110,
          calcium: 8,
          iron: 0.4,
          cholesterol: 0,
          vitamin_a: 4,
          vitamin_c: 10,
        },
      },
      280,
      'g'
    );

    expect(draft).toEqual({
      food_id: 'food-2',
      variant_id: 'variant-2',
      quantity: 280,
      unit: 'g',
      food_name: 'Blueberries',
      brand: 'Fresh Farm',
      serving_size: 140,
      serving_unit: 'g',
      calories: 80,
      protein: 1,
      carbs: 21,
      fat: 0,
      dietary_fiber: 3,
      saturated_fat: 0,
      sodium: 1,
      sugars: 14,
      trans_fat: 0,
      potassium: 110,
      calcium: 8,
      iron: 0.4,
      cholesterol: 0,
      vitamin_a: 4,
      vitamin_c: 10,
      added_sugars: null,
    });
  });

  it('throws when the saved food has no default variant id', () => {
    expect(() =>
      buildMealIngredientDraftFromSavedFood(
        {
          id: 'food-3',
          name: 'Oatmeal',
          brand: null,
          is_custom: true,
          default_variant: {
            serving_size: 40,
            serving_unit: 'g',
            calories: 150,
            protein: 5,
            carbs: 27,
            fat: 3,
          },
        },
        40
      )
    ).toThrow('Server did not return a variant ID for the saved food');
  });
});

describe('linked meal ingredients', () => {
  const food = (overrides: Partial<MealFood>): MealFood => ({
    id: 'f',
    food_id: 'food',
    variant_id: 'v',
    quantity: 1,
    unit: 'g',
    food_name: 'Basil',
    brand: null,
    serving_size: 1,
    serving_unit: 'g',
    calories: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    ...overrides,
  });
  const meal = (overrides: Partial<Meal>): Meal => ({
    id: 'meal-pesto',
    user_id: 'u',
    name: 'Basil Pesto',
    description: null,
    notes: null,
    is_public: false,
    serving_size: 1,
    serving_unit: 'serving',
    total_servings: 4,
    created_at: '',
    updated_at: '',
    foods: [
      food({
        calories: 400,
        protein: 8,
        carbs: 4,
        fat: 40,
        serving_size: 100,
        quantity: 100,
      }),
    ],
    ...overrides,
  });

  it('links a serving meal as the whole recipe so 2 of 4 servings is half', () => {
    const draft = buildLinkedMealIngredientDraft(meal({}), 2);
    expect(draft).toMatchObject({
      item_type: 'meal',
      child_meal_id: 'meal-pesto',
      food_name: 'Basil Pesto',
      quantity: 2,
      unit: 'serving',
      serving_size: 4,
      serving_unit: 'serving',
      calories: 400,
    });
    expect(draft.food_id).toBeUndefined();
    expect(draft.variant_id).toBeUndefined();
    // The usual scale math gives the picked share: 2 / 4 of 400.
    expect((draft.calories * draft.quantity) / draft.serving_size).toBe(200);
  });

  it('links a gram meal in its own unit (150 g of a 400 g batch)', () => {
    const draft = buildLinkedMealIngredientDraft(
      meal({ serving_size: 100, serving_unit: 'g', total_servings: 4 }),
      150
    );
    expect(draft.unit).toBe('g');
    expect(draft.serving_size).toBe(400);
    expect((draft.calories * draft.quantity) / draft.serving_size).toBe(150);
  });

  it('converts an old servings row to the meal unit when editing', () => {
    expect(
      linkedMealEditQuantity(
        { quantity: 2, unit: 'serving' },
        { serving_size: 100, serving_unit: 'g' }
      )
    ).toBe(200);
    expect(
      linkedMealEditQuantity(
        { quantity: 150, unit: 'g' },
        { serving_size: 100, serving_unit: 'g' }
      )
    ).toBe(150);
  });
});
