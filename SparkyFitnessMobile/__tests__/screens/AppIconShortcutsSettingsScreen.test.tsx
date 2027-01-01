import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import Toast from 'react-native-toast-message';

import AppIconShortcutsSettingsScreen from '../../src/screens/AppIconShortcutsSettingsScreen';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import {
  isAndroidPinShortcutSupported,
  pinAndroidLauncherShortcut,
} from '../../src/services/backgroundWater';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
  useNativeIOSTabsActive: () => false,
}));
jest.mock('../../src/hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isConnected: mockConnected }),
}));
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (feature: string) => !mockDisabledFeatures.has(feature),
  }),
}));
jest.mock('../../src/hooks/useDiscreetMode', () => ({
  useDiscreetMode: () => ({ discreetMode: mockDiscreet }),
}));
jest.mock('../../src/hooks/useCycleMode', () => ({
  useCycleMode: () => ({ mode: mockCycleMode }),
}));
jest.mock('../../src/services/backgroundWater', () => ({
  isAndroidPinShortcutSupported: jest.fn(() => false),
  pinAndroidLauncherShortcut: jest.fn(() => true),
}));
jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));

let mockConnected = true;
let mockDisabledFeatures = new Set<string>(['cycle']);
let mockDiscreet = true;
let mockCycleMode: 'standard' | 'pregnant' | 'postpartum' | 'ttc' = 'standard';

const mockNavigation = {
  goBack: jest.fn(),
  navigate: jest.fn(),
  setOptions: jest.fn(),
} as never;

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

const route = { params: {} } as never;

function renderScreen() {
  return render(
    <AppIconShortcutsSettingsScreen navigation={mockNavigation} route={route} />
  );
}

describe('AppIconShortcutsSettingsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetAppPreferencesStoreForTests();
    mockConnected = true;
    mockDisabledFeatures = new Set<string>(['cycle']);
    mockDiscreet = true;
    mockCycleMode = 'standard';
    jest.replaceProperty(Platform, 'OS', 'ios');
    (isAndroidPinShortcutSupported as jest.Mock).mockReturnValue(false);
    (pinAndroidLauncherShortcut as jest.Mock).mockReturnValue(true);
  });

  it('renders the 4 default shortcuts in preview and menu list with Reset disabled', () => {
    renderScreen();

    expect(
      screen.getByTestId('app-icon-shortcut-preview-scan-food')
    ).toBeTruthy();
    expect(
      screen.getByTestId('app-icon-shortcut-preview-search-food')
    ).toBeTruthy();
    expect(
      screen.getByTestId('app-icon-shortcut-preview-log-water')
    ).toBeTruthy();
    expect(
      screen.getByTestId('app-icon-shortcut-preview-fasting')
    ).toBeTruthy();

    // Available switches are disabled when 4 of 4 slots are full.
    expect(
      screen.getByTestId('app-icon-shortcut-add-brush-timer').props.disabled
    ).toBe(true);
    expect(
      screen.getByTestId('app-icon-shortcuts-reset').props.accessibilityState
        ?.disabled
    ).toBe(true);
    expect(
      screen.queryByTestId('app-icon-shortcut-pin-brush-timer')
    ).toBeNull();
  });

  it('removes a shortcut, adds another, and resets to default', () => {
    renderScreen();

    // Turn off Fasting.
    fireEvent(
      screen.getByTestId('app-icon-shortcut-switch-fasting'),
      'valueChange',
      false
    );
    expect(useAppPreferencesStore.getState().appIconShortcuts).toEqual([
      'scan-food',
      'search-food',
      'log-water',
    ]);

    // Turn on Brush timer.
    const brushSwitch = screen.getByTestId('app-icon-shortcut-add-brush-timer');
    expect(brushSwitch.props.disabled).toBe(false);
    fireEvent(brushSwitch, 'valueChange', true);
    expect(useAppPreferencesStore.getState().appIconShortcuts).toEqual([
      'scan-food',
      'search-food',
      'log-water',
      'brush-timer',
    ]);

    // Reset back to default.
    fireEvent.press(screen.getByTestId('app-icon-shortcuts-reset'));
    expect(useAppPreferencesStore.getState().appIconShortcuts).toBeNull();
  });

  it('shows Pin buttons on Android when supported and pins any shortcut', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    (isAndroidPinShortcutSupported as jest.Mock).mockReturnValue(true);

    renderScreen();

    fireEvent.press(screen.getByTestId('app-icon-shortcut-pin-brush-timer'));
    expect(pinAndroidLauncherShortcut).toHaveBeenCalledWith({
      id: 'brush-timer',
      title: 'Brush timer',
      icon: 'ic_shortcut_brush_timer',
    });
  });

  it('shows an error toast when Android pinning fails', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    (isAndroidPinShortcutSupported as jest.Mock).mockReturnValue(true);
    (pinAndroidLauncherShortcut as jest.Mock).mockReturnValue(false);

    renderScreen();

    fireEvent.press(screen.getByTestId('app-icon-shortcut-pin-brush-timer'));
    expect(Toast.show).toHaveBeenCalledWith({
      type: 'error',
      text1: 'Could not pin shortcut',
    });
  });

  it('omits shortcuts of disabled features from Available and shows notice when active shortcut feature is off', () => {
    mockDisabledFeatures = new Set<string>(['fasting', 'oralCare']);

    renderScreen();

    expect(
      screen.queryByTestId('app-icon-shortcut-preview-fasting')
    ).toBeNull();
    expect(
      screen.queryByTestId('app-icon-shortcut-available-brush-timer')
    ).toBeNull();
    expect(screen.getByText('Off in Features — hidden from menu')).toBeTruthy();
  });
});
