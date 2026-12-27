import type { QueryClient } from '@tanstack/react-query';
import {
  customReportDataQueryKeyRoot,
  glucoseContextQueryKeyRoot,
  dailySummaryQueryKey,
  dailySummaryRootQueryKey,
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
  if (affectedDates) {
    // A batch changes each daily summary but only needs one refresh of
    // shared reports and ranges, even when copying a full month.
    for (const entryDate of typeof affectedDates === 'string'
      ? [affectedDates]
      : affectedDates) {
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
