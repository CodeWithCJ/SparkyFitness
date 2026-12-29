import { useMutation, useQueryClient } from '@tanstack/react-query';
import React, { useRef } from 'react';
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
import { serverOnScreen } from '../hooks/serverOnScreen';
import { accountGeneration } from '../offline/accountGeneration';
import {
  updateNutrientDisplayPreference,
  type NutrientDisplayPreference,
} from '../services/api/preferencesApi';
import type { ServerConfig } from '../services/storage';
import { toggleNutrientVisibility } from '../utils/nutrientUtils';

const SUMMARY_VIEW_GROUP = 'summary';
const MOBILE_PLATFORM = 'mobile';

const isSummaryRow = (p: NutrientDisplayPreference) =>
  p.view_group === SUMMARY_VIEW_GROUP && p.platform === MOBILE_PLATFORM;

interface SaveVariables {
  visibleNutrients: string[];
  /** The server on screen when the switch was pressed. */
  serverConfig: ServerConfig;
  /** The account that pressed it. */
  startedUnder: number;
}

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

  // Saves run one after another, each carrying the whole list. `latest` is the
  // list as the last accepted press left it, so a second press before a render
  // starts from it rather than from the cached list, and `pending` counts the
  // saves not yet answered, so the list is read again only when all are.
  // confirmed is the last list the server accepted, put back if the final save
  // and the refresh after it both fail. All three belong to owner, the account
  // that pressed, and start over when another account presses.
  const latest = useRef<string[] | undefined>(undefined);
  const pending = useRef(0);
  const confirmed = useRef<string[] | undefined>(undefined);
  const owner = useRef<number | undefined>(undefined);

  const mutation = useMutation({
    scope: { id: 'dashboard-nutrients' },
    mutationFn: ({ visibleNutrients, serverConfig }: SaveVariables) =>
      updateNutrientDisplayPreference(
        SUMMARY_VIEW_GROUP,
        MOBILE_PLATFORM,
        visibleNutrients,
        serverConfig
      ),
    onError: (_err, { startedUnder }) => {
      // A save for an account that has gone says nothing to the one on screen.
      if (startedUnder !== accountGeneration()) return;
      Toast.show({
        type: 'error',
        text1: t('common.error', { defaultValue: 'Error' }),
        text2: t('dashboardSettings.updateFailed', {
          defaultValue: 'Failed to update setting.',
        }),
      });
    },
    onSuccess: (_data, { visibleNutrients, startedUnder }) => {
      if (startedUnder === owner.current) confirmed.current = visibleNutrients;
    },
    onSettled: (_data, err, { startedUnder }) => {
      if (
        startedUnder !== accountGeneration() ||
        startedUnder !== owner.current
      ) {
        return;
      }
      pending.current = Math.max(0, pending.current - 1);
      if (pending.current > 0) return;
      const restore = err ? confirmed.current : undefined;
      latest.current = undefined;
      if (restore) {
        // The refresh below may fail too, which would leave the unsaved list.
        queryClient.setQueryData<NutrientDisplayPreference[]>(
          nutrientDisplayPreferencesQueryKey,
          (old) =>
            old?.map((p) =>
              isSummaryRow(p) ? { ...p, visible_nutrients: restore } : p
            )
        );
      }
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

  const toggle = (key: string, value: boolean) => {
    // The server and account on screen, taken now, not when the request goes.
    const serverConfig = serverOnScreen(queryClient);
    if (!serverConfig) {
      Toast.show({
        type: 'error',
        text1: t('common.error', { defaultValue: 'Error' }),
        text2: t('dashboardSettings.updateFailed', {
          defaultValue: 'Failed to update setting.',
        }),
      });
      return;
    }
    const startedUnder = accountGeneration();
    if (owner.current !== startedUnder) {
      owner.current = startedUnder;
      latest.current = undefined;
      pending.current = 0;
      confirmed.current = undefined;
    }
    if (latest.current === undefined) confirmed.current = picked;
    const visibleNutrients = toggleNutrientVisibility(
      latest.current ?? picked,
      key,
      value
    );
    latest.current = visibleNutrients;
    pending.current += 1;
    void queryClient.cancelQueries({
      queryKey: nutrientDisplayPreferencesQueryKey,
    });
    queryClient.setQueryData<NutrientDisplayPreference[]>(
      nutrientDisplayPreferencesQueryKey,
      (old) =>
        old?.map((p) =>
          isSummaryRow(p) ? { ...p, visible_nutrients: visibleNutrients } : p
        )
    );
    mutation.mutate({
      visibleNutrients,
      serverConfig,
      startedUnder,
    });
  };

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
          onValueChange={(value) => toggle(key, value)}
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
