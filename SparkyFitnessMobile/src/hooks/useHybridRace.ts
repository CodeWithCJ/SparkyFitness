import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import i18n from '../localization/i18n';
import {
  addHybridRaceTemplate,
  fetchHybridRaceLastAttempt,
} from '../services/api/hybridRaceApi';
import { hybridRaceLastAttemptQueryKey } from './queryKeys';
import { invalidateExerciseLibraryCaches } from './useExerciseMutations';
import { invalidateWorkoutPresetCaches } from './useWorkoutPresetMutations';

export function useAddHybridRaceTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: addHybridRaceTemplate,
    onSuccess: () => {
      Toast.show({
        type: 'success',
        text1: i18n.t('splitClock.templateAdded', {
          defaultValue: 'Added. Find it under your presets.',
        }),
      });
    },
    onError: () => {
      Toast.show({
        type: 'error',
        text1: i18n.t('splitClock.templateError', {
          defaultValue: 'Could not add the preset',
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

/**
 * The attempt before `beforeSessionId` with these parts. No data offline or on
 * an older server, and the screens then show no comparison.
 */
export function useHybridRaceLastAttempt(
  partNames: readonly string[],
  beforeSessionId: string | undefined,
  enabled: boolean
) {
  return useQuery({
    queryKey: hybridRaceLastAttemptQueryKey(partNames, beforeSessionId),
    queryFn: () =>
      fetchHybridRaceLastAttempt({
        partNames: [...partNames],
        beforeSessionId,
      }),
    enabled: enabled && partNames.length > 0,
    retry: false,
  });
}
