import React, { createRef } from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import CopyMealSheet, {
  type CopyMealSheetRef,
} from '../../src/components/CopyMealSheet';
import { getTodayDate, addDays } from '../../src/utils/dateUtils';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { catalogText } from '../helpers/catalogText';

const mockDateChoice = { visible: true, enabled: false, change: jest.fn() };
const mockShortcut = {
  visible: true,
  enabled: false,
  skipPrompt: true,
  change: jest.fn(),
};
jest.mock('../../src/hooks/useCopyTime', () => ({
  useCopyTime: (tool: string) =>
    tool === 'date' ? mockDateChoice : mockShortcut,
}));

jest.mock('../../src/hooks/useMealTypes', () => ({
  useMealTypes: jest.fn(),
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

const defaultMealTypes = [
  { id: 'breakfast-id', name: 'Breakfast', user_id: null },
  { id: 'brunch-id', name: 'Brunch', user_id: 'user1' },
];

const ambiguousMealTypes = [
  { id: 'breakfast-id', name: 'Breakfast', user_id: null },
  { id: 'breakfast-custom', name: 'Breakfast', user_id: 'user2' },
  { id: 'brunch-id', name: 'Brunch', user_id: 'user1' },
];

describe('CopyMealSheet', () => {
  const useMealTypesMock = require('../../src/hooks/useMealTypes')
    .useMealTypes as jest.Mock;

  beforeEach(async () => {
    await initializeI18n('en');
    await i18n.changeLanguage('en');
    jest.clearAllMocks();
    mockDateChoice.enabled = false;
    mockDateChoice.visible = true;
    useMealTypesMock.mockReturnValue({
      mealTypes: defaultMealTypes,
      allMealTypes: defaultMealTypes,
    });
  });

  it('renders the meal copy controls with English labels', () => {
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={jest.fn()} />);
    act(() =>
      ref.current?.present(getTodayDate(), 'breakfast-id', 'Breakfast')
    );
    expect(view.getByText('Copy meal: Breakfast')).toBeTruthy();
    expect(view.getByText(/^Source date:/)).toBeTruthy();
    expect(view.getByText('Target date')).toBeTruthy();
    expect(view.getByText('Target meal')).toBeTruthy();
    expect(view.getByText('Brunch')).toBeTruthy();
    expect(view.getByText('Copy')).toBeTruthy();
  });

  it('updates copy controls when the mounted sheet changes languages', async () => {
    await i18n.changeLanguage('pl');
    const ref = createRef<CopyMealSheetRef>();
    const screen = render(<CopyMealSheet ref={ref} onCopy={jest.fn()} />);
    act(() =>
      ref.current?.present(getTodayDate(), 'breakfast-id', 'Breakfast')
    );

    const plBreakfastTitle = catalogText('pl', 'copyMeal.title', {
      meal: catalogText('pl', 'mealTypes.breakfast'),
    });
    expect(screen.getByText(plBreakfastTitle)).toBeTruthy();
    expect(
      screen.getByText(catalogText('pl', 'copyMeal.targetDate'))
    ).toBeTruthy();
    expect(
      screen.getByText(catalogText('pl', 'copyMeal.targetMeal'))
    ).toBeTruthy();
    expect(screen.getByText(catalogText('pl', 'copyMeal.copy'))).toBeTruthy();

    await act(async () => {
      await i18n.changeLanguage('en');
    });
    expect(screen.getByText('Copy meal: Breakfast')).toBeTruthy();
    expect(screen.getByText('Target date')).toBeTruthy();
    expect(screen.getByText('Target meal')).toBeTruthy();
    expect(screen.getByText('Copy')).toBeTruthy();

    await act(async () => {
      await i18n.changeLanguage('pl');
    });
    expect(screen.getByText(plBreakfastTitle)).toBeTruthy();
    expect(screen.getByText(catalogText('pl', 'copyMeal.copy'))).toBeTruthy();
  });

  it('keeps custom meal types literal and preserves the copy payload and disabled same slot', () => {
    const onCopy = jest.fn();
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />);
    const sourceDate = addDays(getTodayDate(), -2);
    act(() => ref.current?.present(sourceDate, 'brunch-id', 'Brunch'));
    expect(view.getByText('Copy meal: Brunch')).toBeTruthy();
    const copyButton = view.getByLabelText('Copy');
    fireEvent.press(copyButton);
    expect(onCopy).not.toHaveBeenCalled();
    fireEvent.press(view.getByLabelText('Breakfast'));
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy).toHaveBeenCalledWith(
      {
        sourceDate,
        sourceMealType: 'brunch-id',
        targetDate: sourceDate,
        targetMealType: 'breakfast-id',
      },
      expect.objectContaining({ targetMealTypeId: expect.any(String) })
    );
  });

  it('renders the pending label while copying', () => {
    const ref = createRef<CopyMealSheetRef>();
    const view = render(
      <CopyMealSheet ref={ref} isPending onCopy={jest.fn()} />
    );
    act(() =>
      ref.current?.present(getTodayDate(), 'breakfast-id', 'Breakfast')
    );
    expect(view.getByText('Copying...')).toBeTruthy();
  });

  it('distinguishes two categories with the same name on both sides of a copy', () => {
    useMealTypesMock.mockReturnValue({
      mealTypes: ambiguousMealTypes,
      allMealTypes: ambiguousMealTypes,
    });
    const onCopy = jest.fn();
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />);
    act(() =>
      ref.current?.present(getTodayDate(), 'breakfast-custom', 'Breakfast')
    );
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy).not.toHaveBeenCalled();
    fireEvent.press(view.getByLabelText('Breakfast (Default)'));
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceMealType: 'breakfast-custom',
        targetMealType: 'breakfast-id',
      }),
      expect.anything()
    );
  });

  it.each([
    {
      role: 'source',
      hiddenId: 'breakfast-custom',
      sourceId: 'breakfast-custom',
      sourceName: 'Breakfast',
      target: 'Brunch',
    },
    {
      role: 'target',
      hiddenId: 'breakfast-id',
      sourceId: 'brunch-id',
      sourceName: 'Brunch',
      target: 'Breakfast',
    },
  ])(
    'uses IDs even when a hidden category makes the $role name ambiguous',
    ({ hiddenId, sourceId, sourceName, target }) => {
      useMealTypesMock.mockReturnValue({
        mealTypes: ambiguousMealTypes.filter((mt) => mt.id !== hiddenId),
        allMealTypes: ambiguousMealTypes,
      });
      const onCopy = jest.fn();
      const ref = createRef<CopyMealSheetRef>();
      const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />);
      act(() => ref.current?.present(getTodayDate(), sourceId, sourceName));

      expect(view.getAllByLabelText('Breakfast')).toHaveLength(1);
      fireEvent.press(view.getByLabelText(target));
      fireEvent.press(view.getByLabelText('Copy'));

      expect(onCopy).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceMealType: sourceId,
          targetMealType:
            target === 'Brunch' ? 'brunch-id' : 'breakfast-custom',
        }),
        expect.anything()
      );
    }
  );

  it('resolves the source title by ID: a custom type named breakfast stays literal', () => {
    useMealTypesMock.mockReturnValue({
      mealTypes: [
        { id: 'breakfast-id', name: 'Breakfast', user_id: null },
        // A CUSTOM type deliberately named with a lowercase system key.
        { id: 'breakfast-custom', name: 'breakfast', user_id: 'user2' },
      ],
    });
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={jest.fn()} />);
    // Source id = the CUSTOM type -> its literal name wins, never the system
    // "Breakfast" label, and never the first same-named item.
    act(() =>
      ref.current?.present(getTodayDate(), 'breakfast-custom', 'breakfast')
    );
    expect(view.getByText('Copy meal: breakfast (Custom)')).toBeTruthy();
    expect(view.queryByText('Copy meal: Breakfast')).toBeNull();
  });

  it('keeps the historical source name and requires a visible target after changing days', () => {
    const onCopy = jest.fn();
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />);
    const sourceDate = addDays(getTodayDate(), -1);
    act(() => ref.current?.present(sourceDate, 'hidden-id', 'my old meal'));
    fireEvent.press(view.getByTestId('copy-meal-quick-today'));
    expect(view.getByText('Copy meal: my old meal')).toBeTruthy();
    expect(view.getByLabelText('Copy')).toBeDisabled();
    expect(view.getByText('Choose a target meal')).toBeTruthy();
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy).not.toHaveBeenCalled();

    fireEvent.press(view.getByLabelText('Breakfast'));
    expect(view.getByText('Target meal')).toBeTruthy();
    expect(view.getByLabelText('Copy')).toBeEnabled();
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy).toHaveBeenCalledWith(
      {
        sourceDate,
        sourceMealType: 'hidden-id',
        targetDate: getTodayDate(),
        targetMealType: 'breakfast-id',
      },
      { targetMealTypeId: 'breakfast-id', quickTarget: 'today' }
    );
  });

  it('requires a new target if the selected category disappears while open', () => {
    const onCopy = jest.fn();
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />);
    act(() =>
      ref.current?.present(getTodayDate(), 'breakfast-id', 'Breakfast')
    );
    fireEvent.press(view.getByLabelText('Brunch'));
    expect(view.getByLabelText('Copy')).toBeEnabled();

    useMealTypesMock.mockReturnValue({
      mealTypes: defaultMealTypes.filter((type) => type.id !== 'brunch-id'),
    });
    view.rerender(<CopyMealSheet ref={ref} onCopy={onCopy} />);
    expect(view.getByLabelText('Copy')).toBeDisabled();
    expect(view.getByText('Choose a target meal')).toBeTruthy();
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy).not.toHaveBeenCalled();
  });

  it('requires a visible destination when moving entries from a hidden meal', () => {
    const move = {
      kind: 'move' as const,
      count: 1,
      onConfirm: jest.fn(),
      onDismiss: jest.fn(),
      isDestinationDisabled: () => false,
    };
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} entries={move} />);
    act(() => ref.current?.present(getTodayDate(), 'hidden-id', 'Old meal'));
    expect(view.getByLabelText('Move')).toBeDisabled();
    fireEvent.press(view.getByLabelText('Move'));
    expect(move.onConfirm).not.toHaveBeenCalled();

    fireEvent.press(view.getByLabelText('Brunch'));
    fireEvent.press(view.getByLabelText('Move'));
    expect(move.onConfirm).toHaveBeenCalledWith(
      getTodayDate(),
      'brunch-id',
      false
    );
  });

  function renderEntryCopy() {
    const entries = {
      kind: 'copy' as const,
      count: 2,
      onConfirm: jest.fn(),
      onDismiss: jest.fn(),
      isDestinationDisabled: () => false,
    };
    useMealTypesMock.mockReturnValue({
      mealTypes: defaultMealTypes,
      defaultMealTypeId: 'brunch-id',
    });
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} entries={entries} />);
    return { entries, ref, view };
  }

  describe('when midnight passes before confirmation', () => {
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 11, 31, 23, 59));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('copies selected entries to the new day with Now and keeps the chosen meal', () => {
      const { entries, ref, view } = renderEntryCopy();
      act(() => ref.current?.present('2026-12-30', null, 'Unknown'));
      fireEvent.press(view.getByLabelText('Now'));
      fireEvent.press(view.getByLabelText('Breakfast'));
      jest.setSystemTime(new Date(2027, 0, 1, 0, 1));
      fireEvent.press(view.getByLabelText('Copy'));
      expect(entries.onConfirm).toHaveBeenCalledWith(
        '2027-01-01',
        'breakfast-id',
        true
      );
    });

    it('copies a single food to the new day with Now and keeps the chosen meal', () => {
      useMealTypesMock.mockReturnValue({
        mealTypes: defaultMealTypes,
        defaultMealTypeId: 'breakfast-id',
      });
      const onCopy = jest.fn();
      const ref = createRef<CopyMealSheetRef>();
      const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />);
      const sourceDate = addDays(getTodayDate(), -1);
      act(() =>
        ref.current?.present(sourceDate, 'breakfast-id', 'Breakfast', {
          foodName: 'Pepsi Max',
        })
      );

      fireEvent.press(view.getByTestId('copy-meal-quick-now'));
      fireEvent.press(view.getByText('Brunch'));
      expect(
        view.getByTestId('copy-meal-quick-now').props.accessibilityState
      ).toEqual({ selected: true });
      jest.setSystemTime(new Date(2027, 0, 1, 0, 1));
      fireEvent.press(view.getByLabelText('Copy'));

      expect(onCopy).toHaveBeenCalledWith(
        {
          sourceDate,
          sourceMealType: 'Breakfast',
          targetDate: '2027-01-01',
          targetMealType: 'Brunch',
        },
        { targetMealTypeId: 'brunch-id', quickTarget: 'now' }
      );
    });

    it('keeps a calendar date picked after Now even with current time enabled', () => {
      mockDateChoice.enabled = true;
      const { entries, ref, view } = renderEntryCopy();
      act(() => ref.current?.present('2026-12-30', null, 'Unknown'));
      fireEvent.press(view.getByLabelText('Now'));
      fireEvent(view.getByTestId('date-picker'), 'change', {
        date: '2026-12-29',
      });
      jest.setSystemTime(new Date(2027, 0, 1, 0, 1));
      fireEvent.press(view.getByLabelText('Copy'));
      expect(entries.onConfirm).toHaveBeenCalledWith(
        '2026-12-29',
        'brunch-id',
        true
      );
    });
  });

  it('copies a mixed selection to Now without changing the saved preference or the next copy', () => {
    const { entries, ref, view } = renderEntryCopy();
    const today = getTodayDate();
    const yesterday = addDays(today, -1);
    act(() => ref.current?.present(yesterday, null, 'Unknown'));
    expect(view.getByText('Copy 2 entries')).toBeTruthy();
    expect(view.queryByText('Several days')).toBeNull();
    expect(view.getByLabelText('Copy')).toBeDisabled();
    fireEvent.press(view.getByLabelText('Now'));
    const toggle = view.getByLabelText(
      'Set eaten time to the current time of day'
    );
    expect(toggle.props.on ?? toggle.props.value).toBe(true);
    fireEvent.press(view.getByLabelText('Copy'));
    expect(entries.onConfirm).toHaveBeenCalledWith(today, 'brunch-id', true);
    expect(mockDateChoice.change).not.toHaveBeenCalled();

    act(() => ref.current?.present(yesterday, 'breakfast-id', 'Breakfast'));
    fireEvent.press(view.getByLabelText('Today'));
    fireEvent.press(view.getByLabelText('Copy'));
    expect(entries.onConfirm).toHaveBeenLastCalledWith(
      today,
      'breakfast-id',
      false
    );

    fireEvent.press(view.getByLabelText('Now'));
    fireEvent(
      view.getByLabelText('Set eaten time to the current time of day'),
      'valueChange',
      false
    );
    expect(mockDateChoice.change).toHaveBeenCalledWith(false);
    fireEvent.press(view.getByLabelText('Copy'));
    expect(entries.onConfirm).toHaveBeenLastCalledWith(
      today,
      'brunch-id',
      false
    );
  });

  it('waits for the saved choice before copying a meal', () => {
    mockDateChoice.visible = false;
    const onCopy = jest.fn();
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />);
    act(() =>
      ref.current?.present(addDays(getTodayDate(), -1), 'brunch-id', 'Brunch')
    );
    fireEvent.press(view.getByTestId('copy-meal-quick-tomorrow'));
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy).not.toHaveBeenCalled();
    mockDateChoice.visible = true;
    mockDateChoice.enabled = true;
    view.rerender(<CopyMealSheet ref={ref} onCopy={onCopy} />);
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy.mock.calls[0][0].useCurrentTime).toBe(true);
  });

  it('copies to tomorrow, keeping the chosen meal, from the quick targets', () => {
    mockDateChoice.enabled = true;
    const onCopy = jest.fn();
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />);
    const sourceDate = addDays(getTodayDate(), -1);
    act(() => ref.current?.present(sourceDate, 'brunch-id', 'Brunch'));

    expect(view.getByText('Copy to')).toBeTruthy();
    fireEvent.press(view.getByText('Ask again when copying from yesterday'));
    expect(mockShortcut.change).toHaveBeenCalledWith(false, false);
    expect(mockDateChoice.change).not.toHaveBeenCalled();
    fireEvent.press(view.getByTestId('copy-meal-quick-tomorrow'));
    const toggle = view.getByLabelText(
      'Set eaten time to the current time of day'
    );
    // React Native exposes the switch state as "on" on Android and "value" on iOS.
    expect(toggle.props.on ?? toggle.props.value).toBe(true);
    expect(
      view.getByTestId('copy-meal-quick-tomorrow').props.accessibilityState
    ).toEqual({ selected: true });
    fireEvent.press(view.getByLabelText('Copy'));

    expect(onCopy).toHaveBeenCalledWith(
      {
        sourceDate,
        sourceMealType: 'brunch-id',
        targetDate: addDays(getTodayDate(), 1),
        useCurrentTime: true,
        targetMealType: 'brunch-id',
      },
      expect.objectContaining({ targetMealTypeId: expect.any(String) })
    );
  });

  it('omits Now for whole meals', () => {
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={jest.fn()} />);
    act(() =>
      ref.current?.present(addDays(getTodayDate(), -3), 'brunch-id', 'Brunch')
    );

    expect(view.queryByTestId('copy-meal-quick-now')).toBeNull();
    expect(view.getByTestId('copy-meal-quick-today')).toBeTruthy();
    expect(view.getByTestId('copy-meal-quick-tomorrow')).toBeTruthy();
  });

  it('keeps the quick target when another meal is picked', () => {
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={jest.fn()} />);
    act(() =>
      ref.current?.present(addDays(getTodayDate(), -1), 'brunch-id', 'Brunch')
    );

    fireEvent.press(view.getByTestId('copy-meal-quick-today'));
    fireEvent.press(view.getByText('Breakfast'));
    expect(
      view.getByTestId('copy-meal-quick-today').props.accessibilityState
    ).toEqual({ selected: true });
  });

  it('copies a single food, allowing the same day and meal', () => {
    const onCopy = jest.fn();
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />);
    const sourceDate = getTodayDate();
    act(() =>
      ref.current?.present(sourceDate, 'brunch-id', 'Brunch', {
        foodName: 'Flat white',
      })
    );

    expect(view.getByText('Copy food: Flat white')).toBeTruthy();
    fireEvent.press(view.getByLabelText('Copy'));

    expect(onCopy).toHaveBeenCalledWith(
      {
        sourceDate,
        sourceMealType: 'Brunch',
        targetDate: sourceDate,
        targetMealType: 'Brunch',
      },
      { targetMealTypeId: 'brunch-id', quickTarget: null }
    );
  });

  it('copies a single food even when meal-type names are duplicated', () => {
    useMealTypesMock.mockReturnValue({
      mealTypes: ambiguousMealTypes,
      allMealTypes: ambiguousMealTypes,
    });
    const onCopy = jest.fn();
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />);
    act(() =>
      ref.current?.present(getTodayDate(), 'breakfast-id', 'Breakfast', {
        foodName: 'Toast',
      })
    );
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy).toHaveBeenCalledWith(
      expect.objectContaining({ targetMealType: 'Breakfast' }),
      { targetMealTypeId: 'breakfast-id', quickTarget: null }
    );
  });

  it('tells the caller a single food was copied to now', () => {
    useMealTypesMock.mockReturnValue({
      mealTypes: defaultMealTypes,
      defaultMealTypeId: 'brunch-id',
    });
    const onCopy = jest.fn();
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />);
    act(() =>
      ref.current?.present(addDays(getTodayDate(), -1), 'brunch-id', 'Brunch', {
        foodName: 'Pepsi Max',
      })
    );
    fireEvent.press(view.getByTestId('copy-meal-quick-now'));
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy).toHaveBeenCalledWith(
      expect.objectContaining({ targetDate: getTodayDate() }),
      { targetMealTypeId: 'brunch-id', quickTarget: 'now' }
    );
  });
});
