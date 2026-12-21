import { describe, expect, it } from 'vitest';
import {
  getVariantRefreshRatio,
  scaleVariantNutrients,
} from '@workspace/shared';
import {
  foodSourceLinkMatches,
  planFoodRefresh,
  type ExistingFoodForSync,
  type ExistingVariantForSync,
  type ProviderFoodForSync,
} from '../services/foodSourceSyncPlan.js';

const food: ExistingFoodForSync = {
  id: 'food-1',
  name: 'Old name',
  brand: 'Old brand',
  images: [],
  provider_type: 'openfoodfacts',
  provider_external_id: '123',
  nutri_score_category: null,
  provider_nutriscore_grade: null,
};

const defaultVariant: ExistingVariantForSync = {
  id: 'v-default',
  is_default: true,
  serving_size: 50,
  serving_unit: 'g',
  calories: 90,
  protein: 4,
  carbs: 8,
  fat: 1,
  sodium: 40,
  dietary_fiber: 3,
  sugars: 4,
  custom_nutrients: { FiberPlus: 1 },
};

const providerFood: ProviderFoodForSync = {
  name: 'New name',
  brand: 'New brand',
  image_url: 'https://example.test/new.jpg',
  nutri_score_category: 'general',
  provider_nutriscore_grade: 'b',
  default_variant: {
    serving_size: 100,
    serving_unit: 'g',
    calories: 200,
    protein: 10,
    carbs: 20,
    fat: 4,
    sodium: 0,
    dietary_fiber: 7,
    sugars: 8,
    added_sugars: 2,
    custom_nutrients: { FiberPlus: 4 },
    provider_nutrients: {
      'energy kcal': 200,
      proteins: 10,
      carbohydrates: 20,
      fat: 4,
      fiber: 7,
      sugars: 8,
      'added sugars': 2,
    },
  },
};

describe('planFoodRefresh', () => {
  it('rescales provider values to the stored default serving and keeps the serving', () => {
    const plan = planFoodRefresh({
      food,
      variants: [defaultVariant],
      providerFood,
      providerType: 'openfoodfacts',
    });
    expect(plan.action).toBe('update');
    expect(plan.hasChanges).toBe(true);
    const defaultUpdate = plan.variantUpdates.find(
      (update) => update.id === 'v-default'
    );
    expect(defaultUpdate?.fields).toMatchObject({
      calories: 100,
      protein: 5,
      carbs: 10,
      fat: 2,
      dietary_fiber: 3.5,
      added_sugars: 1,
      custom_nutrients: { FiberPlus: 2 },
    });
    // Serving size/unit and is_default are never part of the update.
    expect(defaultUpdate?.fields).not.toHaveProperty('serving_size');
    expect(defaultUpdate?.fields).not.toHaveProperty('serving_unit');
    expect(defaultUpdate?.fields).not.toHaveProperty('is_default');
    expect(plan.foodUpdates).toMatchObject({
      name: 'New name',
      brand: 'New brand',
      nutri_score_category: 'general',
      provider_nutriscore_grade: 'b',
      images: ['https://example.test/new.jpg'],
    });
  });

  it('keeps old values for non-core OFF nutrients that were not reported, even when mapped as 0', () => {
    const plan = planFoodRefresh({
      food,
      variants: [defaultVariant],
      providerFood: {
        ...providerFood,
        default_variant: {
          ...providerFood.default_variant,
          sodium: 0,
          potassium: 0,
          provider_nutrients: {
            'energy kcal': 200,
            proteins: 10,
            carbohydrates: 20,
            fat: 4,
          },
        },
      },
      providerType: 'openfoodfacts',
    });
    const defaultUpdate = plan.variantUpdates.find(
      (update) => update.id === 'v-default'
    );
    expect(defaultUpdate?.fields).not.toHaveProperty('sodium');
    expect(defaultUpdate?.fields).not.toHaveProperty('potassium');
    expect(defaultUpdate?.fields).not.toHaveProperty('dietary_fiber');
    expect(defaultUpdate?.fields.calories).toBe(100);
  });

  it('replaces an old value with an explicitly reported OFF zero', () => {
    const plan = planFoodRefresh({
      food,
      variants: [defaultVariant],
      providerFood: {
        ...providerFood,
        default_variant: {
          ...providerFood.default_variant,
          sodium: 0,
          provider_nutrients: {
            ...providerFood.default_variant?.provider_nutrients,
            sodium: 0,
          },
        },
      },
      providerType: 'openfoodfacts',
    });
    const defaultUpdate = plan.variantUpdates.find(
      (update) => update.id === 'v-default'
    );
    expect(defaultUpdate?.fields.sodium).toBe(0);
  });

  it('skips when core nutrition is missing', () => {
    const plan = planFoodRefresh({
      food,
      variants: [defaultVariant],
      providerFood: {
        ...providerFood,
        default_variant: {
          ...providerFood.default_variant,
          protein: undefined,
        },
      },
      providerType: 'openfoodfacts',
    });
    expect(plan).toMatchObject({
      action: 'skip',
      reason: 'missing_core_nutrition',
    });
  });

  it('skips when the default serving unit cannot be converted', () => {
    const plan = planFoodRefresh({
      food,
      variants: [{ ...defaultVariant, serving_size: 1, serving_unit: 'cup' }],
      providerFood,
      providerType: 'openfoodfacts',
    });
    expect(plan).toMatchObject({
      action: 'skip',
      reason: 'no_unit_conversion',
    });
  });

  it('never replaces an existing photo', () => {
    const plan = planFoodRefresh({
      food: { ...food, images: ['/uploads/foods/existing.jpg'] },
      variants: [defaultVariant],
      providerFood,
      providerType: 'openfoodfacts',
    });
    expect(plan.foodUpdates).not.toHaveProperty('images');
  });

  it('re-derives non-default variants through direct, named-portion and peer conversions and warns otherwise', () => {
    const provider = {
      ...providerFood.default_variant,
      serving_size: 100,
      serving_unit: 'g',
      calories: 200,
      protein: 10,
      carbs: 20,
      fat: 4,
      provider_nutrients: {
        'energy kcal': 200,
        proteins: 10,
        carbohydrates: 20,
        fat: 4,
      },
    };
    const plan = planFoodRefresh({
      food,
      variants: [
        { ...defaultVariant, protein: 5 },
        {
          id: 'v-oz',
          is_default: false,
          serving_size: 1,
          serving_unit: 'oz',
          calories: 90,
          protein: 5,
          carbs: 9,
          fat: 3,
        },
        {
          id: 'v-cup',
          is_default: false,
          serving_size: 1,
          serving_unit: 'cup (240 g)',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 4,
        },
        {
          id: 'v-piece',
          is_default: false,
          serving_size: 1,
          serving_unit: 'piece',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 4,
        },
        {
          id: 'v-peer',
          is_default: false,
          serving_size: 1,
          serving_unit: 'piece',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 4,
          dietary_fiber: undefined,
          sodium: undefined,
          sugars: undefined,
          custom_nutrients: {},
        },
        {
          id: 'v-unconvertible',
          is_default: false,
          serving_size: 1,
          serving_unit: 'slice',
          calories: 150,
          protein: 1,
          carbs: 1,
          fat: 1,
        },
        {
          id: 'v-peer-grams',
          is_default: false,
          serving_size: 240,
          serving_unit: 'g',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 4,
          sodium: undefined,
          sugars: undefined,
          custom_nutrients: {},
        },
      ],
      providerFood: { ...providerFood, default_variant: provider },
      providerType: 'openfoodfacts',
    });
    const byId = new Map(
      plan.variantUpdates.map((update) => [update.id, update.fields])
    );
    // 1 oz = 28.3495 g, provider 100 g = 200 kcal → 56.699 kcal
    expect(byId.get('v-oz')?.calories).toBeCloseTo(56.699, 2);
    // Named portion 240 g is 2.4 servings of the 100 g provider serving.
    expect(byId.get('v-cup')?.calories).toBe(480);
    // v-piece scales via its equivalent peer v-peer-grams (240 g).
    expect(byId.get('v-piece')?.calories).toBe(480);
    // Unconvertible variant stays untouched (reported as a warning once).
    expect(byId.has('v-unconvertible')).toBe(false);
    expect(plan.warnings).toEqual(['no_unit_conversion']);
  });

  it('rejects a catalog food without core nutrition before mapped zeros can pass', () => {
    const plan = planFoodRefresh({
      food: { ...food, provider_type: 'bls' },
      variants: [defaultVariant],
      providerFood: {
        ...providerFood,
        has_core_nutrition: false,
        default_variant: {
          serving_size: 100,
          serving_unit: 'g',
          calories: 0,
          protein: 0,
          carbs: 0,
          fat: 0,
          provider_nutrients: {
            Energy: 0,
            Protein: 0,
            Carbohydrate: 0,
            Fat: 0,
          },
          provider_nutrient_standard: {
            Energy: 'calories',
            Protein: 'protein',
            Carbohydrate: 'carbs',
            Fat: 'fat',
          },
        },
      },
      providerType: 'bls',
    });
    expect(plan).toMatchObject({
      action: 'skip',
      reason: 'missing_core_nutrition',
    });
  });

  it('uses provider presence metadata for non-OFF foods and keeps omitted optional nutrients', () => {
    const plan = planFoodRefresh({
      food: { ...food, provider_type: 'usda' },
      variants: [{ ...defaultVariant, sodium: 40, potassium: 500 }],
      providerFood: {
        ...providerFood,
        has_core_nutrition: true,
        has_calories: true,
        default_variant: {
          serving_size: 100,
          serving_unit: 'g',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 4,
          sodium: 0,
          potassium: 0,
          provider_nutrients: {
            Energy: 200,
            Protein: 10,
            'Carbohydrate, by difference': 20,
            'Total lipid (fat)': 4,
            'Sodium, Na': 0,
          },
          provider_nutrient_standard: {
            Energy: 'calories',
            Protein: 'protein',
            'Carbohydrate, by difference': 'carbs',
            'Total lipid (fat)': 'fat',
            'Sodium, Na': 'sodium',
          },
        },
      },
      providerType: 'usda',
    });
    const fields =
      plan.variantUpdates.find((update) => update.id === 'v-default')?.fields ??
      {};
    expect(fields.sodium).toBe(0);
    expect(fields).not.toHaveProperty('potassium');
    expect(fields).not.toHaveProperty('dietary_fiber');
  });

  it('resolves a stored named-portion default serving against the provider basis', () => {
    const plan = planFoodRefresh({
      food,
      variants: [
        {
          ...defaultVariant,
          serving_size: 1,
          serving_unit: 'bar (40 g)',
        },
      ],
      providerFood: {
        ...providerFood,
        default_variant: {
          ...providerFood.default_variant,
          serving_size: 100,
          serving_unit: 'g',
          provider_nutrients: {
            'energy kcal': 200,
            proteins: 10,
            carbohydrates: 20,
            fat: 4,
          },
        },
      },
      providerType: 'openfoodfacts',
    });
    const fields =
      plan.variantUpdates.find((update) => update.id === 'v-default')?.fields ??
      {};
    expect(fields.calories).toBe(80);
    expect(fields).not.toHaveProperty('serving_size');
    expect(fields).not.toHaveProperty('serving_unit');
  });

  it('derives metric variants after a stored named-portion default is refreshed', () => {
    const plan = planFoodRefresh({
      food,
      variants: [
        {
          ...defaultVariant,
          serving_size: 1,
          serving_unit: 'bar (40 g)',
        },
        {
          id: 'v-100g',
          is_default: false,
          serving_size: 100,
          serving_unit: 'g',
          calories: 180,
          protein: 4,
          carbs: 8,
          fat: 1,
        },
      ],
      providerFood: {
        ...providerFood,
        default_variant: {
          ...providerFood.default_variant,
          serving_size: 100,
          serving_unit: 'g',
          provider_nutrients: {
            'energy kcal': 200,
            proteins: 10,
            carbohydrates: 20,
            fat: 4,
          },
        },
      },
      providerType: 'openfoodfacts',
    });
    const defaultFields =
      plan.variantUpdates.find((update) => update.id === 'v-default')?.fields ??
      {};
    const metricFields =
      plan.variantUpdates.find((update) => update.id === 'v-100g')?.fields ??
      {};
    expect(defaultFields.calories).toBe(80);
    expect(metricFields.calories).toBe(200);
    expect(metricFields).not.toHaveProperty('serving_size');
    expect(metricFields).not.toHaveProperty('serving_unit');
  });

  it('recognizes CNF provider nutrient labels and keeps omitted nutrients', () => {
    const plan = planFoodRefresh({
      food,
      variants: [
        {
          ...defaultVariant,
          sodium: 40,
          saturated_fat: 9,
          potassium: 555,
        },
      ],
      providerFood: {
        ...providerFood,
        default_variant: {
          serving_size: 100,
          serving_unit: 'g',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 4,
          sodium: 0,
          saturated_fat: 0,
          potassium: 0,
          provider_nutrients: {
            'energy kcal': 200,
            proteins: 10,
            carbohydrates: 20,
            fat: 4,
            'Sodium, Na': 0,
            'Fatty acids, saturated, total': 0,
          },
        },
      },
      providerType: 'cnf',
    });
    const fields =
      plan.variantUpdates.find((update) => update.id === 'v-default')?.fields ??
      {};
    expect(fields.sodium).toBe(0);
    expect(fields.saturated_fat).toBe(0);
    expect(fields).not.toHaveProperty('potassium');
  });

  it('keeps non-default omitted values, merges only reported custom nutrients and copies ABV unscaled', () => {
    const plan = planFoodRefresh({
      food,
      variants: [
        {
          ...defaultVariant,
          abv_percent: 2,
          custom_nutrients: { FiberPlus: 1, Mine: 4 },
        },
        {
          id: 'v-oz',
          is_default: false,
          serving_size: 1,
          serving_unit: 'oz',
          calories: 90,
          protein: 5,
          carbs: 9,
          fat: 3,
          potassium: 777,
          abv_percent: 1,
          custom_nutrients: { Mine: 5 },
        },
      ],
      providerFood: {
        ...providerFood,
        default_variant: {
          ...providerFood.default_variant,
          abv_percent: 5,
          provider_nutrients: {
            'energy kcal': 200,
            proteins: 10,
            carbohydrates: 20,
            fat: 4,
          },
          custom_nutrients: { FiberPlus: 4 },
        },
      },
      providerType: 'openfoodfacts',
    });
    const fields =
      plan.variantUpdates.find((update) => update.id === 'v-oz')?.fields ?? {};
    expect(fields.kcal ?? fields.calories).toBeCloseTo(56.699, 2);
    expect(fields).not.toHaveProperty('potassium');
    expect(fields).not.toHaveProperty('sugars');
    expect(fields.abv_percent).toBe(5);
    // Provider 4 g/100 g -> 2 g per stored 50 g default -> 1 oz is 56.699% of
    // that default serving -> 1.134 g. The variant's own "Mine" entry stays.
    expect(
      (fields.custom_nutrients as Record<string, number>).FiberPlus
    ).toBeCloseTo(1.134, 2);
    expect((fields.custom_nutrients as Record<string, number>).Mine).toBe(5);
  });
});

describe('foodSourceLinkMatches', () => {
  it('matches only the provider type and external id that were fetched', () => {
    expect(
      foodSourceLinkMatches(food, {
        providerType: 'openfoodfacts',
        externalId: '123',
      })
    ).toBe(true);
    expect(
      foodSourceLinkMatches(food, {
        providerType: 'openfoodfacts',
        externalId: '456',
      })
    ).toBe(false);
    expect(
      foodSourceLinkMatches(food, {
        providerType: 'usda',
        externalId: '123',
      })
    ).toBe(false);
    expect(
      foodSourceLinkMatches(
        { provider_type: null, provider_external_id: null },
        { providerType: 'openfoodfacts', externalId: '123' }
      )
    ).toBe(false);
  });
});

describe('shared variant refresh helpers', () => {
  it('computes direct, named-portion and peer ratios', () => {
    expect(
      getVariantRefreshRatio(
        { serving_size: 100, serving_unit: 'g' },
        { serving_size: 1, serving_unit: 'oz' }
      )?.ratio
    ).toBeCloseTo(0.283495, 5);
    expect(
      getVariantRefreshRatio(
        { serving_size: 100, serving_unit: 'g' },
        { serving_size: 1, serving_unit: 'cup (240 g)' }
      )?.ratio
    ).toBeCloseTo(2.4, 5);
    expect(
      getVariantRefreshRatio(
        { serving_size: 100, serving_unit: 'g' },
        { serving_size: 1, serving_unit: 'piece' },
        [{ serving_size: 150, serving_unit: 'g' }]
      )
    ).toEqual({ ratio: 1.5, basis: 'equivalent_peer' });
    expect(
      getVariantRefreshRatio(
        { serving_size: 100, serving_unit: 'g' },
        { serving_size: 1, serving_unit: 'piece' }
      )
    ).toBeNull();
  });

  it('scales nutrient and custom values and skips missing fields', () => {
    const scaled = scaleVariantNutrients(
      {
        calories: 100,
        protein: undefined,
        water_ml: 50,
        abv_percent: 5,
        custom_nutrients: { Caffeine: 10 },
      },
      2
    );
    expect(scaled).toEqual({
      calories: 200,
      water_ml: 100,
      custom_nutrients: { Caffeine: 20 },
    });
  });
});
