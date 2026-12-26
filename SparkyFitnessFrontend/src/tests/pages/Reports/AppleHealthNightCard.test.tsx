import { render, screen } from '@testing-library/react';
import AppleHealthNightCard from '@/pages/Reports/AppleHealthNightCard';
import { useRecoveryV4 } from '@/hooks/Reports/useRecoveryV4';

jest.mock('@/hooks/Reports/useRecoveryV4', () => ({
  useRecoveryV4: jest.fn(),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ formatDate: String }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, value: string) => value,
    i18n: { language: 'en' },
  }),
}));

const night = { sleepMinutes: 420, hrv: 64, rhr: 49, wrist: null };
const apple = { date: '2000-01-01', source: 'Garmin', appleHealthNight: night };
const garmin = { date: '2000-01-02', source: 'Garmin' };

function useRows(rows: Array<typeof apple | typeof garmin>) {
  jest.mocked(useRecoveryV4).mockReturnValue({
    data: { end: '2000-01-02', days: 7, rows },
  } as ReturnType<typeof useRecoveryV4>);
}

it('shows only Apple Health measurements even when Garmin supplies the score and a newer night is Garmin-only', () => {
  useRows([apple, garmin]);
  render(
    <AppleHealthNightCard
      start="2000-01-01"
      end="2000-01-02"
      userId="subject"
    />
  );
  expect(screen.getByText('Apple Health · Overnight')).toBeTruthy();
  expect(screen.getByText('2000-01-01')).toBeTruthy();
  expect(screen.getByText('64 ms')).toBeTruthy();
  expect(screen.getByText('—')).toBeTruthy();
  expect(screen.queryByText('2000-01-02')).toBeNull();
});

it('does not render a card for Garmin only', () => {
  useRows([garmin]);
  const { container } = render(
    <AppleHealthNightCard
      start="2000-01-01"
      end="2000-01-02"
      userId="subject"
    />
  );
  expect(container.textContent).toBe('');
});

it('does not request recovery for a future date', () => {
  useRows([apple]);
  render(
    <AppleHealthNightCard
      start="2000-01-01"
      end="2999-01-02"
      userId="subject"
    />
  );
  expect(useRecoveryV4).toHaveBeenLastCalledWith(
    '2999-01-02',
    7,
    'subject',
    false
  );
  expect(screen.queryByText('Apple Health · Overnight')).toBeNull();
});

it('does not show an Apple Health night outside the selected period', () => {
  useRows([apple, garmin]);
  render(
    <AppleHealthNightCard
      start="2000-01-02"
      end="2000-01-02"
      userId="subject"
    />
  );
  expect(screen.queryByText('Apple Health · Overnight')).toBeNull();
});
