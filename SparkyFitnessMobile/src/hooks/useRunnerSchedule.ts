import { useQuery } from '@tanstack/react-query';
import { fetchRunnerSchedule } from '../services/api/workoutSplitsApi';
import { runnerScheduleQueryKey } from './queryKeys';

/**
 * The days and dates suggested for a runner's strength program. They follow
 * the run program, the race and today's date, so they are read again each time
 * the add screen opens.
 */
export const useRunnerSchedule = () =>
  useQuery({
    queryKey: runnerScheduleQueryKey,
    queryFn: fetchRunnerSchedule,
    staleTime: 0,
  });
