import {
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { convertTemperature, convertTemperatureDelta } from '@workspace/shared';
import { useCSSVariable } from 'uniwind';

import { useTemperatureUnit } from '../hooks/useTemperatureUnit';
import { formatLocalizedNumber, useAppLocale } from '../localization';
import type { MorningRecoveryDay } from '../services/api/reportsApi';
import { formatShortDate } from '../utils/dateUtils';
import { formatSleepDuration } from '../utils/sleepDay';
import {
  recoverySleepStage,
  recoveryVitalStage,
  type VitalStage,
} from '../utils/recoveryVitalStages';
import Icon, { type IconName } from './Icon';

interface DailyScoreMetric {
  key: string;
  label: string;
  shortLabel: string;
  icon: IconName;
  value: string;
  stage?: VitalStage;
  status?: string;
  tone?: 'inside' | 'outside';
  context?: string;
  supplemental?: string;
}

function metricAccessibilityLabel(metric: DailyScoreMetric) {
  return [
    metric.label,
    metric.value,
    metric.status,
    metric.context,
    metric.supplemental,
  ]
    .filter(Boolean)
    .join(', ');
}

function DailyScoreMetrics({ metrics }: { metrics: DailyScoreMetric[] }) {
  return (
    <View>
      {metrics.map((metric, index) => (
        <View
          key={metric.key}
          accessible
          accessibilityLabel={metricAccessibilityLabel(metric)}
          className={`gap-1 py-2.5 ${index > 0 ? 'border-t border-border-subtle' : ''}`}
        >
          <View className="flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <Text className="shrink text-sm leading-snug text-text-secondary">
              {metric.label}
            </Text>
            <Text className="shrink text-sm font-semibold leading-snug tabular-nums text-text-primary">
              {metric.value}
            </Text>
          </View>
          {(metric.status || metric.context) && (
            <View className="flex-row flex-wrap items-baseline gap-x-2 gap-y-0.5">
              {metric.status && (
                <Text
                  className={`shrink text-xs leading-snug ${metric.tone === 'inside' ? 'text-text-success' : 'text-text-secondary'}`}
                >
                  {metric.status}
                </Text>
              )}
              {metric.context && (
                <Text className="shrink text-xs leading-snug text-text-secondary">
                  {metric.context}
                </Text>
              )}
            </View>
          )}
          {metric.supplemental && (
            <Text className="mt-1 border-t border-border-subtle pt-1 text-xs leading-snug text-text-secondary">
              {metric.supplemental}
            </Text>
          )}
        </View>
      ))}
    </View>
  );
}

const badgeByStage = {
  1: { icon: 'chevron-double-down', surface: 'bg-control', size: 24 },
  2: { icon: 'chevron-down', surface: 'bg-control', size: 17 },
  3: { icon: 'checkmark', surface: 'bg-bg-info', size: 13 },
  4: { icon: 'chevron-up', surface: 'bg-bg-success', size: 17 },
  5: { icon: 'chevron-double-up', surface: 'bg-bg-success', size: 24 },
} as const satisfies Record<
  VitalStage,
  { icon: IconName; surface: string; size: number }
>;

function RecoveryStatusOverview({
  metrics,
  availableWidth,
}: {
  metrics: DailyScoreMetric[];
  availableWidth?: number;
}) {
  const { t } = useTranslation();
  const { width, fontScale } = useWindowDimensions();
  const [neutral, normal, favorable] = useCSSVariable([
    '--color-text-secondary',
    '--color-text-info',
    '--color-text-success',
  ]) as [string, string, string];
  const colors = [neutral, neutral, neutral, normal, favorable, favorable];
  const effectiveWidth = (availableWidth ?? width) / fontScale;
  const columns =
    effectiveWidth >= 342
      ? '16.666%'
      : effectiveWidth >= 210
        ? '33.333%'
        : '50%';
  return (
    <View
      className="flex-row flex-wrap gap-y-3 pb-2"
      testID="recovery-status-overview"
    >
      {metrics.map((metric) => {
        const { stage } = metric;
        const badge = stage === undefined ? undefined : badgeByStage[stage];
        const color = colors[stage ?? 0];
        const label = metricAccessibilityLabel(metric);
        const stageLabel =
          stage === undefined
            ? undefined
            : t('dailyScores.stageOutOfFive', {
                defaultValue: 'Level {{stage}} of 5',
                stage: formatLocalizedNumber(stage),
              });
        return (
          <View
            key={metric.key}
            accessible
            accessibilityLabel={stageLabel ? `${label}, ${stageLabel}` : label}
            className="min-w-0 items-center gap-1.5 px-0.5"
            style={{ flexBasis: columns }}
          >
            <View className="flex-row items-center gap-1">
              <View className="size-5 items-center justify-center">
                <Icon name={metric.icon} size={18} color={neutral} />
              </View>
              <View
                testID={`vital-status-${metric.key}-${stage ?? 'unknown'}`}
                className={`size-6 items-center justify-center rounded-full ${badge?.surface ?? 'bg-control'}`}
              >
                <Icon
                  name={badge?.icon ?? 'remove'}
                  size={badge?.size ?? 13}
                  color={color}
                  weight="semibold"
                />
              </View>
            </View>
            <Text className="text-center text-xs leading-snug text-text-secondary">
              {metric.shortLabel}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function recoveryMeasurementInputs(day?: MorningRecoveryDay) {
  return day?.morning.state === 'fixed'
    ? day.morning.point?.nightInputs
    : day?.nightInputs;
}

export function RecoveryScoreMetrics({
  day,
  detailed = false,
  onOpen,
  availableWidth,
}: {
  day?: MorningRecoveryDay;
  detailed?: boolean;
  onOpen?: () => void;
  availableWidth?: number;
}) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const temperatureUnit = useTemperatureUnit();
  const temperatureUnitLabel =
    temperatureUnit === 'fahrenheit'
      ? t('sleep.fahrenheitUnit', { defaultValue: '°F' })
      : t('sleep.celsiusUnit', { defaultValue: '°C' });
  const fixed = day?.morning.state === 'fixed' ? day.morning.point : undefined;
  const inputs = recoveryMeasurementInputs(day);
  const latest =
    fixed?.source && fixed.source === day?.source ? day.nightInputs : undefined;
  // Garmin reports how far the night was from usual, never a temperature.
  const temperatureDeviation =
    inputs?.wrist == null && (!fixed || fixed.source === day?.source)
      ? day?.skinTempDeviationC
      : undefined;
  const hasDayAverage = (key: 'resp' | 'spo2') =>
    Boolean(latest?.dailyFallback?.[key] && latest?.[key] != null);
  if (
    !inputs &&
    (!detailed || !(hasDayAverage('resp') || hasDayAverage('spo2')))
  )
    return null;

  const measurements = [
    [
      'hrv',
      t('dailyScores.hrvShort', { defaultValue: 'HRV' }),
      'HRV',
      'heart-variability',
    ],
    [
      'rhr',
      t('dailyScores.restingHeartRateShort', { defaultValue: 'Resting pulse' }),
      t('dailyScores.vitalPulseShort', { defaultValue: 'RHR' }),
      'heart-rate',
    ],
    [
      'resp',
      t('dailyScores.breathingRate', { defaultValue: 'Breathing rate' }),
      t('dailyScores.vitalBreathingShort', { defaultValue: 'Resp.' }),
      'spo2',
    ],
    [
      'spo2',
      t('dailyScores.bloodOxygen', { defaultValue: 'Blood oxygen' }),
      'SpO₂',
      'water',
    ],
    [
      'wrist',
      t('dailyScores.wristTemperature', { defaultValue: 'Wrist temperature' }),
      t('dailyScores.vitalWristShort', { defaultValue: 'Temp.' }),
      'skin-temperature',
    ],
  ] as const;

  const metrics: DailyScoreMetric[] = measurements
    .filter(
      ([key]) =>
        inputs || ((key === 'resp' || key === 'spo2') && hasDayAverage(key))
    )
    .map(([key, label, shortLabel, icon]) => {
      const normalize = (reading: number | null | undefined) =>
        key === 'spo2' && reading != null && reading > 0 && reading <= 1
          ? reading * 100
          : reading;
      const reading = normalize(inputs?.[key]);
      const canUseDayAverage = key === 'resp' || key === 'spo2';
      const daily = canUseDayAverage ? inputs?.dailyFallback?.[key] : undefined;
      const late =
        canUseDayAverage && reading == null
          ? latest?.dailyFallback?.[key]
          : undefined;
      const lateValue = late ? normalize(latest?.[key]) : undefined;
      const format = (number: number) => {
        const output = formatLocalizedNumber(
          key === 'wrist'
            ? convertTemperature(number, temperatureUnit)
            : number,
          { maximumFractionDigits: 1 }
        );
        switch (key) {
          case 'hrv':
            return t('dailyScores.measurementMs', {
              defaultValue: '{{value}} ms',
              value: output,
            });
          case 'rhr':
            return t('dailyScores.measurementBpm', {
              defaultValue: '{{value}} bpm',
              value: output,
            });
          case 'wrist':
            return t('dailyScores.measurementTemperature', {
              defaultValue: '{{value}} {{unit}}',
              value: output,
              unit: temperatureUnitLabel,
            });
          case 'resp':
            return t('dailyScores.measurementBreaths', {
              defaultValue: '{{value}} / min',
              value: output,
            });
          case 'spo2':
            return t('dailyScores.measurementPercent', {
              defaultValue: '{{value}}%',
              value: output,
            });
        }
      };
      const currentRange =
        reading != null &&
        !inputs?.ranges &&
        !daily &&
        !(canUseDayAverage && latest?.dailyFallback?.[key])
          ? latest?.ranges?.[key]
          : undefined;
      const range = inputs?.ranges?.[key] ?? currentRange;
      const rangeState =
        reading != null && range
          ? reading < range.low
            ? 'below'
            : reading > range.high
              ? 'above'
              : 'inside'
          : undefined;
      const status =
        rangeState === 'below'
          ? t('dailyScores.belowRange', { defaultValue: 'Below usual range' })
          : rangeState === 'above'
            ? t('dailyScores.aboveRange', { defaultValue: 'Above usual range' })
            : rangeState === 'inside'
              ? t('dailyScores.inRange', { defaultValue: 'In usual range' })
              : reading != null
                ? t('dailyScores.rangeUnavailable', {
                    defaultValue: 'Usual range unavailable',
                  })
                : undefined;
      const deviation = key === 'wrist' ? temperatureDeviation : undefined;
      if (deviation !== undefined) {
        const delta = convertTemperatureDelta(deviation, temperatureUnit);
        return {
          key,
          label,
          shortLabel,
          icon,
          value: t('dailyScores.measurementTemperature', {
            defaultValue: '{{value}} {{unit}}',
            value: formatLocalizedNumber(delta, {
              maximumFractionDigits: 1,
              signDisplay: 'exceptZero',
            }),
            unit: temperatureUnitLabel,
          }),
          status: t('dailyScores.temperatureVsUsual', {
            defaultValue: 'Compared with your usual',
          }),
        };
      }
      const context = [
        detailed &&
          reading != null &&
          range &&
          `${format(range.low)} – ${format(range.high)}`,
        currentRange &&
          t('dailyScores.currentReference', {
            defaultValue: 'Current reference',
          }),
        daily &&
          t('dailyScores.dayAverageOn', {
            defaultValue: 'Day average · {{date}}',
            date: formatShortDate(daily.date, locale),
          }),
      ]
        .filter(Boolean)
        .join(' · ');
      return {
        key,
        label,
        shortLabel,
        icon,
        value:
          reading == null
            ? t('dailyScores.notRecorded', { defaultValue: 'not recorded' })
            : format(reading),
        status,
        stage: recoveryVitalStage(key, reading, range),
        tone:
          rangeState === 'inside'
            ? ('inside' as const)
            : rangeState
              ? ('outside' as const)
              : undefined,
        context: context || undefined,
        supplemental:
          detailed && late && lateValue != null
            ? t('dailyScores.supplementalDayAverage', {
                defaultValue:
                  '{{value}} day average · {{date}} · outside the saved score',
                date: formatShortDate(late.date, locale),
                value: format(lateValue),
              })
            : undefined,
      };
    });

  if (inputs) {
    const { sleepMinutes, sleepGoalMinutes } = inputs;
    const goalMet =
      sleepMinutes != null && sleepGoalMinutes != null
        ? sleepMinutes >= sleepGoalMinutes
        : undefined;
    metrics.push({
      key: 'sleep',
      label: t('dailyScores.sleepPart.duration', {
        defaultValue: 'Time asleep',
      }),
      shortLabel: t('dailyScores.sleep', { defaultValue: 'Sleep' }),
      icon: 'sleep-bedtime',
      value:
        sleepMinutes == null
          ? t('dailyScores.notRecorded', { defaultValue: 'not recorded' })
          : formatSleepDuration(sleepMinutes * 60, t),
      stage: recoverySleepStage(
        sleepMinutes,
        sleepGoalMinutes == null ? null : sleepGoalMinutes / 60
      ),
      tone: goalMet === undefined ? undefined : goalMet ? 'inside' : 'outside',
      status:
        goalMet === undefined
          ? undefined
          : goalMet
            ? t('dailyScores.vitalSleepGoalMet', {
                defaultValue: 'Sleep goal reached',
              })
            : t('dailyScores.vitalSleepBelowGoal', {
                defaultValue: 'Below sleep goal',
              }),
    });
  }

  if (!metrics.length) return null;
  if (detailed) return <DailyScoreMetrics metrics={metrics} />;
  const heading = (
    <Text className="text-sm font-semibold text-text-primary">
      {t('dailyScores.vitalsTitle', { defaultValue: 'Vitals' })}
      {onOpen ? ' ›' : ''}
    </Text>
  );
  return (
    <View className="mt-2 border-t border-border-subtle pb-2">
      {onOpen ? (
        <TouchableOpacity
          onPress={onOpen}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={t('dailyScores.openVitals', {
            defaultValue: 'Open vital measurements',
          })}
          className="min-h-11 justify-center self-start pe-3"
        >
          {heading}
        </TouchableOpacity>
      ) : (
        <View className="py-2">{heading}</View>
      )}
      <RecoveryStatusOverview
        metrics={metrics}
        availableWidth={availableWidth}
      />
    </View>
  );
}
