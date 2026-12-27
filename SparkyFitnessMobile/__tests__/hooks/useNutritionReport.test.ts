import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
import { fetchNutritionCompleteness } from '../../src/services/api/nutritionCompletenessApi';
jest.mock('../../src/services/api/nutritionCompletenessApi', () => ({
  fetchNutritionCompleteness: jest.fn(),
}));
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useNutritionReport } from '../../src/hooks/useNutritionReport';
import { fetchNutritionTrends } from '../../src/services/api/reportsApi';
import { fetchGoalsRange } from '../../src/services/api/goalsApi';
import { fetchDailySummaryRange } from '../../src/services/api/dailySummaryApi';
import { createQueryWrapper, createTestQueryClient } from './queryTestUtils';
import { onlineManager } from '@tanstack/react-query';
import {
  goalsRangeQueryKey,
  nutritionTrendsQueryKey,
} from '../../src/hooks/queryKeys';
import type { NutritionTrendPoint } from '../../src/services/api/reportsApi';
import type { DailyGoals } from '../../src/types/goals';
import type { DailyCalorieBalanceRow } from '@workspace/shared';

jest.mock('../../src/services/api/reportsApi', () => ({
  fetchNutritionTrends: jest.fn(),
}));
jest.mock('../../src/services/api/goalsApi', () => ({
  fetchGoalsRange: jest.fn(),
}));
jest.mock('../../src/services/api/dailySummaryApi', () => ({
  fetchDailySummaryRange: jest.fn(),
}));
let mockToday = '2026-12-03';
jest.mock('../../src/hooks/useDeviceClock', () => ({
  useToday: () => mockToday,
}));
const focusEffects: (() => void)[] = [];
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void) => {
    focusEffects.push(effect);
  },
}));

const mockFetchNutritionTrends = jest.mocked(fetchNutritionTrends);
const mockFetchGoalsRange = jest.mocked(fetchGoalsRange);
const mockFetchDailySummaryRange = jest.mocked(fetchDailySummaryRange);

const window = {
  startDate: '2026-12-01',
  endDate: '2026-12-02',
  days: 2,
  chartRange: '7d' as const,
};

const eaten = (date: string, calories: number) =>
  ({ date, calories, protein: 0, carbs: 0, fat: 0 }) as NutritionTrendPoint;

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

describe('useNutritionReport', () => {
  beforeEach(() => {
    mockToday = '2026-12-03';
    jest.clearAllMocks();
    useAppPreferencesStore.getState().setNutritionMinimumPercent(0);
    jest
      .mocked(fetchNutritionCompleteness)
      .mockResolvedValue({ ...window, days: [] });
    focusEffects.length = 0;
    mockFetchNutritionTrends.mockImplementation(async (startDate) =>
      startDate === window.startDate
        ? [eaten('2026-12-01', 2600), eaten('2026-12-02', 1300)]
        : []
    );
    const baseGoal = { calories: 1300 } as DailyGoals;
    mockFetchGoalsRange.mockResolvedValue({
      '2026-12-01': baseGoal,
      '2026-12-02': baseGoal,
    });
  });

  it('keeps today visible and includes it in statistics only after local midnight', async () => {
    mockToday = '2026-12-02';
    mockFetchDailySummaryRange.mockResolvedValue({ days: [] });
    const { result, rerender } = renderHook(
      () => useNutritionReport({ window }),
      {
        wrapper: createQueryWrapper(createTestQueryClient()),
      }
    );
    await waitFor(() =>
      expect(result.current.report?.insights.averages?.calories).toBe(2600)
    );
    expect(
      result.current.report?.series.map((point) => point.calories)
    ).toEqual([2600, 1300]);
    expect(result.current.report?.points).toHaveLength(1);
    mockToday = '2026-12-03';
    rerender(undefined);
    expect(result.current.report?.insights.averages?.calories).toBe(1950);
  });

  it('uses each period’s own goals and preserves the chart and goal alignment across a manual exclusion', async () => {
    useAppPreferencesStore.getState().setNutritionMinimumPercent(50);
    mockFetchNutritionTrends.mockImplementation(async (start) =>
      start === window.startDate
        ? [eaten('2026-12-01', 2600), eaten('2026-12-02', 300)]
        : [eaten('2026-11-29', 400), eaten('2026-11-30', 1000)]
    );
    mockFetchDailySummaryRange.mockResolvedValue({ days: [] });
    mockFetchGoalsRange.mockImplementation(async (start) =>
      Object.fromEntries(
        (start === window.startDate
          ? ['2026-12-01', '2026-12-02']
          : ['2026-11-29', '2026-11-30']
        ).map((date, index) => [
          date,
          { calories: index ? 2000 : 1500 } as DailyGoals,
        ])
      )
    );
    jest.mocked(fetchNutritionCompleteness).mockResolvedValue({
      ...window,
      days: [
        {
          date: '2026-12-01',
          categories: [
            {
              category: 'food',
              derivedHasEntries: true,
              explicitStatus: 'partial',
            },
          ],
        },
        {
          date: '2026-12-02',
          categories: [
            {
              category: 'food',
              derivedHasEntries: true,
              explicitStatus: 'complete',
            },
          ],
        },
      ],
    });
    const { result } = renderHook(() => useNutritionReport({ window }), {
      wrapper: createQueryWrapper(createTestQueryClient()),
    });
    await waitFor(() =>
      expect(result.current.report?.insights.previousAverageCalories).toBe(1000)
    );
    expect(result.current.report?.insights.averages?.calories).toBe(300);
    expect(result.current.report?.insights.goal.averageDifference).toBe(-1700);
    expect(result.current.report?.series).toHaveLength(2);
  });

  it('measures each day against its goal plus the calories exercise earned back', async () => {
    // 1,300 goal + 1,200 earned back - 2,600 eaten; Dec 2 has no row.
    mockFetchDailySummaryRange.mockResolvedValue({
      days: [balance('2026-12-01', 2600, -100)],
    });

    const { result } = renderHook(() => useNutritionReport({ window }), {
      wrapper: createQueryWrapper(createTestQueryClient()),
    });

    await waitFor(() =>
      expect(result.current.report?.goals).toEqual([2500, 1300])
    );
    expect(result.current.report?.insights.goal).toMatchObject({
      onTarget: 2,
      over: 0,
      averageDifference: 50,
    });
  });

  it('takes the budget from the balance row alone, so a stale row is not shifted by newer eaten', async () => {
    // The trends say 2,600 eaten, the older balance row 2,000 eaten with 500 left.
    mockFetchDailySummaryRange.mockResolvedValue({
      days: [balance('2026-12-01', 2000, 500)],
    });

    const { result } = renderHook(() => useNutritionReport({ window }), {
      wrapper: createQueryWrapper(createTestQueryClient()),
    });

    await waitFor(() =>
      expect(result.current.report?.goals).toEqual([2500, 1300])
    );
  });

  it('keeps loading until the balances arrive, so the goal-only line is never shown first', async () => {
    let resolveBalances: (value: {
      days: DailyCalorieBalanceRow[];
    }) => void = () => {};
    mockFetchDailySummaryRange.mockReturnValue(
      new Promise((resolve) => {
        resolveBalances = resolve;
      })
    );

    const { result } = renderHook(() => useNutritionReport({ window }), {
      wrapper: createQueryWrapper(createTestQueryClient()),
    });

    // Let this window's trends and the goals land; only the balances are outstanding.
    await waitFor(() => expect(mockFetchGoalsRange).toHaveBeenCalled());
    await act(async () => {
      await Promise.all(
        [
          ...mockFetchNutritionTrends.mock.results,
          ...mockFetchGoalsRange.mock.results,
        ].map((call) => call.value)
      );
    });
    expect(result.current.report).toBeNull();
    expect(result.current.isLoading).toBe(true);

    resolveBalances({ days: [balance('2026-12-01', 2600, -100)] });
    await waitFor(() =>
      expect(result.current.report?.goals).toEqual([2500, 1300])
    );
    expect(result.current.isLoading).toBe(false);
  });

  it('shows the report with the goal alone while offline, rather than holding it', async () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(
      nutritionTrendsQueryKey(window.startDate, window.endDate),
      [eaten('2026-12-01', 2600), eaten('2026-12-02', 1300)]
    );
    queryClient.setQueryData(
      goalsRangeQueryKey(window.startDate, window.endDate, true),
      {
        '2026-12-01': { calories: 1300 } as DailyGoals,
        '2026-12-02': { calories: 1300 } as DailyGoals,
      }
    );
    onlineManager.setOnline(false);
    try {
      const { result } = renderHook(() => useNutritionReport({ window }), {
        wrapper: createQueryWrapper(queryClient),
      });

      await waitFor(() =>
        expect(result.current.report?.goals).toEqual([1300, 1300])
      );
      expect(result.current.isLoading).toBe(false);
      expect(mockFetchDailySummaryRange).not.toHaveBeenCalled();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('falls back to the goal alone when the balances cannot be read (an older server)', async () => {
    mockFetchDailySummaryRange.mockRejectedValue(new Error('404'));

    const { result } = renderHook(() => useNutritionReport({ window }), {
      wrapper: createQueryWrapper(createTestQueryClient()),
    });

    await waitFor(() =>
      expect(result.current.report?.goals).toEqual([1300, 1300])
    );
    expect(result.current.isError).toBe(false);
  });

  it('reloads the balances when the report comes back into view', async () => {
    mockFetchDailySummaryRange.mockResolvedValue({
      days: [balance('2026-12-01', 2600, -1300)],
    });

    const { result } = renderHook(() => useNutritionReport({ window }), {
      wrapper: createQueryWrapper(createTestQueryClient()),
    });
    await waitFor(() =>
      expect(result.current.report?.goals).toEqual([1300, 1300])
    );

    // A workout logged elsewhere: the day now has 1,200 kcal more to spend.
    mockFetchDailySummaryRange.mockResolvedValue({
      days: [balance('2026-12-01', 2600, -100)],
    });
    focusEffects.forEach((effect) => effect());

    await waitFor(() =>
      expect(result.current.report?.goals).toEqual([2500, 1300])
    );
  });
});
