import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import FeaturesOffNotice from '../components/FeaturesOffNotice';
import { ReorderSwitchList } from '../components/ReorderSwitchList';
import { HEALTH_TREND_LABELS } from '../constants/healthTrends';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { useServerConnection } from '../hooks/useServerConnection';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { RootStackScreenProps } from '../types/navigation';
import {
  resolveHealthTrendOrder,
  selectTrendsShownByFeature,
} from '../utils/healthTrendPreferences';
import { mergeSubsetOrder } from '../utils/reorderUtils';

type HealthTrendsSettingsScreenProps =
  RootStackScreenProps<'HealthTrendsSettings'>;

const HealthTrendsSettingsScreen: React.FC<HealthTrendsSettingsScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();

  const healthTrendOrder = useAppPreferencesStore((s) => s.healthTrendOrder);
  const hiddenHealthTrends = useAppPreferencesStore(
    (s) => s.hiddenHealthTrends
  );
  const setHealthTrendOrder = useAppPreferencesStore(
    (s) => s.setHealthTrendOrder
  );
  const setHealthTrendHidden = useAppPreferencesStore(
    (s) => s.setHealthTrendHidden
  );

  const { isEnabled: isFeatureOn } = useMobileFeatures();
  const { isConnected } = useServerConnection();

  const orderedKeys = useMemo(
    () => resolveHealthTrendOrder(healthTrendOrder),
    [healthTrendOrder]
  );
  // The graphs of features turned off in Settings → Features are left out, as the
  // Dashboard leaves them out; their place and switch are kept for when the feature
  // comes back.
  const items = useMemo(
    () =>
      selectTrendsShownByFeature(orderedKeys, isFeatureOn).map((key) => ({
        key,
        label: HEALTH_TREND_LABELS[key](t),
      })),
    [orderedKeys, isFeatureOn, t]
  );

  const header = useScreenHeader({
    title: t('screens.healthTrendsSettings', { defaultValue: 'Health Trends' }),
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingTop: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        <Text className="text-text-secondary text-sm mb-4">
          {t('healthTrendsSettings.description', {
            defaultValue:
              'Drag a graph by its handle to reorder it. Toggle off to hide it from your Dashboard.',
          })}
        </Text>

        <ReorderSwitchList
          items={items}
          testIDPrefix="health-trend"
          isEnabled={(key) => !hiddenHealthTrends.includes(key)}
          onToggle={(key, enabled) => setHealthTrendHidden(key, !enabled)}
          // A drag in the shortened list is merged back into the full order, so the
          // hidden graphs keep their places.
          onReorder={(reordered) =>
            setHealthTrendOrder(mergeSubsetOrder(orderedKeys, reordered))
          }
          reorderA11yLabel={(name) =>
            t('healthTrendsSettings.reorder', {
              defaultValue: 'Reorder {{name}}',
              name,
            })
          }
          reorderA11yHint={t('healthTrendsSettings.reorderHint', {
            defaultValue: 'Reorder this graph in your Dashboard health trends',
          })}
        />
        {items.length < orderedKeys.length && (
          <FeaturesOffNotice
            className="mt-4"
            onManage={
              isConnected
                ? () => navigation.navigate('FeatureSettings')
                : undefined
            }
          />
        )}
      </ScrollView>
    </View>
  );
};

export default HealthTrendsSettingsScreen;
