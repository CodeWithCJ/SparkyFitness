import { act, renderHook, waitFor } from '@testing-library/react';
import { useCustomFoodForm } from '@/hooks/Foods/useFoodForm';
import { getConversionFactor } from '@workspace/shared';
import type { Food, FoodVariant } from '@/types/food';

const mockToast = jest.fn();
const mockFetchQuery = jest.fn();
const mockSaveFood = jest.fn();
let mockCustomNutrients: never[] = [];
const mockQueryClient = {
  fetchQuery: mockFetchQuery,
};

let mockAutoScaleOnlineImports = false;
let mockShareFoodsPublic = false;

jest.mock('@/hooks/Settings/useFoodLoggingPreferences', () => ({
  useFoodLoggingPreferences: () => ({
    quantityMode: 'current',
    nutrientDisplayMode: 'consumed',
    shareFoodsPublic: mockShareFoodsPublic,
    shareExercisesPublic: false,
    setQuantityMode: jest.fn(),
    setNutrientDisplayMode: jest.fn(),
    setShareFoodsPublic: jest.fn(),
    setShareExercisesPublic: jest.fn(),
  }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'user-1', activeUserId: 'profile-1' },
  }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    energyUnit: 'kcal' as const,
    convertEnergy: (value: number) => value,
    loggingLevel: 'ERROR',
    autoScaleOnlineImports: mockAutoScaleOnlineImports,
  }),
}));

jest.mock('@/hooks/use-mobile', () => ({
  useIsMobile: () => false,
}));

jest.mock('@/hooks/use-toast', () => ({
  toast: (...args: unknown[]) => mockToast(...args),
}));

jest.mock('@/hooks/Foods/useFoods', () => ({
  useUpdateFoodEntriesSnapshotMutation: () => ({
    mutateAsync: jest.fn(),
  }),
}));

jest.mock('@/hooks/Foods/useCustomNutrients', () => ({
  useCustomNutrients: () => ({
    data: mockCustomNutrients,
  }),
}));

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => mockQueryClient,
}));

jest.mock('@/hooks/Foods/useFoodVariants', () => ({
  foodVariantsOptions: () => ({
    queryKey: ['food-variants'],
  }),
  useSaveFoodMutation: () => ({
    mutateAsync: mockSaveFood,
  }),
}));

const createVariant = (overrides: Partial<FoodVariant> = {}): FoodVariant => ({
  id: 'variant-1',
  serving_size: 10,
  serving_unit: 'g',
  calories: 100,
  protein: 10,
  carbs: 20,
  fat: 5,
  saturated_fat: 1,
  polyunsaturated_fat: 0,
  monounsaturated_fat: 0,
  trans_fat: 0,
  cholesterol: 0,
  sodium: 0,
  potassium: 0,
  dietary_fiber: 0,
  sugars: 0,
  vitamin_a: 0,
  vitamin_c: 0,
  calcium: 0,
  iron: 0,
  custom_nutrients: {},
  ...overrides,
});

const createFood = (overrides: Partial<Food> = {}): Food => ({
  id: 'food-1',
  name: 'Imported Food',
  is_custom: true,
  variants: [createVariant()],
  ...overrides,
});

const createPersistedVariantFixture = (): FoodVariant[] => [
  createVariant({
    id: 'variant-g',
    serving_size: 100,
    serving_unit: 'g',
    calories: 100,
    protein: 10,
    carbs: 20,
    fat: 5,
    is_default: true,
    source: 'manual',
    ai_confidence: null,
  }),
  createVariant({
    id: 'variant-cup-ai',
    serving_size: 1,
    serving_unit: 'cup',
    calories: 260,
    protein: 26,
    carbs: 52,
    fat: 13,
    source: 'ai_estimate',
    ai_confidence: 'medium',
  }),
];

describe('useCustomFoodForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAutoScaleOnlineImports = false;
    mockShareFoodsPublic = false;
    mockSaveFood.mockResolvedValue({
      id: 'saved-food',
      name: 'Saved Food',
      is_custom: true,
    });
  });

  it('imports an explicit provider product without a barcode-only conflict confirmation', async () => {
    mockFetchQuery.mockResolvedValueOnce({
      source: 'local',
      food: { id: 'another-source', name: 'A different source' },
    });
    const importedFood = createFood({
      id: '',
      barcode: '1234567890123',
      provider_type: 'fatsecret',
      provider_external_id: 'selected-product',
      variants: [createVariant({ is_default: true })],
    });
    const { result } = renderHook(() =>
      useCustomFoodForm({
        onSave: jest.fn(),
        food: importedFood,
        initialVariants: importedFood.variants,
      })
    );

    await waitFor(() => expect(result.current.variants).toHaveLength(1));

    await act(async () => {
      await result.current.handleSubmit({
        preventDefault: jest.fn(),
      } as unknown as React.FormEvent);
    });

    expect(result.current.showBarcodeConflictConfirmation).toBe(false);
    expect(mockSaveFood).toHaveBeenCalledWith(
      expect.objectContaining({
        foodData: expect.objectContaining({
          provider_type: 'fatsecret',
          provider_external_id: 'selected-product',
          barcode: '1234567890123',
        }),
        foodId: undefined,
      })
    );
    mockFetchQuery.mockReset();
  });

  it('starts a new food shared publicly when that is the default (#2435)', async () => {
    mockShareFoodsPublic = true;
    const { result } = renderHook(() =>
      useCustomFoodForm({ onSave: jest.fn() })
    );

    await waitFor(() =>
      expect(result.current.formData.shared_with_public).toBe(true)
    );
  });

  it('starts a new food private when sharing is not the default', async () => {
    const { result } = renderHook(() =>
      useCustomFoodForm({ onSave: jest.fn() })
    );

    await waitFor(() =>
      expect(result.current.variants.length).toBeGreaterThan(0)
    );
    expect(result.current.formData.shared_with_public).toBe(false);
  });

  it('keeps what was typed when the custom nutrient list refetches', async () => {
    const initialVariants = [createVariant({ is_default: true })];
    const { result, rerender } = renderHook(() =>
      useCustomFoodForm({ initialVariants, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(1));
    act(() => {
      result.current.updateField('name', 'Typed yogurt');
      result.current.updateField('barcode', '1234567890123');
    });

    // A refetch hands back a new list; the variants are rebuilt, but the
    // food's own fields are not re-seeded.
    mockCustomNutrients = [];
    rerender();

    expect(result.current.formData.name).toBe('Typed yogurt');
    expect(result.current.formData.barcode).toBe('1234567890123');
  });

  it('uses the signed-in account when confirming a manual barcode conflict', async () => {
    const initialVariants = [createVariant({ is_default: true })];
    mockFetchQuery.mockResolvedValueOnce({
      source: 'local',
      food: { id: 'existing-manual', name: 'Saved yogurt' },
    });
    const { result } = renderHook(() =>
      useCustomFoodForm({ initialVariants, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(1));
    act(() => {
      result.current.updateField('name', 'New manual yogurt');
      result.current.updateField('barcode', '1234567890123');
    });
    await act(async () =>
      result.current.handleSubmit({
        preventDefault: jest.fn(),
      } as unknown as React.FormEvent)
    );
    expect(result.current.showBarcodeConflictConfirmation).toBe(true);
    expect(mockFetchQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: expect.arrayContaining([
          'lookup',
          '1234567890123',
          'user-1',
          'profile-1',
        ]),
      })
    );
  });

  it('retains the same new food id when portions fail and the user retries saving', async () => {
    const initialVariants = [
      createVariant({ serving_size: 100, is_default: true }),
    ];
    const { result } = renderHook(() =>
      useCustomFoodForm({ initialVariants, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(1));
    act(() => result.current.updateField('barcode', '1234567890123'));
    mockFetchQuery.mockResolvedValueOnce(null).mockResolvedValueOnce({
      source: 'local',
      food: createFood({ id: 'created-food' }),
    });
    mockSaveFood
      .mockImplementationOnce(
        async ({
          onFoodPersisted,
        }: {
          onFoodPersisted?: (food: Food) => void;
        }) => {
          onFoodPersisted?.(createFood({ id: 'created-food' }));
          throw new Error('Portions unavailable');
        }
      )
      .mockResolvedValueOnce(createFood({ id: 'created-food' }));
    const preventDefault = jest.fn();
    await act(async () =>
      result.current.handleSubmit({
        preventDefault,
      } as unknown as React.FormEvent)
    );
    await act(async () =>
      result.current.handleSubmit({
        preventDefault,
      } as unknown as React.FormEvent)
    );
    expect(mockSaveFood.mock.calls[1]?.[0].foodId).toBe('created-food');
    expect(result.current.showBarcodeConflictConfirmation).toBe(false);
  });

  it('preserves an existing measured custom unit and its nutrient/provenance data on open and normal save', async () => {
    const initialVariants = [
      createVariant({ serving_size: 100, is_default: true }),
      createVariant({
        id: 'custom-slice',
        serving_size: 1,
        serving_unit: 'slice (150 g)',
        calories: 200,
        abv_percent: 5,
        source: 'manual',
        custom_nutrients: { Mineral: 12 },
      }),
    ];
    const { result } = renderHook(() =>
      useCustomFoodForm({ initialVariants, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(2));
    expect(result.current.variants[1]).toMatchObject({
      calories: 200,
      abv_percent: 5,
      custom_nutrients: { Mineral: 12 },
    });
    await act(async () =>
      result.current.handleSubmit({
        preventDefault: jest.fn(),
      } as unknown as React.FormEvent)
    );
    expect(mockSaveFood.mock.calls[0]?.[0].variants[1]).toMatchObject({
      calories: 200,
      abv_percent: 5,
      custom_nutrients: { Mineral: 12 },
    });
  });

  it('adds a known-weight portion to the same food without changing its gram reference', async () => {
    const initialVariants = [
      createVariant({ serving_size: 100, is_default: true }),
    ];
    const food = createFood({ variants: initialVariants });
    const { result } = renderHook(() =>
      useCustomFoodForm({ food, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(1));
    expect(result.current).toHaveProperty('addNamedPortion');
    act(() => {
      result.current.addNamedPortion({
        name: 'Packung',
        amount: 150,
        unit: 'g',
      });
    });
    expect(result.current.variants).toHaveLength(2);
    expect(result.current.variants[0]).toMatchObject({
      serving_size: 100,
      serving_unit: 'g',
      calories: 100,
      is_default: true,
    });
    expect(result.current.variants[1]).toMatchObject({
      serving_size: 1,
      serving_unit: 'Packung (150 g)',
      calories: 150,
      protein: 15,
      is_default: false,
    });
    expect(result.current.variants[1]?.id).toBeUndefined();
    expect(mockSaveFood).not.toHaveBeenCalled();
    await act(async () =>
      result.current.handleSubmit({
        preventDefault: jest.fn(),
      } as unknown as React.FormEvent)
    );
    expect(mockSaveFood).toHaveBeenCalledTimes(1);
    expect(mockSaveFood.mock.calls[0]?.[0]).toMatchObject({
      foodId: 'food-1',
      foodData: { id: 'food-1', name: 'Imported Food' },
    });
    expect(mockSaveFood.mock.calls[0]?.[0].variants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ serving_unit: 'g', calories: 100 }),
        expect.objectContaining({
          serving_unit: 'Packung (150 g)',
          calories: 150,
        }),
      ])
    );
  });

  it('keeps the original row and adds a blank row for a typed unit (#1940)', async () => {
    const initialVariants = [
      createVariant({ serving_size: 100, is_default: true }),
    ];
    const food = createFood({ variants: initialVariants });
    const { result } = renderHook(() =>
      useCustomFoodForm({ food, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(1));
    act(() => {
      result.current.applyTypedUnit(0, 'My bottle');
    });
    expect(result.current.variants).toHaveLength(2);
    expect(result.current.variants[0]).toMatchObject({
      serving_size: 100,
      serving_unit: 'g',
      calories: 100,
      is_default: true,
    });
    expect(result.current.variants[1]).toMatchObject({
      serving_size: 1,
      serving_unit: 'My bottle',
      calories: undefined,
      is_default: false,
    });
    expect(result.current.variants[1]?.id).toBeUndefined();
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringContaining('My bottle'),
      })
    );
  });

  it('preserves custom measured-portion nutrition when the gram reference changes', async () => {
    const initialVariants = [
      createVariant({ serving_size: 100, is_default: true }),
      createVariant({
        id: 'custom-slice',
        serving_size: 1,
        serving_unit: 'slice (150 g)',
        calories: 200,
        abv_percent: 5,
        source: 'imported',
        custom_nutrients: { Mineral: 12 },
      }),
    ];
    const { result } = renderHook(() =>
      useCustomFoodForm({ initialVariants, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(2));

    act(() => result.current.updateVariant(0, 'calories', 300));

    expect(result.current.variants[1]).toMatchObject({
      id: 'custom-slice',
      calories: 200,
      abv_percent: 5,
      source: 'imported',
      custom_nutrients: { Mineral: 12 },
    });
    expect(result.current.managedPortionRows).toEqual([false, false]);

    act(() => result.current.updateVariant(1, 'calories', 250));
    act(() => result.current.updateVariant(0, 'calories', 400));

    expect(result.current.variants[1]?.calories).toBe(250);
    expect(result.current.managedPortionRows).toEqual([false, false]);
    await act(async () =>
      result.current.handleSubmit({
        preventDefault: jest.fn(),
      } as unknown as React.FormEvent)
    );
    expect(mockSaveFood.mock.calls[0]?.[0].variants[1]).toMatchObject({
      id: 'custom-slice',
      calories: 250,
      abv_percent: 5,
      source: 'imported',
      custom_nutrients: { Mineral: 12 },
    });
    expect(mockSaveFood.mock.calls[0]?.[0].managedPortions).toEqual([]);
  });

  it('keeps a previously proportional saved portion in sync with reference edits', async () => {
    const initialVariants = [
      createVariant({
        serving_size: 100,
        is_default: true,
        custom_nutrients: { Mineral: 4 },
      }),
      createVariant({
        id: 'saved-packet',
        serving_size: 1,
        serving_unit: 'packet (150 g)',
        calories: 150,
        protein: 15,
        carbs: 30,
        fat: 7.5,
        saturated_fat: 1.5,
        custom_nutrients: { Mineral: 6 },
      }),
    ];
    const { result } = renderHook(() =>
      useCustomFoodForm({ initialVariants, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(2));
    expect(result.current.managedPortionRows).toEqual([false, false]);

    act(() => result.current.updateVariant(0, 'calories', 200));

    expect(result.current.variants[1]).toMatchObject({
      id: 'saved-packet',
      calories: 300,
      protein: 15,
      custom_nutrients: { Mineral: 6 },
    });
    expect(result.current.managedPortionRows).toEqual([false, true]);
    await act(async () =>
      result.current.handleSubmit({
        preventDefault: jest.fn(),
      } as unknown as React.FormEvent)
    );
    expect(mockSaveFood.mock.calls[0]?.[0].variants[1]).toMatchObject({
      id: 'saved-packet',
      calories: 300,
    });
    expect(mockSaveFood.mock.calls[0]?.[0].managedPortions).toEqual([
      { id: 'saved-packet' },
    ]);
  });

  it.each([1, 2])(
    'preserves a custom saved row sharing a managed portion unit at size %s',
    async (customSize) => {
      const initialVariants = [
        createVariant({ id: 'reference', serving_size: 100, is_default: true }),
        createVariant({
          id: 'calculated-packet',
          serving_size: 1,
          serving_unit: 'packet (150 g)',
          calories: 150,
          protein: 15,
          carbs: 30,
          fat: 7.5,
          saturated_fat: 1.5,
        }),
        createVariant({
          id: 'custom-packet',
          serving_size: customSize,
          serving_unit: 'packet (150 g)',
          calories: 777,
        }),
      ];
      const { result } = renderHook(() =>
        useCustomFoodForm({ initialVariants, onSave: jest.fn() })
      );
      await waitFor(() => expect(result.current.variants).toHaveLength(3));

      act(() => result.current.updateVariant(0, 'calories', 200));

      expect(result.current.variants[1]?.calories).toBe(300);
      expect(result.current.variants[2]).toMatchObject({
        id: 'custom-packet',
        serving_size: customSize,
        calories: 777,
      });
      expect(result.current.managedPortionRows).toEqual([false, true, false]);
      await act(async () =>
        result.current.handleSubmit({
          preventDefault: jest.fn(),
        } as unknown as React.FormEvent)
      );
      expect(mockSaveFood.mock.calls[0]?.[0].variants[2]).toMatchObject({
        id: 'custom-packet',
        calories: 777,
      });
      expect(mockSaveFood.mock.calls[0]?.[0].managedPortions).toEqual([
        { id: 'calculated-packet' },
      ]);
    }
  );

  it('selects the submitted draft row after an earlier variant is removed', async () => {
    const initialVariants = [
      createVariant({ id: 'reference', serving_size: 100, is_default: true }),
      createVariant({ id: 'unrelated', serving_unit: 'other', calories: 7 }),
    ];
    const { result } = renderHook(() =>
      useCustomFoodForm({ initialVariants, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(2));
    act(() => {
      result.current.addNamedPortion({
        name: 'packet',
        amount: 150,
        unit: 'g',
      });
    });
    act(() => result.current.removeVariant(1));
    await act(async () =>
      result.current.handleSubmit({
        preventDefault: jest.fn(),
      } as unknown as React.FormEvent)
    );
    expect(mockSaveFood.mock.calls[0]?.[0].variants[1]).toMatchObject({
      serving_unit: 'packet (150 g)',
      calories: 150,
    });
    expect(mockSaveFood.mock.calls[0]?.[0].managedPortions).toEqual([
      { draftIndex: 1 },
    ]);
  });

  it.each([
    { field: 'calories', value: 200 },
    { field: 'abv_percent', value: 5 },
    { field: 'glycemic_index', value: 'Low' },
  ])(
    'preserves an explicit saved-portion $field edit after changing the reference',
    async ({ field, value }) => {
      const initialVariants = [
        createVariant({ serving_size: 100, is_default: true }),
        createVariant({
          id: 'saved-portion',
          serving_size: 1,
          serving_unit: 'portion (100 g)',
        }),
      ];
      const { result } = renderHook(() =>
        useCustomFoodForm({ initialVariants, onSave: jest.fn() })
      );
      await waitFor(() => expect(result.current.variants).toHaveLength(2));

      act(() => result.current.updateVariant(1, field, value));
      act(() => result.current.updateVariant(0, 'calories', 300));

      expect(result.current.variants[1]).toMatchObject({ [field]: value });
      expect(result.current.managedPortionRows).toEqual([false, false]);
    }
  );

  it('rejects a duplicate named portion when an existing unit has repeated whitespace', async () => {
    const initialVariants = [
      createVariant({ serving_size: 100, is_default: true }),
      createVariant({
        id: 'legacy-slice',
        serving_size: 1,
        serving_unit: '  Large   slice (150 g)  ',
        calories: 200,
      }),
    ];
    const { result } = renderHook(() =>
      useCustomFoodForm({ initialVariants, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(2));

    act(() => {
      expect(
        result.current.addNamedPortion({
          name: ' large  slice ',
          amount: 150,
          unit: 'g',
        })
      ).toBe(false);
    });
    expect(result.current.variants).toHaveLength(2);
  });

  it('rejects invalid or duplicate portions and keeps their nutrition in sync with the gram reference', async () => {
    const initialVariants = [
      createVariant({ serving_size: 100, is_default: true }),
    ];
    const { result } = renderHook(() =>
      useCustomFoodForm({ initialVariants, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(1));
    expect(result.current).toHaveProperty('addNamedPortion');
    act(() => {
      result.current.addNamedPortion({
        name: 'Packung',
        amount: 150,
        unit: 'g',
      });
    });
    act(() => {
      expect(
        result.current.addNamedPortion({
          name: ' packung ',
          amount: 150,
          unit: 'g',
        })
      ).toBe(false);
    });
    act(() => {
      expect(
        result.current.addNamedPortion({
          name: 'Invalid',
          amount: 0,
          unit: 'g',
        })
      ).toBe(false);
    });
    act(() => {
      result.current.updateVariant(0, 'calories', 200);
    });
    expect(result.current.variants).toHaveLength(2);
    expect(result.current.variants[1]?.calories).toBe(300);
  });

  it('keeps a saved 100g portion separate from equal-nutrition gram units on reopen', async () => {
    const initialVariants = [
      createVariant({ serving_size: 100, is_default: true }),
      createVariant({
        id: 'portion-1',
        serving_size: 1,
        serving_unit: 'Portion (100 g)',
        is_default: false,
      }),
    ];
    const { result } = renderHook(() =>
      useCustomFoodForm({ initialVariants, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(2));
    expect(result.current.variants[1]).toMatchObject({
      id: 'portion-1',
      serving_unit: 'Portion (100 g)',
    });
  });

  it('calculates volume portions without changing unrelated imported custom units', async () => {
    const initialVariants = [
      createVariant({
        serving_size: 100,
        serving_unit: 'ml',
        is_default: true,
        calories: 80,
      }),
      createVariant({
        id: 'imported-cup',
        serving_size: 1,
        serving_unit: 'Small cup',
        calories: 123,
      }),
    ];
    const { result } = renderHook(() =>
      useCustomFoodForm({ initialVariants, onSave: jest.fn() })
    );
    await waitFor(() => expect(result.current.variants).toHaveLength(2));
    expect(result.current.portionUnit).toBe('ml');
    act(() => {
      result.current.addNamedPortion({
        name: 'Bottle',
        amount: 250,
        unit: 'ml',
      });
    });
    expect(result.current.variants[2]).toMatchObject({
      serving_size: 1,
      serving_unit: 'Bottle (250 ml)',
      calories: 200,
    });
    act(() => {
      result.current.updateVariant(0, 'calories', 100);
    });
    expect(result.current.variants[2]?.calories).toBe(250);
    expect(result.current.variants[1]).toMatchObject({
      id: 'imported-cup',
      serving_size: 1,
      serving_unit: 'Small cup',
      calories: 123,
    });
  });

  it('preserves nutrition values and respects auto-scale preference after an incompatible unit change', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [createVariant()];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'tsp');
    });

    expect(result.current.variants[0]?.serving_unit).toBe('tsp');
    expect(result.current.variants[0]?.calories).toBe(100);
    expect(result.current.variants[0]?.protein).toBe(10);
    // Issue G2: auto-scale stays ON through incompatible swaps when the user
    // pref says so. The manual-conversion-pending guard separately blocks
    // serving_size scaling until the user resolves the swap (manual fill or
    // AI estimate), so this is safe.
    expect(result.current.variants[0]?.is_locked).toBe(true);
    expect(result.current.manualUnitConversionPending[0]).toBe(true);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Manual Nutrition Update',
        description:
          "Can't convert between units. Update nutrition values manually.",
      })
    );
  });

  // Regression: the picker seeded only from `food.images`, which a provider
  // search result never has — its photo is the single upstream `image_url`.
  // The edit form therefore opened empty and saved an empty images array,
  // losing the photo shown on the search card.
  it('seeds the image picker from a provider result image_url', async () => {
    const food = createFood({
      images: undefined,
      image_url: 'https://images.openfoodfacts.org/front_en.879.400.jpg',
    });

    const { result } = renderHook(() =>
      useCustomFoodForm({ food, onSave: jest.fn() })
    );

    await waitFor(() => {
      expect(result.current.imageItems).toEqual([
        {
          kind: 'saved',
          path: 'https://images.openfoodfacts.org/front_en.879.400.jpg',
        },
      ]);
    });
  });

  it('prefers the full-size provider image over the thumbnail', async () => {
    const food = createFood({
      images: undefined,
      image_url: 'https://example.com/thumb.jpg',
      image_source_url: 'https://example.com/full.jpg',
    });

    const { result } = renderHook(() =>
      useCustomFoodForm({ food, onSave: jest.fn() })
    );

    await waitFor(() => {
      expect(result.current.imageItems).toEqual([
        { kind: 'saved', path: 'https://example.com/full.jpg' },
      ]);
    });
  });

  it('keeps stored images and ignores the provider URL on an already-imported food', async () => {
    const food = createFood({
      images: ['/uploads/foods/food-1/a.jpg'],
      image_url: 'https://example.com/thumb.jpg',
    });

    const { result } = renderHook(() =>
      useCustomFoodForm({ food, onSave: jest.fn() })
    );

    await waitFor(() => {
      expect(result.current.imageItems).toEqual([
        { kind: 'saved', path: '/uploads/foods/food-1/a.jpg' },
      ]);
    });
  });

  it('opens existing food edits with auto-scale on when the preference is enabled', async () => {
    mockAutoScaleOnlineImports = true;
    const food = createFood();

    const { result } = renderHook(() =>
      useCustomFoodForm({
        food,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    expect(result.current.hasTrustedCompatibilityBase[0]).toBe(true);
  });

  it('rescales a serving-size change from a value edited while auto-scale is on', async () => {
    // With Auto-Scale on the user can still edit values directly (the inputs
    // are no longer locked). A manual edit must re-capture the scaling base so a
    // later serving-size change scales from the edited value, not the original.
    mockAutoScaleOnlineImports = true;
    const food = createFood(); // base variant: 10 g, 100 kcal

    const { result } = renderHook(() =>
      useCustomFoodForm({
        food,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    // Tweak calories directly while auto-scale is on.
    act(() => {
      result.current.updateVariant(0, 'calories', 200);
    });
    expect(result.current.variants[0]?.calories).toBe(200);

    // Doubling the serving size scales from the edited 200, giving 400.
    act(() => {
      result.current.updateVariant(0, 'serving_size', 20);
    });
    expect(result.current.variants[0]?.serving_size).toBe(20);
    expect(result.current.variants[0]?.calories).toBe(400);
  });

  it('opens brand-new custom foods with auto-scale off even when the preference is enabled', async () => {
    mockAutoScaleOnlineImports = true;

    const { result } = renderHook(() =>
      useCustomFoodForm({
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.serving_unit).toBe('g');
    });

    expect(result.current.variants[0]?.is_locked).toBe(false);
    expect(result.current.hasTrustedCompatibilityBase[0]).toBe(false);
  });

  it('keeps newly added unsaved custom variants auto-scale off by default', async () => {
    mockAutoScaleOnlineImports = true;

    const { result } = renderHook(() =>
      useCustomFoodForm({
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(1);
    });

    act(() => {
      result.current.addVariant();
    });

    expect(result.current.variants[1]?.is_locked).toBe(false);
    expect(result.current.hasTrustedCompatibilityBase[1]).toBe(false);
  });

  it('does not show incompatible-unit toasts for unsaved custom foods before save', async () => {
    const { result } = renderHook(() =>
      useCustomFoodForm({
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.serving_unit).toBe('g');
    });

    act(() => {
      result.current.updateVariant(0, 'calories', 100);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'serving');
    });

    expect(result.current.variants[0]?.serving_unit).toBe('serving');
    expect(result.current.variants[0]?.calories).toBe(100);
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('keeps auto-scale on during compatible unit changes when the preference intent is on', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [createVariant()];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'oz');
    });

    expect(result.current.variants[0]?.serving_unit).toBe('oz');
    expect(result.current.variants[0]?.is_locked).toBe(true);
    expect(Number(result.current.variants[0]?.calories)).toBeCloseTo(
      100 * (getConversionFactor('g', 'oz') ?? 0),
      4
    );
  });

  it('restores auto-scale when returning to a compatible unit after an incompatible one', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [createVariant()];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'tsp');
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'oz');
    });

    expect(result.current.variants[0]?.serving_unit).toBe('oz');
    expect(result.current.variants[0]?.is_locked).toBe(true);
    expect(Number(result.current.variants[0]?.calories)).toBeCloseTo(
      100 * (getConversionFactor('g', 'oz') ?? 0),
      4
    );
  });

  it('keeps auto-scale off when returning to a compatible unit after the user preference intent is off', async () => {
    const initialVariants = [createVariant()];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(false);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'tsp');
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'oz');
    });

    expect(result.current.variants[0]?.serving_unit).toBe('oz');
    expect(result.current.variants[0]?.is_locked).toBe(false);
  });

  it('creates a new scaling baseline when auto-scale is re-enabled after a manual custom-unit edit', async () => {
    const { result } = renderHook(() =>
      useCustomFoodForm({
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.serving_unit).toBe('g');
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'serving');
    });

    act(() => {
      result.current.updateVariant(0, 'serving_size', 1);
    });

    act(() => {
      result.current.updateVariant(0, 'calories', 100);
    });

    act(() => {
      result.current.updateVariant(0, 'protein', 10);
    });

    act(() => {
      result.current.updateVariant(0, 'is_locked', true);
    });

    expect(result.current.variants[0]?.is_locked).toBe(true);

    act(() => {
      result.current.updateVariant(0, 'serving_size', 2);
    });

    expect(result.current.variants[0]?.serving_size).toBe(2);
    expect(result.current.variants[0]?.calories).toBe(200);
    expect(result.current.variants[0]?.protein).toBe(20);
  });

  it('keeps the original compatibility base when duplicating a manual-only variant', async () => {
    const initialVariants = [createVariant()];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.serving_unit).toBe('g');
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'tsp');
    });

    act(() => {
      result.current.duplicateVariant(0);
    });

    expect(result.current.variants[1]?.serving_unit).toBe('tsp');
    expect(result.current.conversionBaseVariants[1]?.serving_unit).toBe('g');
    expect(result.current.hasTrustedCompatibilityBase[1]).toBe(true);
  });

  it('preserves trusted compatibility status when duplicating a trusted variant', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [createVariant()];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.hasTrustedCompatibilityBase[0]).toBe(true);
    });

    act(() => {
      result.current.duplicateVariant(0);
    });

    expect(result.current.hasTrustedCompatibilityBase[1]).toBe(true);
    expect(result.current.variants[1]?.is_locked).toBe(true);
  });

  it('skips scaling math when serving sizes are invalid instead of producing destructive values', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [createVariant({ serving_size: 0 })];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_size', 2);
    });

    expect(result.current.variants[0]?.serving_size).toBe(2);
    expect(result.current.variants[0]?.calories).toBe(100);
    expect(result.current.variants[0]?.protein).toBe(10);
  });

  // Phase F: applyAiEstimate preserves the row's serving_size (no more
  // canonicalization to 1) and restores is_locked to the row's own
  // auto-scale preference (the prior incompatible-unit swap typically
  // cleared it temporarily).
  it('applyAiEstimate keeps the row serving_size and preserves a row-level auto-scale opt-out', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [
      createVariant({ serving_size: 50, calories: 200 }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    // Add a new variant row that the user will set to an incompatible unit.
    act(() => {
      result.current.addVariant();
    });
    act(() => {
      result.current.updateVariant(1, 'serving_size', 2);
    });
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'cup');
    });

    // Sanity: the cup row exists with no scaling yet. (A brand-new row has
    // no trusted compatibility base, so manualUnitConversionPending stays
    // false even for an incompatible swap — AI fires off the default anchor.)
    expect(result.current.variants[1]?.serving_unit).toBe('cup');
    expect(result.current.variants[1]?.serving_size).toBe(2);

    // AI estimates "2 cup → ?g" → returns 240g. Default row (50g, 200cal)
    // is the anchor: ratio = 240 / 50 = 4.8 → calories = 200 * 4.8 = 960.
    act(() => {
      result.current.applyAiEstimate(1, {
        estimatedAmount: 240,
        confidence: 'medium',
      });
    });

    // serving_size preserved at 2 (not canonicalized to 1).
    expect(result.current.variants[1]?.serving_size).toBe(2);
    expect(result.current.variants[1]?.serving_unit).toBe('cup');
    expect(result.current.variants[1]?.calories).toBeCloseTo(960, 1);
    // AI provenance stamped.
    expect(result.current.variants[1]?.source).toBe('ai_estimate');
    expect(result.current.variants[1]?.ai_confidence).toBe('medium');
    // New rows start with auto-scale off, so AI apply should preserve that
    // row-level opt-out instead of snapping back to the global default.
    expect(result.current.variants[1]?.is_locked).toBe(false);
    // Manual-update flag cleared — AI satisfied the conversion.
    expect(result.current.manualUnitConversionPending[1]).toBe(false);
  });

  it('applyAiEstimate preserves a row-level auto-scale opt-in when the user enabled it before estimating', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [
      createVariant({ serving_size: 50, calories: 200 }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    act(() => {
      result.current.addVariant();
    });

    expect(result.current.variants[1]?.is_locked).toBe(false);

    act(() => {
      result.current.updateVariant(1, 'is_locked', true);
    });
    act(() => {
      result.current.updateVariant(1, 'serving_size', 2);
    });
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'cup');
    });

    act(() => {
      result.current.applyAiEstimate(1, {
        estimatedAmount: 240,
        confidence: 'medium',
      });
    });

    expect(result.current.variants[1]?.serving_size).toBe(2);
    expect(result.current.variants[1]?.serving_unit).toBe('cup');
    expect(result.current.variants[1]?.source).toBe('ai_estimate');
    expect(result.current.variants[1]?.is_locked).toBe(true);
    expect(result.current.manualUnitConversionPending[1]).toBe(false);
  });

  it('restores the exact saved AI variant when selecting a persisted AI unit', async () => {
    const initialVariants = createPersistedVariantFixture();

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(2);
    });

    act(() => {
      result.current.addVariant();
    });
    act(() => {
      result.current.updateVariant(2, 'serving_size', 2);
    });
    act(() => {
      result.current.updateVariant(2, 'serving_unit', 'cup');
    });

    expect(result.current.variants[2]?.source).toBe('ai_estimate');
    expect(result.current.variants[2]?.ai_confidence).toBe('medium');
    expect(result.current.variants[2]?.serving_size).toBe(1);
    expect(Number(result.current.variants[2]?.calories)).toBeCloseTo(260, 4);
    expect(result.current.manualUnitConversionPending[2]).toBe(false);
    expect(result.current.aiEstimatedUnits[2]).toBe('cup');
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('restores the exact saved manual variant when selecting the persisted original unit', async () => {
    const initialVariants = createPersistedVariantFixture();

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(2);
    });

    act(() => {
      result.current.addVariant();
    });
    act(() => {
      result.current.updateVariant(2, 'serving_size', 200);
    });
    act(() => {
      result.current.updateVariant(2, 'serving_unit', 'piece');
    });
    act(() => {
      result.current.updateVariant(2, 'serving_unit', 'g');
    });

    expect(result.current.variants[2]?.source).toBe('manual');
    expect(result.current.variants[2]?.ai_confidence).toBeNull();
    expect(result.current.variants[2]?.serving_size).toBe(100);
    expect(Number(result.current.variants[2]?.calories)).toBeCloseTo(100, 4);
    expect(result.current.manualUnitConversionPending[2]).toBe(false);
    expect(result.current.aiEstimatedUnits[2]).toBeNull();
  });

  it('uses a trusted manual donor category directly from a duplicated AI row without needing an intermediate click', async () => {
    const initialVariants = createPersistedVariantFixture();

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(2);
    });

    act(() => {
      result.current.duplicateVariant(1);
    });

    expect(result.current.variants[2]?.source).toBe('ai_estimate');

    act(() => {
      result.current.updateVariant(2, 'serving_unit', 'oz');
    });

    expect(result.current.variants[2]?.serving_unit).toBe('oz');
    expect(result.current.variants[2]?.source).toBe('manual');
    expect(result.current.variants[2]?.ai_confidence).toBeNull();
    expect(result.current.aiEstimatedUnits[2]).toBeNull();
    expect(result.current.manualUnitConversionPending[2]).toBe(false);
  });

  it('falls back to the manual-update path when no persisted donor exists', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = createPersistedVariantFixture();

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(2);
    });

    act(() => {
      result.current.duplicateVariant(0);
    });
    act(() => {
      result.current.updateVariant(2, 'serving_unit', 'tsp');
    });

    expect(result.current.variants[2]?.source).toBe('manual');
    expect(result.current.variants[2]?.serving_unit).toBe('tsp');
    expect(result.current.manualUnitConversionPending[2]).toBe(true);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        description:
          "Can't convert between units. Update nutrition values manually.",
      })
    );
  });

  it('keeps the AI suffix in the toast when a trusted manual row detours through another incompatible unit first', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [
      createVariant({ id: 'variant-g', is_default: true }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'piece');
    });
    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'cup');
    });

    expect(mockToast).toHaveBeenLastCalledWith(
      expect.objectContaining({
        description:
          "Can't convert between units. Update nutrition values manually.",
      })
    );
  });

  it('does not mention AI in the toast when AI services are unavailable', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [
      createVariant({ id: 'variant-g', is_default: true }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
        aiEstimatesAvailable: false,
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'cup');
    });

    expect(mockToast).toHaveBeenLastCalledWith(
      expect.objectContaining({
        description:
          "Can't convert between units. Update nutrition values manually.",
      })
    );
  });

  // Once a row has been AI-estimated, any unit swap (compatible OR
  // incompatible) keeps the AI tag and suppresses scaling. The user's rule:
  // sibling units in the same category should be AI-estimated independently
  // rather than math-derived from an AI value — otherwise it gets unclear
  // what's "real" vs "AI" in the form.
  it('keeps the AI tag and suppresses scaling when the AI row is swapped to a math-compatible unit', async () => {
    const initialVariants = [
      createVariant({ serving_size: 50, calories: 200 }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(1);
    });

    act(() => {
      result.current.addVariant();
    });
    act(() => {
      result.current.updateVariant(1, 'is_locked', true);
    });
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'cup');
    });
    act(() => {
      result.current.applyAiEstimate(1, {
        estimatedAmount: 240,
        confidence: 'high',
      });
    });

    expect(result.current.variants[1]?.source).toBe('ai_estimate');
    const cupCalories = Number(result.current.variants[1]?.calories ?? 0);
    expect(cupCalories).toBeGreaterThan(0);

    // Swap to a sibling-compatible unit (tsp). Math could derive this, but we
    // intentionally don't — AI rows isolate themselves so subsequent units
    // are also AI-estimated rather than math-derived from the AI value.
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'tsp');
    });

    expect(result.current.variants[1]?.serving_unit).toBe('tsp');
    // AI tag preserved.
    expect(result.current.variants[1]?.source).toBe('ai_estimate');
    expect(result.current.variants[1]?.ai_confidence).toBe('high');
    // Nutrition unchanged — no math scaling on AI rows.
    expect(Number(result.current.variants[1]?.calories)).toBe(cupCalories);
    // Pending so the AI button can re-offer for the new unit.
    expect(result.current.manualUnitConversionPending[1]).toBe(true);
  });

  // Swapping the AI row back to its originally-estimated unit recognizes the
  // round-trip and clears the pending-conversion state, so the user isn't
  // prompted to re-run AI for a unit it already has an estimate for.
  it('clears pending state when the AI row is swapped back to the originally-estimated unit', async () => {
    const initialVariants = [
      createVariant({ serving_size: 50, calories: 200 }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(1);
    });

    act(() => {
      result.current.addVariant();
    });
    act(() => {
      result.current.updateVariant(1, 'is_locked', true);
    });
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'cup');
    });
    act(() => {
      result.current.applyAiEstimate(1, {
        estimatedAmount: 240,
        confidence: 'medium',
      });
    });

    const aiCupCalories = Number(result.current.variants[1]?.calories ?? 0);

    // Swap away to a different unit, then back to the AI-estimated unit.
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'tsp');
    });
    expect(result.current.manualUnitConversionPending[1]).toBe(true);

    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'cup');
    });

    expect(result.current.variants[1]?.serving_unit).toBe('cup');
    expect(result.current.variants[1]?.source).toBe('ai_estimate');
    expect(result.current.variants[1]?.ai_confidence).toBe('medium');
    expect(Number(result.current.variants[1]?.calories)).toBe(aiCupCalories);
    // Pending cleared — the row is back to its known AI state.
    expect(result.current.manualUnitConversionPending[1]).toBe(false);
  });

  // The AI estimate anchors ALWAYS on the food's default variant, never on
  // the row's prior state. Stops AI estimates from compounding on themselves
  // (AI cup → 240g, then AI tbsp scaled from the AI cup → double error).
  it('anchors AI estimate on the default variant even when the row already has a prior state', async () => {
    const initialVariants = [
      createVariant({ serving_size: 100, calories: 400 }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(1);
    });

    act(() => {
      result.current.addVariant();
    });
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'cup');
    });
    act(() => {
      result.current.applyAiEstimate(1, {
        estimatedAmount: 240,
        confidence: 'medium',
      });
    });

    // The cup row carries a non-trivial AI value. Now swap to another
    // incompatible unit (tbsp) and re-estimate. If the anchor were the row's
    // prior state (AI cup), the result would compound. With default-anchored
    // estimation it scales cleanly from the 100g/400cal baseline.
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'tbsp');
    });
    act(() => {
      result.current.applyAiEstimate(1, {
        estimatedAmount: 15,
        confidence: 'medium',
      });
    });

    // 15 g (estimated) / 100 g (default) × 400 cal = 60 cal.
    expect(Number(result.current.variants[1]?.calories)).toBeCloseTo(60, 1);
    expect(result.current.variants[1]?.source).toBe('ai_estimate');
  });

  it('keeps the AI tag and suppresses scaling when the AI row is swapped to an incompatible unit', async () => {
    const initialVariants = [
      createVariant({ serving_size: 50, calories: 200 }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(1);
    });

    act(() => {
      result.current.addVariant();
    });
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'cup');
    });
    act(() => {
      result.current.applyAiEstimate(1, {
        estimatedAmount: 240,
        confidence: 'high',
      });
    });

    const cupCalories = result.current.variants[1]?.calories;
    expect(result.current.variants[1]?.source).toBe('ai_estimate');

    // Incompatible swap with no donor: cup (volume) → piece (count). AI
    // estimate stays until the user resolves the manual update.
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'piece');
    });

    expect(result.current.variants[1]?.serving_unit).toBe('piece');
    expect(result.current.variants[1]?.source).toBe('ai_estimate');
    expect(result.current.variants[1]?.ai_confidence).toBe('high');
    // Nutrition unchanged — math isn't a valid basis here, so we don't scale.
    expect(result.current.variants[1]?.calories).toBe(cupCalories);
    expect(result.current.manualUnitConversionPending[1]).toBe(true);
  });

  it('shows a manual-only toast and disables auto-scale for AI rows swapped to non-AI-convertible units', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = createPersistedVariantFixture();

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[1]?.is_locked).toBe(true);
    });

    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'piece');
    });

    expect(result.current.variants[1]?.is_locked).toBe(false);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        description:
          "Can't convert between units. Update nutrition values manually.",
      })
    );
  });

  it('keeps auto-scale on and offers AI when an AI row is swapped to an AI-convertible unit without a donor', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [
      createVariant({
        id: 'variant-cup-ai',
        serving_size: 1,
        serving_unit: 'cup',
        calories: 260,
        protein: 26,
        carbs: 52,
        fat: 13,
        is_default: true,
        source: 'ai_estimate',
        ai_confidence: 'medium',
      }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'g');
    });

    expect(result.current.variants[0]?.is_locked).toBe(true);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        description:
          "Can't convert between units. Update nutrition values manually.",
      })
    );
  });

  it('does not show a second toast when an AI row is swapped away and then back to its saved unit', async () => {
    const initialVariants = [
      createVariant({
        id: 'variant-cup-ai',
        serving_size: 1,
        serving_unit: 'cup',
        calories: 260,
        protein: 26,
        carbs: 52,
        fat: 13,
        is_default: true,
        source: 'ai_estimate',
        ai_confidence: 'medium',
      }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(1);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'tsp');
    });
    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'cup');
    });

    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it('turns auto-scale off for manual rows swapped to non-AI-convertible incompatible units', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [
      createVariant({ id: 'variant-g', is_default: true }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'piece');
    });

    expect(result.current.variants[0]?.is_locked).toBe(false);
  });

  it('keeps auto-scale on for manual rows swapped to AI-convertible incompatible units', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [
      createVariant({ id: 'variant-g', is_default: true }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_locked).toBe(true);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'cup');
    });

    expect(result.current.variants[0]?.is_locked).toBe(true);
  });

  it('keeps manual rows manual when another persisted row is AI-estimated', async () => {
    const initialVariants = createPersistedVariantFixture();

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(2);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'oz');
    });

    expect(result.current.variants[0]?.source).toBe('manual');
    expect(result.current.variants[0]?.ai_confidence).toBeNull();
  });

  it('clears the AI badge again when a row visits a saved AI unit and then switches to a trusted manual category', async () => {
    const initialVariants = createPersistedVariantFixture();

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(2);
    });

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'cup');
    });

    expect(result.current.variants[0]?.source).toBe('ai_estimate');

    act(() => {
      result.current.updateVariant(0, 'serving_unit', 'oz');
    });

    expect(result.current.variants[0]?.serving_unit).toBe('oz');
    expect(result.current.variants[0]?.source).toBe('manual');
    expect(result.current.variants[0]?.ai_confidence).toBeNull();
    expect(result.current.aiEstimatedUnits[0]).toBeNull();
  });

  it('drops AI provenance immediately when a nutrient field is manually edited', async () => {
    const initialVariants = [
      createVariant({ serving_size: 50, calories: 200 }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(1);
    });

    act(() => {
      result.current.addVariant();
    });
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'cup');
    });
    act(() => {
      result.current.applyAiEstimate(1, {
        estimatedAmount: 240,
        confidence: 'medium',
      });
    });

    expect(result.current.variants[1]?.source).toBe('ai_estimate');

    act(() => {
      result.current.updateVariant(1, 'calories', 800);
    });

    expect(result.current.variants[1]?.calories).toBe(800);
    expect(result.current.variants[1]?.source).toBe('manual');
    expect(result.current.variants[1]?.ai_confidence).toBeNull();
    expect(result.current.aiEstimatedUnits[1]).toBeNull();
  });

  it('keeps the AI badge and scales from the AI result when serving_size changes after an AI estimate', async () => {
    mockAutoScaleOnlineImports = true;
    const initialVariants = [
      createVariant({ serving_size: 50, calories: 200 }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(1);
    });

    act(() => {
      result.current.addVariant();
    });
    act(() => {
      result.current.updateVariant(1, 'is_locked', true);
    });
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'cup');
    });
    act(() => {
      result.current.applyAiEstimate(1, {
        estimatedAmount: 240,
        confidence: 'high',
      });
    });
    act(() => {
      result.current.updateVariant(1, 'serving_size', 3);
    });

    expect(result.current.variants[1]?.source).toBe('ai_estimate');
    expect(result.current.variants[1]?.is_locked).toBe(true);
    expect(result.current.variants[1]?.serving_unit).toBe('cup');
    expect(result.current.variants[1]?.serving_size).toBe(3);
    expect(result.current.variants[1]?.calories).toBeCloseTo(2880, 1);
    expect(result.current.variants[1]?.ai_confidence).toBe('high');
    expect(result.current.aiEstimatedUnits[1]).toBe('cup');
  });

  it('saves immediately after manual AI nutrition edits with manual provenance', async () => {
    const onSave = jest.fn();
    const initialVariants = [
      createVariant({ serving_size: 50, calories: 200, is_default: true }),
    ];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave,
      })
    );

    await waitFor(() => {
      expect(result.current.variants).toHaveLength(1);
    });

    act(() => {
      result.current.addVariant();
    });
    act(() => {
      result.current.updateVariant(1, 'serving_unit', 'cup');
    });
    act(() => {
      result.current.applyAiEstimate(1, {
        estimatedAmount: 240,
        confidence: 'medium',
      });
    });
    act(() => {
      result.current.updateVariant(1, 'calories', 800);
    });
    act(() => {
      result.current.updateField('name', 'Greek Yogurt');
    });

    await act(async () => {
      await result.current.handleSubmit({
        preventDefault: jest.fn(),
      } as unknown as React.FormEvent);
    });

    expect(mockSaveFood).toHaveBeenCalledWith(
      expect.objectContaining({
        variants: expect.arrayContaining([
          expect.objectContaining({
            serving_unit: 'cup',
            source: 'manual',
            ai_confidence: null,
          }),
        ]),
      })
    );
  });

  it('updates barcode field and performs validation/conflict checking', async () => {
    mockFetchQuery.mockResolvedValue({
      source: 'local',
      food: { id: 'other-food-id', name: 'Other Food' },
    });

    const { result } = renderHook(() =>
      useCustomFoodForm({
        onSave: jest.fn(),
      })
    );

    // Initial state
    expect(result.current.formData.barcode).toBe('');

    // Update barcode manually
    act(() => {
      result.current.updateField('barcode', 'ab');
    });
    expect(result.current.formData.barcode).toBe('ab');

    // Submit with invalid barcode (must fail validation)
    await act(async () => {
      await result.current.handleSubmit({
        preventDefault: jest.fn(),
      } as unknown as React.FormEvent);
    });
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Validation Error',
        description: 'Use 8 to 14 digits, or 4 to 48 letters and digits.',
      })
    );
    expect(mockSaveFood).not.toHaveBeenCalled();

    // Clear validation error and set valid barcode
    mockToast.mockClear();
    act(() => {
      result.current.updateField('barcode', '123456789012');
      result.current.updateField('name', 'Greek Yogurt');
    });

    // Submit with conflicting barcode
    await act(async () => {
      await result.current.handleSubmit({
        preventDefault: jest.fn(),
      } as unknown as React.FormEvent);
    });

    // It should trigger conflict check and set confirmation state, but not call saveFood yet
    expect(mockFetchQuery).toHaveBeenCalled();
    expect(result.current.showBarcodeConflictConfirmation).toBe(true);
    expect(result.current.barcodeConflictFoodName).toBe('Other Food');
    expect(mockSaveFood).not.toHaveBeenCalled();

    // Confirm conflict and save
    await act(async () => {
      await result.current.handleBarcodeConflictConfirm();
    });

    expect(mockSaveFood).toHaveBeenCalledWith(
      expect.objectContaining({
        foodData: expect.objectContaining({
          barcode: '123456789012',
        }),
      })
    );
  });

  it('saves a store label code with letters and rejects one with spaces', async () => {
    mockFetchQuery.mockResolvedValue({ source: 'not_found', food: null });
    const { result } = renderHook(() =>
      useCustomFoodForm({
        onSave: jest.fn(),
      })
    );
    const submit = async () => {
      await act(async () => {
        await result.current.handleSubmit({
          preventDefault: jest.fn(),
        } as unknown as React.FormEvent);
      });
    };

    act(() => {
      result.current.updateField('name', 'Label food');
      result.current.updateField('barcode', 'X 1');
    });
    await submit();
    expect(mockSaveFood).not.toHaveBeenCalled();

    mockToast.mockClear();
    act(() => {
      result.current.updateField('barcode', 'x00157jh7r');
    });
    await submit();
    expect(mockToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Validation Error' })
    );
    expect(mockSaveFood).toHaveBeenCalledWith(
      expect.objectContaining({
        foodData: expect.objectContaining({ barcode: 'x00157jh7r' }),
      })
    );
  });

  // Regression: "Refresh data from source" only overwrote the fields the data
  // source actually returned, leaving stale values for everything else (e.g.
  // an OpenFoodFacts cereal product that reports no sodium or vitamins). The
  // source stores 0 for nutrients it doesn't provide, which the form maps to
  // undefined (blank) — so a refresh must clear those fields just like a
  // fresh import would, instead of keeping whatever was there before.
  it('clears stale values for fields the data source does not provide on refresh', async () => {
    const staleVariant = createVariant({
      id: 'variant-1',
      serving_size: 100,
      serving_unit: 'g',
      is_default: true,
      source: 'imported',
      // Fields the source WILL provide again on refresh (stale values to update).
      calories: 340,
      carbs: 65,
      fat: 2,
      dietary_fiber: 2.5,
      protein: 6,
      saturated_fat: 0.5,
      sugars: 20,
      // Stale values the source does NOT provide — these must be cleared.
      sodium: 120,
      potassium: 300,
      cholesterol: 10,
      trans_fat: 0.3,
      polyunsaturated_fat: 0.9,
      monounsaturated_fat: 1.4,
      vitamin_a: 100,
      vitamin_c: 8,
      calcium: 45,
      iron: 1.2,
      caffeine_mg: 5,
      water_ml: 200,
      alcohol_g: 0.6,
      abv_percent: 0.5,
      glycemic_index: 'High',
    });

    // Stable reference: the hook's seeding effect depends on initialVariants,
    // so a fresh array per render would reseed forever.
    const initialVariants = [staleVariant];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants[0]?.is_default).toBe(true);
    });

    // Mirrors the OpenFoodFacts mapper: only energy, carbs, fat, fiber,
    // protein, saturated fat and sugars are present; sodium is null (unknown),
    // every other nutrient is 0 (the server's "not provided" marker) and there
    // is no glycemic index.
    const refreshedVariant: FoodVariant = {
      id: 'variant-1',
      serving_size: 100,
      serving_unit: 'g',
      is_default: true,
      calories: 367,
      carbs: 71,
      fat: 1.4,
      dietary_fiber: 3.2,
      protein: 7.1,
      saturated_fat: 0.2,
      sugars: 25.5,
      sodium: null,
      potassium: 0,
      cholesterol: 0,
      trans_fat: 0,
      polyunsaturated_fat: 0,
      monounsaturated_fat: 0,
      vitamin_a: 0,
      vitamin_c: 0,
      calcium: 0,
      iron: 0,
      caffeine_mg: 0,
      water_ml: 0,
      alcohol_g: 0,
      abv_percent: 0,
    };

    const refreshedFood = createFood({
      name: 'Wheetabix',
      brand: 'Nestlé',
      variants: undefined,
      default_variant: refreshedVariant,
    });

    act(() => {
      result.current.applyProviderRefresh(refreshedFood);
    });

    const refreshed = result.current.variants[0];

    // Fields the source provides are updated to the fresh values.
    expect(refreshed?.calories).toBe(367);
    expect(refreshed?.carbs).toBe(71);
    expect(refreshed?.fat).toBe(1.4);
    expect(refreshed?.dietary_fiber).toBe(3.2);
    expect(refreshed?.protein).toBe(7.1);
    expect(refreshed?.saturated_fat).toBe(0.2);
    expect(refreshed?.sugars).toBe(25.5);

    // Fields the source does not provide are cleared (0 -> blank), matching a
    // fresh import instead of retaining the stale values.
    expect(refreshed?.sodium).toBeUndefined();
    expect(refreshed?.potassium).toBeUndefined();
    expect(refreshed?.cholesterol).toBeUndefined();
    expect(refreshed?.trans_fat).toBeUndefined();
    expect(refreshed?.polyunsaturated_fat).toBeUndefined();
    expect(refreshed?.monounsaturated_fat).toBeUndefined();
    expect(refreshed?.vitamin_a).toBeUndefined();
    expect(refreshed?.vitamin_c).toBeUndefined();
    expect(refreshed?.calcium).toBeUndefined();
    expect(refreshed?.iron).toBeUndefined();
    expect(refreshed?.caffeine_mg).toBeUndefined();
    expect(refreshed?.water_ml).toBeUndefined();
    expect(refreshed?.alcohol_g).toBeUndefined();
    expect(refreshed?.abv_percent).toBeUndefined();

    // Glycemic index mirrors a fresh import: the source doesn't provide it, so
    // it resets to 'None' rather than keeping the stale 'High'.
    expect(refreshed?.glycemic_index).toBe('None');
  });

  it('rescales non-default variants from the refreshed default on provider refresh', async () => {
    mockAutoScaleOnlineImports = true;

    // Distinct nutrient values keep the three variants from merging during
    // seeding (equivalent variants collapse into a single row).
    const defaultVariant = createVariant({
      id: 'variant-1',
      is_default: true,
      is_locked: true,
      serving_size: 100,
      serving_unit: 'g',
      calories: 340,
      protein: 13,
      carbs: 65,
      fat: 2.5,
    });
    const halfPortion = createVariant({
      id: 'variant-2',
      is_default: false,
      is_locked: true,
      serving_size: 50,
      serving_unit: 'g',
      calories: 170,
      protein: 6.5,
      carbs: 32.5,
      fat: 1.25,
    });
    const tablespoons = createVariant({
      id: 'variant-3',
      is_default: false,
      is_locked: true,
      serving_size: 2,
      serving_unit: 'tbsp',
      calories: 85,
      protein: 3.25,
      carbs: 16.25,
      fat: 0.75,
    });

    // Stable reference: the hook's seeding effect depends on initialVariants,
    // so a fresh array per render would reseed forever.
    const initialVariants = [defaultVariant, halfPortion, tablespoons];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants.length).toBe(3);
      expect(result.current.variants[1]?.is_locked).toBe(true);
    });

    // The source now reports higher values for the default serving.
    const refreshedDefault: FoodVariant = {
      id: 'variant-1',
      serving_size: 100,
      serving_unit: 'g',
      is_default: true,
      calories: 390,
      protein: 25,
      carbs: 78,
      fat: 3,
    };

    const refreshedFood = createFood({
      name: 'Refreshed Food',
      brand: 'Acme',
      variants: undefined,
      default_variant: refreshedDefault,
    });

    act(() => {
      result.current.applyProviderRefresh(refreshedFood);
    });

    const refreshed = result.current.variants;

    // The default variant takes the fresh values.
    expect(refreshed[0]?.calories).toBe(390);
    expect(refreshed[0]?.protein).toBe(25);

    // The 50 g variant is rescaled from the REFRESHED default
    // (50 / 100 = 0.5), not from its own stale values: 390 * 0.5 = 195, not
    // 170. Its identity, serving data, and lock state survive the rescale.
    expect(refreshed[1]?.id).toBe('variant-2');
    expect(refreshed[1]?.is_default).toBe(false);
    expect(refreshed[1]?.is_locked).toBe(true);
    expect(refreshed[1]?.serving_size).toBe(50);
    expect(refreshed[1]?.serving_unit).toBe('g');
    expect(refreshed[1]?.calories).toBe(195);
    expect(refreshed[1]?.protein).toBe(12.5);
    expect(refreshed[1]?.carbs).toBe(39);
    expect(refreshed[1]?.fat).toBe(1.5);

    // g -> tbsp is not a supported conversion, so the tablespoon variant is
    // left untouched.
    expect(refreshed[2]?.id).toBe('variant-3');
    expect(refreshed[2]?.serving_unit).toBe('tbsp');
    expect(refreshed[2]?.serving_size).toBe(2);
    expect(refreshed[2]?.calories).toBe(85);
    expect(refreshed[2]?.protein).toBe(3.25);
  });

  it('scales a locked variant from the refreshed default after a provider refresh', async () => {
    mockAutoScaleOnlineImports = true;

    // Distinct nutrient values keep the two variants separate rows.
    const defaultVariant = createVariant({
      id: 'variant-1',
      is_default: true,
      is_locked: true,
      serving_size: 100,
      serving_unit: 'g',
      calories: 340,
      protein: 13,
      carbs: 65,
      fat: 2.5,
    });
    const halfPortion = createVariant({
      id: 'variant-2',
      is_default: false,
      is_locked: true,
      serving_size: 50,
      serving_unit: 'g',
      calories: 170,
      protein: 6.5,
      carbs: 32.5,
      fat: 1.25,
    });

    // Stable reference: the hook's seeding effect depends on initialVariants,
    // so a fresh array per render would reseed forever.
    const initialVariants = [defaultVariant, halfPortion];

    const { result } = renderHook(() =>
      useCustomFoodForm({
        initialVariants,
        onSave: jest.fn(),
      })
    );

    await waitFor(() => {
      expect(result.current.variants.length).toBe(2);
      expect(result.current.variants[1]?.is_locked).toBe(true);
    });

    const refreshedDefault: FoodVariant = {
      id: 'variant-1',
      serving_size: 100,
      serving_unit: 'g',
      is_default: true,
      calories: 390,
      protein: 25,
      carbs: 78,
      fat: 3,
    };

    const refreshedFood = createFood({
      name: 'Refreshed Food',
      brand: 'Acme',
      variants: undefined,
      default_variant: refreshedDefault,
    });

    act(() => {
      result.current.applyProviderRefresh(refreshedFood);
    });

    // Edit the locked 50 g variant's serving size. It must scale from the
    // refreshed scaling base (195 * 80/50 = 312), not the stale one
    // (170 * 80/50 = 272).
    act(() => {
      result.current.updateVariant(1, 'serving_size', 80);
    });

    const updated = result.current.variants[1];
    expect(updated?.serving_size).toBe(80);
    expect(updated?.calories).toBe(312);
    expect(updated?.protein).toBe(20);
    expect(updated?.carbs).toBe(62.4);
    expect(updated?.fat).toBe(2.4);
  });
});
