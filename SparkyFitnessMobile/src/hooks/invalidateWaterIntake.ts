import type { QueryClient } from '@tanstack/react-query';
import {
  customReportDataQueryKeyRoot,
  glucoseContextQueryKeyRoot,
  dailySummaryQueryKey,
  waterIntakeLogQueryKey,
  recentMealsQueryKeyRoot,
  topMealsQueryKeyRoot,
} from './queryKeys';
import { invalidateIntakeKinetics } from './invalidateIntakeKinetics';

/**
 * Refreshes everything a changed drink touches for one day. Shared by the
 * dashboard's water buttons and the NFC tag path, so neither can forget one.
 */
export function invalidateWaterIntakeQueries(
  queryClient: QueryClient,
  date: string
): void {
  void queryClient.invalidateQueries({ queryKey: glucoseContextQueryKeyRoot });
  // Pinned custom charts can plot water drunk.
  void queryClient.invalidateQueries({
    queryKey: customReportDataQueryKeyRoot,
  });
  queryClient.invalidateQueries({ queryKey: dailySummaryQueryKey(date) });
  // The itemized log backs hydration reminders and the watch's log view.
  queryClient.invalidateQueries({ queryKey: waterIntakeLogQueryKey(date) });
  // A meal-linked drink (#2898) logs a saved meal.
  void queryClient.invalidateQueries({ queryKey: recentMealsQueryKeyRoot });
  void queryClient.invalidateQueries({ queryKey: topMealsQueryKeyRoot });
  // A linked container logs a drink that can move the day's intake curves.
  void invalidateIntakeKinetics(queryClient, date);
}
