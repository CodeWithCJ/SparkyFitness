import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { barcodeKeys } from '@/api/keys/barcodes';
import {
  useCreateFoodDatabaseItemMutation,
  useCreateFoodMutation,
  useDeleteFoodMutation,
} from '@/hooks/Foods/useFoods';
import { createFood, deleteFood } from '@/api/Foods/foodService';
import { createFoodEntry } from '@/api/Diary/foodEntryService';
import { dailyCompletenessKeys } from '@/api/keys/diary';

jest.mock('@/api/Foods/foodService', () => ({
  createFood: jest.fn(),
  deleteFood: jest.fn(),
}));
jest.mock('@/api/Diary/foodEntryService', () => ({
  createFoodEntry: jest.fn(),
  loadMiniNutritionTrendData: jest.fn(),
}));
jest.mock('@/i18n', () => ({
  __esModule: true,
  default: { t: (key: string, fallback?: string) => fallback ?? key },
}));
jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

describe('food mutations refresh cached barcode results', () => {
  let client: QueryClient;
  const keys = [
    barcodeKeys.lookup('account-a', '1234567890123'),
    barcodeKeys.alternatives('account-a', '1234567890123'),
  ];
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    jest.clearAllMocks();
    client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    for (const key of keys) client.setQueryData(key, { food: null });
  });

  afterEach(() => client.clear());

  it('rechecks a previous miss after creating a food', async () => {
    jest.mocked(createFood).mockResolvedValue({
      id: 'new-food',
      name: 'Yogurt',
      is_custom: true,
    });
    const { result } = renderHook(() => useCreateFoodDatabaseItemMutation(), {
      wrapper,
    });
    await act(async () =>
      result.current.mutateAsync({
        name: 'Yogurt',
        calories: 100,
        protein: 10,
        carbs: 6,
        fat: 4,
        serving_size: 100,
        serving_unit: 'g',
      })
    );
    for (const key of keys)
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('refreshes the diary and Day completeness after adding a food to a meal', async () => {
    jest.mocked(createFoodEntry).mockResolvedValue(undefined);
    const completenessKey = dailyCompletenessKeys.day('2026-12-17');
    client.setQueryData(completenessKey, []);
    const { result } = renderHook(() => useCreateFoodMutation(), { wrapper });
    await act(async () =>
      result.current.mutateAsync({
        foodData: {
          food_id: 'food-1',
          meal_type: 'breakfast',
          quantity: 1,
          unit: 'g',
          entry_date: '2026-12-17',
        },
      })
    );
    expect(client.getQueryState(completenessKey)?.isInvalidated).toBe(true);
  });

  it('drops stale local matches after deleting a food', async () => {
    jest.mocked(deleteFood).mockResolvedValue({
      message: 'Food deleted',
      status: 'deleted',
    });
    const { result } = renderHook(() => useDeleteFoodMutation(), { wrapper });
    await act(async () => result.current.mutateAsync({ foodId: 'old-food' }));
    for (const key of keys)
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });
});
