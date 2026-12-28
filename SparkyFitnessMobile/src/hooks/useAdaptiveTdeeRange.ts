import { useQuery } from '@tanstack/react-query';
import type { AdaptiveTdeeRangeRow } from '@workspace/shared';
import { fetchAdaptiveTdeeRange } from '../services/api/reportsApi';
import { adaptiveTdeeRangeQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

const NO_DAYS: AdaptiveTdeeRangeRow[] = [];

interface UseAdaptiveTdeeRangeOptions {
  startDate: string;
  endDate: string;
  enabled?: boolean;
}

/**
 * The expenditure estimate over a window: one row a day, or a week apart for a window over
 * six months (`granularity` says which). Logging a weigh-in or a meal changes the whole
 * curve, so it is read again when the screen regains focus.
 */
export function useAdaptiveTdeeRange({
  startDate,
  endDate,
  enabled = true,
}: UseAdaptiveTdeeRangeOptions) {
  const query = useQuery({
    queryKey: adaptiveTdeeRangeQueryKey(startDate, endDate),
    queryFn: () => fetchAdaptiveTdeeRange(startDate, endDate),
    enabled,
  });

  useRefetchOnFocus(query.refetch, enabled);

  return {
    days: query.data?.days ?? NO_DAYS,
    granularity: query.data?.granularity ?? ('daily' as const),
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}
