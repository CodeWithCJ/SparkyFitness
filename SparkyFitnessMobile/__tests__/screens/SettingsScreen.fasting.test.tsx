import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import SettingsScreen from '../../src/screens/SettingsScreen';
import {
  usePreferences,
  useServerConfigs,
  useServerConnection,
} from '../../src/hooks';

type ScreenProps = React.ComponentProps<typeof SettingsScreen>;

const navigation = {
  navigate: jest.fn(),
} as unknown as ScreenProps['navigation'];
const route = {
  key: 'Settings-1',
  name: 'Settings',
  params: undefined,
} as unknown as ScreenProps['route'];

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  const { useEffect } = jest.requireActual('react');
  return {
    ...actual,
    useFocusEffect: (callback: () => void) => useEffect(callback, [callback]),
  };
});

jest.mock('../../src/hooks', () => ({
  useServerConnection: jest.fn(),
  useServerConfigs: jest.fn(),
  usePreferences: jest.fn(),
  queryClient: { getQueryCache: () => ({ getAll: () => [] }) },
}));

jest.mock('../../src/hooks/useCoaches', () => ({
  useCoachesAvailable: () => false,
}));

let mockFastingOn = true;
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (key: string) => key !== 'fasting' || mockFastingOn,
  }),
}));

jest.mock('../../src/hooks/useNfcSupport', () => ({
  useNfcSupport: () => ({
    supported: false,
    enabled: false,
    isLoading: false,
    refetch: jest.fn(),
  }),
}));
jest.mock('../../src/hooks/useDiscreetMode', () => ({
  useDiscreetMode: () => ({ discreetMode: false }),
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSTabsActive: () => false,
}));

jest.mock('../../src/services/shared/writebackAccount', () =>
  require('../helpers/healthImportAccount')
);

jest.mock('../../src/services/storage', () => ({
  loadLastSyncedTime: jest.fn().mockResolvedValue(null),
}));

// Each row's title is its translation key.
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en-US' },
  }),
}));

const mockUseServerConnection = useServerConnection as jest.MockedFunction<
  typeof useServerConnection
>;
const mockUseServerConfigs = useServerConfigs as jest.MockedFunction<
  typeof useServerConfigs
>;
const mockUsePreferences = usePreferences as jest.MockedFunction<
  typeof usePreferences
>;

const renderScreen = () =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, bottom: 0, left: 0, right: 0 },
      }}
    >
      <SettingsScreen navigation={navigation} route={route} />
    </SafeAreaProvider>
  );

describe('SettingsScreen Fasting row', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFastingOn = true;
    mockUseServerConnection.mockReturnValue({ isConnected: true } as ReturnType<
      typeof useServerConnection
    >);
    mockUseServerConfigs.mockReturnValue({ activeConfig: null } as ReturnType<
      typeof useServerConfigs
    >);
    mockUsePreferences.mockReturnValue({ preferences: null } as ReturnType<
      typeof usePreferences
    >);
  });

  test('opens the fasting settings while fasting is on', () => {
    const { getByText } = renderScreen();

    fireEvent.press(getByText('settings.rows.fasting'));

    expect(navigation.navigate).toHaveBeenCalledWith('FastingSettings');
  });

  test('leaves the row out while fasting is turned off in Features', () => {
    mockFastingOn = false;

    const { queryByText, getByText } = renderScreen();

    expect(queryByText('settings.rows.fasting')).toBeNull();
    // The rows around it stay.
    expect(getByText('settings.rows.cyclePregnancy')).toBeTruthy();
    expect(getByText('settings.rows.workout')).toBeTruthy();
  });

  test('leaves the row out while disconnected', () => {
    mockUseServerConnection.mockReturnValue({
      isConnected: false,
    } as ReturnType<typeof useServerConnection>);

    const { queryByText } = renderScreen();

    expect(queryByText('settings.rows.fasting')).toBeNull();
  });
});
