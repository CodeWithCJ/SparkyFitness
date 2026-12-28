import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useCaloriesRange } from '../../src/hooks/useCaloriesRange';
import { useNutritionTrends } from '../../src/hooks/useNutritionTrends';
import { fetchNutritionTrends } from '../../src/services/api/reportsApi';
import { fetchGoalsRange } from '../../src/services/api/goalsApi';
import { fetchDailySummaryRange } from '../../src/services/api/dailySummaryApi';
import { nutritionTrendsQueryKey } from '../../src/hooks/queryKeys';
import { addDays, getTodayDate } from '../../src/utils/dateUtils';
import type { DailyCalorieBalanceRow } from '@workspace/shared';
import {
  createTestQueryClient,
  createQueryWrapper,
  type QueryClient,
} from './queryTestUtils';

jest.mock('../../src/services/api/reportsApi', () => ({
  fetchNutritionTrends: jest.fn(),
}));

jest.mock('../../src/services/api/goalsApi', () => ({
  fetchGoalsRange: jest.fn(),
}));

jest.mock('../../src/services/api/dailySummaryApi', () => ({
  fetchDailySummaryRange: jest.fn(),
}));

// The device clock is read through a hook, so a test moves the day by changing what the
// mock returns instead of faking the system time.
let mockToday = getTodayDate();
jest.mock('../../src/hooks/useDeviceClock', () => ({
  useToday: () => mockToday,
}));

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: jest.fn((callback) => {
    callback();
  }),
}));

const mockFetchNutritionTrends = fetchNutritionTrends as jest.MockedFunction<
  typeof fetchNutritionTrends
>;
const mockFetchGoalsRange = fetchGoalsRange as jest.MockedFunction<
  typeof fetchGoalsRange
>;

const mockFetchDailySummaryRange =
  fetchDailySummaryRange as jest.MockedFunction<typeof fetchDailySummaryRange>;

const today = getTodayDate();

/** A full row as the server sends it, on a 1,300 goal; burned is what the budget added. */
const balance = (
  date: string,
  eatenKcal: number,
  remaining: number
): DailyCalorieBalanceRow => ({
  date,
  eaten: eatenKcal,
  remaining,
  goal: 1300,
  burned: eatenKcal + remaining - 1300,
  net: eatenKcal - (eatenKcal + remaining - 1300),
  progress: (eatenKcal / (eatenKcal + remaining)) * 100,
  bmr: 1600,
  bmrSource: 'formula',
  exerciseSource: 'logged',
  tdeeProjection: null,
  stepCalories: 0,
});

describe('useCaloriesRange', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchNutritionTrends.mockResolvedValue([]);
    mockFetchGoalsRange.mockResolvedValue({});
    mockFetchDailySummaryRange.mockResolvedValue({ days: [] });
    mockToday = today;
    queryClient = createTestQueryClient();
  });

  afterEach(() => {
    queryClient.clear();
  });

  test('requests the adjusted goal range for the same window', async () => {
    renderHook(() => useCaloriesRange({ range: '7d' }), {
      wrapper: createQueryWrapper(queryClient),
    });

    await waitFor(() => {
      expect(mockFetchGoalsRange).toHaveBeenCalledWith(
        addDays(today, -6),
        today,
        true
      );
    });
  });

  test('steps calorieGoals to the resolved value on the day it changed', async () => {
    mockFetchGoalsRange.mockResolvedValue({
      [addDays(today, -2)]: { calories: 1800 } as never,
      [addDays(today, -1)]: { calories: 2000 } as never,
      [today]: { calories: 2000 } as never,
    });

    const { result } = renderHook(() => useCaloriesRange({ range: '7d' }), {
      wrapper: createQueryWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const { calorieGoals } = result.current;
    expect(calorieGoals).toHaveLength(7);
    expect(calorieGoals[4]).toBe(1800); // addDays(today, -2)
    expect(calorieGoals[5]).toBe(2000); // addDays(today, -1)
    expect(calorieGoals[6]).toBe(2000); // today
  });

  test('resolves a day missing from the goals response to null', async () => {
    mockFetchGoalsRange.mockResolvedValue({
      [today]: { calories: 2000 } as never,
    });

    const { result } = renderHook(() => useCaloriesRange({ range: '7d' }), {
      wrapper: createQueryWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.calorieGoals[0]).toBeNull();
    expect(result.current.calorieGoals[6]).toBe(2000);
  });

  test('zero-fills a day the server did not return', async () => {
    const threeDaysAgo = addDays(today, -3);
    mockFetchNutritionTrends.mockResolvedValue([
      {
        date: threeDaysAgo,
        calories: 2000,
        protein: 150,
        carbs: 200,
        fat: 70,
        saturated_fat: 0,
        polyunsaturated_fat: 0,
        monounsaturated_fat: 0,
        trans_fat: 0,
        cholesterol: 0,
        sodium: 0,
        potassium: 0,
        dietary_fiber: 30,
        sugars: 0,
        vitamin_a: 0,
        vitamin_c: 0,
        calcium: 0,
        iron: 0,
        caffeine_mg: 0,
        water_ml: 0,
        alcohol_g: 0,
      },
    ]);

    const { result } = renderHook(() => useCaloriesRange({ range: '7d' }), {
      wrapper: createQueryWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const todayPoint = result.current.caloriesData.find(
      (point) => point.day === today
    );
    expect(todayPoint).toEqual({
      day: today,
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
    });

    const loggedPoint = result.current.caloriesData.find(
      (point) => point.day === threeDaysAgo
    );
    expect(loggedPoint).toEqual({
      day: threeDaysAgo,
      calories: 2000,
      protein: 150,
      carbs: 200,
      fat: 70,
    });
  });

  test('shares its cached fetch with useNutritionTrends for the same window', async () => {
    const { result: caloriesResult } = renderHook(
      () => useCaloriesRange({ range: '7d' }),
      { wrapper: createQueryWrapper(queryClient) }
    );
    const { result: trendsResult } = renderHook(
      () => useNutritionTrends({ range: '7d' }),
      { wrapper: createQueryWrapper(queryClient) }
    );

    await waitFor(() => {
      expect(caloriesResult.current.isLoading).toBe(false);
      expect(trendsResult.current.isLoading).toBe(false);
    });

    expect(mockFetchNutritionTrends).toHaveBeenCalledTimes(1);
    expect(mockFetchNutritionTrends).toHaveBeenCalledWith(
      addDays(today, -6),
      today
    );
    expect(
      queryClient.getQueryData(
        nutritionTrendsQueryKey(addDays(today, -6), today)
      )
    ).toBeDefined();
  });

  test('issues no goals request when disabled', async () => {
    renderHook(() => useCaloriesRange({ range: '7d', enabled: false }), {
      wrapper: createQueryWrapper(queryClient),
    });

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mockFetchGoalsRange).not.toHaveBeenCalled();
    expect(mockFetchDailySummaryRange).not.toHaveBeenCalled();
  });
  test("draws each day's goal at its budget, with burned calories added back", async () => {
    mockFetchGoalsRange.mockResolvedValue({
      [addDays(today, -1)]: { calories: 1300 } as never,
      [today]: { calories: 1300 } as never,
    });
    mockFetchDailySummaryRange.mockResolvedValue({
      days: [balance(addDays(today, -1), 1900, 400), balance(today, 600, 900)],
    });

    const { result } = renderHook(() => useCaloriesRange({ range: '7d' }), {
      wrapper: createQueryWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.calorieGoals).toHaveLength(7);
    });

    expect(mockFetchDailySummaryRange).toHaveBeenCalledWith(
      addDays(today, -6),
      today
    );
    expect(result.current.calorieGoals[5]).toBe(2300);
    expect(result.current.calorieGoals[6]).toBe(1500);
  });

  test('falls back to the goal alone when the budgets request fails', async () => {
    mockFetchGoalsRange.mockResolvedValue({
      [today]: { calories: 1300 } as never,
    });
    mockFetchDailySummaryRange.mockRejectedValue(new Error('404'));

    const { result } = renderHook(() => useCaloriesRange({ range: '7d' }), {
      wrapper: createQueryWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.calorieGoals[6]).toBe(1300);
    });
  });

  test('draws no goal line until the budgets arrive', async () => {
    mockFetchGoalsRange.mockResolvedValue({
      [today]: { calories: 1300 } as never,
    });
    let resolveBalances: (value: {
      days: DailyCalorieBalanceRow[];
    }) => void = () => {};
    mockFetchDailySummaryRange.mockReturnValue(
      new Promise((resolve) => {
        resolveBalances = resolve;
      })
    );

    const { result } = renderHook(() => useCaloriesRange({ range: '7d' }), {
      wrapper: createQueryWrapper(queryClient),
    });

    await act(async () => {
      await mockFetchGoalsRange.mock.results[0]?.value;
    });
    expect(result.current.calorieGoals).toEqual([]);

    await act(async () => {
      resolveBalances({ days: [balance(today, 600, 1200)] });
    });
    await waitFor(() => {
      expect(result.current.calorieGoals[6]).toBe(1800);
    });
  });
  test('moves its window to the new day while the screen stays open', async () => {
    const { rerender } = renderHook(() => useCaloriesRange({ range: '7d' }), {
      wrapper: createQueryWrapper(queryClient),
    });
    await waitFor(() => {
      expect(mockFetchDailySummaryRange).toHaveBeenCalledWith(
        addDays(today, -6),
        today
      );
    });

    mockToday = addDays(today, 1);
    rerender({});

    const start = addDays(today, -5);
    const end = addDays(today, 1);
    await waitFor(() => {
      expect(mockFetchDailySummaryRange).toHaveBeenCalledWith(start, end);
      expect(mockFetchNutritionTrends).toHaveBeenCalledWith(start, end);
      expect(mockFetchGoalsRange).toHaveBeenCalledWith(start, end, true);
    });
  });
});
