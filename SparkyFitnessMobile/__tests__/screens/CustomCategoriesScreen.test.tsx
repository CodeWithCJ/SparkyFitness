import React from 'react';
import { render, screen } from '@testing-library/react-native';
import CustomCategoriesScreen from '../../src/screens/CustomCategoriesScreen';
import {
  useCustomCategories,
  useDeleteCustomCategory,
} from '../../src/hooks/useCustomMeasurements';
import { useMobileFeatures } from '../../src/hooks/useMobileFeatures';
import { usePreferences } from '../../src/hooks/usePreferences';
import type { CustomCategory } from '../../src/types/customMeasurements';

jest.mock('../../src/components/ServerGate', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: () => <View testID="icon" />,
  };
});
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/hooks/useCustomMeasurements', () => ({
  useCustomCategories: jest.fn(),
  useDeleteCustomCategory: jest.fn(),
}));
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: jest.fn(),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(),
}));

const mockUseCustomCategories = jest.mocked(useCustomCategories);
const mockUseDeleteCustomCategory = jest.mocked(useDeleteCustomCategory);
const mockUseMobileFeatures = jest.mocked(useMobileFeatures);
const mockUsePreferences = jest.mocked(usePreferences);

let routinesOn = true;

const category = (overrides: Partial<CustomCategory> = {}): CustomCategory => ({
  id: 'c1',
  name: 'cat',
  display_name: 'Brush Teeth',
  measurement_type: 'Flag',
  frequency: 'Daily',
  data_type: 'boolean',
  updated_at: undefined,
  ...overrides,
});

const renderScreen = (categories: CustomCategory[]) => {
  mockUseCustomCategories.mockReturnValue({
    data: categories,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  } as never);
  return render(
    <CustomCategoriesScreen
      navigation={{ navigate: jest.fn(), goBack: jest.fn() } as never}
      route={{ params: undefined } as never}
    />
  );
};

describe('CustomCategoriesScreen routine summary', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    routinesOn = true;
    mockUseDeleteCustomCategory.mockReturnValue({
      mutateAsync: jest.fn(),
      isPending: false,
    } as never);
    mockUseMobileFeatures.mockReturnValue({
      isEnabled: (key: string) => key !== 'routines' || routinesOn,
    } as never);
    mockUsePreferences.mockReturnValue({
      preferences: { time_format: 'HH:mm' },
    } as never);
  });

  it('shows the routine group, schedule and reminder times in the list', () => {
    renderScreen([
      category({
        id: 'b1',
        is_routine: true,
        routine_group: 'Care',
        schedule_type: 'specific_days',
        schedule_days_of_week: [1, 3, 5],
        reminder_times: ['08:00', '21:00'],
      }),
      category({
        id: 'b2',
        name: 'Face mask',
        display_name: 'Face mask',
        is_routine: true,
        schedule_type: 'every_n_days',
        schedule_interval_days: 3,
      }),
      category({
        id: 'n1',
        name: 'Waist',
        display_name: 'Waist',
        measurement_type: 'cm',
        data_type: 'numeric',
        frequency: 'All',
      }),
    ]);

    expect(
      screen.getByText(
        'Routine • Care • Mon, Wed, Fri • Reminder times: 08:00, 21:00'
      )
    ).toBeTruthy();
    expect(screen.getByText('Routine • Every 3 days')).toBeTruthy();
    expect(screen.getAllByText(/Routine •/)).toHaveLength(2);
    expect(
      screen.getByLabelText(
        'Edit Brush Teeth, Routine, Care, Mon, Wed, Fri, Reminder times: 08:00, 21:00'
      )
    ).toBeTruthy();
  });

  it('shows every day for a daily routine with no group or reminders', () => {
    renderScreen([
      category({
        id: 'b1',
        is_routine: true,
        schedule_type: 'daily',
      }),
    ]);

    expect(screen.getByText('Routine • Every day')).toBeTruthy();
  });

  it('hides the routine summary while the routines feature is off', () => {
    routinesOn = false;
    renderScreen([
      category({
        id: 'b1',
        is_routine: true,
        routine_group: 'Care',
        schedule_type: 'daily',
        reminder_times: ['08:00'],
      }),
    ]);

    expect(screen.queryByText(/Routine •/)).toBeNull();
    expect(screen.getByText('Brush Teeth')).toBeTruthy();
  });
});
