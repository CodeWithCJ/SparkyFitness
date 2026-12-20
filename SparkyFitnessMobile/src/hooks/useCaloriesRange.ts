import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchNutritionTrends } from '../services/api/reportsApi';
import { fetchGoalsRange } from '../services/api/goalsApi';
import { fetchDailySummaryRange } from '../services/api/dailySummaryApi';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { useToday } from './useDeviceClock';
import {
  nutritionTrendsQueryKey,
  goalsRangeQueryKey,
  dailySummaryRangeQueryKey,
} from './queryKeys';
import { addDays } from '../utils/dateUtils';
import { average } from '../utils/mathUtils';
import {
  RANGE_DAYS,
  type HealthTrendDateRange,
  type CaloriesDataPoint,
} from '../types/healthTrends';

interface UseCaloriesRangeOptions {
  range: HealthTrendDateRange;
  enabled?: boolean;
}

interface CaloriesRangeResult {
  caloriesData: CaloriesDataPoint[];
  /** Mean calories across every day in the window, zero-fill days included -- a day with
   * nothing logged is a real zero (see the comment below), not a missing value to exclude,
   * so it pulls the average down like any other day would. `null` only when the window
   * itself is empty. */
  averageCalories: number | null;
}

/**
 * Shares `nutritionTrendsQueryKey` with `useNutritionTrends` so a Calories page on the
 * Dashboard and a same-window Nutrient Trends screen reuse one cached fetch.
 */
export function useCaloriesRange({
  range,
  enabled = true,
}: UseCaloriesRangeOptions) {
  const today = useToday();
  const days = RANGE_DAYS[range];
  const startDate = addDays(today, -(days - 1));

  const {
    data,
    isLoading,
    isError,
    refetch: refetchData,
  } = useQuery({
    queryKey: nutritionTrendsQueryKey(startDate, today),
    queryFn: () => fetchNutritionTrends(startDate, today),
    enabled,
    select: (entries) => {
      const byDay = new Map(entries.map((entry) => [entry.date, entry]));

      // A day with no logged food genuinely means zero eaten, so every day in the window
      // gets a bar rather than being omitted the way a missing weigh-in is (#1587).
      const caloriesData: CaloriesDataPoint[] = [];
      for (let dayOffset = 0; dayOffset < days; dayOffset++) {
        const day = addDays(today, -(days - 1 - dayOffset));
        const entry = byDay.get(day);
        caloriesData.push({
          day,
          calories: entry?.calories ?? 0,
          protein: entry?.protein ?? 0,
          carbs: entry?.carbs ?? 0,
          fat: entry?.fat ?? 0,
        });
      }

      const averageCalories = average(
        caloriesData.map((point) => point.calories)
      );

      return { caloriesData, averageCalories };
    },
  });

  useRefetchOnFocus(refetchData, enabled);

  // Adjusted (adaptive) goals, matching the same flag the Dashboard's selected-date
  // calorie goal already resolves with.
  const goals = useQuery({
    queryKey: goalsRangeQueryKey(startDate, today, true),
    queryFn: () => fetchGoalsRange(startDate, today, true),
    enabled,
  });

  // Shares its key with the Nutrition report, so the same window is fetched once.
  const balances = useQuery({
    queryKey: dailySummaryRangeQueryKey(startDate, today),
    queryFn: () => fetchDailySummaryRange(startDate, today),
    enabled,
  });

  const { refetch: refetchGoals } = goals;
  const { refetch: refetchBalances } = balances;
  useRefetchOnFocus(refetchGoals, enabled);
  useRefetchOnFocus(refetchBalances, enabled);

  // Empty while either is loading, so the line is not drawn from the goal alone and
  // then jumps. A failed or paused (offline) request does not hold it.
  const goalsLoading = goals.isLoading || balances.isLoading;

  const calorieGoals = useMemo(() => {
    if (goalsLoading) return [];
    const goalsByDay = goals.data ?? {};
    const balanceByDay = new Map(
      (balances.data?.days ?? []).map((row) => [row.date, row])
    );
    const resolvedGoals: (number | null)[] = [];
    for (let dayOffset = 0; dayOffset < days; dayOffset++) {
      const day = addDays(today, -(days - 1 - dayOffset));
      // Eaten + remaining is the day's budget with what the calorie settings add back
      // (burned calories in Dynamic Goal), the same sum the Dashboard ring shows.
      const balance = balanceByDay.get(day);
      if (balance) {
        resolvedGoals.push(balance.eaten + balance.remaining);
        continue;
      }
      // No row: the request failed, or the server predates the range endpoint.
      const dailyGoals = goalsByDay[day];
      resolvedGoals.push(dailyGoals ? dailyGoals.calories : null);
    }
    return resolvedGoals;
  }, [goalsLoading, goals.data, balances.data, days, today]);

  const refetch = useCallback(async () => {
    await Promise.all([refetchData(), refetchGoals(), refetchBalances()]);
  }, [refetchData, refetchGoals, refetchBalances]);

  const result: CaloriesRangeResult = data ?? {
    caloriesData: [],
    averageCalories: null,
  };

  return {
    ...result,
    calorieGoals,
    isLoading,
    isError,
    refetch,
  };
}
