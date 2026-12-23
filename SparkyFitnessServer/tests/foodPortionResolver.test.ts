import { describe, expect, it } from 'vitest';
import {
  normalizePortionUnit,
  resolveFoodPortion,
  validateNutritionReference,
  nutrientNumber,
} from '../utils/foodPortionResolver.js';
import { scaleNutritionForConsumedAmount } from '../utils/foodUtils.js';

const grams = {
  id: 'grams',
  serving_size: 100,
  serving_unit: 'g',
  calories: 250,
  protein: 8,
  carbs: 48,
  fat: 3,
  is_default: true,
};
const slice = {
  id: 'slice',
  serving_size: 1,
  serving_unit: 'slice',
  calories: 100,
  protein: 3.2,
  carbs: 19.2,
  fat: 1.2,
};

describe('verified food portions', () => {
  it('accepts verified spirits with source-reported alcohol and zero macros', () => {
    expect(
      validateNutritionReference({
        serving_size: 100,
        serving_unit: 'g',
        calories: 231,
        protein: 0,
        carbs: 0,
        fat: 0,
        alcohol_g: 33,
      })
    ).toBeNull();
  });
  it('logs two white bread slices as 200 calories, never two grams / five calories', () => {
    const result = resolveFoodPortion({
      quantity: 2,
      unit: 'slices',
      variants: [grams, slice],
      preferredVariant: grams,
    });
    expect(result).toEqual({
      ok: true,
      quantity: 2,
      unit: 'slice',
      variant: slice,
    });
    if (result.ok)
      expect(
        scaleNutritionForConsumedAmount(
          result.quantity,
          result.variant.serving_size,
          result.variant
        ).calories
      ).toBe(200);
  });
  it('asks for evidence when no slice equivalent exists', () => {
    expect(
      resolveFoodPortion({ quantity: 2, unit: 'slice', variants: [grams] }).ok
    ).toBe(false);
  });
  it('resolves fractional household portions and metric conversions', () => {
    const quarterCup = {
      serving_size: 0.25,
      serving_unit: 'cup',
      calories: 80,
    };
    const result = resolveFoodPortion({
      quantity: 0.5,
      unit: 'cup',
      variants: [quarterCup],
    });
    expect(
      result.ok &&
        scaleNutritionForConsumedAmount(
          result.quantity,
          result.variant.serving_size,
          { calories: quarterCup.calories }
        ).calories
    ).toBe(160);
    expect(
      resolveFoodPortion({ quantity: 0.075, unit: 'kg', variants: [grams] })
    ).toMatchObject({ ok: true, quantity: 75, unit: 'g' });
    expect(
      resolveFoodPortion({ quantity: 0.75, unit: 'serving', variants: [grams] })
    ).toMatchObject({ ok: true, quantity: 75, unit: 'g' });
  });
  it('keeps an explicit reference and rejects cross-dimension guesses', () => {
    expect(
      resolveFoodPortion({
        quantity: 2,
        unit: 'slice',
        variants: [grams, slice],
        explicitVariant: grams,
      }).ok
    ).toBe(false);
    expect(
      resolveFoodPortion({ quantity: 100, unit: 'ml', variants: [grams] }).ok
    ).toBe(false);
    expect(
      resolveFoodPortion({ quantity: 1, unit: 'pack', variants: [slice] }).ok
    ).toBe(false);
  });
  it.each([0, -1, NaN, Infinity])(
    'rejects invalid consumed quantity %s',
    (quantity) => {
      expect(resolveFoodPortion({ quantity, variants: [grams] }).ok).toBe(
        false
      );
    }
  );
  it('distinguishes genuine zero from unknown/non-finite nutrition', () => {
    expect(nutrientNumber('0')).toBe(0);
    for (const value of [null, undefined, '', ' ', 'None', Infinity])
      expect(nutrientNumber(value)).toBeNull();
    expect(
      validateNutritionReference({
        serving_size: 100,
        serving_unit: 'ml',
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
      })
    ).toBeNull();
    expect(validateNutritionReference({ ...grams, calories: 1100 })).toContain(
      '1,000'
    );
    expect(validateNutritionReference({ ...grams, calories: 5 })).toContain(
      'disagree'
    );
    expect(validateNutritionReference({ ...grams, protein: 200 })).toContain(
      'weight'
    );
    expect(validateNutritionReference({ ...grams, serving_size: 0 })).toContain(
      'positive'
    );
  });
});

it('keeps a literal serving count when nutrition covers a multi-serving reference', () => {
  const reference = {
    id: 'csv-reference',
    serving_size: 4.5,
    serving_unit: 'serving',
    calories: 450,
    protein: 30,
    carbs: 60,
    fat: 10,
  };
  const result = resolveFoodPortion({
    quantity: 2,
    unit: 'servings',
    variants: [reference],
  });
  expect(result).toMatchObject({ ok: true, quantity: 2, unit: 'serving' });
  if (result.ok)
    expect(
      scaleNutritionForConsumedAmount(
        result.quantity,
        reference.serving_size,
        reference
      ).calories
    ).toBe(200);
});

describe('normalizePortionUnit', () => {
  it('folds an alias to the standard spelling', () => {
    expect(normalizePortionUnit(' OUNCES ')).toBe('oz');
  });

  it('leaves a unit that names an Object property as a string', () => {
    expect(normalizePortionUnit('constructor')).toBe('constructor');
    expect(normalizePortionUnit('toString')).toBe('tostring');
  });
});
