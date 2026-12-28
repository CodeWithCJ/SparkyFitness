import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import CalendarSheet from '../../src/components/CalendarSheet';
import { queryProviderForPreferences } from '../screens/helpers/preferencesQueryTestUtil';

// The picker can render a different month from its month/year props.
jest.unmock('react-native-ui-datepicker');

describe('CalendarSheet navigation', () => {
  it.each([
    ['2026-12-20', 'Next month', 'January', '2027-01-02'],
    ['2027-01-20', 'Previous month', 'December', '2026-12-02'],
  ])(
    'selects a day in the displayed month from %s via %s',
    (start, arrow, month, expected) => {
      const { Wrapper } = queryProviderForPreferences();
      const onSelectDate = jest.fn();
      const { getByLabelText, getByText } = render(
        <CalendarSheet selectedDate={start} onSelectDate={onSelectDate} />,
        { wrapper: Wrapper }
      );

      fireEvent.press(getByLabelText(arrow));
      expect(getByText(month)).toBeTruthy();
      expect(getByText(expected.slice(0, 4))).toBeTruthy();
      expect(onSelectDate).not.toHaveBeenCalled();
      expect(getByText('1')).not.toHaveStyle({ color: '#FFFFFF' });
      fireEvent.press(getByText('2'));
      expect(onSelectDate).toHaveBeenCalledWith(expected);
    }
  );

  it.each([
    ['Select month', 'January', 'Next month', '2027-02-02'],
    ['Select year', '2027', 'Next month', '2027-02-02'],
    ['Select month', 'January', 'Previous month', '2026-12-02'],
    ['Select year', '2027', 'Previous month', '2026-12-02'],
  ])(
    'steps one month on the first %s → %s → %s',
    (shortcut, current, arrow, expected) => {
      const { Wrapper } = queryProviderForPreferences();
      const onSelectDate = jest.fn();
      const { getByLabelText, getByText } = render(
        <CalendarSheet selectedDate="2027-01-31" onSelectDate={onSelectDate} />,
        { wrapper: Wrapper }
      );

      fireEvent.press(getByLabelText(shortcut));
      // Tap the grid cell, not the identically titled header.
      fireEvent.press(getByLabelText(current));
      expect(getByText('31')).toBeTruthy();
      fireEvent.press(getByLabelText(arrow));
      expect(onSelectDate).not.toHaveBeenCalled();
      fireEvent.press(getByText('2'));
      expect(onSelectDate).toHaveBeenCalledWith(expected);
    }
  );

  it('keeps the selected day, photo dots and date bounds while browsing', () => {
    const { Wrapper } = queryProviderForPreferences();
    const onSelectDate = jest.fn();
    const { getByLabelText, getByText, getByTestId } = render(
      <CalendarSheet
        selectedDate="2026-12-20"
        onSelectDate={onSelectDate}
        markedDates={['2027-01-01']}
        minDate="2026-12-18"
        maxDate="2027-01-03"
      />,
      { wrapper: Wrapper }
    );

    fireEvent.press(getByLabelText('Next month'));
    expect(getByTestId('calendar-day-marked')).toBeTruthy();
    expect(getByText('1')).not.toHaveStyle({ color: '#FFFFFF' });
    expect(getByText('4')).toBeDisabled();

    fireEvent.press(getByLabelText('Previous month'));
    expect(getByText('17')).toBeDisabled();
    expect(getByText('20')).toHaveStyle({ color: '#FFFFFF' });
    expect(onSelectDate).not.toHaveBeenCalled();
  });

  it('picks January from the month and year grids', () => {
    const { Wrapper } = queryProviderForPreferences();
    const onSelectDate = jest.fn();
    const { getByLabelText, getByText } = render(
      <CalendarSheet selectedDate="2026-12-20" onSelectDate={onSelectDate} />,
      { wrapper: Wrapper }
    );

    fireEvent.press(getByLabelText('Select year'));
    fireEvent.press(getByText('2027'));
    fireEvent.press(getByLabelText('Select month'));
    fireEvent.press(getByText('January'));
    fireEvent.press(getByText('2'));
    expect(onSelectDate).toHaveBeenCalledWith('2027-01-02');
  });

  it.each([
    {
      start: '2027-02-20',
      minDate: '2027-02-01',
      shortcut: 'Select month',
      target: 'February',
      expected: '2027-02-02',
    },
    {
      start: '2027-01-20',
      minDate: '2027-01-01',
      shortcut: 'Select year',
      target: '2027',
      expected: '2027-12-02',
    },
    {
      start: '2026-11-20',
      maxDate: '2026-11-30',
      shortcut: 'Select month',
      target: 'November',
      expected: '2026-11-02',
    },
    {
      start: '2026-12-20',
      maxDate: '2026-12-31',
      shortcut: 'Select year',
      target: '2026',
      expected: '2026-01-02',
    },
  ])(
    'returns from a disabled month by choosing $target in the shortcut grid',
    ({ start, minDate, maxDate, shortcut, target, expected }) => {
      const { Wrapper } = queryProviderForPreferences();
      const onSelectDate = jest.fn();
      const { getByLabelText, getByText } = render(
        <CalendarSheet
          selectedDate={start}
          onSelectDate={onSelectDate}
          minDate={minDate}
          maxDate={maxDate}
        />,
        { wrapper: Wrapper }
      );

      fireEvent.press(
        getByLabelText(minDate ? 'Previous month' : 'Next month')
      );
      expect(getByText('2')).toBeDisabled();
      fireEvent.press(getByLabelText(shortcut));
      fireEvent.press(getByLabelText(target));
      expect(onSelectDate).not.toHaveBeenCalled();
      fireEvent.press(getByText('2'));
      expect(onSelectDate).toHaveBeenCalledWith(expected);
    }
  );

  it('keeps the browsed month when the parent rerenders with a new callback', () => {
    const { Wrapper } = queryProviderForPreferences();
    const onSelectDate = jest.fn();
    const { getByLabelText, getByText, rerender } = render(
      <CalendarSheet selectedDate="2026-12-20" onSelectDate={jest.fn()} />,
      { wrapper: Wrapper }
    );
    fireEvent.press(getByLabelText('Next month'));
    rerender(
      <CalendarSheet selectedDate="2026-12-20" onSelectDate={onSelectDate} />
    );
    fireEvent.press(getByText('2'));
    expect(onSelectDate).toHaveBeenCalledWith('2027-01-02');
  });

  it.each([
    { start: '2027-02-20', arrow: 'Previous month', minDate: '2027-02-01' },
    { start: '2026-12-20', arrow: 'Next month', maxDate: '2026-12-31' },
  ])(
    'disables all of January when outside the bounds from $start',
    ({ start, arrow, ...bounds }) => {
      const { Wrapper } = queryProviderForPreferences();
      const { getByLabelText, getByText } = render(
        <CalendarSheet
          selectedDate={start}
          onSelectDate={jest.fn()}
          {...bounds}
        />,
        { wrapper: Wrapper }
      );

      fireEvent.press(getByLabelText(arrow));
      expect(getByText('January')).toBeTruthy();
      expect(getByText('2')).toBeDisabled();
      expect(getByText('31')).toBeDisabled();
    }
  );
});
