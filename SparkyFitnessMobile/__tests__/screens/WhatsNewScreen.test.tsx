import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import i18n, { initializeI18n } from '../../src/localization/i18n';
import { catalogText } from '../helpers/catalogText';
import WhatsNewScreen from '../../src/screens/WhatsNewScreen';
import { useGuidedCheckInStore } from '../../src/stores/guidedCheckInStore';
import { getTodayDate } from '../../src/utils/dateUtils';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: jest.fn(() => ({ top: 0, bottom: 0, left: 0, right: 0 })),
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: jest.fn(() => 0),
}));

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: jest.fn(() => false),
}));

jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: jest.fn((props: { title: string }) => {
    const React = require('react');
    const { Text } = require('react-native');
    return React.createElement(
      Text,
      { testID: 'screen-header-title' },
      props.title
    );
  }),
}));

jest.mock('../../src/utils/liquidGlass', () => ({
  canUseLiquidGlass: jest.fn(() => false),
}));

jest.mock('../../src/components/Icon', () => {
  const React = require('react');
  const { View } = require('react-native');
  return function MockIcon() {
    return React.createElement(View, { testID: 'mock-icon' });
  };
});

const mockWatch = { supported: false, paired: false };
jest.mock('../../src/hooks/useWatchConnectivity', () => ({
  useWatchConnectivity: () => ({
    isSupported: mockWatch.supported,
    isPaired: mockWatch.paired,
    isReachable: false,
  }),
}));

const mockNfc = { supported: false };
jest.mock('../../src/hooks/useNfcSupport', () => ({
  useNfcSupport: () => ({
    supported: mockNfc.supported,
    enabled: mockNfc.supported,
    isLoading: false,
    refetch: jest.fn(),
  }),
}));

let mockFeaturesOff = new Set<string>();
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (key: string) => !mockFeaturesOff.has(key),
  }),
}));

jest.mock('uniwind', () => ({
  useCSSVariable: jest.fn((variables: string | string[]) =>
    (Array.isArray(variables) ? variables : [variables]).map(() => '#000000')
  ),
}));

const navigation = {
  navigate: jest.fn(),
} as never;
const route = {
  key: 'WhatsNew-key',
  name: 'WhatsNew',
  params: undefined,
} as never;

describe('WhatsNewScreen localization', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockWatch.supported = false;
    mockWatch.paired = false;
    mockNfc.supported = false;
    mockFeaturesOff = new Set();
    await initializeI18n('en');
    await i18n.changeLanguage('en');
  });

  it('renders English content and navigates from the medications CTA', () => {
    render(<WhatsNewScreen navigation={navigation} route={route} />);

    expect(screen.getByText("What's New")).toBeTruthy();
    expect(screen.getByText('Track your medications')).toBeTruthy();
    expect(
      screen.getByText('What can I have for dinner with 500 calories left?')
    ).toBeTruthy();

    fireEvent.press(screen.getByText('Set up medications'));
    expect(navigation.navigate).toHaveBeenCalledWith('MedicationsList');
  });

  it('renders Polish feature and mockup copy after switching language', async () => {
    await i18n.changeLanguage('pl');
    render(<WhatsNewScreen navigation={navigation} route={route} />);

    expect(
      screen.getByText(catalogText('pl', 'whatsNewPage.title'))
    ).toBeTruthy();
    expect(
      screen.getByText(
        catalogText('pl', 'whatsNewPage.features.medications.headline')
      )
    ).toBeTruthy();
    expect(
      screen.getByText(catalogText('pl', 'whatsNewPage.mockup.chatQuestion'))
    ).toBeTruthy();
    expect(screen.getByText('08:00')).toBeTruthy();
    expect(screen.getByText('1 515')).toBeTruthy();
  });

  it('points to Daily Check-In in the + menu and starts one for today', () => {
    useGuidedCheckInStore.setState({ progress: null });
    render(<WhatsNewScreen navigation={navigation} route={route} />);

    expect(
      screen.getByText(
        'Log your mood, measurements, and a progress photo in three quick steps. Find Daily Check-In in the + menu.'
      )
    ).toBeTruthy();
    fireEvent.press(screen.getByText('Start a check-in'));

    expect(navigation.navigate).toHaveBeenCalledWith('MoodLog', {
      date: getTodayDate(),
      guidedCheckIn: {},
    });
  });

  it('hides the watch settings button without a paired watch', () => {
    render(<WhatsNewScreen navigation={navigation} route={route} />);

    expect(screen.getByText('Your day on your wrist')).toBeTruthy();
    expect(screen.queryByText('Open watch settings')).toBeNull();
  });

  it('opens watch settings from the watch card when a watch is paired', () => {
    mockWatch.supported = true;
    mockWatch.paired = true;
    render(<WhatsNewScreen navigation={navigation} route={route} />);

    fireEvent.press(screen.getByText('Open watch settings'));
    expect(navigation.navigate).toHaveBeenCalledWith('WatchSettings');
  });

  it('opens lab results from the lab results card', () => {
    render(<WhatsNewScreen navigation={navigation} route={route} />);

    expect(screen.getByText('Keep your lab results in one place')).toBeTruthy();
    fireEvent.press(screen.getByText('Open lab results'));
    expect(navigation.navigate).toHaveBeenCalledWith('LabResults');
  });

  it('opens custom charts from the custom charts card', () => {
    render(<WhatsNewScreen navigation={navigation} route={route} />);

    expect(screen.getByText('Build your own charts')).toBeTruthy();
    fireEvent.press(screen.getByText('Open custom charts'));
    expect(navigation.navigate).toHaveBeenCalledWith('CustomReports');
  });

  it('keeps the lab results card without its button while lab results are off', () => {
    mockFeaturesOff = new Set(['labResults']);
    render(<WhatsNewScreen navigation={navigation} route={route} />);

    expect(screen.getByText('Keep your lab results in one place')).toBeTruthy();
    expect(screen.queryByText('Open lab results')).toBeNull();
  });

  it('keeps the medications card without its button while medications are off', () => {
    mockFeaturesOff = new Set(['medications']);
    render(<WhatsNewScreen navigation={navigation} route={route} />);

    expect(screen.getByText('Track your medications')).toBeTruthy();
    expect(screen.queryByText('Set up medications')).toBeNull();
    // Only the medications button leaves.
    expect(screen.getByText('Open lab results')).toBeTruthy();
  });

  it('hides the NFC tags button on a phone without NFC', () => {
    render(<WhatsNewScreen navigation={navigation} route={route} />);

    expect(screen.getByText('Log with a tap')).toBeTruthy();
    expect(screen.queryByText('Set up NFC tags')).toBeNull();
  });

  it('opens NFC tag settings when the phone has NFC', () => {
    mockNfc.supported = true;
    render(<WhatsNewScreen navigation={navigation} route={route} />);

    fireEvent.press(screen.getByText('Set up NFC tags'));
    expect(navigation.navigate).toHaveBeenCalledWith('ActionTags');
  });
});
