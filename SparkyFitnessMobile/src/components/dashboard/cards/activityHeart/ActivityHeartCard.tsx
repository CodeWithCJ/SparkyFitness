import { useQueries, useQuery } from '@tanstack/react-query';
import { addDays } from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import { useCSSVariable } from 'uniwind';
import { useDailySummary } from '../../../../hooks/useDailySummary';
import { useEnergyUnit } from '../../../../hooks/useEnergyUnit';
import { useMeasurements } from '../../../../hooks/useMeasurements';
import {
  dailySummaryQueryKey,
  measurementsRangeQueryKey,
} from '../../../../hooks/queryKeys';
import { fetchMeasurementsRange } from '../../../../services/api/measurementsApi';
import {
  buildDailySummary,
  loadDailySummaryRawData,
} from '../../../../services/dailySummaryService';
import {
  energyUnitLabel,
  formatEnergyNumber,
} from '../../../../utils/energyUnit';
import { additionLabels } from '../additionLabels';
import {
  AdditionCard,
  type ViewStatus,
  Caption,
  CardStatus,
  Headline,
  Panel,
  Trend,
  number,
  useCardLayout,
} from '../AdditionCard';
import type {
  DashboardCardProps,
  DashboardSampleProps,
} from '../defineDashboardCard';
import { title, type Settings } from './index';

const heart =
  'M55 23 C38 2 7 14 7 39 C7 60 34 80 55 99 C76 80 103 60 103 39 C103 14 72 2 55 23 Z';
const perimeter = 293;
const keys = ['steps', 'exerciseMinutes', 'exerciseCalories'] as const;

export default function ActivityHeartCard({
  date,
  settings,
  size,
  onPress,
  isConnected,
}: DashboardCardProps<Settings>) {
  const { tall } = useCardLayout(size);
  const energy = useEnergyUnit();
  const { summary, isLoading, isError } = useDailySummary({
    date,
    enabled: keys.some((key) => settings[key]),
  });
  const checkIn = useMeasurements({ date, enabled: settings.steps });
  const showHistory = settings.history && tall;
  const days = Array.from({ length: 7 }, (_, index) =>
    addDays(date, index - 6)
  );
  const stepHistory = useQuery({
    queryKey: measurementsRangeQueryKey(days[0]!, date),
    queryFn: () => fetchMeasurementsRange(days[0]!, date),
    enabled: showHistory && settings.steps,
  });
  const exerciseHistory = useQueries({
    queries:
      showHistory && (settings.exerciseMinutes || settings.exerciseCalories)
        ? days.map((day) => ({
            queryKey: dailySummaryQueryKey(day),
            queryFn: () => loadDailySummaryRawData(day),
            select: (
              data: Awaited<ReturnType<typeof loadDailySummaryRawData>>
            ) => buildDailySummary(day, data),
            staleTime: 60_000,
          }))
        : [],
  });
  const visible = [
    settings.outer,
    ...keys.filter((key) => key !== settings.outer),
  ].filter((key) => settings[key]);
  const primary = visible[0];
  const history = primary
    ? days.map((day, index) => {
        if (primary === 'steps')
          return (
            stepHistory.data?.find(
              (row) => row.entry_date === day && row.steps != null
            )?.steps ?? null
          );
        const value = exerciseHistory[index]?.data;
        if (!value?.exerciseEntries.length) return null;
        return primary === 'exerciseMinutes'
          ? value.exerciseMinutes
          : value.otherExerciseCalories;
      })
    : [];
  return (
    <ActivityHeartView
      {...{ settings, size, onPress, isConnected, history, energy }}
      values={{
        steps: checkIn.measurements?.steps ?? null,
        exerciseMinutes: summary?.exerciseMinutes ?? null,
        exerciseCalories: summary?.otherExerciseCalories ?? null,
      }}
      goals={{
        steps: summary?.stepsGoal,
        exerciseMinutes: summary?.exerciseMinutesGoal,
        exerciseCalories: summary?.exerciseCaloriesGoal,
      }}
      hasData={!!(summary || checkIn.measurements)}
      loading={isLoading || checkIn.isLoading}
      error={isError || checkIn.isError}
    />
  );
}

type Metric = (typeof keys)[number];

export function Sample({ settings, size }: DashboardSampleProps<Settings>) {
  const values = { steps: 7842, exerciseMinutes: 38, exerciseCalories: 426 };
  const goals = { steps: 10000, exerciseMinutes: 45, exerciseCalories: 600 };
  const primary = [settings.outer, ...keys].find((key) => settings[key]);
  const history = primary
    ? [0.62, 0.81, null, 0.72, 0.92, 0.84, 1].map((part) =>
        part == null ? null : Math.round(values[primary] * part)
      )
    : [];
  return (
    <ActivityHeartView
      {...{ settings, size, values, goals, history }}
      energy="kcal"
      hasData
      isConnected
    />
  );
}

function ActivityHeartView({
  settings,
  size,
  onPress,
  isConnected,
  values,
  goals,
  history,
  hasData,
  loading,
  error,
  energy,
}: Omit<DashboardSampleProps<Settings>, 'date'> &
  ViewStatus & {
    values: Record<Metric, number | null>;
    goals: Record<Metric, number | null | undefined>;
    history: (number | null)[];
    hasData: boolean;
    energy: ReturnType<typeof useEnergyUnit>;
  }) {
  const { t } = useTranslation();
  const { wide, tall } = useCardLayout(size);
  const [stepsColor, minutesColor, calorieColor, track] = useCSSVariable([
    '--color-accent-primary',
    '--color-exercise',
    '--color-active-energy',
    '--color-progress-track',
  ]) as string[];
  const visible = [
    settings.outer,
    ...keys.filter((key) => key !== settings.outer),
  ].filter((key) => settings[key]);
  const primary = visible[0];
  const metrics = {
    steps: {
      value: values.steps,
      goal: goals.steps,
      color: stepsColor,
      format: number,
    },
    exerciseMinutes: {
      value: values.exerciseMinutes,
      goal: goals.exerciseMinutes,
      color: minutesColor,
      format: (value: number) =>
        t('dashboardAdditions.minutesValue', {
          value: number(value),
          defaultValue: '{{value}} min',
        }),
    },
    exerciseCalories: {
      value: values.exerciseCalories,
      goal: goals.exerciseCalories,
      color: calorieColor,
      format: (value: number) =>
        `${formatEnergyNumber(value, energy)} ${energyUnitLabel(energy, t)}`,
    },
  };
  const legend = (wide ? visible : tall ? visible.slice(1) : []).map((key) => {
    const metric = metrics[key];
    return (
      <Caption key={key}>
        <Text style={{ color: metric.color }}>● </Text>
        {additionLabels[key](t)}{' '}
        {metric.value == null ? '—' : metric.format(metric.value)}
        {metric.goal ? ` / ${metric.format(metric.goal)}` : ''}
      </Caption>
    );
  });
  return (
    <AdditionCard
      {...{ size, onPress }}
      title={title(t)}
      showTitle={settings.showTitle}
      tone="exercise"
    >
      {!primary || !hasData ? (
        <CardStatus
          label={t('dashboardAdditions.noActivityMetrics', {
            defaultValue: 'No activity metrics to show',
          })}
          loading={loading}
          error={error}
          connected={isConnected}
        />
      ) : (
        <>
          <View
            className={wide ? 'flex-row items-center gap-2' : 'items-center'}
          >
            <Svg
              width={wide ? 94 : 110}
              height={wide ? 94 : 110}
              viewBox="0 0 110 110"
              accessible={false}
            >
              {visible.map((key, index) => {
                const { value, goal, color } = metrics[key];
                const factor = 1 - index * 0.235;
                const inset = 55 * (1 - factor);
                const ratio =
                  value != null && goal
                    ? Math.min(1, Math.max(0, value / goal))
                    : 0;
                return (
                  <G
                    key={key}
                    transform={`translate(${inset} ${inset}) scale(${factor})`}
                    strokeWidth={8 / factor}
                    strokeLinecap="round"
                    fill="none"
                  >
                    <Path d={heart} stroke={track} />
                    {ratio > 0 && (
                      <Path
                        d={heart}
                        stroke={color}
                        strokeDasharray={
                          ratio >= 1
                            ? undefined
                            : [perimeter * ratio, perimeter]
                        }
                      />
                    )}
                  </G>
                );
              })}
            </Svg>
            {wide ? (
              <View className="flex-1 gap-1">{legend}</View>
            ) : (
              <>
                <Headline compact color={metrics[primary].color}>
                  {metrics[primary].value == null
                    ? '—'
                    : metrics[primary].format(metrics[primary].value)}
                </Headline>
                <Caption>{additionLabels[primary](t)}</Caption>
                {legend}
              </>
            )}
          </View>
          {settings.history &&
            tall &&
            history.some((value) => value != null) && (
              <Panel>
                <Caption>
                  {t('dashboardAdditions.lastSeven', {
                    defaultValue: 'Last 7 days',
                  })}{' '}
                  · {additionLabels[primary](t)}
                </Caption>
                <Trend
                  series={[{ values: history, color: metrics[primary].color }]}
                  label={additionLabels[primary](t)}
                />
              </Panel>
            )}
        </>
      )}
    </AdditionCard>
  );
}
