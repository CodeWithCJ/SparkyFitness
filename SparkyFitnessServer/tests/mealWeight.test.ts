import { describe, expect, it } from 'vitest';
import {
  MEAL_WEIGHT_UNITS,
  calculateMealIngredientsWeightGrams,
  convertMealPortionOnUnitSwitch,
  convertMealWeight,
  formatMealWeightInput,
  ingredientWeightInGrams,
  isMealWeightUnit,
  isSameMealWeightInput,
  mealLoggingUnitOptions,
  orderedMealWeightUnits,
  preferredMealWeightUnit,
  resolveMealBatchWeight,
  roundMealWeightForDisplay,
} from '@workspace/shared';

describe('meal weight helpers', () => {
  it('recognizes g and oz as meal weight units', () => {
    expect(MEAL_WEIGHT_UNITS).toEqual(['g', 'oz']);
    expect(isMealWeightUnit('g')).toBe(true);
    expect(isMealWeightUnit('oz')).toBe(true);
    expect(isMealWeightUnit(' G ')).toBe(true);
    expect(isMealWeightUnit('OZ')).toBe(true);

    for (const unit of [
      'serving',
      'ml',
      'cup',
      'piece',
      'kg',
      'lb',
      '',
      null,
    ]) {
      expect(isMealWeightUnit(unit)).toBe(false);
    }
    expect(isMealWeightUnit(undefined)).toBe(false);
  });

  it('orders weight units by metric or imperial preference', () => {
    expect(preferredMealWeightUnit('metric')).toBe('g');
    expect(preferredMealWeightUnit('imperial')).toBe('oz');
    expect(preferredMealWeightUnit(undefined)).toBe('g');

    expect(orderedMealWeightUnits('metric')).toEqual(['g', 'oz']);
    expect(orderedMealWeightUnits('imperial')).toEqual(['oz', 'g']);
    expect(orderedMealWeightUnits(null)).toEqual(['g', 'oz']);
  });

  it('builds deduplicated logging unit options with the recipe unit first', () => {
    expect(mealLoggingUnitOptions('serving', 'metric')).toEqual([
      'serving',
      'g',
      'oz',
    ]);
    expect(mealLoggingUnitOptions('serving', 'imperial')).toEqual([
      'serving',
      'oz',
      'g',
    ]);
    expect(mealLoggingUnitOptions('g', 'metric')).toEqual(['g', 'oz']);
    expect(mealLoggingUnitOptions('g', 'imperial')).toEqual(['g', 'oz']);
    expect(mealLoggingUnitOptions('oz', 'metric')).toEqual(['oz', 'g']);
    expect(mealLoggingUnitOptions('piece', 'metric')).toEqual([
      'piece',
      'g',
      'oz',
    ]);
    expect(mealLoggingUnitOptions('ml', 'imperial')).toEqual(['ml', 'oz', 'g']);
    expect(mealLoggingUnitOptions(null, 'metric')).toEqual([
      'serving',
      'g',
      'oz',
    ]);
  });

  it('converts weight and volume ingredients to grams and skips other units silently', () => {
    expect(ingredientWeightInGrams({ quantity: 250, unit: 'g' })).toBe(250);
    expect(ingredientWeightInGrams({ quantity: 1.5, unit: 'kg' })).toBe(1500);
    expect(ingredientWeightInGrams({ quantity: 500, unit: 'mg' })).toBe(0.5);
    expect(ingredientWeightInGrams({ quantity: 1, unit: 'oz' })).toBeCloseTo(
      28.3495,
      3
    );
    expect(ingredientWeightInGrams({ quantity: 1, unit: 'lb' })).toBeCloseTo(
      453.592,
      2
    );
    expect(ingredientWeightInGrams({ quantity: 200, unit: 'ml' })).toBe(200);
    expect(ingredientWeightInGrams({ quantity: 0.5, unit: 'l' })).toBe(500);
    expect(ingredientWeightInGrams({ quantity: 1, unit: 'cup' })).toBeCloseTo(
      236.588,
      2
    );
    expect(ingredientWeightInGrams({ quantity: 2, unit: 'tbsp' })).toBeCloseTo(
      29.5736,
      2
    );
    expect(ingredientWeightInGrams({ quantity: 1, unit: 'tsp' })).toBeCloseTo(
      4.92892,
      2
    );
    expect(ingredientWeightInGrams({ quantity: '100', unit: 'G' })).toBe(100);

    expect(ingredientWeightInGrams({ quantity: 2, unit: 'piece' })).toBeNull();
    expect(
      ingredientWeightInGrams({ quantity: 1, unit: 'serving' })
    ).toBeNull();
    expect(ingredientWeightInGrams({ quantity: 0, unit: 'g' })).toBeNull();
    expect(ingredientWeightInGrams({ quantity: -10, unit: 'g' })).toBeNull();
    expect(ingredientWeightInGrams({ quantity: 100, unit: '' })).toBeNull();
  });

  it('sums ingredient weights into grams across a recipe', () => {
    expect(
      calculateMealIngredientsWeightGrams([
        { quantity: 500, unit: 'g' },
        { quantity: 200, unit: 'ml' },
        { quantity: 2, unit: 'piece' },
        { quantity: 1, unit: 'serving' },
      ])
    ).toBe(700);

    expect(
      calculateMealIngredientsWeightGrams([
        { quantity: 2, unit: 'piece' },
        { quantity: 1, unit: 'slice' },
      ])
    ).toBe(0);

    expect(calculateMealIngredientsWeightGrams([])).toBe(0);
  });

  it('converts meal weights with precision and rounds only for display', () => {
    expect(convertMealWeight(157, 'g', 'g')).toBe(157);
    expect(convertMealWeight(1000, 'g', 'oz')).toBeCloseTo(35.274, 3);
    expect(convertMealWeight(10, 'oz', 'g')).toBeCloseTo(283.495, 3);
    expect(roundMealWeightForDisplay(157.44, 'g')).toBe(157.4);
    expect(roundMealWeightForDisplay(157.46, 'oz')).toBe(157.5);

    // Small weights stay positive in oz and round-trip accurately.
    const oneGramInOz = convertMealWeight(1, 'g', 'oz');
    expect(oneGramInOz).toBeGreaterThan(0);
    expect(formatMealWeightInput(oneGramInOz)).toBe('0.035274');

    const tenGramsInOz = formatMealWeightInput(
      convertMealWeight(10, 'g', 'oz')
    );
    expect(tenGramsInOz).toBe('0.35274');
    const roundTrippedGrams = formatMealWeightInput(
      convertMealWeight(Number(tenGramsInOz), 'oz', 'g')
    );
    expect(roundTrippedGrams).toBe('10');

    expect(
      isSameMealWeightInput(35.274, convertMealWeight(1000, 'g', 'oz'))
    ).toBe(true);
    expect(isSameMealWeightInput(35.3, 35.274)).toBe(false);
  });

  it('resolves batch weight in priority order: template > ingredients > none', () => {
    const templateOnly = resolveMealBatchWeight({
      targetUnit: 'g',
      templateUnit: 'g',
      templateTotalAmount: 900,
      ingredientsWeightGrams: 1150,
    });
    expect(templateOnly.source).toBe('template');
    expect(templateOnly.weight).toBe(900);
    expect(templateOnly.ingredientsWeightInUnit).toBe(1150);

    const convertedTemplate = resolveMealBatchWeight({
      targetUnit: 'oz',
      templateUnit: 'g',
      templateTotalAmount: 1000,
      ingredientsWeightGrams: 1000,
    });
    expect(convertedTemplate.source).toBe('template');
    expect(convertedTemplate.weight).toBeCloseTo(35.274, 3);

    const ingredientsOnly = resolveMealBatchWeight({
      targetUnit: 'g',
      templateUnit: 'serving',
      templateTotalAmount: 4,
      ingredientsWeightGrams: 1200,
    });
    expect(ingredientsOnly.source).toBe('ingredients');
    expect(ingredientsOnly.weight).toBe(1200);
    expect(ingredientsOnly.templateWeightInUnit).toBeNull();

    const none = resolveMealBatchWeight({
      targetUnit: 'g',
      templateUnit: 'serving',
      templateTotalAmount: 4,
      ingredientsWeightGrams: 0,
    });
    expect(none.source).toBe('none');
    expect(none.weight).toBeNull();
  });

  it('converts portion quantities when switching logging units', () => {
    // 1 serving out of 4 in a 1000 g dish -> 250 g
    expect(
      convertMealPortionOnUnitSwitch({
        currentQuantity: 1,
        fromUnit: 'serving',
        toUnit: 'g',
        fromTotalAmount: 4,
        toTotalAmount: 1000,
      })
    ).toBe(250);

    // 157 g out of 1000 g -> 0.628 servings out of 4
    expect(
      convertMealPortionOnUnitSwitch({
        currentQuantity: 157,
        fromUnit: 'g',
        toUnit: 'serving',
        fromTotalAmount: 1000,
        toTotalAmount: 4,
      })
    ).toBeCloseTo(0.628, 6);

    // g <-> oz uses exact weight conversion without display rounding
    expect(
      convertMealPortionOnUnitSwitch({
        currentQuantity: 157,
        fromUnit: 'g',
        toUnit: 'oz',
        fromTotalAmount: 1000,
        toTotalAmount: 35.274,
      })
    ).toBeCloseTo(5.538, 3);

    // Missing batch weight returns null
    expect(
      convertMealPortionOnUnitSwitch({
        currentQuantity: 1,
        fromUnit: 'serving',
        toUnit: 'g',
        fromTotalAmount: 4,
        toTotalAmount: null,
      })
    ).toBeNull();
  });
});
