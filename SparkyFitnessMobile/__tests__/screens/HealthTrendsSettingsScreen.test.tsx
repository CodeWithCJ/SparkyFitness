import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import HealthTrendsSettingsScreen from '../../src/screens/HealthTrendsSettingsScreen';
import { HEALTH_TREND_KEYS } from '../../src/constants/healthTrends';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import { initializeI18n } from '../../src/localization/i18n';

let mockBloodPressureOn = true;
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (key: string) =>
      key === 'bloodPressure' ? mockBloodPressureOn : true,
  }),
}));

jest.mock('../../src/hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isConnected: true }),
}));

jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});

const navigation = { navigate: jest.fn(), goBack: jest.fn() };

const renderScreen = () =>
  render(
    <HealthTrendsSettingsScreen
      {...({ navigation, route: { params: {} } } as never)}
    />
  );

const orderedRowKeys = (): string[] =>
  screen
    .queryAllByTestId(/^health-trend-row-/)
    .map((row) => String(row.props.testID).replace('health-trend-row-', ''));

describe('HealthTrendsSettingsScreen', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockBloodPressureOn = true;
    __resetAppPreferencesStoreForTests();
  });

  const moveRow = (trendKey: string, actionName: 'increment' | 'decrement') =>
    fireEvent(
      screen.getByTestId(`health-trend-drag-handle-${trendKey}`),
      'accessibilityAction',
      { nativeEvent: { actionName } }
    );

  test('lists every registered trend in the saved order', () => {
    useAppPreferencesStore.setState({
      healthTrendOrder: [
        'sleep',
        'steps',
        'weight',
        'hydration',
        'calories',
        'heartRate',
        'vo2max',
        'mood',
        'bloodPressure',
        'expenditure',
      ],
    });

    renderScreen();

    expect(orderedRowKeys()).toEqual([
      'sleep',
      'steps',
      'weight',
      'hydration',
      'calories',
      'heartRate',
      'vo2max',
      'mood',
      'bloodPressure',
      'expenditure',
    ]);
    expect(orderedRowKeys()).toHaveLength(HEALTH_TREND_KEYS.length);
  });

  test('toggling a trend switch updates hiddenHealthTrends in the store', () => {
    renderScreen();

    const stepsSwitch = screen.getByTestId('health-trend-switch-steps');
    expect(stepsSwitch.props.value).toBe(true);

    // Toggle off
    fireEvent(stepsSwitch, 'valueChange', false);
    expect(useAppPreferencesStore.getState().hiddenHealthTrends).toContain(
      'steps'
    );

    // Toggle on
    fireEvent(stepsSwitch, 'valueChange', true);
    expect(useAppPreferencesStore.getState().hiddenHealthTrends).not.toContain(
      'steps'
    );
  });

  test('reordering rows updates healthTrendOrder', () => {
    renderScreen();

    moveRow('steps', 'increment');

    const state = useAppPreferencesStore.getState();
    expect(state.healthTrendOrder).toEqual([
      'weight',
      'steps',
      'sleep',
      'hydration',
      'calories',
      'heartRate',
      'vo2max',
      'mood',
      'bloodPressure',
      'expenditure',
    ]);
  });

  test('the decrement action on the first row is a no-op', () => {
    renderScreen();

    moveRow('steps', 'decrement');

    expect(useAppPreferencesStore.getState().healthTrendOrder).toEqual([
      ...HEALTH_TREND_KEYS,
    ]);
  });

  test('leaves the blood pressure graph out while its feature is off, with a notice', () => {
    mockBloodPressureOn = false;
    renderScreen();

    expect(orderedRowKeys()).not.toContain('bloodPressure');
    expect(orderedRowKeys()).toHaveLength(HEALTH_TREND_KEYS.length - 1);
    expect(screen.getByTestId('features-off-notice')).toBeTruthy();

    fireEvent.press(screen.getByTestId('features-off-manage'));
    expect(navigation.navigate).toHaveBeenCalledWith('FeatureSettings');
  });

  test('shows no notice while every feature is on', () => {
    renderScreen();

    expect(orderedRowKeys()).toContain('bloodPressure');
    expect(screen.queryByTestId('features-off-notice')).toBeNull();
  });

  test('a drag in the shortened list keeps the hidden graph where it was', () => {
    mockBloodPressureOn = false;
    useAppPreferencesStore.setState({
      healthTrendOrder: [
        'steps',
        'bloodPressure',
        'weight',
        'sleep',
        'hydration',
        'calories',
        'heartRate',
        'vo2max',
        'mood',
        'expenditure',
      ],
    });
    renderScreen();

    moveRow('steps', 'increment');

    // Steps and weight swap; blood pressure keeps its place between them.
    expect(useAppPreferencesStore.getState().healthTrendOrder).toEqual([
      'weight',
      'bloodPressure',
      'steps',
      'sleep',
      'hydration',
      'calories',
      'heartRate',
      'vo2max',
      'mood',
      'expenditure',
    ]);
  });
});
