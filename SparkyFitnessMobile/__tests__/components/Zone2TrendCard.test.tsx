import React from 'react';
import { render, screen } from '@testing-library/react-native';
import type { Zone2TrendResponse } from '@workspace/shared';
import Zone2TrendCard from '../../src/components/exerciseStats/Zone2TrendCard';

const none = { inZonePercent: null, abovePercent: null, belowPercent: null };
const trend: Zone2TrendResponse = {
  range: { lowerBpm: 114, upperBpm: 132 },
  weeks: [
    { weekStart: '2026-04-06', runs: 0, ...none },
    {
      weekStart: '2026-04-13',
      runs: 2,
      inZonePercent: 60,
      abovePercent: 30,
      belowPercent: 10,
    },
    { weekStart: '2026-04-20', runs: 0, ...none },
  ],
};

describe('Zone2TrendCard', () => {
  it('leads with the latest week that has a run and draws only such weeks', () => {
    render(<Zone2TrendCard trend={trend} />);
    expect(screen.getByText('60%')).toBeTruthy();
    expect(
      screen.getByText(/60% in Zone 2, 30% above, 10% below/)
    ).toBeTruthy();
    expect(screen.getByText(/114 to 132 bpm/)).toBeTruthy();
    expect(screen.getByTestId('zone2-week-2026-04-13')).toBeTruthy();
    expect(screen.queryByTestId('zone2-week-2026-04-06')).toBeNull();
  });

  it('shows nothing without a measured run or without data', () => {
    const { rerender } = render(<Zone2TrendCard trend={undefined} />);
    expect(screen.queryByTestId('zone2-trend')).toBeNull();
    rerender(
      <Zone2TrendCard trend={{ ...trend, weeks: trend.weeks.slice(0, 1) }} />
    );
    expect(screen.queryByTestId('zone2-trend')).toBeNull();
  });
});
