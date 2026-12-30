import { useCallback } from 'react';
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
  insightsQueryKeyRoot,
  routinesQueryKey,
  routinesQueryKeyRoot,
} from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { serverOnScreen } from './serverOnScreen';
import type { ServerConfig } from '../services/storage';
import { addLog } from '../services/LogService';
import { accountGeneration } from '../offline/accountGeneration';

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

type RoutineTick = { routineId: string; date: string; done: boolean };

/**
 * Ticks or unticks a routine for a day. The day's list updates at once
 * (optimistic), and the routine day, custom entries and daily summary are
 * refreshed when the write settles so the streak and history follow. The tick
 * goes to the account on screen when it is made (`serverOnScreen`), never one
 * switched to while it waits behind `onMutate`.
 */
export function useSetRoutineDone() {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const mutation = useMutation({
    mutationFn: ({
      routineId,
      date,
      done,
      serverConfig,
    }: RoutineTick & {
      serverConfig: ServerConfig | null;
      askedUnder: number;
    }) => {
      if (!serverConfig) {
        return Promise.reject(new Error('No server on screen'));
      }
      return setRoutineDone(routineId, date, done, serverConfig);
    },
    onMutate: async ({ routineId, date, done, askedUnder }) => {
      await queryClient.cancelQueries({ queryKey: routinesQueryKey(date) });
      const previous = queryClient.getQueryData<RoutinesResponse>(
        routinesQueryKey(date)
      );
      // An account change clears the cache and starts a new generation; the
      // old account's list must not be written under the new one's key.
      if (previous && accountGeneration() === askedUnder) {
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
      return { previous, askedUnder };
    },
    onError: (error: Error, variables, context) => {
      if (context?.previous && accountGeneration() === context.askedUnder) {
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
      // A tick is a yes/no day for "What affects me".
      queryClient.invalidateQueries({ queryKey: insightsQueryKeyRoot });
    },
  });

  const { mutate: mutateTick, mutateAsync: mutateTickAsync } = mutation;
  const mutate = useCallback(
    (tick: RoutineTick) =>
      mutateTick({
        ...tick,
        serverConfig: serverOnScreen(queryClient),
        askedUnder: accountGeneration(),
      }),
    [mutateTick, queryClient]
  );
  const mutateAsync = useCallback(
    (tick: RoutineTick) =>
      mutateTickAsync({
        ...tick,
        serverConfig: serverOnScreen(queryClient),
        askedUnder: accountGeneration(),
      }),
    [mutateTickAsync, queryClient]
  );
  return { ...mutation, mutate, mutateAsync };
}
