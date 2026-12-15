import {
  buildNutrientDisplayList,
  foodItemToFoodInfo,
  healthScoreAfterSave,
  scoreFoodForServing,
  type FoodInfoItem,
} from '../../src/types/foodInfo';
import type { FoodItem } from '../../src/types/foods';

describe('buildNutrientDisplayList', () => {
  describe('default behavior (showNetCarbs not set or false)', () => {
    it('returns existing primary/additional split without Total Carbs row', () => {
      const result = buildNutrientDisplayList({
        fiber: 5,
        sugars: 10,
        saturatedFat: 2,
        potassium: 200,
      });
      expect(result.primary.map((r) => r.label)).toEqual([
        'Fiber',
        'Sugars',
        'Saturated Fat',
      ]);
      expect(result.additional.map((r) => r.label)).toEqual(['Potassium']);
    });

    it('does not inject Total Carbs even if carbs is provided when showNetCarbs is false', () => {
      const result = buildNutrientDisplayList(
        { fiber: 5, sugars: 10 },
        { showNetCarbs: false, carbs: 30 }
      );
      expect(result.primary.map((r) => r.label)).toEqual(['Fiber', 'Sugars']);
    });
  });

  describe('with showNetCarbs enabled', () => {
    it('injects Total Carbs row immediately after Sugars', () => {
      const result = buildNutrientDisplayList(
        { fiber: 5, sugars: 10, saturatedFat: 2 },
        { showNetCarbs: true, carbs: 30 }
      );
      expect(result.primary.map((r) => r.label)).toEqual([
        'Fiber',
        'Sugars',
        'Total Carbs',
        'Saturated Fat',
      ]);
      const totalCarbs = result.primary.find((r) => r.label === 'Total Carbs');
      expect(totalCarbs).toEqual({
        label: 'Total Carbs',
        value: 30,
        unit: 'g',
      });
    });

    it('inserts after Fiber when Sugars is absent', () => {
      const result = buildNutrientDisplayList(
        { fiber: 5, saturatedFat: 2 },
        { showNetCarbs: true, carbs: 30 }
      );
      expect(result.primary.map((r) => r.label)).toEqual([
        'Fiber',
        'Total Carbs',
        'Saturated Fat',
      ]);
    });

    it('inserts at top of primary when neither Fiber nor Sugars is present', () => {
      const result = buildNutrientDisplayList(
        { saturatedFat: 2, cholesterol: 50 },
        { showNetCarbs: true, carbs: 30 }
      );
      expect(result.primary.map((r) => r.label)).toEqual([
        'Total Carbs',
        'Saturated Fat',
        'Cholesterol',
      ]);
    });

    it('handles zero carbs', () => {
      const result = buildNutrientDisplayList(
        { fiber: 0, sugars: 0 },
        { showNetCarbs: true, carbs: 0 }
      );
      const totalCarbs = result.primary.find((r) => r.label === 'Total Carbs');
      expect(totalCarbs?.value).toBe(0);
    });

    it('omits Total Carbs row when carbs option is undefined (defensive fallback)', () => {
      const result = buildNutrientDisplayList(
        { fiber: 5, sugars: 10 },
        { showNetCarbs: true, carbs: undefined }
      );
      expect(result.primary.map((r) => r.label)).toEqual(['Fiber', 'Sugars']);
    });

    it('does not change additional list when injecting', () => {
      const result = buildNutrientDisplayList(
        { fiber: 5, sugars: 10, potassium: 200, calcium: 100 },
        { showNetCarbs: true, carbs: 30 }
      );
      expect(result.additional.map((r) => r.label)).toEqual([
        'Potassium',
        'Calcium',
      ]);
    });
  });
});

describe('foodItemToFoodInfo', () => {
  it('preserves provider identity and verified status for saved provider foods', () => {
    const food: FoodItem = {
      id: 'food-1',
      name: 'Brezeln TK Grafschafter',
      brand: 'Grafschafter',
      barcode: '1234567890123',
      is_custom: false,
      user_id: 'user-1',
      provider_type: 'yazio',
      provider_external_id: 'yazio-food-1',
      provider_verified: true,
      default_variant: {
        id: 'variant-100g',
        serving_size: 100,
        serving_unit: 'g',
        calories: 249,
        protein: 6,
        carbs: 46,
        fat: 1,
      },
    };

    expect(foodItemToFoodInfo(food)).toEqual(
      expect.objectContaining({
        provider_type: 'yazio',
        provider_external_id: 'yazio-food-1',
        provider_verified: true,
      })
    );
  });
});

describe('scoreFoodForServing', () => {
  const food = { id: 'food-1', name: 'Cereal' } as FoodInfoItem;
  const serving = (sugars: number) => ({
    serving_size: 100,
    serving_unit: 'g',
    calories: 380,
    sugars,
    saturated_fat: 1,
    sodium: 100,
  });

  it('scores the serving it is given', () => {
    const low = scoreFoodForServing(food, serving(0));
    const high = scoreFoodForServing(food, serving(40));

    expect(high.nutri_score?.grade).not.toBe(low.nutri_score?.grade);
  });

  it('keeps the provider grade the item already carries', () => {
    const provider = {
      ...food,
      healthScore: {
        nutri_score: { grade: 'b', score: null, source: 'provider' },
        warnings: { brazil: [], chile: [], mexico: [] },
      },
    } as unknown as FoodInfoItem;

    expect(scoreFoodForServing(provider, serving(40)).nutri_score).toEqual({
      grade: 'b',
      score: null,
      source: 'provider',
    });
  });
});

describe('healthScoreAfterSave', () => {
  const PROVIDER_GRADE = 'b';
  const graded = {
    id: 'food-1',
    name: 'Cereal',
    healthScore: {
      nutri_score: { grade: PROVIDER_GRADE, score: null, source: 'provider' },
      warnings: { brazil: [], chile: [], mexico: [] },
    },
  } as unknown as FoodInfoItem;
  const defaultServing = {
    serving_size: 100,
    serving_unit: 'g',
    calories: 380,
    sugars: 40,
    saturated_fat: 1,
    sodium: 100,
  };

  it('keeps the provider grade when the default serving is unchanged', () => {
    const score = healthScoreAfterSave(
      graded,
      defaultServing,
      { ...defaultServing, sugars: '40' },
      null
    );

    expect(score.nutri_score?.source).toBe('provider');
    expect(score.nutri_score?.grade).toBe(PROVIDER_GRADE);
  });

  it('drops the provider grade once the default serving changes', () => {
    const score = healthScoreAfterSave(
      graded,
      defaultServing,
      { ...defaultServing, sugars: 0 },
      null
    );

    expect(score.nutri_score?.source).not.toBe('provider');
  });
});
