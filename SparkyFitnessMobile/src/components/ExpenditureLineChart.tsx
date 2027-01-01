import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { DashPathEffect } from '@shopify/react-native-skia';
import { CartesianChart, Scatter } from 'victory-native';
import { useCSSVariable } from 'uniwind';
import {
  ADAPTIVE_TDEE_CLAMP_KCAL,
  ADAPTIVE_TDEE_MIN_CALORIE_DAYS,
  ADAPTIVE_TDEE_WEIGHT_MIN_OBSERVATIONS,
  ADAPTIVE_TDEE_WEIGHT_MIN_SPAN_DAYS,
  buildExpenditureChartPoints,
  EXPENDITURE_MIN_AXIS_SPAN_KCAL,
  expenditureLimit,
  widenToMinSpan,
  hasNoMeasuredExpenditure,
  type AdaptiveTdeeRangeRow,
  type ExpenditureDisplayState,
} from '@workspace/shared';
import {
  CHART_LABEL_FONT_SIZE,
  computeNiceYAxisScale,
  formatTooltipDate,
  formatXLabel30d90d,
  formatXLabel7d,
  formatXLabelLong,
  useChartFont,
} from './charts/chartFormatting';
import LineSeriesMark from './charts/LineSeriesMark';
import ChartTitleRow from './charts/ChartTitleRow';
import ChartTouchOverlay, {
  ChartLayoutReporter,
  EMPTY_CHART_TOUCH_LAYOUT,
  createChartTouchLayoutSignature,
  type ChartTouchLayout,
} from './ChartTouchOverlay';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import {
  energyUnitLabel,
  formatEnergyNumber,
  roundedEnergy,
} from '../utils/energyUnit';

/** How the x axis labels its days: weekdays, dates, or months and years. */
export type ExpenditureXLabels = '7d' | '30d90d' | 'long';

type ExpenditureLineChartProps = {
  data: readonly AdaptiveTdeeRangeRow[];
  isLoading: boolean;
  isError: boolean;
  xLabels: ExpenditureXLabels;
  /** Fits the Health Trends pager: a shorter plot and legend wording, and no subtitle or footnote. */
  compact?: boolean;
  /** `weekly` when the server answered a point a week for a long range. */
  granularity?: 'daily' | 'weekly';
  testIDPrefix?: string;
  /** Opens this chart's own detailed report. Omitted hides the link. */
  onSeeMore?: () => void;
};

const X_LABEL: Record<ExpenditureXLabels, (day: string) => string> = {
  '7d': formatXLabel7d,
  '30d90d': formatXLabel30d90d,
  long: formatXLabelLong,
};

const X_TICK_COUNT: Record<ExpenditureXLabels, number> = {
  '7d': 7,
  '30d90d': 6,
  long: 5,
};

/** Mid-tone colours that read on every theme. */
const STATE_COLORS = {
  learning: '#60a5fa',
  held: '#64748b',
  fading: '#f59e0b',
  intake: '#f97316',
} as const;

const ChartTooltip: React.FC<{ text: string }> = ({ text }) => (
  <View className="h-6 justify-center mt-3 mb-1">
    <Text className="text-text-secondary text-sm text-center">{text}</Text>
  </View>
);

const SummaryTile: React.FC<{
  label: string;
  value: string;
  testID: string;
}> = ({ label, value, testID }) => (
  <View className="flex-1 items-center" testID={testID}>
    <Text
      className="text-text-primary text-base font-semibold text-center"
      numberOfLines={2}
    >
      {value}
    </Text>
    <Text className="text-text-muted text-xs mt-0.5 text-center">{label}</Text>
  </View>
);

/**
 * The estimated daily energy burn over time. A stretch the app is still learning, carrying
 * forward or fading back is marked with a dot, and a day with nothing learned behind it (the
 * formula baseline) is drawn apart, dashed and muted, never on the measured line.
 */
const ExpenditureLineChart: React.FC<ExpenditureLineChartProps> = ({
  data,
  isLoading,
  isError,
  xLabels,
  compact = false,
  granularity = 'daily',
  testIDPrefix = 'expenditure',
  onSeeMore,
}) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const unitText = energyUnitLabel(energyUnit, t);
  const font = useChartFont(CHART_LABEL_FONT_SIZE);
  const [accentColor, textMuted] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string];
  const [showIntake, setShowIntake] = useState(true);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [touchLayout, setTouchLayout] = useState<ChartTouchLayout>(
    EMPTY_CHART_TOUCH_LAYOUT
  );

  const points = useMemo(() => buildExpenditureChartPoints(data), [data]);

  const chartData = useMemo(() => {
    const inUnit = (kcal: number | null) =>
      kcal === null ? null : roundedEnergy(kcal, energyUnit);
    const onlyIn = (
      state: ExpenditureDisplayState,
      point: (typeof points)[number]
    ) => (point.state === state ? inUnit(point.measured) : null);
    return points.map((point) => ({
      day: point.date,
      measured: inUnit(point.measured),
      fallback: inUnit(point.fallback),
      intake: showIntake ? inUnit(point.avgIntake) : null,
      learning: onlyIn('learning', point),
      held: onlyIn('held', point),
      fading: onlyIn('fading', point),
    }));
  }, [points, energyUnit, showIntake]);

  const yAxisScale = useMemo(() => {
    const values = chartData.flatMap((row) =>
      [row.measured, row.fallback, row.intake].filter(
        (value): value is number => value !== null
      )
    );
    if (values.length === 0) return undefined;
    const [low, high] = widenToMinSpan(
      Math.min(...values),
      Math.max(...values),
      roundedEnergy(EXPENDITURE_MIN_AXIS_SPAN_KCAL, energyUnit)
    );
    return computeNiceYAxisScale(low, high);
  }, [chartData, energyUnit]);
  const domain = useMemo(
    () =>
      yAxisScale
        ? { y: [yAxisScale.min, yAxisScale.max] as [number, number] }
        : undefined,
    [yAxisScale]
  );

  // A lingering selection is cleared when the data changes, during render so the tooltip
  // is already gone on the first render after.
  const [resetKey, setResetKey] = useState(data);
  if (resetKey !== data) {
    setResetKey(data);
    setSelectedIndex(null);
  }

  const stateText: Record<ExpenditureDisplayState, string> = {
    measured: t('charts.expenditure.state.measured', {
      defaultValue: 'Adaptive estimate',
    }),
    learning: t('charts.expenditure.state.learning', {
      defaultValue: 'Still learning',
    }),
    held: t('charts.expenditure.state.held', {
      defaultValue: 'Carried forward (no recent weigh-in)',
    }),
    fading: t('charts.expenditure.state.fading', {
      defaultValue: 'Fading back toward the formula',
    }),
    fallback: t('charts.expenditure.state.fallback', {
      defaultValue: 'Formula estimate (not measured)',
    }),
  };

  const selected = selectedIndex != null ? points[selectedIndex] : undefined;
  const tooltipText = selected
    ? `${formatEnergyNumber(
        selected.measured ?? selected.fallback ?? 0,
        energyUnit
      )} ${unitText} · ${formatTooltipDate(selected.date)} · ${
        stateText[selected.state]
      }`
    : '';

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

  // The legend under the shorter pager card has less room.
  const legendText: Record<ExpenditureDisplayState, string> = compact
    ? {
        ...stateText,
        held: t('charts.expenditure.legend.held', {
          defaultValue: 'No recent weigh-in',
        }),
        fading: t('charts.expenditure.legend.fading', {
          defaultValue: 'Fading',
        }),
        fallback: t('charts.expenditure.legend.fallback', {
          defaultValue: 'Formula only',
        }),
      }
    : stateText;

  // About the newest day only: that is the figure shown as "Now".
  const newest = data.length > 0 ? data[data.length - 1] : undefined;
  const limit = newest ? expenditureLimit(newest) : null;
  const limitValues = {
    value: formatEnergyNumber(ADAPTIVE_TDEE_CLAMP_KCAL, energyUnit),
    unit: unitText,
  };
  const limitText =
    limit === 'above'
      ? t('charts.expenditure.limit.above', {
          defaultValue:
            'Your logs point higher. Held within {{value}} {{unit}} of the formula; check your activity level is not too low.',
          ...limitValues,
        })
      : limit === 'below'
        ? t('charts.expenditure.limit.below', {
            defaultValue:
              'Your logs point lower. Held within {{value}} {{unit}} of the formula; check your activity level is not too high.',
            ...limitValues,
          })
        : limit === 'unknown'
          ? t('charts.expenditure.limit.unknown', {
              defaultValue:
                'Held within {{value}} {{unit}} of the formula. Check your activity level.',
              ...limitValues,
            })
          : null;

  const last = data.length > 0 ? data[data.length - 1] : undefined;
  // All three summary tiles describe the newest point, so they never mix two dates.
  const lastPoint = points.length > 0 ? points[points.length - 1] : undefined;
  const statesPresent = new Set(points.map((point) => point.state));
  const nothingToShow = data.length === 0 || hasNoMeasuredExpenditure(data);

  return (
    <View
      className="bg-surface rounded-xl p-4 my-2 shadow-sm"
      testID={`${testIDPrefix}-chart`}
    >
      <ChartTitleRow
        title={t('charts.expenditure.title', { defaultValue: 'Expenditure' })}
        onSeeMore={onSeeMore}
      />
      {!compact && (
        <Text className="text-text-muted text-xs mt-0.5">
          {t('charts.expenditure.subtitle', {
            defaultValue:
              'Estimated daily energy burn, worked out from your weight and food logs. An estimate, not a measurement.',
          })}
        </Text>
      )}

      {isLoading ? (
        <View className="h-50 justify-center items-center">
          <Text className="text-text-muted text-sm">
            {t('common.loading', { defaultValue: 'Loading...' })}
          </Text>
        </View>
      ) : isError ? (
        <View className="h-50 justify-center items-center">
          <Text className="text-text-muted text-sm">
            {t('charts.expenditure.loadFailed', {
              defaultValue: 'Failed to load your expenditure estimate',
            })}
          </Text>
        </View>
      ) : nothingToShow ? (
        <View className="py-6" testID={`${testIDPrefix}-empty`}>
          <Text className="text-text-primary text-sm font-medium">
            {t('charts.expenditure.emptyTitle', {
              defaultValue: 'Not enough data in this period yet',
            })}
          </Text>
          <Text className="text-text-muted text-sm mt-1">
            {t('charts.expenditure.emptyBody', {
              defaultValue:
                'A personal estimate needs at least {{weighIns}} weigh-ins spread over {{span}} days and {{calorieDays}} days of food logged. Until then the app uses a formula based on your profile.',
              weighIns: ADAPTIVE_TDEE_WEIGHT_MIN_OBSERVATIONS,
              span: ADAPTIVE_TDEE_WEIGHT_MIN_SPAN_DAYS,
              calorieDays: ADAPTIVE_TDEE_MIN_CALORIE_DAYS,
            })}
          </Text>
          {last && (
            <Text className="text-text-muted text-sm mt-1">
              {t('charts.expenditure.emptyProgress', {
                defaultValue:
                  'Counted so far: {{weighIns}} weigh-ins and {{calorieDays}} days of food.',
                weighIns: last.observedWeightDays ?? 0,
                calorieDays: last.daysOfData,
              })}
            </Text>
          )}
        </View>
      ) : (
        <>
          <ChartTooltip text={tooltipText} />
          <View style={{ height: compact ? 110 : 175 }}>
            <CartesianChart
              data={chartData}
              xKey="day"
              yKeys={[
                'measured',
                'fallback',
                'intake',
                'learning',
                'held',
                'fading',
              ]}
              domain={domain}
              domainPadding={{ left: 25, right: 25, top: 12, bottom: 12 }}
              xAxis={{
                font,
                tickCount: X_TICK_COUNT[xLabels],
                labelColor: textMuted,
                formatXLabel: X_LABEL[xLabels],
              }}
              yAxis={[
                {
                  font,
                  tickCount: yAxisScale?.tickValues.length ?? 5,
                  labelColor: textMuted,
                  tickValues: yAxisScale?.tickValues,
                },
              ]}
            >
              {({ points: plotted, chartBounds }) => (
                <>
                  <ChartLayoutReporter
                    chartBounds={chartBounds}
                    points={plotted.measured}
                    onChange={handleTouchLayoutChange}
                  />
                  {showIntake && (
                    <LineSeriesMark
                      points={plotted.intake}
                      color={STATE_COLORS.intake}
                      strokeWidth={1.5}
                      animate={{ type: 'timing', duration: 300 }}
                      curveType="monotoneX"
                    />
                  )}
                  <LineSeriesMark
                    points={plotted.fallback}
                    color={textMuted}
                    strokeWidth={2}
                    animate={{ type: 'timing', duration: 300 }}
                    curveType="linear"
                  >
                    <DashPathEffect intervals={[6, 4]} />
                  </LineSeriesMark>
                  <LineSeriesMark
                    points={plotted.measured}
                    color={accentColor}
                    strokeWidth={2.5}
                    animate={{ type: 'timing', duration: 300 }}
                    curveType="monotoneX"
                  />
                  <Scatter
                    points={plotted.learning}
                    color={STATE_COLORS.learning}
                    radius={3.5}
                    shape="circle"
                  />
                  <Scatter
                    points={plotted.held}
                    color={STATE_COLORS.held}
                    radius={3}
                    shape="circle"
                  />
                  <Scatter
                    points={plotted.fading}
                    color={STATE_COLORS.fading}
                    radius={3.5}
                    shape="circle"
                  />
                </>
              )}
            </CartesianChart>
            <ChartTouchOverlay
              layout={touchLayout}
              onSelect={handleSelectPoint}
              onClear={handleClearSelection}
              testIDPrefix={`${testIDPrefix}-touch-overlay`}
            />
          </View>

          <View className="flex-row mt-3" testID={`${testIDPrefix}-summary`}>
            <SummaryTile
              testID={`${testIDPrefix}-now`}
              label={t('charts.expenditure.now', { defaultValue: 'Now' })}
              value={
                lastPoint?.measured != null
                  ? `${formatEnergyNumber(lastPoint.measured, energyUnit)} ${unitText}`
                  : '—'
              }
            />
            <SummaryTile
              testID={`${testIDPrefix}-intake`}
              label={t('charts.expenditure.avgIntake', {
                defaultValue: 'Average intake',
              })}
              value={
                lastPoint?.avgIntake != null
                  ? `${formatEnergyNumber(lastPoint.avgIntake, energyUnit)} ${unitText}`
                  : '—'
              }
            />
            <SummaryTile
              testID={`${testIDPrefix}-status`}
              label={t('charts.expenditure.status', {
                defaultValue: 'Status',
              })}
              value={
                limit
                  ? t('charts.expenditure.state.atLimit', {
                      defaultValue: 'Held at limit',
                    })
                  : lastPoint
                    ? stateText[lastPoint.state]
                    : '—'
              }
            />
          </View>

          {limitText && (
            <Text
              className="text-text-secondary text-xs mt-2 text-center"
              testID={`${testIDPrefix}-limit`}
            >
              {limitText}
            </Text>
          )}

          <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1 mt-3">
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: showIntake }}
              onPress={() => setShowIntake((value) => !value)}
              testID={`${testIDPrefix}-intake-toggle`}
              className={`rounded-full border px-3 py-1 ${
                showIntake
                  ? 'bg-accent-primary border-accent-primary'
                  : 'border-border'
              }`}
            >
              <Text
                className={`text-xs ${
                  showIntake ? 'text-on-accent' : 'text-text-secondary'
                }`}
              >
                {t('charts.expenditure.avgIntake', {
                  defaultValue: 'Average intake',
                })}
              </Text>
            </Pressable>
            {(['learning', 'held', 'fading', 'fallback'] as const)
              .filter((state) => statesPresent.has(state))
              .map((state) => (
                <View
                  key={state}
                  className="flex-row items-center gap-1"
                  testID={`${testIDPrefix}-legend-${state}`}
                >
                  <View
                    className="w-2.5 h-2.5 rounded-full"
                    style={{
                      backgroundColor:
                        state === 'fallback' ? textMuted : STATE_COLORS[state],
                    }}
                  />
                  <Text className="text-text-muted text-xs">
                    {legendText[state]}
                  </Text>
                </View>
              ))}
          </View>

          {!compact && (
            <Text className="text-text-muted text-xs mt-2">
              {granularity === 'weekly'
                ? t('charts.expenditure.weeklyNote', {
                    defaultValue:
                      'One point a week for a range this long. Each point is worked out from your logs and the calorie settings you had then.',
                  })
                : t('charts.expenditure.dailyNote', {
                    defaultValue:
                      'Each day is worked out from your logs and the calorie settings you had then, so fixing an old entry redraws the past.',
                  })}
            </Text>
          )}
        </>
      )}
    </View>
  );
};

export default ExpenditureLineChart;
