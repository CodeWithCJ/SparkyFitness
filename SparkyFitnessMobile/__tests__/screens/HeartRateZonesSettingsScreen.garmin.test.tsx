import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { HeartRateZonesResponse } from '@workspace/shared';
import Toast from 'react-native-toast-message';
import HeartRateZonesSettingsScreen from '../../src/screens/HeartRateZonesSettingsScreen';

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

const mockRead = jest.fn();
const mockGarmin = jest.fn();
const mockUseHeartRateZones = jest.fn();
jest.mock('../../src/hooks/useHeartRateZones', () => ({
  useHeartRateZones: () => mockUseHeartRateZones(),
  useUpdateHeartRateZones: () => ({ mutate: jest.fn(), isPending: false }),
  useGarminHeartRateZones: () => mockGarmin(),
}));

const mockNavigation = { goBack: jest.fn(), setOptions: jest.fn() } as any;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

const response = (resting: number | null = null): HeartRateZonesResponse => ({
  settings: {
    max_heart_rate: 180,
    resting_heart_rate: resting,
    method: 'percent_max',
    custom_floors: null,
    display_zones: 5,
  },
  resolved: {
    max_hr: 180,
    max_hr_source: 'user',
    resting_hr: resting,
    method: 'percent_max',
    effective_method: 'percent_max',
    zones: [
      { zone: 1, lower_bpm: 90, upper_bpm: 107 },
      { zone: 2, lower_bpm: 108, upper_bpm: 125 },
      { zone: 3, lower_bpm: 126, upper_bpm: 143 },
      { zone: 4, lower_bpm: 144, upper_bpm: 161 },
      { zone: 5, lower_bpm: 162, upper_bpm: null },
    ],
  },
});

const renderScreen = () =>
  render(
    <HeartRateZonesSettingsScreen
      navigation={mockNavigation}
      route={{ params: undefined } as any}
    />
  );

describe('HeartRateZonesSettingsScreen Garmin import', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseHeartRateZones.mockReturnValue({
      zones: response(),
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockGarmin.mockReturnValue({ linked: true, read: mockRead });
  });

  it('hides the button when Garmin is not linked', () => {
    mockGarmin.mockReturnValue({ linked: false, read: mockRead });
    const { queryByTestId } = renderScreen();
    expect(queryByTestId('heart-rate-zones-garmin')).toBeNull();
  });

  it('fills custom floors, max and resting heart rate from Garmin', async () => {
    mockRead.mockResolvedValue({
      sport: 'RUNNING',
      max_heart_rate: 190,
      resting_heart_rate: 50,
      custom_floors: [95, 115, 133, 152, 171],
    });
    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('heart-rate-zones-garmin'));
    await waitFor(() =>
      expect(getByTestId('heart-rate-zones-floor-1').props.value).toBe('95')
    );
    expect(getByTestId('heart-rate-zones-floor-5').props.value).toBe('171');
    expect(getByTestId('heart-rate-zones-max-input').props.value).toBe('190');
    expect(getByTestId('heart-rate-zones-resting-input').props.value).toBe(
      '50'
    );
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        text1: 'Garmin zones filled in. Save to keep them.',
      })
    );
  });

  it('keeps a resting heart rate the person already entered', async () => {
    mockUseHeartRateZones.mockReturnValue({
      zones: response(48),
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockRead.mockResolvedValue({
      sport: 'DEFAULT',
      max_heart_rate: null,
      resting_heart_rate: 60,
      custom_floors: [90, 110, 130, 150, 170],
    });
    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('heart-rate-zones-garmin'));
    await waitFor(() =>
      expect(getByTestId('heart-rate-zones-floor-1').props.value).toBe('90')
    );
    expect(getByTestId('heart-rate-zones-resting-input').props.value).toBe(
      '48'
    );
    expect(getByTestId('heart-rate-zones-max-input').props.value).toBe('180');
  });

  it('shows an error when Garmin has no zones', async () => {
    mockRead.mockRejectedValue(new Error('404'));
    const { getByTestId, queryByTestId } = renderScreen();
    fireEvent.press(getByTestId('heart-rate-zones-garmin'));
    await waitFor(() =>
      expect(getByTestId('heart-rate-zones-error')).toBeTruthy()
    );
    expect(queryByTestId('heart-rate-zones-floor-1')).toBeNull();
  });
});
