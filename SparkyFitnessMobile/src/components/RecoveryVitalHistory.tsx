import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import {
  recoveryStrainTrend,
  recoveryVitalTrend,
  recoveryVitalUnits,
  sourceDisplayName,
  type RecoveryVital,
} from '@workspace/shared';
import DailyScoreTrendChart from './DailyScoreTrendChart';
import Icon from './Icon';
import { formatLocalizedNumber, useAppLocale } from '../localization';
import { formatDateLabel } from '../utils/dateUtils';
import { useTemperatureUnit } from '../hooks/useTemperatureUnit';
import { useDailyScoresRange } from '../hooks/useDailyScoresRange';

type Props = Omit<
  React.ComponentProps<typeof DailyScoreTrendChart>,
  'metric' | 'strainColor'
> & {
  date: string;
  strainColor: string;
  rows?: readonly (Parameters<typeof recoveryVitalTrend>[0][number] & {
    score: number | null;
  })[];
};

const numberLabel = (value: number) =>
  formatLocalizedNumber(value, { maximumFractionDigits: 1 });
const vitals = Object.keys(recoveryVitalUnits) as RecoveryVital[];

export default function RecoveryVitalHistory({
  date,
  strainColor,
  rows,
  points,
  ...chart
}: Props) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const temperatureUnit = useTemperatureUnit();
  const { width, fontScale } = useWindowDimensions();
  const effectiveWidth = (width - 56) / fontScale;
  const metricWidth =
    effectiveWidth >= 260 ? '33.333%' : effectiveWidth >= 180 ? '50%' : '100%';
  const unavailable = t('dailyScores.noData', { defaultValue: 'No data' });
  const [selected, setSelected] = useState<
    RecoveryVital | 'score' | 'comparison'
  >('score');
  const showComparison = selected === 'comparison';
  const activeVital =
    selected === 'score' || selected === 'comparison' ? null : selected;
  const strainHistory = useDailyScoresRange(
    date,
    chart.range === '7d' ? 7 : 30,
    showComparison
  );
  const strainError = showComparison && strainHistory.isError;
  const hasStrainData = showComparison && strainHistory.days != null;
  const hasRecovery = points.some((point) => point.score !== null);
  const strainLoading = showComparison && strainHistory.isLoading;
  const staleRecovery = chart.isError && rows != null;
  const comparisonPoints = useMemo(
    () =>
      hasStrainData
        ? recoveryStrainTrend(points, strainHistory.days ?? []).map(
            ({ day, recovery, strain }, index) => ({
              day,
              score: recovery,
              strain,
              annotation: points[index]?.annotation,
            })
          )
        : undefined,
    [points, hasStrainData, strainHistory.days]
  );
  const hasStrain = comparisonPoints?.some(({ strain }) => strain != null);
  const trends = useMemo(
    () =>
      new Map(
        vitals.map((vital) => [
          vital,
          recoveryVitalTrend(rows ?? [], vital, temperatureUnit),
        ])
      ),
    [rows, temperatureUnit]
  );
  const trend = activeVital ? trends.get(activeVital) : undefined;
  const unitFor = (vital: RecoveryVital) =>
    vital === 'wrist' && temperatureUnit === 'fahrenheit'
      ? '°F'
      : recoveryVitalUnits[vital];
  const unit = activeVital ? unitFor(activeVital) : '';
  const dayAverage = t('dailyScores.vitalTrend.dayAverages', {
    defaultValue: 'Previous day averages · shown by recovery date',
  });
  const metricPoints = useMemo(
    () =>
      trend?.points.map((day) => ({
        day: day.date,
        score: day.value,
        annotation:
          day.value != null && day.fallbackDate
            ? t('dailyScores.vitalTrend.measuredOn', {
                defaultValue: 'Measured {{date}}',
                date: formatDateLabel(day.fallbackDate, t, locale),
              })
            : undefined,
      })),
    [locale, t, trend]
  );
  const labels = {
    score: t('dailyScores.recovery', { defaultValue: 'Recovery' }),
    hrv: 'HRV',
    rhr: t('dailyScores.vitalPulseShort', { defaultValue: 'RHR' }),
    resp: t('dailyScores.vitalBreathingShort', { defaultValue: 'Resp.' }),
    spo2: 'SpO₂',
    wrist: t('dailyScores.vitalWristShort', { defaultValue: 'Temp.' }),
  };
  const names = {
    ...labels,
    hrv: t('dailyScores.hrv', { defaultValue: 'Heart rate variability' }),
    rhr: t('dailyScores.restingHeartRate', {
      defaultValue: 'Resting heart rate',
    }),
    resp: t('dailyScores.breathingRate', { defaultValue: 'Breathing rate' }),
    spo2: t('dailyScores.bloodOxygen', { defaultValue: 'Blood oxygen' }),
    wrist: t('dailyScores.wristTemperature', {
      defaultValue: 'Wrist temperature',
    }),
  };

  return (
    <View className="gap-3">
      <Text className="text-xs text-text-secondary">
        {t('dailyScores.vitalTrend.latestInPeriod', {
          defaultValue: 'Latest readings in this period',
        })}
      </Text>
      <View className="-mx-1 flex-row flex-wrap gap-y-2">
        {(['score', ...vitals] as const).map((metric) => {
          const active = metric === (activeVital ?? 'score');
          const value =
            metric === 'score' ? undefined : trends.get(metric)?.latest?.value;
          const reading =
            metric !== 'score' && value != null
              ? t('dailyScores.vitalTrend.value', {
                  defaultValue: '{{value}} {{unit}}',
                  value: numberLabel(value),
                  unit: unitFor(metric),
                })
              : undefined;
          return (
            <View
              key={metric}
              className="min-w-0 flex-row px-1"
              style={{ width: metricWidth }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  names[metric].startsWith(labels[metric])
                    ? names[metric]
                    : `${labels[metric]} · ${names[metric]}`
                }
                accessibilityState={{ selected: active }}
                accessibilityValue={
                  metric === 'score'
                    ? undefined
                    : { text: reading ?? unavailable }
                }
                onPress={() =>
                  setSelected(
                    metric === 'score' && showComparison ? 'comparison' : metric
                  )
                }
                className={`min-h-12 flex-1 items-center justify-center rounded-lg border px-1.5 py-1.5 ${active ? 'border-accent-primary bg-control' : 'border-border-subtle bg-raised'}`}
              >
                <Text className="text-center text-sm font-medium leading-snug text-text-primary">
                  {labels[metric]}
                </Text>
                {metric !== 'score' && (
                  <Text className="text-center text-xs leading-snug tabular-nums text-text-secondary">
                    {reading ?? '—'}
                  </Text>
                )}
              </Pressable>
            </View>
          );
        })}
      </View>
      {!activeVital && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showComparison }}
          onPress={() => setSelected(showComparison ? 'score' : 'comparison')}
          className={`min-h-11 flex-row items-center justify-center gap-2 rounded-lg border px-3 py-2 active:opacity-70 ${showComparison ? 'border-accent-primary bg-control' : 'border-border-subtle bg-raised'}`}
        >
          {showComparison && (
            <Icon name="checkmark" size={16} color={chart.color} />
          )}
          <Text className="shrink text-center text-sm font-semibold text-text-primary">
            {t('dailyScores.strainComparison.show', {
              defaultValue: 'Compare with strain',
            })}
          </Text>
        </Pressable>
      )}
      {showComparison && (hasRecovery || hasStrain) && (
        <View className="gap-1 px-1">
          <View className="flex-row flex-wrap gap-x-4 gap-y-1">
            {hasRecovery && (
              <View className="flex-row items-center gap-1.5">
                <View
                  className="size-2 rounded-full"
                  style={{ backgroundColor: chart.color }}
                />
                <Text className="text-sm text-text-secondary">
                  {t('dailyScores.morningRecovery', {
                    defaultValue: 'Morning recovery',
                  })}
                </Text>
              </View>
            )}
            {hasStrain && (
              <View className="flex-row items-center gap-1.5">
                <View
                  className="size-2"
                  style={{ backgroundColor: strainColor }}
                />
                <Text className="text-sm text-text-secondary">
                  {t('dailyScores.strain', { defaultValue: 'Strain' })}
                </Text>
              </View>
            )}
          </View>
          {hasRecovery && hasStrain ? (
            <Text className="text-xs leading-snug text-text-secondary">
              {t('dailyScores.strainComparison.scale', {
                defaultValue:
                  'Both scores use a 0–100 scale and are calculated separately.',
              })}
            </Text>
          ) : hasStrain && !chart.isLoading && !chart.isError ? (
            <Text className="text-sm text-text-secondary">
              {t('dailyScores.strainComparison.noRecovery', {
                defaultValue: 'No morning recovery scores for this period.',
              })}
            </Text>
          ) : hasStrainData && !hasStrain && !strainLoading && !strainError ? (
            <Text className="text-sm text-text-secondary">
              {t('dailyScores.strainComparison.noStrain', {
                defaultValue: 'No daily strain scores for this period.',
              })}
            </Text>
          ) : null}
        </View>
      )}
      {strainLoading && hasRecovery && (
        <Text
          accessibilityLiveRegion="polite"
          className="text-sm text-text-secondary"
        >
          {t('dailyScores.strainComparison.loading', {
            defaultValue: 'Loading daily strain…',
          })}
        </Text>
      )}
      {strainError && (
        <Text accessibilityRole="alert" className="text-sm text-text-secondary">
          {strainHistory.days
            ? t('dailyScores.strainComparison.refreshFailed', {
                defaultValue: 'Could not refresh daily strain.',
              })
            : t('dailyScores.strainComparison.loadFailed', {
                defaultValue: 'Could not load strain for this period.',
              })}
        </Text>
      )}
      {activeVital && (
        <View className="gap-1">
          <Text className="text-sm font-semibold text-text-primary">
            {names[activeVital]}
          </Text>
          {trend?.latest?.value != null && (
            <>
              <Text className="text-2xl font-semibold text-text-primary">
                {numberLabel(trend.latest.value)}{' '}
                <Text className="text-sm text-text-secondary">{unit}</Text>
              </Text>
              <Text className="text-xs text-text-secondary">
                {t('dailyScores.vitalTrend.latestReading', {
                  defaultValue: 'Latest reading · {{date}}',
                  date: formatDateLabel(
                    trend.latest.fallbackDate ?? trend.latest.date,
                    t,
                    locale
                  ),
                })}
                {trend.latest.source &&
                  ` · ${sourceDisplayName(trend.latest.source)}`}
                {'\n'}
                {trend.latest.fallbackDate
                  ? dayAverage
                  : t('dailyScores.vitalTrend.nightMeasurements', {
                      defaultValue: 'Night measurements',
                    })}
              </Text>
              {trend.reference && (
                <Text className="text-xs text-text-secondary">
                  {t('dailyScores.vitalTrend.personalRange', {
                    defaultValue: 'Personal range',
                  })}
                  {': '}
                  {numberLabel(trend.reference.low)}–
                  {numberLabel(trend.reference.high)} {unit}
                </Text>
              )}
            </>
          )}
        </View>
      )}
      <DailyScoreTrendChart
        key={selected}
        {...chart}
        points={comparisonPoints ?? metricPoints ?? points}
        strainColor={comparisonPoints ? strainColor : undefined}
        isLoading={chart.isLoading || (strainLoading && !hasRecovery)}
        isError={chart.isError && !staleRecovery}
        metric={
          trend
            ? { domain: trend.domain, reference: trend.reference, unit }
            : undefined
        }
      />
      {staleRecovery && (
        <Text accessibilityRole="alert" className="text-sm text-text-secondary">
          {t('dailyScores.trend.refreshFailed', {
            defaultValue:
              'Could not refresh recovery history. Showing last loaded values.',
          })}
        </Text>
      )}
      {!activeVital &&
        rows?.some(
          (day) => day.morning?.state === 'historical' && day.score != null
        ) && (
          <Text className="text-xs text-text-secondary">
            {t('dailyScores.morningHistoryExplain', {
              defaultValue:
                'Days without a saved value are recalculated from the latest synced data.',
            })}
          </Text>
        )}
    </View>
  );
}
