import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { DateRangePickerWithPresets } from '@/components/ui/DateRangeWithPresets';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('i18next', () => ({
  __esModule: true,
  default: { t: (_key: string, fallback: string) => fallback },
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDate: (date: string) => date,
    formatDateInUserTimezone: () => '2028-02-29',
  }),
}));
jest.mock('@/components/ui/calendar', () => ({
  Calendar: ({ yearsRange }: { yearsRange?: number }) => (
    <div>Calendar {yearsRange ?? 'default'}</div>
  ),
}));

it.each([
  ['2 years', '2026-02-28'],
  ['3 years', '2025-02-28'],
  ['5 years', '2023-02-28'],
])('selects %s using calendar years', (label, start) => {
  const onStartDateChange = jest.fn();
  const onEndDateChange = jest.fn();
  render(
    <DateRangePickerWithPresets
      startDate="2028-01-01"
      endDate="2028-02-29"
      onStartDateChange={onStartDateChange}
      onEndDateChange={onEndDateChange}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /2028-01-01/ }));
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(onStartDateChange).toHaveBeenCalledWith(start);
  expect(onEndDateChange).toHaveBeenCalledWith('2028-02-29');
});

describe('All time', () => {
  const renderPicker = (
    allTimeStart?: string | null,
    startDate = '2028-01-01'
  ) => {
    const onStartDateChange = jest.fn();
    const onEndDateChange = jest.fn();
    render(
      <DateRangePickerWithPresets
        startDate={startDate}
        endDate="2028-02-29"
        onStartDateChange={onStartDateChange}
        onEndDateChange={onEndDateChange}
        allTimeStart={allTimeStart}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /2028-02-29/ }));
    return { onStartDateChange, onEndDateChange };
  };

  it('runs from the first day on record to today', () => {
    const { onStartDateChange, onEndDateChange } = renderPicker('2011-06-15');
    fireEvent.click(screen.getByRole('button', { name: 'All time' }));
    expect(onStartDateChange).toHaveBeenCalledWith('2011-06-15');
    expect(onEndDateChange).toHaveBeenCalledWith('2028-02-29');
  });

  it('keeps the calendar reachable back to an older first day', () => {
    renderPicker('2011-06-15');
    expect(
      screen.getByText(`Calendar ${new Date().getFullYear() - 2011}`)
    ).toBeInTheDocument();
  });

  it('keeps the default calendar reach for a recent first day', () => {
    renderPicker('2024-03-01');
    expect(screen.getByText('Calendar 10')).toBeInTheDocument();
  });

  it('keeps an older selected start reachable where All time is not offered', () => {
    renderPicker(null, '2011-06-15');
    expect(
      screen.getByText(`Calendar ${new Date().getFullYear() - 2011}`)
    ).toBeInTheDocument();
  });

  it('is not offered until the first day is known', () => {
    renderPicker(null);
    expect(
      screen.queryByRole('button', { name: 'All time' })
    ).not.toBeInTheDocument();
  });
});
