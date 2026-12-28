import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiFetch } from '../../../src/services/api/apiClient';
import {
  enqueueWriteback,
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
