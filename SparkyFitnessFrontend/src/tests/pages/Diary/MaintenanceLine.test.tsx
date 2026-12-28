import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { Maintenance } from '@workspace/shared';
import { MaintenanceLine } from '@/pages/Diary/MaintenanceLine';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (_k: string, d: string, o?: Record<string, string | number>) =>
      d.replace(/\{\{(\w+)\}\}/g, (_m, name: string) =>
        String(o?.[name] ?? '')
      ),
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
  }),
}));

const maintenance = (overrides: Partial<Maintenance> = {}): Maintenance => ({
  calories: 2670,
  remaining: 1950,
  source: 'day_estimate',
  isPartialDay: true,
  ...overrides,
});

it("shows what's left to maintenance today", () => {
  render(<MaintenanceLine maintenance={maintenance()} />);

  expect(screen.getByText('1950 kcal left to maintenance')).toBeInTheDocument();
});

it('says how far past maintenance a day has gone', () => {
  render(<MaintenanceLine maintenance={maintenance({ remaining: -320 })} />);

  expect(screen.getByText('320 kcal over maintenance')).toBeInTheDocument();
});

it('reads as under maintenance for a finished day', () => {
  render(
    <MaintenanceLine maintenance={maintenance({ isPartialDay: false })} />
  );

  expect(screen.getByText('1950 kcal under maintenance')).toBeInTheDocument();
});

it.each([
  ['day_estimate', 'your burn for the whole day, 2670 kcal'],
  ['adaptive', 'your Adaptive TDEE, 2670 kcal'],
] as const)('explains where a %s maintenance comes from', (source, text) => {
  render(<MaintenanceLine maintenance={maintenance({ source })} />);

  fireEvent.click(screen.getByRole('button', { name: 'About maintenance' }));

  expect(screen.getByText(new RegExp(text))).toBeInTheDocument();
});
