import type { SleepSeriesPoint } from '@workspace/shared';
import React, { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CartesianChart } from 'victory-native';
import { useCSSVariable } from 'uniwind';

import { formatLocalizedNumber } from '../localization';
import { nearestPoint, seriesAverage } from '../utils/sleepNight';
import ChartTouchOverlay, {
  ChartLayoutReporter,
  EMPTY_CHART_TOUCH_LAYOUT,
  createChartTouchLayoutSignature,
  type ChartTouchLayout,
  type TouchPoint,
} from './ChartTouchOverlay';
import {
  CHART_LABEL_FONT_SIZE,
  computeNiceYAxisScale,
  useChartFont,
} from './charts/chartFormatting';
import LineSeriesMark from './charts/LineSeriesMark';

const CHART_HEIGHT = 110;
/** A held instant reads a series' value only from a point this close to it. */
const NEAREST_WITHIN_MS = 10 * 60 * 1000;

interface SleepNightSeriesChartProps {
  title: string;
  points: readonly SleepSeriesPoint[];
  bedtimeMs: number;
  wakeMs: number;
  unit?: string;
  format?: Intl.NumberFormatOptions;
  /** Caption with no instant held, e.g. "Avg 52 bpm"; defaults to the average. */
  summary?: string;
  /** The instant held on any of the night's charts, shared between them. */
  selectedMs: number | null;
  onSelectMs: (ms: number | null) => void;
  formatClock: (ms: number) => string;
  /** Use the danger color, for heart rate. */
  tone?: 'accent' | 'danger';
  testID?: string;
}

/**
 * One overnight series on a bedtime-to-wake clock axis. Press and hold to read
 * a moment; every chart of the night follows the same moment.
 */
const SleepNightSeriesChart: React.FC<SleepNightSeriesChartProps> = ({
  title,
  points,
  bedtimeMs,
  wakeMs,
  unit,
  format = { maximumFractionDigits: 0 },
  summary,
  selectedMs,
  onSelectMs,
  formatClock,
  tone = 'accent',
  testID,
}) => {
  const font = useChartFont(CHART_LABEL_FONT_SIZE);
  const [accentColor, dangerColor, textMuted, accentSoft] = useCSSVariable([
    '--color-accent-primary',
    '--color-icon-danger',
    '--color-text-muted',
    '--color-text-secondary',
  ]) as [string, string, string, string];
  const [touchLayout, setTouchLayout] = useState<ChartTouchLayout>(
    EMPTY_CHART_TOUCH_LAYOUT
  );

  const valued = useMemo(
    () => points.filter((p) => typeof p.v === 'number'),
    [points]
  );
  // Minutes since bedtime, numeric, so a gap in the night stays a gap.
  const plotted = useMemo(
    () =>
      valued.map((p) => ({
        x: (Date.parse(p.t) - bedtimeMs) / 60000,
        value: p.v as number,
      })),
    [valued, bedtimeMs]
  );
  const nightMinutes = Math.max(1, (wakeMs - bedtimeMs) / 60000);

  const yAxisScale = useMemo(() => {
    if (plotted.length === 0) return undefined;
    const values = plotted.map((p) => p.value);
    return computeNiceYAxisScale(Math.min(...values), Math.max(...values));
  }, [plotted]);

  const handleTouchLayoutChange = useCallback((next: ChartTouchLayout) => {
    setTouchLayout((current) =>
      createChartTouchLayoutSignature(current) ===
      createChartTouchLayoutSignature(next)
        ? current
        : next
    );
  }, []);

  // The shared time comes from where the finger is on the night's axis, not
  // from the nearest reading, so every chart applies its own nearest-point
  // limit to the same moment.
  const handlePointMove = useCallback(
    (point: TouchPoint) => {
      const bounds = touchLayout.chartBounds;
      if (!bounds || bounds.right <= bounds.left) return;
      const fraction = Math.min(
        1,
        Math.max(0, (point.x - bounds.left) / (bounds.right - bounds.left))
      );
      onSelectMs(bedtimeMs + fraction * (wakeMs - bedtimeMs));
    },
    [bedtimeMs, onSelectMs, touchLayout.chartBounds, wakeMs]
  );
  const handleSelect = useCallback(() => {}, []);

  const held =
    selectedMs != null
      ? nearestPoint(valued, selectedMs, NEAREST_WITHIN_MS)
      : null;
  const withUnit = (value: number) =>
    unit
      ? `${formatLocalizedNumber(value, format)} ${unit}`
      : formatLocalizedNumber(value, format);
  const average = seriesAverage(valued);
  const caption = held
    ? `${withUnit(held.point.v as number)} · ${formatClock(Date.parse(held.point.t))}`
    : selectedMs != null
      ? formatClock(selectedMs)
      : (summary ?? (average != null ? withUnit(average) : ''));
  const markerX =
    held && touchLayout.points[held.index]
      ? touchLayout.points[held.index].x
      : null;

  if (plotted.length === 0) return null;

  return (
    <View testID={testID} className="mb-3">
      <View className="flex-row flex-wrap justify-between items-baseline gap-x-2 mb-1">
        <Text className="text-sm font-semibold text-text-primary">{title}</Text>
        <Text
          testID={testID ? `${testID}-caption` : undefined}
          className="text-xs text-text-secondary"
        >
          {caption}
        </Text>
      </View>
      <View style={{ height: CHART_HEIGHT }}>
        <CartesianChart
          data={plotted}
          xKey="x"
          yKeys={['value']}
          domain={{
            x: [0, nightMinutes],
            ...(yAxisScale ? { y: [yAxisScale.min, yAxisScale.max] } : {}),
          }}
          domainPadding={{ top: 6, bottom: 6 }}
          xAxis={{
            font,
            tickCount: 4,
            labelColor: textMuted,
            formatXLabel: (x: number) => formatClock(bedtimeMs + x * 60000),
          }}
          yAxis={[
            {
              font,
              // Must match tickValues.length, or victory-native re-samples them.
              tickCount: yAxisScale?.tickValues.length ?? 3,
              labelColor: textMuted,
              tickValues: yAxisScale?.tickValues,
              formatYLabel: (value: number) =>
                formatLocalizedNumber(value, format),
            },
          ]}
        >
          {({ points: chartPoints, chartBounds }) => (
            <>
              <ChartLayoutReporter
                chartBounds={chartBounds}
                points={chartPoints.value}
                onChange={handleTouchLayoutChange}
              />
              <LineSeriesMark
                points={chartPoints.value}
                color={tone === 'danger' ? dangerColor : accentColor}
                strokeWidth={1.5}
                curveType="linear"
              />
            </>
          )}
        </CartesianChart>
        {markerX != null && touchLayout.chartBounds ? (
          <View
            pointerEvents="none"
            testID={testID ? `${testID}-marker` : undefined}
            style={[
              styles.marker,
              {
                left: markerX,
                top: touchLayout.chartBounds.top,
                height:
                  touchLayout.chartBounds.bottom - touchLayout.chartBounds.top,
                backgroundColor: accentSoft,
              },
            ]}
          />
        ) : null}
        <ChartTouchOverlay
          layout={touchLayout}
          onSelect={handleSelect}
          onPointMove={handlePointMove}
          onClear={() => onSelectMs(null)}
          testIDPrefix={testID ? `${testID}-touch` : undefined}
        />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  marker: { position: 'absolute', width: 1 },
});

export default SleepNightSeriesChart;
