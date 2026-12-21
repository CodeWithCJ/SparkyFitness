import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import CalendarSheet from '../../src/components/CalendarSheet';
import { queryProviderForPreferences } from '../screens/helpers/preferencesQueryTestUtil';

// The picker can render a different month from its month/year props.
jest.unmock('react-native-ui-datepicker');

describe('CalendarSheet year boundaries', () => {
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
