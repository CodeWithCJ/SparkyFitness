import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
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
  annotation?: string;
};

type DailyScoreTrendChartProps = {
  points: DailyScoreTrendPoint[];
  color: string;
  range: DailyScoreTrendRange;
  isLoading: boolean;
  isError: boolean;
};

const X_TICK_COUNT: Record<DailyScoreTrendRange, number> = {
  '7d': 7,
  '30d': 6,
};

// All three scores are on a fixed 0-100 scale, so the axis does not auto-fit.
const Y_TICKS = [0, 25, 50, 75, 100];

/**
 * One score (Recovery, Strain or Sleep) over the last 7 or 30 days. A day with
 * no score is a gap in the line, never a 0. Tap a day to read its value.
 */
const DailyScoreTrendChart: React.FC<DailyScoreTrendChartProps> = ({
  points,
  color,
  range,
  isLoading,
  isError,
}) => {
  const { t } = useTranslation();
  const dateLocale = useAppLocale();
  const font = useChartFont(CHART_LABEL_FONT_SIZE);
  const textMuted = useCSSVariable('--color-text-muted') as string;
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [valuesOpen, setValuesOpen] = useState(false);
  const [touchLayout, setTouchLayout] = useState<ChartTouchLayout>(
    EMPTY_CHART_TOUCH_LAYOUT
  );

  const domain = useMemo(() => ({ y: [0, 100] as [number, number] }), []);
  const formatXLabel = range === '7d' ? formatXLabel7d : formatXLabel30d90d;

  // Clear a lingering selection when the data or range changes, during render
  // so the old tooltip never shows against the new line.
  const [resetKey, setResetKey] = useState({ points, range });
  if (resetKey.points !== points || resetKey.range !== range) {
    setResetKey({ points, range });
    setSelectedIndex(null);
  }

  const selected = selectedIndex != null ? points[selectedIndex] : undefined;
  const describePoint = (point: DailyScoreTrendPoint) =>
    `${formatDateLabel(point.day, t, dateLocale)} · ${
      point.score === null
        ? t('dailyScores.noData', { defaultValue: 'No data' })
        : formatLocalizedNumber(Math.round(point.score))
    }${point.annotation ? ` · ${point.annotation}` : ''}`;
  const tooltipText = selected
    ? describePoint(selected)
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

  const hasScore = points.some((point) => point.score !== null);
  const message = isLoading
    ? t('common.loading', { defaultValue: 'Loading...' })
    : isError
      ? t('dailyScores.trend.loadFailed', {
          defaultValue: 'Could not load your score history.',
        })
      : !hasScore
        ? t('dailyScores.trend.empty', {
            defaultValue: 'No scores for this period yet.',
          })
        : null;

  if (message) {
    return (
      <View
        className="h-44 justify-center items-center"
        testID="daily-score-trend-message"
      >
        <Text className="text-text-muted text-sm">{message}</Text>
      </View>
    );
  }

  return (
    <View testID="daily-score-trend-chart">
      <View className="mb-1 min-h-12 justify-center">
        <Text
          className="text-text-secondary text-sm text-center"
          testID="daily-score-trend-tooltip"
        >
          {tooltipText}
        </Text>
      </View>
      <View style={{ height: 175 }}>
        <CartesianChart
          data={points}
          xKey="day"
          yKeys={['score']}
          domain={domain}
          domainPadding={{ left: 20, right: 20, top: 12, bottom: 12 }}
          xAxis={{
            font,
            tickCount: X_TICK_COUNT[range],
            labelColor: textMuted,
            formatXLabel,
          }}
          yAxis={[
            {
              font,
              tickCount: Y_TICKS.length,
              labelColor: textMuted,
              tickValues: Y_TICKS,
            },
          ]}
        >
          {({ points: chartPoints, chartBounds }) => (
            <>
              <ChartLayoutReporter
                chartBounds={chartBounds}
                points={chartPoints.score}
                onChange={handleTouchLayoutChange}
              />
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
                points={chartPoints.score.filter((point) => point.y != null)}
                color={color}
                radius={3}
                shape="circle"
              />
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
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: valuesOpen }}
        onPress={() => setValuesOpen((open) => !open)}
        className="min-h-11 justify-center active:opacity-70"
      >
        <Text className="text-sm font-semibold text-accent-primary">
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
          {[...points].reverse().map((point) => (
            <Text key={point.day} className="text-sm text-text-secondary">
              {describePoint(point)}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
};

export default DailyScoreTrendChart;
