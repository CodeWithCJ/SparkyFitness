import { fireEvent, render, screen } from '@testing-library/react';
import type { MaintenanceRangeResponse } from '@workspace/shared';
import { MaintenanceRangeCard } from '@/pages/Goals/MaintenanceRangeCard';

const mockSave = jest.fn();
const mockDismiss = jest.fn();
let mockData: MaintenanceRangeResponse;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      fallback: string | Record<string, unknown>,
      values: Record<string, unknown> = {}
    ) => {
      if (typeof fallback !== 'string') return key;
      return fallback.replace(/{{(\w+)}}/g, (_m, name: string) =>
        String(values[name])
      );
    },
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    weightUnit: 'kg',
    convertWeight: (value: number) => value,
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
    getEnergyUnitString: () => 'kcal',
  }),
}));
jest.mock('@/hooks/Onboarding/useMaintenanceRange', () => ({
  useMaintenanceRange: () => ({ data: mockData }),
  useMaintenanceRangeActions: () => ({
    save: { mutate: mockSave, isPending: false },
    dismiss: { mutate: mockDismiss, isPending: false },
  }),
  useMaintenanceReview: () => ({ data: undefined }),
}));

const base: MaintenanceRangeResponse = {
  card: 'none',
  maintaining: true,
  available: true,
  range: { lowKg: 79, highKg: 84 },
  startedOn: '2026-09-01',
  trendKg: 85,
  monthsInRange: null,
  stoppedMedicine: false,
};

describe('MaintenanceRangeCard', () => {
  beforeEach(() => jest.clearAllMocks());

  it('gives the heads-up above the range and takes Not now', () => {
    mockData = { ...base, card: 'above' };
    render(<MaintenanceRangeCard place="reports" />);
    expect(
      screen.getByText('Your trend is 85 kg, a little above your range.')
    ).toBeTruthy();
    expect(screen.queryByText(/doctor/i)).toBeNull();
    fireEvent.click(screen.getByText('Not now'));
    expect(mockDismiss).toHaveBeenCalled();
  });

  it('suggests seeing a doctor below the range', () => {
    mockData = { ...base, card: 'below', trendKg: 77 };
    render(<MaintenanceRangeCard place="reports" />);
    expect(
      screen.getByText(
        "If you weren't trying to lose, mention it to your doctor."
      )
    ).toBeTruthy();
    expect(screen.queryByText('See my last 4 weeks')).toBeNull();
  });

  it('asks for a range with 3% either side filled in', () => {
    mockData = { ...base, card: 'ask', range: null, trendKg: 80 };
    render(<MaintenanceRangeCard place="goals" />);
    const input = (label: string) =>
      (screen.getByLabelText(label) as HTMLInputElement).value;
    expect(input('From (kg)')).toBe('78');
    expect(input('To (kg)')).toBe('82');
    fireEvent.click(screen.getByText('No thanks'));
    expect(mockSave).toHaveBeenCalledWith({ range: null });
  });

  it('shows nothing when not maintaining', () => {
    mockData = { ...base, maintaining: false };
    const { container } = render(<MaintenanceRangeCard place="goals" />);
    expect(container.innerHTML).toBe('');
  });
});
