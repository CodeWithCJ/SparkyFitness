import AsyncStorage from '@react-native-async-storage/async-storage';
import { addLog } from '../LogService';
import { SyncDuration, SyncInterval } from '../../utils/syncUtils';

// Re-export types for convenience
export { SyncDuration, SyncInterval };

// A missing tracking key means nothing has been written. A failed read does
// not: treating it as missing can strand a record in the native store.
const bodyTrackingKey = (key: string) =>
  /^wb:[^:]+:writebackBody\w+(Ids|Uuids|Sig):/.test(key);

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
      await AsyncStorage.setItem(
        `${storagePrefix}:${key}`,
        JSON.stringify(value)
      );
    } catch (error) {
      // A purge must not proceed if the next sync could put the data back.
      if (key.startsWith('wb:') && key.endsWith('Enabled'))
        throw new Error('Could not save writeback preference');
      if (bodyTrackingKey(key))
        throw new Error('Body writeback tracking unavailable');
      const message = error instanceof Error ? error.message : String(error);
      addLog(`${logTag} Failed to save preference ${key}: ${message}`, 'ERROR');
    }
  };

  const loadHealthPreference = async <T>(
    key: string,
    mode?: 'permission'
  ): Promise<T | null> => {
    try {
      const value = await AsyncStorage.getItem(`${storagePrefix}:${key}`);
      if (value !== null) {
        const data: unknown = JSON.parse(value);
        if (
          bodyTrackingKey(key) &&
          (key.includes('Sig:')
            ? typeof data !== 'string'
            : !Array.isArray(data) ||
              data.some((id) => typeof id !== 'string' || !id))
        ) {
          throw new Error('Invalid body writeback tracking');
        }
        if (mode === 'permission' && typeof data !== 'boolean')
          throw new Error('Invalid health permission preference');
        return data as T;
      }
      return null;
    } catch (error) {
      if (bodyTrackingKey(key))
        throw new Error('Body writeback tracking unavailable');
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
