import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import LapsTable from '../../src/components/exerciseStats/LapsTable';
import { initializeI18n } from '../../src/localization/i18n';
import type { LapRow } from '../../src/utils/activityLaps';

const lap = (index: number, extra: Partial<LapRow> = {}): LapRow => ({
  index,
  startMs: index * 300_000,
  endMs: (index + 1) * 300_000,
  durationSeconds: 300,
  distanceMeters: 1000,
  avgHeartRate: 150,
  ...extra,
});

describe('LapsTable', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  it('shows distance, time, pace and heart rate for each lap', () => {
    const screen = render(
      <LapsTable
        laps={[lap(1), lap(2, { durationSeconds: 270, avgHeartRate: 161.6 })]}
        unitMeters={1000}
        distanceUnitLabel="km"
        paceUnitLabel="/km"
        selectedLap={null}
        onSelectLap={jest.fn()}
      />
    );
    expect(screen.getByText('Dist (km)')).toBeTruthy();
    expect(screen.getByText('HR')).toBeTruthy();
    expect(screen.getAllByText('1.00')).toHaveLength(2);
    // A 1 km lap: its time and its pace per km read the same.
    expect(screen.getAllByText('5:00')).toHaveLength(2);
    expect(screen.getAllByText('4:30')).toHaveLength(2);
    expect(screen.getByText('162')).toBeTruthy();
  });

  it('leaves out distance, pace and heart rate when no lap has them', () => {
    const screen = render(
      <LapsTable
        laps={[
          lap(1, { distanceMeters: null, avgHeartRate: null }),
          lap(2, { distanceMeters: null, avgHeartRate: null }),
        ]}
        unitMeters={1000}
        distanceUnitLabel="km"
        paceUnitLabel="/km"
        selectedLap={null}
        onSelectLap={jest.fn()}
      />
    );
    expect(screen.queryByText('Dist (km)')).toBeNull();
    expect(screen.queryByText('Pace (/km)')).toBeNull();
    expect(screen.queryByText('HR')).toBeNull();
    expect(screen.getByText('Time')).toBeTruthy();
  });

  it('selects a lap on tap and clears it on a second tap', () => {
    const onSelectLap = jest.fn();
    const screen = render(
      <LapsTable
        laps={[lap(1), lap(2)]}
        unitMeters={1000}
        distanceUnitLabel="km"
        paceUnitLabel="/km"
        selectedLap={2}
        onSelectLap={onSelectLap}
      />
    );
    fireEvent.press(screen.getByTestId('lap-row-1'));
    expect(onSelectLap).toHaveBeenLastCalledWith(1);
    fireEvent.press(screen.getByTestId('lap-row-2'));
    expect(onSelectLap).toHaveBeenLastCalledWith(null);
    expect(
      screen.getByTestId('lap-row-2').props.accessibilityState
    ).toMatchObject({ selected: true });
  });
});
