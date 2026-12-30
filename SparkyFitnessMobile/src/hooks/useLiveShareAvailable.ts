import { useQuery } from '@tanstack/react-query';
import { fetchLiveShareStatus } from '../services/api/liveShareApi';
import { liveShareStatusQueryKey } from './queryKeys';

/** False on a server that has it turned off, or is too old to know it. */
export function useLiveShareAvailable(): boolean {
  const { data } = useQuery({
    queryKey: liveShareStatusQueryKey,
    queryFn: fetchLiveShareStatus,
    retry: false,
  });
  return data?.enabled === true;
}
