import { HEALTH_METRICS } from '../../HealthMetrics';
import {
  writebackAccount,
  type WritebackAccount,
  cancelHealthImports,
} from './writebackAccount';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { recordIds } from './writebackTracking';
import { addLog } from '../LogService';
import { SyncDuration, SyncInterval } from '../../utils/syncUtils';

// Auxiliary readers (observer registration, previews and sleep enrichment)
// share a profile lookup. Sync runs independently verify the account and
// explicitly pin every key and request to that snapshot.
const metricKeys = new Set(
  HEALTH_METRICS.map((metric) => metric.preferenceKey)
);
let resolved: WritebackAccount | null;
let pending: Promise<WritebackAccount | null> | undefined;
async function currentOwner() {
  if (resolved?.current()) return resolved;
  pending ??= writebackAccount().finally(() => {
    pending = undefined;
  });
  resolved = await pending;
  return resolved?.current() ? resolved : null;
}

// Re-export types for convenience
export { SyncDuration, SyncInterval };

// A missing tracking key means nothing has been written. A failed read does
// not: treating it as missing can strand a record in the native store.
const trackingKey = (key: string) =>
  /^wb:[^:]+:writeback\w+(Ids|Uuids|Keys|Sig):/.test(key);

function validateTracking(key: string, data: unknown) {
  if (key.includes('Sig:')) {
    // Exercise invalidates with null. Other writers use the empty string.
    if (
      typeof data === 'string' ||
      (key.includes(':writebackExerciseSig:') && data === null)
    )
      return;
    throw new Error('Invalid writeback signature');
  }
  if (
    key.includes(':writebackNutritionUuids:') ||
    (key.includes(':writebackExerciseKeys:') && !Array.isArray(data))
  ) {
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new Error('Invalid tracking by type');
    for (const ids of Object.values(data)) recordIds(ids);
  } else recordIds(data);
}

export interface PreferenceFunctions {
  saveHealthPreference: <T>(key: string, value: T) => Promise<void>;
  loadHealthPreference: <T>(
    key: string,
    mode?: 'permission'
  ) => Promise<T | null>;
  saveStringPreference: (key: string, value: string) => Promise<void>;
  loadStringPreference: (key: string) => Promise<string | null>;
  saveSyncDuration: (value: SyncDuration | SyncInterval) => Promise<void>;
  loadSyncDuration: () => Promise<SyncDuration>;
}

/**
 * Creates preference functions with a configurable storage prefix and log tag.
 * This allows both HealthConnect (Android) and HealthKit (iOS) to share the same
 * preference logic while using platform-specific storage keys and log messages.
 *
 * @param storagePrefix - The prefix for AsyncStorage keys (e.g., '@HealthConnect' or '@HealthKit')
 * @param logTag - The tag for log messages (e.g., '[HealthConnectService]' or '[HealthKitService]')
 */
export const createPreferenceFunctions = (
  storagePrefix: string,
  logTag: string
): PreferenceFunctions => {
  const syncDurationKey = `${storagePrefix}:syncDuration`;

  const saveHealthPreference = async <T>(
    key: string,
    value: T
  ): Promise<void> => {
    try {
      if (trackingKey(key)) validateTracking(key, value);
      const disablingImport =
        value === false && /^wb:[^:]+:sync.+Enabled$/.test(key);
      if (disablingImport) cancelHealthImports();
      await AsyncStorage.setItem(
        `${storagePrefix}:${key}`,
        JSON.stringify(value)
      );
      // Also cancel any run that started while the opt-out was committing.
      if (disablingImport) cancelHealthImports();
    } catch (error) {
      // A purge must not proceed if the next sync could put the data back.
      if (key.startsWith('wb:') && key.endsWith('Enabled'))
        throw new Error('Could not save health preference');
      if (trackingKey(key)) throw new Error('Writeback tracking unavailable');
      const message = error instanceof Error ? error.message : String(error);
      addLog(`${logTag} Failed to save preference ${key}: ${message}`, 'ERROR');
    }
  };

  const loadHealthPreference = async <T>(
    key: string,
    mode?: 'permission'
  ): Promise<T | null> => {
    try {
      // Legacy, device-wide switches have no verifiable owner. Never infer
      // upload consent from them, even when the OS still grants access.
      const owner = metricKeys.has(key) ? await currentOwner() : undefined;
      if (owner === null) return null;
      const scoped = owner ? owner.importKey(key) : key;
      const value = await AsyncStorage.getItem(`${storagePrefix}:${scoped}`);
      if (owner && !owner.current()) return null;
      if (value !== null) {
        const data: unknown = JSON.parse(value);
        if (trackingKey(key)) validateTracking(key, data);
        if (mode === 'permission' && typeof data !== 'boolean')
          throw new Error('Invalid health permission preference');
        return data as T;
      }
      return null;
    } catch (error) {
      if (trackingKey(key)) throw new Error('Writeback tracking unavailable');
      // A partial inventory can omit an enabled direction from the native sheet.
      if (mode === 'permission') throw error;
      const message = error instanceof Error ? error.message : String(error);
      addLog(`${logTag} Failed to load preference ${key}: ${message}`, 'ERROR');
      return null;
    }
  };

  const saveStringPreference = async (
    key: string,
    value: string
  ): Promise<void> => {
    try {
      await AsyncStorage.setItem(`${storagePrefix}:${key}`, value);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addLog(
        `${logTag} Failed to save string preference ${key}: ${message}`,
        'ERROR'
      );
    }
  };

  const loadStringPreference = async (key: string): Promise<string | null> => {
    try {
      const value = await AsyncStorage.getItem(`${storagePrefix}:${key}`);
      if (value !== null) {
        return value;
      }
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addLog(
        `${logTag} Failed to load string preference ${key}: ${message}`,
        'ERROR'
      );
      return null;
    }
  };

  const saveSyncDuration = async (
    value: SyncDuration | SyncInterval
  ): Promise<void> => {
    try {
      await AsyncStorage.setItem(syncDurationKey, value);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addLog(`${logTag} Failed to save sync duration: ${message}`, 'ERROR');
    }
  };

  const loadSyncDuration = async (): Promise<SyncDuration> => {
    try {
      const value = await AsyncStorage.getItem(syncDurationKey);
      return (value as SyncDuration) ?? '24h';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addLog(`${logTag} Failed to load sync duration: ${message}`, 'ERROR');
      return '24h';
    }
  };

  return {
    saveHealthPreference,
    loadHealthPreference,
    saveStringPreference,
    loadStringPreference,
    saveSyncDuration,
    loadSyncDuration,
  };
};
