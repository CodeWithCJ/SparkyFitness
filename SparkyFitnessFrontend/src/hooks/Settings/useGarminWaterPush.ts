import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  getGarminWaterPush,
  runGarminWaterPush,
  setGarminWaterPush,
} from '@/api/Settings/garminWaterPush';
import { useAuth } from '@/hooks/useAuth';

const garminWaterPushKey = ['garminWaterPush'] as const;

export const useGarminWaterPush = (enabled: boolean) => {
  const { user } = useAuth();
  return useQuery({
    queryKey: garminWaterPushKey,
    queryFn: getGarminWaterPush,
    enabled: enabled && !!user,
    retry: false,
  });
};

export const useSetGarminWaterPushMutation = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => setGarminWaterPush(enabled),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: garminWaterPushKey }),
    meta: {
      errorMessage: t(
        'integrations.garminWaterPushToggleError',
        'Could not save the Garmin water setting.'
      ),
    },
  });
};

export const useRunGarminWaterPushMutation = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: runGarminWaterPush,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: garminWaterPushKey }),
    meta: {
      errorMessage: t(
        'integrations.garminWaterPushRunError',
        'Could not send your water to Garmin.'
      ),
    },
  });
};
