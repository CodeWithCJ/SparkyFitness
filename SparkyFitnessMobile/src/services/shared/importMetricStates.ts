import { WRITEBACK_METRICS } from '../../WritebackMetrics';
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

export async function hasEnabledExports(owner: WritebackAccount) {
  const enabled = await Promise.all(
    WRITEBACK_METRICS.map((metric) =>
      loadHealthPreference<boolean>(
        owner.key(metric.preferenceKey),
        'permission'
      )
    )
  );
  return enabled.includes(true);
}

// An empty import list is still a valid sync when exports are enabled.
// Return null only when neither direction has work to do.
export async function loadSyncMetricStates(owner: WritebackAccount) {
  const states = await loadImportMetricStates(owner);
  if (Object.values(states).some(Boolean) || (await hasEnabledExports(owner)))
    return states;
  return null;
}
