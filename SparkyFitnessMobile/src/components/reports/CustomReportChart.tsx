import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { DashPathEffect } from '@shopify/react-native-skia';
import { Area, Bar, CartesianChart, Line, Scatter } from 'victory-native';
import { useCSSVariable } from 'uniwind';
import type { CustomReportConfig, CustomReportRow } from '@workspace/shared';
import ChartTouchOverlay, {
  ChartLayoutReporter,
  EMPTY_CHART_TOUCH_LAYOUT,
  createChartTouchLayoutSignature,
  type ChartTouchLayout,
} from '../ChartTouchOverlay';
import {
  CHART_LABEL_FONT_SIZE,
  formatTooltipDate,
  formatXLabel30d90d,
  formatXLabelLong,
  formatChartYLabel,
  useChartFont,
} from '../charts/chartFormatting';
import { customReportSeriesColor } from '../../constants/customReportPalette';
import { formatLocalizedNumber } from '../../localization';
import { addDays } from '../../utils/dateUtils';
import {
  buildCustomReportChartPlan,
  seriesKey,
  trendKey,
  type CustomReportAxisPlan,
} from '../../utils/customReportChart';

type Series = CustomReportConfig['series'][number];

interface CustomReportChartProps {
  config: Pick<CustomReportConfig, 'bucket' | 'series'>;
  rows: readonly CustomReportRow[];
  /** The unit text of each series by id, empty for a formula. */
  unitById: Readonly<Record<string, string>>;
  /** Fits a Dashboard page: a shorter plot. */
  compact?: boolean;
}

const PLOT_HEIGHT = 240;
const COMPACT_PLOT_HEIGHT = 165;
const TREND_DASH = [6, 4];
/** Markers are drawn up to this many buckets unless the report says otherwise, as on the web. */
const MARKER_BUCKET_LIMIT = 40;
/** A window longer than this reads best with month and year labels. */
const LONG_AXIS_DAYS = 120;

const formatValue = (value: number): string =>
  formatLocalizedNumber(value, { maximumFractionDigits: 2 });

/**
 * A report's series on one time axis, each on the left or right scale as the report
 * says, as a line, a smoothed or stepped line, bars, an area or dots. A bucket with no
 * value is a gap, never a zero. Press and hold to read a bucket's values.
 */
const CustomReportChart: React.FC<CustomReportChartProps> = ({
  config,
  rows,
  unitById,
  compact = false,
}) => {
  const { t } = useTranslation();
  const font = useChartFont(CHART_LABEL_FONT_SIZE);
  const textMuted = useCSSVariable('--color-text-muted') as string;
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [touchLayout, setTouchLayout] = useState<ChartTouchLayout>(
    EMPTY_CHART_TOUCH_LAYOUT
  );

  const plan = useMemo(
    () => buildCustomReportChartPlan(config, rows),
    [config, rows]
  );

  // A selection belongs to the rows it was made on.
  const [selectionRows, setSelectionRows] = useState(rows);
  if (selectionRows !== rows) {
    setSelectionRows(rows);
    setSelectedIndex(null);
  }

  const first = rows[0]?.date;
  const spanDays = plan.rows[plan.rows.length - 1]?.x ?? 0;
  const longAxis = config.bucket === 'month' || spanDays > LONG_AXIS_DAYS;
  const formatXLabel = useCallback(
    (x: number): string => {
      if (first === undefined) return '';
      const day = addDays(first, Math.round(x));
      return longAxis ? formatXLabelLong(day) : formatXLabel30d90d(day);
    },
    [first, longAxis]
  );

  const handleLayout = useCallback((next: ChartTouchLayout) => {
    setTouchLayout((current) =>
      createChartTouchLayoutSignature(current) ===
      createChartTouchLayoutSignature(next)
        ? current
        : next
    );
  }, []);

  const showMarkers = (series: Series): boolean =>
    series.showMarkers ?? rows.length <= MARKER_BUCKET_LIMIT;

  const yAxis = (
    axis: 'left' | 'right',
    axisPlan: CustomReportAxisPlan | null
  ) =>
    axisPlan
      ? [
          {
            axisSide: axis,
            yKeys: axisPlan.keys,
            domain: axisPlan.domain,
            font,
            tickCount: 5,
            labelColor: textMuted,
            formatYLabel: (value: number | null) =>
              value === null ? '' : formatChartYLabel(value),
          },
        ]
      : [];

  // Where zero sits on the axis a series is read on, so an area closes at its own axis
  // zero even when the two axes cross zero at different heights.
  const axisZeroY = (
    key: string,
    bounds: { top: number; bottom: number }
  ): number => {
    const axisPlan = plan.right?.keys.includes(key) ? plan.right : plan.left;
    if (!axisPlan) return bounds.bottom;
    const [low, high] = axisPlan.domain;
    if (!(high > low)) return bounds.bottom;
    const y =
      bounds.bottom -
      ((0 - low) / (high - low)) * (bounds.bottom - bounds.top);
    return Math.min(bounds.bottom, Math.max(bounds.top, y));
  };

  const allKeys = [...(plan.left?.keys ?? []), ...(plan.right?.keys ?? [])];
  const selectedRow = selectedIndex != null ? plan.rows[selectedIndex] : null;
  const selectedDate = selectedIndex != null ? plan.dates[selectedIndex] : null;

  if (rows.length === 0 || allKeys.length === 0) {
    return null;
  }

  return (
    <View>
      <View
        style={{ height: compact ? COMPACT_PLOT_HEIGHT : PLOT_HEIGHT }}
        testID="custom-report-chart"
      >
        <CartesianChart
          data={plan.rows}
          xKey="x"
          yKeys={allKeys}
          domainPadding={{ left: 16, right: 16 }}
          xAxis={{
            font,
            tickCount: 4,
            labelColor: textMuted,
            formatXLabel,
          }}
          yAxis={[...yAxis('left', plan.left), ...yAxis('right', plan.right)]}
        >
          {({ points, chartBounds }) => {
            const reporterKey = plan.left?.keys[0] ?? plan.right?.keys[0];
            return (
              <>
                {reporterKey && points[reporterKey] && (
                  <ChartLayoutReporter
                    chartBounds={chartBounds}
                    points={points[reporterKey]}
                    onChange={handleLayout}
                  />
                )}
                {config.series.map((series) => {
                  const color = customReportSeriesColor(series.color);
                  const seriesPoints = points[seriesKey(series.id)];
                  if (!seriesPoints) return null;
                  if (series.chart === 'bar') {
                    return (
                      <Bar
                        key={series.id}
                        points={seriesPoints}
                        chartBounds={chartBounds}
                        color={color}
                        opacity={0.85}
                        roundedCorners={{ topLeft: 2, topRight: 2 }}
                      />
                    );
                  }
                  if (series.chart === 'scatter') {
                    return (
                      <Scatter
                        key={series.id}
                        points={seriesPoints}
                        color={color}
                        radius={3.5}
                      />
                    );
                  }
                  return (
                    <React.Fragment key={series.id}>
                      {series.chart === 'area' && (
                        <Area
                          points={seriesPoints}
                          y0={axisZeroY(seriesKey(series.id), chartBounds)}
                          color={color}
                          opacity={0.2}
                          curveType="monotoneX"
                        />
                      )}
                      <Line
                        points={seriesPoints}
                        color={color}
                        strokeWidth={2}
                        curveType={
                          series.chart === 'smooth' || series.chart === 'area'
                            ? 'monotoneX'
                            : series.chart === 'step'
                              ? 'stepAfter'
                              : 'linear'
                        }
                      />
                      {showMarkers(series) && (
                        <Scatter
                          points={seriesPoints}
                          color={color}
                          radius={2.5}
                        />
                      )}
                    </React.Fragment>
                  );
                })}
                {config.series
                  .filter((series) => series.trend)
                  .map((series) => {
                    const trendPoints = points[trendKey(series.id)];
                    if (!trendPoints) return null;
                    return (
                      <Line
                        key={`${series.id}-trend`}
                        points={trendPoints}
                        color={customReportSeriesColor(series.color)}
                        strokeWidth={1.5}
                        connectMissingData
                      >
                        <DashPathEffect intervals={TREND_DASH} />
                      </Line>
                    );
                  })}
              </>
            );
          }}
        </CartesianChart>
        <ChartTouchOverlay
          layout={touchLayout}
          onSelect={setSelectedIndex}
          onClear={() => setSelectedIndex(null)}
          testIDPrefix="custom-report-touch-overlay"
        />
      </View>

      <View className="mt-2 min-h-12" testID="custom-report-tooltip">
        {selectedRow ? (
          <>
            <Text className="text-text-primary text-sm font-semibold">
              {selectedDate ? formatTooltipDate(selectedDate) : ''}
            </Text>
            {config.series.map((series) => {
              const value = selectedRow[seriesKey(series.id)];
              if (typeof value !== 'number') return null;
              const unit = unitById[series.id];
              return (
                <View
                  key={series.id}
                  className="flex-row items-center justify-between"
                >
                  <View className="flex-row items-center flex-1">
                    <View
                      className="w-2 h-2 rounded-full mr-2"
                      style={{
                        backgroundColor: customReportSeriesColor(series.color),
                      }}
                    />
                    <Text
                      className="text-text-secondary text-sm"
                      numberOfLines={1}
                    >
                      {series.label}
                    </Text>
                  </View>
                  <Text className="text-text-primary text-sm font-medium">
                    {formatValue(value)}
                    {unit ? ` ${unit}` : ''}
                  </Text>
                </View>
              );
            })}
          </>
        ) : (
          <Text className="text-text-muted text-sm">
            {t('customReports.chartHint', {
              defaultValue: 'Press and hold the chart to see a day.',
            })}
          </Text>
        )}
      </View>

      <View className="flex-row flex-wrap mt-2 gap-x-4 gap-y-1">
        {config.series.map((series) => (
          <View key={series.id} className="flex-row items-center">
            <View
              className="w-2.5 h-2.5 rounded-full mr-1.5"
              style={{
                backgroundColor: customReportSeriesColor(series.color),
              }}
            />
            <Text className="text-text-secondary text-xs">
              {series.label}
              {series.axis === 'right'
                ? ` ${t('customReports.rightAxis', { defaultValue: '(right)' })}`
                : ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
};

export default CustomReportChart;
