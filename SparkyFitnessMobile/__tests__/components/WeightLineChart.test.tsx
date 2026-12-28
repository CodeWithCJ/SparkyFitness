import React from 'react';
import { render, screen } from '@testing-library/react-native';
import WeightLineChart from '../../src/components/WeightLineChart';
import type { WeightDataPoint } from '../../src/hooks/useMeasurementsRange';

// The global `victory-native` mock in jest.setup.js drops `CartesianChart`'s children and
// exports neither `Line` nor `Scatter`, so no mark would ever render. Stub the chart to
// invoke its render-prop with plotted points, and each mark as an identifiable View.
// `LineSeriesMark` itself is deliberately left real, so these cases assert what the user
// actually sees rather than only the prop wiring.
jest.mock('victory-native', () => {
  const ReactModule: typeof import('react') = require('react');
  const { View }: typeof import('react-native') = require('react-native');
  return {
    CartesianChart: ({
      children,
      data,
      domain,
      yAxis,
    }: {
      children: (arg: unknown) => React.ReactNode;
      data: { day: string; weight: number; trend: number }[];
      domain?: { y?: [number, number] };
      yAxis?: unknown;
    }) => {
      // Stable identity across renders: `ChartLayoutReporter` reports the render arg through
      // an effect keyed on it, so fresh objects each render would spin the chart's layout state.
      const renderArg = ReactModule.useMemo(
        () => ({
          points: {
            weight: data.map((datum, index) => ({
              x: index * 10,
              xValue: datum.day,
              y: 100 - index,
              yValue: datum.weight,
            })),
            trend: data.map((datum, index) => ({
              x: index * 10,
              xValue: datum.day,
              y: 100 - index,
              yValue: datum.trend,
            })),
          },
          chartBounds: { left: 0, right: 100, top: 0, bottom: 100 },
          // Identity scale: simple enough for a test to hand-verify a goal line's position.
          yScale: (value: number) => value,
        }),
        [data]
      );

      return ReactModule.createElement(
        View,
        { testID: 'cartesian-chart', domain, yAxis },
        children(renderArg)
      );
    },
    // `TrendGoalLine` draws its stepped goal line through this same `Line`, distinguished
    // here by `curveType` -- the weight data series always uses "cardinal".
    Line: (props: Record<string, unknown>) =>
      ReactModule.createElement(View, {
        testID: props.curveType === 'stepAfter' ? 'goal-line' : 'line-mark',
        ...props,
      }),
    Scatter: (props: Record<string, unknown>) =>
      ReactModule.createElement(View, { testID: 'scatter-mark', ...props }),
  };
});

jest.mock('@shopify/react-native-skia', () => ({
  DashPathEffect: () => null,
  matchFont: jest.fn(() => null),
}));

const weightSeries = (count: number): WeightDataPoint[] =>
  Array.from({ length: count }, (_, index) => ({
    day: `2026-06-0${index + 1}`,
    weight: 80 + index,
  }));

const renderChart = (data: WeightDataPoint[], goal?: number | null) =>
  render(
    <WeightLineChart
      data={data}
      isLoading={false}
      isError={false}
      range="7d"
      unit="kg"
      goal={goal}
    />
  );

describe('WeightLineChart', () => {
  it('draws a point mark when the window holds a single weigh-in', () => {
    renderChart(weightSeries(1));

    // One for the raw readings, one for the trend.
    expect(screen.getAllByTestId('scatter-mark')).toHaveLength(2);
    expect(screen.queryByTestId('line-mark')).toBeNull();
  });

  it('smooths the trend line as a 7-day average unless the account chose otherwise', () => {
    renderChart(weightSeries(3));
    const [, trend] = screen.getAllByTestId('line-mark');
    const last = trend.props.points[2].yValue as number;
    expect(last).toBeCloseTo(81, 5);
  });

  it('smooths the trend line exponentially when the account chose it', () => {
    render(
      <WeightLineChart
        data={weightSeries(3)}
        isLoading={false}
        isError={false}
        range="7d"
        unit="kg"
        trendOptions={{ method: 'ema', alpha: 0.5 }}
      />
    );
    const [readings, trend] = screen.getAllByTestId('line-mark');
    // Seeded on the first weigh-in: 80, 80.5, 81.25.
    expect(trend.props.points.map((p: { yValue: number }) => p.yValue)).toEqual(
      [80, 80.5, 81.25]
    );
    // The raw readings are never smoothed.
    expect(
      readings.props.points.map((p: { yValue: number }) => p.yValue)
    ).toEqual([80, 81, 82]);
  });

  it('draws a line when the window holds several weigh-ins', () => {
    renderChart(weightSeries(3));

    expect(screen.getAllByTestId('line-mark')).toHaveLength(2);
    expect(screen.queryByTestId('scatter-mark')).toBeNull();
  });

  it("keeps the weight line's stroke, curve, and animation settings", () => {
    renderChart(weightSeries(3));

    // The raw readings are drawn first, thin; the smoothed trend is the bold line on top.
    const [readings, trend] = screen.getAllByTestId('line-mark');
    expect(readings.props.strokeWidth).toBe(1);
    expect(readings.props.curveType).toBe('cardinal');
    expect(trend.props.strokeWidth).toBe(2.5);
    for (const line of [readings, trend]) {
      expect(line.props.connectMissingData).toBe(true);
      expect(line.props.animate).toEqual({ type: 'timing', duration: 300 });
      // The global `uniwind` mock resolves every CSS variable to this value.
      expect(line.props.color).toBe('#888888');
    }
  });

  // The pager only reaches Weight with an empty window through its fallback, when no shown
  // trend has data. Returning null there left the Health Trends heading over blank space,
  // so this card carries its own empty state like Steps and Sleep do.
  it('says there is no weight data when the window is empty and the query is idle', () => {
    renderChart([]);

    expect(screen.getByText('No weight data for this period')).toBeTruthy();
    expect(screen.getByText('Weight')).toBeTruthy();
    expect(screen.queryByTestId('cartesian-chart')).toBeNull();
  });

  it('expands the y-domain to a nice round range that includes a goal outside the plotted range', () => {
    // weightSeries(3) plots 80, 81, 82.
    renderChart(weightSeries(3), 65);

    expect(screen.getByTestId('cartesian-chart').props.domain).toEqual({
      y: [65, 85],
    });
  });

  it('labels a nice round whole-number range from the data alone when there is no goal', () => {
    renderChart(weightSeries(3));

    expect(screen.getByTestId('cartesian-chart').props.domain).toEqual({
      y: [80, 82],
    });
  });

  it('renders a dashed goal line at the goal value', () => {
    renderChart(weightSeries(3), 65);

    const goalLine = screen.getByTestId('goal-line');
    expect(goalLine.props.points[0]).toMatchObject({ x: 0, y: 65 });
    expect(goalLine.props.points.at(-1)).toMatchObject({ x: 100, y: 65 });
  });

  it('renders no goal line when there is no goal', () => {
    renderChart(weightSeries(3));

    expect(screen.queryByTestId('goal-line')).toBeNull();
  });

  it('labels the y-axis in nice round whole numbers up to a goal outside the plotted range', () => {
    // weightSeries(3) plots 80, 81, 82.
    renderChart(weightSeries(3), 65);

    const [yAxisConfig] = screen.getByTestId('cartesian-chart').props.yAxis;
    expect(yAxisConfig.tickValues).toEqual([65, 70, 75, 80, 85]);
  });

  it('labels the y-axis in whole numbers from the data alone when there is no goal', () => {
    renderChart(weightSeries(3));

    const [yAxisConfig] = screen.getByTestId('cartesian-chart').props.yAxis;
    expect(yAxisConfig.tickValues).toEqual([80, 81, 82]);
  });

  // A `tickCount` smaller than `tickValues.length` makes victory-native re-sample the array
  // by index (`downsampleTicks`), which can silently skip an interior value — e.g. 6 values
  // downsampled to 5 drops index 2 because `Math.round(2.5)` rounds up to index 3.
  it('sets tickCount to match tickValues.length so no interior tick is silently dropped', () => {
    // A 60-65 range labels in 6 whole-number steps (60,61,62,63,64,65) — one more than the
    // default 5-tick target.
    renderChart([{ day: '2026-06-01', weight: 65 }], 60);

    const [yAxisConfig] = screen.getByTestId('cartesian-chart').props.yAxis;
    expect(yAxisConfig.tickValues).toEqual([60, 61, 62, 63, 64, 65]);
    expect(yAxisConfig.tickCount).toBe(yAxisConfig.tickValues.length);
  });

  describe('forecast summary', () => {
    const lossSeries = (count: number): WeightDataPoint[] =>
      Array.from({ length: count }, (_, index) => ({
        day: new Date(Date.UTC(2026, 5, 1 + index)).toISOString().slice(0, 10),
        weight: 100 - 0.1 * index,
      }));

    it('shows the trend, weekly rate and projected goal date', () => {
      renderChart(lossSeries(60), 90);

      expect(screen.getByTestId('weight-forecast-trend')).toBeTruthy();
      expect(screen.getByText('-0.7 kg')).toBeTruthy();
      expect(screen.getByText('Goal date')).toBeTruthy();
    });

    it('includes the year in the projected goal date', () => {
      renderChart(lossSeries(60), 90);

      expect(screen.getByText(/\b20\d{2}\b/)).toBeTruthy();
    });

    it('omits the goal tile when no goal is set', () => {
      renderChart(lossSeries(60));

      expect(screen.getByTestId('weight-forecast-rate')).toBeTruthy();
      expect(screen.queryByTestId('weight-forecast-goal')).toBeNull();
    });

    it('shows a dash for the rate until there are enough weigh-ins', () => {
      renderChart(lossSeries(2), 90);

      expect(screen.getByTestId('weight-forecast-trend')).toBeTruthy();
      expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    });

    it('says when the trend is moving away from the goal', () => {
      renderChart(lossSeries(60), 110);

      expect(screen.getByText('Moving away')).toBeTruthy();
    });
  });
});

describe('WeightLineChart for another measurement', () => {
  const bodyFatSeries = (count: number): WeightDataPoint[] =>
    Array.from({ length: count }, (_, index) => ({
      day: new Date(Date.UTC(2026, 5, 1 + index)).toISOString().slice(0, 10),
      weight: 25 - 0.05 * index,
    }));

  it('uses the given title, unit and test IDs, and projects the goal', () => {
    const screen = render(
      <WeightLineChart
        data={bodyFatSeries(60)}
        isLoading={false}
        isError={false}
        range="30d"
        unit="%"
        goal={20}
        title="Body fat"
        emptyText="No body fat readings"
        testIDPrefix="body-fat"
      />
    );

    expect(screen.getByText('Body fat')).toBeTruthy();
    expect(screen.getByTestId('body-fat-forecast-trend')).toBeTruthy();
    expect(screen.getByTestId('body-fat-forecast-goal')).toBeTruthy();
    expect(screen.queryByTestId('weight-forecast-trend')).toBeNull();
    expect(screen.getByText(/\b20\d{2}\b/)).toBeTruthy();
    expect(screen.getByTestId('goal-line')).toBeTruthy();
  });

  it('shows its own empty text', () => {
    const screen = render(
      <WeightLineChart
        data={[]}
        isLoading={false}
        isError={false}
        range="30d"
        unit="%"
        emptyText="No body fat readings"
      />
    );
    expect(screen.getByText('No body fat readings')).toBeTruthy();
  });
});
