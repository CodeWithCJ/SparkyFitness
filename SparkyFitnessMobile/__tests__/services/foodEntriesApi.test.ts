import { getDeviceTimezone } from '../../src/utils/dateUtils';
import {
  createFoodEntry,
  updateFoodEntry,
  deleteFoodEntry,
  copyFoodEntries,
  copyFoodEntriesFromYesterday,
  copyReviewedFoodEntriesFromUser,
  copySelectedFoodEntriesFromUser,
  copyReviewedFoodEntriesToUser,
  copySelectedFoodEntriesToUser,
  calculateCaloriesConsumed,
  calculateProtein,
  calculateCarbs,
  calculateFat,
  calculateFiber,
  fetchLastLoggedPortion,
} from '../../src/services/api/foodEntriesApi';
import type {
  CreateFoodEntryPayload,
  UpdateFoodEntryPayload,
} from '../../src/services/api/foodEntriesApi';
import {
  getActiveServerConfig,
  ServerConfig,
} from '../../src/services/storage';
import type { FoodEntry } from '../../src/types/foodEntries';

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

describe('foodEntriesApi', () => {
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

  describe('createFoodEntry', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    const linkedPayload: CreateFoodEntryPayload = {
      meal_type_id: 'meal-1',
      quantity: 200,
      unit: 'g',
      entry_date: '2024-06-15',
      food_id: 'food-1',
      variant_id: 'variant-1',
    };

    test('sends POST request to /api/food-entries/', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ id: 'new-entry-1' }),
      });

      await createFoodEntry(linkedPayload);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/food-entries/',
        expect.objectContaining({
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-api-key-12345',

            'X-Meal-Model-Version': '2',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(linkedPayload),
        })
      );
    });

    test('returns parsed JSON response on success', async () => {
      const responseData = { id: 'new-entry-1', food_id: 'food-1' };
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(responseData),
      });

      const result = await createFoodEntry(linkedPayload);

      expect(result).toEqual(responseData);
    });

    test('throws error on non-OK response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 400,
        text: () => Promise.resolve('Bad Request'),
      });

      await expect(createFoodEntry(linkedPayload)).rejects.toThrow(
        'Server error: 400 - Bad Request'
      );
    });

    test('throws error when no server config exists', async () => {
      mockGetActiveServerConfig.mockResolvedValue(null);

      await expect(createFoodEntry(linkedPayload)).rejects.toThrow(
        'Server configuration not found.'
      );
    });
  });

  describe('calculateCaloriesConsumed', () => {
    test('returns 0 for empty array', () => {
      expect(calculateCaloriesConsumed([])).toBe(0);
    });

    test('calculates calories with formula: (calories * quantity) / serving_size', () => {
      const entries: FoodEntry[] = [
        {
          id: '1',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 5,
          dietary_fiber: 2,
          quantity: 2,
          serving_size: 1,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
      ];
      expect(calculateCaloriesConsumed(entries)).toBe(400); // (200 * 2) / 1
    });

    test('handles fractional serving sizes', () => {
      const entries: FoodEntry[] = [
        {
          id: '1',
          calories: 100,
          protein: 10,
          carbs: 20,
          fat: 5,
          dietary_fiber: 2,
          quantity: 1,
          serving_size: 2,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
      ];
      expect(calculateCaloriesConsumed(entries)).toBe(50); // (100 * 1) / 2
    });

    test('sums multiple entries', () => {
      const entries: FoodEntry[] = [
        {
          id: '1',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 5,
          dietary_fiber: 2,
          quantity: 1,
          serving_size: 1,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
        {
          id: '2',
          calories: 300,
          protein: 15,
          carbs: 30,
          fat: 10,
          dietary_fiber: 3,
          quantity: 2,
          serving_size: 1,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
      ];
      expect(calculateCaloriesConsumed(entries)).toBe(800); // 200 + 600
    });

    test('skips entries with serving_size of 0', () => {
      const entries: FoodEntry[] = [
        {
          id: '1',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 5,
          dietary_fiber: 2,
          quantity: 1,
          serving_size: 0,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
        {
          id: '2',
          calories: 100,
          protein: 5,
          carbs: 10,
          fat: 2,
          dietary_fiber: 1,
          quantity: 1,
          serving_size: 1,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
      ];
      expect(calculateCaloriesConsumed(entries)).toBe(100);
    });
  });

  describe('calculateProtein', () => {
    test('returns 0 for empty array', () => {
      expect(calculateProtein([])).toBe(0);
    });

    test('calculates protein with formula: (protein * quantity) / serving_size', () => {
      const entries: FoodEntry[] = [
        {
          id: '1',
          calories: 200,
          protein: 25,
          carbs: 20,
          fat: 5,
          dietary_fiber: 2,
          quantity: 2,
          serving_size: 1,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
      ];
      expect(calculateProtein(entries)).toBe(50); // (25 * 2) / 1
    });

    test('skips entries with serving_size of 0', () => {
      const entries: FoodEntry[] = [
        {
          id: '1',
          calories: 200,
          protein: 25,
          carbs: 20,
          fat: 5,
          dietary_fiber: 2,
          quantity: 1,
          serving_size: 0,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
        {
          id: '2',
          calories: 100,
          protein: 10,
          carbs: 10,
          fat: 2,
          dietary_fiber: 1,
          quantity: 1,
          serving_size: 1,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
      ];
      expect(calculateProtein(entries)).toBe(10);
    });
  });

  describe('calculateCarbs', () => {
    test('returns 0 for empty array', () => {
      expect(calculateCarbs([])).toBe(0);
    });

    test('calculates carbs with formula: (carbs * quantity) / serving_size', () => {
      const entries: FoodEntry[] = [
        {
          id: '1',
          calories: 200,
          protein: 10,
          carbs: 30,
          fat: 5,
          dietary_fiber: 2,
          quantity: 2,
          serving_size: 1,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
      ];
      expect(calculateCarbs(entries)).toBe(60); // (30 * 2) / 1
    });
  });

  describe('calculateFat', () => {
    test('returns 0 for empty array', () => {
      expect(calculateFat([])).toBe(0);
    });

    test('calculates fat with formula: (fat * quantity) / serving_size', () => {
      const entries: FoodEntry[] = [
        {
          id: '1',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 15,
          dietary_fiber: 2,
          quantity: 2,
          serving_size: 1,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
      ];
      expect(calculateFat(entries)).toBe(30); // (15 * 2) / 1
    });
  });

  describe('calculateFiber', () => {
    test('returns 0 for empty array', () => {
      expect(calculateFiber([])).toBe(0);
    });

    test('calculates fiber with formula: (dietary_fiber * quantity) / serving_size', () => {
      const entries: FoodEntry[] = [
        {
          id: '1',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 5,
          dietary_fiber: 8,
          quantity: 2,
          serving_size: 1,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
      ];
      expect(calculateFiber(entries)).toBe(16); // (8 * 2) / 1
    });

    test('skips entry when dietary_fiber is undefined', () => {
      const entries: FoodEntry[] = [
        {
          id: '1',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 5,
          dietary_fiber: undefined as any,
          quantity: 1,
          serving_size: 1,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
        {
          id: '2',
          calories: 100,
          protein: 5,
          carbs: 10,
          fat: 2,
          dietary_fiber: 4,
          quantity: 1,
          serving_size: 1,
          meal_type: 'lunch',
          unit: 'g',
          entry_date: '2024-06-15',
        },
      ];
      expect(calculateFiber(entries)).toBe(4);
    });
  });

  describe('updateFoodEntry', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    const testPayload: UpdateFoodEntryPayload = {
      quantity: 150,
      unit: 'g',
      meal_type_id: 'meal-2',
    };

    test('sends PUT to /api/food-entries/:id with JSON body', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ id: 'entry-1' }),
      });

      await updateFoodEntry('entry-1', testPayload);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/food-entries/entry-1',
        expect.objectContaining({
          method: 'PUT',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify(testPayload),
        })
      );
    });

    test('returns parsed JSON on success', async () => {
      const responseData = {
        id: 'entry-1',
        calories: 200,
        protein: 10,
        carbs: 20,
        fat: 5,
        dietary_fiber: 2,
        quantity: 150,
        serving_size: 100,
        meal_type: 'dinner',
        unit: 'g',
        entry_date: '2024-06-15',
      };
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(responseData),
      });

      const result = await updateFoodEntry('entry-1', testPayload);

      expect(result).toEqual(responseData);
    });

    test('throws on non-OK response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 404,
        text: () => Promise.resolve('Not Found'),
      });

      await expect(updateFoodEntry('entry-1', testPayload)).rejects.toThrow(
        'Server error: 404 - Not Found'
      );
    });

    test('throws when no server config', async () => {
      mockGetActiveServerConfig.mockResolvedValue(null);

      await expect(updateFoodEntry('entry-1', testPayload)).rejects.toThrow(
        'Server configuration not found.'
      );
    });
  });

  describe('deleteFoodEntry', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    test('sends DELETE to /api/food-entries/:id', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        status: 204,
        headers: { get: () => null },
      });

      await deleteFoodEntry('entry-1');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/food-entries/entry-1',
        expect.objectContaining({ method: 'DELETE' })
      );
    });

    test('resolves on success (returns void)', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        status: 204,
        headers: { get: () => null },
      });

      await expect(deleteFoodEntry('entry-1')).resolves.toBeUndefined();
    });

    test('throws on non-OK response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 403,
        text: () => Promise.resolve('Forbidden'),
      });

      await expect(deleteFoodEntry('entry-1')).rejects.toThrow(
        'Server error: 403 - Forbidden'
      );
    });

    test('throws when no server config', async () => {
      mockGetActiveServerConfig.mockResolvedValue(null);

      await expect(deleteFoodEntry('entry-1')).rejects.toThrow(
        'Server configuration not found.'
      );
    });
  });

  describe('copyFoodEntries', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    const payload = {
      sourceDate: '2024-06-15',
      sourceMealType: 'breakfast',
      targetDate: '2024-06-16',
      targetMealType: 'lunch',
    };

    test('sends the device timezone for both current-time copy actions', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({ ok: true, json: async () => [] });
      const yesterday = { mealType: 'lunch', targetDate: payload.targetDate };
      await copyFoodEntries({ ...payload, useCurrentTime: true });
      await copyFoodEntriesFromYesterday({
        ...yesterday,
        useCurrentTime: true,
      });
      for (const body of [payload, yesterday]) {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            body: JSON.stringify({
              ...body,
              useCurrentTime: true,
              copyTimezone: getDeviceTimezone(),
            }),
          })
        );
      }
    });

    test('sends POST to /api/food-entries/copy with JSON body', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve([]),
      });

      await copyFoodEntries(payload);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/food-entries/copy',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify(payload),
        })
      );
    });

    test('resolves on success (returns void)', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve([{ id: 'copied-1' }]),
      });

      await expect(copyFoodEntries(payload)).resolves.toBeUndefined();
    });

    test('throws on non-OK response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 403,
        text: () => Promise.resolve('Forbidden'),
      });

      await expect(copyFoodEntries(payload)).rejects.toThrow(
        'Server error: 403 - Forbidden'
      );
    });

    test('throws when no server config', async () => {
      mockGetActiveServerConfig.mockResolvedValue(null);

      await expect(copyFoodEntries(payload)).rejects.toThrow(
        'Server configuration not found.'
      );
    });
  });

  describe('family copies', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    const wholeMealPayload = {
      familyUserId: 'member-b',
      sourceDate: '2026-08-23',
      sourceMealType: 'breakfast',
      targetDate: '2026-08-24',
      targetMealType: 'lunch',
      entries: [{ entryId: 'entry-1', sourceFingerprint: 'snapshot' }],
    };

    const selectedPayload = {
      familyUserId: 'member-b',
      sourceDate: '2026-08-23',
      targetDate: '2026-08-24',
      targetMealType: 'lunch',
      entries: [
        { entryId: 'entry-1', quantity: 150, sourceFingerprint: 'snapshot' },
      ],
    };

    test.each([
      [
        'copy-reviewed-to-user',
        copyReviewedFoodEntriesToUser,
        wholeMealPayload,
      ],
      ['copy-selected-to-user', copySelectedFoodEntriesToUser, selectedPayload],
    ] as const)(
      'posts %s with the recipient and reviewed entries without a source-user override',
      async (endpoint, copy, payload) => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          status: 204,
          headers: { get: () => null },
        });
        await copy(payload);
        expect(mockFetch).toHaveBeenCalledWith(
          `https://example.com/api/food-entries/${endpoint}`,
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify(payload),
          })
        );
      }
    );

    test('posts a reviewed whole family meal with its exact snapshot', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        status: 204,
        headers: { get: () => null },
      });

      await copyReviewedFoodEntriesFromUser(wholeMealPayload);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/food-entries/copy-reviewed-from-user',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify(wholeMealPayload),
        })
      );
    });

    test('posts selected family entry IDs and quantities', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        status: 204,
        headers: { get: () => null },
      });

      await copySelectedFoodEntriesFromUser(selectedPayload);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/food-entries/copy-selected-from-user',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify(selectedPayload),
        })
      );
    });
  });

  describe('fetchLastLoggedPortion', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    test('reads the amount and unit last logged for the food', async () => {
      const portion = { quantity: 2.5, unit: 'cup', variant_id: 'var-1' };
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(portion),
      });

      const result = await fetchLastLoggedPortion('food-1');

      expect(result).toEqual(portion);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/food-entries/last-portion/food-1',
        expect.objectContaining({ method: 'GET' })
      );
    });

    test('reads a food never logged on its own (null body) as null', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(null),
      });

      await expect(fetchLastLoggedPortion('food-1')).resolves.toBeNull();
    });

    test('reads a server without the endpoint (404) as null', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 404,
        text: () => Promise.resolve('Not Found'),
      });

      await expect(fetchLastLoggedPortion('food-1')).resolves.toBeNull();
    });

    test('lets any other failure through, so the screen keeps its normal start', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 500,
        text: () => Promise.resolve('boom'),
      });

      await expect(fetchLastLoggedPortion('food-1')).rejects.toThrow();
    });
  });
});
