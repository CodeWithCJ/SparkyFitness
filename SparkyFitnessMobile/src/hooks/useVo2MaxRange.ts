import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  fetchCustomCategories,
  fetchCustomMeasurementsRange,
  fetchDailyVo2Max,
} from '../services/api/measurementsApi';
import {
  dailyVo2MaxReadings,
  VO2_MAX_CUSTOM_CATEGORY,
  type RunningEstimatesResponse,
  type Vo2MaxCustomEntry,
} from '@workspace/shared';
import { useRunEstimates } from './useRunEstimates';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { vo2MaxRangeQueryKey } from './queryKeys';
import { addDays, getTodayDate } from '../utils/dateUtils';
import {
  RANGE_DAYS,
  type HealthTrendDateRange,
  type Vo2MaxDataPoint,
} from '../types/healthTrends';

/** The synced custom-measurement readings in the window. */
async function customVo2Max(
  startDate: string,
  endDate: string
): Promise<Vo2MaxCustomEntry[]> {
  const categories = await fetchCustomCategories();
  const category = categories.find((c) => c.name === VO2_MAX_CUSTOM_CATEGORY);
  if (!category) return [];
  return fetchCustomMeasurementsRange(category.id, startDate, endDate);
}

/**
 * The run-based estimate as chart points inside the window. Whether there is
 * an estimate at all is the server's call (it needs enough qualifying runs),
 * and its series is one point per day, so two runs on one day are one point
 * here: the point count is not gated.
 */
export function estimatedVo2MaxPoints(
  estimate: RunningEstimatesResponse['vo2Max'] | undefined,
  startDate: string,
  endDate: string
): Vo2MaxDataPoint[] {
  return (estimate?.series ?? [])
    .filter((point) => point.day >= startDate && point.day <= endDate)
    .map((point) => ({ day: point.day, vo2max: point.value }));
}

interface UseVo2MaxRangeOptions {
  range: HealthTrendDateRange;
  enabled?: boolean;
}

/**
 * VO2 max over the window, one reading per day (the latest if there are
 * several). With no synced reading it falls back to the estimate from logged
 * runs (`isEstimate`); a real reading always wins, and the two are never mixed.
 * Empty when neither exists, which hides the trend.
 */
export function useVo2MaxRange({
  range,
  enabled = true,
}: UseVo2MaxRangeOptions) {
  const today = getTodayDate();
  const startDate = addDays(today, -(RANGE_DAYS[range] - 1));

  const query = useQuery({
    queryKey: vo2MaxRangeQueryKey(startDate, today),
    queryFn: async (): Promise<Vo2MaxDataPoint[]> => {
      // Two homes for the same reading: phone health sync files a custom
      // measurement, providers such as Garmin fill the daily metrics. The
      // shared rule keeps one reading a day, the phone's own winning.
      const [custom, daily] = await Promise.all([
        customVo2Max(startDate, today).catch(() => []),
        fetchDailyVo2Max(startDate, today).catch(() => []),
      ]);
      return dailyVo2MaxReadings(custom, daily).map(({ day, value }) => ({
        day,
        vo2max: value,
      }));
    },
    enabled,
  });

  useRefetchOnFocus(query.refetch, enabled);

  const needsEstimate = enabled && query.isSuccess && query.data.length === 0;
  const estimates = useRunEstimates(needsEstimate);
  const estimated = useMemo(
    () =>
      needsEstimate
        ? estimatedVo2MaxPoints(estimates.data?.vo2Max, startDate, today)
        : [],
    [needsEstimate, estimates.data, startDate, today]
  );
  const isEstimate = estimated.length > 0;

  return {
    vo2MaxData: isEstimate ? estimated : (query.data ?? []),
    isEstimate,
    isLoading: query.isLoading || (needsEstimate && estimates.isLoading),
    isError: query.isError,
    refetch: query.refetch,
  };
}
