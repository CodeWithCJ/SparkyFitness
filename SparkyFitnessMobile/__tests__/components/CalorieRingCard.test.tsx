import { render, screen } from '@testing-library/react-native';
import CalorieRingCard from '../../src/components/CalorieRingCard';
import { useEnergyUnit } from '../../src/hooks/useEnergyUnit';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/components/ProgressRing', () => () => null);
jest.mock('../../src/hooks/useEnergyUnit', () => ({
  useEnergyUnit: jest.fn(),
}));

beforeAll(async () => {
  await initializeI18n('en');
});

it('keeps remaining energy, both daily totals and the goal in the chosen unit', () => {
  jest.mocked(useEnergyUnit).mockReturnValue('kJ');
  render(
    <CalorieRingCard
      caloriesConsumed={1000}
      caloriesBurned={0}
      calorieGoal={2000}
      remainingCalories={1000}
      progressPercent={0.5}
    />
  );
  expect(screen.getByText('4,184')).toBeTruthy();
  expect(screen.getByText('4,184 kJ')).toBeTruthy();
  expect(screen.getByText('0 kJ')).toBeTruthy();
  expect(screen.getByText('of 8,368 kJ')).toBeTruthy();
});

it('rounds a fractional overage to zero without a negative sign', () => {
  jest.mocked(useEnergyUnit).mockReturnValue('kcal');
  render(
    <CalorieRingCard
      caloriesConsumed={1000.2}
      caloriesBurned={25}
      calorieGoal={1000}
      remainingCalories={-0.2}
      progressPercent={1}
    />
  );
  expect(screen.getByText('0')).toBeTruthy();
  expect(screen.queryByText('-0')).toBeNull();
});
