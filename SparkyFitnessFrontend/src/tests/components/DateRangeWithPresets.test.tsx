import { fireEvent, render, screen } from '@testing-library/react';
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
  Calendar: () => <div>Calendar</div>,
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
