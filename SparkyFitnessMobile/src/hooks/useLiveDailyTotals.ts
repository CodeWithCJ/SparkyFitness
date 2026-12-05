import { useMemo } from 'react';
import {
  computeProjectedDailyTotals,
  type LiveDailyBaseline,
  type LiveNutritionDelta,
  type ProjectedDailyTotals,
} from '@workspace/shared';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useDailySummary } from './useDailySummary';

interface UseLiveDailyTotalsOptions {
  date: string;
  delta: Partial<LiveNutritionDelta>;
  enabled?: boolean;
}

interface UseLiveDailyTotalsResult {
  totals: ProjectedDailyTotals | null;
  isLoading: boolean;
  isEnabled: boolean;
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

  const { summary, isLoading } = useDailySummary({
    date,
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
  };
}
