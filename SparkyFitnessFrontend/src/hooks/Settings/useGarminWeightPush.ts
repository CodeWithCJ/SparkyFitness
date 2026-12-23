import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  getGarminWeightPush,
  runGarminWeightPush,
  setGarminWeightPush,
} from '@/api/Settings/garminWeightPush';
import { useAuth } from '@/hooks/useAuth';

const garminWeightPushKey = ['garminWeightPush'] as const;

export const useGarminWeightPush = (enabled: boolean) => {
  const { user } = useAuth();
  return useQuery({
    queryKey: garminWeightPushKey,
    queryFn: getGarminWeightPush,
    enabled: enabled && !!user,
    retry: false,
  });
};

export const useSetGarminWeightPushMutation = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => setGarminWeightPush(enabled),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: garminWeightPushKey }),
    meta: {
      errorMessage: t(
        'integrations.garminWeightPushToggleError',
        'Could not save the Garmin weight setting.'
      ),
    },
  });
};

export const useRunGarminWeightPushMutation = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: runGarminWeightPush,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: garminWeightPushKey }),
    meta: {
      errorMessage: t(
        'integrations.garminWeightPushRunError',
        'Could not send your weight to Garmin.'
      ),
    },
  });
};
