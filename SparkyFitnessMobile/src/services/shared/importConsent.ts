import { Platform } from 'react-native';
import type { HealthMetric } from '../../HealthMetrics';
import { loadHealthPreference as loadAndroid } from '../healthconnect/preferences';
import { loadHealthPreference as loadIOS } from '../healthkit/preferences';
import type { WritebackAccount } from './writebackAccount';

export async function filterConsentedMetrics(
  owner: WritebackAccount,
  requested: HealthMetric[]
): Promise<HealthMetric[]> {
  const load = Platform.OS === 'ios' ? loadIOS : loadAndroid;
  const enabled = await Promise.all(
    requested.map((metric) =>
      load<boolean>(owner.importKey(metric.preferenceKey), 'permission')
    )
  );
  return requested.filter((_, index) => enabled[index] === true);
}
