import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  fetchRoutinesForDay,
  setRoutineDone,
} from '@/api/Routines/routinesService';
import { routinesKeys } from '@/api/keys/routines';
import { checkInKeys } from '@/api/keys/checkin';
import { dailyProgressKeys } from '@/api/keys/diary';
import { reportKeys } from '@/api/keys/reports';
import { coachKeys } from '@/api/keys/coaches';
import type { RoutinesResponse } from '@workspace/shared';

export const useRoutinesForDay = (date: string, enabled = true) =>
  useQuery({
    queryKey: routinesKeys.day(date),
    queryFn: () => fetchRoutinesForDay(date),
    enabled: enabled && !!date,
    meta: {
      errorMessage: 'Could not load routines for this day.',
    },
  });

interface SetRoutineDoneVariables {
  categoryId: string;
  date: string;
  done: boolean;
}

/**
 * Ticks or unticks a routine for one day with an optimistic update, then
 * refreshes the routine day, the check-in/custom measurement data (routines
 * are habit entries), daily progress, reports/Compare and coach data.
 */
export const useSetRoutineDone = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({ categoryId, date, done }: SetRoutineDoneVariables) =>
      setRoutineDone(categoryId, { date, done }),
    onMutate: async ({ categoryId, date, done }) => {
      const key = routinesKeys.day(date);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<RoutinesResponse>(key);
      if (previous) {
        queryClient.setQueryData<RoutinesResponse>(key, {
          ...previous,
          routines: previous.routines.map((routine) =>
            routine.id === categoryId ? { ...routine, done } : routine
          ),
        });
      }
      return { previous, date };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(
          routinesKeys.day(context.date),
          context.previous
        );
      }
    },
    onSettled: (_data, _error, variables) => {
      queryClient.invalidateQueries({
        queryKey: routinesKeys.day(variables.date),
      });
      queryClient.invalidateQueries({ queryKey: checkInKeys.all });
      queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all });
      queryClient.invalidateQueries({ queryKey: reportKeys.all });
      queryClient.invalidateQueries({ queryKey: coachKeys.all });
    },
    meta: {
      errorMessage: t('routines.errors.save', 'Could not save the routine.'),
    },
  });
};
