import {
  fetchFoods,
  searchFoods,
  fetchFoodVariants,
  saveFood,
  deleteFood,
  updateFoodEntriesSnapshot,
  applyExplicitSharing,
} from '../../src/services/api/foodsApi';
import type { SaveFoodPayload } from '../../src/services/api/foodsApi';
import {
  getActiveServerConfig,
  ServerConfig,
} from '../../src/services/storage';

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
  proxyHeadersToRecord: jest.requireActual('../../src/services/storage')
    .proxyHeadersToRecord,
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

const mockGetActiveServerConfig = getActiveServerConfig as jest.MockedFunction<
  typeof getActiveServerConfig
>;

describe('foodsApi', () => {
  const mockFetch = jest.fn();

  beforeEach(() => {
    jest.resetAllMocks();
    global.fetch = mockFetch;
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('fetchFoods', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    test('throws error when no server config exists', async () => {
      mockGetActiveServerConfig.mockResolvedValue(null);

      await expect(fetchFoods()).rejects.toThrow(
        'Server configuration not found.'
      );
    });

    test('sends GET request to /api/foods', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ recentFoods: [], topFoods: [] }),
      });

      await fetchFoods();

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/foods',
        expect.objectContaining({
          method: 'GET',
          headers: {
            Authorization: 'Bearer test-api-key-12345',

            'X-Meal-Model-Version': '2',
          },
        })
      );
    });

    test('removes trailing slash from URL before making request', async () => {
      mockGetActiveServerConfig.mockResolvedValue({
        ...testConfig,
        url: 'https://example.com/',
      });
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ recentFoods: [], topFoods: [] }),
      });

      await fetchFoods();

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/foods',
        expect.anything()
      );
    });

    test('returns parsed JSON response on success', async () => {
      const responseData = {
        recentFoods: [
          {
            id: '1',
            name: 'Banana',
            brand: null,
            is_custom: false,
            default_variant: {
              serving_size: 1,
              serving_unit: 'medium',
              calories: 105,
              protein: 1.3,
              carbs: 27,
              fat: 0.4,
            },
          },
        ],
        topFoods: [
          {
            id: '2',
            name: 'Chicken Breast',
            brand: 'Generic',
            is_custom: false,
            usage_count: 15,
            default_variant: {
              serving_size: 100,
              serving_unit: 'g',
              calories: 165,
              protein: 31,
              carbs: 0,
              fat: 3.6,
            },
          },
        ],
      };
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(responseData),
      });

      const result = await fetchFoods();

      expect(result).toEqual(responseData);
    });

    test('throws error on non-OK response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 401,
        text: () => Promise.resolve('Unauthorized'),
      });

      await expect(fetchFoods()).rejects.toThrow(
        'Server error: 401 - Unauthorized'
      );
    });

    test('rethrows on network failure', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockRejectedValue(new Error('Network request failed'));

      await expect(fetchFoods()).rejects.toThrow('Network request failed');
    });
  });

  describe('searchFoods', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    test('sends GET with correct query params', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ foods: [], totalCount: 0 }),
      });

      await searchFoods('banana');

      const calledUrl: string = mockFetch.mock.calls[0][0];
      const url = new URL(calledUrl);
      expect(url.pathname).toBe('/api/foods/foods-paginated');
      expect(url.searchParams.get('searchTerm')).toBe('banana');
      expect(url.searchParams.get('currentPage')).toBe('1');
      expect(url.searchParams.get('itemsPerPage')).toBe('20');
      expect(url.searchParams.get('sortBy')).toBe('name:asc');
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ method: 'GET' })
      );
    });

    test('returns parsed JSON on success', async () => {
      const responseData = {
        foods: [
          {
            id: '1',
            name: 'Banana',
            brand: null,
            is_custom: false,
            default_variant: {
              serving_size: 1,
              serving_unit: 'medium',
              calories: 105,
              protein: 1.3,
              carbs: 27,
              fat: 0.4,
            },
          },
        ],
        totalCount: 1,
      };
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(responseData),
      });

      const result = await searchFoods('banana');

      expect(result).toEqual(responseData);
    });

    test('throws on non-OK response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 500,
        text: () => Promise.resolve('Internal Server Error'),
      });

      await expect(searchFoods('banana')).rejects.toThrow(
        'Server error: 500 - Internal Server Error'
      );
    });

    test('throws when no server config', async () => {
      mockGetActiveServerConfig.mockResolvedValue(null);

      await expect(searchFoods('banana')).rejects.toThrow(
        'Server configuration not found.'
      );
    });
  });

  describe('fetchFoodVariants', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    test('sends GET with food_id query param', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve([]),
      });

      await fetchFoodVariants('food-abc');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/foods/food-variants?food_id=food-abc',
        expect.objectContaining({ method: 'GET' })
      );
    });

    test('returns parsed JSON on success', async () => {
      const responseData = [
        {
          id: 'v1',
          food_id: 'food-abc',
          serving_size: 100,
          serving_unit: 'g',
          calories: 165,
          protein: 31,
          carbs: 0,
          fat: 3.6,
        },
      ];
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(responseData),
      });

      const result = await fetchFoodVariants('food-abc');

      expect(result).toEqual(responseData);
    });

    test('throws on non-OK response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 404,
        text: () => Promise.resolve('Not Found'),
      });

      await expect(fetchFoodVariants('food-abc')).rejects.toThrow(
        'Server error: 404 - Not Found'
      );
    });

    test('throws when no server config', async () => {
      mockGetActiveServerConfig.mockResolvedValue(null);

      await expect(fetchFoodVariants('food-abc')).rejects.toThrow(
        'Server configuration not found.'
      );
    });
  });

  describe('deleteFood', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    test('defaults to mode=delete, which keeps the diary', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ message: 'Food deleted permanently.' }),
      });

      await deleteFood('food-abc');

      // The default must never be delete_with_history: a caller that forgets to
      // pass a mode should remove the library row, not destroy logged entries.
      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/foods/food-abc?mode=delete',
        expect.objectContaining({
          method: 'DELETE',
          headers: {
            Authorization: 'Bearer test-api-key-12345',

            'X-Meal-Model-Version': '2',
          },
        })
      );
    });

    test.each(['hide', 'delete', 'delete_with_history'] as const)(
      'sends mode=%s when asked for it',
      async (mode) => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ message: 'ok' }),
        });

        await deleteFood('food-abc', mode);

        expect(mockFetch).toHaveBeenCalledWith(
          `https://example.com/api/foods/food-abc?mode=${mode}`,
          expect.objectContaining({ method: 'DELETE' })
        );
      }
    );

    test('returns parsed JSON response on success', async () => {
      const responseData = { message: 'Food deleted permanently.' };
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(responseData),
      });

      const result = await deleteFood('food-abc');

      expect(result).toEqual(responseData);
    });

    test('throws error on non-OK response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 404,
        text: () => Promise.resolve('Not Found'),
      });

      await expect(deleteFood('food-abc')).rejects.toThrow(
        'Server error: 404 - Not Found'
      );
    });
  });

  describe('saveFood', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    const testPayload: SaveFoodPayload = {
      name: 'Oats',
      brand: null,
      serving_size: 40,
      serving_unit: 'g',
      calories: 150,
      protein: 5,
      carbs: 27,
      fat: 3,
    };

    test('sends POST to /api/foods with JSON body', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            id: 'new-food-1',
            ...testPayload,
            is_custom: true,
            default_variant: {
              serving_size: 40,
              serving_unit: 'g',
              calories: 150,
              protein: 5,
              carbs: 27,
              fat: 3,
            },
          }),
      });

      await saveFood(testPayload);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/foods',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify(testPayload),
        })
      );
    });

    test('returns parsed JSON on success', async () => {
      const responseData = {
        id: 'new-food-1',
        name: 'Oats',
        brand: null,
        is_custom: true,
        default_variant: {
          serving_size: 40,
          serving_unit: 'g',
          calories: 150,
          protein: 5,
          carbs: 27,
          fat: 3,
        },
      };
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(responseData),
      });

      const result = await saveFood(testPayload);

      expect(result).toEqual(responseData);
    });

    test('throws on non-OK response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 400,
        text: () => Promise.resolve('Bad Request'),
      });

      await expect(saveFood(testPayload)).rejects.toThrow(
        'Server error: 400 - Bad Request'
      );
    });

    test('throws when no server config', async () => {
      mockGetActiveServerConfig.mockResolvedValue(null);

      await expect(saveFood(testPayload)).rejects.toThrow(
        'Server configuration not found.'
      );
    });
  });

  describe('updateFoodEntriesSnapshot', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    test('posts the food id to /api/foods/update-snapshot', async () => {
      // Opt-in only: this is the single endpoint that rewrites the nutrition
      // snapshot on already-logged diary entries. Nothing else in the food
      // edit flow touches history.
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({}),
      });

      await updateFoodEntriesSnapshot('food-abc');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/foods/update-snapshot',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ foodId: 'food-abc', syncImages: true }),
        })
      );
    });

    test('omits variantId entirely when not supplied, so all variants sync', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({}),
      });

      await updateFoodEntriesSnapshot('food-abc');

      const body = JSON.parse(
        (mockFetch.mock.calls[0][1] as { body: string }).body
      );
      expect(body).not.toHaveProperty('variantId');
    });

    test('scopes to a single variant when one is given', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({}),
      });

      await updateFoodEntriesSnapshot('food-abc', 'variant-1');

      const body = JSON.parse(
        (mockFetch.mock.calls[0][1] as { body: string }).body
      );
      expect(body).toEqual({
        foodId: 'food-abc',
        variantId: 'variant-1',
        syncImages: true,
      });
    });

    test('sends syncImages false for a nutrition-only sync', async () => {
      // The "Update nutrition only" choice: past entries get the new numbers
      // and every entry keeps the photo it is showing, custom or inherited.
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({}),
      });

      await updateFoodEntriesSnapshot('food-abc', undefined, false);

      const body = JSON.parse(
        (mockFetch.mock.calls[0][1] as { body: string }).body
      );
      expect(body).toEqual({ foodId: 'food-abc', syncImages: false });
    });
  });

  describe('applyExplicitSharing (#2435)', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };
    const food = (shared: unknown) =>
      ({
        id: 'food-1',
        name: 'Oats',
        shared_with_public: shared,
        default_variant: { id: 'variant-1' },
      }) as any;

    it('applies a share choice to a food the server matched and kept as it was', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({ id: 'food-1', shared_with_public: false }),
      });

      const result = await applyExplicitSharing(food(true), false);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/foods/food-1',
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify({ shared_with_public: false }),
        })
      );
      expect(result.shared_with_public).toBe(false);
      expect(result.default_variant).toEqual({ id: 'variant-1' });
    });

    it.each([
      ['no explicit choice', food(true), undefined],
      ['a food that already has the choice', food(false), false],
      ['a food whose sharing is not known', food(undefined), true],
    ])('leaves %s alone', async (_name, saved, choice) => {
      const result = await applyExplicitSharing(saved, choice);
      expect(result).toBe(saved);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });
});
