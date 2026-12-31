import React from 'react';
import { Alert } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import CustomCategoriesScreen from '../../src/screens/CustomCategoriesScreen';
import {
  useCustomCategories,
  useDeleteCustomCategory,
  useUpdateCustomCategory,
} from '../../src/hooks/useCustomMeasurements';
import { useMobileFeatures } from '../../src/hooks/useMobileFeatures';
import { usePreferences } from '../../src/hooks/usePreferences';
import { CustomCategoryArchiveUnsupportedError } from '../../src/services/api/measurementsApi';
import type { CustomCategory } from '../../src/types/customMeasurements';

jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));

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
  useUpdateCustomCategory: jest.fn(),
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

describe('CustomCategoriesScreen', () => {
  const remove = jest.fn();
  const update = jest.fn();
  afterEach(() => jest.restoreAllMocks());
  beforeEach(() => {
    jest.clearAllMocks();
    routinesOn = true;
    mockUseDeleteCustomCategory.mockReturnValue({
      mutateAsync: remove,
      isPending: false,
    } as never);
    jest.mocked(useUpdateCustomCategory).mockReturnValue({
      mutateAsync: update,
      isPending: false,
    } as never);
    mockUseMobileFeatures.mockReturnValue({
      isEnabled: (key: string) => key !== 'routines' || routinesOn,
    } as never);
    mockUsePreferences.mockReturnValue({
      preferences: { time_format: 'HH:mm' },
    } as never);
  });

  it('waits for a choice before hiding with history', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    renderScreen([category()]);
    fireEvent.press(screen.getByLabelText('Delete Brush Teeth'));
    expect(remove).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0]?.[2];
    expect(buttons?.map((b) => b.text)).toEqual([
      'Cancel',
      'Hide (keep history)',
      'Delete including history',
    ]);
    buttons?.[1]?.onPress?.();
    expect(remove).toHaveBeenCalledWith({ id: 'c1', mode: 'hide' });
  });

  it('requires a separate confirmation to delete readings', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    renderScreen([category()]);
    fireEvent.press(screen.getByLabelText('Delete Brush Teeth'));
    alert.mock.calls[0]?.[2]?.[2]?.onPress?.();
    expect(remove).not.toHaveBeenCalled();
    expect(alert.mock.calls[1]?.[1]).toBe(
      'This permanently deletes Brush Teeth and all measurements logged under it. This cannot be undone.'
    );
    const buttons = alert.mock.calls[1]?.[2];
    expect(buttons?.map((b) => b.text)).toEqual([
      'Cancel',
      'Delete permanently',
    ]);
    buttons?.[1]?.onPress?.();
    expect(remove).toHaveBeenCalledWith({
      id: 'c1',
      mode: 'delete_with_history',
    });
  });

  it('can restore a hidden category or confirm permanent deletion', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    renderScreen([category({ is_archived: true })]);
    expect(screen.getByText('Hidden')).toBeTruthy();
    expect(screen.queryByLabelText('Edit Brush Teeth')).toBeNull();
    expect(screen.getByText('Brush Teeth').props.numberOfLines).toBe(1);
    expect(screen.getByText('Show again').props.numberOfLines).toBe(1);
    expect(screen.getByLabelText('Delete Brush Teeth').props.hitSlop).toEqual({
      top: 8,
      bottom: 8,
      left: 10,
      right: 10,
    });
    fireEvent.press(screen.getByLabelText('Delete Brush Teeth'));
    expect(alert.mock.calls[0]?.[2]?.[1]?.text).toBe('Delete permanently');
    expect(remove).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('Show Brush Teeth again'));
    expect(update).toHaveBeenCalledWith({
      id: 'c1',
      payload: { is_archived: false },
    });
  });

  it('shows a server update error toast when hiding is unsupported by the server', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    remove.mockRejectedValueOnce(new CustomCategoryArchiveUnsupportedError());
    renderScreen([category()]);
    fireEvent.press(screen.getByLabelText('Delete Brush Teeth'));
    alert.mock.calls[0]?.[2]?.[1]?.onPress?.();
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith({
        type: 'error',
        text1: 'Server update required',
        text2:
          'Update your server before hiding categories so logged history is kept.',
      })
    );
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
