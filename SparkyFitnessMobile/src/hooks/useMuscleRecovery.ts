import { useQuery } from '@tanstack/react-query';
import { fetchMuscleRecovery } from '../services/api/workoutCoachingApi';
import { muscleRecoveryQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * How recovered each muscle is right now. It does not follow the range control
 * and is refreshed on focus, because the labels ease as the hours pass. There
 * is no data offline or on a server without the route; callers then show the
 * last trained days alone.
 */
export function useMuscleRecovery() {
  const query = useQuery({
    queryKey: muscleRecoveryQueryKey,
    queryFn: fetchMuscleRecovery,
  });
  useRefetchOnFocus(query.refetch);
  return { data: query.data };
}
