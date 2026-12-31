import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { addDays } from '@workspace/shared';
import { fetchDailyScoresRange } from '../services/api/reportsApi';
import { dailyScoresRangeQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/** The longest history the chart shows. */
const LONGEST_RANGE_DAYS = 30;

/**
 * Recovery, Strain and Sleep for the `days` days ending on `end`, for the
 * history chart. A day without a score keeps `score: null` (a gap, never 0).
 * Once a shorter range has loaded, the longest one is fetched too, so switching
 * to it does not wait.
 */
export function useDailyScoresRange(end: string, days: number, enabled = true) {
  const queryClient = useQueryClient();
  const start = addDays(end, -(days - 1));
  const query = useQuery({
    queryKey: dailyScoresRangeQueryKey(start, end),
    queryFn: () => fetchDailyScoresRange(start, end),
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);

  const loaded = query.data !== undefined;
  useEffect(() => {
    if (!enabled || !loaded || days >= LONGEST_RANGE_DAYS) return;
    const longStart = addDays(end, -(LONGEST_RANGE_DAYS - 1));
    // Never throws; a failure is shown only if that range is then opened.
    void queryClient.prefetchQuery({
      queryKey: dailyScoresRangeQueryKey(longStart, end),
      queryFn: () => fetchDailyScoresRange(longStart, end),
    });
  }, [queryClient, enabled, loaded, days, end]);

  return {
    days: query.data?.days,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
