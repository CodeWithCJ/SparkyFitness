import type { QueryClient } from '@tanstack/react-query';
import {
  customReportDataQueryKeyRoot,
  glucoseContextQueryKeyRoot,
  dailySummaryQueryKey,
  dailySummaryRangeRootQueryKey,
  dailySummaryRootQueryKey,
  goalsRangeRootQueryKey,
  nutritionTrendsRootQueryKey,
  familyCopySourceQueryKey,
  familyCopySourceRootQueryKey,
  fastingRootQueryKey,
  foodEntriesRangeRootQueryKey,
  foodsQueryKey,
  foodVariantsQueryKey,
  waterIntakeLogQueryKey,
} from './queryKeys';
import { invalidateIntakeKinetics } from './invalidateIntakeKinetics';

export function invalidateFoodCache(
  queryClient: QueryClient,
  affectedDates?: string | readonly string[]
) {
  // Pinned custom charts plot calories, macros and water from these entries.
  void queryClient.invalidateQueries({
    queryKey: customReportDataQueryKeyRoot,
  });
  void queryClient.invalidateQueries({ queryKey: nutritionTrendsRootQueryKey });
  void queryClient.invalidateQueries({ queryKey: glucoseContextQueryKeyRoot });
  // The weekly calorie budget moves later days' adjusted goals.
  void queryClient.invalidateQueries({ queryKey: goalsRangeRootQueryKey });
  if (affectedDates) {
    const dates =
      typeof affectedDates === 'string' ? [affectedDates] : [...affectedDates];
    // The weekly calorie budget moves the targets of the days after a logged
    // day, and summaries never go stale on their own, so mark the later days
    // stale too. They refetch when next shown.
    const earliest = dates.reduce((a, b) => (a < b ? a : b), dates[0] ?? '');
    if (earliest) {
      // Ranges (balances, adjusted goals) hold those later targets as well.
      void queryClient.invalidateQueries({
        queryKey: dailySummaryRangeRootQueryKey,
      });
      void queryClient.invalidateQueries({
        queryKey: dailySummaryRootQueryKey,
        predicate: (query) => {
          const date = query.queryKey[1];
          return (
            typeof date === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(date) &&
            date > earliest
          );
        },
      });
    }
    // A batch changes each daily summary but only needs one refresh of
    // shared reports and ranges, even when copying a full month.
    for (const entryDate of dates) {
      void queryClient.invalidateQueries({
        queryKey: familyCopySourceQueryKey(entryDate),
        refetchType: 'all',
      });
      void queryClient.invalidateQueries({
        queryKey: dailySummaryQueryKey(entryDate),
        refetchType: 'all',
      });
      void invalidateIntakeKinetics(queryClient, entryDate, {
        refetchType: 'all',
      });
      void queryClient.invalidateQueries({
        queryKey: waterIntakeLogQueryKey(entryDate),
        refetchType: 'all',
      });
    }
  } else {
    void queryClient.invalidateQueries({
      queryKey: familyCopySourceRootQueryKey,
      refetchType: 'all',
    });
    void queryClient.invalidateQueries({
      queryKey: dailySummaryRootQueryKey,
      refetchType: 'all',
    });
    void invalidateIntakeKinetics(queryClient, undefined, {
      refetchType: 'all',
    });
  }
  void queryClient.invalidateQueries({
    queryKey: [...foodsQueryKey],
  });
  void queryClient.invalidateQueries({
    queryKey: fastingRootQueryKey,
    refetchType: 'all',
  });
  // Nutrient trends read food entries over a range, so they must not show an
  // entry that was just edited or deleted.
  void queryClient.invalidateQueries({
    queryKey: foodEntriesRangeRootQueryKey,
    refetchType: 'all',
  });
}

/** Refreshes everything that shows a library food after the food itself changed. */
export function invalidateFoodCaches(
  queryClient: QueryClient,
  foodId: string
): void {
  for (const queryKey of [
    foodVariantsQueryKey(foodId),
    foodsQueryKey,
    ['foodsLibrary'],
    ['foodSearch'],
    ['foodDetail', foodId],
    ['favorites'],
    ['meals'],
    ['mealDetail'],
    ['mealPlans'],
    ['mealPlanTemplate'],
    ['dailySummary'],
    ['foodEntryMealDetail'],
  ]) {
    void queryClient.invalidateQueries({ queryKey, refetchType: 'all' });
  }
}
