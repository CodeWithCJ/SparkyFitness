import React from 'react';
import { render } from '@testing-library/react-native';
import FertilityCard from '../../../../src/components/wellness/ttc/FertilityCard';
import { useCycleFertility } from '../../../../src/hooks/useCycleInsights';
import { useCyclePredictionData } from '../../../../src/hooks/useCyclePredictionData';

jest.mock('../../../../src/hooks/useCycleInsights', () => ({
  useCycleFertility: jest.fn(),
}));
jest.mock('../../../../src/hooks/useCyclePredictionData', () => ({
  ...jest.requireActual('../../../../src/hooks/useCyclePredictionData'),
  useCyclePredictionData: jest.fn(),
}));
const mockSettings = { show_fertile_window: true, mode: 'ttc' };
jest.mock('../../../../src/hooks/useCycleSettings', () => ({
  useCycleSettings: () => ({ settings: mockSettings }),
}));
jest.mock('../../../../src/utils/dateUtils', () => ({
  getTodayDate: () => '2026-05-12',
  formatDate: (day: string) => day,
}));

const calendar = {
  prediction: {
    cycles: [
      {
        ovulation: '2026-05-20',
        fertileStart: '2026-05-15',
        fertileEnd: '2026-05-21',
        periodStart: '2026-06-03',
      },
    ],
  },
};

describe('FertilityCard', () => {
  beforeEach(() => {
    mockSettings.show_fertile_window = true;
    (useCyclePredictionData as jest.Mock).mockReturnValue(calendar);
  });

  it("shows the server's test-based estimate over the calendar one", () => {
    (useCycleFertility as jest.Mock).mockReturnValue({
      isLoading: false,
      fertility: {
        ovulationEstimate: { date: '2026-05-13', basis: 'opk' },
        fertileWindowSeries: [{ date: '2026-05-08' }, { date: '2026-05-13' }],
      },
    });

    const screen = render(<FertilityCard date="2026-05-12" />);

    expect(screen.getByText('2026-05-13')).toBeTruthy();
    expect(screen.queryByText('2026-05-20')).toBeNull();
    expect(screen.getByText('Est. fertile window')).toBeTruthy();
  });

  it('keeps the window open the day after the server ovulation day', () => {
    (useCycleFertility as jest.Mock).mockReturnValue({
      isLoading: false,
      fertility: { ovulationEstimate: { date: '2026-05-11', basis: 'opk' } },
    });

    const screen = render(<FertilityCard date="2026-05-12" />);

    expect(screen.getByText('Est. fertile window')).toBeTruthy();
  });

  it('hides server dates when the fertile window is turned off', () => {
    mockSettings.show_fertile_window = false;
    (useCycleFertility as jest.Mock).mockReturnValue({
      isLoading: false,
      fertility: { ovulationEstimate: { date: '2026-05-12' } },
    });

    const screen = render(<FertilityCard date="2026-05-12" />);

    expect(screen.queryByText('2026-05-12')).toBeNull();
    expect(screen.queryByText('Est. fertile window')).toBeNull();
  });

  it('keeps the history-based date over a calendar-only server estimate', () => {
    (useCycleFertility as jest.Mock).mockReturnValue({
      isLoading: false,
      fertility: {
        ovulationEstimate: { date: '2026-05-13', basis: 'calendar' },
      },
    });

    const screen = render(<FertilityCard date="2026-05-12" />);

    expect(screen.getByText('2026-05-20')).toBeTruthy();
    expect(screen.queryByText('2026-05-13')).toBeNull();
  });

  it('falls back to the calendar prediction without a server estimate', () => {
    (useCycleFertility as jest.Mock).mockReturnValue({
      isLoading: false,
      fertility: { ovulationEstimate: null, fertileWindowSeries: [] },
    });

    const screen = render(<FertilityCard date="2026-05-12" />);

    expect(screen.getByText('2026-05-20')).toBeTruthy();
    expect(screen.queryByText('Est. fertile window')).toBeNull();
  });
});
