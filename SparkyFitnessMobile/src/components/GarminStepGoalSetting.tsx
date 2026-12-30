import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { usePreferences } from '../hooks/usePreferences';
import { useRefetchOnFocus } from '../hooks/useRefetchOnFocus';
import {
  dailySummaryRootQueryKey,
  garminConnectedQueryKey,
  preferencesQueryKey,
} from '../hooks/queryKeys';
import { fetchGarminConnected } from '../services/api/garminApi';
import { updatePreferences } from '../services/api/preferencesApi';
import type { UserPreferences } from '../types/preferences';
import Switch from './ui/Switch';

/** Uses the step goal Garmin sets for each day in place of the fixed one. */
const GarminStepGoalSetting: React.FC = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { preferences } = usePreferences();
  // Undefined on a server that does not have the setting yet.
  const saved = preferences?.use_garmin_step_goal;
  const { data: garminConnected, refetch } = useQuery({
    queryKey: garminConnectedQueryKey,
    queryFn: fetchGarminConnected,
    enabled: saved !== undefined,
    retry: false,
  });
  // Linking Garmin on the web should show here when the person comes back.
  useRefetchOnFocus(refetch, saved !== undefined);
  const mutation = useMutation({
    mutationFn: (value: boolean) =>
      updatePreferences({ use_garmin_step_goal: value }),
    onSuccess: (_data, value) => {
      queryClient.setQueryData<UserPreferences>(preferencesQueryKey, (old) =>
        old ? { ...old, use_garmin_step_goal: value } : undefined
      );
      void queryClient.invalidateQueries({ queryKey: preferencesQueryKey });
      void queryClient.invalidateQueries({
        queryKey: dailySummaryRootQueryKey,
      });
      void queryClient.invalidateQueries({ queryKey: ['goalsRange'] });
    },
    onError: () => {
      Toast.show({
        type: 'error',
        text1: t('common.error', { defaultValue: 'Error' }),
        text2: t('goals.garminStepGoal.updateFailed', {
          defaultValue: 'Failed to update setting.',
        }),
      });
    },
  });

  // Stays reachable while on, so it can be turned off after Garmin is removed.
  if (saved === undefined || (!garminConnected && !saved)) return null;

  const label = t('goals.garminStepGoal.label', {
    defaultValue: "Use Garmin's daily step goal",
  });
  return (
    <View>
      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-sm font-medium text-text-primary">
          {label}
        </Text>
        <Switch
          accessibilityLabel={label}
          value={mutation.isPending ? mutation.variables : saved}
          disabled={mutation.isPending}
          onValueChange={(value) => mutation.mutate(value)}
        />
      </View>
      <Text className="text-sm text-text-secondary mt-1">
        {t('goals.garminStepGoal.hint', {
          defaultValue:
            'Each day uses the step goal Garmin set for it. Days without one use the step goal above.',
        })}
      </Text>
    </View>
  );
};

export default GarminStepGoalSetting;
