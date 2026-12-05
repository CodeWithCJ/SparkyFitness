import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  computeProjectedDailyTotals,
  type LiveDailyBaseline,
  type LiveNutritionDelta,
  type ProjectedDailyTotals,
} from '@workspace/shared';
import {
  buildDailySummary,
  loadDailySummaryRawData,
} from '../services/dailySummaryService';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { dailySummaryQueryKey } from './queryKeys';

interface UseLiveDailyTotalsOptions {
  date: string;
  delta: Partial<LiveNutritionDelta>;
  enabled?: boolean;
}

interface UseLiveDailyTotalsResult {
  totals: ProjectedDailyTotals | null;
  isLoading: boolean;
  isEnabled: boolean;
  refetch: () => void;
}

export function useLiveDailyTotals({
  date,
  delta,
  enabled = true,
}: UseLiveDailyTotalsOptions): UseLiveDailyTotalsResult {
  const liveDailyTotalsEnabled = useAppPreferencesStore(
    (s) => s.liveDailyTotalsEnabled
  );
  const isEnabled = enabled && liveDailyTotalsEnabled && Boolean(date);

  const {
    data: summary,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: dailySummaryQueryKey(date),
    queryFn: () => loadDailySummaryRawData(date),
    select: (raw) => buildDailySummary(date, raw),
    enabled: isEnabled,
  });

  const totals = useMemo(() => {
    if (!isEnabled || !summary) return null;
    const baseline: LiveDailyBaseline = {
      eaten: summary.calorieBalance.eaten,
      remaining: summary.calorieBalance.remaining,
      goal: summary.calorieBalance.goal,
      protein: summary.protein,
      carbs: summary.carbs,
      fat: summary.fat,
      fiber: summary.fiber,
    };
    return computeProjectedDailyTotals(baseline, delta);
  }, [isEnabled, summary, delta]);

  return {
    totals,
    isLoading: isEnabled && isLoading,
    isEnabled,
    refetch,
  };
}
