import React from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { LensInfo } from 'expo-camera';
import FoodScanScreen from '../../src/screens/FoodScanScreen';
import { useActiveAiServiceSetting } from '../../src/hooks/useActiveAiServiceSetting';
import { hasSeenFoodPhotoIntro } from '../../src/services/foodPhotoIntro';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

jest.mock('../../src/hooks/useActiveAiServiceSetting', () => ({
  useActiveAiServiceSetting: jest.fn(),
}));

jest.mock('../../src/services/foodPhotoIntro', () => ({
  hasSeenFoodPhotoIntro: jest.fn().mockResolvedValue(true),
  markFoodPhotoIntroSeen: jest.fn().mockResolvedValue(undefined),
}));

const WIDE = 'AVCaptureDeviceTypeBuiltInWideAngleCamera';
const ULTRA_WIDE = 'AVCaptureDeviceTypeBuiltInUltraWideCamera';
const TELEPHOTO = 'AVCaptureDeviceTypeBuiltInTelephotoCamera';

const lens = (deviceType: string, localizedName: string): LensInfo => ({
  deviceType,
  localizedName,
});

const triplePhoneLenses = [
  lens(TELEPHOTO, 'Back Telephoto Camera'),
  lens(ULTRA_WIDE, 'Back Ultra Wide Camera'),
  lens(WIDE, 'Back Camera'),
];

describe('FoodScanScreen iOS lens picker', () => {
  const originalPlatformOS = Platform.OS;
  const mockNavigation = {
    replace: jest.fn(),
    goBack: jest.fn(),
    navigate: jest.fn(),
    dispatch: jest.fn(),
    isFocused: jest.fn(() => true),
    addListener: jest.fn(() => jest.fn()),
    setOptions: jest.fn(),
  } as any;
  const mockRoute = { key: 'FoodScan-key', name: 'FoodScan' as const };

  const renderScreen = () =>
    render(
      <SafeAreaProvider
        initialMetrics={{
          insets: { top: 0, bottom: 0, left: 0, right: 0 },
          frame: { x: 0, y: 0, width: 390, height: 844 },
        }}
      >
        <FoodScanScreen navigation={mockNavigation} route={mockRoute as any} />
      </SafeAreaProvider>
    );

  const reportLenses = async (
    screen: ReturnType<typeof renderScreen>,
    lenses: LensInfo[]
  ) => {
    await act(async () => {
      fireEvent(screen.getByTestId('camera-view'), 'onAvailableLensesChanged', {
        lenses,
      });
    });
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    Platform.OS = 'ios';
    (useActiveAiServiceSetting as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
    });
    (hasSeenFoodPhotoIntro as jest.Mock).mockResolvedValue(true);
  });

  afterEach(() => {
    Platform.OS = originalPlatformOS;
  });

  it('stays hidden until more than one lens is reported', async () => {
    const screen = renderScreen();
    expect(screen.queryByTestId('lens-picker')).toBeNull();
    expect(
      screen.getByTestId('camera-view').props.selectedLens
    ).toBeUndefined();

    await reportLenses(screen, [lens(WIDE, 'Back Camera')]);
    expect(screen.queryByTestId('lens-picker')).toBeNull();
  });

  it('cycles Auto through the lenses and passes the choice to the camera', async () => {
    const screen = renderScreen();
    await reportLenses(screen, triplePhoneLenses);

    const picker = screen.getByTestId('lens-picker');
    expect(picker).toHaveTextContent('Auto');

    fireEvent.press(picker);
    expect(screen.getByTestId('lens-picker')).toHaveTextContent('Wide');
    expect(screen.getByTestId('camera-view').props.selectedLens).toBe(WIDE);

    fireEvent.press(screen.getByTestId('lens-picker'));
    expect(screen.getByTestId('lens-picker')).toHaveTextContent('Ultra Wide');
    expect(screen.getByTestId('camera-view').props.selectedLens).toBe(
      ULTRA_WIDE
    );

    fireEvent.press(screen.getByTestId('lens-picker'));
    expect(screen.getByTestId('lens-picker')).toHaveTextContent('Telephoto');

    fireEvent.press(screen.getByTestId('lens-picker'));
    expect(screen.getByTestId('lens-picker')).toHaveTextContent('Auto');
    expect(
      screen.getByTestId('camera-view').props.selectedLens
    ).toBeUndefined();
    await waitFor(async () => {
      expect(await AsyncStorage.getItem('@FoodScan:cameraLens')).toBeNull();
    });
  });

  it('restores a saved lens that the device still reports', async () => {
    await AsyncStorage.setItem('@FoodScan:cameraLens', ULTRA_WIDE);
    const screen = renderScreen();
    await reportLenses(screen, triplePhoneLenses);

    await waitFor(() => {
      expect(screen.getByTestId('camera-view').props.selectedLens).toBe(
        ULTRA_WIDE
      );
    });
    expect(screen.getByTestId('lens-picker')).toHaveTextContent('Ultra Wide');
  });

  it('falls back to Auto when the saved lens is not available', async () => {
    await AsyncStorage.setItem('@FoodScan:cameraLens', TELEPHOTO);
    const screen = renderScreen();
    await reportLenses(screen, [
      lens(WIDE, 'Back Camera'),
      lens(ULTRA_WIDE, 'Back Ultra Wide Camera'),
    ]);

    await waitFor(() => {
      expect(screen.getByTestId('lens-picker')).toHaveTextContent('Auto');
    });
    expect(
      screen.getByTestId('camera-view').props.selectedLens
    ).toBeUndefined();
  });

  it('does not show the picker or select a lens on Android', async () => {
    Platform.OS = 'android';
    await AsyncStorage.setItem('@FoodScan:cameraLens', ULTRA_WIDE);
    const screen = renderScreen();
    await reportLenses(screen, triplePhoneLenses);

    expect(screen.queryByTestId('lens-picker')).toBeNull();
    expect(
      screen.getByTestId('camera-view').props.selectedLens
    ).toBeUndefined();
    expect(
      screen.getByTestId('camera-view').props.onAvailableLensesChanged
    ).toBeUndefined();
  });
});
