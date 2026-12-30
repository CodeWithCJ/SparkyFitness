import {
  IMPORT_DESTINATION,
  IMPORT_UPGRADE,
} from '../../src/services/shared/importDestination';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import {
  saveServerConfig,
  getActiveServerConfig,
  getActiveServerConfigId,
  getAllServerConfigs,
  setActiveServerConfig,
  deleteServerConfig,
  versionWarningStorageKey,
  saveTimeRange,
  loadTimeRange,
  saveLastSyncedTime,
  loadLastSyncedTime,
  saveBackgroundSyncEnabled,
  loadBackgroundSyncEnabled,
  saveCollapsedCategories,
  loadCollapsedCategories,
  clearServerConfigCache,
  clearSessionToken,
  takeIdentityChangeServerConfigIds,
  setOnServerConfigsChanged,
  saveSessionToken,
  subscribeSessionTokenSaved,
  getSavedServerUrls,
  getSavedActiveServerConfigId,
  COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY,
  hasActiveServerConfigTransition,
  loadHealthWaterSyncToken,
  saveHealthWaterSyncToken,
  clearHealthWaterSyncToken,
  ServerConfig,
} from '../../src/services/storage';
import { CATEGORY_ORDER } from '../../src/HealthMetrics';

const { __clear: clearSecureStore } = SecureStore as any;

describe('storage', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    clearSecureStore();
    clearServerConfigCache();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('invalidates imports before an offline round trip and keeps device choices', async () => {
    await AsyncStorage.setItem('activeServerConfigId', 'a');
    await AsyncStorage.setItem(IMPORT_UPGRADE, 'claimed-by-a');
    await AsyncStorage.setItem(IMPORT_DESTINATION, 'wb:a:');
    await AsyncStorage.setItem('@HealthKit:syncWeightEnabled', 'true');
    await setActiveServerConfig('a');
    expect(await AsyncStorage.getItem(IMPORT_DESTINATION)).toBe('wb:a:');
    await setActiveServerConfig('b');
    await setActiveServerConfig('a');
    expect(await AsyncStorage.getItem(IMPORT_DESTINATION)).toBeNull();
    expect(await AsyncStorage.getItem(IMPORT_UPGRADE)).toBe('claimed-by-a');
    expect(await AsyncStorage.getItem('@HealthKit:syncWeightEnabled')).toBe(
      'true'
    );
  });

  describe('saveServerConfig', () => {
    const testConfig: ServerConfig = {
      id: 'test-id-1',
      url: 'https://example.com',
      apiKey: 'test-api-key',
    };

    test('saves new config to storage', async () => {
      await saveServerConfig(testConfig);

      const configs = await getAllServerConfigs();
      expect(configs).toEqual([testConfig]);
    });

    test('stores apiKey in SecureStore, not AsyncStorage', async () => {
      await saveServerConfig(testConfig);

      expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
        'apiKey_test-id-1',
        'test-api-key',
        expect.objectContaining({
          keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
        })
      );

      const raw = JSON.parse(
        (await AsyncStorage.getItem('serverConfigs')) || '[]'
      );
      expect(raw[0]).not.toHaveProperty('apiKey');
    });

    test('updates existing config with same ID', async () => {
      await saveServerConfig(testConfig);

      const updatedConfig = { ...testConfig, apiKey: 'new-key' };
      await saveServerConfig(updatedConfig);

      const configs = await getAllServerConfigs();
      expect(configs).toEqual([updatedConfig]);
      expect(configs).toHaveLength(1);
    });

    test('sets saved config as active automatically', async () => {
      await saveServerConfig(testConfig);

      const activeConfig = await getActiveServerConfig();
      expect(activeConfig).toEqual(testConfig);
    });

    test('recovers when AsyncStorage contains malformed JSON', async () => {
      await AsyncStorage.setItem('serverConfigs', 'not valid json');

      await saveServerConfig(testConfig);

      const configs = await getAllServerConfigs();
      expect(configs).toEqual([testConfig]);
    });

    test('saves sessionToken to SecureStore', async () => {
      const config: ServerConfig = {
        ...testConfig,
        authType: 'session',
        sessionToken: 'tok',
      };
      await saveServerConfig(config);

      expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
        'sessionToken_test-id-1',
        'tok',
        expect.objectContaining({
          keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
        })
      );
    });

    test('deletes sessionToken when empty string', async () => {
      const config: ServerConfig = {
        ...testConfig,
        sessionToken: '',
      };
      await saveServerConfig(config);

      expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(
        'sessionToken_test-id-1'
      );
    });

    test('does not touch sessionToken when undefined', async () => {
      await saveServerConfig(testConfig);

      const sessionCalls = (
        SecureStore.setItemAsync as jest.Mock
      ).mock.calls.filter((call: any[]) =>
        (call[0] as string).startsWith('sessionToken_')
      );
      const deleteCalls = (
        SecureStore.deleteItemAsync as jest.Mock
      ).mock.calls.filter((call: any[]) =>
        (call[0] as string).startsWith('sessionToken_')
      );
      expect(sessionCalls).toHaveLength(0);
      expect(deleteCalls).toHaveLength(0);
    });

    test('authType round-trips through save and get', async () => {
      const config: ServerConfig = {
        ...testConfig,
        authType: 'session',
        sessionToken: 'tok',
      };
      await saveServerConfig(config);

      const configs = await getAllServerConfigs();
      expect(configs[0].authType).toBe('session');
    });

    test('throws when setItem fails', async () => {
      jest
        .spyOn(AsyncStorage, 'setItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      await expect(saveServerConfig(testConfig)).rejects.toThrow(
        'Storage error'
      );
    });
  });

  describe('getActiveServerConfig', () => {
    const testConfig: ServerConfig = {
      id: 'active-id',
      url: 'https://example.com',
      apiKey: 'test-key',
    };

    test('returns null when no active config ID exists', async () => {
      const result = await getActiveServerConfig();

      expect(result).toBeNull();
    });

    test("returns null when active ID doesn't match any config", async () => {
      await saveServerConfig(testConfig);
      await setActiveServerConfig('nonexistent-id');

      const result = await getActiveServerConfig();

      expect(result).toBeNull();
    });

    test('returns matching config when active ID exists', async () => {
      await saveServerConfig(testConfig);

      const result = await getActiveServerConfig();

      expect(result).toEqual(testConfig);
    });

    test('throws on storage error', async () => {
      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      await expect(getActiveServerConfig()).rejects.toThrow('Storage error');
    });
  });

  describe('getAllServerConfigs', () => {
    test('returns empty array when no configs exist', async () => {
      const result = await getAllServerConfigs();

      expect(result).toEqual([]);
    });

    test('returns all saved configs', async () => {
      const config1: ServerConfig = {
        id: '1',
        url: 'https://a.com',
        apiKey: 'key1',
      };
      const config2: ServerConfig = {
        id: '2',
        url: 'https://b.com',
        apiKey: 'key2',
      };

      await saveServerConfig(config1);
      await saveServerConfig(config2);

      const result = await getAllServerConfigs();

      expect(result).toEqual([config1, config2]);
    });

    test('returns empty array when stored JSON is malformed', async () => {
      await AsyncStorage.setItem('serverConfigs', 'not valid json');

      const result = await getAllServerConfigs();

      expect(result).toEqual([]);
    });

    test("returns empty array on storage error (doesn't throw)", async () => {
      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      const result = await getAllServerConfigs();

      expect(result).toEqual([]);
    });

    test('migrates legacy apiKey from AsyncStorage to SecureStore', async () => {
      // Simulate legacy data: apiKey stored inline in AsyncStorage
      const legacy = [
        { id: 'legacy-1', url: 'https://old.com', apiKey: 'old-key' },
      ];
      await AsyncStorage.setItem('serverConfigs', JSON.stringify(legacy));

      const configs = await getAllServerConfigs();

      // Key is returned to caller
      expect(configs).toEqual([
        { id: 'legacy-1', url: 'https://old.com', apiKey: 'old-key' },
      ]);

      // Key was written to SecureStore
      expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
        'apiKey_legacy-1',
        'old-key',
        expect.objectContaining({
          keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
        })
      );

      // AsyncStorage was cleaned up (apiKey stripped)
      const raw = JSON.parse(
        (await AsyncStorage.getItem('serverConfigs')) || '[]'
      );
      expect(raw[0]).not.toHaveProperty('apiKey');
    });

    test('SecureStore takes precedence over stale AsyncStorage apiKey and cleans it up', async () => {
      // SecureStore has the current key
      await SecureStore.setItemAsync('apiKey_cfg-1', 'secure-key');
      // AsyncStorage has a stale key
      const stale = [
        { id: 'cfg-1', url: 'https://x.com', apiKey: 'stale-key' },
      ];
      await AsyncStorage.setItem('serverConfigs', JSON.stringify(stale));

      const configs = await getAllServerConfigs();

      expect(configs[0].apiKey).toBe('secure-key');

      // Stale plaintext key should be stripped from AsyncStorage
      const raw = JSON.parse(
        (await AsyncStorage.getItem('serverConfigs')) || '[]'
      );
      expect(raw[0]).not.toHaveProperty('apiKey');
    });

    test('returns sessionToken when present in SecureStore', async () => {
      const config: ServerConfig = {
        id: 'st-1',
        url: 'https://a.com',
        apiKey: 'k1',
        authType: 'session',
        sessionToken: 'my-session-tok',
      };
      await saveServerConfig(config);
      clearServerConfigCache();

      const configs = await getAllServerConfigs();
      expect(configs[0].sessionToken).toBe('my-session-tok');
    });

    test('omits sessionToken when absent from SecureStore', async () => {
      const config: ServerConfig = {
        id: 'st-2',
        url: 'https://b.com',
        apiKey: 'k2',
      };
      await saveServerConfig(config);
      clearServerConfigCache();

      const configs = await getAllServerConfigs();
      expect(configs[0]).not.toHaveProperty('sessionToken');
    });

    test('returns empty apiKey when key is in neither store', async () => {
      const noKey = [{ id: 'no-key', url: 'https://x.com' }];
      await AsyncStorage.setItem('serverConfigs', JSON.stringify(noKey));

      const configs = await getAllServerConfigs();

      expect(configs[0].apiKey).toBe('');
    });
  });

  describe('saveSessionToken', () => {
    test('tells listeners once the new token is stored', async () => {
      const listener = jest.fn(async () => {
        const stored = await SecureStore.getItemAsync('sessionToken_cfg-1');
        expect(stored).toBe('new-token');
      });
      const unsubscribe = subscribeSessionTokenSaved(listener);
      await saveSessionToken('cfg-1', 'new-token');
      expect(listener).toHaveBeenCalledTimes(1);
      await listener.mock.results[0].value;
      unsubscribe();
      await saveSessionToken('cfg-1', 'newer-token');
      expect(listener).toHaveBeenCalledTimes(1);
    });

    test('does not tell listeners when the write fails', async () => {
      (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(
        new Error('keychain locked')
      );
      const listener = jest.fn();
      const unsubscribe = subscribeSessionTokenSaved(listener);
      await expect(saveSessionToken('cfg-1', 'new-token')).rejects.toThrow(
        'keychain locked'
      );
      expect(listener).not.toHaveBeenCalled();
      unsubscribe();
    });

    test('a failing listener neither fails the save nor stops the others', async () => {
      const failing = jest.fn(() => {
        throw new Error('listener broke');
      });
      const other = jest.fn();
      const unsubscribeFailing = subscribeSessionTokenSaved(failing);
      const unsubscribeOther = subscribeSessionTokenSaved(other);
      await expect(
        saveSessionToken('cfg-1', 'new-token')
      ).resolves.toBeUndefined();
      expect(failing).toHaveBeenCalledTimes(1);
      expect(other).toHaveBeenCalledTimes(1);
      unsubscribeFailing();
      unsubscribeOther();
    });
  });

  describe('setActiveServerConfig', () => {
    test('saves config ID to storage', async () => {
      const config: ServerConfig = {
        id: 'my-config-id',
        url: 'https://a.com',
        apiKey: 'k1',
      };
      await saveServerConfig(config);

      await setActiveServerConfig('my-config-id');

      const activeConfig = await getActiveServerConfig();
      expect(activeConfig).toEqual(config);
    });

    test('throws on storage error', async () => {
      jest
        .spyOn(AsyncStorage, 'setItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      await expect(setActiveServerConfig('id')).rejects.toThrow(
        'Storage error'
      );
    });
  });

  describe('takeIdentityChangeServerConfigIds', () => {
    beforeEach(async () => {
      // Module state: drain what earlier tests left behind.
      await takeIdentityChangeServerConfigIds();
    });

    test('returns the configs switched away from and the active one, once', async () => {
      await setActiveServerConfig('config-a');
      await setActiveServerConfig('config-b');
      await setActiveServerConfig('config-c');

      expect((await takeIdentityChangeServerConfigIds()).sort()).toEqual([
        'config-a',
        'config-b',
        'config-c',
      ]);
      expect(await takeIdentityChangeServerConfigIds()).toEqual(['config-c']);
    });

    test('returns the active config when signing in again keeps its id', async () => {
      await setActiveServerConfig('config-a');
      await takeIdentityChangeServerConfigIds();
      await setActiveServerConfig('config-a');

      expect(await takeIdentityChangeServerConfigIds()).toEqual(['config-a']);
    });

    test('remembers the active config when deleting it clears the active id', async () => {
      const config: ServerConfig = {
        id: 'config-a',
        url: 'https://a.com',
        apiKey: 'k1',
      };
      await saveServerConfig(config);
      await setActiveServerConfig('config-a');
      await takeIdentityChangeServerConfigIds();

      await deleteServerConfig('config-a');

      expect(await takeIdentityChangeServerConfigIds()).toEqual(['config-a']);
    });

    test('keeps the outgoing configs when reading the active one fails', async () => {
      await setActiveServerConfig('config-a');
      await setActiveServerConfig('config-b');
      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('disk'));

      await expect(takeIdentityChangeServerConfigIds()).rejects.toThrow('disk');
      expect((await takeIdentityChangeServerConfigIds()).sort()).toEqual([
        'config-a',
        'config-b',
      ]);
    });
  });

  describe('deleteServerConfig', () => {
    const config1: ServerConfig = {
      id: 'id-1',
      url: 'https://a.com',
      apiKey: 'k1',
    };
    const config2: ServerConfig = {
      id: 'id-2',
      url: 'https://b.com',
      apiKey: 'k2',
    };

    test('removes config from storage', async () => {
      await saveServerConfig(config1);
      await saveServerConfig(config2);

      await deleteServerConfig('id-1');

      const configs = await getAllServerConfigs();
      expect(configs).toEqual([config2]);
    });

    test('clears only the deleted server’s version warning dismissal', async () => {
      for (const config of [config1, config2]) {
        await saveServerConfig(config);
        await AsyncStorage.setItem(
          versionWarningStorageKey(config.id),
          config.url
        );
      }

      await deleteServerConfig(config1.id);

      expect(
        await AsyncStorage.getItem(versionWarningStorageKey(config1.id))
      ).toBeNull();
      expect(
        await AsyncStorage.getItem(versionWarningStorageKey(config2.id))
      ).toBe(config2.url);
    });

    test('removes apiKey from SecureStore', async () => {
      await saveServerConfig(config1);

      await deleteServerConfig('id-1');

      expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('apiKey_id-1');
    });

    test('removes sessionToken from SecureStore', async () => {
      await saveServerConfig(config1);

      await deleteServerConfig('id-1');

      expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(
        'sessionToken_id-1'
      );
    });

    test('clears active config when deleted config was active', async () => {
      await saveServerConfig(config1);
      await saveServerConfig(config2);
      await setActiveServerConfig('id-1');

      await deleteServerConfig('id-1');

      const activeConfig = await getActiveServerConfig();
      expect(activeConfig).toBeNull();
    });

    test('preserves active config when deleted config was not active', async () => {
      await saveServerConfig(config1);
      await saveServerConfig(config2);
      await setActiveServerConfig('id-2');

      await deleteServerConfig('id-1');

      const activeConfig = await getActiveServerConfig();
      expect(activeConfig).toEqual(config2);
    });

    test('throws when setItem fails', async () => {
      await saveServerConfig(config1);
      await saveServerConfig(config2);

      jest
        .spyOn(AsyncStorage, 'setItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      await expect(deleteServerConfig('id-1')).rejects.toThrow('Storage error');
    });
  });

  describe('saveTimeRange', () => {
    test('saves time range value to storage', async () => {
      await saveTimeRange('7d');

      const result = await loadTimeRange();
      expect(result).toBe('7d');
    });

    test('throws on storage error', async () => {
      jest
        .spyOn(AsyncStorage, 'setItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      await expect(saveTimeRange('24h')).rejects.toThrow('Storage error');
    });
  });

  describe('loadTimeRange', () => {
    test('returns saved time range', async () => {
      await saveTimeRange('30d');

      const result = await loadTimeRange();

      expect(result).toBe('30d');
    });

    test('round-trips 180d', async () => {
      await saveTimeRange('180d');

      const result = await loadTimeRange();

      expect(result).toBe('180d');
    });

    test('round-trips 365d', async () => {
      await saveTimeRange('365d');

      const result = await loadTimeRange();

      expect(result).toBe('365d');
    });

    test('returns null when no value exists', async () => {
      const result = await loadTimeRange();

      expect(result).toBeNull();
    });

    test("returns null on storage error (doesn't throw)", async () => {
      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      const result = await loadTimeRange();

      expect(result).toBeNull();
    });
  });

  describe('saveLastSyncedTime', () => {
    test('saves current ISO timestamp', async () => {
      const mockDate = new Date('2024-06-15T12:30:00.000Z');
      jest.spyOn(global, 'Date').mockImplementation(() => mockDate);

      await saveLastSyncedTime('wb:one:');

      jest.restoreAllMocks();
      const result = await loadLastSyncedTime('wb:one:');
      expect(result).toBe('2024-06-15T12:30:00.000Z');
    });

    test('returns the saved timestamp', async () => {
      const mockDate = new Date('2024-06-15T12:30:00.000Z');
      jest.spyOn(global, 'Date').mockImplementation(() => mockDate);

      const result = await saveLastSyncedTime('wb:one:');

      expect(result).toBe('2024-06-15T12:30:00.000Z');
    });

    test("returns null on storage error (doesn't throw)", async () => {
      jest
        .spyOn(AsyncStorage, 'setItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      const result = await saveLastSyncedTime('wb:one:');

      expect(result).toBeNull();
    });
  });

  describe('loadLastSyncedTime', () => {
    test('does not inherit a different profile or legacy cursor', async () => {
      await AsyncStorage.setItem('lastSyncedTime', new Date().toISOString());
      await saveLastSyncedTime('wb:one:');
      expect(await loadLastSyncedTime('wb:two:')).toBeNull();
      await AsyncStorage.setItem('healthWaterSyncToken_ios', 'legacy');
      expect(await loadHealthWaterSyncToken('ios', 'wb:two:')).toBeNull();
    });
    test('returns saved timestamp', async () => {
      const mockDate = new Date('2024-06-15T12:30:00.000Z');
      jest.spyOn(global, 'Date').mockImplementation(() => mockDate);
      await saveLastSyncedTime('wb:one:');
      jest.restoreAllMocks();

      const result = await loadLastSyncedTime('wb:one:');

      expect(result).toBe('2024-06-15T12:30:00.000Z');
    });

    test('returns null when no value exists', async () => {
      const result = await loadLastSyncedTime('wb:one:');

      expect(result).toBeNull();
    });

    test("returns undefined on storage error (doesn't throw)", async () => {
      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      const result = await loadLastSyncedTime('wb:one:');

      expect(result).toBeUndefined();
    });
  });

  describe('saveBackgroundSyncEnabled', () => {
    test('saves true', async () => {
      await saveBackgroundSyncEnabled(true);

      const result = await loadBackgroundSyncEnabled();
      expect(result).toBe(true);
    });

    test('saves false', async () => {
      await saveBackgroundSyncEnabled(false);

      const result = await loadBackgroundSyncEnabled();
      expect(result).toBe(false);
    });

    test("doesn't throw on storage error", async () => {
      jest
        .spyOn(AsyncStorage, 'setItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      await expect(saveBackgroundSyncEnabled(true)).resolves.toBeUndefined();
    });
  });

  describe('loadBackgroundSyncEnabled', () => {
    test('defaults to false when no value stored', async () => {
      const result = await loadBackgroundSyncEnabled();

      expect(result).toBe(false);
    });

    test("defaults to false on storage error (doesn't throw)", async () => {
      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      const result = await loadBackgroundSyncEnabled();

      expect(result).toBe(false);
    });
  });

  describe('saveCollapsedCategories', () => {
    test('saves and loads categories', async () => {
      const categories = ['Activity', 'Vitals'];
      await saveCollapsedCategories(categories);

      const result = await loadCollapsedCategories();
      expect(result).toEqual(categories);
    });

    test('saves an empty array', async () => {
      await saveCollapsedCategories([]);

      const result = await loadCollapsedCategories();
      expect(result).toEqual([]);
    });

    test("doesn't throw on storage error", async () => {
      jest
        .spyOn(AsyncStorage, 'setItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      await expect(
        saveCollapsedCategories(['Activity'])
      ).resolves.toBeUndefined();
    });
  });

  describe('loadCollapsedCategories', () => {
    test('returns all categories except Common when nothing stored', async () => {
      const result = await loadCollapsedCategories();

      expect(result).toEqual(CATEGORY_ORDER.filter((c) => c !== 'Common'));
      expect(result).not.toContain('Common');
    });

    test('returns default categories on storage error', async () => {
      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('Storage error'));

      const result = await loadCollapsedCategories();

      expect(result).toEqual(CATEGORY_ORDER.filter((c) => c !== 'Common'));
    });
  });

  describe('clearSessionToken', () => {
    test('deletes session token from SecureStore', async () => {
      await clearSessionToken('cfg-1');

      expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(
        'sessionToken_cfg-1'
      );
    });

    test('invalidates active config cache', async () => {
      const config: ServerConfig = {
        id: 'cache-test',
        url: 'https://a.com',
        apiKey: 'k',
      };
      await saveServerConfig(config);

      // Prime the cache
      await getActiveServerConfig();
      const callsBefore = (AsyncStorage.getItem as jest.Mock).mock.calls.length;

      await clearSessionToken('cache-test');

      // Next call should hit storage again (cache was invalidated)
      await getActiveServerConfig();
      expect(
        (AsyncStorage.getItem as jest.Mock).mock.calls.length
      ).toBeGreaterThan(callsBefore);
    });
  });

  describe('getActiveServerConfig cache', () => {
    const configA: ServerConfig = {
      id: 'a',
      url: 'https://a.com',
      apiKey: 'key-a',
    };
    const configB: ServerConfig = {
      id: 'b',
      url: 'https://b.com',
      apiKey: 'key-b',
    };

    test('does not cache a lookup begun mid-switch that finishes after activation', async () => {
      await saveServerConfig(configA);
      await saveServerConfig(configB);
      await setActiveServerConfig(configA.id);
      clearServerConfigCache();
      let release!: (s: string) => void;
      const gate = new Promise<string>((resolve) => {
        release = resolve;
      });
      jest.mocked(SecureStore.getItemAsync).mockReturnValueOnce(gate);
      const switching = setActiveServerConfig(configB.id);
      expect(hasActiveServerConfigTransition()).toBe(true);
      const overlapping = getActiveServerConfig();
      await switching;
      expect(await AsyncStorage.getItem('activeServerConfigId')).toBe(
        configB.id
      );
      release('key-a');
      expect((await overlapping)?.id).toBe(configA.id);

      expect([
        await getActiveServerConfigId(),
        (await getActiveServerConfig())?.id,
      ]).toEqual(['b', 'b']);
    });
    test('returns cached value without hitting storage again', async () => {
      await saveServerConfig(configA);

      await getActiveServerConfig();
      const callsBefore = (AsyncStorage.getItem as jest.Mock).mock.calls.length;
      const result = await getActiveServerConfig();

      expect(result).toEqual(configA);
      expect((AsyncStorage.getItem as jest.Mock).mock.calls.length).toBe(
        callsBefore
      );
    });

    test('caches null when no active config', async () => {
      await getActiveServerConfig();
      const callsBefore = (AsyncStorage.getItem as jest.Mock).mock.calls.length;
      const result = await getActiveServerConfig();

      expect(result).toBeNull();
      expect((AsyncStorage.getItem as jest.Mock).mock.calls.length).toBe(
        callsBefore
      );
    });

    test('saveServerConfig invalidates cache', async () => {
      await saveServerConfig(configA);
      await getActiveServerConfig();

      await saveServerConfig(configB);
      const result = await getActiveServerConfig();

      expect(result).toEqual(configB);
    });

    test('setActiveServerConfig invalidates cache', async () => {
      await saveServerConfig(configA);
      await saveServerConfig(configB);
      await setActiveServerConfig(configA.id);
      await getActiveServerConfig();

      await setActiveServerConfig(configB.id);
      const result = await getActiveServerConfig();

      expect(result).toEqual(configB);
    });

    test('deleteServerConfig invalidates cache', async () => {
      await saveServerConfig(configA);
      await getActiveServerConfig();

      await deleteServerConfig(configA.id);
      const result = await getActiveServerConfig();

      expect(result).toBeNull();
    });

    test('clearServerConfigCache forces fresh read', async () => {
      await saveServerConfig(configA);
      await getActiveServerConfig();

      clearServerConfigCache();
      const callsBefore = (AsyncStorage.getItem as jest.Mock).mock.calls.length;
      await getActiveServerConfig();

      expect(
        (AsyncStorage.getItem as jest.Mock).mock.calls.length
      ).toBeGreaterThan(callsBefore);
    });

    test('does not cache on error', async () => {
      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('Storage error'));
      await expect(getActiveServerConfig()).rejects.toThrow('Storage error');

      jest.restoreAllMocks();
      jest.spyOn(console, 'error').mockImplementation(() => {});
      await saveServerConfig(configA);
      const result = await getActiveServerConfig();

      expect(result).toEqual(configA);
    });

    test('does not cache null when getAllServerConfigs silently fails', async () => {
      // Save a config so there is an active ID
      await saveServerConfig(configA);
      clearServerConfigCache();

      // Make getAllServerConfigs fail silently (it swallows errors and returns [])
      const original = AsyncStorage.getItem as jest.Mock;
      const originalImpl = original.getMockImplementation();
      original.mockImplementation(async (key: string) => {
        // Return active ID normally, but fail on serverConfigs read
        if (key === 'activeServerConfigId') return 'a';
        if (key === 'serverConfigs') throw new Error('Transient failure');
        return originalImpl ? originalImpl(key) : null;
      });

      // Should return null (config not found) but NOT cache it
      const result = await getActiveServerConfig();
      expect(result).toBeNull();

      // Restore storage, next call should retry and find the config
      original.mockImplementation(originalImpl);
      const retryResult = await getActiveServerConfig();
      expect(retryResult).toEqual(configA);
    });
  });

  describe('getSavedServerUrls', () => {
    test('lists the URL of every saved server', async () => {
      await saveServerConfig({
        id: 'u1',
        url: 'https://a.example',
        apiKey: 'k',
      });
      await saveServerConfig({
        id: 'u2',
        url: 'https://b.example',
        apiKey: 'k',
      });

      expect(await getSavedServerUrls()).toEqual([
        'https://a.example',
        'https://b.example',
      ]);
    });

    test('is empty when nothing is saved or the data is damaged', async () => {
      expect(await getSavedServerUrls()).toEqual([]);
      await AsyncStorage.setItem('serverConfigs', '{not json');
      expect(await getSavedServerUrls()).toEqual([]);
    });

    test('rejects when storage cannot be read, unlike getAllServerConfigs', async () => {
      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('storage down'));
      await expect(getSavedServerUrls()).rejects.toThrow('storage down');

      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('storage down'));
      await expect(getAllServerConfigs()).resolves.toEqual([]);
    });
  });

  describe('getSavedActiveServerConfigId', () => {
    test('names the active saved server, without its keychain entry', async () => {
      await saveServerConfig({
        id: 'u1',
        url: 'https://a.example',
        apiKey: 'k',
      });
      clearServerConfigCache();
      const keychain = jest
        .spyOn(SecureStore, 'getItemAsync')
        .mockRejectedValue(new Error('keychain locked'));

      try {
        expect(await getActiveServerConfig()).toBeNull();
        expect(await getSavedActiveServerConfigId()).toBe('u1');
      } finally {
        keychain.mockRestore();
      }
    });

    test('is null when no server is active', async () => {
      expect(await getSavedActiveServerConfigId()).toBeNull();
    });

    test('is null when the stored id names a server no longer saved', async () => {
      await saveServerConfig({
        id: 'gone',
        url: 'https://a.example',
        apiKey: 'k',
      });
      // A delete cut short: the list was written, the active id was not
      // cleared.
      await AsyncStorage.setItem('serverConfigs', '[]');
      clearServerConfigCache();

      expect(await getSavedActiveServerConfigId()).toBeNull();
    });

    test('rejects when storage cannot be read', async () => {
      await saveServerConfig({
        id: 'u1',
        url: 'https://a.example',
        apiKey: 'k',
      });
      clearServerConfigCache();
      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('storage down'));

      await expect(getSavedActiveServerConfigId()).rejects.toThrow(
        'storage down'
      );
    });
  });

  describe('the saved-servers listener when later steps fail', () => {
    const config: ServerConfig = {
      id: 'late-1',
      url: 'https://fit.example.com',
      apiKey: 'key',
    };

    afterEach(() => setOnServerConfigsChanged(null));

    test('a delete still notifies when the credential clean-up fails', async () => {
      await saveServerConfig(config);
      const onChanged = jest.fn();
      setOnServerConfigsChanged(onChanged);
      jest
        .spyOn(SecureStore, 'deleteItemAsync')
        .mockRejectedValueOnce(new Error('keychain locked'));

      await expect(deleteServerConfig(config.id)).rejects.toThrow(
        'keychain locked'
      );

      // The server is off the saved list, so it must stop being an allowed host.
      expect(onChanged).toHaveBeenCalledTimes(1);
    });

    test('a save still notifies when making it the active server fails', async () => {
      const onChanged = jest.fn();
      setOnServerConfigsChanged(onChanged);
      // Target the active-server write regardless of preceding migration markers.
      const setItem = jest.mocked(AsyncStorage.setItem);
      const original = setItem.getMockImplementation()!;
      setItem.mockImplementation((key, value) =>
        key === 'activeServerConfigId'
          ? Promise.reject(new Error('disk full'))
          : original(key, value)
      );
      try {
        await expect(saveServerConfig(config)).rejects.toThrow('disk full');
      } finally {
        setItem.mockImplementation(original);
      }
      expect(onChanged).toHaveBeenCalledTimes(1);
    });

    test('marks coach notification cleanup pending before persisting credentials or active server changes', async () => {
      await AsyncStorage.setItem(IMPORT_UPGRADE, 'done');
      jest
        .spyOn(AsyncStorage, 'setItem')
        .mockRejectedValueOnce(new Error('disk full'));
      await expect(saveServerConfig(config)).rejects.toThrow('disk full');
      expect(SecureStore.setItemAsync).not.toHaveBeenCalled();

      await saveServerConfig(config);
      expect(
        await AsyncStorage.getItem(COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY)
      ).toBe('1');

      await AsyncStorage.removeItem(COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY);
      await setActiveServerConfig('other-server');
      expect(
        await AsyncStorage.getItem(COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY)
      ).toBe('1');

      await saveServerConfig(config);
      await AsyncStorage.removeItem(COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY);
      await deleteServerConfig(config.id);
      expect(
        await AsyncStorage.getItem(COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY)
      ).toBe('1');
    });

    test('reports hasActiveServerConfigTransition while saveServerConfig or setActiveServerConfig is in flight', async () => {
      expect(hasActiveServerConfigTransition()).toBe(false);
      let releaseCredentialWrite!: () => void;
      jest.spyOn(SecureStore, 'setItemAsync').mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseCredentialWrite = resolve;
          })
      );

      const savePromise = saveServerConfig(config);
      await new Promise((resolve) => setImmediate(resolve));
      expect(hasActiveServerConfigTransition()).toBe(true);
      expect(
        await AsyncStorage.getItem(COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY)
      ).toBe('1');

      releaseCredentialWrite();
      await savePromise;
      expect(hasActiveServerConfigTransition()).toBe(false);
    });
  });

  describe('setOnServerConfigsChanged', () => {
    const config: ServerConfig = {
      id: 'changed-1',
      url: 'https://fit.example.com',
      apiKey: 'key',
    };

    afterEach(() => setOnServerConfigsChanged(null));

    test('runs after a save and after a delete', async () => {
      const onChanged = jest.fn();
      setOnServerConfigsChanged(onChanged);

      await saveServerConfig(config);
      expect(onChanged).toHaveBeenCalledTimes(1);

      await deleteServerConfig(config.id);
      expect(onChanged).toHaveBeenCalledTimes(2);
    });

    test('a failing listener does not fail the save', async () => {
      setOnServerConfigsChanged(() => {
        throw new Error('listener');
      });

      await expect(saveServerConfig(config)).resolves.toBeUndefined();
      expect(await getAllServerConfigs()).toHaveLength(1);
    });
  });

  describe('healthWaterSyncToken', () => {
    test('saves, loads, and clears token for iOS and Android independently', async () => {
      expect(await loadHealthWaterSyncToken('ios')).toBeNull();
      expect(await loadHealthWaterSyncToken('android')).toBeNull();

      await saveHealthWaterSyncToken('ios', 'ios-anchor-123');
      await saveHealthWaterSyncToken('android', 'android-token-456');

      expect(await loadHealthWaterSyncToken('ios')).toBe('ios-anchor-123');
      expect(await loadHealthWaterSyncToken('android')).toBe(
        'android-token-456'
      );

      await clearHealthWaterSyncToken('ios');
      expect(await loadHealthWaterSyncToken('ios')).toBeNull();
      expect(await loadHealthWaterSyncToken('android')).toBe(
        'android-token-456'
      );

      await clearHealthWaterSyncToken('android');
      expect(await loadHealthWaterSyncToken('android')).toBeNull();
    });

    test('scopes token by server configuration ID', async () => {
      await saveHealthWaterSyncToken('android', 'server-1-token', 'server-1');
      await saveHealthWaterSyncToken('android', 'server-2-token', 'server-2');

      expect(await loadHealthWaterSyncToken('android', 'server-1')).toBe(
        'server-1-token'
      );
      expect(await loadHealthWaterSyncToken('android', 'server-2')).toBe(
        'server-2-token'
      );

      await clearHealthWaterSyncToken('android', 'server-1');
      expect(await loadHealthWaterSyncToken('android', 'server-1')).toBeNull();
      expect(await loadHealthWaterSyncToken('android', 'server-2')).toBe(
        'server-2-token'
      );
    });

    test('propagates storage errors instead of silently returning null', async () => {
      jest
        .spyOn(AsyncStorage, 'getItem')
        .mockRejectedValueOnce(new Error('Storage failure'));

      await expect(loadHealthWaterSyncToken('android')).rejects.toThrow(
        'Storage failure'
      );
    });
  });
});
