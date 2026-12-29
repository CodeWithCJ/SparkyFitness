import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { Rect } from '@shopify/react-native-skia';
import { CartesianChart, Scatter } from 'victory-native';
import { useCSSVariable } from 'uniwind';
import {
  useChartFont,
  CHART_LABEL_FONT_SIZE,
  formatXLabel7d,
  formatXLabel30d90d,
} from './charts/chartFormatting';
import LineSeriesMark from './charts/LineSeriesMark';
import ChartTouchOverlay, {
  ChartLayoutReporter,
  EMPTY_CHART_TOUCH_LAYOUT,
  createChartTouchLayoutSignature,
  type ChartTouchLayout,
} from './ChartTouchOverlay';
import { formatDateLabel } from '../utils/dateUtils';
import { formatLocalizedNumber, useAppLocale } from '../localization';

export type DailyScoreTrendRange = '7d' | '30d';

export type DailyScoreTrendPoint = {
  day: string;
  score: number | null;
  strain?: number | null;
  annotation?: string;
};

type DailyScoreTrendChartProps = {
  points: DailyScoreTrendPoint[];
  color: string;
  range: DailyScoreTrendRange;
  isLoading: boolean;
  isError: boolean;
  strainColor?: string;
  metric?: {
    domain: [number, number];
    reference?: { low: number; high: number };
    unit: string;
  };
};

const X_TICK_COUNT: Record<DailyScoreTrendRange, number> = {
  '7d': 7,
  '30d': 6,
};

// All three scores are on a fixed 0-100 scale, so the axis does not auto-fit.
const Y_TICKS = [0, 25, 50, 75, 100];

/**
 * Daily scores or a vital measurement over 7 or 30 days. A missing value
 * leaves a gap in its series. Hold a day to read the values on that date.
 */
const DailyScoreTrendChart: React.FC<DailyScoreTrendChartProps> = ({
  points,
  color,
  range,
  isLoading,
  isError,
  metric,
  strainColor,
}) => {
  const { t } = useTranslation();
  const dateLocale = useAppLocale();
  const font = useChartFont(CHART_LABEL_FONT_SIZE);
  const [axisLabelColor, gridColor] = useCSSVariable([
    '--color-text-secondary',
    '--color-border-strong',
  ]) as [string, string];
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [valuesOpen, setValuesOpen] = useState(false);
  const [touchLayout, setTouchLayout] = useState<ChartTouchLayout>(
    EMPTY_CHART_TOUCH_LAYOUT
  );

  const domain = useMemo(
    () => ({ y: metric?.domain ?? ([0, 100] as [number, number]) }),
    [metric?.domain]
  );
  const reference = metric?.reference;
  const numberLabel = (value: number) =>
    formatLocalizedNumber(value, { maximumFractionDigits: metric ? 1 : 0 });
  const formatXLabel = range === '7d' ? formatXLabel7d : formatXLabel30d90d;

  // Clear a lingering selection when the data or range changes, during render
  // so the old tooltip never shows against the new line.
  const [resetKey, setResetKey] = useState({ points, range });
  if (resetKey.points !== points || resetKey.range !== range) {
    setResetKey({ points, range });
    setSelectedIndex(null);
  }

  const selected = selectedIndex != null ? points[selectedIndex] : undefined;
  const hasScore = points.some((point) => point.score !== null);
  const hasStrain =
    !!strainColor && points.some((point) => point.strain != null);
  const scoreLabel = (value: number | null) =>
    value === null
      ? t('dailyScores.noData', { defaultValue: 'No data' })
      : metric
        ? t('dailyScores.vitalTrend.value', {
            defaultValue: '{{value}} {{unit}}',
            value: numberLabel(value),
            unit: metric.unit,
          })
        : numberLabel(value);
  const describeScore = (point: DailyScoreTrendPoint) => {
    const score = scoreLabel(point.score);
    return point.annotation ? `${score} · ${point.annotation}` : score;
  };
  const describePoint = (point: DailyScoreTrendPoint) => {
    const date = formatDateLabel(point.day, t, dateLocale);
    const recovery = describeScore(point);
    return hasScore && hasStrain
      ? t('dailyScores.strainComparison.dayValues', {
          defaultValue:
            '{{date}} · Morning recovery: {{recovery}} · Strain: {{strain}}',
          date,
          recovery,
          strain: scoreLabel(point.strain ?? null),
        })
      : `${date} · ${hasStrain ? scoreLabel(point.strain ?? null) : recovery}`;
  };
  const tooltipText = selected
    ? describePoint(selected)
    : hasScore && hasStrain
      ? t('dailyScores.strainComparison.tapHint', {
          defaultValue: 'Hold a day to see both scores',
        })
      : metric
        ? t('dailyScores.vitalTrend.tapHint', {
            defaultValue: 'Hold a day to see its reading',
          })
        : t('dailyScores.trend.tapHint', {
            defaultValue: 'Hold a day to see its score',
          });

  const handleTouchLayoutChange = useCallback((next: ChartTouchLayout) => {
    setTouchLayout((current) =>
      createChartTouchLayoutSignature(current) ===
      createChartTouchLayoutSignature(next)
        ? current
        : next
    );
  }, []);

  const handleSelectPoint = useCallback(
    (index: number) => {
      if (points[index]) setSelectedIndex(index);
    },
    [points]
  );

  const handleClearSelection = useCallback(() => setSelectedIndex(null), []);

  const message = isLoading
    ? t('common.loading', { defaultValue: 'Loading...' })
    : isError
      ? t('dailyScores.trend.loadFailed', {
          defaultValue: 'Could not load your score history.',
        })
      : !hasScore && !hasStrain
        ? metric
          ? t('dailyScores.vitalTrend.empty', {
              defaultValue: 'No comparable readings for this period.',
            })
          : t('dailyScores.trend.empty', {
              defaultValue: 'No scores for this period yet.',
            })
        : null;

  if (message) {
    return (
      <View
        className="min-h-44 items-center justify-center py-2"
        testID="daily-score-trend-message"
      >
        <Text className="text-center text-sm text-text-secondary">
          {message}
        </Text>
      </View>
    );
  }

  return (
    <View testID="daily-score-trend-chart">
      <View style={{ height: 175 }}>
        <CartesianChart
          data={points}
          xKey="day"
          yKeys={strainColor ? ['score', 'strain'] : ['score']}
          domain={domain}
          domainPadding={{ left: 20, right: 20, top: 12, bottom: 12 }}
          xAxis={{
            font,
            tickCount: X_TICK_COUNT[range],
            labelColor: axisLabelColor,
            lineColor: gridColor,
            formatXLabel,
          }}
          yAxis={[
            {
              font,
              tickCount: Y_TICKS.length,
              labelColor: axisLabelColor,
              lineColor: gridColor,
              tickValues: metric ? undefined : Y_TICKS,
              formatYLabel: (value) =>
                value == null ? '' : numberLabel(value),
            },
          ]}
        >
          {({ points: chartPoints, chartBounds, yScale }) => (
            <>
              {reference && (
                <Rect
                  x={chartBounds.left}
                  y={yScale(reference.high)}
                  width={chartBounds.right - chartBounds.left}
                  height={yScale(reference.low) - yScale(reference.high)}
                  color={color}
                  opacity={0.14}
                />
              )}
              <ChartLayoutReporter
                chartBounds={chartBounds}
                points={hasScore ? chartPoints.score : chartPoints.strain}
                onChange={handleTouchLayoutChange}
              />
              {hasScore && (
                <>
                  <LineSeriesMark
                    points={chartPoints.score}
                    color={color}
                    strokeWidth={2}
                    animate={{ type: 'timing', duration: 300 }}
                    curveType="linear"
                    connectMissingData={false}
                  />
                  {/* A day between two gaps has no line, so every score gets a dot. */}
                  <Scatter
                    points={chartPoints.score.filter(
                      (point) => point.y != null
                    )}
                    color={color}
                    radius={3}
                    shape="circle"
                  />
                </>
              )}
              {hasStrain && strainColor && (
                <>
                  <LineSeriesMark
                    points={chartPoints.strain}
                    color={strainColor}
                    strokeWidth={2}
                    curveType="linear"
                    connectMissingData={false}
                  />
                  <Scatter
                    points={chartPoints.strain.filter(
                      (point) => point.y != null
                    )}
                    color={strainColor}
                    radius={3}
                    shape="square"
                  />
                </>
              )}
            </>
          )}
        </CartesianChart>
        <ChartTouchOverlay
          layout={touchLayout}
          onSelect={handleSelectPoint}
          onClear={handleClearSelection}
          testIDPrefix="daily-score-trend-touch"
        />
      </View>
      <View className="min-h-11 justify-center py-2">
        <Text
          className="text-center text-sm text-text-secondary"
          testID="daily-score-trend-tooltip"
        >
          {tooltipText}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: valuesOpen }}
        onPress={() => setValuesOpen((open) => !open)}
        className="min-h-11 justify-center active:opacity-70"
      >
        <Text className="text-sm font-semibold text-text-primary underline">
          {valuesOpen
            ? t('dailyScores.trend.hideDailyValues', {
                defaultValue: 'Hide daily values',
              })
            : t('dailyScores.trend.showDailyValues', {
                defaultValue: 'Show daily values',
              })}
        </Text>
      </Pressable>
      {valuesOpen && (
        <View className="gap-1">
          {[...points].reverse().map((point) =>
            strainColor ? (
              <View
                key={point.day}
                testID={`daily-score-day-${point.day}`}
                className="gap-1 border-t border-border-subtle py-2"
              >
                <Text
                  accessibilityRole="header"
                  className="text-sm font-semibold text-text-primary"
                >
                  {formatDateLabel(point.day, t, dateLocale)}
                </Text>
                <View className="flex-row flex-wrap gap-x-4 gap-y-1">
                  {hasScore && (
                    <Text className="text-sm text-text-secondary">
                      {t('dailyScores.morningRecovery', {
                        defaultValue: 'Morning recovery',
                      })}
                      {': '}
                      {describeScore(point)}
                    </Text>
                  )}
                  {hasStrain && (
                    <Text className="text-sm text-text-secondary">
                      {t('dailyScores.strain', { defaultValue: 'Strain' })}
                      {': '}
                      {scoreLabel(point.strain ?? null)}
                    </Text>
                  )}
                </View>
              </View>
            ) : (
              <Text key={point.day} className="text-sm text-text-secondary">
                {describePoint(point)}
              </Text>
            )
          )}
        </View>
      )}
    </View>
  );
};

export default DailyScoreTrendChart;
