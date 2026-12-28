import { useCallback, useMemo } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { fetchMobilitySessionsPage } from '../services/api/exerciseStatsApi';
import type { CustomRange, ReportRange } from '../utils/trendRange';
import {
  mobilitySessionsQueryKey,
  mobilitySessionsRootQueryKey,
} from './queryKeys';
import { useTrendRangeBounds } from './useTrendRangeBounds';

export function useMobilitySessions(
  range: ReportRange,
  enabled: boolean,
  customRange: CustomRange | null
) {
  const queryClient = useQueryClient();
  const refresh = useCallback(() => {
    if (enabled) {
      void queryClient.resetQueries({
        queryKey: mobilitySessionsRootQueryKey,
        type: 'active',
      });
    }
  }, [enabled, queryClient]);
  const { startDate, endDate } = useTrendRangeBounds(
    range,
    refresh,
    customRange
  );

  const query = useInfiniteQuery({
    queryKey: mobilitySessionsQueryKey(startDate, endDate),
    queryFn: ({ pageParam, signal }) =>
      fetchMobilitySessionsPage({
        startDate,
        endDate,
        page: pageParam,
        pageSize: 50,
        signal,
      }),
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.page < lastPage.totalPages ? lastPage.page + 1 : undefined,
    enabled,
  });
  const sessions = useMemo(() => {
    const rows = query.data?.pages.flatMap((page) => page.items) ?? [];
    return Array.from(new Map(rows.map((item) => [item.id, item])).values());
  }, [query.data]);

  return {
    sessions,
    isLoading: query.isLoading,
    isError: query.isError,
    hasNextPage: query.hasNextPage,
    isFetchNextPageError: query.isFetchNextPageError,
    isFetchingNextPage: query.isFetchingNextPage,
    fetchNextPage: query.fetchNextPage,
    refetch: query.refetch,
  };
}
