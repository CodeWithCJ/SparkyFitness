import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { AdaptiveTdeeRangeRow } from '@workspace/shared';
import ExpenditureLineChart from '../../src/components/ExpenditureLineChart';
import { useEnergyUnit } from '../../src/hooks/useEnergyUnit';

// The global `victory-native` mock drops `CartesianChart`'s children and exports neither
// `Line` nor `Scatter`. Stub the chart to hand its render-prop one plotted series per y key
// (tagged with its key so a mark can say which series it draws), and each mark as a View.
jest.mock('victory-native', () => {
  const ReactModule: typeof import('react') = require('react');
  const { View }: typeof import('react-native') = require('react-native');
  return {
    CartesianChart: ({
      children,
      data,
      yKeys,
      domain,
    }: {
      children: (arg: unknown) => React.ReactNode;
      data: Record<string, number | string | null>[];
      yKeys: string[];
      domain?: { y?: [number, number] };
    }) => {
      const renderArg = ReactModule.useMemo(() => {
        const points: Record<string, unknown[]> = {};
        for (const key of yKeys) {
          const series = data.map((datum, index) => ({
            x: index * 10,
            xValue: datum.day,
            y: datum[key] === null ? null : 100 - index,
            yValue: datum[key],
          }));
          points[key] = Object.assign(series, { seriesKey: key });
        }
        return {
          points,
          chartBounds: { left: 0, right: 100, top: 0, bottom: 100 },
          yScale: (value: number) => value,
        };
      }, [data, yKeys]);
      return ReactModule.createElement(
        View,
        { testID: 'cartesian-chart', data, domain },
        children(renderArg)
      );
    },
    Line: (props: { points: { seriesKey?: string } }) =>
      ReactModule.createElement(View, {
        testID: `line-${props.points.seriesKey}`,
      }),
    Scatter: (props: { points: { seriesKey?: string } }) =>
      ReactModule.createElement(View, {
        testID: `scatter-${props.points.seriesKey}`,
      }),
  };
});

jest.mock('@shopify/react-native-skia', () => ({
  DashPathEffect: () => null,
  matchFont: jest.fn(() => null),
}));

const row = (
  date: string,
  overrides: Partial<AdaptiveTdeeRangeRow> = {}
): AdaptiveTdeeRangeRow => ({
  date,
  tdee: 2500,
  confidence: 'HIGH',
  isFallback: false,
  daysOfData: 40,
  estimateStatus: 'adaptive',
  avgIntake: 2300,
  observedWeightDays: 20,
  ...overrides,
});

const renderChart = (
  data: AdaptiveTdeeRangeRow[],
  props: Partial<React.ComponentProps<typeof ExpenditureLineChart>> = {}
) =>
  render(
    <ExpenditureLineChart
      data={data}
      isLoading={false}
      isError={false}
      xLabels="30d90d"
      {...props}
    />
  );

const chartData = () =>
  screen.getByTestId('cartesian-chart').props.data as Record<
    string,
    number | string | null
  >[];

beforeEach(() => {
  jest.mocked(useEnergyUnit).mockReturnValue('kcal');
});

describe('ExpenditureLineChart', () => {
  test('draws the measured line and keeps a formula baseline off it', () => {
    renderChart([
      row('2026-11-01', {
        tdee: 2150,
        isFallback: true,
        estimateStatus: 'fallback',
      }),
      row('2026-11-02', { tdee: 2480 }),
      row('2026-11-03', { tdee: 2500, estimateStatus: 'learning' }),
    ]);
    const [first, second, third] = chartData();
    expect(first).toMatchObject({ measured: null, fallback: 2150 });
    expect(second).toMatchObject({ measured: 2480, fallback: null });
    expect(third).toMatchObject({
      measured: 2500,
      fallback: null,
      learning: 2500,
    });
    expect(screen.getByTestId('line-measured')).toBeTruthy();
    expect(screen.getByTestId('line-fallback')).toBeTruthy();
    expect(screen.getByTestId('scatter-learning')).toBeTruthy();
  });

  test('marks only the states that are present, and names them', () => {
    renderChart([
      row('2026-11-01', { estimateStatus: 'held' }),
      row('2026-11-02', { estimateStatus: 'fading' }),
      row('2026-11-03'),
    ]);
    expect(screen.getByTestId('expenditure-legend-held')).toBeTruthy();
    expect(screen.getByTestId('expenditure-legend-fading')).toBeTruthy();
    expect(screen.queryByTestId('expenditure-legend-learning')).toBeNull();
    expect(screen.queryByTestId('expenditure-legend-fallback')).toBeNull();
    expect(
      screen.getByText('Carried forward (no recent weigh-in)')
    ).toBeTruthy();
    expect(screen.getByText('Fading back toward the formula')).toBeTruthy();
  });

  test('shows the energy in the account unit', () => {
    jest.mocked(useEnergyUnit).mockReturnValue('kJ');
    renderChart([row('2026-11-02', { tdee: 2000, avgIntake: 1000 })]);
    expect(chartData()[0]).toMatchObject({
      measured: Math.round(2000 * 4.184),
      intake: Math.round(1000 * 4.184),
    });
    expect(screen.getByTestId('expenditure-now').props.children).toBeTruthy();
    expect(screen.getAllByText(/kJ/).length).toBeGreaterThan(0);
  });

  test('draws the average intake by default and takes it off when toggled', () => {
    renderChart([row('2026-11-02'), row('2026-11-03')]);
    expect(screen.getByTestId('line-intake')).toBeTruthy();
    expect(chartData()[0]?.intake).toBe(2300);
    fireEvent.press(screen.getByTestId('expenditure-intake-toggle'));
    expect(screen.queryByTestId('line-intake')).toBeNull();
    expect(chartData()[0]?.intake).toBeNull();
    expect(
      screen.getByTestId('expenditure-intake-toggle').props.accessibilityState
        .checked
    ).toBe(false);
  });

  test('summarises the latest estimate, its intake and its status', () => {
    renderChart([
      row('2026-11-02', { tdee: 2480 }),
      row('2026-11-03', {
        tdee: 2490,
        avgIntake: 2210,
        estimateStatus: 'held',
      }),
    ]);
    expect(screen.getByTestId('expenditure-now')).toHaveTextContent(
      /2,490 kcal/
    );
    expect(screen.getByTestId('expenditure-intake')).toHaveTextContent(
      /2,210 kcal/
    );
    expect(screen.getByTestId('expenditure-status')).toHaveTextContent(
      /Carried forward \(no recent weigh-in\)/
    );
  });

  test('describes the newest point in every tile, never mixing in an older estimate', () => {
    renderChart([
      row('2026-11-02', { tdee: 2500, avgIntake: 2400 }),
      row('2026-11-03', {
        tdee: 2200,
        avgIntake: 2100,
        isFallback: true,
        estimateStatus: 'fallback',
      }),
    ]);
    expect(screen.getByTestId('expenditure-now')).toHaveTextContent(/^—/);
    expect(screen.getByTestId('expenditure-now')).not.toHaveTextContent(
      /2,500/
    );
    // A formula-baseline day carries no intake either: nothing here is from an older day.
    expect(screen.getByTestId('expenditure-intake')).toHaveTextContent(/^—/);
    expect(screen.getByTestId('expenditure-intake')).not.toHaveTextContent(
      /2,400/
    );
    expect(screen.getByTestId('expenditure-status')).toHaveTextContent(
      /formula/i
    );
  });

  test('explains what is needed instead of drawing a formula line when nothing is learned', () => {
    renderChart([
      row('2026-11-01', {
        isFallback: true,
        estimateStatus: 'fallback',
        observedWeightDays: 1,
        daysOfData: 6,
      }),
      row('2026-11-02', {
        isFallback: true,
        estimateStatus: 'fallback',
        observedWeightDays: 1,
        daysOfData: 7,
      }),
    ]);
    expect(screen.getByTestId('expenditure-empty')).toBeTruthy();
    expect(screen.getByText(/at least 2 weigh-ins/)).toBeTruthy();
    expect(
      screen.getByText(/Counted so far: 1 weigh-ins and 7 days of food\./)
    ).toBeTruthy();
    expect(screen.queryByTestId('cartesian-chart')).toBeNull();
  });

  test('shows loading and failure without a chart', () => {
    const { rerender } = render(
      <ExpenditureLineChart data={[]} isLoading isError={false} xLabels="7d" />
    );
    expect(screen.getByText('Loading...')).toBeTruthy();
    rerender(
      <ExpenditureLineChart data={[]} isLoading={false} isError xLabels="7d" />
    );
    expect(
      screen.getByText('Failed to load your expenditure estimate')
    ).toBeTruthy();
    expect(screen.queryByTestId('cartesian-chart')).toBeNull();
  });

  test('says when it shows a point a week', () => {
    renderChart([row('2026-11-02')], { granularity: 'weekly' });
    expect(screen.getByText(/One point a week/)).toBeTruthy();
  });

  test('says the newest estimate is held at its limit, and which way the logs point', () => {
    renderChart([
      row('2026-11-02'),
      row('2026-11-03', { wasClamped: true, rawTdee: 2700, clampMax: 2506 }),
    ]);
    expect(screen.getByTestId('expenditure-limit')).toHaveTextContent(
      /Your logs point higher.*500 kcal.*not too low/
    );
    expect(screen.getByTestId('expenditure-status')).toHaveTextContent(
      /Held at limit/
    );
  });

  test('has no limit note while the newest estimate is within it', () => {
    renderChart([row('2026-11-02', { wasClamped: true }), row('2026-11-03')]);
    expect(screen.queryByTestId('expenditure-limit')).toBeNull();
  });
});
