import {
  IMPORT_DESTINATION,
  IMPORT_UPGRADE,
  importDecision,
} from '../../src/services/shared/importDestination';
import Toast from 'react-native-toast-message';
import { loadHealthPreference as readIOS } from '../../src/services/healthkit/preferences';
import { loadHealthPreference as readAndroid } from '../../src/services/healthconnect/preferences';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  DeviceEventEmitter,
  Platform,
  Pressable,
  ScrollView,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import HealthImportConsent from '../../src/components/HealthImportConsent';
import { initializeI18n } from '../../src/localization/i18n';
import { apiFetch } from '../../src/services/api/apiClient';
import { refreshSubscriptions } from '../../src/services/healthConnectService';
import {
  pendingImportPrompt,
  decideImportPrompt,
} from '../../src/services/shared/healthImportPrompt';
import { loadBackfillCheckpoint } from '../../src/services/backfillCheckpoint';

jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));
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
const title = 'Send health data to this account?';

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
  expect(await pendingImportPrompt()).toBeNull();
  expect(profile).not.toHaveBeenCalled();
});

it('waits for connectivity and live verification, then defers dismissal to the next opening', async () => {
  await AsyncStorage.setItem(weight, 'true');
  mockConnected = false;
  const view = render(<HealthImportConsent />);
  expect(screen.queryAllByText(title)).toHaveLength(0);
  expect(profile).not.toHaveBeenCalled();
  mockConnected = true;
  profile.mockRejectedValueOnce(new Error('unreachable'));
  expect(await pendingImportPrompt()).toBeNull();
  view.rerender(<HealthImportConsent />);
  expect(
    await screen.findByText('Alice https://sparky.example.com')
  ).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Dismiss'));
  expect(screen.queryAllByText(title)).toHaveLength(0);
  expect(await AsyncStorage.getItem(IMPORT_DESTINATION)).toBeNull();
  view.unmount();
  render(<HealthImportConsent />);
  expect(await screen.findByText(title)).toBeTruthy();
});

it('keeps both answers outside the scrolling list', async () => {
  await AsyncStorage.setItem(weight, 'true');
  render(<HealthImportConsent />);
  await screen.findByText(title);
  const list = within(screen.UNSAFE_getByType(ScrollView));
  expect(list.getByText('Weight')).toBeTruthy();
  // A tappable ancestor stops the list scrolling on iOS.
  let ancestor = screen.UNSAFE_getByType(ScrollView).parent;
  while (ancestor) {
    expect(ancestor.type).not.toBe(Pressable);
    ancestor = ancestor.parent;
  }
  for (const answer of ['Allow imports', 'Turn off imports']) {
    expect(screen.getByText(answer)).toBeTruthy();
    expect(list.queryByText(answer)).toBeNull();
  }
});

it('keeps selections on decline, notifies once and lets Sync settings reopen the decision', async () => {
  await AsyncStorage.setItem(weight, 'true');
  render(<HealthImportConsent />);
  const decline = await screen.findByText('Turn off imports');
  await act(async () => fireEvent.press(decline));
  expect(screen.queryByText(title)).toBeNull();
  expect(await pendingImportPrompt()).toBeNull();
  expect((await AsyncStorage.getAllKeys()).sort()).toEqual(
    [IMPORT_UPGRADE, weight, IMPORT_DESTINATION].sort()
  );
  expect(Toast.show).toHaveBeenCalledTimes(1);
  expect(await AsyncStorage.getItem(weight)).toBe('true');
  act(() => DeviceEventEmitter.emit('reviewHealthImports'));
  expect(await screen.findByText(title)).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByText('Allow imports')));
  expect(screen.queryByText(title)).toBeNull();
  expect(Toast.show).toHaveBeenCalledTimes(1);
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
  const { scope } = (await pendingImportPrompt())!;
  render(<HealthImportConsent />);
  const accept = await screen.findByText('Allow imports');
  await act(async () => fireEvent.press(accept));
  expect(screen.queryByText(title)).toBeNull();
  expect(
    await AsyncStorage.getItem('@HealthKit:' + scope + 'syncWeightEnabled')
  ).toBeNull();
  expect(await importDecision(scope)).toBe('allowed');
  expect(await pendingImportPrompt()).toBeNull();
  expect(await AsyncStorage.getItem(scope + 'lastSyncedTime')).toBe(cursor);
  expect(await loadBackfillCheckpoint(scope)).toEqual(checkpoint);
  expect(
    await AsyncStorage.getItem('@HealthKit:' + scope + 'writebackWeightEnabled')
  ).toBeNull();
  expect(refreshSubscriptions).toHaveBeenCalledTimes(1);
  profile.mockResolvedValue({ id: 'b' });
  const other = (await pendingImportPrompt())!;
  expect(other.scope).not.toBe(scope);
  expect(await decideImportPrompt(other, true)).toBe(true);
  expect(await AsyncStorage.getItem(other.scope + 'lastSyncedTime')).toBeNull();
  expect(await loadBackfillCheckpoint(other.scope)).toBeNull();
  profile.mockResolvedValue({ id: 'a' });
  expect((await pendingImportPrompt())?.scope).toBe(scope);
  expect(await importDecision(scope)).toBe('pending');
  expect(await AsyncStorage.getItem(scope + 'lastSyncedTime')).toBe(cursor);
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
    const prompt = (await pendingImportPrompt())!;
    expect(await decideImportPrompt(prompt, true)).toBe(true);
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
  const prompt = (await pendingImportPrompt())!;
  const target = key + '_' + prompt.scope;
  expect(await AsyncStorage.getItem(target)).toBeNull();
  expect(await decideImportPrompt(prompt, true)).toBe(true);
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
    const prompt = (await pendingImportPrompt())!;
    const target = key + '_' + prompt.scope;
    if (restore) await AsyncStorage.setItem(target, 'newer');
    expect(await decideImportPrompt(prompt, restore)).toBe(true);
    expect(await AsyncStorage.getItem(target)).toBe(restore ? 'newer' : null);
  }
);

it('ignores pre-release profile switches and preserves progress without borrowing another connection’s checkpoint', async () => {
  await AsyncStorage.setItem(weight, 'true');
  const prompt = (await pendingImportPrompt())!;
  const scoped = '@HealthKit:' + prompt.scope + 'syncWeightEnabled';
  await AsyncStorage.multiSet([
    [scoped, 'false'],
    ['lastSyncedTime', cursor],
    [prompt.scope + 'lastSyncedTime', 'newer'],
    ['@Backfill:state:other', JSON.stringify(checkpoint)],
  ]);
  expect(await decideImportPrompt(prompt, true)).toBe(true);
  expect(await AsyncStorage.getItem(scoped)).toBe('false');
  expect(await AsyncStorage.getItem(prompt.scope + 'lastSyncedTime')).toBe(
    'newer'
  );
  expect(await loadBackfillCheckpoint(prompt.scope)).toBeNull();
});

it('rejects a different verified profile or a switch away and back before accepting either decision', async () => {
  await AsyncStorage.setItem(weight, 'true');
  const prompt = (await pendingImportPrompt())!;
  profile.mockResolvedValueOnce({ id: 'b' });
  expect(await decideImportPrompt(prompt, true)).toBe(false);
  mockGeneration++;
  expect(await decideImportPrompt(prompt, false)).toBe(false);
  expect(await AsyncStorage.getItem(IMPORT_DESTINATION)).toBeNull();
});

it('keeps an interrupted restore retryable only for the consenting profile', async () => {
  await AsyncStorage.multiSet([
    [weight, 'true'],
    ['lastSyncedTime', cursor],
  ]);
  const prompt = (await pendingImportPrompt())!;
  // The AsyncStorage mock delegates setItem to multiSet. Persist the
  // cursor, then fail before migration completes or uploads are authorized.
  const write = jest.mocked(AsyncStorage.multiSet).getMockImplementation()!;
  jest
    .mocked(AsyncStorage.multiSet)
    .mockImplementationOnce(write)
    .mockRejectedValueOnce(new Error('disk full'));
  await expect(decideImportPrompt(prompt, true)).rejects.toThrow('disk full');
  expect(await AsyncStorage.getItem(prompt.scope + 'lastSyncedTime')).toBe(
    cursor
  );
  expect(await importDecision(prompt.scope)).toBe('pending');
  profile.mockResolvedValue({ id: 'b' });
  const next = (await pendingImportPrompt())!;
  expect(await decideImportPrompt(next, true)).toBe(true);
  expect(await AsyncStorage.getItem(next.scope + 'lastSyncedTime')).toBeNull();
  profile.mockResolvedValue({ id: 'a' });
  const retry = (await pendingImportPrompt())!;
  expect(await decideImportPrompt(retry, true)).toBe(true);
  expect(await importDecision(prompt.scope)).toBe('allowed');
});

it('keeps the prompt retryable when verification fails on confirmation', async () => {
  await AsyncStorage.setItem(weight, 'true');
  render(<HealthImportConsent />);
  const restore = await screen.findByText('Allow imports');
  profile.mockRejectedValueOnce(new Error('offline'));
  await act(async () => fireEvent.press(restore));
  expect(await screen.findByText(/Could not confirm/)).toBeTruthy();
  expect(await AsyncStorage.getItem(IMPORT_DESTINATION)).toBeNull();
  await act(async () => fireEvent.press(restore));
  expect(screen.queryByText(title)).toBeNull();
  expect(refreshSubscriptions).toHaveBeenCalledTimes(1);
});

it('names the receiving account, selected items and optional workout details', async () => {
  await AsyncStorage.multiSet([
    [weight, 'true'],
    ['@HealthKit:syncStepsEnabled', 'false'],
    ['@HealthKit:syncExerciseSessionEnabled', 'true'],
  ]);
  render(<HealthImportConsent />);
  expect(
    await screen.findByText('Alice https://sparky.example.com')
  ).toBeTruthy();
  expect(screen.getByText('Weight')).toBeTruthy();
  expect(screen.getByText(/GPS routes/)).toBeTruthy();
  expect(screen.queryByText('Steps')).toBeNull();
});

it('requires a fresh review when the selection changes under an open prompt', async () => {
  await AsyncStorage.setItem(weight, 'true');
  const before = (await pendingImportPrompt())!;
  await AsyncStorage.setItem('@HealthKit:syncStepsEnabled', 'true');
  expect(await decideImportPrompt(before, true)).toBe(false);
  expect(await importDecision(before.scope)).toBe('pending');
  const after = (await pendingImportPrompt())!;
  expect(after.metrics.map((m) => m.id)).toContain('steps');
  expect(await decideImportPrompt(after, true)).toBe(true);
});

it('does not reuse approval after switching away and back without an answer', async () => {
  await AsyncStorage.setItem(weight, 'true');
  const first = (await pendingImportPrompt())!;
  await decideImportPrompt(first, true);
  profile.mockResolvedValue({ id: 'b' });
  expect((await pendingImportPrompt())?.profileName).toBe('b');
  profile.mockResolvedValue({ id: 'a' });
  expect((await pendingImportPrompt())?.scope).toBe(first.scope);
  expect(await importDecision(first.scope)).toBe('pending');
});

it.each(['no connection', 'no selection'])(
  'does not give the next login unclaimed progress after upgrading with %s',
  async (reason) => {
    const water = 'healthWaterSyncToken_' + Platform.OS;
    await AsyncStorage.multiSet([
      ['activeServerConfigId', 'a'],
      [weight, reason === 'no connection' ? 'true' : 'false'],
      ['lastSyncedTime', cursor],
      [water, 'old-token'],
      ['@Backfill:state:active', JSON.stringify(checkpoint)],
    ]);
    if (reason === 'no connection')
      profile.mockRejectedValueOnce(new Error('offline'));
    expect(await pendingImportPrompt()).toBeNull();
    const { setActiveServerConfig } = jest.requireActual<
      typeof import('../../src/services/storage')
    >('../../src/services/storage');
    await setActiveServerConfig('active');
    mockGeneration++;
    profile.mockResolvedValue({ id: 'b' });
    await AsyncStorage.setItem(weight, 'true');
    const next = (await pendingImportPrompt())!;
    expect(await decideImportPrompt(next, true)).toBe(true);
    expect(await importDecision(next.scope)).toBe('allowed');
    expect(
      await AsyncStorage.getItem(next.scope + 'lastSyncedTime')
    ).toBeNull();
    expect(await AsyncStorage.getItem(water + '_' + next.scope)).toBeNull();
    expect(await loadBackfillCheckpoint(next.scope)).toBeNull();
  }
);

it('does not restore stale progress on a fresh opt-in after upgrading with all imports off', async () => {
  await AsyncStorage.setItem('lastSyncedTime', cursor);
  expect(await pendingImportPrompt()).toBeNull();
  await AsyncStorage.setItem(weight, 'true');
  const fresh = (await pendingImportPrompt())!;
  expect(await decideImportPrompt(fresh, true)).toBe(true);
  expect(await AsyncStorage.getItem(fresh.scope + 'lastSyncedTime')).toBeNull();
});

it('reserves legacy progress for the first verified profile even if it dismisses the prompt', async () => {
  await AsyncStorage.multiSet([
    [weight, 'true'],
    ['lastSyncedTime', cursor],
    ['healthWaterSyncToken_' + Platform.OS, 'old-token'],
  ]);
  const first = (await pendingImportPrompt())!;
  expect(await importDecision(first.scope)).toBe('pending');
  profile.mockResolvedValue({ id: 'b' });
  const other = (await pendingImportPrompt())!;
  expect(await decideImportPrompt(other, true)).toBe(true);
  expect(await AsyncStorage.getItem(other.scope + 'lastSyncedTime')).toBeNull();
  expect(
    await AsyncStorage.getItem(
      'healthWaterSyncToken_' + Platform.OS + '_' + other.scope
    )
  ).toBeNull();
  profile.mockResolvedValue({ id: 'a' });
  expect(await decideImportPrompt((await pendingImportPrompt())!, true)).toBe(
    true
  );
  expect(await AsyncStorage.getItem(first.scope + 'lastSyncedTime')).toBe(
    cursor
  );
});

it('gates both native providers on the exact destination and the phone selection', async () => {
  await AsyncStorage.multiSet([
    [weight, 'true'],
    ['@HealthConnect:syncWeightEnabled', 'true'],
    ['@HealthKit:syncStepsEnabled', 'false'],
    ['@HealthConnect:syncStepsEnabled', 'false'],
  ]);
  const first = (await pendingImportPrompt())!;
  for (const read of [readIOS, readAndroid]) {
    expect(
      await read(first.scope + 'syncWeightEnabled', 'permission')
    ).toBeNull();
  }
  await decideImportPrompt(first, true);
  for (const read of [readIOS, readAndroid]) {
    expect(await read(first.scope + 'syncWeightEnabled', 'permission')).toBe(
      true
    );
    expect(await read(first.scope + 'syncStepsEnabled', 'permission')).toBe(
      false
    );
  }
  mockGeneration++;
  profile.mockResolvedValue({ id: 'b' });
  const second = (await pendingImportPrompt())!;
  await decideImportPrompt(second, false);
  for (const read of [readIOS, readAndroid]) {
    expect(
      await read(second.scope + 'syncWeightEnabled', 'permission')
    ).toBeNull();
    expect(
      await read(first.scope + 'syncWeightEnabled', 'permission')
    ).toBeNull();
    expect(await read('syncWeightEnabled', 'selection')).toBe(true);
  }
});
