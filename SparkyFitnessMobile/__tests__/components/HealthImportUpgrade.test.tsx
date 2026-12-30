import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import HealthImportUpgrade from '../../src/components/HealthImportUpgrade';
import { initializeI18n } from '../../src/localization/i18n';
import { apiFetch } from '../../src/services/api/apiClient';
import { refreshSubscriptions } from '../../src/services/healthConnectService';
import {
  pendingImportUpgrade,
  decideImportUpgrade,
} from '../../src/services/shared/healthImportUpgrade';
import { loadBackfillCheckpoint } from '../../src/services/backfillCheckpoint';

let mockConnected = true;
let mockGeneration = 1;
jest.mock('../../src/hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isConnected: mockConnected }),
}));
jest.mock('../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
  normalizeUrl: (url: string) => url.replace(/\/$/, ''),
}));
jest.mock('../../src/offline/accountGeneration', () => ({
  accountGeneration: () => mockGeneration,
}));
jest.mock('../../src/services/storage', () => ({
  ...jest.requireActual('../../src/services/storage'),
  getActiveServerConfig: async () => ({
    id: 'active',
    url: 'https://sparky.example.com/',
    apiKey: 'test-key',
  }),
  LAST_SYNCED_TIME_KEY: 'lastSyncedTime',
  serverConfigGeneration: () => 1,
  hasActiveServerConfigTransition: () => false,
}));
jest.mock('../../src/services/healthConnectService', () => ({
  HEALTH_PREFERENCE_PREFIX: '@HealthKit',
  refreshSubscriptions: jest.fn(),
}));

const weight = '@HealthKit:syncWeightEnabled';
const cursor = '2026-12-20T07:00:00.000Z';
const checkpoint = { version: 1, status: 'in-progress', cursor };
const profile = jest.mocked(apiFetch);
const title = 'Restore health imports?';

beforeAll(async () => {
  await initializeI18n('en');
});
beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockConnected = true;
  profile.mockResolvedValue({ id: 'a', full_name: 'Alice' });
});
afterEach(() => {
  jest.restoreAllMocks();
});

it('checks only previously enabled import switches before requesting an identity', async () => {
  await AsyncStorage.multiSet([
    [weight, 'false'],
    ['@HealthKit:syncStepsEnabled', '"true"'],
    ['@HealthKit:writebackWeightEnabled', 'true'],
    ['@HealthKit:wb:other:syncWeightEnabled', 'true'],
  ]);
  expect(await pendingImportUpgrade()).toBeNull();
  expect(profile).not.toHaveBeenCalled();
});

it('waits for connectivity and live verification, then defers dismissal to the next opening', async () => {
  await AsyncStorage.setItem(weight, 'true');
  mockConnected = false;
  const view = render(<HealthImportUpgrade />);
  expect(screen.queryAllByText(title)).toHaveLength(0);
  expect(profile).not.toHaveBeenCalled();
  mockConnected = true;
  profile.mockRejectedValueOnce(new Error('unreachable'));
  expect(await pendingImportUpgrade()).toBeNull();
  view.rerender(<HealthImportUpgrade />);
  expect(
    await screen.findByText('Alice https://sparky.example.com')
  ).toBeTruthy();
  fireEvent.press(screen.getByText('Ask me next time'));
  expect(screen.queryAllByText(title)).toHaveLength(0);
  expect(await AsyncStorage.getAllKeys()).toEqual([weight]);
  view.unmount();
  render(<HealthImportUpgrade />);
  expect(await screen.findByText(title)).toBeTruthy();
  fireEvent.press(screen.getByText('Start fresh'));
  await waitFor(() => expect(screen.queryAllByText(title)).toHaveLength(0));
  expect(await pendingImportUpgrade()).toBeNull();
  expect((await AsyncStorage.getAllKeys()).sort()).toEqual([
    '@HealthKit:importUpgrade',
    weight,
  ]);
  expect(refreshSubscriptions).not.toHaveBeenCalled();
});

it('restores once for the named destination with the original timestamp and matching checkpoint', async () => {
  await AsyncStorage.multiSet([
    [weight, 'true'],
    ['lastSyncedTime', cursor],
    ['@Backfill:state:active', JSON.stringify(checkpoint)],
    [
      '@Backfill:state:other',
      JSON.stringify({ ...checkpoint, cursor: 'other' }),
    ],
    ['@HealthKit:writebackWeightEnabled', 'true'],
  ]);
  const { scope } = (await pendingImportUpgrade())!;
  render(<HealthImportUpgrade />);
  fireEvent.press(await screen.findByText('Restore settings'));
  await waitFor(() => expect(screen.queryAllByText(title)).toHaveLength(0));
  expect(
    await AsyncStorage.getItem('@HealthKit:' + scope + 'syncWeightEnabled')
  ).toBe('true');
  expect(await AsyncStorage.getItem(scope + 'lastSyncedTime')).toBe(cursor);
  expect(await loadBackfillCheckpoint(scope)).toEqual(checkpoint);
  expect(
    await AsyncStorage.getItem('@HealthKit:' + scope + 'writebackWeightEnabled')
  ).toBeNull();
  expect(refreshSubscriptions).toHaveBeenCalledTimes(1);
  profile.mockResolvedValue({ id: 'b' });
  expect(await pendingImportUpgrade()).toBeNull();
});

it.each(['ios', 'android'] as const)(
  'restores the %s water deletion cursor from the active connection only',
  async (platform) => {
    jest.replaceProperty(Platform, 'OS', platform);
    const key = 'healthWaterSyncToken_' + platform;
    await AsyncStorage.multiSet([
      [weight, 'true'],
      [key, 'device'],
      [key + '_active', 'connection'],
      [key + '_other', 'other'],
    ]);
    const prompt = (await pendingImportUpgrade())!;
    expect(await decideImportUpgrade(prompt, true)).toBe(true);
    expect(await AsyncStorage.getItem(key + '_' + prompt.scope)).toBe(
      'connection'
    );
  }
);

it('falls back to a device token only on Restore and never replaces scoped water progress', async () => {
  const key = 'healthWaterSyncToken_' + Platform.OS;
  await AsyncStorage.multiSet([
    [weight, 'true'],
    [key, 'device'],
    [key + '_other', 'other'],
  ]);
  const prompt = (await pendingImportUpgrade())!;
  const target = key + '_' + prompt.scope;
  expect(await AsyncStorage.getItem(target)).toBeNull();
  expect(await decideImportUpgrade(prompt, true)).toBe(true);
  expect(await AsyncStorage.getItem(target)).toBe('device');
});

it.each([true, false])(
  'preserves existing water progress when restore is %s',
  async (restore) => {
    const key = 'healthWaterSyncToken_' + Platform.OS;
    await AsyncStorage.multiSet([
      [weight, 'true'],
      [key, 'device'],
    ]);
    const prompt = (await pendingImportUpgrade())!;
    const target = key + '_' + prompt.scope;
    if (restore) await AsyncStorage.setItem(target, 'newer');
    expect(await decideImportUpgrade(prompt, restore)).toBe(true);
    expect(await AsyncStorage.getItem(target)).toBe(restore ? 'newer' : null);
  }
);

it('preserves existing opt-outs and progress without borrowing another connection’s checkpoint', async () => {
  await AsyncStorage.setItem(weight, 'true');
  const prompt = (await pendingImportUpgrade())!;
  const scoped = '@HealthKit:' + prompt.scope + 'syncWeightEnabled';
  await AsyncStorage.multiSet([
    [scoped, 'false'],
    ['lastSyncedTime', cursor],
    [prompt.scope + 'lastSyncedTime', 'newer'],
    ['@Backfill:state:other', JSON.stringify(checkpoint)],
  ]);
  expect(await decideImportUpgrade(prompt, true)).toBe(true);
  expect(await AsyncStorage.getItem(scoped)).toBe('false');
  expect(await AsyncStorage.getItem(prompt.scope + 'lastSyncedTime')).toBe(
    'newer'
  );
  expect(await loadBackfillCheckpoint(prompt.scope)).toBeNull();
});

it('rejects a different verified profile or a switch away and back before accepting either decision', async () => {
  await AsyncStorage.setItem(weight, 'true');
  const prompt = (await pendingImportUpgrade())!;
  profile.mockResolvedValueOnce({ id: 'b' });
  expect(await decideImportUpgrade(prompt, true)).toBe(false);
  mockGeneration++;
  expect(await decideImportUpgrade(prompt, false)).toBe(false);
  expect(await AsyncStorage.getAllKeys()).toEqual([weight]);
});

it('keeps an interrupted restore retryable only for the consenting profile', async () => {
  await AsyncStorage.multiSet([
    [weight, 'true'],
    ['lastSyncedTime', cursor],
  ]);
  const prompt = (await pendingImportUpgrade())!;
  // The AsyncStorage mock delegates setItem to multiSet. Let the reservation
  // and cursor persist, then fail while restoring switches.
  const write = jest.mocked(AsyncStorage.multiSet).getMockImplementation()!;
  jest
    .mocked(AsyncStorage.multiSet)
    .mockImplementationOnce(write)
    .mockImplementationOnce(write)
    .mockRejectedValueOnce(new Error('disk full'));
  await expect(decideImportUpgrade(prompt, true)).rejects.toThrow('disk full');
  expect(await AsyncStorage.getItem(prompt.scope + 'lastSyncedTime')).toBe(
    cursor
  );
  profile.mockResolvedValueOnce({ id: 'b' });
  expect(await pendingImportUpgrade()).toBeNull();
  const retry = (await pendingImportUpgrade())!;
  expect(retry.retry).toBe(true);
  expect(await decideImportUpgrade(retry, true)).toBe(true);
  expect(
    await AsyncStorage.getItem(
      '@HealthKit:' + prompt.scope + 'syncWeightEnabled'
    )
  ).toBe('true');
});

it('keeps the prompt retryable when verification fails on confirmation', async () => {
  await AsyncStorage.setItem(weight, 'true');
  render(<HealthImportUpgrade />);
  const restore = await screen.findByText('Restore settings');
  profile.mockRejectedValueOnce(new Error('offline'));
  fireEvent.press(restore);
  expect(await screen.findByText(/Could not confirm/)).toBeTruthy();
  expect(await AsyncStorage.getAllKeys()).toEqual([weight]);
  fireEvent.press(restore);
  await waitFor(() => expect(screen.queryAllByText(title)).toHaveLength(0));
  expect(refreshSubscriptions).toHaveBeenCalledTimes(1);
});
