import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  SeasonPlanResponse,
  StartSeasonBlockBody,
} from '@workspace/shared';
import {
  changeSeasonBlocks,
  createSeasonPlan,
  deleteSeasonPlan,
  fetchSeasonPlan,
  skipSeasonBlock,
  startSeasonBlock,
} from '../services/api/seasonPlanApi';
import { accountGeneration } from '../offline/accountGeneration';
import {
  customRunProgramsQueryKey,
  runGoalsQueryKey,
  runProgramQueryKey,
  seasonPlanQueryKey,
  trainingCalendarRootQueryKey,
} from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { useInvalidateWorkoutPlans } from './useWorkoutPlans';

/**
 * Runs a request and drops its answer when the account changed meanwhile, so
 * one account's season is never put in the cache of the next.
 */
const askedUnder = new WeakMap<object, number>();

const underAccount =
  <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R> => {
    const generation = accountGeneration();
    const answer = await call(...args);
    if (accountGeneration() !== generation) {
      throw new Error('The account changed while the season was saving.');
    }
    // Checked again just before the cache is written: the account can change
    // between here and there.
    if (typeof answer === 'object' && answer !== null) {
      askedUnder.set(answer, generation);
    }
    return answer;
  };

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
    onSuccess: async (plan: SeasonPlanResponse) => {
      await queryClient.cancelQueries({ queryKey: seasonPlanQueryKey });
      if (askedUnder.get(plan) !== accountGeneration()) return;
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
    create: useMutation({
      mutationFn: underAccount(createSeasonPlan),
      ...options,
    }),
    remove: useMutation({
      mutationFn: underAccount(deleteSeasonPlan),
      ...options,
    }),
    change: useMutation({
      mutationFn: underAccount(changeSeasonBlocks),
      ...options,
    }),
    start: useMutation({
      mutationFn: underAccount(
        ({ id, ...body }: StartSeasonBlockBody & { id: string }) =>
          startSeasonBlock(id, body)
      ),
      ...options,
    }),
    skip: useMutation({
      mutationFn: underAccount(skipSeasonBlock),
      ...options,
    }),
  };
}
