import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiFetch } from '../../../src/services/api/apiClient';
import {
  clearServerConfigCache,
  saveServerConfig,
  setActiveServerConfig,
  type ServerConfig,
} from '../../../src/services/storage';
import {
  IMPORT_DESTINATION,
  IMPORT_UPGRADE,
  importDecision,
} from '../../../src/services/shared/importDestination';
import {
  healthImportAccount,
  writebackAccount,
} from '../../../src/services/shared/writebackAccount';
import { loadHealthPreference } from '../../../src/services/healthconnect/preferences';

jest.mock('../../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
  normalizeUrl: jest.requireActual('../../../src/utils/serverUrl').normalizeUrl,
}));

const connection: ServerConfig = {
  id: 'home',
  url: 'https://home.example',
  apiKey: '',
  authType: 'session',
  sessionToken: 'expired',
};
const renewed = { ...connection, sessionToken: 'replacement' };
const profile = jest.mocked(apiFetch);
const metric = 'syncWeightEnabled';

async function remember(allow = true) {
  const owner = (await healthImportAccount())!;
  const scope = owner.importKey('');
  await AsyncStorage.setItem(
    IMPORT_DESTINATION,
    allow ? scope : 'off:' + scope
  );
  return owner;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  clearServerConfigCache();
  profile.mockReset().mockResolvedValue({ id: 'alice' });
  await saveServerConfig(connection);
  await AsyncStorage.setItem('@HealthConnect:' + metric, 'true');
});

it.each([true, false])(
  'restores the same profile’s decision after signing in again (allow=%s)',
  async (allow) => {
    const previous = await remember(allow);
    const scope = previous.importKey('');
    await saveServerConfig(renewed);
    expect(previous.current()).toBe(false);
    expect(await importDecision(scope)).toBe('pending');
    expect(
      await loadHealthPreference(previous.importKey(metric), 'permission')
    ).toBeNull();
    expect(profile).toHaveBeenCalledTimes(1);

    // A fresh startup must prove the account with the replacement credentials.
    clearServerConfigCache();
    const current = (await healthImportAccount())!;
    expect(profile).toHaveBeenLastCalledWith(
      expect.objectContaining({
        serverConfig: expect.objectContaining({ sessionToken: 'replacement' }),
      })
    );
    expect(current.importKey('')).toBe(scope);
    expect(await importDecision(scope)).toBe(allow ? 'allowed' : 'declined');
    expect(
      await loadHealthPreference(current.importKey(metric), 'permission')
    ).toBe(allow ? true : null);
  }
);

it('keeps a proxy edit paused while offline and accepts the same verified profile and normalized address', async () => {
  const previous = await remember();
  await saveServerConfig({
    ...connection,
    url: connection.url + '/',
    proxyHeaders: [{ name: 'X-Proxy', value: 'new' }],
  });
  profile.mockRejectedValueOnce(new Error('offline'));
  expect(await writebackAccount()).toBeNull();
  expect(await importDecision(previous.importKey(''))).toBe('pending');
  const current = (await writebackAccount())!;
  expect(await importDecision(current.importKey(''))).toBe('allowed');
});

it('discards the old decision if the replacement credentials identify another profile', async () => {
  const previous = await remember();
  await saveServerConfig(renewed);
  profile.mockResolvedValueOnce({ id: 'bob' });
  const next = (await healthImportAccount())!;
  expect(await importDecision(next.importKey(''))).toBe('pending');
  expect(await importDecision(previous.importKey(''))).toBe('pending');
  await saveServerConfig(connection);
  const back = (await healthImportAccount())!;
  expect(await importDecision(back.importKey(''))).toBe('pending');
});

it.each([
  ['credentials', renewed],
  ['server address', { ...connection, url: 'https://other.example' }],
  ['another saved connection', { ...connection, id: 'other' }],
] as const)(
  'never revives approval after an offline round trip through %s',
  async (_, other) => {
    await remember();
    await saveServerConfig(other);
    await saveServerConfig(connection);
    const back = (await healthImportAccount())!;
    expect(await importDecision(back.importKey(''))).toBe('pending');
  }
);

it('requires a fresh decision on an explicit connection switch even if both resolve to the same profile and address', async () => {
  const previous = await remember();
  await saveServerConfig({ ...connection, id: 'other' });
  const next = (await healthImportAccount())!;
  expect(next.importKey('')).toBe(previous.importKey(''));
  expect(await importDecision(next.importKey(''))).toBe('pending');
});

it('does not restore consent when two credential saves overlap', async () => {
  await remember();
  await Promise.all([saveServerConfig(renewed), saveServerConfig(connection)]);
  const current = (await healthImportAccount())!;
  expect(await importDecision(current.importKey(''))).toBe('pending');
});

it('discards a suspended decision when switching connections before the profile lookup returns', async () => {
  await remember();
  await saveServerConfig(renewed);
  profile.mockImplementationOnce(async () => {
    await setActiveServerConfig('other');
    await setActiveServerConfig(connection.id);
    return { id: 'alice' };
  });
  expect(await healthImportAccount()).toBeNull();
  const back = (await healthImportAccount())!;
  expect(await importDecision(back.importKey(''))).toBe('pending');
});

it('still retires unclaimed upgrade progress on a credential replacement', async () => {
  await AsyncStorage.removeItem(IMPORT_UPGRADE);
  await saveServerConfig(renewed);
  expect(await AsyncStorage.getItem(IMPORT_UPGRADE)).toBe('done');
});
