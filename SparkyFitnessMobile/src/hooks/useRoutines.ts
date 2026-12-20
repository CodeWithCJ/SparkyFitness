import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import type { RoutinesResponse } from '@workspace/shared';
import {
  fetchRoutinesForDay,
  setRoutineDone,
} from '../services/api/routinesApi';
import {
  customMeasurementsRootQueryKey,
  dailySummaryRootQueryKey,
  routinesQueryKey,
  routinesQueryKeyRoot,
} from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { addLog } from '../services/LogService';

export { routinesQueryKey, routinesQueryKeyRoot };

/** Routines with due, done and streak state for a calendar day. */
export function useRoutinesForDay(date: string, enabled = true) {
  const query = useQuery({
    queryKey: routinesQueryKey(date),
    queryFn: () => fetchRoutinesForDay(date),
    enabled: Boolean(date) && enabled,
  });
  useRefetchOnFocus(query.refetch, Boolean(date) && enabled);
  return query;
}

/**
 * Ticks or unticks a routine for a day. The day's list updates at once
 * (optimistic), and the routine day, custom entries and daily summary are
 * refreshed when the write settles so the streak and history follow.
 */
export function useSetRoutineDone() {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: ({
      routineId,
      date,
      done,
    }: {
      routineId: string;
      date: string;
      done: boolean;
    }) => setRoutineDone(routineId, date, done),
    onMutate: async ({ routineId, date, done }) => {
      await queryClient.cancelQueries({ queryKey: routinesQueryKey(date) });
      const previous = queryClient.getQueryData<RoutinesResponse>(
        routinesQueryKey(date)
      );
      if (previous) {
        queryClient.setQueryData<RoutinesResponse>(routinesQueryKey(date), {
          ...previous,
          routines: previous.routines.map((routine) => {
            if (routine.id !== routineId) return routine;
            const wasDone = routine.done === true;
            let streak = routine.streak;
            if (done && !wasDone) {
              streak = routine.streak + (routine.due ? 1 : 0);
            } else if (!done && wasDone && routine.due) {
              // A day the routine is not due never counted in the streak.
              streak = Math.max(0, routine.streak - 1);
            }
            return { ...routine, done, streak };
          }),
        });
      }
      return { previous };
    },
    onError: (error: Error, variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(
          routinesQueryKey(variables.date),
          context.previous
        );
      }
      addLog(`Failed to save routine tick: ${error.message}`, 'ERROR');
      Toast.show({
        type: 'error',
        text1: t('common.error', { defaultValue: 'Error' }),
        text2: t('routines.errors.save', {
          defaultValue: 'Could not save the routine.',
        }),
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: routinesQueryKeyRoot });
      queryClient.invalidateQueries({
        queryKey: customMeasurementsRootQueryKey,
      });
      queryClient.invalidateQueries({ queryKey: dailySummaryRootQueryKey });
    },
  });
}
