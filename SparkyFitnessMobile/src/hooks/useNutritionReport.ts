import { useToday } from './useDeviceClock';
import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { fetchNutritionTrends } from '../services/api/reportsApi';
import { fetchGoalsRange } from '../services/api/goalsApi';
import { fetchDailySummaryRange } from '../services/api/dailySummaryApi';
import { addDays } from '../utils/dateUtils';
import {
  buildNutritionInsights,
  toCaloriesSeries,
} from '../utils/nutritionReport';
import type { ReportWindow } from '../utils/trendRange';
import {
  dailySummaryRangeQueryKey,
  goalsRangeQueryKey,
  nutritionTrendsQueryKey,
} from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

const emptyPoint = {
  date: '',
  calories: 0,
  protein: 0,
  carbs: 0,
  fat: 0,
  saturated_fat: 0,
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
  caffeine_mg: 0,
  water_ml: 0,
  alcohol_g: 0,
  added_sugars: 0,
};

/**
 * The Nutrition report: this window, the one before it (for the change figure) and each
 * day's calorie budget. The current window and goals share cache keys with the
 * Dashboard's calories page, so they are not refetched when both are open.
 */
export function useNutritionReport({ window }: { window: ReportWindow }) {
  const today = useToday();
  const { startDate, endDate, days } = window;
  const previousEnd = addDays(startDate, -1);
  const previousStart = addDays(previousEnd, -(days - 1));

  const [current, previous, goals, balances] = useQueries({
    queries: [
      {
        queryKey: nutritionTrendsQueryKey(startDate, endDate),
        queryFn: () => fetchNutritionTrends(startDate, endDate),
      },
      {
        queryKey: nutritionTrendsQueryKey(previousStart, previousEnd),
        queryFn: () => fetchNutritionTrends(previousStart, previousEnd),
      },
      {
        queryKey: goalsRangeQueryKey(startDate, endDate, true),
        queryFn: () => fetchGoalsRange(startDate, endDate, true),
      },
      {
        queryKey: dailySummaryRangeQueryKey(startDate, endDate),
        queryFn: () => fetchDailySummaryRange(startDate, endDate),
      },
    ],
  });

  useRefetchOnFocus(current.refetch);
  // A change made elsewhere (the web, another phone) reaches this range only on a reload.
  useRefetchOnFocus(balances.refetch);

  // Held while the goals or budgets are loading, so the goal line and counts are not
  // drawn without them first and then jump. A failed or paused (offline) request does
  // not hold it; the goal alone is used below.
  const goalsLoading = goals.isLoading || balances.isLoading;

  const report = useMemo(() => {
    if (!current.data || goalsLoading) return null;
    const byDay = new Map(current.data.map((point) => [point.date, point]));
    const points = Array.from({ length: days }, (_, index) => {
      const day = addDays(startDate, index);
      return byDay.get(day) ?? { ...emptyPoint, date: day };
    });
    const goalByDay = goals.data ?? {};
    const balanceByDay = new Map(
      (balances.data?.days ?? []).map((row) => [row.date, row])
    );
    // The row's own eaten + remaining is the day's budget with whatever the calorie
    // settings add back (burned calories in Dynamic Goal); the goal alone leaves that
    // out. Both come from one response, so the sum holds even if the row is stale.
    const dayGoals = points.map((point) => {
      const balance = balanceByDay.get(point.date);
      if (balance) return balance.eaten + balance.remaining;
      // No row: the request failed, or the server predates the range endpoint.
      const dailyGoals = goalByDay[point.date];
      return dailyGoals ? dailyGoals.calories : null;
    });
    // Keep the full chart and goal line. Only completed calendar days feed statistics.
    const historical = points.filter((point) => point.date < today);
    const previousPoints = (previous.data ?? []).filter(
      (point) => point.date < today
    );
    const macroGoals = {
      protein: historical.map(
        (point) => goalByDay[point.date]?.protein ?? null
      ),
      carbs: historical.map((point) => goalByDay[point.date]?.carbs ?? null),
      fat: historical.map((point) => goalByDay[point.date]?.fat ?? null),
    };
    return {
      series: toCaloriesSeries(points),
      points: historical,
      previousPoints,
      dayGoalSets: historical.map((point) => goalByDay[point.date] ?? null),
      goals: dayGoals,
      insights: buildNutritionInsights(
        historical,
        previousPoints,
        dayGoals.slice(0, historical.length),
        macroGoals
      ),
    };
  }, [
    today,
    current.data,
    previous.data,
    goals.data,
    balances.data,
    goalsLoading,
    days,
    startDate,
  ]);

  return {
    report,
    isLoading: current.isLoading || goalsLoading,
    isError: current.isError,
  };
}
