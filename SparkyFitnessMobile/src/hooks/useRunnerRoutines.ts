import { useCallback, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import type {
  AddRunnerRoutineRequest,
  RunnerRoutineId,
} from '@workspace/shared';
import i18n from '../localization/i18n';
import { accountGeneration } from '../offline/accountGeneration';
import {
  addRunnerRoutine,
  fetchRunnerRoutines,
} from '../services/api/runnerRoutinesApi';
import { getWorkoutPresetById } from '../services/api/workoutPresetsApi';
import {
  buildPresetLiveExerciseConfigs,
  buildPresetStartExercisesPayload,
} from '../utils/workoutSession';
import { runnerRoutinesQueryKey } from './queryKeys';
import { invalidateExerciseLibraryCaches } from './useExerciseMutations';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { useStartLiveWorkout } from './useStartLiveWorkout';
import { invalidateWorkoutPresetCaches } from './useWorkoutPresetMutations';

/** Which routines the person has added. No data on a server without them. */
export function useRunnerRoutines() {
  const query = useQuery({
    queryKey: runnerRoutinesQueryKey,
    queryFn: fetchRunnerRoutines,
  });
  useRefetchOnFocus(query.refetch, true);
  return query;
}

export function useAddRunnerRoutine() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      routineId,
      body,
    }: {
      routineId: RunnerRoutineId;
      body: AddRunnerRoutineRequest;
    }) => addRunnerRoutine(routineId, body),
    onSuccess: () => {
      Toast.show({
        type: 'success',
        text1: i18n.t('runnerRoutines.added', {
          defaultValue: 'Added to your presets',
        }),
      });
    },
    onError: () => {
      Toast.show({
        type: 'error',
        text1: i18n.t('runnerRoutines.addError', {
          defaultValue: 'Could not add the routine',
        }),
        text2: i18n.t('runnerRoutines.addErrorHint', {
          defaultValue:
            'The exercise database may not be reachable. Please try again.',
        }),
      });
    },
    // On failure too: the server keeps the exercises it added.
    onSettled: () => {
      invalidateExerciseLibraryCaches(queryClient);
      invalidateWorkoutPresetCaches(queryClient);
    },
  });
}

/** Starts a routine's preset as an ordinary live workout. */
export function useStartRunnerRoutine(
  navigation: Parameters<typeof useStartLiveWorkout>[0]
) {
  const { startLiveWorkout, isStarting } = useStartLiveWorkout(navigation);
  const [isLoading, setIsLoading] = useState(false);

  const startRoutine = useCallback(
    async (presetId: number) => {
      setIsLoading(true);
      try {
        const generation = accountGeneration();
        const preset = await getWorkoutPresetById(presetId);
        // The account changed mid-request: do not start under the new one.
        if (accountGeneration() !== generation) return;
        await startLiveWorkout({
          name: preset.name,
          exercises: buildPresetStartExercisesPayload(preset),
          exerciseConfigs: buildPresetLiveExerciseConfigs(preset),
          sourcePresetId: preset.id,
          presetDescription: preset.description ?? null,
          workoutFormat: preset.workout_format ?? 'standard',
          timeCapSeconds: preset.time_cap_seconds ?? null,
        });
      } catch {
        Toast.show({
          type: 'error',
          text1: i18n.t('runnerRoutines.startError', {
            defaultValue: 'Could not start the routine',
          }),
          text2: i18n.t('common.tryAgain', {
            defaultValue: 'Please try again.',
          }),
        });
      } finally {
        setIsLoading(false);
      }
    },
    [startLiveWorkout]
  );

  return { startRoutine, isStarting: isStarting || isLoading };
}
