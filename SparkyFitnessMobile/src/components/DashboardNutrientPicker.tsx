import { useMutation, useQueryClient } from '@tanstack/react-query';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Toast from 'react-native-toast-message';

import { NotSearchable } from './SettingsTarget';
import SettingsRow, { SettingsRowGroup } from './SettingsRow';
import StatusView from './StatusView';
import Switch from './ui/Switch';
import {
  DASHBOARD_NUTRIENT_KEYS,
  dashboardNutrientMeta,
  getNutrientLabel,
} from '../constants/nutrients';
import {
  useCustomNutrients,
  useNutrientDisplayPreferences,
  useServerConnection,
} from '../hooks';
import { nutrientDisplayPreferencesQueryKey } from '../hooks/queryKeys';
import {
  updateNutrientDisplayPreference,
  type NutrientDisplayPreference,
} from '../services/api/preferencesApi';
import { toggleNutrientVisibility } from '../utils/nutrientUtils';

const SUMMARY_VIEW_GROUP = 'summary';
const MOBILE_PLATFORM = 'mobile';

const isSummaryRow = (p: NutrientDisplayPreference) =>
  p.view_group === SUMMARY_VIEW_GROUP && p.platform === MOBILE_PLATFORM;

/** Switches for the nutrients on the Dashboard's Nutrients card. */
const DashboardNutrientPicker: React.FC = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { isConnected } = useServerConnection();
  const { customNutrients, isLoading: isCustomLoading } = useCustomNutrients({
    enabled: isConnected,
  });
  const { preferences, isLoading: isPrefsLoading } =
    useNutrientDisplayPreferences({ enabled: isConnected });

  // The raw summary/mobile row, not the `summaryNutrients` getter, which strips
  // 'calories': a PUT replaces the whole list, so it has to start from all of it.
  const picked = preferences.find(isSummaryRow)?.visible_nutrients;

  const mutation = useMutation({
    mutationFn: (visibleNutrients: string[]) =>
      updateNutrientDisplayPreference(
        SUMMARY_VIEW_GROUP,
        MOBILE_PLATFORM,
        visibleNutrients
      ),
    onMutate: async (visibleNutrients) => {
      await queryClient.cancelQueries({
        queryKey: nutrientDisplayPreferencesQueryKey,
      });
      const previous = queryClient.getQueryData<NutrientDisplayPreference[]>(
        nutrientDisplayPreferencesQueryKey
      );
      queryClient.setQueryData<NutrientDisplayPreference[]>(
        nutrientDisplayPreferencesQueryKey,
        (old) =>
          old?.map((p) =>
            isSummaryRow(p) ? { ...p, visible_nutrients: visibleNutrients } : p
          )
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(
          nutrientDisplayPreferencesQueryKey,
          context.previous
        );
      }
      Toast.show({
        type: 'error',
        text1: t('common.error', { defaultValue: 'Error' }),
        text2: t('dashboardSettings.updateFailed', {
          defaultValue: 'Failed to update setting.',
        }),
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: nutrientDisplayPreferencesQueryKey,
      });
    },
  });

  if (isConnected && (isCustomLoading || isPrefsLoading)) {
    return <StatusView inline loading />;
  }

  // Without the saved list a switch would overwrite it with a guess.
  if (!picked) {
    return (
      <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
        <Text className="text-text-secondary text-sm">
          {t('dashboardSettings.nutrientsUnavailable', {
            defaultValue:
              'Your nutrient choices could not be loaded. Check your connection and try again.',
          })}
        </Text>
      </View>
    );
  }

  const renderRow = (key: string, title: string, unit: string) => (
    <SettingsRow
      key={key}
      title={title}
      subtitle={unit}
      rightAccessory={
        <Switch
          accessibilityLabel={title}
          testID={`dashboard-nutrient-switch-${key}`}
          value={picked.includes(key)}
          onValueChange={(value) =>
            mutation.mutate(toggleNutrientVisibility(picked, key, value))
          }
        />
      }
    />
  );

  return (
    <NotSearchable reason="the choices behind the Dashboard Nutrients setting, and your own nutrients">
      <SettingsRowGroup>
        {DASHBOARD_NUTRIENT_KEYS.map((key) =>
          renderRow(
            key,
            getNutrientLabel(t, key),
            dashboardNutrientMeta(key)?.unit ?? ''
          )
        )}
      </SettingsRowGroup>

      <Text className="text-base font-semibold text-text-primary mt-2 mb-4">
        {t('dashboardSettings.customNutrientDisplay', {
          defaultValue: 'Custom Nutrient Display',
        })}
      </Text>
      {customNutrients.length > 0 ? (
        <SettingsRowGroup>
          {customNutrients.map((nutrient) =>
            renderRow(nutrient.name, nutrient.name, nutrient.unit)
          )}
        </SettingsRowGroup>
      ) : (
        <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
          <Text className="text-base font-semibold text-text-primary mb-2">
            {t('dashboardSettings.noCustomNutrients', {
              defaultValue: 'No custom nutrients',
            })}
          </Text>
          <Text className="text-text-secondary text-sm">
            {t('dashboardSettings.customNutrientsDescription', {
              defaultValue:
                'Add custom nutrients in Settings > Food Settings > Custom Nutrients. Once you add some, they will appear here so you can choose which show on your Dashboard.',
            })}
          </Text>
        </View>
      )}
    </NotSearchable>
  );
};

export default DashboardNutrientPicker;
