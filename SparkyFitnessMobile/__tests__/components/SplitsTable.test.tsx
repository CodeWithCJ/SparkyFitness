import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { SplitRow, Stat } from '../../src/components/recording/SplitRow';
import SplitsTable from '../../src/components/recording/SplitsTable';
import type { RecordedSplit } from '../../src/utils/gpsRecording';

const split = (
  index: number,
  seconds: number,
  extra: Partial<RecordedSplit> = {}
): RecordedSplit => ({
  index,
  distanceMeters: 1000,
  durationSeconds: seconds,
  startT: 0,
  endT: seconds * 1000,
  partial: false,
  ...extra,
});

describe('SplitsTable', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    [320, 256, 1.15, false],
    [360, 296, 1, false],
    [320, 256, 3.2, true],
    [360, 296, 3.571, true],
    [1024, 288, 2, true],
    [1024, 960, 3.571, false],
  ])(
    'keeps split labels with values at %i dp, %i dp table, %f scale',
    (width, tableWidth, fontScale, stacked) => {
      jest
        .spyOn(Dimensions, 'get')
        .mockReturnValue({ width, height: 800, scale: 3, fontScale });
      render(
        <SplitsTable
          unit="km"
          unitMeters={1000}
          splits={[
            split(1, 675, { elevationChangeMeters: -128, avgHeartRate: 178 }),
            split(2, 600),
          ]}
        />
      );
      fireEvent(screen.getByTestId('splits-table'), 'layout', {
        nativeEvent: { layout: { width: tableWidth } },
      });
      const row = within(screen.getByTestId('split-row-1'));
      for (const label of ['Km', 'Pace', 'Elev', 'HR']) {
        expect(screen.getAllByText(label)).toHaveLength(stacked ? 2 : 1);
        expect(Boolean(row.queryByText(label))).toBe(stacked);
      }
      if (stacked) {
        const pair = row.getByText('Pace').parent?.parent;
        expect(pair?.props.className).toContain('flex-wrap');
        expect(pair).toBe(row.getByText('11:15').parent?.parent);
        expect(pair).not.toBe(row.getByText('178').parent?.parent);
      }
      expect(row.getByText('11:15')).toBeOnTheScreen();
      expect(row.getByText('-128')).toBeOnTheScreen();
      expect(row.getByText('178')).toBeOnTheScreen();
      expect(
        within(screen.getByTestId('split-row-2')).getAllByText('–')
      ).toHaveLength(2);
    }
  );

  it('reserves a visible pace bar with all four columns at the first larger text step', () => {
    jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 320, height: 800, scale: 3, fontScale: 1.15 });
    render(
      <SplitsTable
        unit="km"
        unitMeters={1000}
        splits={[
          split(1, 675, { elevationChangeMeters: -128, avgHeartRate: 178 }),
        ]}
      />
    );
    fireEvent(screen.getByTestId('splits-table'), 'layout', {
      nativeEvent: { layout: { width: 256 } },
    });
    const row = within(screen.getByTestId('split-row-1'));
    const occupied = ['1', '11:15', '-128', '178'].reduce(
      (sum, text) =>
        sum + StyleSheet.flatten(row.getByText(text).props.style).width,
      0
    );
    expect(256 - occupied - 12).toBeGreaterThanOrEqual(36);
  });

  it('allows a long lap and clock to use separate lines at large text sizes', () => {
    jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 320, height: 800, scale: 3, fontScale: 3.2 });
    render(
      <>
        <SplitRow
          label="Lap 12"
          detail="10.45 km"
          pace="12:45 /km"
          fastest
          fastestLabel="Fastest"
          fraction={1}
        />
        <Stat label="Time" value="12:34:56" />
      </>
    );
    expect(
      screen.getByText('Lap 12 · 10.45 km').parent?.parent?.props.className
    ).toContain('flex-wrap');
    expect(screen.getByText('Fastest · 12:45 /km')).toBeOnTheScreen();
    expect(
      screen.getByText('12:34:56').parent?.parent?.props.style.flexBasis
    ).toBeGreaterThan(288);
  });

  it('lists each split with its pace, elevation change and heart rate', () => {
    render(
      <SplitsTable
        unit="km"
        unitMeters={1000}
        splits={[
          split(1, 388, { elevationChangeMeters: -0.2, avgHeartRate: 177 }),
          split(2, 364, { elevationChangeMeters: -4.1, avgHeartRate: 194 }),
        ]}
      />
    );
    expect(screen.getByText('Km')).toBeTruthy();
    expect(screen.getByText('Elev')).toBeTruthy();
    expect(screen.getByText('HR')).toBeTruthy();
    expect(screen.getByText('6:28')).toBeTruthy();
    expect(screen.getByText('6:04')).toBeTruthy();
    expect(screen.getByText('177')).toBeTruthy();
    expect(screen.getByText('-4')).toBeTruthy();
    // A drop of 0.2 m reads 0, not -0.
    expect(screen.getByText('0')).toBeTruthy();
  });

  it('leaves out the elevation and heart-rate columns when no split has them', () => {
    render(
      <SplitsTable unit="km" unitMeters={1000} splits={[split(1, 360)]} />
    );
    expect(screen.queryByText('Elev')).toBeNull();
    expect(screen.queryByText('HR')).toBeNull();
  });

  it('shows feet and miles for the miles setting', () => {
    render(
      <SplitsTable
        unit="miles"
        unitMeters={1609.344}
        splits={[
          {
            ...split(1, 600),
            distanceMeters: 1609.344,
            elevationChangeMeters: 10,
          },
        ]}
      />
    );
    expect(screen.getByText('Mi')).toBeTruthy();
    expect(screen.getByText('33')).toBeTruthy();
  });

  it('labels a trailing partial split by its distance', () => {
    render(
      <SplitsTable
        unit="km"
        unitMeters={1000}
        splits={[
          split(1, 360),
          { ...split(2, 150), distanceMeters: 420, partial: true },
        ]}
      />
    );
    expect(screen.getByText('0.42')).toBeTruthy();
  });
});
