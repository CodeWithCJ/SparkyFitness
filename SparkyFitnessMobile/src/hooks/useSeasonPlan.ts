import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  SeasonPlanResponse,
  StartSeasonBlockBody,
  UpdateSeasonBlockBody,
} from '@workspace/shared';
import {
  createSeasonPlan,
  deleteSeasonPlan,
  fetchSeasonPlan,
  skipSeasonBlock,
  startSeasonBlock,
  updateSeasonBlock,
} from '../services/api/seasonPlanApi';
import {
  customRunProgramsQueryKey,
  runGoalsQueryKey,
  runProgramQueryKey,
  seasonPlanQueryKey,
  trainingCalendarRootQueryKey,
} from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { useInvalidateWorkoutPlans } from './useWorkoutPlans';

/** The person's season plan. A server older than it has none to show. */
export function useSeasonPlan() {
  const queryClient = useQueryClient();
  const refreshPlans = useInvalidateWorkoutPlans();
  const query = useQuery({
    queryKey: seasonPlanQueryKey,
    queryFn: fetchSeasonPlan,
    staleTime: 0,
  });
  useRefetchOnFocus(query.refetch, true);

  const options = {
    // One at a time, so an older answer never lands on a newer one.
    scope: { id: 'season-plan' },
    onSuccess: (plan: SeasonPlanResponse) => {
      void queryClient.cancelQueries({ queryKey: seasonPlanQueryKey });
      queryClient.setQueryData(seasonPlanQueryKey, plan);
    },
    // After a refusal too: it means what is on screen was out of date. A
    // started block changes the program, the calendar and the lifting plan,
    // and a new season sets the race in the running goals.
    onSettled: () => {
      for (const queryKey of [
        seasonPlanQueryKey,
        runProgramQueryKey,
        customRunProgramsQueryKey,
        runGoalsQueryKey,
        trainingCalendarRootQueryKey,
      ]) {
        void queryClient.invalidateQueries({ queryKey: [...queryKey] });
      }
      refreshPlans();
    },
  };
  return {
    plan: query.data ?? null,
    isError: query.isError,
    refetch: query.refetch,
    create: useMutation({ mutationFn: createSeasonPlan, ...options }),
    remove: useMutation({ mutationFn: deleteSeasonPlan, ...options }),
    update: useMutation({
      mutationFn: ({ id, ...body }: UpdateSeasonBlockBody & { id: string }) =>
        updateSeasonBlock(id, body),
      ...options,
    }),
    start: useMutation({
      mutationFn: ({ id, ...body }: StartSeasonBlockBody & { id: string }) =>
        startSeasonBlock(id, body),
      ...options,
    }),
    skip: useMutation({ mutationFn: skipSeasonBlock, ...options }),
  };
}
