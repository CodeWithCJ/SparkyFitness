import { useMemo, useCallback } from 'react';
import { useQueries } from '@tanstack/react-query';
import { nutritionDayReason, daysInRange } from '@workspace/shared';
import { fetchNutritionTrends } from '../services/api/reportsApi';
import { fetchGoalsRange } from '../services/api/goalsApi';
import { fetchDailySummaryRange } from '../services/api/dailySummaryApi';
import { fetchNutritionCompleteness } from '../services/api/nutritionCompletenessApi';
import { getActiveServerConfig } from '../services/storage';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useToday } from './useDeviceClock';
import {
  dailySummaryRangeQueryKey,
  goalsRangeQueryKey,
  nutritionTrendsQueryKey,
  nutritionCompletenessRoot,
} from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

export function useNutritionWindow(
  startDate: string,
  endDate: string,
  enabled = true,
  comparison = false
) {
  const today = useToday();
  const minimum = useAppPreferencesStore((s) => s.nutritionMinimumPercent);
  const needGoals = enabled && (!comparison || minimum > 0);
  const [trends, goals, balances, status] = useQueries({
    queries: [
      {
        queryKey: nutritionTrendsQueryKey(startDate, endDate),
        queryFn: () => fetchNutritionTrends(startDate, endDate),
        enabled,
      },
      {
        queryKey: goalsRangeQueryKey(startDate, endDate, true),
        queryFn: () => fetchGoalsRange(startDate, endDate, true),
        enabled: needGoals,
      },
      {
        queryKey: dailySummaryRangeQueryKey(startDate, endDate),
        queryFn: () => fetchDailySummaryRange(startDate, endDate),
        enabled: needGoals,
      },
      {
        queryKey: [...nutritionCompletenessRoot, startDate, endDate],
        queryFn: async () => {
          const config = await getActiveServerConfig();
          const response = await fetchNutritionCompleteness(
            startDate,
            endDate,
            config ?? undefined
          );
          return { response, serverConfigId: config?.id ?? null };
        },
        enabled,
        retry: false,
      },
    ],
  });
  useRefetchOnFocus(trends.refetch, enabled);
  useRefetchOnFocus(goals.refetch, needGoals);
  useRefetchOnFocus(balances.refetch, needGoals);
  useRefetchOnFocus(status.refetch, enabled);
  const rows = useMemo(() => {
    const points = new Map(trends.data?.map((point) => [point.date, point]));
    const budgets = new Map(balances.data?.days.map((row) => [row.date, row]));
    const states = new Map(
      status.data?.response.days.map((day) => [day.date, day])
    );
    return daysInRange(startDate, endDate).map((date) => {
      const point = points.get(date);
      const dailyGoals = goals.data?.[date] ?? null;
      const balance = budgets.get(date);
      // Include dynamic exercise credit, just like the Dashboard ring.
      const goal = balance
        ? balance.eaten + balance.remaining
        : (dailyGoals?.calories ?? null);
      const day = states.get(date);
      const reason = nutritionDayReason(
        date,
        today,
        Number(point?.calories ?? 0),
        goal,
        minimum,
        day
      );
      return {
        date,
        point,
        goal,
        dailyGoals,
        reason,
        status:
          day?.categories.find((item) => item.category === 'food')
            ?.explicitStatus ?? null,
      };
    });
  }, [
    startDate,
    endDate,
    today,
    minimum,
    trends.data,
    balances.data,
    goals.data,
    status.data,
  ]);
  const reloadTrends = trends.refetch;
  const reloadGoals = goals.refetch;
  const reloadBalances = balances.refetch;
  const reloadStatus = status.refetch;
  const refetch = useCallback(async () => {
    await Promise.all([
      reloadTrends(),
      reloadGoals(),
      reloadBalances(),
      reloadStatus(),
    ]);
  }, [reloadTrends, reloadGoals, reloadBalances, reloadStatus]);
  return {
    rows,
    available: !!trends.data,
    canEdit: !!status.data,
    serverConfigId: status.data?.serverConfigId ?? null,
    isLoading:
      trends.isLoading ||
      goals.isLoading ||
      balances.isLoading ||
      status.isLoading,
    isError: trends.isError,
    refetch,
  };
}
