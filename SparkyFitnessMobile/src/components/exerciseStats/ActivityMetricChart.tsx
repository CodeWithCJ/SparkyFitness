import React, { useCallback, useMemo, useState } from 'react';
import { View, Text } from 'react-native';
import { Circle, Line as SkiaLine, Rect } from '@shopify/react-native-skia';
import { Area, CartesianChart } from 'victory-native';
import ChartTouchOverlay, {
  ChartLayoutReporter,
  EMPTY_CHART_TOUCH_LAYOUT,
  createChartTouchLayoutSignature,
  type ChartTouchLayout,
} from '../ChartTouchOverlay';
import {
  useChartFont,
  CHART_LABEL_FONT_SIZE,
  computeNiceYAxisScale,
} from '../charts/chartFormatting';
import LineSeriesMark from '../charts/LineSeriesMark';
import HeartRateZoneLine from '../charts/HeartRateZoneLine';
import type { HeartRateDisplayBand } from '@workspace/shared';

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
  /**
   * What the values measure. An overlay in the same unit as the main series
   * (pace over grade-adjusted pace) shares its scale, so the gap between the
   * lines means something.
   */
  unit?: string;
  /**
   * Heart rate zones to color the line by, with a dotted line where each
   * starts. Only the main series is colored: an overlay sits on its own
   * scale, where the zone lines would fall in the wrong place.
   */
  zoneBands?: readonly HeartRateDisplayBand[];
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
  /** Laps along the x axis; every other one is shaded, a selected one more. */
  bands?: readonly ActivityChartBand[];
  /** Colour of the lap shading and the crosshair. */
  markColor?: string;
  /** The reading under the finger, shared by every chart on the screen. */
  selectedIndex?: number | null;
  /** Press and hold to pick a reading; null when the finger lifts. */
  onSelectIndex?: (index: number | null) => void;
}

export interface ActivityChartBand {
  index: number;
  start: number;
  end: number;
  selected: boolean;
}

const BAND_OPACITY = 0.06;
const SELECTED_BAND_OPACITY = 0.18;

type Row = { x: number; primary: number | null; overlay: number | null };

const plotted = (series: ActivityMetricSeries, value: number | null) =>
  value == null ? null : series.inverted ? -value : value;

function axisScale(
  rows: readonly Row[],
  keys: readonly ('primary' | 'overlay')[]
) {
  const values = rows
    .flatMap((row) => keys.map((key) => row[key]))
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
  bands = [],
  markColor = labelColor,
  selectedIndex = null,
  onSelectIndex,
}) => {
  const font = useChartFont(CHART_LABEL_FONT_SIZE);
  const [touchLayout, setTouchLayout] = useState<ChartTouchLayout>(
    EMPTY_CHART_TOUCH_LAYOUT
  );
  const handleLayout = useCallback((next: ChartTouchLayout) => {
    setTouchLayout((current) =>
      createChartTouchLayoutSignature(current) ===
      createChartTouchLayoutSignature(next)
        ? current
        : next
    );
  }, []);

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
  const sharedScale =
    overlay != null &&
    primary.unit != null &&
    primary.unit === overlay.unit &&
    Boolean(primary.inverted) === Boolean(overlay.inverted);
  const primaryScale = useMemo(
    () =>
      sharedScale
        ? axisScale(rows, ['primary', 'overlay'])
        : axisScale(rows, ['primary']),
    [rows, sharedScale]
  );
  const overlayScale = useMemo(
    () => (overlay && !sharedScale ? axisScale(rows, ['overlay']) : undefined),
    [rows, overlay, sharedScale]
  );

  const axisLabel = (series: ActivityMetricSeries) => (value: number) =>
    series.formatValue(series.inverted ? -value : value);

  const yAxis = [
    {
      yKeys: (sharedScale ? ['primary', 'overlay'] : ['primary']) as (
        'primary' | 'overlay'
      )[],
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
    chartBounds: { left: number; right: number; top: number; bottom: number },
    yScale: (value: number) => number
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
              y0={chartBounds.bottom}
              color={series.color}
              opacity={0.2}
              curveType="linear"
            />
          ) : null}
          {key === 'primary' &&
          series.zoneBands &&
          series.zoneBands.length > 0 &&
          !series.inverted ? (
            // Per run of readings, as below: a lone reading is a dot, and the
            // zone guides are drawn once, with the first run.
            readingRuns(points[key]).map((run, index) => (
              <HeartRateZoneLine
                key={index}
                points={run}
                rangePoints={points[key]}
                bands={series.zoneBands ?? []}
                chartBounds={chartBounds}
                yScale={yScale}
                showZoneLines={index === 0}
                strokeWidth={2}
                curveType="linear"
              />
            ))
          ) : (
            // One mark per run of readings: a lone reading between two gaps is
            // a dot, not a line the chart would drop.
            readingRuns(points[key]).map((run, index) => (
              <LineSeriesMark
                key={index}
                points={run}
                color={series.color}
                strokeWidth={2}
                curveType="linear"
              />
            ))
          )}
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
          {({ points, chartBounds, xScale, yScale }) => {
            const left = (value: number) =>
              Math.min(
                chartBounds.right,
                Math.max(chartBounds.left, xScale(value))
              );
            const selected =
              selectedIndex != null ? points.primary[selectedIndex] : undefined;
            const overlayPoint =
              selectedIndex != null && overlay
                ? points.overlay[selectedIndex]
                : undefined;
            return (
              <>
                {onSelectIndex ? (
                  <ChartLayoutReporter
                    chartBounds={chartBounds}
                    points={points.primary}
                    onChange={handleLayout}
                  />
                ) : null}
                {bands
                  .filter((band) => band.selected || band.index % 2 === 0)
                  .map((band) => (
                    <Rect
                      key={band.index}
                      x={left(band.start)}
                      y={chartBounds.top}
                      width={Math.max(0, left(band.end) - left(band.start))}
                      height={chartBounds.bottom - chartBounds.top}
                      color={markColor}
                      opacity={
                        band.selected ? SELECTED_BAND_OPACITY : BAND_OPACITY
                      }
                    />
                  ))}
                {layers(points, chartBounds, yScale)}
                {selected ? (
                  <>
                    <SkiaLine
                      p1={{ x: selected.x, y: chartBounds.top }}
                      p2={{ x: selected.x, y: chartBounds.bottom }}
                      color={markColor}
                      strokeWidth={1}
                    />
                    {typeof selected.y === 'number' ? (
                      <Circle
                        cx={selected.x}
                        cy={selected.y}
                        r={4}
                        color={primary.color}
                      />
                    ) : null}
                    {overlay && typeof overlayPoint?.y === 'number' ? (
                      <Circle
                        cx={overlayPoint.x}
                        cy={overlayPoint.y}
                        r={4}
                        color={overlay.color}
                      />
                    ) : null}
                  </>
                ) : null}
              </>
            );
          }}
        </CartesianChart>
        {onSelectIndex ? (
          <ChartTouchOverlay
            layout={touchLayout}
            onSelect={onSelectIndex}
            onClear={() => onSelectIndex(null)}
            testIDPrefix="activity-chart-touch"
          />
        ) : null}
      </View>
      <Text className="text-text-muted text-xs text-center mt-1">
        {xAxisCaption}
      </Text>
    </View>
  );
};

export default ActivityMetricChart;
