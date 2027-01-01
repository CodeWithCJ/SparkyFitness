import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import ActivityReportLapTable from '@/pages/Reports/ActivityReportLapTable';
import { ActivityStatsGrid } from '@/components/ExerciseCharts/ActivityStatsGrid';
import type { LapDTO } from '@/types/exercises';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) =>
      typeof fallback === 'string' ? fallback : key,
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    distanceUnit: 'km',
    convertDistance: (value: number) => value,
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
    getEnergyUnitString: () => 'kcal',
  }),
}));

const lap = (lapIndex: number, over: Partial<LapDTO> = {}): LapDTO => ({
  lapIndex,
  distance: 1,
  duration: 360,
  ...over,
});

describe('lap kinds in the activity report', () => {
  it('names each lap of a structured run', () => {
    render(
      <ActivityReportLapTable
        lapDTOs={[
          lap(1, { lapType: 'warmup' }),
          lap(2, { lapType: 'active' }),
          // Garmin's own payload, for an entry with no stored laps.
          lap(3, { intensityType: 'COOLDOWN' }),
        ]}
      />
    );
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]!).getByText('Warm-up')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Active')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('Cool-down')).toBeInTheDocument();
  });

  it('leaves the kinds out when every lap is active', () => {
    render(
      <ActivityReportLapTable
        lapDTOs={[lap(1, { lapType: 'active' }), lap(2, { lapType: 'active' })]}
      />
    );
    expect(screen.queryByText('Active')).not.toBeInTheDocument();
  });

  it('shows the running pace tile only when there is one', () => {
    const stats = {
      distance: null,
      duration: null,
      pace: '8:20 /km',
      ascent: null,
      calories: null,
      heartRate: null,
      cadence: null,
      waterLoss: null,
    };
    const { rerender } = render(<ActivityStatsGrid {...stats} />);
    expect(screen.queryByText('Running Pace')).not.toBeInTheDocument();
    rerender(<ActivityStatsGrid {...stats} runningPace="6:40 /km" />);
    expect(screen.getByText('Running Pace')).toBeInTheDocument();
    expect(screen.getByText('6:40 /km')).toBeInTheDocument();
  });
});
