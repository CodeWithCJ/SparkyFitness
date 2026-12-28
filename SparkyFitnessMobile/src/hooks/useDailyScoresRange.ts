import { useQuery } from '@tanstack/react-query';
import { addDays } from '@workspace/shared';
import { fetchDailyScoresRange } from '../services/api/reportsApi';
import { dailyScoresRangeQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * Recovery, Strain and Sleep for the `days` days ending on `end`, for the
 * history chart. A day without a score keeps `score: null` (a gap, never 0).
 */
export function useDailyScoresRange(end: string, days: number, enabled = true) {
  const start = addDays(end, -(days - 1));
  const query = useQuery({
    queryKey: dailyScoresRangeQueryKey(start, end),
    queryFn: () => fetchDailyScoresRange(start, end),
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);

  return {
    days: query.data?.days,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
