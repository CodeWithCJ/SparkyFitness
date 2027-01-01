import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import type { MaintenanceRangeResponse } from '@workspace/shared';
import {
  dismissMaintenanceCard,
  fetchMaintenanceRange,
  saveMaintenanceRange,
} from '../services/api/maintenanceRangeApi';
import { maintenanceRangeQueryKey } from './queryKeys';
import { usePreferences } from './usePreferences';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * The person's maintenance range and which card to show. The Goal Mode is part
 * of the key, so a switch to or from maintenance is picked up at once. A server
 * without the feature just answers with an error, and nothing is shown.
 */
export function useMaintenanceRange({ enabled = true } = {}) {
  const { preferences } = usePreferences({ enabled });
  const query = useQuery({
    queryKey: [
      ...maintenanceRangeQueryKey,
      preferences?.goal_mode ?? null,
      preferences?.goal_mode_weekly_change_kg ?? null,
    ],
    queryFn: fetchMaintenanceRange,
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);
  return query.data;
}

export function useMaintenanceRangeActions() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const options = {
    onSuccess: (_data: MaintenanceRangeResponse) => {
      void queryClient.invalidateQueries({
        queryKey: maintenanceRangeQueryKey,
      });
    },
    onError: () => {
      Toast.show({
        type: 'error',
        text1: t('maintenanceRange.saveFailed', {
          defaultValue: 'Could not save your range.',
        }),
      });
    },
  };
  const save = useMutation({ mutationFn: saveMaintenanceRange, ...options });
  const dismiss = useMutation({
    mutationFn: dismissMaintenanceCard,
    ...options,
  });
  return { save, dismiss };
}
