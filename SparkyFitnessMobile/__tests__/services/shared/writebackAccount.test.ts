import {
  IMPORT_DESTINATION,
  forgetImportDestination,
} from '../../../src/services/shared/importDestination';
import { Platform } from 'react-native';
import { HEALTH_METRICS } from '../../../src/HealthMetrics';
import * as android from '../../../src/services/healthconnect/preferences';
import * as ios from '../../../src/services/healthkit/preferences';
import { filterConsentedMetrics } from '../../../src/services/shared/importConsent';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiFetch } from '../../../src/services/api/apiClient';
import {
  enqueueWriteback,
  healthImportAccount,
  resetEmptyBodyDays,
  writebackAccount,
  removeTracked,
} from '../../../src/services/shared/writebackAccount';

let mockGeneration = 1;
let mockConfig = 1;
let mockServer = 'one';
jest.mock('../../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
  normalizeUrl: (url: string) => url,
}));
jest.mock('../../../src/services/storage', () => ({
  getActiveServerConfig: async () => ({
    id: String(mockConfig),
    url: mockServer,
    apiKey: 'test-key',
  }),
  serverConfigGeneration: () => mockConfig,
  hasActiveServerConfigTransition: () => false,
}));
jest.mock('../../../src/offline/accountGeneration', () => ({
  accountGeneration: () => mockGeneration,
}));
const profile = apiFetch as jest.Mock;
beforeEach(async () => {
  await AsyncStorage.clear();
  profile.mockReset().mockResolvedValue({ id: 'one' });
  mockServer = 'one';
});

it('keeps exports with their profile across server address changes', async () => {
  const a = await writebackAccount();
  profile.mockResolvedValue({ id: 'two' });
  const b = await writebackAccount();
  mockConfig++;
  mockServer = 'two';
  const c = await writebackAccount();
  for (const name of [
    'writebackWeightEnabled',
    'lastWritebackTime',
    'writebackBodyWeightIds:2026-06-01',
  ]) {
    expect(a!.key(name)).not.toBe(b!.key(name));
    expect(c!.key(name)).toBe(b!.key(name));
  }
  expect(b!.current()).toBe(false);
  const key = '@HealthKit:' + b!.key('writebackBodyWeightUuids:2026-06-01');
  await AsyncStorage.setItem(key, JSON.stringify(['original']));
  const remove = jest.fn().mockResolvedValue(true);
  await removeTracked(c!, '@HealthKit', null, remove);
  expect(remove).toHaveBeenCalledWith('BodyWeightUuids', ['original']);
});

it('finds the same records when a server configuration is re-created', async () => {
  const original = await writebackAccount();
  mockConfig++;
  const restored = await writebackAccount();
  expect(original!.current()).toBe(false);
  expect(restored!.key('weight')).toBe(original!.key('weight'));
});

it('does not touch unowned keys or another account during full removal', async () => {
  const a = await writebackAccount();
  profile.mockResolvedValue({ id: 'two' });
  const b = await writebackAccount();
  const key = 'writebackBodyWeightIds:2026-06-01';
  for (const name of [a!.key(key), b!.key(key), key])
    await AsyncStorage.setItem('@HealthKit:' + name, '["owned"]');
  const remove = jest.fn().mockResolvedValue(true);
  expect(await removeTracked(a!, '@HealthKit', null, remove)).toBe(true);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(await AsyncStorage.getItem('@HealthKit:' + b!.key(key))).toBeTruthy();
  expect(await AsyncStorage.getItem('@HealthKit:' + key)).toBeTruthy();
});

it('fails closed on a missing identity or a switch during identity lookup', async () => {
  const run = jest.fn();
  profile.mockRejectedValueOnce(new Error('offline'));
  expect(await enqueueWriteback(false, run)).toBe(false);
  profile.mockImplementationOnce(async () => {
    mockGeneration++;
    return { id: 'one' };
  });
  expect(await enqueueWriteback(false, run)).toBe(false);
  expect(run).not.toHaveBeenCalled();
});

it('stops active and queued work on a server switch and rejects stale confirmations', async () => {
  const before = await writebackAccount();
  const run = jest.fn();
  const pending = enqueueWriteback(false, run);
  mockConfig++;
  expect(() => before!.check()).toThrow();
  expect(await pending).toBe(false);
  expect(await enqueueWriteback(false, run, before!)).toBe(false);
  expect(run).not.toHaveBeenCalled();
});

describe('import consent', () => {
  const weight = HEALTH_METRICS.find((metric) => metric.id === 'weight')!;
  const preferences = Platform.OS === 'ios' ? ios : android;

  it('preserves the device selection but requires approval on every switch', async () => {
    const first = (await healthImportAccount())!;
    await preferences.saveHealthPreference(weight.preferenceKey, true);
    expect(await filterConsentedMetrics(first, [weight])).toEqual([]);
    expect(
      await preferences.loadHealthPreference(weight.preferenceKey, 'selection')
    ).toBe(true);
    await AsyncStorage.setItem(IMPORT_DESTINATION, first.importKey(''));
    expect(await filterConsentedMetrics(first, [weight])).toEqual([weight]);
    expect(await preferences.loadHealthPreference(weight.preferenceKey)).toBe(
      true
    );

    mockGeneration++;
    profile.mockResolvedValue({ id: 'two' });
    const next = (await healthImportAccount())!;
    expect(first.current()).toBe(false);
    expect(next.serverConfig.id).toBe(first.serverConfig.id);
    expect(await filterConsentedMetrics(next, [weight])).toEqual([]);
    expect(
      await preferences.loadHealthPreference(weight.preferenceKey)
    ).toBeNull();

    await AsyncStorage.setItem(IMPORT_DESTINATION, next.importKey(''));
    expect(await filterConsentedMetrics(next, [weight])).toEqual([weight]);
    mockGeneration++;
    profile.mockResolvedValue({ id: 'one' });
    expect(
      await filterConsentedMetrics((await healthImportAccount())!, [weight])
    ).toEqual([]);
  });

  it('keeps export ownership but requires fresh import consent at a new address', async () => {
    mockServer = 'https://sparky.lan';
    const home = (await writebackAccount())!;
    await preferences.saveHealthPreference(weight.preferenceKey, true);
    await AsyncStorage.setItem(IMPORT_DESTINATION, home.importKey(''));
    expect(
      await filterConsentedMetrics((await healthImportAccount())!, [weight])
    ).toEqual([weight]);

    mockConfig++;
    mockServer = 'https://sparky.example';
    await forgetImportDestination();
    const remote = (await healthImportAccount())!;
    expect(remote.key('')).toBe(home.key(''));
    expect(remote.importKey('')).not.toBe(home.importKey(''));
    expect(await filterConsentedMetrics(remote, [weight])).toEqual([]);
    expect(
      await preferences.loadHealthPreference(weight.preferenceKey)
    ).toBeNull();

    mockConfig++;
    mockServer = 'https://sparky.lan';
    expect(
      await filterConsentedMetrics((await healthImportAccount())!, [weight])
    ).toEqual([]);
  });

  it('cancels staged uploads even if the metric is immediately enabled again', async () => {
    const run = (await healthImportAccount())!;
    const key = weight.preferenceKey;
    await preferences.saveHealthPreference(key, false);
    await preferences.saveHealthPreference(key, true);
    expect(run.current()).toBe(false);
    expect(() => run.check()).toThrow('consent changed');
    expect((await healthImportAccount())!.current()).toBe(true);
  });
});

it('on re-enable forgets only recent empty days for this account and body switch', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 27, 14) });
  try {
    const owner = (await writebackAccount())!;
    const prefix = '@HealthKit:' + owner.key('writebackBodyWeightSig:2026-12-');
    const empty = prefix + '23';
    const others = [
      [prefix + '22', ''],
      [prefix + '24', 'deferred:none'],
      [prefix + '25', '80.0000@1'],
      [empty.replace('Weight', 'Height'), 'none'],
      ['@HealthKit:wb:other:writebackBodyWeightSig:2026-12-23', 'none'],
    ];
    for (const [key, value] of [...others, [empty, 'none']]) {
      await AsyncStorage.setItem(key, JSON.stringify(value));
    }
    await resetEmptyBodyDays(owner, '@HealthKit', 'weight');
    expect(await AsyncStorage.getItem(empty)).toBeNull();
    for (const [key, value] of others) {
      expect(await AsyncStorage.getItem(key)).toBe(JSON.stringify(value));
    }
  } finally {
    jest.useRealTimers();
  }
});
