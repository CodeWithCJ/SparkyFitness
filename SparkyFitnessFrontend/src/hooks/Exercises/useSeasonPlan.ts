import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type {
  SeasonPlanResponse,
  StartSeasonBlockBody,
  UpdateSeasonBlockBody,
} from '@workspace/shared';
import {
  createSeasonPlan,
  deleteSeasonPlan,
  getSeasonPlan,
  skipSeasonBlock,
  startSeasonBlock,
  updateSeasonBlock,
} from '@/api/Exercises/seasonPlan';
import { runProgramKeys } from '@/api/keys/runPrograms';
import { useRunProgramInvalidation } from '@/hooks/useInvalidateKeys';

/** The person's season plan. Owner-only on the server, like the run program. */
export const useSeasonPlan = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const invalidate = useRunProgramInvalidation();
  const query = useQuery({
    queryKey: runProgramKeys.season(),
    queryFn: getSeasonPlan,
    staleTime: 0,
    meta: {
      errorMessage: t(
        'trainingPrograms.season.loadError',
        'Could not load your season plan.'
      ),
    },
  });
  const options = {
    // One at a time, so an older answer never lands on a newer one.
    scope: { id: 'season-plan' },
    onSuccess: (plan: SeasonPlanResponse) => {
      void queryClient.cancelQueries({ queryKey: runProgramKeys.season() });
      queryClient.setQueryData(runProgramKeys.season(), plan);
    },
    // Also after a refusal: it means what is on screen is out of date. A
    // started block changes the program, the calendar and the lifting plan.
    onSettled: invalidate,
    meta: {
      errorMessage: t(
        'trainingPrograms.season.saveError',
        'Could not change your season plan. Please try again.'
      ),
    },
  };
  return {
    query,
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
};
