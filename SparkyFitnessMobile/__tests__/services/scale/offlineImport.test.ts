import {
  buildOfflineFoodEntryPayload,
  buildScaleNutritionProfile,
  foodItemToScalePreset,
  inferMealTypeId,
} from '../../../src/services/scale/offlineImport';
import type { ScaleOfflineRecord } from '../../../src/services/scale/ScaleDriver';
import type { FoodItem } from '../../../src/types/foods';
import type { MealType } from '../../../src/types/mealTypes';

const SAMPLE_FOOD: FoodItem = {
  id: 'food-1',
  name: 'Rolled Oats',
  brand: 'Sample Brand',
  is_custom: false,
  default_variant: {
    id: 'var-1',
    serving_size: 40,
    serving_unit: 'g',
    calories: 152,
    protein: 5.4,
    carbs: 27.2,
    fat: 2.8,
    saturated_fat: 0.5,
    trans_fat: 0,
    dietary_fiber: 4,
    sugars: 0.4,
    cholesterol: 0,
    sodium: 2,
    iron: 1.7,
  },
};

const MEAL_TYPES: MealType[] = [
  {
    id: 'mt-breakfast',
    user_id: null,
    name: 'Breakfast',
    sort_order: 1,
    is_visible: true,
    show_in_quick_log: true,
    created_at: '',
  },
  {
    id: 'mt-lunch',
    user_id: null,
    name: 'Lunch',
    sort_order: 2,
    is_visible: true,
    show_in_quick_log: true,
    created_at: '',
  },
  {
    id: 'mt-dinner',
    user_id: null,
    name: 'Dinner',
    sort_order: 3,
    is_visible: true,
    show_in_quick_log: true,
    created_at: '',
  },
  {
    id: 'mt-snacks',
    user_id: null,
    name: 'Snacks',
    sort_order: 4,
    is_visible: true,
    show_in_quick_log: true,
    created_at: '',
  },
];

const SAMPLE_RECORD: ScaleOfflineRecord = {
  key: '1700049600:3',
  recordId: 3,
  name: 'Rolled Oats',
  grams: 50,
  value: 50,
  unit: 'g',
  timestamp: 1700049600,
  caloriesKcal: 190,
  proteinG: 6.8,
  fatG: 3.5,
  saturatedFatG: 0.6,
  transFatG: 0,
  carbsG: 34,
  fiberG: 5,
  sugarsG: 0.5,
  cholesterolMg: 0,
  sodiumMg: 2.5,
  ironMg: 2.1,
};

describe('offlineImport helpers', () => {
  it('converts a mass-based FoodItem to a per-100g ScalePreset', () => {
    const preset = foodItemToScalePreset(SAMPLE_FOOD, 2);
    expect(preset).not.toBeNull();
    expect(preset?.slotId).toBe(2);
    expect(preset?.referenceWeightGrams).toBe(100);
    expect(preset?.profile.calories100g).toBeCloseTo(380, 1);
    expect(preset?.profile.protein100g).toBeCloseTo(13.5, 1);
    expect(preset?.profile.carbs100g).toBeCloseTo(68, 1);

    const nonMass: FoodItem = {
      ...SAMPLE_FOOD,
      default_variant: { ...SAMPLE_FOOD.default_variant, serving_unit: 'cup' },
    };
    expect(foodItemToScalePreset(nonMass, 1)).toBeNull();

    const mlFood: FoodItem = {
      ...SAMPLE_FOOD,
      default_variant: { ...SAMPLE_FOOD.default_variant, serving_unit: 'ml' },
    };
    expect(foodItemToScalePreset(mlFood, 1)).toBeNull();
  });

  it('normalizes display nutrition values via buildScaleNutritionProfile', () => {
    const profile = buildScaleNutritionProfile('Oats', {
      servingSize: 40,
      servingUnit: 'g',
      calories: 160,
      protein: 6,
      carbs: 28,
      fat: 2,
    });
    expect(profile?.calories100g).toBeCloseTo(400, 1);
    expect(profile?.protein100g).toBeCloseTo(15, 1);
    expect(
      buildScaleNutritionProfile('Milk', {
        servingSize: 100,
        servingUnit: 'ml',
        calories: 60,
      })
    ).toBeNull();
  });

  it('infers meal type from local timestamp hour', () => {
    const tsAt = (hour: number) =>
      Math.floor(new Date(2026, 0, 10, hour, 30, 0).getTime() / 1000);
    expect(inferMealTypeId(tsAt(8), MEAL_TYPES)).toBe('mt-breakfast');
    expect(inferMealTypeId(tsAt(12), MEAL_TYPES)).toBe('mt-lunch');
    expect(inferMealTypeId(tsAt(18), MEAL_TYPES)).toBe('mt-dinner');
    expect(inferMealTypeId(tsAt(22), MEAL_TYPES)).toBe('mt-snacks');
    expect(inferMealTypeId(tsAt(8), [])).toBeNull();
  });

  it('builds linked or standalone CreateFoodEntryPayload from an offline record', () => {
    const linked = buildOfflineFoodEntryPayload(
      SAMPLE_RECORD,
      'mt-breakfast',
      SAMPLE_FOOD
    );
    expect(linked.food_id).toBe('food-1');
    expect(linked.variant_id).toBe('var-1');
    expect(linked.quantity).toBe(50);
    expect(linked.unit).toBe('g');
    expect(linked.notes).toBe('Logged offline via Cosori Smart Scale');
    expect(linked.client_id).toBeTruthy();

    const standalone = buildOfflineFoodEntryPayload(
      SAMPLE_RECORD,
      'mt-lunch',
      null
    );
    expect(standalone.food_id).toBeUndefined();
    expect(standalone.food_name).toBe('Rolled Oats');
    expect(standalone.serving_size).toBe(100);
    expect(standalone.serving_unit).toBe('g');
    expect(standalone.calories).toBeCloseTo(380, 1);
    expect(standalone.protein).toBeCloseTo(13.6, 1);
    expect(standalone.carbs).toBeCloseTo(68, 1);

    const ozFood: FoodItem = {
      ...SAMPLE_FOOD,
      default_variant: {
        ...SAMPLE_FOOD.default_variant,
        id: 'var-oz',
        serving_size: 1,
        serving_unit: 'oz',
      },
    };
    const ozLinked = buildOfflineFoodEntryPayload(
      { ...SAMPLE_RECORD, grams: 28.35 },
      'mt-breakfast',
      ozFood,
      'replay-id-123'
    );
    expect(ozLinked.food_id).toBe('food-1');
    expect(ozLinked.variant_id).toBe('var-oz');
    expect(ozLinked.unit).toBe('oz');
    expect(ozLinked.quantity).toBeCloseTo(1, 2);
    expect(ozLinked.client_id).toBe('replay-id-123');

    const kgFood: FoodItem = {
      ...SAMPLE_FOOD,
      default_variant: {
        ...SAMPLE_FOOD.default_variant,
        id: 'var-kg',
        serving_size: 1,
        serving_unit: 'kg',
      },
    };
    const kgLinked = buildOfflineFoodEntryPayload(
      { ...SAMPLE_RECORD, grams: 1 },
      'mt-breakfast',
      kgFood
    );
    expect(kgLinked.unit).toBe('kg');
    expect(kgLinked.quantity).toBeCloseTo(0.001, 4);

    const halfGramLinked = buildOfflineFoodEntryPayload(
      { ...SAMPLE_RECORD, grams: 0.5 },
      'mt-breakfast',
      SAMPLE_FOOD
    );
    expect(halfGramLinked.unit).toBe('g');
    expect(halfGramLinked.quantity).toBeCloseTo(0.5, 4);
  });
});
