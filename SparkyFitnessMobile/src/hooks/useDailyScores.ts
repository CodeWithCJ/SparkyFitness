import { useQuery } from '@tanstack/react-query';
import { fetchDailyScores } from '../services/api/reportsApi';
import { useToday } from './useDeviceClock';
import { dailyScoresQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * Recovery, Strain and Sleep scores for one day (today when `date` is left
 * out), worked out on the server. Refreshed on focus because a workout or a
 * night synced elsewhere changes them. `enabled` lets a hidden Dashboard card
 * skip the request.
 */
export function useDailyScores(date?: string, enabled = true) {
  const today = useToday();
  const day = date ?? today;
  const query = useQuery({
    queryKey: dailyScoresQueryKey(day),
    queryFn: () => fetchDailyScores(day),
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);

  return {
    scores: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
