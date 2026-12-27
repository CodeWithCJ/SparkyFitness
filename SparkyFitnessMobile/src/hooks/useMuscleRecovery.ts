import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { withRecoveryCorrections } from '@workspace/shared';
import { fetchMuscleRecovery } from '../services/api/workoutCoachingApi';
import { muscleRecoveryQueryKey } from './queryKeys';
import { useRecoveryCorrections } from './useRecoveryCorrections';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * How recovered each muscle is right now, with today's corrections. It does
 * not follow the range control and is refreshed on focus, because the labels
 * ease as the hours pass. There is no data offline or on a server without the
 * route; callers then show the last trained days alone.
 */
export function useMuscleRecovery() {
  const query = useQuery({
    queryKey: muscleRecoveryQueryKey,
    queryFn: fetchMuscleRecovery,
  });
  useRefetchOnFocus(query.refetch);
  const { corrections, setCorrection } = useRecoveryCorrections();
  const data = useMemo(
    () => query.data && withRecoveryCorrections(query.data, corrections),
    [query.data, corrections]
  );
  return { data, corrections, setCorrection };
}
