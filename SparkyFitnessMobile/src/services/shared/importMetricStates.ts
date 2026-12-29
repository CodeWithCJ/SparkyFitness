import { HEALTH_METRICS } from '../../HealthMetrics';
import { loadHealthPreference } from '../healthConnectService';
import type { WritebackAccount } from './writebackAccount';

// A partial selection can advance the shared cursor past an unreadable metric.
export async function loadImportMetricStates(
  owner: WritebackAccount
): Promise<Record<string, boolean>> {
  const states: Record<string, boolean> = {};
  await Promise.all(
    HEALTH_METRICS.map(async (metric) => {
      states[metric.stateKey] =
        (await loadHealthPreference<boolean>(
          owner.importKey(metric.preferenceKey),
          'permission'
        )) === true;
    })
  );
  return states;
}
