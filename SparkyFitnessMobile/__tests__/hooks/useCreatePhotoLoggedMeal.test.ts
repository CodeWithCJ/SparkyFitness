import { act, renderHook } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import type {
  FoodPhotoLogRequest,
  FoodPhotoLogResponse,
} from '@workspace/shared';
import { useCreatePhotoLoggedMeal } from '../../src/hooks/useCreatePhotoLoggedMeal';
import { setFoodEntryMealImages } from '../../src/services/api/entryImagesApi';
import { createPhotoLoggedMeal } from '../../src/services/api/foodEntryMealsApi';
import { createTestQueryClient, createQueryWrapper } from './queryTestUtils';

jest.mock('../../src/services/api/foodEntryMealsApi', () => ({
  createPhotoLoggedMeal: jest.fn(),
}));
jest.mock('../../src/services/api/entryImagesApi', () => ({
  setFoodEntryMealImages: jest.fn(),
}));
jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

const payload = { mode: 'grouped' } as FoodPhotoLogRequest;

const logged = (
  overrides: Partial<FoodPhotoLogResponse> = {}
): FoodPhotoLogResponse => ({
  mode: 'grouped',
  food_entry_meal_id: 'meal-1',
  meal_template_id: null,
  food_entry_ids: ['entry-1'],
  created_food_ids: [],
  ...overrides,
});

describe('useCreatePhotoLoggedMeal', () => {
  const onSuccess = jest.fn();

  const renderLogHook = () =>
    renderHook(() => useCreatePhotoLoggedMeal({ onSuccess }), {
      wrapper: createQueryWrapper(createTestQueryClient()),
    });

  beforeEach(() => {
    jest.clearAllMocks();
    (createPhotoLoggedMeal as jest.Mock).mockResolvedValue(logged());
    (setFoodEntryMealImages as jest.Mock).mockResolvedValue({});
  });

  it('uploads the estimate photos to the meal it just logged', async () => {
    const { result } = renderLogHook();

    await act(async () => {
      await result.current.logEstimateAsync({
        payload,
        photoUris: ['file:///plate.jpg', 'file:///side.jpg'],
      });
    });

    expect(setFoodEntryMealImages).toHaveBeenCalledWith(
      'meal-1',
      ['__new__0', '__new__1'],
      ['file:///plate.jpg', 'file:///side.jpg']
    );
    expect(onSuccess).toHaveBeenCalledWith(logged(), true);
  });

  it('keeps the logged meal when the photo upload fails, and says so', async () => {
    (setFoodEntryMealImages as jest.Mock).mockRejectedValue(
      new Error('upload failed')
    );
    const { result } = renderLogHook();

    await act(async () => {
      await result.current.logEstimateAsync({
        payload,
        photoUris: ['file:///plate.jpg'],
      });
    });

    expect(createPhotoLoggedMeal).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith(logged(), false);
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error' })
    );
  });

  it('uploads nothing when the flow carried no photos', async () => {
    const { result } = renderLogHook();

    await act(async () => {
      await result.current.logEstimateAsync({ payload });
    });

    expect(setFoodEntryMealImages).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledWith(logged(), true);
  });

  it('uploads nothing when the log made no parent meal', async () => {
    const combined = logged({ mode: 'combined', food_entry_meal_id: null });
    (createPhotoLoggedMeal as jest.Mock).mockResolvedValue(combined);
    const { result } = renderLogHook();

    await act(async () => {
      await result.current.logEstimateAsync({
        payload,
        photoUris: ['file:///plate.jpg'],
      });
    });

    expect(setFoodEntryMealImages).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledWith(combined, true);
  });
});
