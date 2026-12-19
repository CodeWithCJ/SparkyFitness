import React from 'react';
import { render } from '@testing-library/react-native';
import ActivityMetricChart, {
  type ActivityMetricSeries,
} from '../../src/components/exerciseStats/ActivityMetricChart';

const pace: ActivityMetricSeries = {
  label: 'Pace',
  color: '#00f',
  values: [300, null, 360],
  formatValue: (value) => `${value}s`,
  inverted: true,
};
const heartRate: ActivityMetricSeries = {
  label: 'Heart Rate',
  color: '#f00',
  values: [120, 140, 160],
  formatValue: (value) => `${value} bpm`,
};

const renderChart = (overlay: ActivityMetricSeries | null = null) =>
  render(
    <ActivityMetricChart
      x={[0, 1, 2]}
      formatX={String}
      xAxisCaption="Minutes from start"
      labelColor="#999"
      primary={pace}
      overlay={overlay}
    />
  );

describe('ActivityMetricChart', () => {
  it('draws one metric on the left scale with no legend', () => {
    const screen = renderChart();
    const chart = screen.getByTestId('cartesian-chart');
    expect(chart.props.yKeys).toEqual(['primary']);
    expect(chart.props.yAxis).toHaveLength(1);
    expect(screen.queryByTestId('activity-chart-legend')).toBeNull();
    expect(screen.getByText('Minutes from start')).toBeTruthy();
  });

  it('draws pace upside down, so faster is higher, and labels it as pace', () => {
    const chart = renderChart().getByTestId('cartesian-chart');
    expect(
      chart.props.data.map((row: { primary: number | null }) => row.primary)
    ).toEqual([-300, null, -360]);
    expect(chart.props.yAxis[0].formatYLabel(-330)).toBe('330s');
    expect(chart.props.yAxis[0].formatYLabel(null)).toBe('');
  });

  it('puts an overlay on its own scale on the right, with a legend', () => {
    const screen = renderChart(heartRate);
    const chart = screen.getByTestId('cartesian-chart');
    expect(chart.props.yKeys).toEqual(['primary', 'overlay']);
    expect(chart.props.yAxis[1]).toMatchObject({
      axisSide: 'right',
      yKeys: ['overlay'],
    });
    const [low, high] = chart.props.yAxis[1].domain;
    expect(low).toBeLessThanOrEqual(120);
    expect(high).toBeGreaterThanOrEqual(160);
    expect(chart.props.yAxis[1].formatYLabel(150)).toBe('150 bpm');
    expect(
      chart.props.data.map((row: { overlay: number | null }) => row.overlay)
    ).toEqual([120, 140, 160]);
    expect(screen.getByTestId('activity-chart-legend')).toBeTruthy();
    expect(screen.getByText('Pace')).toBeTruthy();
    expect(screen.getByText('Heart Rate')).toBeTruthy();
  });

  it('shares one scale with an overlay in the same unit', () => {
    const chart = render(
      <ActivityMetricChart
        x={[0, 1, 2]}
        formatX={String}
        xAxisCaption="Minutes from start"
        labelColor="#999"
        primary={{ ...pace, unit: 'pace' }}
        overlay={{
          ...pace,
          label: 'Grade-adjusted pace',
          values: [280, 400, 340],
          unit: 'pace',
        }}
      />
    ).getByTestId('cartesian-chart');
    expect(chart.props.yAxis).toHaveLength(1);
    expect(chart.props.yAxis[0].yKeys).toEqual(['primary', 'overlay']);
    const [low, high] = chart.props.yAxis[0].domain;
    expect(low).toBeLessThanOrEqual(-400);
    expect(high).toBeGreaterThanOrEqual(-280);
  });
});
