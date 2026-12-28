import { useQuery } from '@tanstack/react-query';
import { fetchSleepNight } from '../services/api/sleepApi';
import { sleepNightQueryKey } from './queryKeys';

/**
 * One night's device details and overnight series. A sync re-creates a
 * device's night under a new id, so a cached night never goes stale in place.
 */
export function useSleepNight(entryId: string | undefined) {
  const query = useQuery({
    queryKey: sleepNightQueryKey(entryId ?? ''),
    queryFn: () => fetchSleepNight(entryId as string),
    enabled: !!entryId,
  });
  return {
    night: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
