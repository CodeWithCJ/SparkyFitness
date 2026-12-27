import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  easeExercisesForReturn,
  isPausedDay,
  pausesFromBreaks,
  TRAINING_BREAK_ERROR_CODES,
  type PresetSessionExerciseRequest,
  type TrainingBreaksResponse,
} from '@workspace/shared';
import { accountGeneration } from '../offline/accountGeneration';
import { ApiError } from '../services/api/errors';
import {
  changeTrainingBreak,
  fetchTrainingBreaks,
  type TrainingBreakChange,
} from '../services/api/trainingBreaksApi';
import { addLog } from '../services/LogService';
import { queryClient } from './queryClient';
import {
  exerciseStatsQueryKeyRoot,
  runProgramQueryKey,
  strengthVolumeRootQueryKey,
  trainingBreaksQueryKey,
  trainingCalendarRootQueryKey,
  workoutSuggestionsQueryKeyRoot,
} from './queryKeys';

/** The person's time off. An older server has none, so its cards stay away. */
export function useTrainingBreaks() {
  return useQuery<TrainingBreaksResponse>({
    queryKey: trainingBreaksQueryKey,
    queryFn: fetchTrainingBreaks,
    // The web and the passing of days change it too.
    staleTime: 0,
    retry: false,
  });
}

/** Whether `day` is time off, so nothing planned is due. */
export function useIsDayOff(day: string): boolean {
  const { data } = useTrainingBreaks();
  return (
    data !== undefined &&
    isPausedDay(day, pausesFromBreaks(data.breaks, data.today))
  );
}

/** Everything drawn from the plan, the streak or the suggested weights. */
const CHANGED_WITH_TIME_OFF = [
  runProgramQueryKey,
  trainingCalendarRootQueryKey,
  ['trainingConsistency'],
  strengthVolumeRootQueryKey,
  workoutSuggestionsQueryKeyRoot,
  exerciseStatsQueryKeyRoot,
] as const;

export function useTrainingBreakMutation() {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: async (change: TrainingBreakChange) => {
      const askedUnder = accountGeneration();
      return { response: await changeTrainingBreak(change), askedUnder };
    },
    scope: { id: 'training-breaks' },
    onSuccess: ({ response, askedUnder }) => {
      // An answer to a change made under another account is not this one's.
      if (accountGeneration() !== askedUnder) return;
      void queryClient.cancelQueries({ queryKey: trainingBreaksQueryKey });
      queryClient.setQueryData(trainingBreaksQueryKey, response);
      for (const queryKey of CHANGED_WITH_TIME_OFF) {
        void queryClient.invalidateQueries({ queryKey: [...queryKey] });
      }
    },
    onError: (error) => {
      addLog(`[Time off] Could not save: ${error}`, 'WARNING');
      const overlap =
        error instanceof ApiError &&
        error.body?.includes(TRAINING_BREAK_ERROR_CODES.overlap) === true;
      Toast.show({
        type: 'error',
        text1: overlap
          ? t('timeOff.errors.overlap', {
              defaultValue: 'You already have time off on some of these days.',
            })
          : t('timeOff.errors.save', {
              defaultValue: 'Could not save your time off. Please try again.',
            }),
      });
    },
  });
}

const EASE_WAIT_MS = 1500;

/**
 * A saved workout's exercises with fewer sets while the person is on the way
 * back from time off. A slow or failed read starts the workout as it is.
 */
export async function easeStartExercises(
  exercises: PresetSessionExerciseRequest[],
  workoutFormat: string | null | undefined
): Promise<PresetSessionExerciseRequest[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const breaks = await Promise.race([
      queryClient.fetchQuery({
        queryKey: trainingBreaksQueryKey,
        queryFn: fetchTrainingBreaks,
        staleTime: 60_000,
        retry: false,
      }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), EASE_WAIT_MS);
      }),
    ]);
    return easeExercisesForReturn(
      exercises,
      workoutFormat,
      breaks?.status.lift_ease
    );
  } catch {
    return exercises;
  } finally {
    clearTimeout(timer);
  }
}
