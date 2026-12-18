import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type {
  CustomFoodSourceConfigResponse,
  CustomFoodSourceTestResponse,
} from '@workspace/shared';
import {
  deleteCustomFoodSourceConfig,
  getCustomFoodSourceConfig,
  saveCustomFoodSourceConfig,
  testCustomFoodSource,
} from '@/api/Admin/customFoodSourceService';
import { externalProviderKeys } from '@/api/keys/settings';

export const customFoodSourceKeys = {
  all: ['admin', 'customFoodSource'] as const,
};

export const useCustomFoodSourceSettingsQuery = () =>
  useQuery({
    queryKey: customFoodSourceKeys.all,
    queryFn: getCustomFoodSourceConfig,
  });

const invalidateProviderConsumers = (
  queryClient: ReturnType<typeof useQueryClient>,
  saved: CustomFoodSourceConfigResponse
) => {
  queryClient.setQueryData(customFoodSourceKeys.all, saved);
  void queryClient.invalidateQueries({ queryKey: externalProviderKeys.all });
};

export const useSaveCustomFoodSourceMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: saveCustomFoodSourceConfig,
    onSuccess: (saved) => invalidateProviderConsumers(queryClient, saved),
    meta: {
      successMessage: t(
        'admin.customFoodSource.saveSuccess',
        'Custom food source saved.'
      ),
      errorMessage: t(
        'admin.customFoodSource.saveError',
        'Could not save the custom food source.'
      ),
    },
  });
};

export const useDeleteCustomFoodSourceMutation = (
  onDeleted?: (saved: CustomFoodSourceConfigResponse) => void
) => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: deleteCustomFoodSourceConfig,
    onSuccess: (saved) => {
      invalidateProviderConsumers(queryClient, saved);
      onDeleted?.(saved);
    },
    meta: {
      successMessage: t(
        'admin.customFoodSource.deleteSuccess',
        'Custom food source removed.'
      ),
      errorMessage: t(
        'admin.customFoodSource.deleteError',
        'Could not remove the custom food source.'
      ),
    },
  });
};

export const useTestCustomFoodSourceMutation = (
  onTested?: (result: CustomFoodSourceTestResponse) => void
) =>
  useMutation({
    mutationFn: testCustomFoodSource,
    onSuccess: (result) => onTested?.(result),
  });
