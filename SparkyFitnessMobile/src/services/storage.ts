import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { normalizeUrl } from '../utils/serverUrl';
import {
  forgetImportDestination,
  suspendImportDestination,
} from './shared/importDestination';
import { CATEGORY_ORDER } from '../HealthMetrics';
import { addLog } from './LogService';
import { getErrorMessage } from '../utils/errors';

export interface ProxyHeader {
  name: string;
  value: string;
}

export interface ServerConfig {
  id: string;
  url: string;
  apiKey: string;
  authType?: 'apiKey' | 'session';
  sessionToken?: string;
  proxyHeaders?: ProxyHeader[];
}

/** Config shape stored in AsyncStorage (apiKey stripped out). */
interface StoredServerConfig {
  id: string;
  url: string;
  apiKey?: string; // Present only in legacy data before migration
  authType?: 'apiKey' | 'session';
}

export type TimeRange =
  'today' | '24h' | '3d' | '7d' | '30d' | '90d' | '180d' | '365d';

export const versionWarningStorageKey = (configId: string) =>
  '@versionWarning:' + configId;

const SERVER_CONFIGS_KEY = 'serverConfigs';
const ACTIVE_SERVER_CONFIG_ID_KEY = 'activeServerConfigId';
const TIME_RANGE_KEY = 'timeRange';
export const LAST_SYNCED_TIME_KEY = 'lastSyncedTime';
const LAST_WRITEBACK_TIME_KEY = 'lastWritebackTime';
const BACKGROUND_SYNC_ENABLED_KEY = 'backgroundSyncEnabled';
const SYNC_ON_OPEN_ENABLED_KEY = 'syncOnOpenEnabled';
const PENDING_HEALTH_SYNC_CACHE_REFRESH_KEY = 'pendingHealthSyncCacheRefresh';
export const COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY =
  '@SparkyFitness/coachNotificationsCleanupPending';

let activeServerConfigTransitions = 0;
let configGeneration = 0;
export const serverConfigGeneration = () => configGeneration;

/**
 * True while a server configuration save, active-server switch, or active
 * deletion is committing. Coach notification cleanup refuses to clear its
 * pending marker or admit new notifications/cursors until the transition ends.
 */
export const hasActiveServerConfigTransition = (): boolean =>
  activeServerConfigTransitions > 0;

const secureStoreKey = (configId: string) => `apiKey_${configId}`;
const sessionTokenSecureStoreKey = (configId: string) =>
  `sessionToken_${configId}`;
const proxyHeadersSecureStoreKey = (configId: string) =>
  `proxyHeaders_${configId}`;
const secureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};

export const proxyHeadersToRecord = (
  headers?: ProxyHeader[]
): Record<string, string> => {
  if (!headers?.length) return {};
  return Object.fromEntries(headers.map((h) => [h.name, h.value]));
};

// undefined = cache cold (not yet read), null = no active config, ServerConfig = cached config
let activeServerConfigCache: ServerConfig | null | undefined = undefined;

/** Read raw configs from AsyncStorage without hydrating keys from SecureStore. */
const getRawStoredConfigs = async (): Promise<StoredServerConfig[]> => {
  const jsonValue = await AsyncStorage.getItem(SERVER_CONFIGS_KEY);
  if (jsonValue == null) return [];
  try {
    const parsed = JSON.parse(jsonValue);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

/**
 * The URLs of every saved server, read from AsyncStorage alone (no keys or
 * tokens). Unlike `getAllServerConfigs`, a storage failure rejects instead of
 * reading as "no servers", so a caller that must not act on a failed read (the
 * hosts the TLS client certificate may be sent to) can tell the two apart.
 */
export const getSavedServerUrls = async (): Promise<string[]> => {
  const jsonValue = await AsyncStorage.getItem(SERVER_CONFIGS_KEY);
  if (jsonValue == null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonValue);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry: { url?: unknown }) =>
    typeof entry?.url === 'string' ? [entry.url] : []
  );
};

/**
 * Saves a new server configuration or updates an existing one.
 * The API key is stored in SecureStore; only id and url go to AsyncStorage.
 * Also sets the saved/updated config as the active one.
 */
export const saveServerConfig = async (config: ServerConfig): Promise<void> => {
  activeServerConfigTransitions += 1;
  const generation = ++configGeneration;
  const exclusive = activeServerConfigTransitions === 1;
  try {
    const stored = await getRawStoredConfigs();
    const index = stored.findIndex((c) => c.id === config.id);
    const previous = stored[index];
    // Only an edit to the active connection can be a reauthentication.
    // Suspend or forget consent before writing any replacement credentials.
    if (
      exclusive &&
      typeof previous?.url === 'string' &&
      normalizeUrl(previous.url) === normalizeUrl(config.url) &&
      (await AsyncStorage.getItem(ACTIVE_SERVER_CONFIG_ID_KEY)) === config.id
    ) {
      await suspendImportDestination(() => generation === configGeneration);
    } else {
      await forgetImportDestination();
    }
    // Persist the coach-notification cleanup marker before writing replacement
    // credentials so an exit or failed write before notifyIdentityChanged
    // never lets a successor inherit previous-account cursors or banners.
    await AsyncStorage.setItem(COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY, '1');
    const authType = config.authType ?? previous?.authType;

    const stripped: StoredServerConfig = {
      id: config.id,
      url: config.url,
      ...(authType ? { authType } : {}),
    };

    if (index > -1) {
      stored[index] = stripped;
    } else {
      stored.push(stripped);
    }

    await SecureStore.setItemAsync(
      secureStoreKey(config.id),
      config.apiKey,
      secureStoreOptions
    );

    if (config.sessionToken !== undefined) {
      if (config.sessionToken) {
        await SecureStore.setItemAsync(
          sessionTokenSecureStoreKey(config.id),
          config.sessionToken,
          secureStoreOptions
        );
      } else {
        await SecureStore.deleteItemAsync(
          sessionTokenSecureStoreKey(config.id)
        );
      }
    }

    if (config.proxyHeaders?.length) {
      await SecureStore.setItemAsync(
        proxyHeadersSecureStoreKey(config.id),
        JSON.stringify(config.proxyHeaders),
        secureStoreOptions
      );
    } else {
      await SecureStore.deleteItemAsync(proxyHeadersSecureStoreKey(config.id));
    }

    await AsyncStorage.setItem(SERVER_CONFIGS_KEY, JSON.stringify(stored));
    // The saved list has changed, so the hosts the TLS client certificate may
    // be offered to must follow now, not after the steps below that can fail.
    notifyServerConfigsChanged();
    activeServerConfigCache = undefined;
    await setActiveServerConfigInternal(config.id, false);
  } catch (e) {
    const message = getErrorMessage(e);
    addLog(`[Storage] Failed to save server config: ${message}`, 'ERROR');
    throw e;
  } finally {
    activeServerConfigTransitions -= 1;
  }
};

const sessionTokenSavedListeners = new Set<() => void>();

/**
 * Runs `listener` after a server's session token was replaced in place (a
 * password change revokes the old session), for anything that built requests
 * from the previous token. Returns the unsubscribe.
 */
export const subscribeSessionTokenSaved = (
  listener: () => void
): (() => void) => {
  sessionTokenSavedListeners.add(listener);
  return () => {
    sessionTokenSavedListeners.delete(listener);
  };
};

/**
 * Replaces the stored session token of one server and changes nothing else.
 * Unlike saveServerConfig, it leaves the active server as it is, so a late
 * response for one server cannot switch the user back to it.
 */
export const saveSessionToken = async (
  configId: string,
  sessionToken: string
): Promise<void> => {
  try {
    await SecureStore.setItemAsync(
      sessionTokenSecureStoreKey(configId),
      sessionToken,
      secureStoreOptions
    );
    activeServerConfigCache = undefined;
  } catch (e) {
    const message = getErrorMessage(e);
    addLog(`[Storage] Failed to save session token: ${message}`, 'ERROR');
    throw e;
  }
  // The token is written, so a failing listener must not fail the caller.
  for (const listener of [...sessionTokenSavedListeners]) {
    try {
      listener();
    } catch (e) {
      addLog(
        `[Storage] Session token listener failed: ${getErrorMessage(e)}`,
        'WARNING'
      );
    }
  }
};

/**
 * The active config's id alone, without hydrating any config.
 *
 * getActiveServerConfig has to read three SecureStore entries per saved server
 * (and can trigger the legacy plaintext-key migration write), which is far too
 * much for callers that only need a cache-partitioning key. Reads one
 * AsyncStorage value and nothing else.
 */
export const getActiveServerConfigId = async (): Promise<string | null> => {
  if (activeServerConfigCache !== undefined) {
    return activeServerConfigCache?.id ?? null;
  }
  return AsyncStorage.getItem(ACTIVE_SERVER_CONFIG_ID_KEY);
};

/**
 * The active server's id when it names a saved server, read from AsyncStorage
 * alone (no keys or tokens), so a failed keychain read does not make it look
 * like none. Null when none is active, or when the stored id names a server
 * that is no longer saved (a delete cut short before it cleared the id). A
 * storage failure rejects instead of reading as "none".
 */
export const getSavedActiveServerConfigId = async (): Promise<
  string | null
> => {
  const activeId = await getActiveServerConfigId();
  if (activeId === null) return null;
  const saved = await getRawStoredConfigs();
  return saved.some((entry) => entry.id === activeId) ? activeId : null;
};

/**
 * Retrieves the currently active server configuration.
 */
export const getActiveServerConfig = async (): Promise<ServerConfig | null> => {
  if (activeServerConfigCache !== undefined) {
    return activeServerConfigCache;
  }

  // A slow lookup that started under the previous credentials must never
  // repopulate the shared cache after a switch has cleared it.
  // A read started during a switch can still see the outgoing ID and
  // finish after the transition flag has cleared.
  const generation = hasActiveServerConfigTransition()
    ? null
    : configGeneration;
  try {
    const activeId = await AsyncStorage.getItem(ACTIVE_SERVER_CONFIG_ID_KEY);
    if (!activeId) {
      if (generation === configGeneration && !hasActiveServerConfigTransition())
        activeServerConfigCache = null;
      return null;
    }

    const configs = await getAllServerConfigs();
    const result = configs.find((config) => config.id === activeId) || null;
    // Only cache non-null results; getAllServerConfigs swallows errors and returns [],
    // so a transient failure would otherwise be cached as "no config" permanently.
    if (
      result !== null &&
      generation === configGeneration &&
      !hasActiveServerConfigTransition()
    ) {
      activeServerConfigCache = result;
    }
    return result;
  } catch (e) {
    const message = getErrorMessage(e);
    addLog(
      `[Storage] Failed to retrieve active server config: ${message}`,
      'ERROR'
    );
    throw e;
  }
};

/**
 * Retrieves all saved server configurations.
 * Hydrates API keys from SecureStore. Migrates legacy keys found in AsyncStorage.
 */
export const getAllServerConfigs = async (): Promise<ServerConfig[]> => {
  try {
    const stored = await getRawStoredConfigs();
    let migrated = false;

    const configs: ServerConfig[] = await Promise.all(
      stored.map(async (entry) => {
        const secureKey = await SecureStore.getItemAsync(
          secureStoreKey(entry.id),
          secureStoreOptions
        );
        const sessionToken = await SecureStore.getItemAsync(
          sessionTokenSecureStoreKey(entry.id),
          secureStoreOptions
        );
        const proxyHeadersJson = await SecureStore.getItemAsync(
          proxyHeadersSecureStoreKey(entry.id),
          secureStoreOptions
        );
        let proxyHeaders: ProxyHeader[] | undefined;
        if (proxyHeadersJson) {
          try {
            proxyHeaders = JSON.parse(proxyHeadersJson);
          } catch {
            addLog(
              `Failed to parse proxy headers for config ${entry.id}.`,
              'ERROR'
            );
          }
        }

        const base = {
          id: entry.id,
          url: entry.url,
          ...(entry.authType ? { authType: entry.authType } : {}),
          ...(sessionToken ? { sessionToken } : {}),
          ...(proxyHeaders?.length ? { proxyHeaders } : {}),
        };

        if (secureKey != null) {
          if (entry.apiKey) migrated = true;
          return { ...base, apiKey: secureKey };
        }

        // Legacy migration: key still in AsyncStorage
        if (entry.apiKey) {
          await SecureStore.setItemAsync(
            secureStoreKey(entry.id),
            entry.apiKey,
            secureStoreOptions
          );
          migrated = true;
          return { ...base, apiKey: entry.apiKey };
        }

        return { ...base, apiKey: '' };
      })
    );

    // Strip migrated plaintext keys from AsyncStorage.
    // Re-read to avoid overwriting configs saved by concurrent saveServerConfig calls.
    if (migrated) {
      const current = await getRawStoredConfigs();
      const cleaned = current.map(({ id, url, authType }) => ({
        id,
        url,
        ...(authType ? { authType } : {}),
      }));
      await AsyncStorage.setItem(SERVER_CONFIGS_KEY, JSON.stringify(cleaned));
    }

    return configs;
  } catch (e) {
    const message = getErrorMessage(e);
    addLog(
      `[Storage] Failed to retrieve all server configs: ${message}`,
      'ERROR'
    );
    return [];
  }
};

/**
 * Configs that stopped being active since the last identity change. Captured
 * here, before the active id is overwritten, because every caller announces
 * the identity change only after the switch, when the outgoing id is gone.
 */
const outgoingServerConfigIds = new Set<string>();

const rememberOutgoingServerConfig = async (
  nextId: string | null
): Promise<boolean> => {
  const current = await AsyncStorage.getItem(ACTIVE_SERVER_CONFIG_ID_KEY);
  if (current && current !== nextId) outgoingServerConfigIds.add(current);
  return current !== nextId;
};

/**
 * Every config whose data may belong to the identity that just changed: the
 * configs switched away from, and the one active now (signing in again on
 * the same config can be a different person). Clears the outgoing set.
 */
export const takeIdentityChangeServerConfigIds = async (): Promise<
  string[]
> => {
  // Read before clearing, so a failed read keeps the outgoing ids for the
  // next identity change.
  const active = await AsyncStorage.getItem(ACTIVE_SERVER_CONFIG_ID_KEY);
  const ids = new Set(outgoingServerConfigIds);
  outgoingServerConfigIds.clear();
  if (active) ids.add(active);
  return [...ids];
};

const setActiveServerConfigInternal = async (
  configId: string,
  explicitSwitch: boolean
): Promise<void> => {
  activeServerConfigTransitions += 1;
  configGeneration += 1;
  try {
    const changed = await rememberOutgoingServerConfig(configId);
    if (explicitSwitch) {
      if (changed) await forgetImportDestination();
      await AsyncStorage.setItem(COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY, '1');
    }
    await AsyncStorage.setItem(ACTIVE_SERVER_CONFIG_ID_KEY, configId);
    activeServerConfigCache = undefined;
  } catch (e) {
    const message = getErrorMessage(e);
    addLog(`[Storage] Failed to set active server config: ${message}`, 'ERROR');
    throw e;
  } finally {
    activeServerConfigTransitions -= 1;
  }
};

/**
 * Sets a specific server configuration as the active one.
 */
export const setActiveServerConfig = async (configId: string): Promise<void> =>
  setActiveServerConfigInternal(configId, true);

let onServerConfigsChanged: (() => void) | null = null;

/**
 * Runs after a server config is saved or deleted, for anything derived from
 * the list of saved servers (the hosts the TLS client certificate may be
 * presented to). Registered by the app rather than imported here, so storage
 * does not load native modules.
 */
export const setOnServerConfigsChanged = (
  callback: (() => void) | null
): void => {
  onServerConfigsChanged = callback;
};

/** The saved list is already written, so a failing listener must not fail the caller. */
const notifyServerConfigsChanged = (): void => {
  try {
    onServerConfigsChanged?.();
  } catch (e) {
    addLog(
      `[Storage] Server config listener failed: ${getErrorMessage(e)}`,
      'WARNING'
    );
  }
};

let onServerConfigDeleted: ((configId: string) => Promise<void>) | null = null;

/**
 * Runs after a server config is deleted, for data kept per config outside
 * this module (watch telemetry). Registered by the app rather than imported
 * here, so storage does not load native modules.
 */
export const setOnServerConfigDeleted = (
  callback: ((configId: string) => Promise<void>) | null
): void => {
  onServerConfigDeleted = callback;
};

/**
 * Deletes a specific server configuration and its SecureStore key.
 * If the deleted config was active, it clears the active config.
 */
export const deleteServerConfig = async (configId: string): Promise<void> => {
  let trackingTransition = false;
  try {
    const activeIdBeforeDelete = await AsyncStorage.getItem(
      ACTIVE_SERVER_CONFIG_ID_KEY
    );
    if (activeIdBeforeDelete === configId) {
      activeServerConfigTransitions += 1;
      configGeneration += 1;
      trackingTransition = true;
      await forgetImportDestination();
      await AsyncStorage.setItem(COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY, '1');
    }
    let stored = await getRawStoredConfigs();
    stored = stored.filter((config) => config.id !== configId);
    await AsyncStorage.setItem(SERVER_CONFIGS_KEY, JSON.stringify(stored));
    // The server is off the saved list: stop offering it the TLS client
    // certificate now, whether or not the credential clean-up below succeeds.
    notifyServerConfigsChanged();
    activeServerConfigCache = undefined;
    // A dismissed warning stores the URL even after the saved config is gone.
    try {
      await AsyncStorage.removeItem(versionWarningStorageKey(configId));
    } catch {
      addLog('[Storage] Failed to clear version warning dismissal', 'WARNING');
    }
    await SecureStore.deleteItemAsync(secureStoreKey(configId));
    await SecureStore.deleteItemAsync(sessionTokenSecureStoreKey(configId));
    await SecureStore.deleteItemAsync(proxyHeadersSecureStoreKey(configId));

    const activeId = await AsyncStorage.getItem(ACTIVE_SERVER_CONFIG_ID_KEY);
    if (activeId === configId) {
      await rememberOutgoingServerConfig(null);
      await AsyncStorage.removeItem(ACTIVE_SERVER_CONFIG_ID_KEY);
    }
    if (trackingTransition) {
      activeServerConfigTransitions -= 1;
      trackingTransition = false;
    }
    // The config is already gone, so a failure here only leaves unreadable
    // data behind; it must not fail the delete.
    try {
      await onServerConfigDeleted?.(configId);
    } catch (e) {
      addLog(
        `[Storage] Failed to clean up data for deleted config: ${getErrorMessage(e)}`,
        'WARNING'
      );
    }
  } catch (e) {
    const message = getErrorMessage(e);
    addLog(`[Storage] Failed to delete server config: ${message}`, 'ERROR');
    throw e;
  } finally {
    if (trackingTransition) {
      activeServerConfigTransitions -= 1;
    }
  }
};

/**
 * Saves the selected time range.
 */
export const saveTimeRange = async (timeRange: TimeRange): Promise<void> => {
  try {
    await AsyncStorage.setItem(TIME_RANGE_KEY, timeRange);
  } catch (e) {
    const message = getErrorMessage(e);
    addLog(`[Storage] Failed to save time range: ${message}`, 'ERROR');
    throw e;
  }
};

/**
 * Retrieves the saved time range.
 */
export const loadTimeRange = async (): Promise<TimeRange | null> => {
  try {
    const timeRange = await AsyncStorage.getItem(TIME_RANGE_KEY);
    return timeRange as TimeRange | null;
  } catch (e) {
    const message = getErrorMessage(e);
    addLog(`[Storage] Failed to load time range: ${message}`, 'ERROR');
    return null;
  }
};

export const loadLastSyncedTime = async (
  scope: string
): Promise<string | null | undefined> => {
  try {
    const synced = await AsyncStorage.getItem(scope + LAST_SYNCED_TIME_KEY);
    return synced;
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(`[Storage] Failed to retrieve sync time: ${message}`, 'ERROR');
    return undefined;
  }
};

export const saveLastSyncedTime = async (
  scope: string
): Promise<string | null> => {
  try {
    const timestamp = new Date().toISOString();
    await AsyncStorage.setItem(scope + LAST_SYNCED_TIME_KEY, timestamp);
    return timestamp;
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(`[Storage] Failed to save sync time: ${message}`, 'ERROR');
    return null;
  }
};

// Separate cursor for the outbound Health Connect writeback phase, so writeback
// failures never advance (or get blocked by) the inbound read cursor above.
export const loadLastWritebackTime = async (
  scope: string
): Promise<string | null> => {
  try {
    return await AsyncStorage.getItem(scope + LAST_WRITEBACK_TIME_KEY);
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(`[Storage] Failed to retrieve writeback time: ${message}`, 'ERROR');
    return null;
  }
};

export const saveLastWritebackTime = async (
  scope: string
): Promise<string | null> => {
  try {
    const timestamp = new Date().toISOString();
    await AsyncStorage.setItem(scope + LAST_WRITEBACK_TIME_KEY, timestamp);
    return timestamp;
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(`[Storage] Failed to save writeback time: ${message}`, 'ERROR');
    return null;
  }
};

export const HEALTH_WATER_SYNC_TOKEN_KEY = (
  platform: 'ios' | 'android',
  configId?: string | null
) =>
  configId
    ? `healthWaterSyncToken_${platform}_${configId}`
    : `healthWaterSyncToken_${platform}`;

export const loadHealthWaterSyncToken = async (
  platform: 'ios' | 'android',
  configId?: string | null
): Promise<string | null> => {
  const resolvedConfigId =
    configId !== undefined ? configId : await getActiveServerConfigId();
  if (resolvedConfigId) {
    const scoped = await AsyncStorage.getItem(
      HEALTH_WATER_SYNC_TOKEN_KEY(platform, resolvedConfigId)
    );
    // A legacy device-wide deletion token cannot establish this profile's history.
    if (scoped != null || resolvedConfigId.startsWith('wb:')) return scoped;
  }
  return await AsyncStorage.getItem(HEALTH_WATER_SYNC_TOKEN_KEY(platform));
};

export const saveHealthWaterSyncToken = async (
  platform: 'ios' | 'android',
  token: string,
  configId?: string | null
): Promise<void> => {
  try {
    const resolvedConfigId =
      configId !== undefined ? configId : await getActiveServerConfigId();
    await AsyncStorage.setItem(
      HEALTH_WATER_SYNC_TOKEN_KEY(platform, resolvedConfigId),
      token
    );
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(`[Storage] Failed to save water sync token: ${message}`, 'ERROR');
  }
};

export const clearHealthWaterSyncToken = async (
  platform: 'ios' | 'android',
  configId?: string | null
): Promise<void> => {
  try {
    const resolvedConfigId =
      configId !== undefined ? configId : await getActiveServerConfigId();
    if (resolvedConfigId) {
      await AsyncStorage.removeItem(
        HEALTH_WATER_SYNC_TOKEN_KEY(platform, resolvedConfigId)
      );
    }
    await AsyncStorage.removeItem(HEALTH_WATER_SYNC_TOKEN_KEY(platform));
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(`[Storage] Failed to clear water sync token: ${message}`, 'ERROR');
  }
};

export const saveBackgroundSyncEnabled = async (
  enabled: boolean
): Promise<void> => {
  try {
    await AsyncStorage.setItem(
      BACKGROUND_SYNC_ENABLED_KEY,
      JSON.stringify(enabled)
    );
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(
      `[Storage] Failed to save background sync enabled preference: ${message}`,
      'ERROR'
    );
  }
};

export const loadBackgroundSyncEnabled = async (): Promise<boolean> => {
  try {
    const value = await AsyncStorage.getItem(BACKGROUND_SYNC_ENABLED_KEY);
    if (value === null) return false;
    return JSON.parse(value) as boolean;
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(
      `[Storage] Failed to load background sync enabled preference: ${message}`,
      'ERROR'
    );
    return false;
  }
};

export const saveSyncOnOpenEnabled = async (
  enabled: boolean
): Promise<void> => {
  try {
    await AsyncStorage.setItem(
      SYNC_ON_OPEN_ENABLED_KEY,
      JSON.stringify(enabled)
    );
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(
      `[Storage] Failed to save sync on open preference: ${message}`,
      'ERROR'
    );
  }
};

export const loadSyncOnOpenEnabled = async (): Promise<boolean> => {
  try {
    const value = await AsyncStorage.getItem(SYNC_ON_OPEN_ENABLED_KEY);
    if (value === null) return false;
    return JSON.parse(value) as boolean;
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(
      `[Storage] Failed to load sync on open preference: ${message}`,
      'ERROR'
    );
    return false;
  }
};

export const savePendingHealthSyncCacheRefresh = async (): Promise<void> => {
  try {
    await AsyncStorage.setItem(PENDING_HEALTH_SYNC_CACHE_REFRESH_KEY, 'true');
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(
      `[Storage] Failed to save pending health sync cache refresh: ${message}`,
      'ERROR'
    );
  }
};

export const consumePendingHealthSyncCacheRefresh =
  async (): Promise<boolean> => {
    try {
      const value = await AsyncStorage.getItem(
        PENDING_HEALTH_SYNC_CACHE_REFRESH_KEY
      );
      if (value !== 'true') {
        return false;
      }

      await AsyncStorage.removeItem(PENDING_HEALTH_SYNC_CACHE_REFRESH_KEY);
      return true;
    } catch (error) {
      const message = getErrorMessage(error);
      addLog(
        `[Storage] Failed to consume pending health sync cache refresh: ${message}`,
        'ERROR'
      );
      return false;
    }
  };

const COLLAPSED_CATEGORIES_KEY = '@HealthMetrics:collapsedCategories';

export const saveCollapsedCategories = async (
  categories: string[]
): Promise<void> => {
  try {
    await AsyncStorage.setItem(
      COLLAPSED_CATEGORIES_KEY,
      JSON.stringify(categories)
    );
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(
      `[Storage] Failed to save collapsed categories: ${message}`,
      'ERROR'
    );
  }
};

export const loadCollapsedCategories = async (): Promise<string[]> => {
  try {
    const value = await AsyncStorage.getItem(COLLAPSED_CATEGORIES_KEY);
    if (value) {
      return JSON.parse(value);
    }
  } catch (error) {
    const message = getErrorMessage(error);
    addLog(
      `[Storage] Failed to load collapsed categories: ${message}`,
      'ERROR'
    );
  }
  // Default: all categories except Common are collapsed
  return CATEGORY_ORDER.filter((c) => c !== 'Common');
};

export const clearSessionToken = async (configId: string): Promise<void> => {
  await SecureStore.deleteItemAsync(sessionTokenSecureStoreKey(configId));
  activeServerConfigCache = undefined;
};

export const clearServerConfigCache = (): void => {
  activeServerConfigCache = undefined;
};
