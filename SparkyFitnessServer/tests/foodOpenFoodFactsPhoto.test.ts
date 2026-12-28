import { vi, beforeEach, describe, expect, it } from 'vitest';
import foodRepository from '../models/foodRepository.js';
import { findOpenFoodFactsPhoto } from '../services/foodCoreService.js';
import { searchOpenFoodFactsByBarcodeFields } from '../integrations/openfoodfacts/openFoodFactsService.js';
import externalProviderService from '../services/externalProviderService.js';

vi.mock('../models/foodRepository');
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
    getActiveOpenFoodFactsProviderId: vi.fn(),
  },
}));

const USER_ID = 'user-1';
const FOOD_ID = '11111111-1111-4111-8111-111111111111';
const BARCODE = '3017620422003';
const PICTURE =
  'https://images.openfoodfacts.org/images/products/301/762/042/2003/front_en.jpg';

const offAnswer = (product: Record<string, unknown>) => ({
  status: 1,
  status_verbose: 'product found',
  product: {
    code: BARCODE,
    nutriments: { 'energy-kcal_100g': 500 },
    ...product,
  },
});

const ownFood = (overrides: Record<string, unknown> = {}) => {
  vi.mocked(foodRepository.getFoodOwnerId).mockResolvedValue(USER_ID);
  vi.mocked(foodRepository.getFoodById).mockResolvedValue({
    id: FOOD_ID,
    name: 'Spread',
    user_id: USER_ID,
    barcode: BARCODE,
    provider_type: null,
    provider_external_id: null,
    images: [],
    ...overrides,
  } as never);
};

describe('findOpenFoodFactsPhoto (#3287)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      externalProviderService.getActiveOpenFoodFactsProviderId
    ).mockResolvedValue('off-source' as never);
  });

  it('offers the Open Food Facts front picture for a food without one', async () => {
    ownFood();
    vi.mocked(searchOpenFoodFactsByBarcodeFields).mockResolvedValue(
      offAnswer({ image_front_url: PICTURE }) as never
    );

    await expect(findOpenFoodFactsPhoto(USER_ID, FOOD_ID)).resolves.toEqual({
      status: 'found',
      image_url: PICTURE,
    });
    expect(searchOpenFoodFactsByBarcodeFields).toHaveBeenCalledWith(
      BARCODE,
      undefined,
      'en',
      undefined,
      undefined,
      'personal',
      expect.anything()
    );
  });

  it('prefers the Open Food Facts id over the barcode', async () => {
    ownFood({
      barcode: '12345678',
      provider_type: 'openfoodfacts',
      provider_external_id: BARCODE,
    });
    vi.mocked(searchOpenFoodFactsByBarcodeFields).mockResolvedValue(
      offAnswer({ image_url: PICTURE }) as never
    );

    await expect(findOpenFoodFactsPhoto(USER_ID, FOOD_ID)).resolves.toEqual({
      status: 'found',
      image_url: PICTURE,
    });
    expect(vi.mocked(searchOpenFoodFactsByBarcodeFields).mock.calls[0][0]).toBe(
      BARCODE
    );
  });

  it('asks nothing for a food that already has a picture', async () => {
    ownFood({ images: ['/uploads/foods/x.jpg'] });
    await expect(findOpenFoodFactsPhoto(USER_ID, FOOD_ID)).resolves.toEqual({
      status: 'has_photo',
      image_url: null,
    });
    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
  });

  it('asks nothing for a food without a barcode', async () => {
    ownFood({ barcode: null });
    await expect(findOpenFoodFactsPhoto(USER_ID, FOOD_ID)).resolves.toEqual({
      status: 'no_barcode',
      image_url: null,
    });
    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
  });

  it('asks nothing while no Open Food Facts source is switched on', async () => {
    ownFood();
    vi.mocked(
      externalProviderService.getActiveOpenFoodFactsProviderId
    ).mockResolvedValue(null as never);
    await expect(findOpenFoodFactsPhoto(USER_ID, FOOD_ID)).resolves.toEqual({
      status: 'unavailable',
      image_url: null,
    });
    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
  });

  it('reports not found when the product has no picture, or one elsewhere', async () => {
    ownFood();
    vi.mocked(searchOpenFoodFactsByBarcodeFields).mockResolvedValueOnce(
      offAnswer({}) as never
    );
    await expect(findOpenFoodFactsPhoto(USER_ID, FOOD_ID)).resolves.toEqual({
      status: 'not_found',
      image_url: null,
    });

    vi.mocked(searchOpenFoodFactsByBarcodeFields).mockResolvedValueOnce(
      offAnswer({ image_front_url: 'http://example.com/a.jpg' }) as never
    );
    await expect(findOpenFoodFactsPhoto(USER_ID, FOOD_ID)).resolves.toEqual({
      status: 'not_found',
      image_url: null,
    });
  });

  it('refuses a food that belongs to someone else', async () => {
    vi.mocked(foodRepository.getFoodOwnerId).mockResolvedValue('other-user');
    await expect(findOpenFoodFactsPhoto(USER_ID, FOOD_ID)).rejects.toThrow(
      /^Forbidden/
    );
    expect(searchOpenFoodFactsByBarcodeFields).not.toHaveBeenCalled();
  });

  it('reports a missing food', async () => {
    vi.mocked(foodRepository.getFoodOwnerId).mockResolvedValue(null as never);
    await expect(findOpenFoodFactsPhoto(USER_ID, FOOD_ID)).rejects.toThrow(
      'Food not found.'
    );
  });
});
