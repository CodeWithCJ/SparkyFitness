import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import Toast from 'react-native-toast-message';

jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));
jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});
jest.mock('../../src/components/BottomSheetPicker', () => 'BottomSheetPicker');
jest.mock('../../src/components/TimeSheet', () => 'TimeSheet');
jest.mock('../../src/components/FormScreenChrome', () => {
  const ReactModule = require('react');
  const { Pressable, Text } = require('react-native');
  return {
    FooterSaveBar: ({
      onPress,
      disabled,
    }: {
      onPress: () => void;
      disabled?: boolean;
    }) =>
      ReactModule.createElement(
        Pressable,
        {
          onPress,
          disabled,
          accessibilityRole: 'button',
          testID: 'save-button',
        },
        ReactModule.createElement(Text, null, 'Save')
      ),
  };
});
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => true }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({
    preferences: { first_day_of_week: 1, time_format: 'HH:mm' },
  }),
}));
jest.mock('../../src/hooks/useCustomMeasurements', () => ({
  useCustomCategories: jest.fn(),
  useCreateCustomCategory: jest.fn(),
  useUpdateCustomCategory: jest.fn(),
}));

import CustomCategoryEditScreen from '../../src/screens/CustomCategoryEditScreen';
import {
  useCreateCustomCategory,
  useCustomCategories,
  useUpdateCustomCategory,
} from '../../src/hooks/useCustomMeasurements';

const mockUseCustomCategories = jest.mocked(useCustomCategories);
const mockUseCreate = jest.mocked(useCreateCustomCategory);
const mockUseUpdate = jest.mocked(useUpdateCustomCategory);

const navigation = { navigate: jest.fn(), goBack: jest.fn() };
const createAsync = jest.fn();
const updateAsync = jest.fn();

const category = (over: Record<string, unknown> = {}) => ({
  id: 'c1',
  name: 'Brush teeth',
  display_name: 'Brush teeth',
  measurement_type: 'yes/no',
  frequency: 'Daily',
  data_type: 'boolean',
  is_routine: true,
  routine_group: 'Care',
  notes: 'Soft brush',
  schedule_type: 'every_n_days',
  schedule_days_of_week: null,
  schedule_interval_days: 3,
  schedule_start_date: '2026-12-20',
  reminder_times: ['08:00'],
  ...over,
});

function renderScreen(categories: ReturnType<typeof category>[], id = 'c1') {
  mockUseCustomCategories.mockReturnValue({
    data: categories,
    isLoading: false,
  } as never);
  return render(
    <CustomCategoryEditScreen
      navigation={navigation as never}
      route={{ params: { categoryId: id } } as never}
    />
  );
}

describe('CustomCategoryEditScreen routine section', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    createAsync.mockResolvedValue({});
    updateAsync.mockResolvedValue({});
    mockUseCreate.mockReturnValue({
      mutateAsync: createAsync,
      isPending: false,
    } as never);
    mockUseUpdate.mockReturnValue({
      mutateAsync: updateAsync,
      isPending: false,
    } as never);
  });

  it('saves schedule and reminder fields for a routine', async () => {
    renderScreen([category()]);
    expect(screen.getByTestId('routine-switch')).toBeTruthy();
    expect(screen.getByTestId('routine-interval-input').props.value).toBe('3');
    expect(screen.getByTestId('routine-reminder-0')).toBeTruthy();

    fireEvent.changeText(
      screen.getByTestId('routine-notes-input'),
      'Use the soft brush'
    );
    fireEvent.press(screen.getByTestId('save-button'));

    await waitFor(() => expect(updateAsync).toHaveBeenCalledTimes(1));
    expect(updateAsync).toHaveBeenCalledWith({
      id: 'c1',
      payload: expect.objectContaining({
        data_type: 'boolean',
        is_routine: true,
        routine_group: 'Care',
        notes: 'Use the soft brush',
        schedule_type: 'every_n_days',
        schedule_interval_days: 3,
        schedule_start_date: '2026-12-20',
        reminder_times: ['08:00'],
        schedule_days_of_week: null,
      }),
    });
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('shows no routine section for a numeric category', () => {
    renderScreen([category({ data_type: 'numeric', is_routine: false })]);
    expect(screen.queryByTestId('routine-switch')).toBeNull();
  });

  it('refuses to save specific days with no weekday picked', async () => {
    renderScreen([
      category({ schedule_type: 'specific_days', schedule_days_of_week: [] }),
    ]);
    fireEvent.press(screen.getByTestId('save-button'));
    await waitFor(() => expect(Toast.show).toHaveBeenCalled());
    expect(updateAsync).not.toHaveBeenCalled();
  });
});
