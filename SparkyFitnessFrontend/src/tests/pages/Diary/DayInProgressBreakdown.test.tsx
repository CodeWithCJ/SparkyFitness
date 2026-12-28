import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { DayInProgressBurn } from '@workspace/shared';
import { DayInProgressBreakdown } from '@/pages/Diary/DayInProgressBreakdown';

let mockEnergyUnit = 'kcal';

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
    energyUnit: mockEnergyUnit,
    convertEnergy: (value: number, _from: string, to: string) =>
      to === 'kJ' ? value * 4.184 : value,
  }),
}));

const burn = (
  overrides: Partial<DayInProgressBurn> = {}
): DayInProgressBurn => ({
  resting: 2200,
  restingSource: 'device',
  workouts: 500,
  activity: 120,
  usualActivity: 450,
  usualActivitySource: 'history',
  ...overrides,
});

const row = (key: string) => screen.getByTestId(`day-in-progress-${key}`);

beforeEach(() => {
  mockEnergyUnit = 'kcal';
});

it('shows the whole-day resting burn, the workouts so far and the usual activity still to come', () => {
  render(<DayInProgressBreakdown burn={burn()} />);

  expect(row('resting')).toHaveTextContent('From your device');
  expect(row('resting')).toHaveTextContent('2200 kcal');
  expect(row('workouts')).toHaveTextContent('500 kcal');
  expect(row('everyday')).toHaveTextContent('Your usual, 120 kcal so far');
  expect(row('everyday')).toHaveTextContent('450 kcal');
});

it('counts everyday activity once it passes the usual amount', () => {
  render(<DayInProgressBreakdown burn={burn({ activity: 700 })} />);

  expect(row('everyday')).toHaveTextContent('So far');
  expect(row('everyday')).toHaveTextContent('700 kcal');
  expect(row('everyday')).not.toHaveTextContent('Your usual');
});

it('falls back to the BMR and activity level without device or history', () => {
  render(
    <DayInProgressBreakdown
      burn={burn({
        restingSource: 'bmr',
        workouts: 0,
        usualActivitySource: 'activity_level',
      })}
    />
  );

  expect(row('resting')).toHaveTextContent('Your BMR');
  expect(
    screen.queryByTestId('day-in-progress-workouts')
  ).not.toBeInTheDocument();
  expect(row('everyday')).toHaveTextContent('Expected for your activity level');
});

it('says when the device has already counted more', () => {
  render(<DayInProgressBreakdown burn={burn({ deviceSoFar: 3400 })} />);

  expect(
    screen.getByText(
      'Your device has already counted 3400 kcal, so that is used instead.'
    )
  ).toBeInTheDocument();
});

it('shows energy in the chosen unit', () => {
  mockEnergyUnit = 'kJ';
  render(<DayInProgressBreakdown burn={burn()} />);

  expect(row('resting')).toHaveTextContent('9205 kJ');
});
