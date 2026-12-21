import React, { createRef } from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import CopyFromYesterdaySheet, {
  type CopyFromYesterdaySheetRef,
} from '../../src/components/CopyFromYesterdaySheet';
import { useCopyFromYesterday } from '../../src/hooks/useCopyFromYesterday';
import { initializeI18n } from '../../src/localization/i18n';
import {
  copyAllFoodEntriesFromYesterday,
  copyFoodEntriesFromYesterday,
} from '../../src/services/api/foodEntriesApi';
import {
  createQueryWrapper,
  createTestQueryClient,
} from '../hooks/queryTestUtils';

jest.mock('@gorhom/bottom-sheet', () => {
  const React = require('react') as typeof import('react');
  const { ScrollView } =
    require('react-native') as typeof import('react-native');
  return {
    BottomSheetModal: React.forwardRef(
      (
        {
          children,
          onDismiss,
        }: React.PropsWithChildren<{ onDismiss: () => void }>,
        ref
      ) => {
        const [visible, setVisible] = React.useState(false);
        React.useImperativeHandle(ref, () => ({
          present: () => setVisible(true),
          dismiss: () => {
            setVisible(false);
            onDismiss();
          },
        }));
        return visible ? children : null;
      }
    ),
    BottomSheetScrollView: ScrollView,
    BottomSheetBackdrop: () => null,
  };
});

jest.mock('../../src/services/api/foodEntriesApi', () => ({
  copyAllFoodEntriesFromYesterday: jest.fn(),
  copyFoodEntriesFromYesterday: jest.fn(),
}));

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: async () => null,
}));

let mockChoiceReady = true;
let mockRetry: (() => void) | undefined;
jest.mock('../../src/hooks/useCopyTime', () => ({
  useCopyTime: () => ({
    visible: mockChoiceReady,
    retry: mockRetry,
    enabled: mockChoiceReady,
    change: jest.fn(),
  }),
}));

jest.mock('../../src/hooks/useMealTypes', () => ({
  useMealTypes: jest.fn(),
}));
jest.mock('../../src/hooks/useDailySummary', () => ({
  useDailySummary: jest.fn(),
}));

const useMealTypesMock = require('../../src/hooks/useMealTypes')
  .useMealTypes as jest.Mock;
const useDailySummaryMock = require('../../src/hooks/useDailySummary')
  .useDailySummary as jest.Mock;

const mealTypes = [
  { id: 'breakfast-id', name: 'Breakfast', user_id: null },
  { id: 'lunch-id', name: 'Lunch', user_id: null },
];

function presentWithMutation() {
  const ref = createRef<CopyFromYesterdaySheetRef>();
  function Sheet() {
    const { copyFromYesterday, isPending } = useCopyFromYesterday();
    return (
      <CopyFromYesterdaySheet
        ref={ref}
        onCopy={copyFromYesterday}
        isPending={isPending}
      />
    );
  }
  const view = render(<Sheet />, {
    wrapper: createQueryWrapper(createTestQueryClient()),
  });
  act(() => ref.current?.present('2026-11-20'));
  fireEvent.press(view.getByLabelText('Lunch'));
  return view;
}

describe('CopyFromYesterdaySheet', () => {
  beforeEach(async () => {
    mockChoiceReady = true;
    mockRetry = undefined;
    await initializeI18n('en');
    jest.clearAllMocks();
    useMealTypesMock.mockReturnValue({
      mealTypes,
      defaultMealTypeId: 'breakfast-id',
    });
    // Source day has entries for Breakfast and Lunch; Dinner is absent.
    useDailySummaryMock.mockReturnValue({
      summary: {
        foodEntries: [{ meal_type: 'Breakfast' }, { meal_type: 'Lunch' }],
      },
      isLoading: false,
    });
  });

  it.each(['Copy Selected', 'Copy All'])(
    'dismisses only after %s succeeds',
    async (action) => {
      const view = presentWithMutation();
      fireEvent.press(view.getByLabelText(action));
      expect(view.getByText('Copy from yesterday')).toBeTruthy();
      await waitFor(() =>
        expect(Toast.show).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'success' })
        )
      );
      expect(view.queryByText('Copy from yesterday')).toBeNull();
    }
  );

  it.each(['Copy Selected', 'Copy All'])(
    'keeps the sheet open and both meals checked when %s fails',
    async (action) => {
      const error = new Error('Copy failed');
      if (action === 'Copy Selected') {
        // Breakfast copies successfully before Lunch fails.
        jest
          .mocked(copyFoodEntriesFromYesterday)
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(error);
      } else {
        jest
          .mocked(copyAllFoodEntriesFromYesterday)
          .mockRejectedValueOnce(error);
      }
      const view = presentWithMutation();
      fireEvent.press(view.getByLabelText(action));
      await waitFor(() =>
        expect(Toast.show).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'error' })
        )
      );
      expect(view.getByLabelText('Breakfast')).toBeChecked();
      expect(view.getByLabelText('Lunch')).toBeChecked();
    }
  );

  it('ignores a late success after reopening the sheet for the same day', () => {
    const onCopy = jest.fn();
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(<CopyFromYesterdaySheet ref={ref} onCopy={onCopy} />);
    act(() => ref.current?.present('2026-11-20'));
    fireEvent.press(view.getByLabelText('Copy Selected'));
    act(() => ref.current?.dismiss());
    act(() => ref.current?.present('2026-11-20'));
    act(() => onCopy.mock.calls[0][1].onSuccess());
    expect(view.getByText('Copy from yesterday')).toBeTruthy();
  });

  it('renders the meal list with the default meal pre-checked', () => {
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(
      <CopyFromYesterdaySheet ref={ref} onCopy={jest.fn()} />
    );
    act(() => ref.current?.present('2026-11-20'));

    expect(view.getByText('Copy from yesterday')).toBeTruthy();
    expect(view.getByText('Breakfast')).toBeTruthy();
    expect(view.getByText('Lunch')).toBeTruthy();
    // The default meal (Breakfast) starts checked.
    expect(
      view.getByTestId('copy-yesterday-meal-breakfast-id').props
        .accessibilityState
    ).toEqual({
      checked: true,
      disabled: false,
    });
    expect(
      view.getByTestId('copy-yesterday-meal-lunch-id').props.accessibilityState
    ).toEqual({
      checked: false,
      disabled: false,
    });
  });

  it('waits for the saved choice only for a single meal', () => {
    mockChoiceReady = false;
    const onCopy = jest.fn();
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(<CopyFromYesterdaySheet ref={ref} onCopy={onCopy} />);
    act(() => ref.current?.present('2026-11-20'));
    fireEvent.press(view.getByLabelText('Copy Selected'));
    expect(onCopy).not.toHaveBeenCalled();
    fireEvent.press(view.getByTestId('copy-yesterday-meal-lunch-id'));
    fireEvent.press(view.getByLabelText('Copy Selected'));
    expect(onCopy.mock.calls[0][0].mealIds).toHaveLength(2);
  });

  it('offers preference retry only when copying a single meal', () => {
    mockChoiceReady = false;
    mockRetry = jest.fn();
    const onCopy = jest.fn();
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(<CopyFromYesterdaySheet ref={ref} onCopy={onCopy} />);
    act(() => ref.current?.present('2026-11-20'));
    fireEvent.press(view.getByText('Retry'));
    expect(mockRetry).toHaveBeenCalledTimes(1);
    expect(onCopy).not.toHaveBeenCalled();
    fireEvent.press(view.getByTestId('copy-yesterday-meal-lunch-id'));
    expect(view.queryByText('Retry')).toBeNull();
  });

  it('applies the remembered time choice to one meal only', () => {
    const onCopy = jest.fn();
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(<CopyFromYesterdaySheet ref={ref} onCopy={onCopy} />);
    act(() => ref.current?.present('2026-11-20'));
    expect(
      view.getByText('Set eaten time to the current time of day')
    ).toBeTruthy();
    fireEvent.press(view.getByLabelText('Copy Selected'));
    expect(onCopy.mock.calls[0][0]).toEqual({
      kind: 'selected',
      mealIds: ['breakfast-id'],
      targetDate: '2026-11-20',
      useCurrentTime: true,
    });
  });

  it('copies the selected meals by id into the target date', () => {
    const onCopy = jest.fn();
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(<CopyFromYesterdaySheet ref={ref} onCopy={onCopy} />);
    act(() => ref.current?.present('2026-11-20'));

    // Check Lunch in addition to the pre-checked Breakfast.
    fireEvent.press(view.getByTestId('copy-yesterday-meal-lunch-id'));
    fireEvent.press(view.getByLabelText('Copy Selected'));

    expect(onCopy.mock.calls[0][0]).toEqual({
      kind: 'selected',
      mealIds: ['breakfast-id', 'lunch-id'],
      targetDate: '2026-11-20',
    });
  });

  it('copies the whole day with a single request', () => {
    const onCopy = jest.fn();
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(<CopyFromYesterdaySheet ref={ref} onCopy={onCopy} />);
    act(() => ref.current?.present('2026-11-20'));

    fireEvent.press(view.getByLabelText('Copy All'));

    expect(onCopy.mock.calls[0][0]).toEqual({
      kind: 'all',
      targetDate: '2026-11-20',
    });
  });

  it('shows the empty-source message and blocks both copy actions when the source is empty', () => {
    useDailySummaryMock.mockReturnValue({
      summary: { foodEntries: [] },
      isLoading: false,
    });
    const onCopy = jest.fn();
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(<CopyFromYesterdaySheet ref={ref} onCopy={onCopy} />);
    act(() => ref.current?.present('2026-11-20'));

    // With no source entries the meal list is replaced by a message.
    expect(
      view.getByText('There is nothing to copy from yesterday.')
    ).toBeTruthy();
    expect(view.queryByTestId('copy-yesterday-meal-breakfast-id')).toBeNull();

    // Both copy actions are disabled: nothing selected, nothing to copy all.
    fireEvent.press(view.getByLabelText('Copy Selected'));
    expect(onCopy).not.toHaveBeenCalled();
    fireEvent.press(view.getByLabelText('Copy All'));
    expect(onCopy).not.toHaveBeenCalled();
  });

  it('leaves the default meal unchecked when only another meal has entries', () => {
    useDailySummaryMock.mockReturnValue({
      summary: { foodEntries: [{ meal_type: 'Lunch' }] },
      isLoading: false,
    });
    const onCopy = jest.fn();
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(<CopyFromYesterdaySheet ref={ref} onCopy={onCopy} />);
    act(() => ref.current?.present('2026-11-20'));

    expect(
      view.getByRole('checkbox', { name: 'Breakfast', checked: false })
    ).toBeDisabled();
    expect(view.getByLabelText('Copy Selected')).toBeDisabled();

    fireEvent.press(view.getByRole('checkbox', { name: 'Lunch' }));
    fireEvent.press(view.getByLabelText('Copy Selected'));
    expect(onCopy.mock.calls[0][0].mealIds).toEqual(['lunch-id']);
  });

  it('disables a single meal with no source entries while keeping the rest selectable', () => {
    useDailySummaryMock.mockReturnValue({
      summary: { foodEntries: [{ meal_type: 'Breakfast' }] },
      isLoading: false,
    });
    const onCopy = jest.fn();
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(<CopyFromYesterdaySheet ref={ref} onCopy={onCopy} />);
    act(() => ref.current?.present('2026-11-20'));

    // Breakfast has source entries (and is the pre-checked default); Lunch does not.
    expect(
      view.getByTestId('copy-yesterday-meal-breakfast-id').props
        .accessibilityState
    ).toEqual({
      checked: true,
      disabled: false,
    });
    expect(
      view.getByTestId('copy-yesterday-meal-lunch-id').props.accessibilityState
    ).toEqual({
      checked: false,
      disabled: true,
    });
    // Pressing the disabled lunch does nothing; Copy Selected carries only Breakfast.
    fireEvent.press(view.getByTestId('copy-yesterday-meal-lunch-id'));
    fireEvent.press(view.getByLabelText('Copy Selected'));
    expect(onCopy.mock.calls[0][0]).toEqual({
      kind: 'selected',
      mealIds: ['breakfast-id'],
      useCurrentTime: true,
      targetDate: '2026-11-20',
    });
  });

  it('renders the pending label while copying', () => {
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(
      <CopyFromYesterdaySheet ref={ref} isPending onCopy={jest.fn()} />
    );
    act(() => ref.current?.present('2026-11-20'));

    expect(view.getByText('Copying...')).toBeTruthy();
  });

  it('disables Copy Selected while the source summary is loading', () => {
    useDailySummaryMock.mockReturnValue({
      summary: undefined,
      isLoading: true,
    });
    const onCopy = jest.fn();
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(<CopyFromYesterdaySheet ref={ref} onCopy={onCopy} />);
    act(() => ref.current?.present('2026-11-20'));

    // The pre-checked meal keeps checkedIds nonempty, but the button is disabled
    // until availability is known, so pressing it copies nothing.
    fireEvent.press(view.getByLabelText('Copy Selected'));
    expect(onCopy).not.toHaveBeenCalled();
  });

  it('shows an error and retry when the source summary fails to load', () => {
    const refetch = jest.fn();
    useDailySummaryMock.mockReturnValue({
      summary: undefined,
      isLoading: false,
      isError: true,
      refetch,
    });
    const ref = createRef<CopyFromYesterdaySheetRef>();
    const view = render(
      <CopyFromYesterdaySheet ref={ref} onCopy={jest.fn()} />
    );
    act(() => ref.current?.present('2026-11-20'));

    expect(view.getByText('Could not load yesterday’s meals.')).toBeTruthy();
    // The meal list is not shown and Copy All is blocked.
    expect(view.queryByTestId('copy-yesterday-meal-breakfast-id')).toBeNull();
    fireEvent.press(view.getByLabelText('Retry'));
    expect(refetch).toHaveBeenCalled();
  });
});
