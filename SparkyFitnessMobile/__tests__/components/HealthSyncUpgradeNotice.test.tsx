import { act, fireEvent, render, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import HealthSyncUpgradeNotice from '../../src/components/HealthSyncUpgradeNotice';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/services/healthConnectService', () => ({
  HEALTH_PREFERENCE_PREFIX: '@HealthKit',
}));

const legacy = '@HealthKit:writebackWeightEnabled';
const title = 'Health sync settings have changed';

beforeAll(async () => {
  await initializeI18n('en');
});
beforeEach(async () => {
  await AsyncStorage.clear();
});

async function openScreen() {
  const view = render(<HealthSyncUpgradeNotice />);
  await act(async () => {});
  return view;
}

it('explains the reset until dismissed without transferring any choices', async () => {
  await AsyncStorage.setItem(legacy, 'true');
  const first = await openScreen();
  expect(screen.getByText(title)).toBeTruthy();
  expect(await AsyncStorage.getAllKeys()).toEqual([legacy]);
  first.unmount();

  const second = await openScreen();
  fireEvent.press(screen.getByText('Dismiss'));
  expect(screen.queryByText(title)).toBeNull();
  second.unmount();
  await openScreen();
  expect(screen.queryByText(title)).toBeNull();
  expect(await AsyncStorage.getItem(legacy)).toBe('true');
});

it('ignores disabled, malformed and account-specific switches', async () => {
  await AsyncStorage.multiSet([
    [legacy, 'false'],
    ['@HealthKit:writebackNutritionEnabled', '"true"'],
    ['@HealthKit:wb:profile:writebackWeightEnabled', 'true'],
  ]);
  await openScreen();
  expect(screen.queryByText(title)).toBeNull();
});

it('shows the import reset independently of an earlier export acknowledgement', async () => {
  await AsyncStorage.multiSet([
    [legacy, 'true'],
    ['@HealthKit:writebackUpgradeDismissed', 'true'],
    ['@HealthKit:syncWeightEnabled', 'true'],
  ]);
  const first = await openScreen();
  expect(screen.getByText(/To resume imports/)).toBeTruthy();
  expect(screen.queryByText(/Exports are now/)).toBeNull();
  fireEvent.press(screen.getByText('Dismiss'));
  first.unmount();
  await openScreen();
  expect(screen.queryByText(title)).toBeNull();
});
