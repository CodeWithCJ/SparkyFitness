import i18n from '../../src/localization/i18n';
import { barcodeResultToFoodInfo } from '../../src/utils/barcodeFoods';
import {
  buildExternalVariantOptions,
  buildLocalVariantOptions,
  resolveLocalPickerVariantId,
} from '../../src/utils/foodDetails';
import { persistExternalVariants } from '../../src/utils/persistExternalVariants';
import {
  createFoodVariant,
  fetchFoodVariants,
} from '../../src/services/api/foodsApi';
import type { BarcodeLookupResult } from '../../src/services/api/externalFoodSearchApi';
import type { FoodVariantDetail } from '../../src/types/foods';

jest.mock('../../src/services/api/foodsApi', () => ({
  createFoodVariant: jest.fn(),
  fetchFoodVariants: jest.fn(),
}));

const food: NonNullable<BarcodeLookupResult['food']> = {
  name: 'Milk',
  brand: 'Example',
  is_custom: false,
  provider_type: 'openfoodfacts',
  provider_external_id: 'remote-2',
  image_url: 'https://example.com/milk.jpg',
  images: ['/uploads/milk.jpg'],
  default_variant: {
    serving_size: 100,
    serving_unit: 'ml',
    calories: 50,
    protein: 3,
    carbs: 5,
    fat: 2,
    is_default: true,
  },
  variants: [
    {
      serving_size: 250,
      serving_unit: 'ml',
      serving_description: 'Glass (250 ml)',
      calories: 125,
      protein: 7.5,
      carbs: 12.5,
      fat: 5,
      is_default: false,
    },
  ],
};

describe('barcodeResultToFoodInfo', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    { unit: 'g', savedUnit: 'portion' },
    { unit: 'ml', savedUnit: 'portion' },
    { unit: 'g', savedUnit: 'portion (100 g)' },
    { unit: 'ml', savedUnit: 'portion (100 ml)' },
  ])(
    'keeps YAZIO $unit entry after barcode lookup and saving with $savedUnit',
    async ({ unit, savedUnit }) => {
      const nutrition = { calories: 24, protein: 1, carbs: 2, fat: 1 };
      const reference = {
        ...nutrition,
        serving_size: 100,
        serving_unit: unit,
        is_default: true,
      };
      const yazioFood: NonNullable<BarcodeLookupResult['food']> = {
        ...food,
        provider_type: 'yazio',
        provider_external_id: 'yazio-almond-milk',
        default_variant: reference,
        variants: [
          reference,
          {
            ...nutrition,
            serving_size: 1,
            serving_unit: 'portion',
            serving_description: `1 portion (100 ${unit})`,
            is_default: false,
          },
        ],
      };
      const result = barcodeResultToFoodInfo(
        { source: 'yazio', food: yazioFood },
        '1234567890123'
      );
      const options = buildExternalVariantOptions(
        i18n.t,
        result.externalVariants
      );
      expect(result).toMatchObject({
        source: 'external',
        provider_type: 'yazio',
        provider_external_id: 'yazio-almond-milk',
      });
      expect(options).toHaveLength(2);
      expect(options).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ servingSize: 1, servingUnit: 'portion' }),
          expect.objectContaining({ servingSize: 100, servingUnit: unit }),
        ])
      );

      const savedVariants: FoodVariantDetail[] = [
        {
          ...nutrition,
          id: 'saved-portion',
          food_id: 'saved-food',
          serving_size: 1,
          serving_unit: savedUnit,
        },
      ];
      jest.mocked(fetchFoodVariants).mockResolvedValue(savedVariants);
      jest.mocked(createFoodVariant).mockImplementation(async (payload) => {
        const variant = { ...payload, id: 'saved-reference' };
        savedVariants.push(variant);
        return variant;
      });
      const savedFood = {
        id: 'saved-food',
        default_variant: savedVariants[0],
      };
      await persistExternalVariants(savedFood, result.externalVariants);

      expect(buildLocalVariantOptions(i18n.t, savedVariants)).toHaveLength(2);
      expect(buildLocalVariantOptions(i18n.t, savedVariants)).toContainEqual(
        expect.objectContaining({
          id: 'saved-reference',
          servingSize: 100,
          servingUnit: unit,
          calories: 24,
          label: `100 ${unit} (24 kcal)`,
        })
      );
      expect(
        resolveLocalPickerVariantId(savedVariants, 'saved-reference')
      ).toBe('saved-reference');
      await persistExternalVariants(savedFood, result.externalVariants);
      expect(createFoodVariant).toHaveBeenCalledTimes(1);
    }
  );

  it('keeps exact external identity, photos and all portions on a source switch', () => {
    const result = barcodeResultToFoodInfo(
      { source: 'openfoodfacts', food },
      '1234567890123'
    );
    expect(result).toMatchObject({
      id: 'remote-2',
      source: 'external',
      provider_external_id: 'remote-2',
      provider_type: 'openfoodfacts',
      barcode: '1234567890123',
      images: ['/uploads/milk.jpg'],
      image_url: 'https://example.com/milk.jpg',
    });
    expect(result.externalVariants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ serving_size: 250, serving_unit: 'ml' }),
      ])
    );
  });

  it('keeps saved-food and variant identities for a local alternative', () => {
    const result = barcodeResultToFoodInfo(
      {
        source: 'local',
        food: {
          ...food,
          id: 'saved-food',
          default_variant: { ...food.default_variant, id: 'saved-variant' },
        },
      },
      '1234567890123'
    );
    expect(result).toMatchObject({
      id: 'saved-food',
      variantId: 'saved-variant',
      source: 'local',
    });
  });

  // #3402: the server's mapping of an Open Food Facts product whose serving is
  // "1 portion (100 g)": the 100 g default plus a 1 serving variant with the
  // same values and no description.
  it('labels an Open Food Facts portion with its weight', () => {
    const portion = { calories: 125, protein: 9.5, carbs: 6.9, fat: 7 };
    const meatballs: NonNullable<BarcodeLookupResult['food']> = {
      name: 'Meatballs In Tomato Sauce',
      brand: 'Cook',
      is_custom: false,
      provider_type: 'openfoodfacts',
      provider_external_id: '5056517325056',
      default_variant: {
        ...portion,
        serving_size: 100,
        serving_unit: 'g',
        is_default: true,
      },
      variants: [
        { ...portion, serving_size: 100, serving_unit: 'g', is_default: true },
        {
          ...portion,
          serving_size: 1,
          serving_unit: 'serving',
          is_default: false,
        },
      ],
    };

    const result = barcodeResultToFoodInfo(
      { source: 'openfoodfacts', food: meatballs },
      '5056517325056'
    );
    const options = buildExternalVariantOptions(
      i18n.t,
      result.externalVariants
    );

    expect(result).toMatchObject({ servingSize: 1, servingUnit: 'serving' });
    expect(options).toHaveLength(2);
    expect(options[0]).toMatchObject({
      label: '1 serving (100 g) (125 kcal)',
      quantityUnitLabel: 'serving (100 g)',
    });
    expect(options[1]).toMatchObject({
      label: '100 g (125 kcal)',
      servingSize: 100,
      servingUnit: 'g',
    });
  });
});
