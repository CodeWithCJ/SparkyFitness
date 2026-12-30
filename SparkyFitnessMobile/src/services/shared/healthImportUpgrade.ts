import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { HEALTH_METRICS } from '../../HealthMetrics';
import { normalizeUrl } from '../../utils/serverUrl';
import { backfillKeyForConfig } from '../backfillCheckpoint';
import {
  HEALTH_PREFERENCE_PREFIX,
  refreshSubscriptions,
} from '../healthConnectService';
import { HEALTH_WATER_SYNC_TOKEN_KEY, LAST_SYNCED_TIME_KEY } from '../storage';
import { healthImportAccount } from './writebackAccount';

const prefix = HEALTH_PREFERENCE_PREFIX + ':';
const decisionKey = prefix + 'importUpgrade';
const legacyKeys = [
  ...new Set(HEALTH_METRICS.map((metric) => metric.preferenceKey)),
];

export interface ImportUpgrade {
  scope: string;
  configId: string;
  profileName: string;
  server: string;
  current: () => boolean;
  retry: boolean;
}

function claim(scope: string, configId: string) {
  return JSON.stringify([scope, configId]);
}

// Check local eligibility before making a network request. Never use a cached
// profile to identify the recipient of device health data.
export async function pendingImportUpgrade(): Promise<ImportUpgrade | null> {
  const decision = await AsyncStorage.getItem(decisionKey);
  if (decision === 'done') return null;
  const legacy = await AsyncStorage.multiGet(
    legacyKeys.map((key) => prefix + key)
  );
  if (!legacy.some(([, value]) => value === 'true')) return null;
  const owner = await healthImportAccount();
  if (!owner?.current()) return null;
  const scope = owner.importKey('');
  const configId = owner.serverConfig.id;
  if (decision !== null && decision !== claim(scope, configId)) return null;
  return {
    scope,
    configId,
    profileName: owner.profileName,
    server: normalizeUrl(owner.serverConfig.url)
      .replace(/^(https?:\/\/)[^/]*@/i, '$1')
      .split(/[?#]/)[0],
    current: owner.current,
    retry: decision !== null,
  };
}

// The app root is the sole writer. Reserve the confirmed destination before
// copying anything. After a partial write only that same account may retry,
// and newer scoped progress and explicit opt-outs always win.
export async function decideImportUpgrade(
  prompt: ImportUpgrade,
  restore: boolean
) {
  if (!prompt.current()) return false;
  const owner = await healthImportAccount();
  if (
    !owner ||
    !prompt.current() ||
    owner.importKey('') !== prompt.scope ||
    owner.serverConfig.id !== prompt.configId
  )
    return false;
  const reservation = claim(prompt.scope, prompt.configId);
  const decision = await AsyncStorage.getItem(decisionKey);
  if (decision !== null && (!restore || decision !== reservation)) return false;
  owner.check();
  if (restore) {
    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    const progress = [
      // Restore is the only time a profile can inherit a legacy water cursor.
      // Prefer the saved connection's token over the older device-wide one.
      [
        HEALTH_WATER_SYNC_TOKEN_KEY(platform, prompt.configId),
        HEALTH_WATER_SYNC_TOKEN_KEY(platform, prompt.scope),
        HEALTH_WATER_SYNC_TOKEN_KEY(platform),
      ],
      [LAST_SYNCED_TIME_KEY, owner.importKey(LAST_SYNCED_TIME_KEY)],
      [
        backfillKeyForConfig(prompt.configId),
        backfillKeyForConfig(prompt.scope),
      ],
    ] as const;
    const metrics = legacyKeys.map(
      (key) => [prefix + key, prefix + owner.importKey(key)] as const
    );
    const values = new Map(
      await AsyncStorage.multiGet([...progress, ...metrics].flat())
    );
    owner.check();
    await AsyncStorage.setItem(decisionKey, reservation);
    // Persist progress first so a background run cannot start with an empty
    // cursor. The normal saveLastSyncedTime helper would stamp the upgrade time.
    for (const [source, target, fallback] of progress) {
      const value = values.get(source) ?? (fallback && values.get(fallback));
      if (value && values.get(target) === null) {
        owner.check();
        await AsyncStorage.setItem(target, value);
      }
    }
    const enabled = metrics.filter(
      ([source, target]) =>
        values.get(source) === 'true' && values.get(target) === null
    );
    owner.check();
    if (enabled.length)
      await AsyncStorage.multiSet(enabled.map(([, key]) => [key, 'true']));
    owner.check();
    refreshSubscriptions(owner);
  }
  await AsyncStorage.setItem(decisionKey, 'done');
  return true;
}
