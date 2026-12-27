import { useQuery } from '@tanstack/react-query';
import { fetchBedtime } from '../services/api/sleepApi';
import { bedtimeQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * Tonight's suggested bedtime. Refetched on focus because new sleep, a workout
 * or the bedtime setting changes it.
 */
export function useBedtime() {
  const query = useQuery({
    queryKey: bedtimeQueryKey,
    queryFn: () => fetchBedtime(),
  });

  useRefetchOnFocus(query.refetch);

  return query;
}
