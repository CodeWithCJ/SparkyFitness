import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  addHybridRaceTemplate,
  fetchHybridRaceLastAttempt,
} from '@/api/Exercises/hybridRace';
import { presetKeys } from '@/api/keys/exercises';
import { useExerciseInvalidation } from '@/hooks/useInvalidateKeys';

export const useAddHybridRaceTemplateMutation = () => {
  const { t } = useTranslation();
  const invalidate = useExerciseInvalidation();
  return useMutation({
    mutationFn: addHybridRaceTemplate,
    // Refreshed on failure too: the server keeps the exercises it added.
    onSettled: invalidate,
    meta: {
      successMessage: t(
        'splitClock.templateAdded',
        'Added. Find it under your presets.'
      ),
    },
  });
};

/** The attempt before `beforeSessionId` (or the latest) with these parts. */
export const useHybridRaceLastAttempt = (
  partNames: readonly string[],
  beforeSessionId?: string,
  enabled = true
) =>
  useQuery({
    queryKey: [
      ...presetKeys.lists(),
      'hybridRaceLastAttempt',
      partNames,
      beforeSessionId ?? null,
    ],
    queryFn: () =>
      fetchHybridRaceLastAttempt({
        partNames: [...partNames],
        beforeSessionId,
      }),
    enabled: enabled && partNames.length > 0,
    retry: false,
  });
