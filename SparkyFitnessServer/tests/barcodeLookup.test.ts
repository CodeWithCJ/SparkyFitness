import { vi, beforeEach, describe, expect, it } from 'vitest';
import { computeFoodHealthScore } from '@workspace/shared';
import foodRepository from '../models/foodRepository.js';
import {
  searchOpenFoodFactsByBarcodeFields,
  mapOpenFoodFactsProduct,
} from '../integrations/openfoodfacts/openFoodFactsService.js';
import {
  searchUsdaFoodsByBarcode,
  mapUsdaBarcodeProduct,
} from '../integrations/usda/usdaService.js';
import externalProviderService from '../services/externalProviderService.js';
import preferenceService from '../services/preferenceService.js';
import { searchFatSecretByBarcode } from '../integrations/fatsecret/fatsecretService.js';
import { lookupBarcode } from '../services/foodCoreService.js';
import { normalizeBarcode } from '../utils/foodUtils.js';

// provider_nutrients / provider_nutrient_units are the provider's full field
// dump + units surfaced for the alias viewer (covered by
// customNutrientMatching.test.ts). Drop them here so these exact-shape mapping
// assertions stay focused on the standard fields.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function stripProviderNutrients<T>(food: any): T {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const strip = (v: any) => {
    if (!v) return;
    delete v.provider_nutrients;
    delete v.provider_nutrient_units;
    delete v.provider_nutrient_standard;
  };
  strip(food?.default_variant);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (Array.isArray(food?.variants)) food.variants.forEach(strip);
  return food;
}

vi.mock('../models/foodRepository.js');
vi.mock('../services/externalProviderService.js');
vi.mock('../services/preferenceService.js');
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

// Manuelle Mocks für Integrationen mit Named & Default Exports
vi.mock(
  '../integrations/openfoodfacts/openFoodFactsService.js',
  async (importOriginal) => {
    const actual = await importOriginal();
    const mockSearch = vi.fn();
    return {
      // @ts-expect-error TS(2698): Spread types may only be created from object types... Remove this comment to see the full error message
      ...actual,
      searchOpenFoodFactsByBarcodeFields: mockSearch, // Für Named Import im Test
      default: {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        ...actual.default,
        searchOpenFoodFactsByBarcodeFields: mockSearch, // Für Default Import im Service
      },
    };
  }
);

vi.mock('../integrations/usda/usdaService.js', async (importOriginal) => {
  const actual = await importOriginal();
  const mockSearch = vi.fn();
  return {
    // @ts-expect-error TS(2698): Spread types may only be created from object types... Remove this comment to see the full error message
    ...actual,
    searchUsdaFoodsByBarcode: mockSearch, // Für Named Import im Test
    default: {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      ...actual.default,
      searchUsdaFoodsByBarcode: mockSearch, // Für Default Import im Service
    },
  };
});

vi.mock(
  '../integrations/fatsecret/fatsecretService.js',
  async (importOriginal) => {
    const actual = await importOriginal();
    const mockSearch = vi.fn();
    return {
      // @ts-expect-error TS(2698): Spread types may only be created from object types... Remove this comment to see the full error message
      ...actual,
      searchFatSecretByBarcode: mockSearch, // Für Named Import im Test
      default: {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        ...actual.default,
        searchFatSecretByBarcode: mockSearch, // Für Default Import im Service
      },
    };
  }
);

vi.mock('../integrations/yazio/yazioService.js', async (importOriginal) => {
  const actual = await importOriginal();
  const mockSearch = vi.fn();
  return {
    // @ts-expect-error TS(2698): Spread types may only be created from object types... Remove this comment to see the full error message
    ...actual,
    searchYazioByBarcode: mockSearch,
    default: {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      ...actual.default,
      searchYazioByBarcode: mockSearch,
    },
  };
});
describe('normalizeBarcode', () => {
  it('should pad a 12-digit UPC-A to 13-digit EAN-13', () => {
    expect(normalizeBarcode('094395000172')).toBe('0094395000172');
  });
  it('should leave a 13-digit EAN-13 unchanged', () => {
    expect(normalizeBarcode('0094395000172')).toBe('0094395000172');
  });
  it('should leave an 8-digit EAN-8 unchanged', () => {
    expect(normalizeBarcode('12345678')).toBe('12345678');
  });
  it('should pass through null', () => {
    expect(normalizeBarcode(null)).toBe(null);
  });
  it('should pass through undefined', () => {
    expect(normalizeBarcode(undefined)).toBe(undefined);
  });
  it('should pass through non-string values', () => {
    expect(normalizeBarcode(123456789012)).toBe(123456789012);
  });
});
const TEST_USER_ID = 'user-123';
const TEST_PROVIDER_ID = 'provider-usda-001';
const makeUsdaFood = (overrides = {}) => ({
  fdcId: 2345678,
  description: 'CHOCOLATE HAZELNUT SPREAD',
  brandName: 'NUTELLA',
  brandOwner: 'Ferrero',
  gtinUpc: '3017620422003',
  servingSize: 37,
  foodNutrients: [
    { nutrientId: 1008, value: 539 },
    { nutrientId: 1003, value: 6.3 },
    { nutrientId: 1005, value: 57.5 },
    { nutrientId: 1004, value: 30.9 },
    { nutrientId: 1258, value: 10.6 },
    { nutrientId: 1257, value: 0 },
    { nutrientId: 1253, value: 5 },
    { nutrientId: 1093, value: 41 },
    { nutrientId: 1092, value: 200 },
    { nutrientId: 1079, value: 3.4 },
    { nutrientId: 2000, value: 56.3 },
    { nutrientId: 1087, value: 120 },
    { nutrientId: 1089, value: 2.3 },
  ],
  ...overrides,
});
const makeUsdaProvider = (overrides = {}) => ({
  id: TEST_PROVIDER_ID,
  provider_type: 'usda',
  app_key: 'test-usda-api-key',
  is_active: true,
  ...overrides,
});
const TEST_FATSECRET_PROVIDER_ID = 'provider-fatsecret-001';
const makeFatSecretProvider = (overrides = {}) => ({
  id: TEST_FATSECRET_PROVIDER_ID,
  provider_type: 'fatsecret',
  app_id: 'test-fatsecret-app-id',
  app_key: 'test-fatsecret-app-key',
  is_active: true,
  ...overrides,
});
// Mimics the error thrown by assertNoFatSecretApiError for the IP-restriction
// (code 21) misconfiguration: an HTTP-status-bearing error.
const makeFatSecretIpError = () =>
  Object.assign(
    new Error('FatSecret API error (code 21): Invalid IP address detected'),
    { status: 502, statusCode: 502, fatSecretErrorCode: 21 }
  );
const makeLocalFood = (overrides = {}) => ({
  id: 'food-abc-123',
  name: 'Peanut Butter',
  brand: 'Jif',
  is_custom: false,
  user_id: TEST_USER_ID,
  provider_external_id: '012345678901',
  provider_type: 'openfoodfacts',
  default_variant: {
    id: 'variant-xyz',
    serving_size: 100,
    serving_unit: 'g',
    calories: 588,
    protein: 25.1,
    carbs: 20,
    fat: 50,
    is_default: true,
  },
  ...overrides,
});
const makeOffResponse = (overrides = {}) => ({
  status: 1,
  product: {
    product_name: 'Nutella',
    brands: 'Ferrero, Imported',
    code: '3017620422003',
    serving_quantity: 37,
    nutriments: {
      'energy-kcal_100g': 539,
      proteins_100g: 6.3,
      carbohydrates_100g: 57.5,
      fat_100g: 30.9,
      'saturated-fat_100g': 10.6,
      sodium_100g: 0.041,
      fiber_100g: 3.4,
      sugars_100g: 56.3,
    },
    // @ts-expect-error TS(2339): Property 'product' does not exist on type '{}'.
    ...overrides.product,
  },
  ...overrides,
});
describe('mapOpenFoodFactsProduct', () => {
  it('should map a full OFF product to the local food schema', () => {
    const offProduct = makeOffResponse().product;
    const result = stripProviderNutrients(mapOpenFoodFactsProduct(offProduct));
    // serving_quantity=37, scale=0.37, all per-100g values scaled to per-serving
    expect(result).toEqual({
      name: 'Nutella',
      brand: 'Ferrero',
      provider_nutriscore_grade: null,
      barcode: '3017620422003',
      provider_external_id: '3017620422003',
      provider_type: 'openfoodfacts',
      is_custom: false,
      // No image fields on the fixture product, so nothing to hotlink.
      image_url: null,
      default_variant: {
        serving_size: 37,
        serving_unit: 'g',
        calories: 199,
        protein: 2.3,
        carbs: 21.3,
        fat: 11.4,
        saturated_fat: 3.9,
        sodium: 15,
        dietary_fiber: 1.3,
        sugars: 20.8,
        polyunsaturated_fat: 0,
        monounsaturated_fat: 0,
        trans_fat: 0,
        cholesterol: 0,
        potassium: 0,
        vitamin_a: 0,
        vitamin_c: 0,
        calcium: 0,
        iron: 0,
        caffeine_mg: 0,
        water_ml: 0,
        abv_percent: undefined,
        alcohol_g: 0,
        is_default: true,
        allergens: null,
        traces: null,
      },
    });
  });
  it('maps the added-sugars nutriment per serving, and leaves it unknown when absent', () => {
    const product = (nutriments: Record<string, number>) => ({
      product_name: 'Cola',
      code: '444',
      serving_quantity: 330,
      nutriments: { 'energy-kcal_100g': 42, ...nutriments },
    });
    expect(
      mapOpenFoodFactsProduct(product({ 'added-sugars_100g': 10.6 }))
        .default_variant.added_sugars
    ).toBeCloseTo(35, 0);
    expect(
      mapOpenFoodFactsProduct(product({})).default_variant.added_sugars
    ).toBeUndefined();
  });
  it('derives the Nutri-Score category from the OFF category tags', () => {
    const category = (categories_tags: string[]) =>
      mapOpenFoodFactsProduct({
        product_name: 'X',
        code: '555',
        categories_tags,
        nutriments: { 'energy-kcal_100g': 50 },
      }).nutri_score_category;
    expect(category(['en:beverages', 'en:sodas'])).toBe('beverage');
    expect(category(['en:fats', 'en:vegetable-oils'])).toBe('fat_oil_nut');
    expect(category(['en:dairies', 'en:cheeses', 'en:goat-cheeses'])).toBe(
      'cheese'
    );
    expect(category(['en:cheeses', 'fr:fromages-blancs'])).toBeUndefined();
    expect(category(['en:meats', 'en:beef', 'en:beef-steaks'])).toBe(
      'red_meat'
    );
    expect(category(['en:meats', 'en:poultries'])).toBeUndefined();
    expect(category(['en:snacks'])).toBeUndefined();
  });
  it('scores nuts with the fats, oils, nuts and seeds table without a provider grade', () => {
    const almonds = mapOpenFoodFactsProduct({
      product_name: 'Almonds',
      code: '556',
      categories_tags: ['en:plant-based-foods', 'en:nuts', 'en:almonds'],
      nutriments: {
        'energy-kcal_100g': 579,
        fat_100g: 49.9,
        'saturated-fat_100g': 3.8,
        sugars_100g: 4.4,
        sodium_100g: 0.001,
        fiber_100g: 12.5,
        proteins_100g: 21.2,
      },
    });
    expect(almonds.nutri_score_category).toBe('fat_oil_nut');
    const withCategory = computeFoodHealthScore(almonds).nutri_score;
    const asGeneral = computeFoodHealthScore({
      ...almonds,
      nutri_score_category: 'general',
    }).nutri_score;
    expect(withCategory).toMatchObject({ source: 'computed' });
    expect(withCategory?.score).not.toBe(asGeneral?.score);
  });
  it('should convert sodium from grams to milligrams', () => {
    const product = {
      product_name: 'Salty Snack',
      code: '111',
      nutriments: {
        'energy-kcal_100g': 100,
        sodium_100g: 1.5,
      },
    };
    const result = mapOpenFoodFactsProduct(product);
    expect(result.default_variant.sodium).toBe(1500);
  });
  it('should default missing nutriments to 0', () => {
    const product = {
      product_name: 'Bare Minimum',
      code: '222',
      nutriments: {
        'energy-kcal_100g': 50,
      },
    };
    const result = mapOpenFoodFactsProduct(product);
    expect(result.default_variant.protein).toBe(0);
    expect(result.default_variant.carbs).toBe(0);
    expect(result.default_variant.fat).toBe(0);
    expect(result.default_variant.dietary_fiber).toBe(0);
  });
  it('leaves missing Nutri-Score inputs unknown and keeps declared zeros', () => {
    const missing = mapOpenFoodFactsProduct({
      product_name: 'Bare Minimum',
      code: '222',
      nutriments: { 'energy-kcal_100g': 50 },
    }).default_variant;
    expect(missing.saturated_fat).toBeUndefined();
    expect(missing.sodium).toBeUndefined();
    expect(missing.sugars).toBeUndefined();

    const zeros = mapOpenFoodFactsProduct({
      product_name: 'Water',
      code: '223',
      nutriments: {
        'energy-kcal_100g': 0,
        'saturated-fat_100g': 0,
        sodium_100g: 0,
        sugars_100g: 0,
      },
    }).default_variant;
    expect(zeros.saturated_fat).toBe(0);
    expect(zeros.sodium).toBe(0);
    expect(zeros.sugars).toBe(0);
  });
  it('should handle missing nutriments object entirely', () => {
    const product = {
      product_name: 'No Nutriments',
      code: '333',
    };
    const result = mapOpenFoodFactsProduct(product);
    expect(result.default_variant.calories).toBe(0);
    expect(result.default_variant.protein).toBe(0);
  });
  it('should extract only the first brand from comma-separated list', () => {
    const product = {
      product_name: 'Multi Brand',
      brands: '  Brand A , Brand B , Brand C ',
      code: '444',
      nutriments: { 'energy-kcal_100g': 100 },
    };
    const result = mapOpenFoodFactsProduct(product);
    expect(result.brand).toBe('Brand A');
  });
  it('should default brand to empty string when brands is missing', () => {
    const product = {
      product_name: 'No Brand',
      code: '555',
      nutriments: { 'energy-kcal_100g': 100 },
    };
    const result = mapOpenFoodFactsProduct(product);
    expect(result.brand).toBe('');
  });
  it('should fall back to serving_size 100 when serving_quantity is missing', () => {
    const product = {
      product_name: 'Test',
      code: '666',
      nutriments: { 'energy-kcal_100g': 100 },
    };
    const result = mapOpenFoodFactsProduct(product);
    expect(result.default_variant.serving_size).toBe(100);
    expect(result.default_variant.serving_unit).toBe('g');
  });
  it('should round macros to one decimal place and calories to integer', () => {
    const product = {
      product_name: 'Rounding Test',
      code: '777',
      nutriments: {
        'energy-kcal_100g': 538.6,
        proteins_100g: 6.349,
        fat_100g: 6.351,
        carbohydrates_100g: 10.05,
      },
    };
    const result = mapOpenFoodFactsProduct(product);
    expect(result.default_variant.calories).toBe(539);
    expect(result.default_variant.protein).toBe(6.3);
    expect(result.default_variant.fat).toBe(6.4);
    expect(result.default_variant.carbs).toBe(10.1);
  });
  it('should fall back to 100g when serving_quantity is 0', () => {
    const product = {
      product_name: 'Zero Serving',
      code: '888',
      serving_quantity: 0,
      nutriments: { 'energy-kcal_100g': 200 },
    };
    const result = mapOpenFoodFactsProduct(product);
    expect(result.default_variant.serving_size).toBe(100);
    expect(result.default_variant.calories).toBe(200);
  });
  it('should fall back to 100g when serving_quantity is negative', () => {
    const product = {
      product_name: 'Negative Serving',
      code: '999',
      serving_quantity: -10,
      nutriments: { 'energy-kcal_100g': 200 },
    };
    const result = mapOpenFoodFactsProduct(product);
    expect(result.default_variant.serving_size).toBe(100);
    expect(result.default_variant.calories).toBe(200);
  });
  it('should normalize a 12-digit barcode to 13 digits', () => {
    const product = {
      product_name: 'UPC Product',
      code: '094395000172',
      nutriments: { 'energy-kcal_100g': 100 },
    };
    const result = mapOpenFoodFactsProduct(product);
    expect(result.barcode).toBe('0094395000172');
    expect(result.provider_external_id).toBe('094395000172');
  });
  it('should scale nutrient values to the serving size', () => {
    const product = {
      product_name: 'Scaled Product',
      code: '1010',
      serving_quantity: 50,
      nutriments: {
        'energy-kcal_100g': 400,
        proteins_100g: 20,
        fat_100g: 10,
      },
    };
    const result = mapOpenFoodFactsProduct(product);
    expect(result.default_variant.serving_size).toBe(50);
    expect(result.default_variant.calories).toBe(200);
    expect(result.default_variant.protein).toBe(10);
    expect(result.default_variant.fat).toBe(5);
  });
});
describe('mapUsdaBarcodeProduct', () => {
  it('should map a full USDA branded food to the local food schema', () => {
    const usdaFood = makeUsdaFood();
    const result = stripProviderNutrients(mapUsdaBarcodeProduct(usdaFood));
    // servingSize=37, scale=0.37, all per-100g values scaled to per-serving
    expect(result).toEqual({
      name: 'CHOCOLATE HAZELNUT SPREAD',
      brand: 'NUTELLA',
      barcode: '3017620422003',
      provider_external_id: '2345678',
      provider_type: 'usda',
      is_custom: false,
      has_core_nutrition: true,
      has_calories: true,
      default_variant: {
        serving_size: 37,
        serving_unit: 'g',
        calories: 199,
        protein: 2.3,
        carbs: 21.3,
        fat: 11.4,
        saturated_fat: 3.9,
        trans_fat: 0,
        cholesterol: 2,
        sodium: 15,
        potassium: 74,
        dietary_fiber: 1.3,
        sugars: 20.8,
        calcium: 44,
        iron: 0.9,
        caffeine_mg: 0,
        water_ml: 0,
        alcohol_g: 0,
        added_sugars: null,
        polyunsaturated_fat: 0,
        monounsaturated_fat: 0,
        vitamin_a: 0,
        vitamin_c: 0,
        is_default: true,
      },
      variants: [
        {
          serving_size: 37,
          serving_unit: 'g',
          calories: 199,
          protein: 2.3,
          carbs: 21.3,
          fat: 11.4,
          saturated_fat: 3.9,
          trans_fat: 0,
          cholesterol: 2,
          sodium: 15,
          potassium: 74,
          dietary_fiber: 1.3,
          sugars: 20.8,
          calcium: 44,
          iron: 0.9,
          caffeine_mg: 0,
          water_ml: 0,
          alcohol_g: 0,
          added_sugars: null,
          polyunsaturated_fat: 0,
          monounsaturated_fat: 0,
          vitamin_a: 0,
          vitamin_c: 0,
          is_default: true,
        },
        {
          serving_size: 100,
          serving_unit: 'g',
          calories: 539,
          protein: 6.3,
          carbs: 57.5,
          fat: 30.9,
          saturated_fat: 10.6,
          trans_fat: 0,
          cholesterol: 5,
          sodium: 41,
          potassium: 200,
          dietary_fiber: 3.4,
          sugars: 56.3,
          calcium: 120,
          iron: 2.3,
          caffeine_mg: 0,
          water_ml: 0,
          alcohol_g: 0,
          added_sugars: null,
          polyunsaturated_fat: 0,
          monounsaturated_fat: 0,
          vitamin_a: 0,
          vitamin_c: 0,
          is_default: false,
        },
      ],
    });
  });

  it('should map multiple variants from householdServingFullText', () => {
    const usdaFood = makeUsdaFood({
      servingSize: 30,
      servingSizeUnit: 'g',
      householdServingFullText: '2 tbsp',
      foodNutrients: [{ nutrientId: 1008, value: 500 }],
    });
    const result = mapUsdaBarcodeProduct(usdaFood);

    expect(result.variants).toHaveLength(3);

    expect(result.variants[0]).toMatchObject({
      serving_size: 30,
      serving_unit: 'g',
      calories: 150,
      is_default: true,
    });

    expect(result.variants[1]).toMatchObject({
      serving_size: 100,
      serving_unit: 'g',
      calories: 500,
      is_default: false,
    });

    expect(result.variants[2]).toMatchObject({
      serving_size: 2,
      serving_unit: 'tbsp',
      calories: 150,
      is_default: false,
    });
  });

  it('should map multiple variants from foodPortions', () => {
    const usdaFood = makeUsdaFood({
      servingSize: 0,
      servingSizeUnit: undefined,
      foodNutrients: [{ nutrientId: 1008, value: 900 }],
      foodPortions: [
        {
          amount: 1,
          measureUnit: { name: 'undetermined' },
          modifier: '10205',
          portionDescription: '1 cup',
          gramWeight: 218,
        },
        {
          amount: 1,
          measureUnit: { name: 'quantity not specified' },
          modifier: 'tbsp',
          portionDescription: '1 tbsp',
          gramWeight: 14,
        },
      ],
    });
    const result = mapUsdaBarcodeProduct(usdaFood);

    expect(result.variants).toHaveLength(3);

    expect(result.variants[0]).toMatchObject({
      serving_size: 100,
      serving_unit: 'g',
      calories: 900,
      is_default: true,
    });

    expect(result.variants[1]).toMatchObject({
      serving_size: 1,
      serving_unit: 'cup',
      calories: 1962,
      is_default: false,
    });

    expect(result.variants[2]).toMatchObject({
      serving_size: 1,
      serving_unit: 'tbsp',
      calories: 126,
      is_default: false,
    });
  });
  it('should correctly parse mixed portion descriptions (e.g. "30g or 1 piece") and map to the count and unit instead of the gram count as amount', () => {
    const usdaFood = makeUsdaFood({
      servingSize: 30,
      servingSizeUnit: 'g',
      foodNutrients: [{ nutrientId: 1008, value: 500 }],
      foodPortions: [
        {
          amount: 30,
          measureUnit: { name: 'piece' },
          portionDescription: '30g or 1 piece',
          gramWeight: 30,
        },
      ],
    });
    const result = mapUsdaBarcodeProduct(usdaFood);

    expect(result.variants).toHaveLength(3);

    expect(result.variants[2]).toMatchObject({
      serving_size: 1,
      serving_unit: 'piece',
      calories: 150,
      is_default: false,
    });
  });

  it('should correctly parse mixed householdServingFullText descriptions (e.g. "30 g or 1 piece")', () => {
    const usdaFood = makeUsdaFood({
      servingSize: 30,
      servingSizeUnit: 'g',
      householdServingFullText: '30 g or 1 piece',
      foodNutrients: [{ nutrientId: 1008, value: 500 }],
    });
    const result = mapUsdaBarcodeProduct(usdaFood);

    expect(result.variants).toHaveLength(3);

    expect(result.variants[2]).toMatchObject({
      serving_size: 1,
      serving_unit: 'piece',
      calories: 150,
      is_default: false,
    });
  });
  it('should default missing nutrients to 0, except Nutri-Score inputs which stay unknown', () => {
    const usdaFood = makeUsdaFood({
      foodNutrients: [{ nutrientId: 1008, value: 100 }],
    });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.default_variant.protein).toBe(0);
    expect(result.default_variant.carbs).toBe(0);
    expect(result.default_variant.fat).toBe(0);
    expect(result.default_variant.sodium).toBeNull();
    expect(result.default_variant.saturated_fat).toBeNull();
    expect(result.default_variant.sugars).toBeNull();
    expect(result.default_variant.cholesterol).toBe(0);
    expect(result.default_variant.calcium).toBe(0);
    expect(result.default_variant.iron).toBe(0);
  });
  it('should round calories to integer and macros to one decimal', () => {
    const usdaFood = makeUsdaFood({
      servingSize: 100,
      foodNutrients: [
        { nutrientId: 1008, value: 538.6 },
        { nutrientId: 1003, value: 6.349 },
        { nutrientId: 1004, value: 6.351 },
        { nutrientId: 1005, value: 10.05 },
        { nutrientId: 1093, value: 41.7 },
      ],
    });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.default_variant.calories).toBe(539);
    expect(result.default_variant.protein).toBe(6.3);
    expect(result.default_variant.fat).toBe(6.4);
    expect(result.default_variant.carbs).toBe(10.1);
    expect(result.default_variant.sodium).toBe(42);
  });
  it('should use brandOwner when brandName is missing', () => {
    const usdaFood = makeUsdaFood({ brandName: undefined });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.brand).toBe('Ferrero');
  });
  it('should default brand to empty string when both are missing', () => {
    const usdaFood = makeUsdaFood({
      brandName: undefined,
      brandOwner: undefined,
    });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.brand).toBe('');
  });
  it('should handle missing foodNutrients array', () => {
    const usdaFood = makeUsdaFood({ foodNutrients: undefined });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.default_variant.calories).toBe(0);
    expect(result.default_variant.protein).toBe(0);
  });
  it('should convert fdcId to string for provider_external_id', () => {
    const usdaFood = makeUsdaFood({ fdcId: 9999999 });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.provider_external_id).toBe('9999999');
  });
  it('should fall back to 100g when servingSize is missing', () => {
    const usdaFood = makeUsdaFood({ servingSize: undefined });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.default_variant.serving_size).toBe(100);
  });
  it('should fall back to 100g when servingSize is 0', () => {
    const usdaFood = makeUsdaFood({ servingSize: 0 });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.default_variant.serving_size).toBe(100);
  });
  it('should scale nutrient values to the serving size', () => {
    const usdaFood = makeUsdaFood({
      servingSize: 50,
      foodNutrients: [
        { nutrientId: 1008, value: 400 },
        { nutrientId: 1003, value: 20 },
        { nutrientId: 1004, value: 10 },
      ],
    });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.default_variant.serving_size).toBe(50);
    expect(result.default_variant.calories).toBe(200);
    expect(result.default_variant.protein).toBe(10);
    expect(result.default_variant.fat).toBe(5);
  });
  it('should use servingSizeUnit when provided', () => {
    const usdaFood = makeUsdaFood({ servingSizeUnit: 'ml' });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.default_variant.serving_unit).toBe('ml');
  });
  it('should normalize non-standard servingSizeUnit values', () => {
    const usdaFood = makeUsdaFood({ servingSizeUnit: 'GRM' });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.default_variant.serving_unit).toBe('g');
  });
  it('should normalize a 12-digit gtinUpc to 13 digits', () => {
    const usdaFood = makeUsdaFood({ gtinUpc: '094395000172' });
    const result = mapUsdaBarcodeProduct(usdaFood);
    expect(result.barcode).toBe('0094395000172');
    expect(result.provider_external_id).toBe('2345678');
  });
});
describe('lookupBarcode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: no barcode provider preference
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    preferenceService.getUserPreferences.mockResolvedValue({
      default_barcode_provider_id: null,
    });
  });
  it('should return local food when found in DB', async () => {
    const localFood = makeLocalFood();
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(localFood);
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('012345678901', TEST_USER_ID);
    expect(result).toEqual({ source: 'local', food: localFood });
    expect(foodRepository.findFoodByBarcode).toHaveBeenCalledWith(
      '012345678901',
      TEST_USER_ID
    );
    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
  });
  it('should fall back to OpenFoodFacts when not found locally', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue(makeOffResponse());
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('3017620422003', TEST_USER_ID);
    expect(result.source).toBe('openfoodfacts');
    expect(result.food.name).toBe('Nutella');
    expect(result.food.brand).toBe('Ferrero');
    expect(result.food.barcode).toBe('3017620422003');
    expect(result.food.provider_type).toBe('openfoodfacts');
    expect(result.food.default_variant.calories).toBe(199);
  });
  it('should return not_found when OFF returns status 0', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue({ status: 0 });
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('0000000000000', TEST_USER_ID);
    expect(result).toEqual({ source: 'not_found', food: null });
  });
  it('should return not_found when OFF product has no product_name', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue({
      status: 1,
      product: {
        code: '111',
        nutriments: { 'energy-kcal_100g': 100 },
      },
    });
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('11111111', TEST_USER_ID);
    expect(result).toEqual({ source: 'not_found', food: null });
  });
  it('should accept OFF product with missing nutrient fields and default them to 0', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue({
      status: 1,
      product: {
        product_name: 'Missing Calories',
        code: '222',
        nutriments: { proteins_100g: 5 },
      },
    });
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('22222222', TEST_USER_ID);
    expect(result.source).toBe('openfoodfacts');
    expect(result.food.name).toBe('Missing Calories');
    expect(result.food.default_variant.calories).toBe(0);
    expect(result.food.default_variant.protein).toBe(5);
  });
  it('should degrade gracefully to not_found when OFF API throws', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockRejectedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockRejectedValue(
      new Error('Network timeout')
    );
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('99999999', TEST_USER_ID);
    expect(result).toEqual({ source: 'not_found', food: null });
  });
  it('should propagate errors from the local DB lookup', async () => {
    // @ts-expect-error TS(2339): Property 'mockRejectedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockRejectedValue(
      new Error('Database error')
    );
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    await expect(lookupBarcode('012345678901', TEST_USER_ID)).rejects.toThrow(
      'Database error'
    );
    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
  });
  it('should treat whitespace-only product_name as valid (truthy string)', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue({
      status: 1,
      product: {
        product_name: '   ',
        code: '88888888',
        nutriments: { 'energy-kcal_100g': 50 },
      },
    });
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('88888888', TEST_USER_ID);
    // Whitespace-only name passes the truthy check — documents current behavior
    expect(result.source).toBe('openfoodfacts');
    expect(result.food.name).toBe('   ');
  });
  it('should accept OFF product with energy-kcal_100g of 0', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue({
      status: 1,
      product: {
        product_name: 'Zero Cal Water',
        code: '77777777',
        nutriments: { 'energy-kcal_100g': 0 },
      },
    });
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('77777777', TEST_USER_ID);
    expect(result.source).toBe('openfoodfacts');
    expect(result.food.name).toBe('Zero Cal Water');
    expect(result.food.default_variant.calories).toBe(0);
  });
  // --- USDA provider path tests ---
  it('should look a store label code up locally only and never call a provider', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ...
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('X00157JH7R', TEST_USER_ID);
    expect(result).toEqual({ source: 'not_found', food: null });
    expect(foodRepository.findFoodByBarcode).toHaveBeenCalledWith(
      'X00157JH7R',
      TEST_USER_ID
    );
    expect(preferenceService.getUserPreferences).not.toHaveBeenCalled();
    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
    expect(searchUsdaFoodsByBarcode).not.toHaveBeenCalled();
  });
  it('should return a saved food for a store label code', async () => {
    const saved = {
      id: 'food-1',
      name: 'My label food',
      barcode: 'X00157JH7R',
    };
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ...
    foodRepository.findFoodByBarcode.mockResolvedValue(saved);
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('X00157JH7R', TEST_USER_ID);
    expect(result.source).toBe('local');
    expect(result.food).toBe(saved);
  });
  it("should pass the user's language preference to OpenFoodFacts", async () => {
    const barcode = '9876543210123';
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    preferenceService.getUserPreferences.mockResolvedValue({
      language: 'fr',
    });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue({
      status: 1,
      product: {
        product_name: 'Produit Français',
        code: barcode,
      },
    });
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode(barcode, TEST_USER_ID);
    expect(preferenceService.getUserPreferences).toHaveBeenCalledWith(
      TEST_USER_ID,
      TEST_USER_ID
    );
    expect(searchOpenFoodFactsByBarcodeFields).toHaveBeenCalledWith(
      barcode,
      undefined,
      'fr',
      undefined,
      undefined,
      'personal'
    );
    expect(result.source).toBe('openfoodfacts');
    expect(result.food.name).toBe('Produit Français');
  });
  it('should return USDA result when providerId is given and USDA matches', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeUsdaProvider()
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchUsdaFoodsByBarcode.mockResolvedValue({
      foods: [makeUsdaFood()],
    });
    const result = await lookupBarcode(
      '3017620422003',
      TEST_USER_ID,
      TEST_PROVIDER_ID
    );
    expect(result.source).toBe('usda');
    expect(result.food.name).toBe('CHOCOLATE HAZELNUT SPREAD');
    expect(result.food.provider_type).toBe('usda');
    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
  });
  it('should cascade to OFF when USDA returns no matching barcode', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeUsdaProvider()
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchUsdaFoodsByBarcode.mockResolvedValue({
      foods: [makeUsdaFood({ gtinUpc: '9999999999999' })],
    });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue(makeOffResponse());
    const result = await lookupBarcode(
      '3017620422003',
      TEST_USER_ID,
      TEST_PROVIDER_ID
    );
    expect(result.source).toBe('openfoodfacts');
    expect(result.food.name).toBe('Nutella');
  });
  it('should cascade to OFF when USDA throws an error', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeUsdaProvider()
    );
    // @ts-expect-error TS(2339): Property 'mockRejectedValue' does not exist on typ... Remove this comment to see the full error message
    searchUsdaFoodsByBarcode.mockRejectedValue(new Error('USDA API error'));
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue(makeOffResponse());
    const result = await lookupBarcode(
      '3017620422003',
      TEST_USER_ID,
      TEST_PROVIDER_ID
    );
    expect(result.source).toBe('openfoodfacts');
  });
  it('should cascade to OFF when provider resolution throws (Forbidden)', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockRejectedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockRejectedValue(
      new Error('Forbidden: You do not have permission')
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue(makeOffResponse());
    const result = await lookupBarcode(
      '3017620422003',
      TEST_USER_ID,
      TEST_PROVIDER_ID
    );
    expect(result.source).toBe('openfoodfacts');
    expect(searchUsdaFoodsByBarcode).not.toHaveBeenCalled();
  });
  it('should use default_barcode_provider_id from preferences when no providerId given', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    preferenceService.getUserPreferences.mockResolvedValue({
      default_barcode_provider_id: TEST_PROVIDER_ID,
    });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeUsdaProvider()
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchUsdaFoodsByBarcode.mockResolvedValue({
      foods: [makeUsdaFood()],
    });
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('3017620422003', TEST_USER_ID);
    expect(result.source).toBe('usda');
    expect(
      externalProviderService.getExternalDataProviderDetails
    ).toHaveBeenCalledWith(TEST_USER_ID, TEST_PROVIDER_ID);
  });
  it('resolves provider credentials against the authenticated actor, not the switched data-context user', async () => {
    // A delegate (ACTOR) switched into a family member's context (CONTEXT).
    const CONTEXT_USER = 'victim-context-1';
    const ACTOR_USER = 'delegate-actor-2';
    // @ts-expect-error TS(2339): mockResolvedValue not on mock type
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): mockResolvedValue not on mock type
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeUsdaProvider()
    );
    // @ts-expect-error TS(2339): mockResolvedValue not on mock type
    searchUsdaFoodsByBarcode.mockResolvedValue({ foods: [makeUsdaFood()] });

    const result = await lookupBarcode(
      '3017620422003',
      CONTEXT_USER,
      TEST_PROVIDER_ID,
      ACTOR_USER
    );

    expect(result.source).toBe('usda');
    // Provider secrets are decrypted for the actor — never the switched victim.
    expect(
      externalProviderService.getExternalDataProviderDetails
    ).toHaveBeenCalledWith(ACTOR_USER, TEST_PROVIDER_ID);
    // The local food library is still searched in the switched data context.
    expect(foodRepository.findFoodByBarcode).toHaveBeenCalledWith(
      '3017620422003',
      CONTEXT_USER
    );
  });
  it('should skip USDA when provider is inactive', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeUsdaProvider({ is_active: false })
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue(makeOffResponse());
    const result = await lookupBarcode(
      '3017620422003',
      TEST_USER_ID,
      TEST_PROVIDER_ID
    );
    expect(result.source).toBe('openfoodfacts');
    expect(searchUsdaFoodsByBarcode).not.toHaveBeenCalled();
  });
  it('should use OFF when no provider is configured (existing behavior)', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue(makeOffResponse());
    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('3017620422003', TEST_USER_ID);
    expect(result.source).toBe('openfoodfacts');
    expect(searchUsdaFoodsByBarcode).not.toHaveBeenCalled();
    expect(
      externalProviderService.getExternalDataProviderDetails
    ).not.toHaveBeenCalled();
  });
  it('should filter USDA results by exact barcode match', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeUsdaProvider()
    );
    // USDA returns multiple foods, only one matches the barcode
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchUsdaFoodsByBarcode.mockResolvedValue({
      foods: [
        makeUsdaFood({
          gtinUpc: '0000000000000',
          description: 'Wrong Product',
        }),
        makeUsdaFood({
          gtinUpc: '3017620422003',
          description: 'Correct Product',
        }),
      ],
    });
    const result = await lookupBarcode(
      '3017620422003',
      TEST_USER_ID,
      TEST_PROVIDER_ID
    );
    expect(result.source).toBe('usda');
    expect(result.food.name).toBe('Correct Product');
  });
  it('should match USDA result when request barcode is 12-digit UPC and USDA returns 12-digit gtinUpc', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeUsdaProvider()
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchUsdaFoodsByBarcode.mockResolvedValue({
      foods: [
        makeUsdaFood({ gtinUpc: '094395000172', description: 'Test Product' }),
      ],
    });
    const result = await lookupBarcode(
      '094395000172',
      TEST_USER_ID,
      TEST_PROVIDER_ID
    );
    expect(result.source).toBe('usda');
    expect(result.food.name).toBe('Test Product');
    // Stored barcode should be normalized to 13-digit EAN-13
    expect(result.food.barcode).toBe('0094395000172');
  });
  it('should retry USDA with 12-digit UPC when 13-digit EAN search finds no match', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeUsdaProvider()
    );
    // First call with "0094395000172" returns no matching barcode,
    // second call with "094395000172" returns the product
    searchUsdaFoodsByBarcode
      // @ts-expect-error TS(2339): Property 'mockResolvedValueOnce' does not exist on... Remove this comment to see the full error message
      .mockResolvedValueOnce({ foods: [] })
      .mockResolvedValueOnce({
        foods: [
          makeUsdaFood({
            gtinUpc: '094395000172',
            description: 'Cross Format Match',
          }),
        ],
      });
    const result = await lookupBarcode(
      '0094395000172',
      TEST_USER_ID,
      TEST_PROVIDER_ID
    );
    expect(result.source).toBe('usda');
    expect(result.food.name).toBe('Cross Format Match');
    expect(result.food.barcode).toBe('0094395000172');
    expect(searchUsdaFoodsByBarcode).toHaveBeenCalledTimes(2);
    expect(searchUsdaFoodsByBarcode).toHaveBeenNthCalledWith(
      1,
      '0094395000172',
      'test-usda-api-key'
    );
    expect(searchUsdaFoodsByBarcode).toHaveBeenNthCalledWith(
      2,
      '094395000172',
      'test-usda-api-key'
    );
  });

  it('passes the global scope when a public OFF provider is configured', async () => {
    const offProvider = {
      id: 'prov-off-1',
      provider_type: 'openfoodfacts',
      is_active: true,
      is_public: true,
    };
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      offProvider
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue(makeOffResponse());

    const result = await lookupBarcode(
      '3017620422003',
      TEST_USER_ID,
      'prov-off-1'
    );

    expect(result.source).toBe('openfoodfacts');
    expect(searchOpenFoodFactsByBarcodeFields).toHaveBeenCalledWith(
      '3017620422003',
      undefined,
      'en',
      TEST_USER_ID,
      'prov-off-1',
      'global'
    );
  });

  it('uses getActiveOpenFoodFactsProviderId in the OFF fallback branch', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getActiveOpenFoodFactsProviderId.mockResolvedValue(
      'prov-off-2'
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue(makeOffResponse());

    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    const result = await lookupBarcode('3017620422003', TEST_USER_ID);

    expect(result.source).toBe('openfoodfacts');
    expect(
      externalProviderService.getActiveOpenFoodFactsProviderId
    ).toHaveBeenCalledWith(TEST_USER_ID);
    expect(searchOpenFoodFactsByBarcodeFields).toHaveBeenCalledWith(
      '3017620422003',
      undefined,
      'en',
      TEST_USER_ID,
      'prov-off-2',
      'personal'
    );
  });

  it('OFF fallback omits user/providerId when no credentialed OFF provider exists', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getActiveOpenFoodFactsProviderId.mockResolvedValue(
      null
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue(makeOffResponse());

    // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
    await lookupBarcode('3017620422003', TEST_USER_ID);

    expect(searchOpenFoodFactsByBarcodeFields).toHaveBeenCalledWith(
      '3017620422003',
      undefined,
      'en',
      undefined,
      undefined,
      'personal'
    );
  });

  it('should not retry USDA when 13-digit EAN search finds a match on first try', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeUsdaProvider()
    );
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchUsdaFoodsByBarcode.mockResolvedValue({
      foods: [
        makeUsdaFood({ gtinUpc: '0094395000172', description: 'Direct Match' }),
      ],
    });
    const result = await lookupBarcode(
      '0094395000172',
      TEST_USER_ID,
      TEST_PROVIDER_ID
    );
    expect(result.source).toBe('usda');
    expect(result.food.name).toBe('Direct Match');
    expect(searchUsdaFoodsByBarcode).toHaveBeenCalledTimes(1);
  });

  it('surfaces a FatSecret misconfiguration instead of not_found when no provider succeeds', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    preferenceService.getUserPreferences.mockResolvedValue({
      default_barcode_provider_id: TEST_FATSECRET_PROVIDER_ID,
      // Disable the OFF fallback so FatSecret is the only provider tried
      barcode_fallback_open_food_facts: false,
    });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeFatSecretProvider()
    );
    // @ts-expect-error TS(2339): Property 'mockRejectedValue' does not exist on typ... Remove this comment to see the full error message
    searchFatSecretByBarcode.mockRejectedValue(makeFatSecretIpError());
    const promise = lookupBarcode(
      '3017620422003',
      TEST_USER_ID,
      TEST_FATSECRET_PROVIDER_ID
    );
    await expect(promise).rejects.toThrow('Invalid IP address detected');
    await expect(promise).rejects.toMatchObject({ statusCode: 502 });
  });

  it('still returns a fallback result (hiding the FatSecret error) when OFF succeeds', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    preferenceService.getUserPreferences.mockResolvedValue({
      default_barcode_provider_id: TEST_FATSECRET_PROVIDER_ID,
    });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeFatSecretProvider()
    );
    // @ts-expect-error TS(2339): Property 'mockRejectedValue' does not exist on typ... Remove this comment to see the full error message
    searchFatSecretByBarcode.mockRejectedValue(makeFatSecretIpError());
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    searchOpenFoodFactsByBarcodeFields.mockResolvedValue(makeOffResponse());
    const result = await lookupBarcode(
      '3017620422003',
      TEST_USER_ID,
      TEST_FATSECRET_PROVIDER_ID
    );
    expect(result.source).toBe('openfoodfacts');
    expect(result.food.name).toBe('Nutella');
  });

  it('still degrades to not_found when FatSecret fails without an HTTP status (e.g. network error)', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    preferenceService.getUserPreferences.mockResolvedValue({
      default_barcode_provider_id: TEST_FATSECRET_PROVIDER_ID,
      barcode_fallback_open_food_facts: false,
    });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    externalProviderService.getExternalDataProviderDetails.mockResolvedValue(
      makeFatSecretProvider()
    );
    // @ts-expect-error TS(2339): Property 'mockRejectedValue' does not exist on typ... Remove this comment to see the full error message
    searchFatSecretByBarcode.mockRejectedValue(new Error('Network timeout'));
    const result = await lookupBarcode(
      '3017620422003',
      TEST_USER_ID,
      TEST_FATSECRET_PROVIDER_ID
    );
    expect(result).toEqual({ source: 'not_found', food: null });
  });
});
