import i18n from '../../src/localization/i18n';
import type { FoodInfoItem } from '../../src/types/foodInfo';
import type { FoodVariantDetail } from '../../src/types/foods';
import type { ExternalFoodVariant } from '../../src/types/externalFoods';
import {
  applyDisplayValuesToFoodInfo,
  buildExternalVariantOptions,
  buildLocalVariantOptions,
  convertEquivalentVariantQuantity,
  equivalentQuantityOnSwitch,
  formatConvertedQuantity,
  diffSiblingRows,
  foodInfoToDisplayValues,
  formatVariantLabel,
  groupEquivalentVariants,
  nutritionMatches,
  resolveFoodDisplayValues,
  resolveLocalPickerVariantId,
  formatServingDescription,
  formatServingUnit,
  selectDisplayVariant,
  toPersistedServingUnit,
} from '../../src/utils/foodDetails';

function makeItem(overrides: Partial<FoodInfoItem> = {}): FoodInfoItem {
  return {
    id: 'food-1',
    name: 'Apple',
    brand: null,
    servingSize: 100,
    servingUnit: 'g',
    calories: 52,
    protein: 0.3,
    carbs: 14,
    fat: 0.2,
    source: 'local',
    // originalItem is only used by form flows; a minimal shape is fine for these pure utils.
    originalItem: {} as unknown as FoodInfoItem['originalItem'],
    ...overrides,
  };
}

function makeLocalVariant(
  overrides: Partial<FoodVariantDetail> = {}
): FoodVariantDetail {
  return {
    id: 'variant-1',
    food_id: 'food-1',
    serving_size: 100,
    serving_unit: 'g',
    calories: 52,
    protein: 0.3,
    carbs: 14,
    fat: 0.2,
    ...overrides,
  };
}

function makeExternalVariant(
  overrides: Partial<ExternalFoodVariant> = {}
): ExternalFoodVariant {
  return {
    serving_size: 1,
    serving_unit: 'piece',
    serving_description: '1 medium apple',
    calories: 95,
    protein: 0.5,
    carbs: 25,
    fat: 0.3,
    ...overrides,
  };
}

function makeDisplayVariant(
  serving_size: number,
  serving_unit: string,
  serving_description?: string
) {
  return { serving_size, serving_unit, serving_description };
}

describe('formatServingUnit', () => {
  it('reads a provider unit key as words', () => {
    expect(formatServingUnit('fl_oz')).toBe('fl oz');
    expect(formatServingUnit('piece_large')).toBe('piece large');
  });

  it.each(['My bottle', 'St._Bottle', 'no.1', 'my_shaker'])(
    'shows the typed unit %s exactly as saved',
    (unit) => {
      expect(formatServingUnit(unit)).toBe(unit);
    }
  );
});

describe('formatServingDescription', () => {
  it('replaces underscores with spaces', () => {
    expect(formatServingDescription('1_stück_(30_g)')).toBe('1 stück (30 g)');
    expect(formatServingDescription('one_cup')).toBe('one cup');
  });

  it('collapses multiple whitespace', () => {
    expect(formatServingDescription('1  Stück   (30 g)')).toBe(
      '1 Stück (30 g)'
    );
  });

  it('trims leading and trailing whitespace', () => {
    expect(formatServingDescription('  foo bar  ')).toBe('foo bar');
  });

  it('returns empty string for empty input', () => {
    expect(formatServingDescription('')).toBe('');
  });

  it('preserves decimals and units', () => {
    expect(formatServingDescription('1.5_cups_(350_ml)')).toBe(
      '1.5 cups (350 ml)'
    );
  });

  it('handles already-clean descriptions', () => {
    expect(formatServingDescription('1 medium apple')).toBe('1 medium apple');
  });

  it('handles values with dots', () => {
    expect(formatServingDescription('1..5_cups')).toBe('1..5 cups');
  });
});

describe('toPersistedServingUnit', () => {
  it('keeps metric units compact', () => {
    expect(
      toPersistedServingUnit({
        serving_size: 200,
        serving_unit: 'g',
        serving_description: '200 g',
      })
    ).toBe('g');
    expect(
      toPersistedServingUnit({
        serving_size: 250,
        serving_unit: 'g',
        serving_description: '1 cup (250 g)',
      })
    ).toBe('g');
  });

  it('embeds metric context for otherwise ambiguous named servings', () => {
    expect(
      toPersistedServingUnit({
        serving_size: 1,
        serving_unit: 'package',
        serving_description: '1 package (200 g)',
      })
    ).toBe('package (200 g)');
    expect(
      toPersistedServingUnit({
        serving_size: 1,
        serving_unit: 'package',
        serving_description: '1 package (400 g)',
      })
    ).toBe('package (400 g)');
  });

  it('preserves a plain unit when no metric context is available', () => {
    expect(
      toPersistedServingUnit({ serving_size: 1, serving_unit: 'serving' })
    ).toBe('serving');
    expect(
      toPersistedServingUnit({
        serving_size: 200,
        serving_unit: 'glass.small',
        serving_description: 'Small glass',
      })
    ).toBe('glass.small');
  });

  it('does not append the same metric context twice', () => {
    expect(
      toPersistedServingUnit({
        serving_size: 1,
        serving_unit: 'package (200 g)',
        serving_description: '1 package (200 g)',
      })
    ).toBe('package (200 g)');
  });
});

describe('selectDisplayVariant', () => {
  it('returns the default variant when no variants are provided', () => {
    const dv = makeDisplayVariant(100, 'g');
    const result = selectDisplayVariant(dv, undefined);
    expect(result.displayVariant).toBe(dv);
    expect(result.orderedVariants).toBeUndefined();
  });

  it('returns the default variant when it is not a reference serving', () => {
    const dv = makeDisplayVariant(50, 'g');
    const variants = [makeDisplayVariant(50, 'g', 'a small portion')];
    const result = selectDisplayVariant(dv, variants);
    expect(result.displayVariant).toBe(dv);
    expect(result.orderedVariants).toEqual([dv]);
  });

  it('prefers a named serving over a 100g reference serving', () => {
    const dv = makeDisplayVariant(100, 'g');
    const serving = makeDisplayVariant(1, 'Stück', '1 Stück (30 g)');
    const metricEquivalent = makeDisplayVariant(30, 'g');
    const variants = [serving, metricEquivalent];
    const result = selectDisplayVariant(dv, variants);
    expect(result.displayVariant).toBe(serving);
    expect(result.orderedVariants).toEqual([serving, dv, metricEquivalent]);
  });

  it('prefers a named serving over a 100ml reference serving', () => {
    const dv = makeDisplayVariant(100, 'ml');
    const serving = makeDisplayVariant(1, 'cup', '1 cup (250 ml)');
    const metricEquivalent = makeDisplayVariant(250, 'ml');
    const variants = [serving, metricEquivalent];
    const result = selectDisplayVariant(dv, variants);
    expect(result.displayVariant).toBe(serving);
    expect(result.orderedVariants).toEqual([serving, dv, metricEquivalent]);
  });

  it('deduplicates default variant from ordered list', () => {
    const dv = makeDisplayVariant(100, 'g');
    const descriptive = makeDisplayVariant(1, 'Stück', '1 Stück (30 g)');
    const sameAsDv = makeDisplayVariant(100, 'g', 'Reference serving');
    const variants = [descriptive, sameAsDv];
    const result = selectDisplayVariant(dv, variants);
    expect(result.displayVariant).toBe(descriptive);
    expect(result.orderedVariants).toEqual([descriptive, dv]);
  });

  it('deduplicates variants while keeping the serving before the reference', () => {
    const dv = makeDisplayVariant(100, 'g');
    const descriptive = makeDisplayVariant(1, 'Stück', '1 Stück (30 g)');
    const other = makeDisplayVariant(200, 'g', 'double portion');
    const alsoDv = makeDisplayVariant(100, 'g', 'reference copy');
    const alsoDescriptive = makeDisplayVariant(1, 'Stück', '1 Stück copy');
    const variants = [descriptive, other, alsoDv, alsoDescriptive];
    const result = selectDisplayVariant(dv, variants);
    expect(result.displayVariant).toBe(descriptive);
    expect(result.orderedVariants).toEqual([descriptive, dv, other]);
  });

  it('returns default variant when no descriptive variant exists', () => {
    const dv = makeDisplayVariant(100, 'g');
    const another = makeDisplayVariant(50, 'g');
    const variants = [another];
    const result = selectDisplayVariant(dv, variants);
    expect(result.displayVariant).toBe(dv);
    expect(result.orderedVariants).toEqual([dv, another]);
  });

  it('keeps named servings with different metric weights distinct', () => {
    const reference = makeDisplayVariant(100, 'g', '100 g');
    const package200 = makeDisplayVariant(1, 'package', '1 package (200 g)');
    const package400 = makeDisplayVariant(1, 'package', '1 package (400 g)');

    expect(
      selectDisplayVariant(reference, [reference, package200, package400])
        .orderedVariants
    ).toEqual([package200, reference, package400]);
  });

  it('ignores variants without meaningful descriptions', () => {
    const dv = makeDisplayVariant(100, 'g');
    const numericDesc = makeDisplayVariant(50, 'g', '50 g');
    const variants = [numericDesc];
    const result = selectDisplayVariant(dv, variants);
    expect(result.displayVariant).toBe(dv);
  });

  it('keeps a 100g reference default when the caller asks for it', () => {
    // Regression: a FatSecret search row promising 100g must not open a
    // preview showing the first household size instead.
    const dv = makeDisplayVariant(100, 'g');
    const small = makeDisplayVariant(1, 'small');
    const medium = makeDisplayVariant(1, 'medium');
    const variants = [small, medium, makeDisplayVariant(100, 'g')];
    const result = selectDisplayVariant(dv, variants, {
      serving_size: 100,
      serving_unit: 'g',
    });
    expect(result.displayVariant).toBe(dv);
    expect(result.orderedVariants).toEqual([dv, small, medium]);
  });

  it('matches the preferred serving against non-default variants', () => {
    const dv = makeDisplayVariant(1, 'small');
    const medium = makeDisplayVariant(1, 'medium');
    const reference = makeDisplayVariant(100, 'g');
    const result = selectDisplayVariant(dv, [medium, reference], {
      serving_size: 100,
      serving_unit: 'g',
    });
    expect(result.displayVariant).toBe(reference);
    expect(result.orderedVariants).toEqual([reference, dv, medium]);
  });

  it('falls back to the named-serving heuristic when the preferred serving matches nothing', () => {
    const dv = makeDisplayVariant(100, 'g');
    const serving = makeDisplayVariant(1, 'Stück', '1 Stück (30 g)');
    const result = selectDisplayVariant(dv, [serving], {
      serving_size: 2,
      serving_unit: 'cup',
    });
    expect(result.displayVariant).toBe(serving);
  });

  it('distinguishes same-named preferred servings by metric weight', () => {
    const reference = makeDisplayVariant(100, 'g', '100 g');
    const package200 = makeDisplayVariant(1, 'package', '1 package (200 g)');
    const package400 = makeDisplayVariant(1, 'package', '1 package (400 g)');
    const result = selectDisplayVariant(
      reference,
      [reference, package200, package400],
      {
        serving_size: 1,
        serving_unit: 'package',
        serving_description: '1 package (400 g)',
      }
    );
    expect(result.displayVariant).toBe(package400);
  });
});

describe('formatVariantLabel', () => {
  test('formats as "{size} {unit} ({cal} kcal)"', () => {
    expect(
      formatVariantLabel(i18n.t, {
        servingSize: 100,
        servingUnit: 'g',
        calories: 52,
      })
    ).toBe('100 g (52 kcal)');
  });

  test('prefers meaningful serving descriptions with gram weight', () => {
    expect(
      formatVariantLabel(i18n.t, {
        servingSize: 1,
        servingUnit: 'piece',
        servingDescription: '1 piece (15 g)',
        calories: 50,
      })
    ).toBe('1 piece (15 g) (50 kcal)');
  });
});

describe('buildLocalVariantOptions', () => {
  test('keeps both metric references selectable when a portion shares their nutrition', () => {
    const variants = [
      makeLocalVariant({ id: 'grams' }),
      makeLocalVariant({ id: 'milliliters', serving_unit: 'ml' }),
      makeLocalVariant({
        id: 'portion',
        serving_size: 1,
        serving_unit: 'portion',
      }),
    ];

    expect(
      buildLocalVariantOptions(i18n.t, variants).map((option) => option.id)
    ).toEqual(['portion', 'grams', 'milliliters']);
    expect(resolveLocalPickerVariantId(variants, 'grams')).toBe('grams');
    expect(resolveLocalPickerVariantId(variants, 'milliliters')).toBe(
      'milliliters'
    );
  });

  test.each(['g', 'ml'])(
    'keeps a 100 %s reference selectable beside an equally sized saved portion',
    (unit) => {
      const variants = [
        makeLocalVariant({ id: 'reference', serving_unit: unit }),
        makeLocalVariant({
          id: 'portion',
          serving_size: 1,
          serving_unit: 'portion',
        }),
      ];

      expect(buildLocalVariantOptions(i18n.t, variants)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'portion', servingSize: 1 }),
          expect.objectContaining({
            id: 'reference',
            servingSize: 100,
            servingUnit: unit,
            calories: 52,
          }),
        ])
      );
      expect(resolveLocalPickerVariantId(variants, 'reference')).toBe(
        'reference'
      );
    }
  );

  test('returns an empty list when variants is undefined', () => {
    expect(buildLocalVariantOptions(i18n.t, undefined)).toEqual([]);
  });

  test('maps FoodVariantDetail shape (snake_case) to FoodDisplayValues shape (camelCase)', () => {
    const options = buildLocalVariantOptions(i18n.t, [
      makeLocalVariant({
        id: 'v-1',
        serving_size: 150,
        serving_unit: 'g',
        calories: 78,
        dietary_fiber: 3.2,
        saturated_fat: 0.1,
        vitamin_a: 8,
        vitamin_c: 6,
      }),
    ]);

    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({
      id: 'v-1',
      label: '150 g (78 kcal)',
      servingSize: 150,
      servingUnit: 'g',
      calories: 78,
      fiber: 3.2,
      saturatedFat: 0.1,
      vitaminA: 8,
      vitaminC: 6,
    });
  });

  test('keeps the metric equivalent in the label and as its own option', () => {
    const options = buildLocalVariantOptions(i18n.t, [
      makeLocalVariant({
        id: 'v-piece',
        serving_size: 1,
        serving_unit: 'piece',
        calories: 50,
      }),
      makeLocalVariant({
        id: 'v-grams',
        serving_size: 15,
        serving_unit: 'g',
        calories: 50,
      }),
    ]);

    expect(options[0]).toMatchObject({
      id: 'v-piece',
      label: '1 piece (15 g) (50 kcal)',
      quantityUnitLabel: 'piece (15 g)',
      servingSize: 1,
      servingUnit: 'piece',
      calories: 50,
    });
    expect(options.map((option) => option.id)).toEqual(['v-piece', 'v-grams']);
  });

  test('keeps the 100g reference visible when a named provider portion is available', () => {
    const options = buildLocalVariantOptions(i18n.t, [
      makeLocalVariant({
        id: 'v-portion',
        serving_size: 1,
        serving_unit: 'portion',
        calories: 180,
      }),
      makeLocalVariant({
        id: 'v-reference',
        serving_size: 100,
        serving_unit: 'g',
        calories: 120,
      }),
      makeLocalVariant({
        id: 'v-portion-grams',
        serving_size: 150,
        serving_unit: 'g',
        calories: 180,
      }),
    ]);

    expect(options).toEqual([
      expect.objectContaining({
        id: 'v-portion',
        label: '1 portion (150 g) (180 kcal)',
      }),
      expect.objectContaining({
        id: 'v-portion-grams',
        label: '150 g (180 kcal)',
      }),
      expect.objectContaining({
        id: 'v-reference',
        label: '100 g (120 kcal)',
      }),
    ]);
  });

  test('keeps a selected metric sibling of a named portion as its own option', () => {
    const variants = [
      makeLocalVariant({
        id: 'v-portion',
        serving_size: 1,
        serving_unit: 'portion',
        calories: 180,
      }),
      makeLocalVariant({
        id: 'v-portion-grams',
        serving_size: 150,
        serving_unit: 'g',
        calories: 180,
      }),
    ];

    expect(resolveLocalPickerVariantId(variants, 'v-portion-grams')).toBe(
      'v-portion-grams'
    );
  });
});

describe('convertEquivalentVariantQuantity', () => {
  test('keeps consumed servings constant when remapping to a visible equivalent variant', () => {
    expect(convertEquivalentVariantQuantity(2, 1, 150)).toBe(300);
    expect(convertEquivalentVariantQuantity(75, 150, 1)).toBe(0.5);
  });

  test('returns undefined when serving sizes are missing or invalid', () => {
    expect(convertEquivalentVariantQuantity(2, undefined, 150)).toBeUndefined();
    expect(convertEquivalentVariantQuantity(2, 1, 0)).toBeUndefined();
    expect(
      convertEquivalentVariantQuantity(Number.NaN, 1, 150)
    ).toBeUndefined();
  });
});

describe('buildExternalVariantOptions', () => {
  test('keeps both metric references selectable when a portion shares their nutrition', () => {
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({
        serving_size: 100,
        serving_unit: 'g',
        serving_description: '100 g',
      }),
      makeExternalVariant({
        serving_size: 100,
        serving_unit: 'ml',
        serving_description: '100 ml',
      }),
      makeExternalVariant({
        serving_unit: 'portion',
        serving_description: '1 portion (100 ml)',
      }),
    ]);

    expect(options.map((option) => option.id)).toEqual([
      'ext-2',
      'ext-0',
      'ext-1',
    ]);
    expect(options.slice(1)).toMatchObject([
      { servingSize: 100, servingUnit: 'g' },
      { servingSize: 100, servingUnit: 'ml' },
    ]);
  });

  test.each(['g', 'ml'])(
    'keeps the YAZIO 100 %s reference selectable beside an equally sized portion',
    (unit) => {
      const options = buildExternalVariantOptions(i18n.t, [
        makeExternalVariant({
          serving_size: 100,
          serving_unit: unit,
          serving_description: `100 ${unit}`,
        }),
        makeExternalVariant({
          serving_unit: 'portion',
          serving_description: `1 portion (100 ${unit})`,
        }),
      ]);

      expect(options).toHaveLength(2);
      expect(options).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'ext-1', servingSize: 1 }),
          expect.objectContaining({
            id: 'ext-0',
            servingSize: 100,
            servingUnit: unit,
            calories: 95,
          }),
        ])
      );
    }
  );

  test('returns an empty list when variants is undefined', () => {
    expect(buildExternalVariantOptions(i18n.t, undefined)).toEqual([]);
  });

  test('shows named servings with different metric weights separately', () => {
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({
        serving_unit: 'package',
        serving_description: '1 package (200 g)',
        calories: 100,
      }),
      makeExternalVariant({
        serving_unit: 'package',
        serving_description: '1 package (400 g)',
        calories: 200,
      }),
    ]);

    expect(options.map((option) => option.label)).toEqual([
      '1 package (200 g) (100 kcal)',
      '1 package (400 g) (200 kcal)',
    ]);
  });

  test('uses serving_description and assigns ext-{index} ids', () => {
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({ serving_description: '1 small', calories: 60 }),
      makeExternalVariant({
        serving_size: 2,
        serving_unit: 'pieces',
        serving_description: '1 large',
        calories: 120,
      }),
    ]);

    expect(options.map((option) => option.id)).toEqual(['ext-0', 'ext-1']);
    expect(options[0].label).toBe('1 small (60 kcal)');
    expect(options[1].label).toBe('1 large (120 kcal)');
  });

  test('groups a provider serving with its metric equivalent', () => {
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({
        serving_size: 1,
        serving_unit: 'Fruit',
        serving_description: '1 Fruit (4.9 g)',
        calories: 3,
        protein: 0.1,
        carbs: 0.7,
        fat: 0,
      }),
      makeExternalVariant({
        serving_size: 100,
        serving_unit: 'g',
        serving_description: '100 g',
        calories: 61,
        protein: 2,
        carbs: 14,
        fat: 0,
      }),
      makeExternalVariant({
        serving_size: 4.9,
        serving_unit: 'g',
        serving_description: '4.9 g',
        calories: 3,
        protein: 0.1,
        carbs: 0.7,
        fat: 0,
      }),
    ]);

    expect(options.map((option) => option.label)).toEqual([
      '1 Fruit (4.9 g) (3 kcal)',
      '100 g (61 kcal)',
    ]);
    expect(options[0].id).toBe('ext-0');
  });

  // #3402: Open Food Facts "1 portion (100 g)" arrives as a 100 g default plus
  // a 1 serving variant with the same values, and the mappers fill in
  // "1 serving" as its description. That filled-in text only restates the
  // size and unit, so it must not hide the metric weight.
  test('shows the metric weight of a serving whose description only restates it', () => {
    const offPortion = {
      calories: 125,
      protein: 9.5,
      carbs: 6.9,
      fat: 7,
    };
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({
        ...offPortion,
        serving_size: 1,
        serving_unit: 'serving',
        serving_description: '1 serving',
      }),
      makeExternalVariant({
        ...offPortion,
        serving_size: 100,
        serving_unit: 'g',
        serving_description: '100 g',
      }),
    ]);

    expect(options).toHaveLength(2);
    expect(options[0]).toMatchObject({
      id: 'ext-0',
      label: '1 serving (100 g) (125 kcal)',
      quantityUnitLabel: 'serving (100 g)',
      perServingLabel: '1 serving (100 g)',
    });
  });

  test('reads a restated size by its number, not its spelling', () => {
    const portion = { calories: 125, protein: 9.5, carbs: 6.9, fat: 7 };
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({
        ...portion,
        serving_size: 1,
        serving_unit: 'serving',
        serving_description: '1.0 serving',
      }),
      makeExternalVariant({
        ...portion,
        serving_size: 100,
        serving_unit: 'g',
        serving_description: '100 g',
      }),
    ]);

    expect(options[0].label).toBe('1 serving (100 g) (125 kcal)');
  });

  test('shows the weight of a zero-calorie serving that another nutrient identifies', () => {
    // A diet drink: no calories, but enough sodium to set the amount.
    const dietDrink = { calories: 0, protein: 0, carbs: 0, fat: 0, sodium: 20 };
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({
        ...dietDrink,
        serving_size: 100,
        serving_unit: 'ml',
        serving_description: '100 ml',
      }),
      makeExternalVariant({
        ...dietDrink,
        serving_size: 1,
        serving_unit: 'serving',
        serving_description: '1 serving',
      }),
    ]);

    expect(options).toHaveLength(2);
    expect(options[0]).toMatchObject({
      label: '1 serving (100 ml) (0 kcal)',
      quantityUnitLabel: 'serving (100 ml)',
      perServingLabel: '1 serving (100 ml)',
    });
  });

  test('keeps the amount beside the quantity for a serving that is not one unit', () => {
    // FatSecret "3 oz" = 85 g: the 85 g is the whole serving, so "oz (85 g)"
    // beside the quantity would say one ounce weighs 85 g. Half a cup is the
    // same: "cup (120 g)" would say a whole cup weighs 120 g.
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({
        serving_size: 3,
        serving_unit: 'oz',
        serving_description: '3 oz',
        calories: 140,
      }),
      makeExternalVariant({
        serving_size: 85,
        serving_unit: 'g',
        serving_description: '85 g',
        calories: 140,
      }),
      makeExternalVariant({
        serving_size: 0.5,
        serving_unit: 'cup',
        serving_description: '0.5 cup',
        calories: 60,
      }),
      makeExternalVariant({
        serving_size: 120,
        serving_unit: 'g',
        serving_description: '120 g',
        calories: 60,
      }),
    ]);

    expect(options).toHaveLength(2);
    expect(options[0]).toMatchObject({
      label: '3 oz (85 g) (140 kcal)',
      quantityUnitLabel: '3 oz',
    });
    expect(options[1]).toMatchObject({
      label: '0.5 cup (120 g) (60 kcal)',
      quantityUnitLabel: '0.5 cup',
    });
  });

  test('does not borrow a weight for servings that only match on zero nutrition', () => {
    // Water: every serving matches on nutrition, so the group says nothing
    // about which weight belongs to which serving.
    const water = { calories: 0, protein: 0, carbs: 0, fat: 0 };
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({
        ...water,
        serving_size: 1,
        serving_unit: 'bottle',
        serving_description: '1 bottle',
      }),
      makeExternalVariant({
        ...water,
        serving_size: 100,
        serving_unit: 'ml',
        serving_description: '100 ml',
      }),
      makeExternalVariant({
        ...water,
        serving_size: 500,
        serving_unit: 'ml',
        serving_description: '500 ml',
      }),
    ]);

    expect(options[0]).toMatchObject({
      label: '1 bottle (0 kcal)',
      quantityUnitLabel: 'bottle',
      perServingLabel: '1 bottle',
    });
  });

  test('keeps the weight a provider states for a small serving', () => {
    // FatSecret sends one almond with its own 1.2 g and the same values.
    const almond = { calories: 7, protein: 0.25, carbs: 0.26, fat: 0.6 };
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({
        ...almond,
        serving_size: 1,
        serving_unit: 'almond',
        serving_description: '1 almond',
      }),
      makeExternalVariant({
        ...almond,
        serving_size: 1.2,
        serving_unit: 'g',
        serving_description: '1.2 g',
      }),
    ]);

    expect(options[0]).toMatchObject({
      label: '1 almond (1.2 g) (7 kcal)',
      quantityUnitLabel: 'almond (1.2 g)',
    });
  });

  test('does not borrow a weight for trace nutrition that rounds alike', () => {
    // A 125 ml glass and 100 ml of a drink with 1 kcal, 0.1 g of carbs and
    // 1 mg of sodium per 100 ml round to the same values.
    const trace = { calories: 1, protein: 0, carbs: 0.1, fat: 0, sodium: 1 };
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({
        ...trace,
        serving_size: 1,
        serving_unit: 'glass',
        serving_description: '1 glass',
      }),
      makeExternalVariant({
        ...trace,
        serving_size: 100,
        serving_unit: 'ml',
        serving_description: '100 ml',
      }),
    ]);

    expect(options[0]).toMatchObject({
      label: '1 glass (1 kcal)',
      quantityUnitLabel: 'glass',
    });
  });

  test('keeps a provider description that says more than the size and unit', () => {
    const options = buildExternalVariantOptions(i18n.t, [
      makeExternalVariant({
        serving_size: 1,
        serving_unit: 'cup',
        serving_description: '1 cup, chopped',
      }),
      makeExternalVariant({
        serving_size: 150,
        serving_unit: 'g',
        serving_description: '150 g',
      }),
    ]);

    expect(options[0]).toMatchObject({
      label: '1 cup, chopped (95 kcal)',
      quantityUnitLabel: '1 cup, chopped',
    });
  });
});

describe('resolveFoodDisplayValues', () => {
  const item = makeItem({ calories: 52, servingSize: 100, servingUnit: 'g' });
  const localOptions = buildLocalVariantOptions(i18n.t, [
    makeLocalVariant({
      id: 'local-1',
      calories: 150,
      serving_size: 1,
      serving_unit: 'cup',
    }),
  ]);
  const externalOptions = buildExternalVariantOptions(i18n.t, [
    makeExternalVariant({
      calories: 95,
      serving_size: 1,
      serving_unit: 'piece',
    }),
  ]);

  test('returns the matching local variant when selectedVariantId matches a local option', () => {
    const values = resolveFoodDisplayValues({
      item,
      selectedVariantId: 'local-1',
      localVariantOptions: localOptions,
      externalVariantOptions: externalOptions,
    });

    expect(values.calories).toBe(150);
    expect(values.servingUnit).toBe('cup');
  });

  test('falls back to the external variant when no local variant matches', () => {
    const values = resolveFoodDisplayValues({
      item,
      selectedVariantId: 'ext-0',
      localVariantOptions: localOptions,
      externalVariantOptions: externalOptions,
    });

    expect(values.calories).toBe(95);
    expect(values.servingUnit).toBe('piece');
  });

  test('falls back to the item itself when no variant matches', () => {
    const values = resolveFoodDisplayValues({
      item,
      selectedVariantId: 'does-not-exist',
      localVariantOptions: localOptions,
      externalVariantOptions: externalOptions,
    });

    // Unmatched id falls through to item-derived values, not a local/external variant.
    expect(values.calories).toBe(52);
    expect(values.servingUnit).toBe('g');
  });

  test('falls back to the item itself when selectedVariantId is undefined', () => {
    const values = resolveFoodDisplayValues({
      item,
      localVariantOptions: localOptions,
      externalVariantOptions: externalOptions,
    });

    expect(values).toEqual(foodInfoToDisplayValues(item));
  });

  test('handles absent variant option arrays', () => {
    const values = resolveFoodDisplayValues({
      item,
      selectedVariantId: 'local-1',
    });

    expect(values).toEqual(foodInfoToDisplayValues(item));
  });
});

describe('applyDisplayValuesToFoodInfo', () => {
  test('merges display values onto the item and tags the variantId', () => {
    const item = makeItem({ calories: 52, servingSize: 100, servingUnit: 'g' });
    const merged = applyDisplayValuesToFoodInfo(
      item,
      {
        servingSize: 150,
        servingUnit: 'cup',
        calories: 200,
        protein: 5,
        carbs: 30,
        fat: 2,
        fiber: 3,
      },
      'variant-xyz'
    );

    expect(merged.calories).toBe(200);
    expect(merged.servingSize).toBe(150);
    expect(merged.servingUnit).toBe('cup');
    expect(merged.fiber).toBe(3);
    expect(merged.variantId).toBe('variant-xyz');
    // Untouched fields survive (name, source, etc).
    expect(merged.name).toBe(item.name);
    expect(merged.source).toBe(item.source);
  });
});

describe('nutritionMatches', () => {
  test('identical variants match', () => {
    const v = makeLocalVariant({
      calories: 100,
      protein: 10,
      carbs: 20,
      fat: 5,
    });
    expect(nutritionMatches(v, { ...v })).toBe(true);
  });

  test('treats 0, null, and undefined as equivalent', () => {
    const a = makeLocalVariant({ saturated_fat: 0 });
    const b = makeLocalVariant({ saturated_fat: undefined });
    expect(nutritionMatches(a, b)).toBe(true);
  });

  test('detects polyunsaturated_fat mismatch', () => {
    const a = makeLocalVariant({ polyunsaturated_fat: 2 });
    const b = makeLocalVariant({ polyunsaturated_fat: 3 });
    expect(nutritionMatches(a, b)).toBe(false);
  });

  test('detects monounsaturated_fat mismatch', () => {
    const a = makeLocalVariant({ monounsaturated_fat: 1 });
    const b = makeLocalVariant({ monounsaturated_fat: 4 });
    expect(nutritionMatches(a, b)).toBe(false);
  });

  test('detects custom_nutrients mismatch', () => {
    const a = makeLocalVariant({ custom_nutrients: { magnesium: 50 } });
    const b = makeLocalVariant({ custom_nutrients: { magnesium: 60 } });
    expect(nutritionMatches(a, b)).toBe(false);
  });

  test('custom_nutrients with missing key treated as 0', () => {
    const a = makeLocalVariant({ custom_nutrients: { magnesium: 0 } });
    const b = makeLocalVariant({ custom_nutrients: {} });
    expect(nutritionMatches(a, b)).toBe(true);
  });
});

describe('groupEquivalentVariants', () => {
  test('keeps named portions distinct when one name contains an interior space', () => {
    const variants = [
      makeLocalVariant({
        id: 'with-space',
        serving_size: 1,
        serving_unit: 'protein bar (100 g)',
      }),
      makeLocalVariant({
        id: 'without-space',
        serving_size: 1,
        serving_unit: 'proteinbar (100 g)',
      }),
    ];

    expect(
      buildLocalVariantOptions(i18n.t, variants).map((option) => option.id)
    ).toEqual(['with-space', 'without-space']);
  });

  test('returns empty array for undefined input', () => {
    expect(groupEquivalentVariants(undefined)).toEqual([]);
  });

  test('does not group named servings with different metric weights', () => {
    const package200 = {
      ...makeLocalVariant({
        id: 'package-200',
        serving_size: 1,
        serving_unit: 'package',
        calories: 100,
      }),
      serving_description: '1 package (200 g)',
    };
    const package400 = {
      ...makeLocalVariant({
        id: 'package-400',
        serving_size: 1,
        serving_unit: 'package',
        calories: 200,
      }),
      serving_description: '1 package (400 g)',
    };

    expect(groupEquivalentVariants([package200, package400])).toHaveLength(2);
  });

  test.each([
    ['matches the 200 g variant', 100],
    ['matches neither metric variant', 50],
  ])(
    'keeps persisted metric packages visible when legacy nutrition %s',
    (_scenario, legacyCalories) => {
      const legacy = makeLocalVariant({
        id: 'legacy-package',
        serving_size: 1,
        serving_unit: 'package',
        calories: legacyCalories,
      });
      const package200 = makeLocalVariant({
        id: 'package-200',
        serving_size: 1,
        serving_unit: 'package (200 g)',
        calories: 100,
      });
      const package400 = makeLocalVariant({
        id: 'package-400',
        serving_size: 1,
        serving_unit: 'package (400 g)',
        calories: 200,
      });

      const groups = groupEquivalentVariants([legacy, package200, package400]);

      expect(groups.map((group) => group.base.id)).toEqual([
        'legacy-package',
        'package-200',
        'package-400',
      ]);
      expect(groups.every((group) => group.equivalents.length === 0)).toBe(
        true
      );
    }
  );

  test('promotes non-reference variant to base when 100g matches first', () => {
    const reference = makeLocalVariant({
      id: 'a',
      serving_size: 100,
      serving_unit: 'g',
      calories: 100,
    });
    const equivOne = makeLocalVariant({
      id: 'b',
      serving_size: 1,
      serving_unit: 'cup',
      calories: 100,
    });
    const equivTwo = makeLocalVariant({
      id: 'c',
      serving_size: 1,
      serving_unit: 'oz',
      calories: 100,
    });

    const groups = groupEquivalentVariants([reference, equivOne, equivTwo]);

    expect(groups).toHaveLength(1);
    // 'b' (cup) becomes base because reference (100g) is a reference serving
    expect(groups[0].base.id).toBe('b');
    expect(groups[0].equivalents.map((eq) => eq.id)).toEqual(['a', 'c']);
  });

  test('splits into separate groups when nutrition differs', () => {
    const groupA = makeLocalVariant({ id: 'a', calories: 100 });
    const groupB = makeLocalVariant({
      id: 'b',
      calories: 200,
      serving_unit: 'cup',
      serving_size: 1,
    });

    const groups = groupEquivalentVariants([groupA, groupB]);

    expect(groups).toHaveLength(2);
    expect(groups[0].base.id).toBe('a');
    expect(groups[1].base.id).toBe('b');
  });

  test('groups same-size/unit variants when nutrition differs by rounding', () => {
    const named = makeLocalVariant({
      id: 'named',
      serving_size: 150,
      serving_unit: 'g',
      serving_description: 'portion (150 g)',
      calories: 183,
      protein: 3.4,
      carbs: 41,
      fat: 0,
    });
    const metric = makeLocalVariant({
      id: 'metric',
      serving_size: 150,
      serving_unit: 'g',
      calories: 183,
      protein: 3.3,
      carbs: 41,
      fat: 0,
    });

    const groups = groupEquivalentVariants([named, metric]);

    expect(groups).toHaveLength(1);
    expect(groups[0].base.id).toBe('named');
    expect(groups[0].equivalents.map((eq) => eq.id)).toContain('metric');
  });
});

describe('diffSiblingRows', () => {
  test('filling an unknown nutrient with 0 is an update, not a no-op', () => {
    const current = makeLocalVariant({ id: 'a', added_sugars: null });
    const { updates } = diffSiblingRows(
      [current],
      [{ ...current, added_sugars: 0 }]
    );
    expect(updates.map((u) => u.id)).toEqual(['a']);
  });

  test('active-row-is-base — sibling edits classified correctly', () => {
    const base = makeLocalVariant({
      id: 'a',
      serving_unit: 'g',
      serving_size: 100,
      calories: 100,
    });
    const sibling = makeLocalVariant({
      id: 'b',
      serving_unit: 'cup',
      serving_size: 1,
      calories: 100,
    });
    const current = [base, sibling];

    const desired = [
      // Active is base, byte-equal — should NOT appear in updates
      { ...base },
      // Sibling — serving_size changed → update
      { ...sibling, serving_size: 2 },
      // New equivalent — create
      {
        food_id: 'food-1',
        serving_size: 1,
        serving_unit: 'oz',
        calories: 100,
        protein: 0.3,
        carbs: 14,
        fat: 0.2,
      },
    ];

    const { creates, updates, deletes } = diffSiblingRows(current, desired);

    expect(updates.map((u) => u.id)).toEqual(['b']);
    expect(updates[0].serving_size).toBe(2);
    expect(creates).toHaveLength(1);
    expect(creates[0].serving_unit).toBe('oz');
    expect(deletes).toEqual([]);
  });

  test('active-row-is-equivalent — base preserved as desired sibling, not deleted', () => {
    // Regression: active is "cup"; user keeps "g" (base) as an equivalent.
    const base = makeLocalVariant({
      id: 'a',
      serving_unit: 'g',
      serving_size: 100,
      calories: 100,
    });
    const cup = makeLocalVariant({
      id: 'b',
      serving_unit: 'cup',
      serving_size: 1,
      calories: 100,
    });
    const current = [base, cup];

    const desired = [
      // Active is cup
      { ...cup },
      // Base as a sibling — same id, byte-equal → no-op
      { ...base },
    ];

    const { creates, updates, deletes } = diffSiblingRows(current, desired);

    expect(creates).toEqual([]);
    expect(updates).toEqual([]);
    expect(deletes).toEqual([]);
  });

  test('byte-equal updates filtered out', () => {
    const variant = makeLocalVariant({
      id: 'a',
      calories: 100,
      protein: 10,
      custom_nutrients: { magnesium: 50 },
    });
    const { updates } = diffSiblingRows(
      [variant],
      [{ ...variant, custom_nutrients: { magnesium: 50 } }]
    );
    expect(updates).toEqual([]);
  });

  test('pure adds: every desired sibling without id is a create', () => {
    const current: typeof makeLocalVariant extends (...args: any[]) => infer R
      ? R[]
      : never = [];
    const { creates, updates, deletes } = diffSiblingRows(current, [
      {
        food_id: 'food-1',
        serving_size: 1,
        serving_unit: 'cup',
        calories: 100,
        protein: 0.3,
        carbs: 14,
        fat: 0.2,
      },
      {
        food_id: 'food-1',
        serving_size: 1,
        serving_unit: 'oz',
        calories: 100,
        protein: 0.3,
        carbs: 14,
        fat: 0.2,
      },
    ]);
    expect(creates).toHaveLength(2);
    expect(updates).toEqual([]);
    expect(deletes).toEqual([]);
  });

  test('pure deletes: current rows not in desired are deleted', () => {
    const a = makeLocalVariant({ id: 'a' });
    const b = makeLocalVariant({ id: 'b' });
    const { creates, updates, deletes } = diffSiblingRows([a, b], [{ ...a }]);
    expect(creates).toEqual([]);
    expect(updates).toEqual([]);
    expect(deletes).toEqual(['b']);
  });
});

describe('every saved unit is its own picker option', () => {
  const snowballs = [
    makeLocalVariant({
      id: 'g28',
      serving_size: 28,
      serving_unit: 'g',
      calories: 150,
    }),
    makeLocalVariant({
      id: 'serving',
      serving_size: 1,
      serving_unit: 'serving',
      calories: 150,
    }),
    makeLocalVariant({
      id: 'oz',
      serving_size: 1,
      serving_unit: 'oz',
      calories: 150,
    }),
    makeLocalVariant({
      id: 'piece',
      serving_size: 25,
      serving_unit: 'piece',
      calories: 150,
    }),
    makeLocalVariant({
      id: 'g100',
      serving_size: 100,
      serving_unit: 'g',
      calories: 536,
    }),
  ];

  test('lists the equivalents of a gram serving (#3868)', () => {
    expect(
      buildLocalVariantOptions(i18n.t, snowballs).map((o) => o.id)
    ).toEqual(['g28', 'serving', 'oz', 'piece', 'g100']);
  });

  test('keeps a selected equivalent instead of snapping to the main unit', () => {
    expect(resolveLocalPickerVariantId(snowballs, 'serving')).toBe('serving');
    expect(resolveLocalPickerVariantId(snowballs, 'piece')).toBe('piece');
  });

  test('converts the amount between equal units only', () => {
    const shown = (size: number, unit: string) => ({
      servingSize: size,
      servingUnit: unit,
    });
    expect(
      equivalentQuantityOnSwitch(snowballs, 'g28', 'piece', 56, shown(28, 'g'))
    ).toBe(50);
    expect(
      equivalentQuantityOnSwitch(
        snowballs,
        'g28',
        'serving',
        56,
        shown(28, 'g')
      )
    ).toBe(2);
    expect(
      equivalentQuantityOnSwitch(snowballs, 'g28', 'g100', 28, shown(28, 'g'))
    ).toBeUndefined();
    expect(
      equivalentQuantityOnSwitch(snowballs, undefined, 'oz', 1, shown(28, 'g'))
    ).toBeUndefined();
  });

  test('does not convert from a unit that is not the one shown', () => {
    // The adjust screen changed the shown unit to 1 kg; the saved row is 28 g.
    expect(
      equivalentQuantityOnSwitch(snowballs, 'g28', 'piece', 1, {
        servingSize: 1,
        servingUnit: 'kg',
      })
    ).toBeUndefined();
  });

  test('converts between a named portion and its gram weight', () => {
    const rows = [
      makeLocalVariant({
        id: 'portion',
        serving_size: 1,
        serving_unit: 'portion',
        calories: 180,
      }),
      makeLocalVariant({
        id: 'grams',
        serving_size: 150,
        serving_unit: 'g',
        calories: 180,
      }),
    ];
    expect(
      equivalentQuantityOnSwitch(rows, 'portion', 'grams', 2, {
        servingSize: 1,
        servingUnit: 'portion',
      })
    ).toBe(300);
  });
});

describe('formatConvertedQuantity', () => {
  test('keeps small amounts instead of rounding them to four decimals', () => {
    expect(formatConvertedQuantity(0.06 / 1000)).toBe('0.00006');
    expect(formatConvertedQuantity(0.0000004)).toBe('0.0000004');
  });

  test('keeps six significant digits and drops trailing zeros', () => {
    expect(formatConvertedQuantity(100 / 28.3495)).toBe('3.5274');
    expect(formatConvertedQuantity(2)).toBe('2');
    expect(formatConvertedQuantity(0.1 + 0.2)).toBe('0.3');
    expect(formatConvertedQuantity(1234567)).toBe('1234570');
  });

  test('never writes exponent notation and falls back to 0', () => {
    expect(formatConvertedQuantity(1e-9)).not.toMatch(/e/i);
    expect(formatConvertedQuantity(Number.NaN)).toBe('0');
  });
});
