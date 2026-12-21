import React, { createRef } from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import CopyMealSheet, {
  type CopyMealSheetRef,
} from '../../src/components/CopyMealSheet';
import i18n, { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/hooks/useCopyTime', () => ({
  useCopyTime: () => ({ visible: false, enabled: false, change: jest.fn() }),
}));

jest.mock('../../src/hooks/useMealTypes', () => ({
  useMealTypes: () => ({
    mealTypes: [
      { id: 'breakfast-id', name: 'Breakfast', user_id: null },
      { id: 'lunch-id', name: 'Lunch', user_id: null },
    ],
  }),
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({
    preferences: { first_day_of_week: 0 },
    isLoading: false,
    isError: false,
    error: null,
    refetch: jest.fn(),
  }),
}));

// The calendar itself is the library's; these tests only need its answers.
jest.mock('react-native-ui-datepicker', () => {
  const { Text, TouchableOpacity, View } = require('react-native');
  return {
    __esModule: true,
    default: (props: { mode: string; onChange: (change: unknown) => void }) => (
      <View>
        <Text>{`calendar-${props.mode}`}</Text>
        <TouchableOpacity
          testID="pick-days"
          onPress={() =>
            props.onChange({
              dates: ['2026-05-18', '2026-05-16', '2026-05-15', '2026-05-16'],
            })
          }
        />
      </View>
    ),
  };
});

describe('CopyMealSheet several days (#2920)', () => {
  beforeEach(async () => {
    await initializeI18n('en');
    await i18n.changeLanguage('en');
  });

  it('copies a whole meal to every picked day but its own slot, in date order', () => {
    const onCopy = jest.fn();
    const onCopyMany = jest.fn();
    const ref = createRef<CopyMealSheetRef>();
    const view = render(
      <CopyMealSheet ref={ref} onCopy={onCopy} onCopyMany={onCopyMany} />
    );
    act(() => ref.current?.present('2026-05-15', 'breakfast-id', 'Breakfast'));

    expect(view.getByText('calendar-single')).toBeTruthy();
    fireEvent(view.getByLabelText('Several days'), 'valueChange', true);
    expect(view.getByText('calendar-multiple')).toBeTruthy();
    fireEvent.press(view.getByTestId('pick-days'));
    // 2026-05-15 is the meal's own day and slot, so it is left out.
    fireEvent.press(view.getByLabelText('Copy to 2 days'));

    expect(onCopy).not.toHaveBeenCalled();
    expect(onCopyMany).toHaveBeenCalledWith([
      {
        sourceDate: '2026-05-15',
        sourceMealType: 'Breakfast',
        targetDate: '2026-05-16',
        targetMealType: 'Breakfast',
      },
      {
        sourceDate: '2026-05-15',
        sourceMealType: 'Breakfast',
        targetDate: '2026-05-18',
        targetMealType: 'Breakfast',
      },
    ]);
  });

  it('does not offer several days for a single food', () => {
    const ref = createRef<CopyMealSheetRef>();
    const view = render(
      <CopyMealSheet ref={ref} onCopy={jest.fn()} onCopyMany={jest.fn()} />
    );
    act(() =>
      ref.current?.present('2026-05-15', 'breakfast-id', 'Breakfast', {
        foodName: 'Toast',
      })
    );
    expect(view.queryByLabelText('Several days')).toBeNull();
  });
});
