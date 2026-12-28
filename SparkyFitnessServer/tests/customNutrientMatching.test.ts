import { describe, expect, it } from 'vitest';
import {
  convertNutrientAmount,
  normalizeNutrientName,
  normalizeNutrientUnit,
} from '@workspace/shared';
import {
  buildAliasIndex,
  applyCustomNutrientMatches,
  revalidateCustomNutrientMatches,
  sanitizeCustomNutrients,
} from '../utils/foodUtils.js';
import { mapUsdaBarcodeProduct } from '../integrations/usda/usdaService.js';

describe('normalizeNutrientName', () => {
  it('lowercases, strips punctuation, and collapses whitespace', () => {
    expect(normalizeNutrientName('Magnesium, Mg')).toBe('magnesium mg');
    expect(normalizeNutrientName('  Magnesium ')).toBe('magnesium');
    expect(normalizeNutrientName('Vitamin-A (RAE)')).toBe('vitamin a rae');
  });

  it('is idempotent', () => {
    const once = normalizeNutrientName('Magnesium, Mg');
    expect(normalizeNutrientName(once)).toBe(once);
  });
});

describe('microgram unit aliases', () => {
  it('normalizes Greek mu to the canonical microgram unit', () => {
    expect(normalizeNutrientUnit('μg')).toBe('µg');
  });

  it('converts Greek mu in the source unit', () => {
    const result = convertNutrientAmount(2, 'μg', 'mg');
    expect(result).not.toBeNull();
    expect(result).toBeCloseTo(0.002, 12);
  });

  it('converts Greek mu in the target unit', () => {
    const result = convertNutrientAmount(2, 'mg', 'μg');
    expect(result).not.toBeNull();
    expect(result).toBeCloseTo(2000, 10);
  });
});

describe('unknown nutrient units', () => {
  it.each(['constructor', '__proto__'])(
    'preserves unknown unit %s as a string',
    (unit) => {
      expect(normalizeNutrientUnit(' ' + unit + ' ')).toBe(unit);
    }
  );

  it.each(['constructor', '__proto__'])(
    'does not convert unknown unit %s to or from known units',
    (unit) => {
      expect(convertNutrientAmount(2, unit, 'mg')).toBeNull();
      expect(convertNutrientAmount(2, 'mg', unit)).toBeNull();
      expect(convertNutrientAmount(2, unit, 'kcal')).toBeNull();
      expect(convertNutrientAmount(2, 'kcal', unit)).toBeNull();
      expect(convertNutrientAmount(2, unit, unit)).toBe(2);
    }
  );
});

describe('buildAliasIndex', () => {
  it('indexes the name and aliases case-insensitively, carrying the unit', () => {
    const index = buildAliasIndex([
      { name: 'Magnesium', unit: 'mg', aliases: ['Magnesium, Mg'] },
    ]);
    expect(index.get('magnesium')).toEqual({ name: 'Magnesium', unit: 'mg' });
    expect(index.get('magnesium mg')?.name).toBe('Magnesium');
  });

  it('keeps the first nutrient on a duplicate normalized alias', () => {
    const index = buildAliasIndex([
      { name: 'Magnesium', aliases: ['mag'] },
      { name: 'Manganese', aliases: ['mag'] },
    ]);
    expect(index.get('mag')?.name).toBe('Magnesium');
  });

  it('ignores blank/non-string aliases', () => {
    const index = buildAliasIndex([
      // @ts-expect-error testing defensive handling of bad input
      { name: 'Zinc', aliases: ['', '  ', 5, null] },
    ]);
    expect(index.get('zinc')?.name).toBe('Zinc');
    expect(index.size).toBe(1);
  });
});

describe('applyCustomNutrientMatches', () => {
  it('matches provider nutrients (by exact provider label) into custom_nutrients', () => {
    // Alias is the provider's exact label "Magnesium, Mg"; matching is
    // case/punctuation-insensitive so it lines up with the USDA field.
    const index = buildAliasIndex([
      { name: 'Magnesium', aliases: ['Magnesium, Mg'] },
    ]);
    const variant = {
      calories: 100,
      provider_nutrients: { 'Magnesium, Mg': 18, Sodium: 200 },
    };
    const foods = [{ default_variant: variant, variants: [variant] }];

    applyCustomNutrientMatches(foods, index);

    // provider_nutrients stays on the variant for the field viewer.
    expect(variant).toHaveProperty('provider_nutrients');
    expect(
      (variant as { custom_nutrients?: Record<string, number> })
        .custom_nutrients
    ).toEqual({
      Magnesium: 18,
    });
  });

  it('skips zero and missing provider values', () => {
    const index = buildAliasIndex([{ name: 'Magnesium', aliases: [] }]);
    const variant = { provider_nutrients: { Magnesium: 0 } };
    applyCustomNutrientMatches([{ default_variant: variant }], index);
    expect(
      (variant as { custom_nutrients?: Record<string, number> })
        .custom_nutrients
    ).toBeUndefined();
  });

  it('does nothing when no aliases are configured', () => {
    const variant = { provider_nutrients: { Magnesium: 18 } };
    applyCustomNutrientMatches([{ default_variant: variant }], new Map());
    expect(
      (variant as { custom_nutrients?: Record<string, number> })
        .custom_nutrients
    ).toBeUndefined();
  });

  it('converts the provider amount into the custom nutrient unit', () => {
    const index = buildAliasIndex([
      { name: 'Magnesium', unit: 'µg', aliases: ['Magnesium, Mg'] },
    ]);
    const variant = {
      provider_nutrients: { 'Magnesium, Mg': 0.4 },
      provider_nutrient_units: { 'Magnesium, Mg': 'mg' },
    };
    applyCustomNutrientMatches([{ default_variant: variant }], index);
    expect(
      (variant as { custom_nutrients?: Record<string, number> })
        .custom_nutrients
    ).toEqual({ Magnesium: 400 });
  });

  it.each([
    { amount: 5.91724e-7, from: 'g', to: 'g', expected: 5.91724e-7 },
    { amount: 4e-10, from: 'g', to: 'g', expected: 4e-10 },
    { amount: 4e-7, from: 'mg', to: 'g', expected: 4e-10 },
    { amount: 4e-10, from: 'g', to: 'kg', expected: 4e-13 },
    { amount: 4e-13, from: 'kg', to: 'ng', expected: 0.4 },
    { amount: 11.700000000000001, from: 'mg', to: 'mg', expected: 11.7 },
  ])(
    'preserves significant digits for $amount $from to $to',
    ({ amount, from, to, expected }) => {
      const index = buildAliasIndex([{ name: 'Vitamin B12', unit: to }]);
      const variant = {
        provider_nutrients: { 'vitamin b12': amount },
        provider_nutrient_units: { 'vitamin b12': from },
      };
      applyCustomNutrientMatches([{ default_variant: variant }], index);
      expect(variant).toHaveProperty('custom_nutrients', {
        'Vitamin B12': expected,
      });
    }
  );

  it('retains the raw provider value when units are incompatible (e.g. IU)', () => {
    const index = buildAliasIndex([
      { name: 'Vitamin D', unit: 'mg', aliases: ['vitd'] },
    ]);
    const variant = {
      provider_nutrients: { vitd: 10 },
      provider_nutrient_units: { vitd: 'IU' },
    };
    applyCustomNutrientMatches([{ default_variant: variant }], index);
    expect(
      (variant as { custom_nutrients?: Record<string, number> })
        .custom_nutrients
    ).toEqual({ 'Vitamin D': 10 });
  });

  it('retains the raw value when the provider reports no unit', () => {
    const index = buildAliasIndex([
      { name: 'Magnesium', unit: 'mg', aliases: ['magnesium'] },
    ]);
    const variant = { provider_nutrients: { magnesium: 18 } };
    applyCustomNutrientMatches([{ default_variant: variant }], index);
    expect(
      (variant as { custom_nutrients?: Record<string, number> })
        .custom_nutrients
    ).toEqual({ Magnesium: 18 });
  });
});

describe('revalidateCustomNutrientMatches', () => {
  it('drops a stale match after its definition is deleted', () => {
    const variant = {
      provider_nutrients: { 'Vitamin D': 10, Magnesium: 20 },
      custom_nutrients: { 'Vitamin D': 10, Magnesium: 20 },
    };
    const food = { default_variant: variant };

    revalidateCustomNutrientMatches(
      [food],
      [{ name: 'Magnesium', unit: 'mg', aliases: ['magnesium'] }]
    );

    expect(variant.custom_nutrients).toEqual({ Magnesium: 20 });
  });

  it('matches current definitions from the provider labels', () => {
    const variant = {
      provider_nutrients: { 'Vitamin D': 10 },
      custom_nutrients: { 'Old Name': 99 },
    };
    const food = { default_variant: variant };

    revalidateCustomNutrientMatches(
      [food],
      [{ name: 'Vitamin D', unit: 'µg', aliases: [] }]
    );

    expect(variant.custom_nutrients).toEqual({ 'Vitamin D': 10 });
  });
});

describe('mapUsdaBarcodeProduct provider nutrients', () => {
  it('exposes magnesium under its exact USDA label for alias matching', () => {
    // Shape mirrors USDA "Fish, salmon, smoked" (per 100 g) with magnesium 18 mg.
    const usdaFood = {
      description: 'Fish, salmon, smoked',
      fdcId: 2706292,
      servingSize: 100,
      servingSizeUnit: 'g',
      foodNutrients: [
        {
          nutrient: { id: 1008, name: 'Energy', unitName: 'kcal' },
          amount: 117,
        },
        {
          nutrient: { id: 1003, name: 'Protein', unitName: 'g' },
          amount: 18.3,
        },
        {
          nutrient: { id: 1096, name: 'Magnesium, Mg', unitName: 'mg' },
          amount: 18,
        },
      ],
    };

    const mapped = mapUsdaBarcodeProduct(usdaFood);
    const variant = mapped.default_variant as {
      provider_nutrients?: Record<string, number>;
    };
    expect(variant.provider_nutrients?.['Magnesium, Mg']).toBe(18);

    // End-to-end: a user custom Magnesium with the USDA alias picks up the value.
    const index = buildAliasIndex([
      { name: 'Magnesium', aliases: ['Magnesium, Mg'] },
    ]);
    applyCustomNutrientMatches([mapped], index);
    expect(
      (mapped.default_variant as { custom_nutrients?: Record<string, number> })
        .custom_nutrients?.Magnesium
    ).toBe(18);
  });
});

describe('sanitizeCustomNutrients', () => {
  it.each([
    ['a negative value', -5],
    ['a value overflowing to Infinity', '1e999'],
    ['the text NaN', 'NaN'],
    ['the number NaN', NaN],
  ])('refuses %s and names the nutrient', (_label, value) => {
    expect(() => sanitizeCustomNutrients({ Magnesium: value })).toThrow(
      'Custom nutrient "Magnesium" must be finite and non-negative.'
    );
  });

  it('keeps zero and text, and drops blanks', () => {
    expect(
      sanitizeCustomNutrients({ Zinc: 0, Iodine: ' ', Selenium: 'trace' })
    ).toEqual({ Zinc: 0, Selenium: 'trace' });
  });
});
