import { vi, beforeEach, describe, expect, it } from 'vitest';
import foodRepository from '../models/foodRepository.js';
import foodCoreService from '../services/foodCoreService.js';
import preferenceService from '../services/preferenceService.js';
import {
  mapOpenFoodFactsProduct,
  searchOpenFoodFactsByBarcodeFields,
} from '../integrations/openfoodfacts/openFoodFactsService.js';
import { dbContextStorage } from '../db/poolManager.js';
import { FOOD_IMPORT_MAX_ROWS } from '@workspace/shared';
import externalProviderService from '../services/externalProviderService.js';
vi.mock('../models/foodRepository');
vi.mock('../services/preferenceService.js', () => ({
  default: { getUserPreferences: vi.fn() },
}));
vi.mock('../config/logging', () => ({ log: vi.fn() }));
vi.mock(
  '../integrations/openfoodfacts/openFoodFactsService.js',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../integrations/openfoodfacts/openFoodFactsService.js')
    >()),
    searchOpenFoodFactsByBarcodeFields: vi.fn(),
  })
);
vi.mock('../services/externalProviderService.js', () => ({
  default: {
    getActiveOpenFoodFactsProviderId: vi.fn().mockResolvedValue('off-source'),
  },
}));
const TEST_USER_ID = 'user-123';
const OFF_BARCODE = '3017620422003';
// The product Open Food Facts holds for the barcode the client claims to have picked.
const OFF_PRODUCT = {
  code: OFF_BARCODE,
  nutriscore_grade: 'c',
  categories_tags: ['en:beverages'],
  nutriments: {
    'energy-kcal_100g': 200,
    proteins_100g: 10,
    carbohydrates_100g: 25,
    fat_100g: 8,
  },
};
const OFF_PER_100G = {
  serving_size: 100,
  serving_unit: 'g',
  calories: 200,
  protein: 10,
  carbs: 25,
  fat: 8,
};
const offAnswer = (product: Record<string, unknown> = OFF_PRODUCT) => ({
  status: 1,
  status_verbose: 'product found',
  product,
});
const OFF_MISSING = { status: 0, status_verbose: 'product not found' };
const makeFoodData = (overrides = {}) => ({
  name: 'Test Food',
  brand: 'Test Brand',
  is_custom: true,
  user_id: TEST_USER_ID,
  barcode: '3017620422003',
  provider_external_id: '3017620422003',
  provider_type: 'openfoodfacts',
  serving_size: 100,
  serving_unit: 'g',
  calories: 200,
  protein: 10,
  carbs: 25,
  fat: 8,
  ...overrides,
});
const makeExistingFood = (overrides = {}) => ({
  id: 'food-existing-456',
  name: 'Test Food',
  brand: 'Test Brand',
  is_custom: true,
  user_id: TEST_USER_ID,
  provider_external_id: '3017620422003',
  provider_type: 'openfoodfacts',
  default_variant: {
    id: 'variant-789',
    serving_size: 100,
    serving_unit: 'g',
    calories: 200,
    protein: 10,
    carbs: 25,
    fat: 8,
    is_default: true,
  },
  ...overrides,
});
describe('foodCoreService.createFood', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(searchOpenFoodFactsByBarcodeFields).mockResolvedValue(
      offAnswer({ code: OFF_BARCODE })
    );
  });
  it('should return existing food when barcode already exists for user', async () => {
    const existingFood = makeExistingFood();
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(existingFood);
    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData()
    );
    expect(foodRepository.findFoodByBarcode).toHaveBeenCalledWith(
      '3017620422003',
      TEST_USER_ID,
      { includeFamily: false }
    );
    expect(foodRepository.createFood).not.toHaveBeenCalled();
    expect(foodRepository.updateFood).not.toHaveBeenCalled();
    expect(result).toMatchObject(existingFood);
  });
  it('should refresh provider verification when an existing external food is saved again', async () => {
    const existingFood = makeExistingFood({ provider_verified: false });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByProviderExternalId.mockResolvedValueOnce(
      existingFood
    );

    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ barcode: undefined, provider_verified: true })
    );

    expect(foodRepository.createFood).not.toHaveBeenCalled();
    expect(foodRepository.updateFood).toHaveBeenCalledWith(
      existingFood.id,
      TEST_USER_ID,
      { provider_verified: true }
    );
    expect(result).toMatchObject({ ...existingFood, provider_verified: true });
  });
  // Regression: `hide` (the non-destructive delete) leaves the row in place with
  // is_quick_food = true, and every search/list query filters those out. The
  // provider dedupe lookup does NOT filter them, so re-importing the same
  // product matched the hidden row and returned it untouched -- the food came
  // back invisible, with no way to restore it from the UI.
  it('un-hides a food that was hidden when it is imported again', async () => {
    const existingFood = makeExistingFood({ is_quick_food: true });
    vi.mocked(foodRepository.findFoodByBarcode).mockResolvedValue(null);
    vi.mocked(
      foodRepository.findFoodByProviderExternalId
    ).mockResolvedValueOnce(existingFood);
    vi.mocked(foodRepository.updateFood).mockResolvedValue({
      ...existingFood,
      is_quick_food: false,
    });

    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ barcode: undefined })
    );

    expect(foodRepository.createFood).not.toHaveBeenCalled();
    expect(foodRepository.updateFood).toHaveBeenCalledWith(
      existingFood.id,
      TEST_USER_ID,
      expect.objectContaining({ is_quick_food: false })
    );
    expect(result).toMatchObject({ is_quick_food: false });
  });

  it('leaves a hidden food hidden when the save is itself a quick add', async () => {
    const existingFood = makeExistingFood({ is_quick_food: true });
    vi.mocked(foodRepository.findFoodByBarcode).mockResolvedValue(null);
    vi.mocked(
      foodRepository.findFoodByProviderExternalId
    ).mockResolvedValueOnce(existingFood);

    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ barcode: undefined, is_quick_food: true })
    );

    // A quick add is an explicit "log this once, do not keep it"; it must not
    // promote the row into the library.
    expect(foodRepository.updateFood).not.toHaveBeenCalled();
    expect(result).toMatchObject(existingFood);
  });

  it('should not refresh provider metadata when an existing food is found only by barcode', async () => {
    const existingFood = makeExistingFood({ provider_verified: false });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(existingFood);

    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({
        provider_type: undefined,
        provider_external_id: undefined,
        provider_verified: true,
      })
    );

    expect(foodRepository.findFoodByProviderExternalId).not.toHaveBeenCalled();
    expect(foodRepository.createFood).not.toHaveBeenCalled();
    expect(foodRepository.updateFood).not.toHaveBeenCalled();
    expect(result).toMatchObject(existingFood);
  });
  // Regression: re-importing a provider food that was already saved (back when
  // the image was being dropped) short-circuited on the dedupe and returned the
  // image-less row, so the photo could never be recovered without deleting it.
  it('backfills the provider image onto an existing food that has none', async () => {
    const existingFood = makeExistingFood({ images: [] });
    // @ts-expect-error TS(2339): mock typing on the repository default export
    foodRepository.findFoodByBarcode.mockResolvedValue(existingFood);
    // updateFood downloads the remote image and returns the localized row.
    // @ts-expect-error TS(2339): mock typing on the repository default export
    foodRepository.updateFood.mockResolvedValue({
      ...existingFood,
      images: ['/uploads/foods/food-existing-456/f.jpg'],
    });

    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ image_url: 'https://images.openfoodfacts.org/f.jpg' })
    );

    expect(foodRepository.updateFood).toHaveBeenCalledWith(
      existingFood.id,
      TEST_USER_ID,
      { images: ['https://images.openfoodfacts.org/f.jpg'] }
    );
    // The caller must see the localized path, not the provider URL it sent in.
    expect(result).toMatchObject({
      ...existingFood,
      images: ['/uploads/foods/food-existing-456/f.jpg'],
    });
  });

  it('backfills added sugars and fruit/veg percent supplied by a re-import', async () => {
    const existingFood = makeExistingFood();
    // @ts-expect-error TS(2339): mock typing on the repository default export
    foodRepository.findFoodByBarcode.mockResolvedValue(existingFood);

    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ added_sugars: 4.5, fruit_veg_legume_percent: 30 })
    );

    expect(foodRepository.backfillMissingComposition).toHaveBeenCalledWith(
      existingFood.id,
      TEST_USER_ID,
      expect.objectContaining({
        added_sugars: 4.5,
        fruit_veg_legume_percent: 30,
      })
    );
  });

  it('returns the stored row after a composition backfill changed it', async () => {
    const existingFood = makeExistingFood();
    const storedFood = { ...existingFood, fruit_veg_legume_percent: 30 };
    vi.mocked(foodRepository.findFoodByBarcode).mockResolvedValue(existingFood);
    vi.mocked(foodRepository.backfillMissingComposition).mockResolvedValueOnce(
      true
    );
    // @ts-expect-error TS(2339): mock typing on the repository default export
    foodRepository.getFoodById.mockResolvedValueOnce(storedFood);

    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ fruit_veg_legume_percent: 30 })
    );

    expect(result).toMatchObject(storedFood);
  });

  it('returns the backfilled default variant when metadata changed too', async () => {
    const existingFood = makeExistingFood({
      images: [],
      default_variant: { id: 'variant-1', added_sugars: null },
    });
    const storedFood = {
      ...existingFood,
      default_variant: { id: 'variant-1', added_sugars: 4.5 },
    };
    vi.mocked(foodRepository.findFoodByBarcode).mockResolvedValue(existingFood);
    vi.mocked(foodRepository.backfillMissingComposition).mockResolvedValueOnce(
      true
    );
    // @ts-expect-error TS(2339): mock typing on the repository default export
    foodRepository.getFoodById.mockResolvedValueOnce(storedFood);

    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({
        added_sugars: 4.5,
        image_url: 'https://images.openfoodfacts.org/f.jpg',
      })
    );

    expect(foodRepository.updateFood).toHaveBeenCalled();
    expect(result).toMatchObject({ default_variant: { added_sugars: 4.5 } });
  });

  it('keeps the default variant when it backfills an image', async () => {
    const defaultVariant = { id: 'variant-1', calories: 250 };
    const existingFood = makeExistingFood({
      images: [],
      default_variant: defaultVariant,
    });
    // @ts-expect-error TS(2339): mock typing on the repository default export
    foodRepository.findFoodByBarcode.mockResolvedValue(existingFood);
    // The UPDATE ... RETURNING row has no joined default_variant.
    const { default_variant: _dropped, ...bareRow } = existingFood;
    // @ts-expect-error TS(2339): mock typing on the repository default export
    foodRepository.updateFood.mockResolvedValue({
      ...bareRow,
      images: ['/uploads/foods/food-existing-456/f.jpg'],
    });

    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ image_url: 'https://images.openfoodfacts.org/f.jpg' })
    );

    expect(result).toMatchObject({
      default_variant: defaultVariant,
      images: ['/uploads/foods/food-existing-456/f.jpg'],
    });
  });

  it('does not overwrite images the existing food already has', async () => {
    const existingFood = makeExistingFood({
      images: ['/uploads/foods/food-existing-456/mine.jpg'],
    });
    // @ts-expect-error TS(2339): mock typing on the repository default export
    foodRepository.findFoodByBarcode.mockResolvedValue(existingFood);

    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ image_url: 'https://images.openfoodfacts.org/f.jpg' })
    );

    expect(foodRepository.updateFood).not.toHaveBeenCalled();
    expect(result).toMatchObject(existingFood);
  });

  it('should create a new food when barcode does not exist for user', async () => {
    const newFood = makeExistingFood({ id: 'food-new-789' });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.createFood.mockResolvedValue(newFood);
    const foodData = makeFoodData();
    const result = await foodCoreService.createFood(TEST_USER_ID, foodData);
    expect(foodRepository.findFoodByBarcode).toHaveBeenCalledWith(
      '3017620422003',
      TEST_USER_ID,
      { includeFamily: false }
    );
    expect(foodRepository.createFood).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Test Food',
        brand: 'Test Brand',
        barcode: '3017620422003',
        glycemic_index: null,
        custom_nutrients: {},
      })
    );
    expect(result).toMatchObject(newFood);
  });
  it('should skip barcode check and create food when no barcode provided', async () => {
    const newFood = makeExistingFood({ id: 'food-new-101' });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.createFood.mockResolvedValue(newFood);
    const foodData = makeFoodData({ barcode: undefined });
    const result = await foodCoreService.createFood(TEST_USER_ID, foodData);
    expect(foodRepository.findFoodByBarcode).not.toHaveBeenCalled();
    expect(foodRepository.createFood).toHaveBeenCalled();
    expect(result).toMatchObject(newFood);
  });
  it('answers a created food with its health score, like every other food read', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.createFood.mockResolvedValue(
      makeExistingFood({ id: 'food-new-202' })
    );

    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ barcode: undefined })
    );

    expect(result.health_score).toHaveProperty('warnings');
  });
  it('should sanitize custom_nutrients by stripping empty values', async () => {
    const newFood = makeExistingFood({ id: 'food-new-202' });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.createFood.mockResolvedValue(newFood);
    const foodData = makeFoodData({
      custom_nutrients: { fiber: '2g', empty: '', blank: null, valid: '5mg' },
    });
    await foodCoreService.createFood(TEST_USER_ID, foodData);
    expect(foodRepository.createFood).toHaveBeenCalledWith(
      expect.objectContaining({
        custom_nutrients: { fiber: '2g', valid: '5mg' },
      })
    );
  });
  it('should coerce glycemic_index 0 to null', async () => {
    const newFood = makeExistingFood({ id: 'food-new-303' });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.createFood.mockResolvedValue(newFood);
    const foodData = makeFoodData({ glycemic_index: 0 });
    await foodCoreService.createFood(TEST_USER_ID, foodData);
    // glycemic_index uses `|| null`, so falsy values (0, "", false) become null
    expect(foodRepository.createFood).toHaveBeenCalledWith(
      expect.objectContaining({ glycemic_index: null })
    );
  });
  it('should pass through a truthy glycemic_index value', async () => {
    const newFood = makeExistingFood({ id: 'food-new-404' });
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockResolvedValue(null);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.createFood.mockResolvedValue(newFood);
    const foodData = makeFoodData({ glycemic_index: 55 });
    await foodCoreService.createFood(TEST_USER_ID, foodData);
    expect(foodRepository.createFood).toHaveBeenCalledWith(
      expect.objectContaining({ glycemic_index: 55 })
    );
  });
  it('should propagate errors from the repository', async () => {
    // @ts-expect-error TS(2339): Property 'mockRejectedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.findFoodByBarcode.mockRejectedValue(
      new Error('Database error')
    );
    await expect(
      foodCoreService.createFood(TEST_USER_ID, makeFoodData())
    ).rejects.toThrow('Database error');
  });
});

describe('foodCoreService.searchFoods provider metadata', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // @ts-expect-error mocked in test
    preferenceService.getUserPreferences.mockResolvedValue({
      item_display_limit: 10,
    });
  });

  it('returns recent and top local foods without refreshing provider metadata during search', async () => {
    const recentFood = makeExistingFood({
      id: 'recent-yazio',
      provider_type: 'yazio',
      provider_external_id: 'yazio-recent',
      provider_verified: false,
    });
    const topFood = makeExistingFood({
      id: 'top-yazio',
      provider_type: 'yazio',
      provider_external_id: 'yazio-top',
      provider_verified: false,
    });
    // @ts-expect-error mocked in test
    foodRepository.getRecentFoods.mockResolvedValue([recentFood]);
    // @ts-expect-error mocked in test
    foodRepository.getTopFoods.mockResolvedValue([topFood]);

    const result = await foodCoreService.searchFoods(
      TEST_USER_ID,
      undefined,
      TEST_USER_ID,
      false,
      false,
      false,
      10
    );

    expect(foodRepository.updateFood).not.toHaveBeenCalled();
    expect(result.recentFoods[0]).toMatchObject(recentFood);
    expect(result.topFoods[0]).toMatchObject(topFood);
  });

  it('returns search results without refreshing provider metadata during search', async () => {
    const localFood = makeExistingFood({
      id: 'local-yazio',
      provider_type: 'yazio',
      provider_external_id: 'yazio-local',
      provider_verified: false,
    });
    // @ts-expect-error mocked in test
    foodRepository.searchFoods.mockResolvedValue([localFood]);

    const result = await foodCoreService.searchFoods(
      TEST_USER_ID,
      'local',
      TEST_USER_ID,
      false,
      true,
      false,
      10
    );

    expect(foodRepository.updateFood).not.toHaveBeenCalled();
    expect(result.searchResults[0]).toMatchObject(localFood);
  });

  // Regression: the search limit used to read `food_display_limit`, a column
  // renamed to `item_display_limit` by migration 20250720201800. That read was
  // always undefined, so the preference was ignored and the request's own
  // number won every time. The two must not be equal here, or the assertion
  // can't tell the preference from the fallback.
  it('honours the item_display_limit preference over the request limit', async () => {
    // @ts-expect-error mocked in test
    preferenceService.getUserPreferences.mockResolvedValue({
      item_display_limit: 25,
    });
    // @ts-expect-error mocked in test
    foodRepository.searchFoods.mockResolvedValue([]);

    await foodCoreService.searchFoods(
      TEST_USER_ID,
      'local',
      TEST_USER_ID,
      false,
      true,
      false,
      10
    );

    expect(foodRepository.searchFoods).toHaveBeenCalledWith(
      'local',
      TEST_USER_ID,
      false,
      true,
      false,
      25
    );
  });

  it('falls back to the request limit when no preference is set', async () => {
    // @ts-expect-error mocked in test
    preferenceService.getUserPreferences.mockResolvedValue(null);
    // @ts-expect-error mocked in test
    foodRepository.searchFoods.mockResolvedValue([]);

    await foodCoreService.searchFoods(
      TEST_USER_ID,
      'local',
      TEST_USER_ID,
      false,
      true,
      false,
      10
    );

    expect(foodRepository.searchFoods).toHaveBeenCalledWith(
      'local',
      TEST_USER_ID,
      false,
      true,
      false,
      10
    );
  });
});

describe('foodCoreService.updateFood', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should not overwrite shared_with_public when only updating name and brand', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodOwnerId.mockResolvedValue(TEST_USER_ID);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.updateFood.mockResolvedValue({
      id: 'food-123',
      name: 'Updated Name',
      brand: 'Updated Brand',
      shared_with_public: true,
    });

    await foodCoreService.updateFood(TEST_USER_ID, 'food-123', {
      name: 'Updated Name',
      brand: 'Updated Brand',
    });

    // @ts-expect-error TS(2339): Property 'mock' does not exist on type '(id: any, ... Remove this comment to see the full error message
    const passedData = foodRepository.updateFood.mock.calls[0][2];
    expect(passedData.shared_with_public).toBeUndefined();
  });

  it('should pass through shared_with_public when explicitly provided', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodOwnerId.mockResolvedValue(TEST_USER_ID);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.updateFood.mockResolvedValue({
      id: 'food-123',
      shared_with_public: false,
    });

    await foodCoreService.updateFood(TEST_USER_ID, 'food-123', {
      shared_with_public: false,
    });

    // @ts-expect-error TS(2339): Property 'mock' does not exist on type '(id: any, ... Remove this comment to see the full error message
    const passedData = foodRepository.updateFood.mock.calls[0][2];
    expect(passedData.shared_with_public).toBe(false);
  });
});

describe('foodCoreService.deleteFoodVariant', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should successfully delete a food variant if authenticated user owns the parent food', async () => {
    const variant = {
      id: 'variant-789',
      food_id: 'food-456',
      is_default: false,
    };
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodVariantById.mockResolvedValue(variant);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodOwnerId.mockResolvedValue(TEST_USER_ID);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodVariantsByFoodId.mockResolvedValue([
      { id: 'variant-default', food_id: 'food-456', is_default: true },
      variant,
    ]);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.deleteFoodVariant.mockResolvedValue(true);

    const result = await foodCoreService.deleteFoodVariant(
      TEST_USER_ID,
      'variant-789'
    );

    expect(foodRepository.getFoodVariantById).toHaveBeenCalledWith(
      'variant-789',
      TEST_USER_ID
    );
    expect(foodRepository.getFoodOwnerId).toHaveBeenCalledWith(
      'food-456',
      TEST_USER_ID
    );
    expect(foodRepository.getFoodVariantsByFoodId).toHaveBeenCalledWith(
      'food-456',
      TEST_USER_ID
    );
    expect(foodRepository.deleteFoodVariant).toHaveBeenCalledWith(
      'variant-789',
      TEST_USER_ID
    );
    expect(result).toBe(true);
  });

  it('should throw an error when trying to delete the last remaining variant', async () => {
    const variant = {
      id: 'variant-789',
      food_id: 'food-456',
      is_default: true,
    };
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodVariantById.mockResolvedValue(variant);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodOwnerId.mockResolvedValue(TEST_USER_ID);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodVariantsByFoodId.mockResolvedValue([variant]);

    await expect(
      foodCoreService.deleteFoodVariant(TEST_USER_ID, 'variant-789')
    ).rejects.toThrow('Cannot delete the last remaining serving size.');
    expect(foodRepository.deleteFoodVariant).not.toHaveBeenCalled();
  });

  it('should throw an error when trying to delete the default variant', async () => {
    const variant = {
      id: 'variant-789',
      food_id: 'food-456',
      is_default: true,
    };
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodVariantById.mockResolvedValue(variant);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodOwnerId.mockResolvedValue(TEST_USER_ID);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodVariantsByFoodId.mockResolvedValue([
      variant,
      { id: 'variant-other', food_id: 'food-456', is_default: false },
    ]);

    await expect(
      foodCoreService.deleteFoodVariant(TEST_USER_ID, 'variant-789')
    ).rejects.toThrow(
      'Cannot delete the default serving size. Set another serving as default first.'
    );
    expect(foodRepository.deleteFoodVariant).not.toHaveBeenCalled();
  });

  it('should throw an error if variant is not found', async () => {
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodVariantById.mockResolvedValue(null);

    await expect(
      foodCoreService.deleteFoodVariant(TEST_USER_ID, 'variant-789')
    ).rejects.toThrow('Food variant not found.');
  });

  it('should throw an error if parent food is not found', async () => {
    const variant = { id: 'variant-789', food_id: 'food-456' };
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodVariantById.mockResolvedValue(variant);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodOwnerId.mockResolvedValue(null);

    await expect(
      foodCoreService.deleteFoodVariant(TEST_USER_ID, 'variant-789')
    ).rejects.toThrow('Associated food not found.');
  });

  it('should throw a Forbidden error if user does not own the parent food', async () => {
    const variant = { id: 'variant-789', food_id: 'food-456' };
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodVariantById.mockResolvedValue(variant);
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    foodRepository.getFoodOwnerId.mockResolvedValue('another-user-123');

    await expect(
      foodCoreService.deleteFoodVariant(TEST_USER_ID, 'variant-789')
    ).rejects.toThrow(
      'Forbidden: You do not have permission to delete this food variant.'
    );
  });
});

describe('updateFoodVariant custom_nutrients', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(foodRepository.getFoodVariantById).mockResolvedValue({
      id: 'variant-1',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
    } as never);
    vi.mocked(foodRepository.getFoodOwnerId).mockResolvedValue(
      'user-1' as never
    );
    vi.mocked(foodRepository.updateFoodVariant).mockResolvedValue({
      id: 'variant-1',
    } as never);
  });

  it('leaves stored custom nutrients alone when the update omits them', async () => {
    await foodCoreService.updateFoodVariant('user-1', 'variant-1', {
      food_id: 'food-1',
      calories: 100,
    } as never);

    const sent = vi.mocked(foodRepository.updateFoodVariant).mock.calls[0][1];
    expect(sent.custom_nutrients).toBeUndefined();
  });

  it('saves custom nutrients when the update includes them', async () => {
    await foodCoreService.updateFoodVariant('user-1', 'variant-1', {
      food_id: 'food-1',
      custom_nutrients: { Zinc: 3, Iron: '' },
    } as never);

    const sent = vi.mocked(foodRepository.updateFoodVariant).mock.calls[0][1];
    expect(sent.custom_nutrients).toEqual({ Zinc: 3 });
  });

  it('clears stored custom nutrients when the update sends null', async () => {
    await foodCoreService.updateFoodVariant('user-1', 'variant-1', {
      food_id: 'food-1',
      custom_nutrients: null,
    } as never);

    const sent = vi.mocked(foodRepository.updateFoodVariant).mock.calls[0][1];
    expect(sent.custom_nutrients).toEqual({});
  });
});

describe('foodCoreService.createFood with a client id (offline replay)', () => {
  const CLIENT_ID = '22222222-2222-4222-8222-222222222222';
  const plain = (overrides = {}) =>
    makeFoodData({
      barcode: null,
      provider_type: null,
      provider_external_id: null,
      client_id: CLIENT_ID,
      ...overrides,
    });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(foodRepository.findFoodByClientId).mockResolvedValue(null);
  });

  it('returns the food an earlier request created and creates nothing', async () => {
    const stored = makeExistingFood();
    vi.mocked(foodRepository.findFoodByClientId).mockResolvedValue(
      stored as never
    );

    const result = await foodCoreService.createFood(TEST_USER_ID, plain());

    expect(result).toMatchObject(stored);
    expect(foodRepository.createFood).not.toHaveBeenCalled();
  });

  it('creates the food with the key when none is stored', async () => {
    vi.mocked(foodRepository.createFood).mockResolvedValue(
      makeExistingFood() as never
    );

    await foodCoreService.createFood(TEST_USER_ID, plain());

    expect(foodRepository.createFood).toHaveBeenCalledWith(
      expect.objectContaining({ client_id: CLIENT_ID })
    );
  });

  it('answers a lost race with the winning food', async () => {
    const winner = makeExistingFood({ id: 'winner' });
    vi.mocked(foodRepository.findFoodByClientId)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(winner as never);
    vi.mocked(foodRepository.createFood).mockRejectedValue(
      Object.assign(new Error('duplicate'), {
        code: '23505',
        constraint: 'idx_foods_user_client_id',
      })
    );

    const result = await foodCoreService.createFood(TEST_USER_ID, plain());

    expect(result).toMatchObject(winner);
  });

  it('does not look anything up without a key', async () => {
    vi.mocked(foodRepository.createFood).mockResolvedValue(
      makeExistingFood() as never
    );

    await foodCoreService.createFood(
      TEST_USER_ID,
      plain({ client_id: undefined })
    );

    expect(foodRepository.findFoodByClientId).not.toHaveBeenCalled();
  });
});

describe('foodCoreService provenance trust boundary', () => {
  const FORGED_GRADE = 'a';

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(foodRepository.findFoodByBarcode).mockResolvedValue(null);
    vi.mocked(foodRepository.findFoodByProviderExternalId).mockResolvedValue(
      null
    );
    vi.mocked(foodRepository.createFood).mockResolvedValue(
      makeExistingFood({ id: 'food-new' }) as never
    );
    vi.mocked(searchOpenFoodFactsByBarcodeFields).mockResolvedValue(
      offAnswer()
    );
  });

  const createdFood = () =>
    vi.mocked(foodRepository.createFood).mock.calls[0][0];

  it('stores the grade Open Food Facts reports, not the one the client sent', async () => {
    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ provider_nutriscore_grade: FORGED_GRADE })
    );

    expect(createdFood()).toMatchObject({
      provider_type: 'openfoodfacts',
      provider_nutriscore_grade: 'c',
      nutri_score_category: 'beverage',
    });
  });

  it("checks Open Food Facts with the delegate's own settings, never the owner's", async () => {
    const DELEGATE_ID = 'delegate-user';

    await dbContextStorage.run({ authenticatedUserId: DELEGATE_ID }, () =>
      foodCoreService.createFood(TEST_USER_ID, makeFoodData())
    );

    expect(
      externalProviderService.getActiveOpenFoodFactsProviderId
    ).toHaveBeenCalledWith(DELEGATE_ID);
    expect(createdFood().user_id).toBe(TEST_USER_ID);
  });

  it("asks the official Open Food Facts host, never the person's configured base URL", async () => {
    await foodCoreService.createFood(TEST_USER_ID, makeFoodData());

    const [barcode, , , userId, providerId] = vi.mocked(
      searchOpenFoodFactsByBarcodeFields
    ).mock.calls[0];
    expect(barcode).toBe(OFF_BARCODE);
    expect(userId).toBeUndefined();
    expect(providerId).toBeUndefined();
  });

  it('keeps the grade for a smaller serving of the same composition', async () => {
    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ serving_size: 30, calories: 60, protein: 3, fat: 2.4 })
    );

    expect(createdFood().provider_nutriscore_grade).toBe('c');
  });

  it('reads a quoted number the way the save stores it', async () => {
    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({
        serving_size: '"30"',
        calories: '"60"',
        protein: 3,
        fat: 2.4,
      })
    );

    expect(createdFood().provider_nutriscore_grade).toBe('c');
  });

  it('drops the grade when a graded nutrient does not parse, instead of reading it as 0', async () => {
    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ sugars: 'unknown' })
    );

    expect(createdFood().provider_nutriscore_grade).toBeNull();
  });

  it('drops the grade when a tiny serving hides invented values', async () => {
    const TINY_SERVING_G = 0.001;

    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({
        serving_size: TINY_SERVING_G,
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
      })
    );

    expect(createdFood().provider_nutriscore_grade).toBeNull();
  });

  it("drops the grade when OFF's 1 g serving would hide a changed composition", async () => {
    const ONE_GRAM = 1;
    vi.mocked(searchOpenFoodFactsByBarcodeFields).mockResolvedValue(
      offAnswer({
        ...OFF_PRODUCT,
        serving_quantity: ONE_GRAM,
        serving_quantity_unit: 'g',
      })
    );

    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({
        serving_size: ONE_GRAM,
        calories: 2,
        protein: 0.1,
        carbs: 0.25,
        fat: 0,
      })
    );

    expect(createdFood().provider_nutriscore_grade).toBeNull();
  });

  it('drops the grade for an enormous serving instead of overflowing the comparison', async () => {
    const ENORMOUS_SERVING_G = 1e308;

    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ serving_size: ENORMOUS_SERVING_G })
    );

    expect(createdFood().provider_nutriscore_grade).toBeNull();
  });

  it('drops the grade for a serving that is not in grams or millilitres', async () => {
    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ serving_size: 1, serving_unit: 'piece' })
    );

    expect(createdFood().provider_nutriscore_grade).toBeNull();
  });

  it("keeps the grade for a food imported at OFF's own rounded serving", async () => {
    const product = {
      ...OFF_PRODUCT,
      serving_quantity: 15,
      serving_quantity_unit: 'g',
      nutriments: {
        'energy-kcal_100g': 539,
        fat_100g: 30.9,
        'saturated-fat_100g': 10.6,
        carbohydrates_100g: 57.5,
        sugars_100g: 56.3,
        proteins_100g: 6.3,
        sodium_100g: 0.0428,
      },
    };
    vi.mocked(searchOpenFoodFactsByBarcodeFields).mockResolvedValue(
      offAnswer(product)
    );
    const imported = mapOpenFoodFactsProduct(product).default_variant;

    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ ...imported, nutri_score_category: 'beverage' })
    );

    expect(createdFood().provider_nutriscore_grade).toBe('c');
  });

  it('drops the Open Food Facts grade when the saved nutrients differ from its product', async () => {
    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ calories: 90, provider_nutriscore_grade: FORGED_GRADE })
    );

    expect(createdFood()).toMatchObject({
      provider_type: 'openfoodfacts',
      provider_nutriscore_grade: null,
    });
  });

  it.each([
    ['total fat', { fat: 4 }],
    ['fruit, vegetable and legume share', { fruit_veg_legume_percent: 80 }],
  ])(
    'drops the Open Food Facts grade when %s differs from its product',
    async (_label, changed) => {
      await foodCoreService.createFood(TEST_USER_ID, makeFoodData(changed));

      expect(createdFood().provider_nutriscore_grade).toBeNull();
    }
  );

  it('keeps a specific category the user chose over the one Open Food Facts derives, without its grade', async () => {
    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ nutri_score_category: 'cheese' })
    );

    expect(createdFood().nutri_score_category).toBe('cheese');
    expect(createdFood().provider_nutriscore_grade).toBeNull();
  });

  it("takes the verified Open Food Facts category over a client's default general", async () => {
    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ nutri_score_category: 'general' })
    );

    expect(createdFood()).toMatchObject({
      nutri_score_category: 'beverage',
      provider_nutriscore_grade: 'c',
    });
  });

  it('saves a plain custom food when Open Food Facts reports the product missing', async () => {
    vi.mocked(searchOpenFoodFactsByBarcodeFields).mockResolvedValue(
      OFF_MISSING
    );

    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ provider_nutriscore_grade: FORGED_GRADE })
    );

    const saved = createdFood();
    expect(saved.provider_nutriscore_grade).toBeUndefined();
    expect(saved.provider_type).toBeNull();
    expect(saved.provider_external_id).toBeNull();
  });

  it('keeps the provider identity and category but drops the grade when the Open Food Facts lookup fails', async () => {
    vi.mocked(searchOpenFoodFactsByBarcodeFields).mockRejectedValue(
      new Error('down')
    );

    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({
        provider_nutriscore_grade: FORGED_GRADE,
        nutri_score_category: 'beverage',
      })
    );

    const saved = createdFood();
    expect(saved.provider_type).toBe('openfoodfacts');
    expect(saved.provider_external_id).toBe('3017620422003');
    expect(saved.nutri_score_category).toBe('beverage');
    expect(saved.provider_nutriscore_grade).toBeUndefined();
  });

  it('asks no one and stores no grade while no Open Food Facts source is switched on', async () => {
    vi.mocked(
      externalProviderService.getActiveOpenFoodFactsProviderId
    ).mockResolvedValueOnce(null);

    await foodCoreService.createFood(TEST_USER_ID, makeFoodData());

    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
    const saved = createdFood();
    expect(saved.provider_type).toBe('openfoodfacts');
    expect(saved.provider_nutriscore_grade).toBeUndefined();
  });

  it('treats a provider id that is not a barcode as no Open Food Facts product', async () => {
    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ barcode: undefined, provider_external_id: '../admin' })
    );

    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
    expect(createdFood().provider_type).toBeNull();
    expect(createdFood().provider_external_id).toBeNull();
  });

  it('never stores a client grade on a food from another provider', async () => {
    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({
        provider_type: 'usda',
        provider_nutriscore_grade: FORGED_GRADE,
      })
    );

    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
    expect(createdFood().provider_nutriscore_grade).toBeUndefined();
  });

  it('does not ask Open Food Facts and keeps the stored grade when the barcode matches an existing food', async () => {
    const existingFood = makeExistingFood({ provider_nutriscore_grade: 'd' });
    vi.mocked(foodRepository.findFoodByBarcode).mockResolvedValue(
      existingFood as never
    );

    const result = await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({ provider_nutriscore_grade: FORGED_GRADE })
    );

    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
    expect(foodRepository.createFood).not.toHaveBeenCalled();
    expect(foodRepository.updateFood).not.toHaveBeenCalled();
    expect(result).toMatchObject({ provider_nutriscore_grade: 'd' });
  });

  it('does not ask Open Food Facts and keeps the stored grade when the provider id matches an existing food', async () => {
    const existingFood = makeExistingFood({ provider_nutriscore_grade: 'd' });
    vi.mocked(foodRepository.findFoodByProviderExternalId).mockResolvedValue(
      existingFood as never
    );

    await foodCoreService.createFood(
      TEST_USER_ID,
      makeFoodData({
        barcode: undefined,
        provider_nutriscore_grade: FORGED_GRADE,
      })
    );

    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
    expect(foodRepository.createFood).not.toHaveBeenCalled();
    const updates = vi.mocked(foodRepository.updateFood).mock.calls;
    for (const [, , sent] of updates) {
      expect(sent).not.toHaveProperty('provider_nutriscore_grade');
    }
  });

  it('ignores a forged grade, provider_type and provider id on update', async () => {
    vi.mocked(foodRepository.getFoodOwnerId).mockResolvedValue(
      TEST_USER_ID as never
    );
    vi.mocked(foodRepository.updateFood).mockResolvedValue({
      id: 'food-1',
    } as never);

    await foodCoreService.updateFood(TEST_USER_ID, 'food-1', {
      name: 'Renamed',
      nutri_score_category: 'fat_oil_nut',
      provider_type: 'openfoodfacts',
      provider_external_id: '0000000000000',
      provider_nutriscore_grade: FORGED_GRADE,
    } as never);

    const sent = vi.mocked(foodRepository.updateFood).mock.calls[0][2];
    expect(sent).not.toHaveProperty('provider_nutriscore_grade');
    expect(sent).not.toHaveProperty('provider_type');
    expect(sent).not.toHaveProperty('provider_external_id');
    expect(sent).toMatchObject({
      name: 'Renamed',
      nutri_score_category: 'fat_oil_nut',
    });
  });

  it('drops provider_type from bulk CSV rows', async () => {
    vi.mocked(foodRepository.createFoodsInBulk).mockResolvedValue({} as never);

    await foodCoreService.importFoodsInBulk(TEST_USER_ID, [
      {
        name: 'Row',
        serving_size: 100,
        serving_unit: 'g',
        provider_type: 'openfoodfacts',
        provider_nutriscore_grade: FORGED_GRADE,
      },
    ] as never);

    const [, rows] = vi.mocked(foodRepository.createFoodsInBulk).mock.calls[0];
    expect(rows[0]).not.toHaveProperty('provider_type');
  });

  it('rejects non-array and oversized bulk imports before writing', async () => {
    await expect(
      foodCoreService.importFoodsInBulk(TEST_USER_ID, 'nope' as never)
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      foodCoreService.importFoodsInBulk(
        TEST_USER_ID,
        Array.from({ length: FOOD_IMPORT_MAX_ROWS + 1 }, (_, index) => ({
          name: `Food ${index}`,
        })) as never
      )
    ).rejects.toMatchObject({ status: 400 });
    expect(foodRepository.createFoodsInBulk).not.toHaveBeenCalled();
  });

  it('rejects a concurrent bulk import for the same user', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(foodRepository.createFoodsInBulk).mockImplementationOnce(
      async () => {
        await gate;
        return {} as never;
      }
    );

    const first = foodCoreService.importFoodsInBulk(TEST_USER_ID, [
      { name: 'First' } as never,
    ]);
    await vi.waitFor(() => {
      expect(foodRepository.createFoodsInBulk).toHaveBeenCalledTimes(1);
    });

    await expect(
      foodCoreService.importFoodsInBulk(TEST_USER_ID, [
        { name: 'Second' } as never,
      ])
    ).rejects.toMatchObject({ status: 429 });

    release();
    await first;
  });

  it('shares one import slot across active profiles of the same caller', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(foodRepository.createFoodsInBulk).mockImplementationOnce(
      async () => {
        await gate;
        return {} as never;
      }
    );

    await dbContextStorage.run(
      { authenticatedUserId: 'caller-1' },
      async () => {
        const first = foodCoreService.importFoodsInBulk('profile-a', [
          { name: 'First' } as never,
        ]);
        await vi.waitFor(() => {
          expect(foodRepository.createFoodsInBulk).toHaveBeenCalledTimes(1);
        });

        await expect(
          foodCoreService.importFoodsInBulk('profile-b', [
            { name: 'Second' } as never,
          ])
        ).rejects.toMatchObject({ status: 429 });

        release();
        await first;
      }
    );
  });
});

describe('updateFoodVariant after a refresh from Open Food Facts', () => {
  const GRADED_INPUTS = '[{"calories":"200"}]';
  const offFood = (calories: number) => ({
    id: 'food-1',
    provider_type: 'openfoodfacts',
    provider_external_id: '3017620422003',
    provider_nutriscore_grade: null,
    nutri_score_category: 'beverage',
    default_variant: { ...OFF_PER_100G, calories },
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(foodRepository.getFoodVariantById).mockResolvedValue({
      id: 'variant-1',
      food_id: 'food-1',
    } as never);
    vi.mocked(foodRepository.getFoodOwnerId).mockResolvedValue(
      TEST_USER_ID as never
    );
    vi.mocked(foodRepository.updateFoodVariant).mockResolvedValue({
      id: 'variant-1',
      is_default: true,
    } as never);
    vi.mocked(searchOpenFoodFactsByBarcodeFields).mockResolvedValue(
      offAnswer()
    );
    vi.mocked(foodRepository.getFoodWithGradedInputs).mockImplementation(
      async (foodId, userId) => ({
        food: await foodRepository.getFoodById(foodId, userId),
        inputs: GRADED_INPUTS,
      })
    );
  });

  it("puts Open Food Facts' grade back once the default serving matches it again", async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(
      offFood(OFF_PER_100G.calories) as never
    );

    await foodCoreService.updateFoodVariant(TEST_USER_ID, 'variant-1', {
      calories: OFF_PER_100G.calories,
    } as never);

    expect(foodRepository.restoreProviderGrade).toHaveBeenCalledWith(
      'food-1',
      TEST_USER_ID,
      'c',
      GRADED_INPUTS
    );
  });

  it('leaves the grade cleared when the stored category differs from Open Food Facts', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      ...offFood(OFF_PER_100G.calories),
      nutri_score_category: 'general',
    } as never);

    await foodCoreService.updateFoodVariant(TEST_USER_ID, 'variant-1', {
      calories: OFF_PER_100G.calories,
    } as never);

    expect(foodRepository.restoreProviderGrade).not.toHaveBeenCalled();
  });

  it('leaves the grade cleared when the edited serving differs from Open Food Facts', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(
      offFood(350) as never
    );

    await foodCoreService.updateFoodVariant(TEST_USER_ID, 'variant-1', {
      calories: 350,
    } as never);

    expect(foodRepository.restoreProviderGrade).not.toHaveBeenCalled();
  });

  it('still answers with the saved serving when putting the grade back fails', async () => {
    vi.mocked(foodRepository.getFoodById).mockRejectedValue(
      new Error('read failed')
    );

    const saved = await foodCoreService.updateFoodVariant(
      TEST_USER_ID,
      'variant-1',
      { calories: 350 } as never
    );

    expect(saved).toEqual({ id: 'variant-1', is_default: true });
  });
});
