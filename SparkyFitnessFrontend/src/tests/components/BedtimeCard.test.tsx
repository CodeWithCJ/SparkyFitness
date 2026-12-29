import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { BedtimeGuidanceData } from '@workspace/shared';
import BedtimeCard from '@/pages/Reports/SleepScience/BedtimeCard';

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ timeFormat: 'HH:mm' }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, text: string, values?: Record<string, unknown>) =>
      text.replace(/{{(\w+)}}/g, (_match, name) => String(values?.[name])),
  }),
}));

const data: BedtimeGuidanceData = {
  date: '2026-10-22',
  suggestedBedtime: '22:15',
  wakeTime: '06:30',
  sleepNeedHours: 8.25,
  settlingMinutes: 20,
  limitApplied: true,
  nightsUsed: 14,
  nightsNeeded: 7,
  reason: 'weekday_wake',
  targetBedtime: '22:30',
};

const show = (overrides: Partial<BedtimeGuidanceData> = {}, own = true) =>
  render(
    <MemoryRouter>
      <BedtimeCard data={{ ...data, ...overrides }} canChangeSetting={own} />
    </MemoryRouter>
  );

describe('BedtimeCard', () => {
  it('shows the time with its reason and the setting apart from it', () => {
    show();
    expect(screen.getByText('22:15')).toBeInTheDocument();
    expect(
      screen.getByText(
        'To wake at 06:30, your usual time on that day, with 8 h 15 min of sleep and 20 min to settle.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText('A small step earlier than usual.')
    ).toBeInTheDocument();
    expect(screen.getByText(/Bedtime in your settings: 22:30/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Change' })).toHaveAttribute(
      'href',
      '/settings?section=user-preferences'
    );
  });

  it('says there are not enough nights instead of suggesting a time', () => {
    show({
      suggestedBedtime: null,
      wakeTime: null,
      limitApplied: false,
      nightsUsed: 3,
      reason: 'not_enough_nights',
    });
    expect(
      screen.getByText(
        'Not enough nights yet: 3 of 7 recent nights have bed and wake times.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText('22:15')).not.toBeInTheDocument();
  });

  it('offers no settings link on someone else’s sleep', () => {
    show({}, false);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
