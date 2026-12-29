import React from 'react';
import { Alert } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import DashboardSettingsScreen from '../../src/screens/DashboardSettingsScreen';
import { initializeI18n } from '../../src/localization/i18n';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import {
  pickDashboardLayout,
  shareDashboardLayout,
} from '../../src/services/dashboardLayoutFile';
import { newDashboardCard, HOME_ICON } from '../../src/utils/dashboardLayout';
import { serializeDashboardBackup } from '../../src/utils/dashboardBackup';

jest.mock('../../src/hooks', () => ({
  useServerConnection: () => ({ isConnected: false }),
  useCustomNutrients: () => ({ customNutrients: [], isLoading: false }),
  useNutrientDisplayPreferences: () => ({ preferences: [], isLoading: false }),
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
jest.mock('../../src/services/dashboardLayoutFile', () => ({
  ...jest.requireActual('../../src/services/dashboardLayoutFile'),
  pickDashboardLayout: jest.fn(),
  shareDashboardLayout: jest.fn(),
}));

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };
const navigation = { navigate: jest.fn(), goBack: jest.fn() };

const renderScreen = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SafeAreaProvider initialMetrics={{ frame, insets }}>
        <DashboardSettingsScreen
          {...({ navigation, route: { params: {} } } as never)}
        />
      </SafeAreaProvider>
    </QueryClientProvider>
  );

const lookup = () => useAppPreferencesStore.getState().dashboardLayout;
const selectAlert = async (alert: jest.SpyInstance, label: string) => {
  const buttons = alert.mock.lastCall?.[2] as Parameters<typeof Alert.alert>[2];
  const button = buttons?.find(({ text }) => text === label);
  expect(button).toBeDefined();
  await act(async () => {
    button?.onPress?.();
  });
};

describe('Dashboard Settings', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });
  beforeEach(() => {
    jest.clearAllMocks();
    __resetAppPreferencesStoreForTests();
  });
  afterEach(() => jest.restoreAllMocks());

  it('opens page management and retains Custom Nutrient Display', () => {
    renderScreen();
    fireEvent.press(screen.getByText('Dashboard pages'));
    expect(navigation.navigate).toHaveBeenCalledWith('DashboardPages');
    expect(screen.getByText('Custom Nutrient Display')).toBeTruthy();
  });

  it('changes the launch preference without customizing the layout', async () => {
    renderScreen();
    fireEvent.press(screen.getByRole('button', { name: /Starting page/ }));
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Last used page' }));
    });
    expect(
      screen.getByRole('radio', { name: 'Last used page' })
    ).toBeSelected();
    expect(lookup().openingMode).toBe('lastUsed');
    expect(lookup().isCustomized).toBe(false);
  });

  it('confirms reset and restores the current defaults', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await useAppPreferencesStore
      .getState()
      .updateDashboardLayout((current) => ({
        ...current,
        isCustomized: true,
        pages: [{ ...current.pages[0], name: 'Training' }],
      }));
    renderScreen();
    fireEvent.press(screen.getByText('Reset Dashboard layout'));
    expect(lookup().pages[0].name).toBe('Training');
    await selectAlert(alert, 'Reset Dashboard layout');
    expect(lookup().isCustomized).toBe(false);
    expect(lookup().pages[0].name).toBe('');
  });

  const setBackup = async () => {
    const { json } = await serializeDashboardBackup(
      {
        ...lookup(),
        openingMode: 'lastUsed',
        lastUsedPageId: 'imported',
        pages: [
          {
            id: 'imported',
            name: 'Sleep',
            icon: HOME_ICON,
            cards: [newDashboardCard('healthTrends', 5)],
          },
        ],
      },
      'Home',
      async () => ''
    );
    jest.mocked(pickDashboardLayout).mockResolvedValue(json);
  };

  it('previews counts and cancels without changing preferences', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const before = lookup();
    await setBackup();
    renderScreen();
    fireEvent.press(screen.getByText('Import layout'));
    await waitFor(() =>
      expect(alert.mock.lastCall?.[1]).toBe('1 page · 1 card')
    );
    await selectAlert(alert, 'Cancel');
    expect(lookup()).toBe(before);
  });

  it('requires a separate confirmation before replacing pages and starting mode', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const before = lookup();
    await setBackup();
    renderScreen();
    fireEvent.press(screen.getByText('Import layout'));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    await selectAlert(alert, 'Replace layout');
    expect(lookup()).toBe(before);
    expect(alert).toHaveBeenCalledTimes(2);
    await selectAlert(alert, 'Replace layout');
    expect(lookup().pages[0]).toMatchObject({
      name: 'Sleep',
      cards: [{ cardKey: 'healthTrends', row: 5 }],
    });
    expect(lookup().openingMode).toBe('lastUsed');
    expect(lookup().lastUsedPageId).toBe(lookup().pages[0].id);
  });

  it('explains which personal fields are included before opening the share sheet', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    renderScreen();
    fireEvent.press(screen.getByText('Export layout'));
    expect(alert.mock.lastCall?.[1]).toMatch(
      /custom page names and icon images/
    );
    expect(shareDashboardLayout).not.toHaveBeenCalled();
    await selectAlert(alert, 'Share layout');
    expect(shareDashboardLayout).toHaveBeenCalledTimes(1);
  });
});
