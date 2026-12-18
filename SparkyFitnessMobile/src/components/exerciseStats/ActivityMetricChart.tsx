import React, { useMemo } from 'react';
import { View, Text } from 'react-native';
import { Area, CartesianChart } from 'victory-native';
import {
  useChartFont,
  CHART_LABEL_FONT_SIZE,
  computeNiceYAxisScale,
} from '../charts/chartFormatting';
import LineSeriesMark from '../charts/LineSeriesMark';

/** One metric's readings, lined up with the chart's x values. */
export interface ActivityMetricSeries {
  /** Null is a gap in the line (no reading, or a stop). */
  values: readonly (number | null)[];
  color: string;
  /** Legend text, shown when there is an overlay. */
  label: string;
  formatValue: (value: number) => string;
  /** Draws larger values lower, so a faster pace sits higher. */
  inverted?: boolean;
  /** Fills under the line, for elevation. */
  filled?: boolean;
}

interface ActivityMetricChartProps {
  /** Minutes or distance from the start, one per reading. */
  x: readonly number[];
  formatX: (value: number) => string;
  /** Caption under the x axis. */
  xAxisCaption: string;
  /** Muted colour for the axis labels. */
  labelColor: string;
  primary: ActivityMetricSeries;
  /** Drawn on its own scale on the right. */
  overlay?: ActivityMetricSeries | null;
}

type Row = { x: number; primary: number | null; overlay: number | null };

const plotted = (series: ActivityMetricSeries, value: number | null) =>
  value == null ? null : series.inverted ? -value : value;

function axisScale(rows: readonly Row[], key: 'primary' | 'overlay') {
  const values = rows
    .map((row) => row[key])
    .filter((value): value is number => value != null);
  return values.length > 0
    ? computeNiceYAxisScale(Math.min(...values), Math.max(...values))
    : undefined;
}

type SeriesPoints = Parameters<typeof Area>[0]['points'];

/** The contiguous stretches of a series that have a reading. */
function readingRuns(points: SeriesPoints): SeriesPoints[] {
  const runs: SeriesPoints[] = [];
  let current: SeriesPoints = [];
  for (const point of points) {
    if (point.y == null) {
      if (current.length > 0) runs.push(current);
      current = [];
    } else {
      current.push(point);
    }
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

const LegendItem: React.FC<{ series: ActivityMetricSeries }> = ({ series }) => (
  <View className="flex-row items-center mr-4">
    <View
      style={{
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: series.color,
        marginRight: 6,
      }}
    />
    <Text className="text-text-secondary text-xs">{series.label}</Text>
  </View>
);

/**
 * One telemetry metric of a session, with an optional second metric laid over
 * it on its own scale on the right, as in Garmin Connect. A missing reading
 * breaks the line rather than dropping it to zero.
 */
const ActivityMetricChart: React.FC<ActivityMetricChartProps> = ({
  x,
  formatX,
  xAxisCaption,
  labelColor,
  primary,
  overlay,
}) => {
  const font = useChartFont(CHART_LABEL_FONT_SIZE);

  const rows = useMemo<Row[]>(
    () =>
      x.map((value, index) => ({
        x: value,
        primary: plotted(primary, primary.values[index] ?? null),
        overlay: overlay
          ? plotted(overlay, overlay.values[index] ?? null)
          : null,
      })),
    [x, primary, overlay]
  );
  const primaryScale = useMemo(() => axisScale(rows, 'primary'), [rows]);
  const overlayScale = useMemo(
    () => (overlay ? axisScale(rows, 'overlay') : undefined),
    [rows, overlay]
  );

  const axisLabel = (series: ActivityMetricSeries) => (value: number) =>
    series.formatValue(series.inverted ? -value : value);

  const yAxis = [
    {
      yKeys: ['primary' as const],
      axisSide: 'left' as const,
      domain: primaryScale
        ? ([primaryScale.min, primaryScale.max] as [number, number])
        : undefined,
      font,
      tickCount: primaryScale?.tickValues.length ?? 5,
      tickValues: primaryScale?.tickValues,
      labelColor,
      formatYLabel: (value: number | null) =>
        value == null ? '' : axisLabel(primary)(value),
    },
    ...(overlay && overlayScale
      ? [
          {
            yKeys: ['overlay' as const],
            axisSide: 'right' as const,
            domain: [overlayScale.min, overlayScale.max] as [number, number],
            font,
            tickCount: overlayScale.tickValues.length,
            tickValues: overlayScale.tickValues,
            labelColor,
            // The left axis draws the grid; a second set of lines is noise.
            lineWidth: 0,
            formatYLabel: (value: number | null) =>
              value == null ? '' : axisLabel(overlay)(value),
          },
        ]
      : []),
  ];

  // Elevation reads as a backdrop when it is the overlay, so it goes first.
  const layers = (
    points: Record<'primary' | 'overlay', Parameters<typeof Area>[0]['points']>,
    bottom: number
  ) =>
    [
      ...(overlay ? [{ series: overlay, key: 'overlay' as const }] : []),
      { series: primary, key: 'primary' as const },
    ]
      .sort(
        (a, b) =>
          Number(Boolean(b.series.filled)) - Number(Boolean(a.series.filled))
      )
      .map(({ series, key }) => (
        <React.Fragment key={key}>
          {series.filled ? (
            <Area
              points={points[key]}
              y0={bottom}
              color={series.color}
              opacity={0.2}
              curveType="linear"
            />
          ) : null}
          {/* One mark per run of readings: a lone reading between two gaps is
              a dot, not a line the chart would drop. */}
          {readingRuns(points[key]).map((run, index) => (
            <LineSeriesMark
              key={index}
              points={run}
              color={series.color}
              strokeWidth={2}
              curveType="linear"
            />
          ))}
        </React.Fragment>
      ));

  return (
    <View>
      {overlay ? (
        <View className="flex-row mb-2" testID="activity-chart-legend">
          <LegendItem series={primary} />
          <LegendItem series={overlay} />
        </View>
      ) : null}
      <View style={{ height: 180 }}>
        <CartesianChart
          data={rows}
          xKey="x"
          yKeys={overlay ? ['primary', 'overlay'] : ['primary']}
          domainPadding={{ top: 8, bottom: 8 }}
          xAxis={{
            font,
            tickCount: 5,
            labelColor,
            formatXLabel: (value) => formatX(Number(value)),
          }}
          yAxis={yAxis}
        >
          {({ points, chartBounds }) => (
            <>{layers(points, chartBounds.bottom)}</>
          )}
        </CartesianChart>
      </View>
      <Text className="text-text-muted text-xs text-center mt-1">
        {xAxisCaption}
      </Text>
    </View>
  );
};

export default ActivityMetricChart;
