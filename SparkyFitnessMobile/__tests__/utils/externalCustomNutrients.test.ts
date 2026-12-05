import { _transformNormalizedFood } from '../../src/services/api/externalFoodSearchApi';

import { externalFoodItemToFoodInfo } from '../../src/types/foodInfo';

import { barcodeResultToFoodInfo } from '../../src/utils/barcodeFoods';

import {
  buildExternalUnitVariants,
  buildCreateFoodVariantInput,
  externalVariantToUnitVariant,
} from '../../src/utils/foodDetails';

const reference = {
  serving_size: 100,
  serving_unit: 'g',
  serving_description: '100 g',
  calories: 571,
  protein: 17.9,
  carbs: 32.1,
  fat: 46.4,
  is_default: true,
  custom_nutrients: {
    Magnesium: 232.142857,
    'Vitamin E': 22.142857,
  },
};

const portion = {
  ...reference,
  serving_size: 28,
  serving_description: '28 g',
  calories: 160,
  protein: 5,
  carbs: 9,
  fat: 13,
  is_default: false,
  custom_nutrients: {
    Magnesium: 65,
    'Vitamin E': 6.2,
  },
};

const food = {
  name: 'Honey Roasted Almonds',
  brand: 'Blue Diamond',
  barcode: '0041570144107',
  provider_external_id: '0041570144107',
  provider_type: 'openfoodfacts',
  is_custom: false,
  default_variant: reference,
  variants: [reference, portion],
};

describe('External custom nutrients', () => {
  it('preserves custom nutrients in text search results', () => {
    const item = _transformNormalizedFood(food, 'openfoodfacts');

    expect(item.custom_nutrients).toEqual(reference.custom_nutrients);
  });

  it('preserves individual serving nutrient maps', () => {
    const item = _transformNormalizedFood(food, 'openfoodfacts');

    expect(item.variants?.[0].custom_nutrients).toEqual(
      reference.custom_nutrients
    );

    expect(item.variants?.[1].custom_nutrients).toEqual(
      portion.custom_nutrients
    );
  });

  it('preserves custom nutrients in food info', () => {
    const item = _transformNormalizedFood(food, 'openfoodfacts');
    const info = externalFoodItemToFoodInfo(item);

    expect(info.customNutrients).toEqual(reference.custom_nutrients);
  });

  it('preserves nutrients along the barcode serving path', () => {
    const info = barcodeResultToFoodInfo(
      { source: 'openfoodfacts', food },
      food.barcode
    );

    const variants = buildExternalUnitVariants(info.externalVariants);

    expect(variants[0].custom_nutrients).toEqual(reference.custom_nutrients);

    expect(variants[1].custom_nutrients).toEqual(portion.custom_nutrients);
  });

  it('preserves custom nutrients in serving creation payloads', () => {
    const variant = externalVariantToUnitVariant(portion);

    expect(buildCreateFoodVariantInput(variant).custom_nutrients).toEqual(
      portion.custom_nutrients
    );
  });

  it('preserves explicit zero values', () => {
    const variant = externalVariantToUnitVariant({
      ...portion,
      custom_nutrients: { Magnesium: 0 },
    });

    expect(variant.custom_nutrients).toEqual({ Magnesium: 0 });
  });

  it('does not invent missing nutrient values', () => {
    const variant = externalVariantToUnitVariant({
      ...portion,
      custom_nutrients: undefined,
    });

    expect(variant.custom_nutrients).toBeUndefined();
  });

  it('preserves very small nutrient values without rounding', () => {
    const variant = externalVariantToUnitVariant({
      ...portion,
      custom_nutrients: { Selenium: 0.000042 },
    });

    expect(variant.custom_nutrients?.Selenium).toBe(0.000042);
  });
});
