import { preferencesKeys } from '@/api/keys/settings';
import {
  getMeasurementSourcePriority,
  updateMeasurementSourcePriority,
} from '@/api/Settings/measurementSourcePriority';
import type { UpdateMeasurementSourcePriorityBody } from '@workspace/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

/** The owner's ranking; `userId` is the signed-in owner, undefined to wait. */
export const useMeasurementSourcePriority = (userId: string | undefined) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: preferencesKeys.measurementSourcePriority(userId ?? ''),
    queryFn: getMeasurementSourcePriority,
    enabled: !!userId,
    meta: {
      errorMessage: t(
        'settings.measurementSources.failedToLoad',
        'Failed to load measurement sources.'
      ),
    },
  });
};

/**
 * Saves the ranking for the account that started the save: its id travels
 * with the request, so a save that ends after an account switch can only
 * update that account's cache.
 */
export const useUpdateMeasurementSourcePriorityMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: ({
      body,
    }: {
      userId: string;
      body: UpdateMeasurementSourcePriorityBody;
    }) => updateMeasurementSourcePriority(body),
    onSuccess: async (data, { userId }) => {
      const queryKey = preferencesKeys.measurementSourcePriority(userId);
      // A read that started before the save would otherwise replace it.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, data);
    },
    meta: {
      errorMessage: t(
        'settings.measurementSources.failedToSave',
        'Failed to save the source order.'
      ),
      successMessage: t(
        'settings.measurementSources.saved',
        'Source order saved.'
      ),
    },
  });
};
