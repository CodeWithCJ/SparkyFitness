import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigation } from '@react-navigation/native';
import { addDays } from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { Text, useWindowDimensions, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import { measurementsRangeQueryKey } from '../../../../hooks/queryKeys';
import { useLatestMeasurementsOnOrBefore } from '../../../../hooks/useMeasurements';
import { usePreferences } from '../../../../hooks/usePreferences';
import { useRefetchOnFocus } from '../../../../hooks/useRefetchOnFocus';
import { useAppLocale } from '../../../../localization';
import { fetchMeasurementsRange } from '../../../../services/api/measurementsApi';
import { formatShortDate } from '../../../../utils/dateUtils';
import {
  formatWeightDisplay,
  weightFromKg,
} from '../../../../utils/unitConversions';
import { additionLabels } from '../additionLabels';
import {
  AdditionCard,
  type ViewStatus,
  Caption,
  CardAction,
  CardStatus,
  Headline,
  number,
  Panel,
  Trend,
  useCardLayout,
} from '../AdditionCard';
import type {
  DashboardCardProps,
  DashboardSampleProps,
  DashboardNavigation,
} from '../defineDashboardCard';
import { title, type Settings } from './index';

const fields = {
  bodyFat: 'body_fat_percentage',
  weight: 'weight',
  muscleMass: 'muscle_mass_kg',
  bodyWater: 'body_water_percentage',
} as const;

export default function BodyCompositionCard({
  date,
  settings,
  size,
  onPress,
  isConnected,
}: DashboardCardProps<Settings>) {
  const navigation = useNavigation<DashboardNavigation>();
  const { tall } = useCardLayout(size);
  const { preferences } = usePreferences({ enabled: isConnected });
  const weightUnit = preferences?.default_weight_unit ?? 'kg';
  const count = Number(settings.days);
  const start = addDays(date, -(count - 1));
  const query = useQuery({
    queryKey: measurementsRangeQueryKey(start, date),
    queryFn: () => fetchMeasurementsRange(start, date),
  });
  useRefetchOnFocus(query.refetch, isConnected);
  const days = Array.from({ length: count }, (_, index) =>
    addDays(start, index)
  );
  const rows = new Map<string, NonNullable<typeof query.data>>();
  for (const row of query.data ?? []) {
    const existing = rows.get(row.entry_date);
    if (existing) existing.push(row);
    else rows.set(row.entry_date, [row]);
  }
  const reading = (day: string, metric: Settings['pinned']) =>
    rows.get(day)?.find((row) => {
      const value = row[fields[metric]];
      return value != null && Number.isFinite(value) && value > 0;
    })?.[fields[metric]] ?? null;
  const latestInWindow = (metric: Settings['pinned']) => {
    for (let index = days.length - 1; index >= 0; index--) {
      const day = days[index]!;
      const value = reading(day, metric);
      if (value != null) return { value, day };
    }
    return null;
  };
  // The trend window is a display choice. A latest reading can predate it.
  // Check for earlier readings before loading the older date range.
  const needed = [
    settings.pinned,
    ...(tall && settings.otherMetrics ? metrics : []),
  ].filter((metric) => latestInWindow(metric) == null);
  const previous = addDays(start, -1);
  const olderFields = useLatestMeasurementsOnOrBefore({
    date: previous,
    enabled: query.isSuccess && needed.length > 0,
  });
  const olderStart = '1900-01-01';
  const older = useQuery({
    queryKey: measurementsRangeQueryKey(olderStart, previous),
    queryFn: () => fetchMeasurementsRange(olderStart, previous),
    enabled:
      previous >= olderStart &&
      needed.some(
        (metric) => (olderFields.latestMeasurements?.[fields[metric]] ?? 0) > 0
      ),
    select: (readings) =>
      Object.fromEntries(
        metrics.flatMap((metric) => {
          const row = readings.find(
            (reading) => (reading[fields[metric]] ?? 0) > 0
          );
          const value = row?.[fields[metric]];
          return row && value != null
            ? [[metric, { value, day: row.entry_date }]]
            : [];
        })
      ),
  });
  const latest = (metric: Settings['pinned']) =>
    latestInWindow(metric) ?? older.data?.[metric] ?? null;
  return (
    <CompositionView
      {...{
        settings,
        size,
        onPress,
        isConnected,
        days,
        reading,
        latest,
        weightUnit,
      }}
      loading={query.isLoading || olderFields.isLoading || older.isLoading}
      error={query.isError || olderFields.isError || older.isError}
      onLog={() => navigation.navigate('MeasurementsAdd', { date })}
    />
  );
}

type Metric = Settings['pinned'];
const metrics = ['bodyFat', 'weight', 'muscleMass', 'bodyWater'] as const;

export function Sample({
  date,
  settings,
  size,
}: DashboardSampleProps<Settings>) {
  const count = Number(settings.days);
  const days = Array.from({ length: count }, (_, index) =>
    addDays(date, index - count + 1)
  );
  const baseline = {
    bodyFat: 23.8,
    weight: 74.2,
    muscleMass: 32.1,
    bodyWater: 54.8,
  };
  const change = {
    bodyFat: -1.6,
    weight: -2.1,
    muscleMass: 0.6,
    bodyWater: 1.2,
  };
  const reading = (day: string, metric: Metric) => {
    const index = days.indexOf(day);
    const fraction = index / (count - 1);
    const range = count === 7 ? 0.2 : count === 30 ? 0.55 : 1;
    return (
      baseline[metric] +
      change[metric] * fraction * range +
      Math.sin(fraction * 12) * 0.19
    );
  };
  const latest = (metric: Metric) => ({
    day: date,
    value: reading(date, metric),
  });
  return (
    <CompositionView
      {...{ settings, size, days, reading, latest }}
      weightUnit="kg"
      isConnected
    />
  );
}

function CompositionView({
  settings,
  size,
  onPress,
  isConnected,
  days,
  reading,
  latest,
  weightUnit,
  loading,
  error,
  onLog,
}: Omit<DashboardSampleProps<Settings>, 'date'> &
  ViewStatus & {
    days: string[];
    reading: (day: string, metric: Metric) => number | null;
    latest: (metric: Metric) => { day: string; value: number } | null;
    weightUnit: Parameters<typeof formatWeightDisplay>[1];
    onLog?: () => void;
  }) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const { wide, tall } = useCardLayout(size);
  const { fontScale } = useWindowDimensions();
  const [contentWidth, setContentWidth] = useState(0);
  const showSideBySide =
    wide && (contentWidth === 0 || contentWidth / fontScale >= 250);
  const chartWeightUnit = weightUnit === 'st_lbs' ? 'lbs' : weightUnit;
  const [fat, weight, muscle, water] = useCSSVariable([
    '--color-cat-violet',
    '--color-cat-blue',
    '--color-cat-green',
    '--color-hydration',
  ]) as string[];
  const colors = { bodyFat: fat, weight, muscleMass: muscle, bodyWater: water };
  const plots = {
    bodyFat: settings.plotBodyFat,
    weight: settings.plotWeight,
    muscleMass: settings.plotMuscleMass,
    bodyWater: settings.plotBodyWater,
  };
  const active = metrics.filter(
    (metric) => metric === settings.pinned || plots[metric]
  );
  const mixed = active.length > 1;
  const mass = (metric: Settings['pinned']) =>
    metric === 'weight' || metric === 'muscleMass';
  const display = (metric: Settings['pinned'], value: number) =>
    mass(metric)
      ? formatWeightDisplay(value, weightUnit)
      : t('dashboardAdditions.percent', {
          value: number(value, 1),
          defaultValue: '{{value}}%',
        });
  const pinned = settings.pinned;
  const entry = latest(pinned);
  const first = days
    .map((day) => reading(day, pinned))
    .find((value) => value != null);
  const delta = entry && first != null ? entry.value - first : null;
  const series = active.map((metric) => {
    const values = days.map((day) => reading(day, metric));
    const baseline = values.find((value) => value != null && value !== 0);
    return {
      color: colors[metric],
      values: values.map((value) =>
        value == null
          ? null
          : mixed
            ? baseline
              ? (value / baseline - 1) * 100
              : null
            : mass(metric)
              ? weightFromKg(value, chartWeightUnit)
              : value
      ),
    };
  });
  return (
    <AdditionCard
      title={title(t)}
      showTitle={settings.showTitle}
      size={size}
      tone="cat-violet"
      onPress={entry ? onPress : undefined}
    >
      {!entry ? (
        <CardStatus
          label={t('dashboardAdditions.noMeasurement', {
            metric: additionLabels[pinned](t),
            defaultValue: 'No {{metric}} reading',
          })}
          loading={loading}
          error={error}
          connected={isConnected}
        >
          <CardAction
            label={t('dashboardAdditions.logMeasurement', {
              defaultValue: 'Log measurement',
            })}
            onPress={onLog}
          />
        </CardStatus>
      ) : (
        <>
          <View
            className={showSideBySide ? 'flex-row items-center gap-3' : 'gap-1'}
            onLayout={({ nativeEvent }) =>
              setContentWidth(nativeEvent.layout.width)
            }
          >
            <View className={showSideBySide ? 'flex-1' : undefined}>
              <Caption>
                {additionLabels[pinned](t)} ·{' '}
                {formatShortDate(entry.day, locale)}
              </Caption>
              <Headline color={colors[pinned]}>
                {display(pinned, entry.value)}
              </Headline>
              {(wide || tall) && delta != null && (
                <Caption>
                  {delta > 0 ? '+' : ''}
                  {mass(pinned)
                    ? `${number(weightFromKg(delta, chartWeightUnit), 1)} ${chartWeightUnit}`
                    : t('dashboardAdditions.percentagePoints', {
                        value: number(delta, 1),
                        defaultValue: '{{value}} percentage points',
                      })}
                </Caption>
              )}
            </View>
            <View className={showSideBySide ? 'flex-1' : undefined}>
              <Trend
                series={series}
                height={tall ? 53 : 36}
                label={active
                  .map((metric) => additionLabels[metric](t))
                  .join(', ')}
              />
              {mixed && (
                <Caption>
                  {t('dashboardAdditions.percentChange', {
                    defaultValue: '% change from first reading',
                  })}
                </Caption>
              )}
              {mixed && (
                <Caption>
                  {active.map((metric) => (
                    <Text key={metric} style={{ color: colors[metric] }}>
                      ● {additionLabels[metric](t)}
                      {'  '}
                    </Text>
                  ))}
                </Caption>
              )}
            </View>
          </View>
          {tall && settings.otherMetrics && (
            <Panel>
              {metrics
                .filter((metric) => metric !== pinned)
                .map((metric) => {
                  const value = latest(metric);
                  return (
                    <Caption key={metric}>
                      {additionLabels[metric](t)} ·{' '}
                      {value
                        ? `${display(metric, value.value)} · ${formatShortDate(value.day, locale)}`
                        : '—'}
                    </Caption>
                  );
                })}
            </Panel>
          )}
        </>
      )}
    </AdditionCard>
  );
}
