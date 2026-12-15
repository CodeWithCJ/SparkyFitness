import { preferencesKeys } from '@/api/keys/settings';
import {
  getMeasurementSourcePriority,
  updateMeasurementSourcePriority,
} from '@/api/Settings/measurementSourcePriority';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

export const useMeasurementSourcePriority = (enabled: boolean) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: preferencesKeys.measurementSourcePriority(),
    queryFn: getMeasurementSourcePriority,
    enabled,
    meta: {
      errorMessage: t(
        'settings.measurementSources.failedToLoad',
        'Failed to load measurement sources.'
      ),
    },
  });
};

export const useUpdateMeasurementSourcePriorityMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: updateMeasurementSourcePriority,
    onSuccess: (data) => {
      queryClient.setQueryData(
        preferencesKeys.measurementSourcePriority(),
        data
      );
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
