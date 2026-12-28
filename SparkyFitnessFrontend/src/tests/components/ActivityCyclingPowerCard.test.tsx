import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { CyclingFtpEstimate, PowerSample } from '@workspace/shared';
import { ActivityCyclingPowerCard } from '@/components/ExerciseCharts/ActivityCyclingPowerCard';

const mockState: {
  watts: number | null;
  estimate: CyclingFtpEstimate | null;
  weightKg: number | null;
} = { watts: null, estimate: null, weightKg: null };
const mockSave = jest.fn();

jest.mock('@/hooks/Settings/usePreferences', () => ({
  useCyclingFtp: () => ({
    watts: mockState.watts,
    isSaving: false,
    save: mockSave,
  }),
}));
jest.mock('@/hooks/Exercises/useCyclingPowerInputs', () => ({
  useCyclingFtpEstimate: () => mockState.estimate,
  useWeightOnDay: () => mockState.weightKg,
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ formatDate: (day: string) => day }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const START = Date.parse('2026-10-13T07:00:00Z');
const track = (seconds: number, power: number | null): PowerSample[] =>
  Array.from({ length: seconds }, (_, i) => ({
    t: new Date(START + i * 1000).toISOString(),
    power,
  }));

const renderCard = (points: PowerSample[]) =>
  render(<ActivityCyclingPowerCard points={points} entryDate="2026-10-13" />);

describe('ActivityCyclingPowerCard', () => {
  beforeEach(() => {
    mockState.watts = null;
    mockState.estimate = null;
    mockState.weightKg = null;
    mockSave.mockClear();
  });

  it('renders nothing without power', () => {
    renderCard(track(600, null));
    expect(screen.queryByTestId('activity-cycling-power-card')).toBeNull();
  });

  it('shows no zones without a threshold', () => {
    renderCard(track(600, 200));
    expect(
      screen.getByTestId('activity-cycling-power-no-ftp')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('activity-cycling-power-zones')).toBeNull();
    expect(
      screen.queryByText('reports.activityReport.ridePower.intensity')
    ).toBeNull();
  });

  it('draws seven zones, intensity and watts per kg from the estimate', () => {
    mockState.estimate = { watts: 250, entryDate: '2026-10-01' };
    mockState.weightKg = 80;
    renderCard(track(600, 200));
    expect(
      screen.getByTestId('activity-cycling-power-zones')
    ).toBeInTheDocument();
    expect(
      screen.getByText('reports.activityReport.ridePower.zonesBasis')
    ).toBeInTheDocument();
    expect(
      screen.getAllByText('reports.activityReport.runPower.zone', {
        exact: false,
      })
    ).not.toHaveLength(0);
    expect(screen.getByText('0.80')).toBeInTheDocument();
    expect(screen.getByText('2.50 W/kg')).toBeInTheDocument();
  });

  it('saves and clears the rider’s own threshold', () => {
    mockState.watts = 260;
    renderCard(track(600, 200));
    expect(
      screen.getByText('reports.activityReport.ridePower.zonesBasisSet')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('activity-cycling-ftp-edit'));
    fireEvent.change(screen.getByTestId('activity-cycling-ftp-input'), {
      target: { value: '243' },
    });
    fireEvent.click(screen.getByTestId('activity-cycling-ftp-save'));
    expect(mockSave).toHaveBeenCalledWith(243, expect.any(Function));
    fireEvent.click(screen.getByTestId('activity-cycling-ftp-clear'));
    expect(mockSave).toHaveBeenCalledWith(null, expect.any(Function));
  });

  it('offers the 20 minute result, and saves it only when asked', () => {
    renderCard(track(1200, 256));
    expect(mockSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('cycling-ftp-test-use'));
    expect(mockSave).toHaveBeenCalledWith(243);
  });

  it('shows the steps but no result for a short ride', () => {
    renderCard(track(600, 256));
    expect(screen.queryByTestId('cycling-ftp-test-result')).toBeNull();
    fireEvent.click(screen.getByTestId('cycling-ftp-test-how'));
    expect(screen.getByTestId('cycling-ftp-test-steps')).toBeInTheDocument();
  });
});
