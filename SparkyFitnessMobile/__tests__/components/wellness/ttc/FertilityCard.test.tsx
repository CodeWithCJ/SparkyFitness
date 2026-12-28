import React from 'react';
import { render } from '@testing-library/react-native';
import FertilityCard from '../../../../src/components/wellness/ttc/FertilityCard';
import { useCycleFertility } from '../../../../src/hooks/useCycleInsights';
import { useCyclePredictionData } from '../../../../src/hooks/useCyclePredictionData';

jest.mock('../../../../src/hooks/useCycleInsights', () => ({
  useCycleFertility: jest.fn(),
}));
jest.mock('../../../../src/hooks/useCyclePredictionData', () => ({
  useCyclePredictionData: jest.fn(),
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
    (useCyclePredictionData as jest.Mock).mockReturnValue(calendar);
  });

  it("shows the server's test-based estimate over the calendar one", () => {
    (useCycleFertility as jest.Mock).mockReturnValue({
      isLoading: false,
      fertility: {
        ovulationEstimate: { date: '2026-05-13' },
        fertileWindowSeries: [{ date: '2026-05-08' }, { date: '2026-05-13' }],
      },
    });

    const screen = render(<FertilityCard date="2026-05-12" />);

    expect(screen.getByText('2026-05-13')).toBeTruthy();
    expect(screen.queryByText('2026-05-20')).toBeNull();
    expect(screen.getByText('Est. fertile window')).toBeTruthy();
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
