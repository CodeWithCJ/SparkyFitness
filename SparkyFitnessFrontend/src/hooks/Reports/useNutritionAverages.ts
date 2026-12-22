import { useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import {
  daysInRange,
  isDayString,
  nutritionDayReason,
  NUTRITION_MINIMUM_PERCENTAGES,
  type DailyCalorieBalanceRow,
} from '@workspace/shared';
import { getDailyCompleteness } from '@/api/Diary/dailyCompletenessService';
import { dailyCompletenessKeys } from '@/api/keys/diary';
import { effectiveCalorieGoal } from '@/utils/reportUtil';
import type { NutritionData } from '@/types/reports';
import type { ExpandedGoals } from '@/types/goals';

export function useNutritionAverages({
  startDate,
  endDate,
  today,
  owner,
  active,
  points,
  goals,
  balances,
}: {
  startDate: string;
  endDate: string;
  today: string;
  owner: string | null;
  active: boolean;
  points: NutritionData[];
  goals?: Record<string, ExpandedGoals>;
  balances?: Record<string, DailyCalorieBalanceRow>;
}) {
  const key = `sparky.nutritionMinimum.${owner}`;
  const [choices, setChoices] = useState<Record<string, number>>({});
  const minimum = useMemo(() => {
    if (choices[key] != null) return choices[key];
    try {
      const value = Number(window.localStorage.getItem(key));
      return NUTRITION_MINIMUM_PERCENTAGES.find((p) => p === value) ?? 0;
    } catch {
      return 0;
    }
  }, [choices, key]);
  const setMinimum = (value: number) => {
    setChoices((old) => ({ ...old, [key]: value }));
    try {
      window.localStorage.setItem(key, String(value));
    } catch {
      /* Session only when storage is disabled. */
    }
  };
  const dates = useMemo(
    () =>
      active && owner && isDayString(startDate) && isDayString(endDate)
        ? daysInRange(startDate, endDate)
        : [],
    [startDate, endDate, active, owner]
  );
  // Keep each request within the diary API's 367-day limit.
  const status = useQueries({
    queries: Array.from(
      { length: Math.ceil(dates.length / 367) },
      (_, index) => {
        const start = dates[index * 367]!;
        const end = dates[Math.min(dates.length, (index + 1) * 367) - 1]!;
        return {
          queryKey: [...dailyCompletenessKeys.all, 'range', owner, start, end],
          queryFn: () => getDailyCompleteness(start, end, owner ?? undefined),
          retry: false,
        };
      }
    ),
  });
  const states = new Map(
    status
      .flatMap((query) => query.data?.days ?? [])
      .map((day) => [day.date, day])
  );
  const included = new Set(
    points
      .filter(
        (point) =>
          nutritionDayReason(
            point.date,
            today,
            point.calories,
            effectiveCalorieGoal(balances?.[point.date]) ??
              goals?.[point.date]?.calories,
            minimum,
            states.get(point.date)
          ) === 'included'
      )
      .map((point) => point.date)
  );
  return {
    included,
    excluded: dates.filter((date) => !included.has(date)),
    total: dates.length,
    minimum,
    setMinimum,
    pending: status.some((query) => query.isLoading),
    unavailable: status.some((query) => query.isError),
  };
}
