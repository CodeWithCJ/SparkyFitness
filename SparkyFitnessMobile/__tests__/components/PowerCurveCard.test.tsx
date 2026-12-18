import React from 'react';
import { render, within } from '@testing-library/react-native';
import type { PowerCurveResponse } from '@workspace/shared';
import PowerCurveCard from '../../src/components/exerciseStats/PowerCurveCard';

const DURATIONS = [5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600];
const best = (watts: number, entryDate = '2026-11-02') => ({
  watts,
  activityId: 'ride-1',
  activityName: 'Morning Ride',
  entryDate,
});
const response = (
  fields: Partial<PowerCurveResponse> = {}
): PowerCurveResponse => ({
  durations: DURATIONS,
  days: 90,
  recent: DURATIONS.map((d) =>
    d <= 1200 ? best(Math.round(4000 / Math.sqrt(d))) : null
  ),
  allTime: DURATIONS.map((d) =>
    d <= 1200 ? best(Math.round(4200 / Math.sqrt(d)), '2026-05-01') : null
  ),
  recentRides: 1,
  totalRides: 5,
  ...fields,
});

describe('PowerCurveCard', () => {
  it('draws nothing without rides with power', () => {
    expect(
      render(<PowerCurveCard data={undefined} />).queryByTestId(
        'power-curve-card'
      )
    ).toBeNull();
    expect(
      render(
        <PowerCurveCard data={response({ totalRides: 0 })} />
      ).queryByTestId('power-curve-card')
    ).toBeNull();
  });

  it('charts the recent and all-time curves', () => {
    const screen = render(<PowerCurveCard data={response()} />);
    const chart = screen.getByTestId('cartesian-chart');
    expect(chart.props.yKeys).toEqual(['main', 'other']);
    expect(
      chart.props.data.map((row: { main: number | null }) => row.main)
    ).toEqual(response().recent.map((b) => b?.watts ?? null));
    expect(screen.getAllByText('Last 90 days').length).toBeGreaterThan(0);
    expect(screen.getAllByText('All rides').length).toBeGreaterThan(0);
    expect(
      screen.getByText(/1 ride with power in the last 90 days\.$/)
    ).toBeTruthy();
  });

  it('lists the 5 s, 1 min, 5 min and 20 min bests', () => {
    const screen = render(<PowerCurveCard data={response()} />);
    for (const seconds of [5, 60, 300, 1200]) {
      expect(screen.getByTestId(`power-curve-row-${seconds}`)).toBeTruthy();
    }
    const sprint = within(screen.getByTestId('power-curve-row-5'));
    expect(sprint.getByText('5 s')).toBeTruthy();
    expect(sprint.getByText('1,789 W')).toBeTruthy();
    expect(sprint.getByText('1,878 W')).toBeTruthy();
  });

  it('shows a dash where no ride held that long', () => {
    const screen = render(
      <PowerCurveCard data={response({ recent: DURATIONS.map(() => null) })} />
    );
    expect(
      within(screen.getByTestId('power-curve-row-1200')).getByText('–')
    ).toBeTruthy();
  });
});
