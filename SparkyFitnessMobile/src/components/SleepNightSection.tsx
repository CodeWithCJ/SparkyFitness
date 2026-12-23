import {
  addDays,
  type RecordZone,
  type SleepNightResponse,
  type TemperatureUnit,
} from '@workspace/shared';
import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { useFitnessFatigue } from '../hooks/useFitnessFatigue';
import { usePreferences } from '../hooks/usePreferences';
import { useSleepNight } from '../hooks/useSleepNight';
import { formatClockTime } from '../utils/sleepDay';
import SleepNightDetailsCard from './SleepNightDetailsCard';
import SleepNightSeriesChart from './SleepNightSeriesChart';

interface ChartsProps {
  night: SleepNightResponse;
  zone: RecordZone | null;
}

/** Every overnight series, sharing one held instant. */
export const SleepNightCharts: React.FC<ChartsProps> = ({ night, zone }) => {
  const { t } = useTranslation();
  const { preferences } = usePreferences();
  const [selectedMs, setSelectedMs] = useState<number | null>(null);
  const bedtimeMs = Date.parse(night.bedtime);
  const wakeMs = Date.parse(night.wake_time);
  const formatClock = useCallback(
    (ms: number) =>
      formatClockTime(
        new Date(ms).toISOString(),
        preferences?.time_format,
        zone
      ),
    [preferences?.time_format, zone]
  );
  if (!(wakeMs > bedtimeMs)) return null;

  const { series } = night;
  const charts: {
    key: keyof SleepNightResponse['series'];
    title: string;
    unit?: string;
    tone?: 'accent' | 'danger';
    format?: Intl.NumberFormatOptions;
  }[] = [
    {
      key: 'heart_rate',
      title: t('sleep.night.heartRate', { defaultValue: 'Heart rate' }),
      unit: t('sleep.bpmUnit', { defaultValue: 'bpm' }),
      tone: 'danger',
    },
    {
      key: 'hrv',
      title: t('sleep.overnightHrv', { defaultValue: 'Overnight HRV' }),
      unit: t('sleep.msUnit', { defaultValue: 'ms' }),
    },
    {
      key: 'stress',
      title: t('sleep.night.stress', { defaultValue: 'Stress' }),
    },
    {
      key: 'body_battery',
      title: t('sleep.night.bodyBattery', { defaultValue: 'Body Battery' }),
    },
    {
      key: 'respiration',
      title: t('sleep.night.breathingRate', { defaultValue: 'Breathing rate' }),
      unit: t('sleep.night.breathsUnit', { defaultValue: 'brpm' }),
      format: { maximumFractionDigits: 1 },
    },
    {
      key: 'spo2',
      title: t('sleep.night.spo2', { defaultValue: 'SpO2' }),
      unit: t('sleep.percentUnit', { defaultValue: '%' }),
    },
    {
      key: 'movement',
      title: t('sleep.night.movement', { defaultValue: 'Movement' }),
      format: { maximumFractionDigits: 1 },
    },
  ];
  const shown = charts.filter((c) =>
    series[c.key].some((p) => typeof p.v === 'number')
  );
  if (shown.length === 0) return null;

  return (
    <View
      testID="sleep-night-charts"
      className="bg-surface rounded-xl p-4 mb-3 shadow-sm"
    >
      <Text className="text-base font-semibold text-text-primary">
        {t('sleep.night.overnight', { defaultValue: 'Overnight' })}
      </Text>
      <Text className="text-xs text-text-muted mb-2">
        {t('sleep.night.holdHint', {
          defaultValue:
            'Press and hold a chart to read every chart at that time',
        })}
      </Text>
      {shown.map((chart) => (
        <SleepNightSeriesChart
          key={chart.key}
          testID={`sleep-night-chart-${chart.key}`}
          title={chart.title}
          points={series[chart.key]}
          bedtimeMs={bedtimeMs}
          wakeMs={wakeMs}
          unit={chart.unit}
          format={chart.format}
          tone={chart.tone}
          selectedMs={selectedMs}
          onSelectMs={setSelectedMs}
          formatClock={formatClock}
        />
      ))}
    </View>
  );
};

interface SectionProps {
  entryId: string;
  entryDate: string;
  zone: RecordZone | null;
  isMainSleep: boolean;
  /** False when the biometrics card already shows a skin temperature. */
  showSkinTemperature: boolean;
  temperatureUnit: TemperatureUnit;
  timeAsleepSeconds?: number | null;
}

/**
 * What the device reported about the night beyond its totals: score
 * breakdown, sleep need, naps, breathing and the overnight charts. Shows
 * nothing for a night without them, and nothing on a failed load: it adds
 * to the screen, it is not its content.
 */
const SleepNightSection: React.FC<SectionProps> = ({
  entryId,
  entryDate,
  zone,
  isMainSleep,
  showSkinTemperature,
  temperatureUnit,
  timeAsleepSeconds,
}) => {
  const { night } = useSleepNight(entryId);
  const { data: fitness } = useFitnessFatigue(isMainSleep);
  if (!night) return null;

  // The night is filed on the day it ended; its training is the day before.
  const dayBefore = addDays(entryDate, -1);
  const trainingLoad = isMainSleep
    ? fitness?.fitnessFatigue.points.find((p) => p.day === dayBefore)?.load
    : undefined;

  return (
    <>
      {night.details ? (
        <SleepNightDetailsCard
          details={night.details}
          timeAsleepSeconds={timeAsleepSeconds}
          showSkinTemperature={showSkinTemperature}
          temperatureUnit={temperatureUnit}
          trainingLoad={trainingLoad}
        />
      ) : null}
      <SleepNightCharts night={night} zone={zone} />
    </>
  );
};

export default SleepNightSection;
