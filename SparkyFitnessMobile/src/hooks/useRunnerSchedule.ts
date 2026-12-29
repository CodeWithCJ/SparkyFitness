import { useQuery } from '@tanstack/react-query';
import { fetchRunnerSchedule } from '../services/api/workoutSplitsApi';
import { runnerScheduleQueryKey } from './queryKeys';
import { useRefetchOnForeground } from './useRefetchOnForeground';

/**
 * The days and dates suggested for a runner's strength program. They follow
 * the run program, the race and today's date, so they are read again each time
 * the add screen opens.
 */
export const useRunnerSchedule = () => {
  const query = useQuery({
    queryKey: runnerScheduleQueryKey,
    queryFn: fetchRunnerSchedule,
    staleTime: 0,
  });
  // The race or run days can change on the web while the app is in the
  // background, and the import works them out again.
  useRefetchOnForeground(query.refetch);
  return query;
};
