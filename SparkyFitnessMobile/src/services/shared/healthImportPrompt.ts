import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { HEALTH_METRICS, type HealthMetric } from '../../HealthMetrics';
import { normalizeUrl } from '../../utils/serverUrl';
import { backfillKeyForConfig } from '../backfillCheckpoint';
import {
  HEALTH_PREFERENCE_PREFIX,
  refreshSubscriptions,
} from '../healthConnectService';
import { HEALTH_WATER_SYNC_TOKEN_KEY, LAST_SYNCED_TIME_KEY } from '../storage';
import {
  IMPORT_DESTINATION,
  IMPORT_UPGRADE,
  retireUnclaimedProgress,
  forgetImportDestination,
} from './importDestination';
import { healthImportAccount } from './writebackAccount';

const prefix = HEALTH_PREFERENCE_PREFIX + ':';

async function selectedMetrics() {
  const values = new Map(
    await AsyncStorage.multiGet(
      HEALTH_METRICS.map((metric) => prefix + metric.preferenceKey)
    )
  );
  return HEALTH_METRICS.filter(
    (metric) => values.get(prefix + metric.preferenceKey) === 'true'
  );
}

export interface ImportPrompt {
  scope: string;
  configId: string;
  profileName: string;
  server: string;
  current: () => boolean;
  metrics: HealthMetric[];
}

function claim(scope: string, configId: string) {
  return JSON.stringify([scope, configId]);
}

// Check local eligibility before making a network request. Never use a cached
// profile to identify the recipient of device health data.
export async function pendingImportPrompt(
  review = false
): Promise<ImportPrompt | null> {
  const metrics = await selectedMetrics();
  if (!metrics.length) {
    // The next selection is a fresh opt-in, not a restore.
    await retireUnclaimedProgress();
    return null;
  }
  const owner = await healthImportAccount();
  if (!owner?.current()) {
    if (review) throw new Error('Health import destination unavailable');
    return null;
  }
  const scope = owner.importKey('');
  const configId = owner.serverConfig.id;
  const decision = await AsyncStorage.getItem(IMPORT_DESTINATION);
  if (!owner.current() || decision === scope) return null;
  if (decision === 'off:' + scope) {
    if (!review) return null;
  } else if (decision !== null) {
    // A profile can also change behind an existing saved connection.
    await forgetImportDestination();
  }
  // Pin legacy progress when first offering the upgrade. Dismissing this
  // prompt and switching accounts must not hand the next account a cursor.
  // This reservation never enables an import.
  const upgrade = await AsyncStorage.getItem(IMPORT_UPGRADE);
  if (!owner.current()) return null;
  if (upgrade === null) {
    await AsyncStorage.setItem(IMPORT_UPGRADE, claim(scope, configId));
    if (!owner.current()) return null;
  }
  return {
    scope,
    configId,
    profileName: owner.profileName,
    server: normalizeUrl(owner.serverConfig.url)
      .replace(/^(https?:\/\/)[^/]*@/i, '$1')
      .split(/[?#]/)[0],
    current: owner.current,
    metrics,
  };
}

// The old unscoped cursors belong to a single upgrade, not every account
// that subsequently agrees to receive the phone's selected metrics.
async function migrateProgress(prompt: ImportPrompt) {
  const reservation = claim(prompt.scope, prompt.configId);
  const decision = await AsyncStorage.getItem(IMPORT_UPGRADE);
  if (decision !== reservation) return;
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  const progress = [
    // Restore is the only time a profile can inherit a legacy water cursor.
    // Prefer the saved connection's token over the older device-wide one.
    [
      HEALTH_WATER_SYNC_TOKEN_KEY(platform, prompt.configId),
      HEALTH_WATER_SYNC_TOKEN_KEY(platform, prompt.scope),
      HEALTH_WATER_SYNC_TOKEN_KEY(platform),
    ],
    [LAST_SYNCED_TIME_KEY, prompt.scope + LAST_SYNCED_TIME_KEY],
    [backfillKeyForConfig(prompt.configId), backfillKeyForConfig(prompt.scope)],
  ] as const;
  const values = new Map(await AsyncStorage.multiGet(progress.flat()));
  if (!prompt.current()) return;
  // Persist progress first so a background run cannot start with an empty
  // cursor. The normal saveLastSyncedTime helper would stamp the upgrade time.
  for (const [source, target, fallback] of progress) {
    const value = values.get(source) ?? (fallback && values.get(fallback));
    if (value && values.get(target) === null) {
      if (!prompt.current()) return;
      await AsyncStorage.setItem(target, value);
    }
  }
  if (prompt.current()) await AsyncStorage.setItem(IMPORT_UPGRADE, 'done');
}

export async function decideImportPrompt(prompt: ImportPrompt, allow: boolean) {
  if (!prompt.current()) return false;
  const owner = await healthImportAccount();
  if (
    !owner ||
    !prompt.current() ||
    owner.importKey('') !== prompt.scope ||
    owner.serverConfig.id !== prompt.configId
  )
    return false;
  if (allow) await migrateProgress(prompt);
  // Don't approve anything added while the dialog was open. A retry must
  // show the revised selection before the user can agree to it.
  const metrics = await selectedMetrics();
  if (
    !owner.current() ||
    !prompt.current() ||
    (allow &&
      (metrics.length !== prompt.metrics.length ||
        metrics.some(
          (metric, index) => metric.id !== prompt.metrics[index].id
        )))
  )
    return false;
  await AsyncStorage.setItem(
    IMPORT_DESTINATION,
    allow ? prompt.scope : 'off:' + prompt.scope
  );
  if (!owner.current()) return false;
  refreshSubscriptions(owner);
  return true;
}
