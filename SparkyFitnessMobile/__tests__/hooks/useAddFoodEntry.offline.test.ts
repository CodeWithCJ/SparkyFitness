import { renderHook, waitFor, act } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import {
  isPendingEntry,
  useAddFoodEntry,
} from '../../src/hooks/useAddFoodEntry';
import { createFoodEntry } from '../../src/services/api/foodEntriesApi';
import {
  createFoodVariant,
  saveFood,
  updateFood,
} from '../../src/services/api/foodsApi';
import { ApiError } from '../../src/services/api/errors';
import { TimeoutError } from '../../src/utils/concurrency';
import { createTestQueryClient, createQueryWrapper } from './queryTestUtils';

jest.mock('../../src/services/api/foodEntriesApi', () => ({
  createFoodEntry: jest.fn(),
}));
jest.mock('../../src/services/api/foodsApi', () => ({
  createFoodVariant: jest.fn(),
  fetchFoodVariants: jest.fn(),
  saveFood: jest.fn(),
  updateFood: jest.fn(),
}));
const mockSetFoodEntryImages = jest.fn();
jest.mock('../../src/services/api/entryImagesApi', () => ({
  setFoodEntryImages: (...args: unknown[]) => mockSetFoodEntryImages(...args),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
const mockQueueFoodEntry = jest.fn();
jest.mock('../../src/offline/foodEntryHandOver', () => ({
  ...jest.requireActual('../../src/offline/foodEntryHandOver'),
  queueFoodEntry: (...args: unknown[]) => mockQueueFoodEntry(...args),
}));

const mockQueueFoodCreate = jest.fn();
const mockFindWaitingFood = jest.fn();
jest.mock('../../src/offline/foodCreateHandOver', () => ({
  ...jest.requireActual('../../src/offline/foodCreateHandOver'),
  queueFoodCreate: (...args: unknown[]) => mockQueueFoodCreate(...args),
  findWaitingFood: (...args: unknown[]) => mockFindWaitingFood(...args),
}));
const mockSaveFood = saveFood as jest.MockedFunction<typeof saveFood>;
const mockCreate = createFoodEntry as jest.MockedFunction<
  typeof createFoodEntry
>;

const libraryFood = {
  meal_type_id: 'meal-1',
  quantity: 1,
  unit: 'serving',
  entry_date: '2026-11-21',
  food_id: 'food-1',
  variant_id: 'variant-1',
};
const quickAdd = {
  meal_type_id: 'meal-1',
  quantity: 1,
  unit: 'serving',
  entry_date: '2026-11-21',
  food_name: 'Quick add',
  calories: 300,
  protein: 20,
  carbs: 30,
  fat: 10,
};

function setup(onSuccess = jest.fn()) {
  const queryClient = createTestQueryClient();
  const hook = renderHook(() => useAddFoodEntry({ onSuccess }), {
    wrapper: createQueryWrapper(queryClient),
  });
  return { ...hook, onSuccess };
}

describe('useAddFoodEntry while the server is unreachable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQueueFoodEntry.mockReset();
  });

  test.each([
    ['a food from the library', libraryFood],
    ['a quick-add', quickAdd],
  ])('keeps %s on the phone', async (_name, payload) => {
    mockCreate.mockRejectedValue(new TypeError('Network request failed'));
    mockQueueFoodEntry.mockResolvedValue(true);
    const { result, onSuccess } = setup();

    await act(async () => {
      result.current.addEntry({ createEntryPayload: payload });
    });

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    // The key the failed request carried is the key the upload will carry,
    // and the queued body does not hold the key itself.
    const sentKey = mockCreate.mock.calls[0][0].client_id;
    expect(sentKey).toEqual(expect.any(String));
    expect(mockQueueFoodEntry).toHaveBeenCalledWith(
      sentKey,
      payload,
      expect.any(Number)
    );
    const entry = onSuccess.mock.calls[0][0];
    expect(isPendingEntry(entry)).toBe(true);
    expect(entry.entry_date).toBe('2026-11-21');
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'info' })
    );
    expect(Toast.show).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error' })
    );
  });

  test('does not create deferred variants for a pending diary entry with a server food ID', async () => {
    mockCreate.mockRejectedValue(new TypeError('Network request failed'));
    mockQueueFoodEntry.mockResolvedValue(true);
    const { result, onSuccess } = setup();

    await act(async () => {
      const entry = await result.current.addEntryAsync({
        createEntryPayload: libraryFood,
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
      });

      expect(isPendingEntry(entry)).toBe(true);
      expect(entry.food_id).toBe(libraryFood.food_id);
    });

    expect(mockQueueFoodEntry).toHaveBeenCalledWith(
      expect.any(String),
      libraryFood,
      expect.any(Number)
    );
    expect(createFoodVariant).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(isPendingEntry(onSuccess.mock.calls[0][0])).toBe(true);
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        text1: 'Some equivalent units could not be saved',
      })
    );
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'info',
        text1: 'Saved on this phone',
      })
    );
    expect(Toast.show).not.toHaveBeenCalledWith(
      expect.objectContaining({
        text1: 'Failed to add food',
      })
    );
  });

  test('uploads no photo for an entry kept on the phone', async () => {
    mockCreate.mockRejectedValue(new TypeError('Network request failed'));
    mockQueueFoodEntry.mockResolvedValue(true);
    const { result, onSuccess } = setup();

    await act(async () => {
      result.current.addEntry({
        createEntryPayload: libraryFood,
        entryImages: { order: ['__new__0'], newUris: ['file:///plate.jpg'] },
        alsoSetFoodImages: true,
      });
    });

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(isPendingEntry(onSuccess.mock.calls[0][0])).toBe(true);
    expect(mockSetFoodEntryImages).not.toHaveBeenCalled();
    expect(updateFood).not.toHaveBeenCalled();
    expect(Toast.show).toHaveBeenCalledTimes(1);
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'info',
        text2: expect.stringContaining('photo'),
      })
    );
  });

  test('does not queue after a timeout: the server may have the entry', async () => {
    mockCreate.mockRejectedValue(new TimeoutError('Request', 1000));
    const { result, onSuccess } = setup();

    await act(async () => {
      result.current.addEntry({ createEntryPayload: libraryFood });
    });

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(mockQueueFoodEntry).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  test('does not queue an entry the server has to work out first', async () => {
    mockCreate.mockRejectedValue(new TypeError('Network request failed'));
    const { result } = setup();

    await act(async () => {
      // A meal is expanded by the server, so it cannot wait on the phone.
      result.current.addEntry({
        createEntryPayload: { ...libraryFood, meal_id: 'meal-9' },
      });
    });

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(mockQueueFoodEntry).not.toHaveBeenCalled();
  });

  test('shows the error for a request the server refused', async () => {
    mockCreate.mockRejectedValue(new ApiError('Bad request', 400));
    const { result } = setup();

    await act(async () => {
      result.current.addEntry({ createEntryPayload: libraryFood });
    });

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(mockQueueFoodEntry).not.toHaveBeenCalled();
  });
});

describe('useAddFoodEntry creating a food while the server is unreachable', () => {
  const food = {
    name: 'Homemade bread',
    brand: null,
    serving_size: 50,
    serving_unit: 'g',
    calories: 130,
    protein: 4,
    carbs: 25,
    fat: 1,
  };
  const entry = {
    meal_type_id: 'meal-1',
    quantity: 2,
    unit: 'g',
    entry_date: '2026-11-21',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockQueueFoodCreate.mockReset();
  });

  it('keeps the new food and its entry on the phone', async () => {
    mockSaveFood.mockRejectedValue(new TypeError('Network request failed'));
    mockQueueFoodCreate.mockResolvedValue(true);
    const { result, onSuccess } = setup();

    await act(async () => {
      result.current.addEntry({
        saveFoodPayload: food,
        createEntryPayload: entry,
      });
    });

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    const sentKey = mockSaveFood.mock.calls[0][0].client_id;
    expect(sentKey).toEqual(expect.any(String));
    // The food keeps the key its first request carried.
    expect(mockQueueFoodCreate).toHaveBeenCalledWith(
      sentKey,
      expect.any(String),
      food,
      entry,
      expect.any(Number)
    );
    expect(isPendingEntry(onSuccess.mock.calls[0][0])).toBe(true);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('does not queue after a timeout', async () => {
    mockSaveFood.mockRejectedValue(new TimeoutError('Request', 1000));
    const { result, onSuccess } = setup();

    await act(async () => {
      result.current.addEntry({
        saveFoodPayload: food,
        createEntryPayload: entry,
      });
    });

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(mockQueueFoodCreate).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('does not queue a barcode food when the person chose a share setting (#2435)', async () => {
    // Replayed later, a plain create would keep the sharing of a food the server matches by
    // barcode, so the choice could not be applied.
    mockSaveFood.mockRejectedValue(new TypeError('Network request failed'));
    mockQueueFoodCreate.mockResolvedValue(true);
    const { result, onSuccess } = setup();

    await act(async () => {
      result.current.addEntry({
        saveFoodPayload: { ...food, barcode: '0123456789012' },
        explicitSharing: false,
        createEntryPayload: entry,
      });
    });

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(mockQueueFoodCreate).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('still keeps a barcode food on the phone when no share choice was made', async () => {
    mockSaveFood.mockRejectedValue(new TypeError('Network request failed'));
    mockQueueFoodCreate.mockResolvedValue(true);
    const { result, onSuccess } = setup();

    await act(async () => {
      result.current.addEntry({
        saveFoodPayload: { ...food, barcode: '0123456789012' },
        createEntryPayload: entry,
      });
    });

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(mockQueueFoodCreate).toHaveBeenCalledTimes(1);
  });

  it('does not queue a new food whose equivalent servings need the server', async () => {
    mockSaveFood.mockRejectedValue(new TypeError('Network request failed'));
    mockQueueFoodCreate.mockResolvedValue(true);
    const { result, onSuccess } = setup();

    await act(async () => {
      result.current.addEntry({
        saveFoodPayload: food,
        deferredEquivalentVariants: [
          {
            serving_size: 0.05,
            serving_unit: 'kg',
            calories: food.calories,
            protein: food.protein,
            carbs: food.carbs,
            fat: food.fat,
          },
        ],
        createEntryPayload: entry,
      });
    });

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(mockQueueFoodCreate).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('says a food with a new unit needs a connection when offline', async () => {
    mockSaveFood.mockRejectedValue(new TypeError('Network request failed'));
    const { result } = setup();

    await act(async () => {
      result.current.addEntry({
        saveFoodPayload: food,
        saveThenCreateVariantPayload: {
          serving_size: 40,
          serving_unit: 'Bowl',
          calories: food.calories,
          protein: food.protein,
          carbs: food.carbs,
          fat: food.fat,
        },
        createEntryPayload: entry,
      });
    });

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text2:
            'This needs a connection to your server. Try again when you are back online.',
        })
      )
    );
    expect(mockQueueFoodCreate).not.toHaveBeenCalled();
  });

  it('does not queue a food that carries a picture', async () => {
    mockSaveFood.mockRejectedValue(new TypeError('Network request failed'));
    const { result } = setup();

    await act(async () => {
      result.current.addEntry({
        saveFoodPayload: food,
        saveFoodImages: { order: ['__new__0'], newUris: ['file:///a.jpg'] },
        createEntryPayload: entry,
      });
    });

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(mockQueueFoodCreate).not.toHaveBeenCalled();
  });
});

describe('useAddFoodEntry logging a food that is still waiting to upload', () => {
  const KEY = '11111111-1111-4111-8111-111111111111';
  const waitingFood = {
    name: 'Homemade bread',
    brand: null,
    serving_size: 50,
    serving_unit: 'g',
    calories: 130,
    protein: 4,
    carbs: 25,
    fat: 1,
  };
  const entry = {
    meal_type_id: 'meal-1',
    quantity: 2,
    unit: 'g',
    entry_date: '2026-11-21',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockQueueFoodCreate.mockReset();
    mockFindWaitingFood.mockReset();
  });

  it('keeps the entry with the food, under the food key, without asking the server', async () => {
    mockFindWaitingFood.mockResolvedValue({
      foodClientId: KEY,
      food: waitingFood,
    });
    mockQueueFoodCreate.mockResolvedValue(true);
    const { result, onSuccess } = setup();

    await act(async () => {
      result.current.addEntry({
        createEntryPayload: {
          ...entry,
          food_id: `pendingfood-${KEY}`,
          variant_id: `pendingvariant-${KEY}`,
        },
      });
    });

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockQueueFoodCreate).toHaveBeenCalledWith(
      KEY,
      expect.any(String),
      waitingFood,
      expect.not.objectContaining({ food_id: expect.anything() }),
      expect.any(Number)
    );
    expect(isPendingEntry(onSuccess.mock.calls[0][0])).toBe(true);
  });

  it('fails plainly once the food has uploaded under another id', async () => {
    mockFindWaitingFood.mockResolvedValue(null);
    const { result, onSuccess } = setup();

    await act(async () => {
      result.current.addEntry({
        createEntryPayload: {
          ...entry,
          food_id: `pendingfood-${KEY}`,
          variant_id: `pendingvariant-${KEY}`,
        },
      });
    });

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
