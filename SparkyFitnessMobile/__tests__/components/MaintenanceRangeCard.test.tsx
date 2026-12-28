import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { MaintenanceRangeResponse } from '@workspace/shared';
import MaintenanceRangeCard from '../../src/components/MaintenanceRangeCard';

const mockSave = jest.fn();
const mockDismiss = jest.fn();
let mockData: MaintenanceRangeResponse;

jest.mock('../../src/hooks/useMaintenanceRange', () => ({
  useMaintenanceRange: () => mockData,
  useMaintenanceRangeActions: () => ({
    save: { mutate: mockSave, isPending: false },
    dismiss: { mutate: mockDismiss, isPending: false },
  }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { default_weight_unit: 'kg' } }),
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
    fireEvent.press(screen.getByText('Not now'));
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
  });

  it('can turn the range down', () => {
    mockData = { ...base, card: 'ask', range: null, trendKg: 80 };
    render(<MaintenanceRangeCard place="goals" />);
    fireEvent.press(screen.getByText('No thanks'));
    expect(mockSave).toHaveBeenCalledWith({ range: null });
  });

  it('shows nothing when not maintaining', () => {
    mockData = { ...base, maintaining: false };
    render(<MaintenanceRangeCard place="goals" />);
    expect(screen.toJSON()).toBeNull();
  });
});
