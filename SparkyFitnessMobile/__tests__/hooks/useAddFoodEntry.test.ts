import { renderHook, waitFor, act } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import { useAddFoodEntry } from '../../src/hooks/useAddFoodEntry';
import { createFoodEntry } from '../../src/services/api/foodEntriesApi';
import {
  createFoodVariant,
  fetchFoodVariants,
  saveFood,
  updateFood,
} from '../../src/services/api/foodsApi';
import { setFoodEntryImages } from '../../src/services/api/entryImagesApi';
import {
  createTestQueryClient,
  createQueryWrapper,
  type QueryClient,
} from './queryTestUtils';
import type { FoodItem, FoodVariantDetail } from '../../src/types/foods';
import * as account from '../../src/offline/accountGeneration';
import {
  foodDetailQueryKey,
  foodVariantsQueryKey,
} from '../../src/hooks/queryKeys';
import type { FoodEntry } from '../../src/types/foodEntries';

jest.mock('../../src/services/api/foodEntriesApi', () => ({
  createFoodEntry: jest.fn(),
}));

jest.mock('../../src/services/api/foodsApi', () => {
  const updateFood = jest.fn();
  return {
    createFoodVariant: jest.fn(),
    fetchFoodVariants: jest.fn(),
    saveFood: jest.fn(),
    updateFood,
    // The real function is tested in foodsApi.test.ts; this applies an explicit share choice
    // through this file's updateFood mock.
    applyExplicitSharing: jest.fn(async (saved: any, shared?: boolean) => {
      if (
        shared === undefined ||
        typeof saved.shared_with_public !== 'boolean' ||
        saved.shared_with_public === shared
      ) {
        return saved;
      }
      const updated: any = await (updateFood as any)(saved.id, {
        shared_with_public: shared,
      });
      return { ...saved, ...updated, default_variant: saved.default_variant };
    }),
  };
});

jest.mock('../../src/services/api/entryImagesApi', () => ({
  setFoodEntryImages: jest.fn(),
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

const mockCreateFoodEntry = createFoodEntry as jest.MockedFunction<
  typeof createFoodEntry
>;
const mockCreateFoodVariant = createFoodVariant as jest.MockedFunction<
  typeof createFoodVariant
>;
const mockFetchFoodVariants = fetchFoodVariants as jest.MockedFunction<
  typeof fetchFoodVariants
>;
const mockSaveFood = saveFood as jest.MockedFunction<typeof saveFood>;
const mockUpdateFood = updateFood as jest.MockedFunction<typeof updateFood>;
const mockSetFoodEntryImages = setFoodEntryImages as jest.MockedFunction<
  typeof setFoodEntryImages
>;

function makeStoredVariant(
  id: string,
  servingUnit: string,
  calories: number
): FoodVariantDetail {
  return {
    id,
    food_id: 'food-1',
    serving_size: 1,
    serving_unit: servingUnit,
    calories,
    protein: 1,
    carbs: 10,
    fat: 1,
  } as FoodVariantDetail;
}

describe('useAddFoodEntry', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = createTestQueryClient();
    mockSaveFood.mockReset();
    mockCreateFoodVariant.mockReset();
    mockFetchFoodVariants.mockReset();
    mockFetchFoodVariants.mockResolvedValue([]);
  });

  afterEach(() => {
    queryClient.clear();
  });

  test('awaits all deferred servings even when one fails, without failing the saved diary entry', async () => {
    const entry = {
      id: 'entry-1',
      food_id: 'food-1',
      variant_id: 'variant-1',
      meal_type: 'breakfast',
      quantity: 1,
      unit: 'bar',
      entry_date: '2026-04-23',
      serving_size: 1,
      calories: 200,
    };
    mockCreateFoodEntry.mockResolvedValue(entry);
    const variant = makeStoredVariant('equivalent-2', 'kg', 200);
    const cachedKeys = [
      foodVariantsQueryKey(entry.food_id),
      foodDetailQueryKey(entry.food_id),
      ['foodSearch', 'cached-foods'],
      ['foodsLibrary', 'cached-foods'],
    ] as const;

    for (const queryKey of cachedKeys) {
      queryClient.setQueryData(queryKey, []);
    }
    let finish!: (value: FoodVariantDetail) => void;
    mockCreateFoodVariant
      .mockRejectedValueOnce(new Error('variant failed'))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
    const onSuccess = jest.fn();
    const { result } = renderHook(() => useAddFoodEntry({ onSuccess }), {
      wrapper: createQueryWrapper(queryClient),
    });
    const nutrition = {
      calories: 200,
      protein: 20,
      carbs: 22,
      fat: 7,
      custom_nutrients: { Magnesium: 0, Selenium: 0.000042 },
    };
    try {
      await act(async () => {
        result.current.addEntry({
          createEntryPayload: {
            food_id: entry.food_id,
            variant_id: entry.variant_id,
            meal_type_id: 'breakfast',
            quantity: 1,
            unit: 'bar',
            entry_date: entry.entry_date,
          },
          deferredEquivalentVariants: [
            { ...nutrition, serving_size: 50, serving_unit: 'g' },
            { ...nutrition, serving_size: 0.05, serving_unit: 'kg' },
          ],
        });
      });
      await waitFor(() => {
        expect(mockCreateFoodVariant).toHaveBeenCalledTimes(2);

        const mutations = queryClient.getMutationCache().getAll();
        expect(mutations).toHaveLength(1);
        expect(mutations[0]?.state.status).toBe('pending');

        expect(result.current.isPending).toBe(true);
        expect(onSuccess).not.toHaveBeenCalled();
      });

      for (const queryKey of cachedKeys) {
        expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(false);
      }
      await act(async () => {
        finish(variant);
      });
      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalledWith(entry, 'none');

        const mutations = queryClient.getMutationCache().getAll();
        expect(mutations).toHaveLength(1);
        expect(mutations[0]?.state.status).toBe('success');

        expect(result.current.isPending).toBe(false);
      });

      for (const queryKey of cachedKeys) {
        expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);
      }
      expect(mockCreateFoodEntry).toHaveBeenCalledTimes(1);
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text1: 'Some equivalent units could not be saved',
        })
      );
      expect(Toast.show).not.toHaveBeenCalledWith(
        expect.objectContaining({
          text1: 'Failed to add food',
        })
      );
    } finally {
      if (finish)
        await act(async () => {
          finish(variant);
        });
    }
  });

  test('does not create deferred servings until a diary submission succeeds', async () => {
    const entry = {
      id: 'entry-1',
      food_id: 'food-1',
      variant_id: 'variant-1',
      meal_type: 'breakfast',
      quantity: 1,
      unit: 'bar',
      entry_date: '2026-04-23',
      serving_size: 1,
      calories: 200,
    };
    mockCreateFoodEntry
      .mockRejectedValueOnce(new Error('entry failed'))
      .mockResolvedValueOnce(entry);
    mockCreateFoodVariant.mockResolvedValue(
      makeStoredVariant('equivalent', 'g', 200)
    );
    const onSuccess = jest.fn();
    const { result } = renderHook(() => useAddFoodEntry({ onSuccess }), {
      wrapper: createQueryWrapper(queryClient),
    });
    const input: Parameters<typeof result.current.addEntryAsync>[0] = {
      createEntryPayload: {
        food_id: entry.food_id,
        variant_id: entry.variant_id,
        meal_type_id: 'breakfast',
        quantity: 1,
        unit: 'bar',
        entry_date: entry.entry_date,
      },
      deferredEquivalentVariants: [
        {
          serving_size: 50,
          serving_unit: 'g',
          calories: 200,
          protein: 20,
          carbs: 22,
          fat: 7,
          custom_nutrients: { Magnesium: 60 },
        },
      ],
    };
    await act(async () => {
      await expect(result.current.addEntryAsync(input)).rejects.toThrow(
        'entry failed'
      );
    });
    expect(mockCreateFoodVariant).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    await act(async () => {
      await expect(result.current.addEntryAsync(input)).resolves.toEqual(entry);
    });
    expect(mockCreateFoodVariant).toHaveBeenCalledTimes(1);
    expect(mockCreateFoodVariant).toHaveBeenCalledWith({
      ...input.deferredEquivalentVariants?.[0],
      food_id: entry.food_id,
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  test('does not start deferred variant writes after the account changes', async () => {
    const entry = {
      id: 'entry-1',
      food_id: 'food-1',
      variant_id: 'variant-1',
      meal_type: 'breakfast',
      quantity: 1,
      unit: 'bar',
      entry_date: '2026-04-23',
      serving_size: 1,
      calories: 200,
    };
    const generation = jest
      .spyOn(account, 'accountGeneration')
      .mockReturnValue(1);
    const onSuccess = jest.fn();
    mockCreateFoodEntry.mockImplementationOnce(async () => {
      generation.mockReturnValue(2);
      return entry;
    });
    const { result } = renderHook(() => useAddFoodEntry({ onSuccess }), {
      wrapper: createQueryWrapper(queryClient),
    });
    try {
      await act(async () => {
        await expect(
          result.current.addEntryAsync({
            createEntryPayload: {
              food_id: entry.food_id,
              variant_id: entry.variant_id,
              meal_type_id: 'breakfast',
              quantity: 1,
              unit: 'bar',
              entry_date: entry.entry_date,
            },
            deferredEquivalentVariants: [
              {
                serving_size: 50,
                serving_unit: 'g',
                calories: 200,
                protein: 20,
                carbs: 22,
                fat: 7,
              },
            ],
          })
        ).resolves.toEqual(entry);
      });
      expect(mockCreateFoodVariant).not.toHaveBeenCalled();
      expect(onSuccess).not.toHaveBeenCalled();
    } finally {
      generation.mockRestore();
    }
  });

  test.each(['fresh', 'failed', 'cached'] as const)(
    'checkpoints only a fresh successful food save: %s',
    async (scenario) => {
      const reference: FoodVariantDetail = {
        id: 'grams',
        food_id: 'food-1',
        serving_size: 100,
        serving_unit: 'g',
        calories: 200,
        protein: 10,
        carbs: 20,
        fat: 5,
      };
      const saved: FoodItem = {
        id: 'food-1',
        name: 'Food',
        brand: null,
        is_custom: true,
        default_variant: reference,
      };
      mockSaveFood.mockResolvedValue(saved);
      mockFetchFoodVariants.mockResolvedValue([reference]);
      let checkpoint: FoodItem | undefined;
      mockCreateFoodEntry.mockImplementation(async (payload) => {
        if (scenario === 'fresh') expect(checkpoint).toEqual(saved);
        return {
          id: 'entry-1',
          food_id: payload.food_id,
          variant_id: payload.variant_id,
          meal_type: 'breakfast',
          quantity: payload.quantity,
          unit: payload.unit,
          entry_date: payload.entry_date,
          serving_size: 100,
          calories: 200,
        };
      });
      const { result } = renderHook(
        () =>
          useAddFoodEntry({
            onFoodSaved: (food) => {
              checkpoint = food;
            },
          }),
        { wrapper: createQueryWrapper(queryClient) }
      );
      const input: Parameters<typeof result.current.addEntryAsync>[0] = {
        saveFoodPayload: {
          name: 'Food',
          brand: null,
          serving_size: 100,
          serving_unit: 'g',
          calories: 200,
          protein: 10,
          carbs: 20,
          fat: 5,
          is_custom: true,
        },
        ...(scenario === 'cached' ? { savedFood: saved } : {}),
        createEntryPayload: {
          meal_type_id: 'breakfast',
          quantity: 100,
          unit: 'g',
          entry_date: '2026-04-23',
        },
      };
      if (scenario === 'failed') {
        mockSaveFood.mockRejectedValue(new Error('offline'));
        await act(async () => {
          await expect(result.current.addEntryAsync(input)).rejects.toThrow(
            'offline'
          );
        });
        expect(mockCreateFoodEntry).not.toHaveBeenCalled();
      } else {
        await act(async () => {
          await result.current.addEntryAsync(input);
        });
      }
      expect(checkpoint).toEqual(scenario === 'fresh' ? saved : undefined);
      if (scenario === 'cached') expect(mockSaveFood).not.toHaveBeenCalled();
    }
  );

  test('invalidates recent meals when a meal entry is logged', async () => {
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    mockCreateFoodEntry.mockResolvedValue({
      id: 'entry-1',
      meal_id: 'meal-1',
      meal_type: 'breakfast',
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'serving',
      entry_date: '2026-04-25',
      food_name: 'Overnight Oats',
      brand_name: null,
      serving_size: 1,
      serving_unit: 'serving',
      calories: 350,
      protein: 20,
      carbs: 40,
      fat: 10,
    });

    const { result } = renderHook(() => useAddFoodEntry(), {
      wrapper: createQueryWrapper(queryClient),
    });

    act(() => {
      result.current.addEntry({
        createEntryPayload: {
          meal_type_id: 'meal-type-1',
          meal_id: 'meal-1',
          quantity: 1,
          unit: 'serving',
          entry_date: '2026-04-25',
        },
      });
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['recentMeals'],
        refetchType: 'all',
      });
    });

    invalidateSpy.mockRestore();
  });

  test('does not invalidate recent meals for a standalone food entry', async () => {
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    mockCreateFoodEntry.mockResolvedValue({
      id: 'entry-1',
      food_id: 'food-1',
      meal_type: 'breakfast',
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'serving',
      entry_date: '2026-04-25',
      food_name: 'Apple',
      brand_name: null,
      serving_size: 1,
      serving_unit: 'medium',
      calories: 95,
      protein: 1,
      carbs: 25,
      fat: 0,
    });

    const { result } = renderHook(() => useAddFoodEntry(), {
      wrapper: createQueryWrapper(queryClient),
    });

    act(() => {
      result.current.addEntry({
        createEntryPayload: {
          meal_type_id: 'meal-type-1',
          food_id: 'food-1',
          variant_id: 'variant-1',
          quantity: 1,
          unit: 'medium',
          entry_date: '2026-04-25',
        },
      });
    });

    await waitFor(() => {
      expect(mockCreateFoodEntry).toHaveBeenCalled();
    });
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: ['recentMeals'],
      refetchType: 'all',
    });

    invalidateSpy.mockRestore();
  });

  describe('a share choice for a new food (#2435)', () => {
    const baseInput = (explicitSharing?: boolean) =>
      ({
        saveFoodPayload: {
          name: 'Greek Yogurt',
          brand: null,
          serving_size: 100,
          serving_unit: 'g',
          calories: 60,
          protein: 10,
          carbs: 4,
          fat: 0,
          is_custom: true,
          shared_with_public: explicitSharing ?? false,
          barcode: '0123456789012',
        },
        ...(explicitSharing === undefined ? {} : { explicitSharing }),
        createEntryPayload: {
          meal_type_id: 'breakfast',
          quantity: 100,
          unit: 'g',
          entry_date: '2026-04-23',
        },
      }) as Parameters<ReturnType<typeof useAddFoodEntry>['addEntryAsync']>[0];
    // The server matched the food the person already had, with its own sharing.
    const matchedFood = (shared: boolean) =>
      ({
        id: 'food-1',
        name: 'Greek Yogurt',
        shared_with_public: shared,
        default_variant: {
          ...makeStoredVariant('variant-1', 'g', 60),
          serving_size: 100,
        },
      }) as unknown as FoodItem;
    const run = async (input: ReturnType<typeof baseInput>) => {
      const { result } = renderHook(() => useAddFoodEntry(), {
        wrapper: createQueryWrapper(queryClient),
      });
      mockCreateFoodEntry.mockResolvedValue({ id: 'entry-1' } as FoodEntry);
      await act(async () => {
        await result.current.addEntryAsync(input);
      });
    };

    test('applies the choice to a matched food that kept its own sharing', async () => {
      mockSaveFood.mockResolvedValue(matchedFood(true));
      await run(baseInput(false));
      expect(mockUpdateFood).toHaveBeenCalledWith('food-1', {
        shared_with_public: false,
      });
    });

    test('refreshes cached search rows once the sharing changed', async () => {
      mockSaveFood.mockResolvedValue(matchedFood(true));
      mockUpdateFood.mockResolvedValue({ shared_with_public: false } as never);
      const spy = jest.spyOn(queryClient, 'invalidateQueries');
      await run(baseInput(false));
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ['foodSearch'] })
      );
      spy.mockRestore();
    });

    test('does not refresh search rows when the sharing did not change', async () => {
      mockSaveFood.mockResolvedValue(matchedFood(false));
      const spy = jest.spyOn(queryClient, 'invalidateQueries');
      await run(baseInput(false));
      expect(spy).not.toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ['foodSearch'] })
      );
      spy.mockRestore();
    });

    test('leaves a matched food alone when no choice was made', async () => {
      mockSaveFood.mockResolvedValue(matchedFood(true));
      await run(baseInput(undefined));
      expect(mockUpdateFood).not.toHaveBeenCalled();
    });

    test('does nothing extra when the food already has the choice', async () => {
      mockSaveFood.mockResolvedValue(matchedFood(false));
      await run(baseInput(false));
      expect(mockUpdateFood).not.toHaveBeenCalled();
    });
  });

  test('saves the food, creates the selected converted variant, and logs the entry with it', async () => {
    mockSaveFood.mockResolvedValue({
      id: 'food-1',
      name: 'Protein Bar',
      brand: 'Remote Brand',
      is_custom: false,
      default_variant: {
        id: 'default-variant',
        serving_size: 1,
        serving_unit: 'bar',
        calories: 200,
        protein: 20,
        carbs: 22,
        fat: 7,
      },
    } as any);
    mockCreateFoodVariant.mockResolvedValue({
      id: 'variant-oz',
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'oz',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
    } as any);
    mockCreateFoodEntry.mockResolvedValue({
      id: 'entry-1',
      food_id: 'food-1',
      variant_id: 'variant-oz',
      meal_type: 'breakfast',
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'oz',
      entry_date: '2026-04-25',
      food_name: 'Protein Bar',
      brand_name: 'Remote Brand',
      serving_size: 1,
      serving_unit: 'oz',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
    });

    const { result } = renderHook(() => useAddFoodEntry(), {
      wrapper: createQueryWrapper(queryClient),
    });

    await act(async () => {
      await result.current.addEntryAsync({
        saveFoodPayload: {
          name: 'Protein Bar',
          brand: 'Remote Brand',
          serving_size: 1,
          serving_unit: 'bar',
          calories: 200,
          protein: 20,
          carbs: 22,
          fat: 7,
        },
        saveThenCreateVariantPayload: {
          serving_size: 1,
          serving_unit: 'oz',
          calories: 120,
          protein: 10,
          carbs: 8,
          fat: 4,
        },
        createEntryPayload: {
          meal_type_id: 'meal-type-1',
          quantity: 1,
          unit: 'oz',
          entry_date: '2026-04-25',
        },
      });
    });

    // Second argument is the optional image payload — undefined when the
    // caller attached no photos, which keeps the request plain JSON.
    expect(mockSaveFood).toHaveBeenCalledWith(
      {
        name: 'Protein Bar',
        brand: 'Remote Brand',
        serving_size: 1,
        serving_unit: 'bar',
        calories: 200,
        protein: 20,
        carbs: 22,
        fat: 7,
      },
      undefined
    );
    expect(mockCreateFoodVariant).toHaveBeenCalledWith({
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'oz',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
    });
    expect(mockCreateFoodEntry).toHaveBeenCalledWith({
      client_id: expect.any(String),
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'oz',
      entry_date: '2026-04-25',
      food_id: 'food-1',
      variant_id: 'variant-oz',
    });
  });

  test('persists additional external provider variants before logging a saved external food', async () => {
    mockSaveFood.mockResolvedValue({
      id: 'food-1',
      name: 'Orange Juice',
      brand: 'Yazio',
      is_custom: false,
      default_variant: {
        id: 'default-variant',
        serving_size: 100,
        serving_unit: 'ml',
        calories: 45,
        protein: 1,
        carbs: 10,
        fat: 0,
      },
    } as any);
    mockFetchFoodVariants.mockResolvedValue([
      {
        id: 'default-variant',
        food_id: 'food-1',
        serving_size: 100,
        serving_unit: 'ml',
        calories: 45,
        protein: 1,
        carbs: 10,
        fat: 0,
      },
      {
        id: 'small-glass',
        food_id: 'food-1',
        serving_size: 200,
        serving_unit: 'glass.small',
        calories: 90,
        protein: 2,
        carbs: 20,
        fat: 0,
      },
    ] as any);
    mockCreateFoodVariant.mockResolvedValue({
      id: 'large-glass',
      food_id: 'food-1',
      serving_size: 250,
      serving_unit: 'glass.large',
      calories: 113,
      protein: 2,
      carbs: 25,
      fat: 0,
    } as any);
    mockCreateFoodEntry.mockResolvedValue({
      id: 'entry-1',
      food_id: 'food-1',
      variant_id: 'default-variant',
      meal_type: 'breakfast',
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'ml',
      entry_date: '2026-04-25',
      food_name: 'Orange Juice',
      brand_name: 'Yazio',
      serving_size: 100,
      serving_unit: 'ml',
      calories: 45,
      protein: 1,
      carbs: 10,
      fat: 0,
    });

    const { result } = renderHook(() => useAddFoodEntry(), {
      wrapper: createQueryWrapper(queryClient),
    });

    await act(async () => {
      await result.current.addEntryAsync({
        saveFoodPayload: {
          name: 'Orange Juice',
          brand: 'Yazio',
          serving_size: 100,
          serving_unit: 'ml',
          calories: 45,
          protein: 1,
          carbs: 10,
          fat: 0,
        },
        externalVariants: [
          {
            serving_size: 100,
            serving_unit: 'ml',
            serving_description: '100 ml',
            calories: 45,
            protein: 1,
            carbs: 10,
            fat: 0,
          },
          {
            serving_size: 200,
            serving_unit: 'glass.small',
            serving_description: 'Small glass',
            calories: 90,
            protein: 2,
            carbs: 20,
            fat: 0,
          },
          {
            serving_size: 250,
            serving_unit: 'glass.large',
            serving_description: 'Large glass',
            calories: 113,
            protein: 2,
            carbs: 25,
            fat: 0,
          },
        ],
        createEntryPayload: {
          meal_type_id: 'meal-type-1',
          quantity: 1,
          unit: 'ml',
          entry_date: '2026-04-25',
        },
      });
    });

    expect(mockFetchFoodVariants).toHaveBeenCalledWith('food-1');
    expect(mockCreateFoodVariant).toHaveBeenCalledTimes(1);
    expect(mockCreateFoodVariant).toHaveBeenCalledWith(
      expect.objectContaining({
        food_id: 'food-1',
        serving_size: 250,
        serving_unit: 'glass.large',
        calories: 113,
        protein: 2,
        carbs: 25,
        fat: 0,
      })
    );
    expect(mockCreateFoodEntry).toHaveBeenCalledWith({
      client_id: expect.any(String),
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'ml',
      entry_date: '2026-04-25',
      food_id: 'food-1',
      variant_id: 'default-variant',
    });
  });

  test('resolves the correct variant_id when user selects a non-default external serving', async () => {
    mockSaveFood.mockResolvedValue({
      id: 'food-1',
      name: 'Brezeln',
      brand: 'Yazio',
      is_custom: false,
      default_variant: {
        id: 'default-variant',
        serving_size: 100,
        serving_unit: 'g',
        calories: 249,
        protein: 6,
        carbs: 46,
        fat: 1,
      },
    } as any);
    // Simulate: persistExternalVariants fetches existing, finds only '100 g',
    // then creates the '1 Portion' variant.
    mockFetchFoodVariants
      .mockResolvedValueOnce([
        {
          id: 'default-variant',
          food_id: 'food-1',
          serving_size: 100,
          serving_unit: 'g',
          calories: 249,
          protein: 6,
          carbs: 46,
          fat: 1,
        },
      ] as any) // first call: persistExternalVariants fetches existing
      .mockResolvedValueOnce([
        {
          id: 'default-variant',
          food_id: 'food-1',
          serving_size: 100,
          serving_unit: 'g',
          calories: 249,
          protein: 6,
          carbs: 46,
          fat: 1,
        },
        {
          id: 'one-portion-variant',
          food_id: 'food-1',
          serving_size: 1,
          serving_unit: 'Portion',
          calories: 249,
          protein: 6,
          carbs: 46,
          fat: 1,
        },
      ] as any); // second call: resolveSelectedVariantId after persist
    mockCreateFoodEntry.mockResolvedValue({
      id: 'entry-1',
      food_id: 'food-1',
      variant_id: 'one-portion-variant',
      meal_type: 'breakfast',
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'Portion',
      entry_date: '2026-04-25',
      food_name: 'Brezeln',
      brand_name: 'Yazio',
      serving_size: 1,
      serving_unit: 'Portion',
      calories: 249,
      protein: 6,
      carbs: 46,
      fat: 1,
    });

    const { result } = renderHook(() => useAddFoodEntry(), {
      wrapper: createQueryWrapper(queryClient),
    });

    await act(async () => {
      await result.current.addEntryAsync({
        saveFoodPayload: {
          name: 'Brezeln',
          brand: 'Yazio',
          serving_size: 1,
          serving_unit: 'Portion',
          calories: 249,
          protein: 6,
          carbs: 46,
          fat: 1,
        },
        externalVariants: [
          {
            serving_size: 100,
            serving_unit: 'g',
            serving_description: '100 g',
            calories: 249,
            protein: 6,
            carbs: 46,
            fat: 1,
          },
          {
            serving_size: 1,
            serving_unit: 'Portion',
            serving_description: '1 Portion',
            calories: 249,
            protein: 6,
            carbs: 46,
            fat: 1,
          },
        ],
        createEntryPayload: {
          meal_type_id: 'meal-type-1',
          quantity: 1,
          unit: 'Portion',
          entry_date: '2026-04-25',
        },
      });
    });

    // The hook should NOT use default-variant; it should resolve to 'one-portion-variant'
    expect(mockCreateFoodEntry).toHaveBeenCalledWith({
      client_id: expect.any(String),
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'Portion',
      entry_date: '2026-04-25',
      food_id: 'food-1',
      variant_id: 'one-portion-variant',
    });
  });

  test('uses one unambiguous legacy variant for a described provider serving', async () => {
    mockSaveFood.mockResolvedValue({
      id: 'food-1',
      name: 'Legacy Food',
      default_variant: {
        id: 'default-variant',
        serving_size: 100,
        serving_unit: 'g',
      },
    } as unknown as Awaited<ReturnType<typeof saveFood>>);

    const storedVariants = [
      {
        id: 'default-variant',
        food_id: 'food-1',
        serving_size: 100,
        serving_unit: 'g',
        calories: 100,
        protein: 1,
        carbs: 10,
        fat: 1,
      },
      {
        id: 'legacy-serving',
        food_id: 'food-1',
        serving_size: 1,
        serving_unit: 'serving',
        calories: 80,
        protein: 1,
        carbs: 8,
        fat: 1,
      },
    ] as Awaited<ReturnType<typeof fetchFoodVariants>>;
    mockFetchFoodVariants
      .mockResolvedValueOnce(storedVariants)
      .mockResolvedValueOnce(storedVariants);
    mockCreateFoodEntry.mockResolvedValue({
      id: 'entry-1',
      food_id: 'food-1',
      variant_id: 'legacy-serving',
      meal_type: 'breakfast',
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'serving',
      entry_date: '2026-04-25',
      food_name: 'Legacy Food',
      brand_name: null,
      serving_size: 1,
      serving_unit: 'serving',
      calories: 80,
      protein: 1,
      carbs: 8,
      fat: 1,
    });

    const { result } = renderHook(() => useAddFoodEntry(), {
      wrapper: createQueryWrapper(queryClient),
    });

    await act(async () => {
      await result.current.addEntryAsync({
        saveFoodPayload: {
          name: 'Legacy Food',
          serving_size: 1,
          serving_unit: 'serving (80 g)',
          calories: 80,
          protein: 1,
          carbs: 8,
          fat: 1,
        },
        externalVariants: [
          {
            serving_size: 1,
            serving_unit: 'serving',
            serving_description: '1 serving (80 g)',
            calories: 80,
            protein: 1,
            carbs: 8,
            fat: 1,
          },
        ],
        createEntryPayload: {
          meal_type_id: 'meal-type-1',
          quantity: 1,
          unit: 'serving',
          entry_date: '2026-04-25',
        },
      });
    });

    expect(mockCreateFoodVariant).not.toHaveBeenCalled();
    expect(mockCreateFoodEntry).toHaveBeenCalledWith({
      client_id: expect.any(String),
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'serving',
      entry_date: '2026-04-25',
      food_id: 'food-1',
      variant_id: 'legacy-serving',
    });
  });

  test.each([
    {
      failureKind: 'ambiguous legacy matches',
      variants: [
        makeStoredVariant('legacy-200', 'package', 100),
        makeStoredVariant('legacy-400', 'package', 200),
      ],
    },
    {
      failureKind: 'ambiguous exact matches',
      variants: [
        makeStoredVariant('package-400-a', 'package (400 g)', 200),
        makeStoredVariant('package-400-b', 'package (400 g)', 210),
      ],
    },
    {
      failureKind: 'a failed variant refresh',
      variants: null,
    },
  ])(
    'does not log after $failureKind with a mismatched default',
    async ({ variants }: { variants: FoodVariantDetail[] | null }) => {
      mockSaveFood.mockResolvedValue({
        id: 'food-1',
        name: 'Ambiguous Packages',
        default_variant: {
          id: 'default-variant',
          serving_size: 100,
          serving_unit: 'g',
        },
      } as unknown as Awaited<ReturnType<typeof saveFood>>);
      if (variants) {
        mockFetchFoodVariants.mockResolvedValue(variants);
      } else {
        mockFetchFoodVariants.mockRejectedValue(new Error('refresh failed'));
      }

      const { result } = renderHook(() => useAddFoodEntry(), {
        wrapper: createQueryWrapper(queryClient),
      });

      await act(async () => {
        await expect(
          result.current.addEntryAsync({
            saveFoodPayload: {
              name: 'Ambiguous Packages',
              brand: null,
              serving_size: 1,
              serving_unit: 'package (400 g)',
              calories: 200,
              protein: 2,
              carbs: 20,
              fat: 2,
            },
            createEntryPayload: {
              meal_type_id: 'meal-type-1',
              quantity: 1,
              unit: 'package (400 g)',
              entry_date: '2026-04-25',
            },
          })
        ).rejects.toThrow(
          'Could not uniquely resolve the selected serving variant'
        );
      });

      expect(mockCreateFoodEntry).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(Toast.show).toHaveBeenCalledWith({
          type: 'error',
          text1: 'Failed to add food',
          text2: 'Choose a different serving.',
        });
      });
    }
  );

  test('uses an exact saved default to resolve multiple exact stored variants', async () => {
    mockSaveFood.mockResolvedValue({
      id: 'food-1',
      name: 'Duplicate Packages',
      default_variant: {
        id: 'package-400-default',
        serving_size: 1,
        serving_unit: 'package (400 g)',
      },
    } as unknown as Awaited<ReturnType<typeof saveFood>>);
    mockFetchFoodVariants.mockResolvedValue([
      makeStoredVariant('package-400-a', 'package (400 g)', 200),
      makeStoredVariant('package-400-b', 'package (400 g)', 210),
    ]);

    const { result } = renderHook(() => useAddFoodEntry(), {
      wrapper: createQueryWrapper(queryClient),
    });

    await act(async () => {
      await result.current.addEntryAsync({
        saveFoodPayload: {
          name: 'Duplicate Packages',
          brand: null,
          serving_size: 1,
          serving_unit: 'package (400 g)',
          calories: 200,
          protein: 2,
          carbs: 20,
          fat: 2,
        },
        createEntryPayload: {
          meal_type_id: 'meal-type-1',
          quantity: 1,
          unit: 'package (400 g)',
          entry_date: '2026-04-25',
        },
      });
    });

    expect(mockCreateFoodEntry).toHaveBeenCalledWith({
      client_id: expect.any(String),
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'package (400 g)',
      entry_date: '2026-04-25',
      food_id: 'food-1',
      variant_id: 'package-400-default',
    });
  });

  test('uses an exact saved default when the variant refresh fails', async () => {
    mockSaveFood.mockResolvedValue({
      id: 'food-1',
      name: 'Exact Package',
      default_variant: {
        id: 'package-400',
        serving_size: 1,
        serving_unit: 'package (400 g)',
      },
    } as unknown as Awaited<ReturnType<typeof saveFood>>);
    mockFetchFoodVariants.mockRejectedValue(new Error('refresh failed'));

    const { result } = renderHook(() => useAddFoodEntry(), {
      wrapper: createQueryWrapper(queryClient),
    });

    await act(async () => {
      await result.current.addEntryAsync({
        saveFoodPayload: {
          name: 'Exact Package',
          brand: null,
          serving_size: 1,
          serving_unit: 'package (400 g)',
          calories: 200,
          protein: 2,
          carbs: 20,
          fat: 2,
        },
        createEntryPayload: {
          meal_type_id: 'meal-type-1',
          quantity: 1,
          unit: 'package (400 g)',
          entry_date: '2026-04-25',
        },
      });
    });

    expect(mockCreateFoodEntry).toHaveBeenCalledWith({
      client_id: expect.any(String),
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'package (400 g)',
      entry_date: '2026-04-25',
      food_id: 'food-1',
      variant_id: 'package-400',
    });
  });

  describe('photos picked while logging', () => {
    const entryImages = { order: ['__new__0'], newUris: ['file:///plate.jpg'] };
    const createEntryPayload = {
      meal_type_id: 'meal-type-1',
      quantity: 1,
      unit: 'serving',
      entry_date: '2026-04-25',
      food_id: 'food-1',
      variant_id: 'variant-1',
    };

    function createdEntry(
      images?: string[] | null,
      foodId = 'food-1'
    ): FoodEntry {
      return {
        id: 'entry-1',
        food_id: foodId,
        meal_type: 'breakfast',
        quantity: 1,
        unit: 'serving',
        entry_date: '2026-04-25',
        serving_size: 1,
        calories: 200,
        ...(images !== undefined ? { images } : {}),
      };
    }

    function setup() {
      const onSuccess = jest.fn();
      const hook = renderHook(() => useAddFoodEntry({ onSuccess }), {
        wrapper: createQueryWrapper(queryClient),
      });
      return { ...hook, onSuccess };
    }

    beforeEach(() => {
      mockSetFoodEntryImages.mockReset();
      mockUpdateFood.mockReset();
      mockSetFoodEntryImages.mockResolvedValue(createdEntry([]));
      mockUpdateFood.mockResolvedValue({ id: 'food-1' } as FoodItem);
    });

    test('uploads to the created entry and leaves the food alone when not asked', async () => {
      mockCreateFoodEntry.mockResolvedValue(createdEntry(['/uploads/a.jpg']));
      const { result } = setup();

      await act(async () => {
        await result.current.addEntryAsync({ createEntryPayload, entryImages });
      });

      expect(mockSetFoodEntryImages).toHaveBeenCalledWith(
        'entry-1',
        ['__new__0'],
        ['file:///plate.jpg']
      );
      expect(mockUpdateFood).not.toHaveBeenCalled();
      expect(Toast.show).not.toHaveBeenCalled();
    });

    test('puts the new photo first on the food and keeps its existing ones', async () => {
      mockCreateFoodEntry.mockResolvedValue(
        createdEntry(['/uploads/a.jpg', 'https://provider.example/b.jpg'])
      );
      const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
      const { result } = setup();

      await act(async () => {
        await result.current.addEntryAsync({
          createEntryPayload,
          entryImages,
          alsoSetFoodImages: true,
        });
      });

      expect(mockUpdateFood).toHaveBeenCalledWith(
        'food-1',
        {},
        {
          order: [
            '__new__0',
            '/uploads/a.jpg',
            'https://provider.example/b.jpg',
          ],
          newUris: ['file:///plate.jpg'],
        }
      );
      expect(invalidate).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ['foodDetail', 'food-1'] })
      );
    });

    test("leaves the food's photos alone when the new ones do not all fit", async () => {
      const existing = Array.from({ length: 9 }, (_, i) => `/uploads/${i}.jpg`);
      const created = createdEntry(existing);
      mockCreateFoodEntry.mockResolvedValue(created);
      const { result, onSuccess } = setup();

      await act(async () => {
        await result.current.addEntryAsync({
          createEntryPayload,
          entryImages: {
            order: ['__new__0', '__new__1'],
            newUris: ['file:///1.jpg', 'file:///2.jpg'],
          },
          alsoSetFoodImages: true,
        });
      });

      expect(mockSetFoodEntryImages).toHaveBeenCalledTimes(1);
      expect(mockUpdateFood).not.toHaveBeenCalled();
      expect(onSuccess).toHaveBeenCalledWith(created, 'foodFull');
      expect(Toast.show).toHaveBeenCalledTimes(1);
    });

    test('fills the food up to the number of photos the server keeps', async () => {
      const existing = Array.from({ length: 9 }, (_, i) => `/uploads/${i}.jpg`);
      mockCreateFoodEntry.mockResolvedValue(createdEntry(existing));
      const { result } = setup();

      await act(async () => {
        await result.current.addEntryAsync({
          createEntryPayload,
          entryImages,
          alsoSetFoodImages: true,
        });
      });

      expect(mockUpdateFood.mock.calls[0][2]?.order).toEqual([
        '__new__0',
        ...existing,
      ]);
    });

    test('updates the food it just imported, by the saved id', async () => {
      mockSaveFood.mockResolvedValue({
        id: 'food-9',
        name: 'Imported',
        default_variant: makeStoredVariant('variant-9', 'serving', 200),
      } as FoodItem);
      mockFetchFoodVariants.mockResolvedValue([
        makeStoredVariant('variant-9', 'serving', 200),
      ]);
      mockCreateFoodEntry.mockImplementation(async (payload) =>
        createdEntry([], payload.food_id)
      );
      const { result } = setup();

      await act(async () => {
        await result.current.addEntryAsync({
          saveFoodPayload: {
            name: 'Imported',
            brand: null,
            serving_size: 1,
            serving_unit: 'serving',
            calories: 200,
            protein: 1,
            carbs: 10,
            fat: 1,
          },
          createEntryPayload: {
            meal_type_id: 'meal-type-1',
            quantity: 1,
            unit: 'serving',
            entry_date: '2026-04-25',
          },
          entryImages,
          alsoSetFoodImages: true,
        });
      });

      expect(mockUpdateFood).toHaveBeenCalledWith(
        'food-9',
        {},
        {
          order: ['__new__0'],
          newUris: ['file:///plate.jpg'],
        }
      );
    });

    test("leaves the food alone when the entry did not return the food's photos", async () => {
      mockCreateFoodEntry.mockResolvedValue(createdEntry(undefined));
      const { result, onSuccess } = setup();

      await act(async () => {
        await result.current.addEntryAsync({
          createEntryPayload,
          entryImages,
          alsoSetFoodImages: true,
        });
      });

      expect(mockSetFoodEntryImages).toHaveBeenCalledTimes(1);
      expect(mockUpdateFood).not.toHaveBeenCalled();
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      );
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    test.each([
      ['the entry upload', () => mockSetFoodEntryImages, 'entryFailed'],
      ['the food upload', () => mockUpdateFood, 'foodFailed'],
    ])(
      'still logs once and succeeds when %s fails',
      async (_name, failing, outcome) => {
        const created = createdEntry([]);
        mockCreateFoodEntry.mockResolvedValue(created);
        failing().mockRejectedValue(new Error('upload failed'));
        const { result, onSuccess } = setup();

        let resolved: FoodEntry | undefined;
        await act(async () => {
          resolved = await result.current.addEntryAsync({
            createEntryPayload,
            entryImages,
            alsoSetFoodImages: true,
          });
        });

        expect(mockCreateFoodEntry).toHaveBeenCalledTimes(1);
        expect(resolved).toBe(created);
        expect(onSuccess).toHaveBeenCalledWith(created, outcome);
        expect(Toast.show).toHaveBeenCalledTimes(1);
        expect(Toast.show).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'error' })
        );
      }
    );
  });
});
