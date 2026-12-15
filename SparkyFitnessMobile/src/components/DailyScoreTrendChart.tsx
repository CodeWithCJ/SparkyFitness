import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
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
import { formatLocalizedNumber } from '../localization';

export type DailyScoreTrendRange = '7d' | '30d';

export type DailyScoreTrendPoint = {
  day: string;
  score: number | null;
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
  const { t, i18n } = useTranslation();
  const dateLocale = i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US';
  const font = useChartFont(CHART_LABEL_FONT_SIZE);
  const textMuted = useCSSVariable('--color-text-muted') as string;
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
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
  const tooltipText = selected
    ? `${formatDateLabel(selected.day, t, dateLocale)} · ${
        selected.score === null
          ? t('dailyScores.noData', { defaultValue: 'No data' })
          : formatLocalizedNumber(Math.round(selected.score))
      }`
    : t('dailyScores.trend.tapHint', {
        defaultValue: 'Tap a day to see its score',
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
      <View className="h-6 justify-center mb-1">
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
    </View>
  );
};

export default DailyScoreTrendChart;
