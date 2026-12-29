import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTranslation } from 'react-i18next';
import { HEALTH_METRICS } from '../HealthMetrics';
import { WRITEBACK_METRICS } from '../WritebackMetrics';
import { HEALTH_PREFERENCE_PREFIX } from '../services/healthConnectService';
import Button from './ui/Button';

const exportNotice = HEALTH_PREFERENCE_PREFIX + ':writebackUpgradeDismissed';
const importNotice = HEALTH_PREFERENCE_PREFIX + ':importUpgradeDismissed';

async function needsNotice(
  dismissedKey: string,
  metrics: readonly { preferenceKey: string }[]
) {
  if (await AsyncStorage.getItem(dismissedKey)) return false;
  const keys = metrics.map(
    ({ preferenceKey }) => HEALTH_PREFERENCE_PREFIX + ':' + preferenceKey
  );
  const legacy = await AsyncStorage.multiGet(keys);
  return legacy.some(([, value]) => value === 'true');
}

// The old choices were device-wide. They can explain why sync stopped,
// but cannot authorize any profile or identify whose choices they were.
export default function HealthSyncUpgradeNotice() {
  const { t } = useTranslation();
  const [notices, setNotices] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    async function checkUpgrade() {
      const [exportsChanged, importsChanged] = await Promise.all([
        needsNotice(exportNotice, WRITEBACK_METRICS),
        needsNotice(importNotice, HEALTH_METRICS),
      ]);
      if (!active) return;
      const pending = [];
      if (exportsChanged) pending.push(exportNotice);
      if (importsChanged) pending.push(importNotice);
      setNotices(pending);
    }
    // A storage failure must not block sync or count as acknowledgement.
    void checkUpgrade().catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!notices.length) return null;
  return (
    <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
      <Text className="text-base font-semibold text-text-primary">
        {t('syncScreen.healthUpgradeTitle', {
          defaultValue: 'Health sync settings have changed',
        })}
      </Text>
      {notices.includes(exportNotice) && (
        <Text className="mt-1 text-sm text-text-secondary">
          {t('syncScreen.exportUpgradeMessage', {
            defaultValue:
              'Exports are now set up separately for each account. To resume, turn on the items you want to export below. Records written before the upgrade stay in your health app.',
          })}
        </Text>
      )}
      {notices.includes(importNotice) && (
        <Text className="mt-1 text-sm text-text-secondary">
          {t('syncScreen.importUpgradeMessage', {
            defaultValue:
              'To resume imports, choose which health data to send to this account below. You’ll need to choose again if you change the server address.',
          })}
        </Text>
      )}
      <Button
        variant="ghost"
        className="self-end"
        onPress={() => {
          setNotices([]);
          void AsyncStorage.multiSet(
            notices.map((key): [string, string] => [key, 'true'])
          ).catch(() => {});
        }}
      >
        {t('common.dismiss', { defaultValue: 'Dismiss' })}
      </Button>
    </View>
  );
}
