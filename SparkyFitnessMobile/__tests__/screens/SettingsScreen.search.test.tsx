import React from 'react';
import { loadLastSyncedTime } from '../../src/services/storage';
import { notifyAccountChanged } from '../../src/offline/events';
import { fireEvent, render, act } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { initializeI18n } from '../../src/localization/i18n';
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

jest.mock('../../src/hooks/useCycleSettings', () => ({
  useCycleSettings: () => ({ settings: null }),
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

const renderScreen = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, left: 0, right: 0, bottom: 0 },
        }}
      >
        <SettingsScreen navigation={navigation} route={route} />
      </SafeAreaProvider>
    </QueryClientProvider>
  );
};

const search = (view: ReturnType<typeof renderScreen>, text: string) =>
  fireEvent.changeText(view.getByPlaceholderText('Search settings'), text);

describe('SettingsScreen search', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockFastingOn = true;
    (useServerConnection as jest.Mock).mockReturnValue({ isConnected: true });
    (useServerConfigs as jest.Mock).mockReturnValue({ activeConfig: null });
    (usePreferences as jest.Mock).mockReturnValue({ preferences: undefined });
    await initializeI18n('en');
  });

  it('only reports Never synced after a successful lookup with no timestamp', async () => {
    jest.mocked(loadLastSyncedTime).mockResolvedValueOnce(undefined);
    const view = renderScreen();
    await act(async () => {});
    expect(view.queryByText('Never synced')).toBeNull();
    await act(async () => {
      notifyAccountChanged();
    });
    expect(view.getByText('Never synced')).toBeTruthy();
  });
  it('opens the screen holding a setting and asks it to show that setting', () => {
    const view = renderScreen();
    search(view, 'keep screen awake');

    fireEvent.press(view.getByTestId('setting-result-keepAwake'));

    expect(navigation.navigate).toHaveBeenCalledWith('WorkoutSettings', {
      settingId: 'keepAwake',
    });
  });

  it('finds a setting by another word for it', () => {
    const view = renderScreen();
    search(view, 'dark mode');
    expect(view.getByTestId('setting-result-theme')).toBeTruthy();
  });

  it('says so when nothing matches, and clearing brings the list back', () => {
    const view = renderScreen();
    search(view, 'zzzz');
    expect(view.getByText('No settings found')).toBeTruthy();

    fireEvent.press(view.getByLabelText('Clear search'));
    expect(view.queryByText('No settings found')).toBeNull();
  });

  it('does not offer a feature that is turned off', () => {
    mockFastingOn = false;
    const view = renderScreen();
    search(view, 'fasting protocol');
    expect(view.queryByTestId('setting-result-fastingProtocol')).toBeNull();
  });
});
