import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import FastingSettingsScreen from '../../src/screens/FastingSettingsScreen';
import type { FastingPreferences } from '../../src/types/fasting';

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

// Each picker shows its options as buttons, so a test can choose one.
jest.mock('../../src/components/BottomSheetPicker', () => {
  const ReactModule = require('react');
  const { Pressable: MockPressable, Text: MockText } = require('react-native');
  return {
    __esModule: true,
    default: ({
      options,
      onSelect,
    }: {
      options: { label: string; value: string | number }[];
      onSelect: (value: string | number) => void;
    }) =>
      ReactModule.createElement(
        ReactModule.Fragment,
        null,
        ...options.map((option: { label: string; value: string | number }) =>
          ReactModule.createElement(
            MockPressable,
            {
              key: String(option.value),
              onPress: () => onSelect(option.value),
            },
            ReactModule.createElement(MockText, null, option.label)
          )
        )
      ),
  };
});

const basePreferences: FastingPreferences = {
  id: 'prefs',
  user_id: 'user-1',
  auto_calculate: true,
  default_protocol: '16:8 Leangains',
  target_fasting_hours: 16,
  target_eating_hours: 8,
  calorie_threshold: 50,
  pre_end_alert_minutes: 30,
  eating_window_alert: false,
};
let mockPreferences: FastingPreferences = basePreferences;

const mockMutate = jest.fn();
jest.mock('../../src/hooks/useFasting', () => ({
  useFastingPreferences: () => ({
    data: mockPreferences,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  }),
  useUpdateFastingPreferences: () => ({ mutate: mockMutate, isPending: false }),
}));

const renderScreen = () =>
  render(
    <FastingSettingsScreen
      {...({ navigation: {}, route: { params: {} } } as never)}
    />
  );

describe('FastingSettingsScreen meal duration (#4046)', () => {
  beforeEach(() => {
    mockMutate.mockClear();
    mockPreferences = basePreferences;
  });

  it('offers Off and 15 to 60 minutes while automatic fasting is on', () => {
    mockPreferences = { ...basePreferences, meal_duration_minutes: 0 };
    renderScreen();
    expect(screen.getByText('Meal duration')).toBeTruthy();
    for (const label of ['Off', '15 min', '30 min', '45 min', '60 min']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });

  it('saves the chosen duration', () => {
    mockPreferences = { ...basePreferences, meal_duration_minutes: 0 };
    renderScreen();
    fireEvent.press(screen.getByText('30 min'));
    fireEvent.press(screen.getByText('Save fasting settings'));
    expect(mockMutate).toHaveBeenCalledWith(
      expect.objectContaining({ meal_duration_minutes: 30 }),
      expect.anything()
    );
  });

  it('saves an untouched duration unchanged', () => {
    mockPreferences = { ...basePreferences, meal_duration_minutes: 45 };
    renderScreen();
    fireEvent.press(screen.getByText('Save fasting settings'));
    expect(mockMutate).toHaveBeenCalledWith(
      expect.objectContaining({ meal_duration_minutes: 45 }),
      expect.anything()
    );
  });

  it('hides the row while automatic fasting is off', () => {
    mockPreferences = {
      ...basePreferences,
      auto_calculate: false,
      meal_duration_minutes: 30,
    };
    renderScreen();
    expect(screen.queryByText('Meal duration')).toBeNull();
  });

  it('leaves the row out, and the field unsent, on a server without the setting', () => {
    renderScreen();
    expect(screen.queryByText('Meal duration')).toBeNull();
    fireEvent.press(screen.getByText('Save fasting settings'));
    expect(mockMutate.mock.calls[0][0]).not.toHaveProperty(
      'meal_duration_minutes'
    );
  });
});
