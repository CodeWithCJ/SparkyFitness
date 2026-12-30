import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTranslation } from 'react-i18next';
import { WRITEBACK_METRICS } from '../WritebackMetrics';
import { HEALTH_PREFERENCE_PREFIX } from '../services/healthConnectService';
import Button from './ui/Button';

const dismissedKey = HEALTH_PREFERENCE_PREFIX + ':writebackUpgradeDismissed';

// The old choices were device-wide. They can explain why exports stopped,
// but cannot authorize any profile or identify whose choices they were.
export default function HealthSyncUpgradeNotice() {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let active = true;
    async function checkUpgrade() {
      if (await AsyncStorage.getItem(dismissedKey)) return;
      const keys = WRITEBACK_METRICS.map(
        ({ preferenceKey }) => HEALTH_PREFERENCE_PREFIX + ':' + preferenceKey
      );
      const legacy = await AsyncStorage.multiGet(keys);
      if (active) setVisible(legacy.some(([, value]) => value === 'true'));
    }
    // A storage failure must not block sync or count as acknowledgement.
    void checkUpgrade().catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!visible) return null;
  return (
    <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
      <Text className="text-base font-semibold text-text-primary">
        {t('syncScreen.writebackUpgrade.title', {
          defaultValue: 'Health export settings have changed',
        })}
      </Text>
      <Text className="mt-1 text-sm text-text-secondary">
        {t('syncScreen.writebackUpgrade.message', {
          defaultValue:
            'Exports are now set up separately for each account. To resume, turn on the items you want to export below. Records written before the upgrade stay in your health app.',
        })}
      </Text>
      <Button
        variant="ghost"
        className="self-end"
        onPress={() => {
          setVisible(false);
          void AsyncStorage.setItem(dismissedKey, 'true').catch(() => {});
        }}
      >
        {t('common.dismiss', { defaultValue: 'Dismiss' })}
      </Button>
    </View>
  );
}
