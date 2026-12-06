import { useQuery } from '@tanstack/react-query';
import { fetchDailyScores } from '../services/api/reportsApi';
import { getTodayDate } from '../utils/dateUtils';
import { dailyScoresQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * Today's Recovery, Strain and Sleep scores, worked out on the server. A fixed
 * day (today), refreshed on focus because a workout or a night synced
 * elsewhere changes them. `enabled` lets a hidden Dashboard card skip the
 * request.
 */
export function useDailyScores(enabled = true) {
  const today = getTodayDate();
  const query = useQuery({
    queryKey: dailyScoresQueryKey(today),
    queryFn: () => fetchDailyScores(today),
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);

  return {
    scores: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
