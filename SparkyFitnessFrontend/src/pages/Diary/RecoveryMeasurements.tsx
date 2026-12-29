import { useId, type MouseEventHandler } from 'react';
import {
  Droplets,
  ChevronRight,
  HeartPulse,
  Moon,
  Thermometer,
  Waves,
  Wind,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { convertTemperature, convertTemperatureDelta } from '@workspace/shared';
import type { RecoveryMeasurements } from '@/hooks/Reports/useRecoveryV4';
import { usePreferences } from '@/contexts/PreferencesContext';
import { cn } from '@/lib/utils';
import { DailyScoreMetric, DailyScoreMetricList } from './DailyScoreMetrics';

type Props = {
  inputs?: RecoveryMeasurements;
  /** Current measurements and ranges for the saved score's source. */
  latest?: RecoveryMeasurements;
  /** Skin temperature against the usual, °C, when only that is reported. */
  temperatureDeviation?: number;
  overview?: boolean;
  onOpen?: MouseEventHandler<HTMLButtonElement>;
};

const rangeTone = {
  in: 'text-emerald-700 dark:text-emerald-300',
  below: 'text-muted-foreground',
  above: 'text-muted-foreground',
};
const fallbackMetrics = ['resp', 'spo2'] as const;

export default function RecoveryMeasurements({
  inputs,
  latest,
  temperatureDeviation,
  overview = false,
  onOpen,
}: Props) {
  const { t, i18n } = useTranslation();
  const { formatDate, temperatureUnit } = usePreferences();
  const heading = useId();
  const Heading = overview ? 'h4' : 'h3';
  const formatter = new Intl.NumberFormat(i18n?.language, {
    maximumFractionDigits: 1,
  });
  // A difference carries its sign, except when it rounds to zero.
  const deltaFormatter = new Intl.NumberFormat(i18n?.language, {
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
  });
  const metrics = [
    {
      key: 'hrv',
      icon: Waves,
      short: 'HRV',
      label: t('dailyScores.hrv', 'Heart rate variability'),
      unit: ' ms',
    },
    {
      key: 'rhr',
      icon: HeartPulse,
      short: t('dailyScores.morningRecovery.restingPulseShort', 'Resting HR'),
      label: t('dailyScores.restingHeartRate', 'Resting heart rate'),
      unit: ' bpm',
    },
    {
      key: 'resp',
      icon: Wind,
      short: t('dailyScores.morningRecovery.respirationShort', 'Breathing'),
      label: t('dailyScores.morningRecovery.respiration', 'Breathing rate'),
      unit: ' / min',
    },
    {
      key: 'spo2',
      icon: Droplets,
      short: 'SpO₂',
      label: t('dailyScores.morningRecovery.oxygen', 'Blood oxygen'),
      unit: '%',
    },
    {
      key: 'wrist',
      icon: Thermometer,
      short: t('dailyScores.morningRecovery.wristShort', 'Wrist temp.'),
      label: t('dailyScores.recoveryV4.fields.wrist', 'Wrist temperature'),
      unit: temperatureUnit === 'fahrenheit' ? ' °F' : ' °C',
    },
    {
      key: 'sleepMinutes',
      icon: Moon,
      short: t('dailyScores.sleep', 'Sleep'),
      label: t('dailyScores.sleepPart.duration', 'Time asleep'),
      unit: ' min',
    },
  ] as const;
  const rangeLabels = {
    in: t('dailyScores.morningRecovery.rangeIn', 'In range'),
    below: t('dailyScores.morningRecovery.rangeBelow', 'Below range'),
    above: t('dailyScores.morningRecovery.rangeAbove', 'Above range'),
  };
  const hasSupplement = fallbackMetrics.some(
    (key) =>
      inputs?.[key] == null &&
      latest?.dailyFallback?.[key] &&
      latest[key] != null
  );
  const hasFallback = fallbackMetrics.some(
    (key) => inputs?.dailyFallback?.[key]
  );
  if (!overview && !inputs && !hasSupplement) return null;
  const displayedMetrics = metrics.filter(({ key }) => {
    if (overview) {
      if (key === 'wrist' && inputs && temperatureDeviation !== undefined) {
        return true;
      }
      return key !== 'sleepMinutes' && inputs?.[key] != null;
    }
    if (inputs) return true;
    return (
      (key === 'resp' || key === 'spo2') &&
      latest?.dailyFallback?.[key] &&
      latest[key] != null
    );
  });
  if (!displayedMetrics.length) return null;
  const headingText = overview
    ? t('dailyScores.vitalsTitle', 'Vitals')
    : hasFallback || hasSupplement
      ? t('dailyScores.morningRecovery.vitals', 'Recovery vitals')
      : t('dailyScores.morningRecovery.measurements', 'Night measurements');

  return (
    <section
      aria-labelledby={heading}
      className={cn(
        '@container/vitals space-y-2',
        overview && 'border-t border-border/70 pt-1'
      )}
    >
      <Heading
        id={heading}
        className={
          overview
            ? 'text-sm font-semibold text-foreground'
            : 'text-sm font-semibold'
        }
      >
        {onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            className="flex min-h-11 items-center gap-1 rounded-md pe-2 text-start hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {headingText}
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        ) : (
          headingText
        )}
      </Heading>
      <DailyScoreMetricList
        compact={overview}
        className={
          overview
            ? [
                '',
                'grid-cols-1',
                'grid-cols-2',
                'grid-cols-3',
                'grid-cols-2 @min-[24rem]/vitals:grid-cols-4',
                'grid-cols-3 @min-[24rem]/vitals:grid-cols-5',
              ][displayedMetrics.length]
            : undefined
        }
      >
        {displayedMetrics.map(({ key, icon, short, label, unit }) => {
          const normalize = (reading: number | null | undefined) =>
            key === 'spo2' && reading != null && reading > 0 && reading <= 1
              ? reading * 100
              : reading;
          const value = normalize(inputs?.[key]);
          if (
            key === 'wrist' &&
            value == null &&
            temperatureDeviation !== undefined
          ) {
            const delta = convertTemperatureDelta(
              temperatureDeviation,
              temperatureUnit
            );
            return (
              <DailyScoreMetric
                key={key}
                compact={overview}
                icon={icon}
                label={label}
                shortLabel={short}
                value={`${deltaFormatter.format(delta)}${unit}`}
                missing={false}
              >
                <p className="text-xs leading-snug text-muted-foreground">
                  {overview
                    ? t('dailyScores.morningRecovery.vsUsualShort', 'vs usual')
                    : t(
                        'dailyScores.morningRecovery.vsUsual',
                        'Compared with your usual'
                      )}
                </p>
              </DailyScoreMetric>
            );
          }
          const canUseFallback = key === 'resp' || key === 'spo2';
          const fallback = canUseFallback
            ? inputs?.dailyFallback?.[key]
            : undefined;
          const currentBand =
            key !== 'sleepMinutes' &&
            inputs &&
            !inputs.ranges &&
            !fallback &&
            !(canUseFallback && latest?.dailyFallback?.[key])
              ? latest?.ranges?.[key]
              : undefined;
          const band =
            key === 'sleepMinutes'
              ? undefined
              : (inputs?.ranges?.[key] ?? currentBand);
          const rangeState =
            value != null && band
              ? value < band.low
                ? 'below'
                : value > band.high
                  ? 'above'
                  : 'in'
              : undefined;
          const lateFallback =
            canUseFallback && value == null
              ? latest?.dailyFallback?.[key]
              : undefined;
          const lateValue = lateFallback ? normalize(latest?.[key]) : undefined;
          const formatNumber = (amount: number) =>
            formatter.format(
              key === 'wrist'
                ? convertTemperature(amount, temperatureUnit)
                : amount
            );
          const format = (amount: number) =>
            key === 'sleepMinutes' && amount >= 60
              ? t('dailyScores.morningRecovery.sleepDurationCompact', {
                  defaultValue: '{{hours}}h {{minutes}}m',
                  hours: formatter.format(Math.floor(amount / 60)),
                  minutes: formatter.format(Math.floor(amount % 60)),
                })
              : `${formatNumber(amount)}${unit}`;
          const dailyLabel = (date: string) =>
            t(
              'dailyScores.morningRecovery.dailyAverage',
              'Day average · {{date}}',
              { date: formatDate(date) }
            );

          return (
            <DailyScoreMetric
              key={key}
              compact={overview}
              icon={icon}
              label={label}
              shortLabel={short}
              value={
                value == null
                  ? t('dailyScores.noData', 'No data')
                  : format(value)
              }
              missing={value == null}
              indicator={
                overview && rangeState && !currentBand ? (
                  <span aria-hidden="true" className={rangeTone[rangeState]}>
                    {rangeState === 'in'
                      ? '✓'
                      : rangeState === 'above'
                        ? '↑'
                        : '↓'}
                  </span>
                ) : null
              }
            >
              {value != null && key !== 'sleepMinutes' && (
                <p
                  className={cn(
                    overview ? 'sr-only' : 'text-xs leading-snug',
                    rangeState ? rangeTone[rangeState] : 'text-muted-foreground'
                  )}
                  title={
                    currentBand
                      ? t(
                          'dailyScores.morningRecovery.currentReference',
                          'Current reference range'
                        )
                      : undefined
                  }
                >
                  {rangeState
                    ? rangeLabels[rangeState]
                    : t(
                        'dailyScores.morningRecovery.rangeUnavailable',
                        'No comparison yet'
                      )}
                  {!overview && band && (
                    <span className="block text-muted-foreground">
                      {format(band.low)} – {format(band.high)}
                    </span>
                  )}
                  {currentBand && (
                    <span
                      className={
                        overview ? 'sr-only' : 'block text-muted-foreground'
                      }
                    >
                      {t(
                        'dailyScores.morningRecovery.currentReference',
                        'Current reference range'
                      )}
                    </span>
                  )}
                </p>
              )}
              {value != null && fallback && (
                <p className="text-xs leading-snug text-muted-foreground">
                  {overview
                    ? t(
                        'dailyScores.morningRecovery.dailyAverageShort',
                        'Day avg.'
                      )
                    : dailyLabel(fallback.date)}
                </p>
              )}
              {overview && inputs?.ranges && band && (
                <p className="hidden text-xs tabular-nums text-muted-foreground @min-[40rem]/vitals:block">
                  {formatNumber(band.low)}–{formatNumber(band.high)}
                  {unit}
                </p>
              )}
              {!overview && lateFallback && lateValue != null && (
                <p className="mt-1 text-xs leading-snug text-muted-foreground">
                  <span className="block font-medium tabular-nums text-foreground">
                    {format(lateValue)}
                  </span>
                  <span className="block">{dailyLabel(lateFallback.date)}</span>
                  <span className="block">
                    {t(
                      'dailyScores.morningRecovery.lateAverage',
                      'Shown separately from the saved morning inputs.'
                    )}
                  </span>
                </p>
              )}
            </DailyScoreMetric>
          );
        })}
      </DailyScoreMetricList>
    </section>
  );
}
