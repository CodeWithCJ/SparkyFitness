import React, { useMemo, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text } from 'react-native';
import { CartesianChart } from 'victory-native';
import { useCSSVariable } from 'uniwind';
import type { TFunction } from 'i18next';
import { formatLocalizedNumber } from '../localization/i18n';
import {
  useChartFont,
  CHART_LABEL_FONT_SIZE,
  formatXLabel7d,
  formatXLabel30d90d,
  formatTooltipDate,
  computeNiceYAxisScale,
} from './charts/chartFormatting';
import LineSeriesMark from './charts/LineSeriesMark';
import ChartTitleRow from './charts/ChartTitleRow';
import type {
  BloodPressureTrendPoint,
  HealthTrendDateRange,
} from '../types/healthTrends';
import ChartTouchOverlay, {
  ChartLayoutReporter,
  EMPTY_CHART_TOUCH_LAYOUT,
  createChartTouchLayoutSignature,
  type ChartTouchLayout,
} from './ChartTouchOverlay';

type BloodPressureLineChartProps = {
  data: BloodPressureTrendPoint[];
  isLoading: boolean;
  isError: boolean;
  range: HealthTrendDateRange;
  /** Opens this chart's own detailed report. Omitted hides the link. */
  onSeeMore?: () => void;
};

const X_TICK_COUNT: Record<HealthTrendDateRange, number> = {
  '7d': 7,
  '30d': 6,
  '90d': 5,
};

const DEFAULT_TOOLTIP = '';

const BloodPressureTooltip: React.FC<{ text: string }> = ({ text }) => (
  <View className="h-6 justify-center mt-3 mb-1">
    <Text className="text-text-secondary text-sm text-center">{text}</Text>
  </View>
);

/**
 * Builds the tooltip copy from the selected day, in the current app locale on every render
 * so an already-visible tooltip never keeps stale copy after a language switch. A day with
 * more than one reading says so, since the point is their average.
 */
export const buildBloodPressureTooltipText = (
  point: BloodPressureTrendPoint | undefined,
  t: TFunction
): string => {
  if (!point) return DEFAULT_TOOLTIP;
  const value = `${formatLocalizedNumber(point.systolic)}/${formatLocalizedNumber(point.diastolic)}`;
  const unit = t('bloodPressure.unit', { defaultValue: 'mmHg' });
  const parts = [`${value} ${unit}`, formatTooltipDate(point.day)];
  if (point.readings > 1) {
    parts.push(
      t('bloodPressure.readingCount', {
        defaultValue_one: '{{count}} reading',
        defaultValue_other: '{{count}} readings',
        defaultValue: '{{count}} readings',
        count: point.readings,
      })
    );
  }
  return parts.join(' · ');
};

const BloodPressureLineChart: React.FC<BloodPressureLineChartProps> = ({
  data,
  isLoading,
  isError,
  range,
  onSeeMore,
}) => {
  const { t } = useTranslation();
  const font = useChartFont(CHART_LABEL_FONT_SIZE);
  const [systolicColor, diastolicColor, textMuted] = useCSSVariable([
    '--color-text-danger-subtle',
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string, string];
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [touchLayout, setTouchLayout] = useState<ChartTouchLayout>(
    EMPTY_CHART_TOUCH_LAYOUT
  );

  const hasData = data.length > 0;

  const yAxisScale = useMemo(() => {
    if (data.length === 0) return undefined;
    const values = data.flatMap((point) => [point.systolic, point.diastolic]);
    return computeNiceYAxisScale(Math.min(...values), Math.max(...values));
  }, [data]);

  const domain = useMemo(
    () =>
      yAxisScale
        ? { y: [yAxisScale.min, yAxisScale.max] as [number, number] }
        : undefined,
    [yAxisScale]
  );

  const formatXLabel = range === '7d' ? formatXLabel7d : formatXLabel30d90d;

  // Reset a lingering selection when the dataset or range changes, during render so the
  // tooltip is already cleared on the first render after the data changes.
  const [tooltipResetKey, setTooltipResetKey] = useState({ data, range });
  if (tooltipResetKey.data !== data || tooltipResetKey.range !== range) {
    setTooltipResetKey({ data, range });
    setSelectedIndex(null);
  }

  const selectedPoint = selectedIndex != null ? data[selectedIndex] : undefined;
  const tooltipText = buildBloodPressureTooltipText(selectedPoint, t);

  const handleTouchLayoutChange = useCallback(
    (nextLayout: ChartTouchLayout) => {
      setTouchLayout((currentLayout) =>
        createChartTouchLayoutSignature(currentLayout) ===
        createChartTouchLayoutSignature(nextLayout)
          ? currentLayout
          : nextLayout
      );
    },
    []
  );

  const handleSelectPoint = useCallback(
    (index: number) => {
      if (data[index]) setSelectedIndex(index);
    },
    [data]
  );

  const handleClearSelection = useCallback(() => {
    setSelectedIndex(null);
  }, []);

  return (
    <View className="bg-surface rounded-xl p-4 my-2 shadow-sm">
      <ChartTitleRow
        title={t('charts.bloodPressure.title', {
          defaultValue: 'Blood pressure',
        })}
        onSeeMore={onSeeMore}
      />

      <BloodPressureTooltip text={tooltipText} />

      {isLoading ? (
        <View className="h-50 justify-center items-center">
          <Text className="text-text-muted text-sm">
            {t('common.loading', { defaultValue: 'Loading...' })}
          </Text>
        </View>
      ) : isError ? (
        <View className="h-50 justify-center items-center">
          <Text className="text-text-muted text-sm">
            {t('charts.bloodPressure.loadFailed', {
              defaultValue: 'Failed to load blood pressure data',
            })}
          </Text>
        </View>
      ) : !hasData ? (
        <View className="h-50 justify-center items-center">
          <Text className="text-text-muted text-sm">
            {t('charts.bloodPressure.empty', {
              defaultValue: 'No blood pressure readings for this period',
            })}
          </Text>
        </View>
      ) : (
        <>
          <View style={{ height: 175 }}>
            <CartesianChart
              data={data}
              xKey="day"
              yKeys={['systolic', 'diastolic']}
              domain={domain}
              domainPadding={{ left: 25, right: 25, top: 12, bottom: 12 }}
              xAxis={{
                font,
                tickCount: X_TICK_COUNT[range],
                labelColor: textMuted,
                formatXLabel,
              }}
              yAxis={[
                {
                  font,
                  // Must match tickValues.length exactly: a smaller tickCount makes
                  // victory-native re-sample the array by index and can silently skip a
                  // value in the middle.
                  tickCount: yAxisScale?.tickValues.length ?? 5,
                  labelColor: textMuted,
                  tickValues: yAxisScale?.tickValues,
                },
              ]}
            >
              {({ points, chartBounds }) => (
                <>
                  <ChartLayoutReporter
                    chartBounds={chartBounds}
                    points={points.systolic}
                    onChange={handleTouchLayoutChange}
                  />
                  <LineSeriesMark
                    points={points.systolic}
                    color={systolicColor}
                    strokeWidth={2}
                    animate={{ type: 'timing', duration: 300 }}
                    curveType="cardinal"
                    connectMissingData
                  />
                  <LineSeriesMark
                    points={points.diastolic}
                    color={diastolicColor}
                    strokeWidth={2}
                    animate={{ type: 'timing', duration: 300 }}
                    curveType="cardinal"
                    connectMissingData
                  />
                </>
              )}
            </CartesianChart>
            <ChartTouchOverlay
              layout={touchLayout}
              onSelect={handleSelectPoint}
              onClear={handleClearSelection}
              testIDPrefix="blood-pressure-touch-overlay"
            />
          </View>
          <View className="flex-row justify-center gap-4 mt-1">
            <View className="flex-row items-center gap-1.5">
              <View
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: systolicColor }}
              />
              <Text className="text-text-secondary text-xs">
                {t('bloodPressure.systolic', { defaultValue: 'Systolic' })}
              </Text>
            </View>
            <View className="flex-row items-center gap-1.5">
              <View
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: diastolicColor }}
              />
              <Text className="text-text-secondary text-xs">
                {t('bloodPressure.diastolic', { defaultValue: 'Diastolic' })}
              </Text>
            </View>
          </View>
        </>
      )}
    </View>
  );
};

export default BloodPressureLineChart;
