import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useCSSVariable } from 'uniwind';
import { useFitnessFatigue } from '../../../../hooks/useFitnessFatigue';
import { readinessGuidance } from '../../../../utils/readinessGuidance';
import {
  AdditionCard,
  type ViewStatus,
  Caption,
  CardStatus,
  Headline,
  number,
  Panel,
  useCardLayout,
} from '../AdditionCard';
import type {
  DashboardCardProps,
  DashboardSampleProps,
} from '../defineDashboardCard';
import { title, type Settings } from './index';

const faces = {
  high: {
    shape:
      'M12 41C12 23 25 12 43 13C62 14 74 28 72 46C70 63 59 74 41 74C23 74 12 62 12 41Z',
    eyes: 'M28 42q4-6 8 0m13 0q4-6 8 0M36 51q7 9 14 0',
  },
  moderate: {
    shape:
      'M14 37C14 21 25 14 39 15L56 17C68 19 74 27 73 42L71 53C69 66 59 72 45 71L29 69C17 67 11 58 13 46Z',
    eyes: 'M31 40v3m22-3v3M37 53h10',
  },
  low: {
    shape:
      'M10 48C10 35 18 27 29 24C39 21 45 25 52 25C63 26 74 34 74 47C74 61 63 68 43 68C23 68 10 61 10 48Z',
    eyes: 'M27 45q5 4 10 0m11 0q5 4 10 0M40 56a3 2 0 1 0 6 0a3 2 0 1 0-6 0',
  },
};

export default function TrainingReadinessCard({
  size,
  settings,
  isConnected,
  onPress,
}: DashboardCardProps<Settings>) {
  const { data, isLoading, isError } = useFitnessFatigue(isConnected);
  return (
    <ReadinessView
      {...{ size, settings, isConnected, onPress }}
      readiness={data?.readiness}
      form={data?.fitnessFatigue.today}
      loading={isLoading}
      error={isError}
    />
  );
}

export function Sample({ size, settings }: DashboardSampleProps<Settings>) {
  return (
    <ReadinessView
      {...{ size, settings }}
      isConnected
      readiness={{
        level: 'high',
        score: 84,
        vitals: {
          hrv: { current: 59, baseline: 52 },
          restingHeartRate: { current: 54, baseline: 58 },
        },
        sleep: { hours: 7.8, needHours: 8 },
      }}
      form={{ fitness: 39, fatigue: 33, form: 6 }}
    />
  );
}

type FitnessFatigue = NonNullable<ReturnType<typeof useFitnessFatigue>['data']>;
type Readiness = NonNullable<FitnessFatigue['readiness']>;
function ReadinessView({
  size,
  settings,
  isConnected,
  onPress,
  readiness,
  form,
  loading,
  error,
}: Omit<DashboardSampleProps<Settings>, 'date'> &
  ViewStatus & {
    readiness?: Pick<
      Readiness,
      'level' | 'score' | 'learning' | 'vitals' | 'sleep'
    >;
    form?: Pick<
      NonNullable<FitnessFatigue['fitnessFatigue']['today']>,
      'fitness' | 'fatigue' | 'form'
    > | null;
  }) {
  const { t } = useTranslation();
  const { wide, tall } = useCardLayout(size);
  const level = readiness?.level ?? 'noData';
  const [fill, eyes, high, moderate, low] = useCSSVariable([
    '--color-raised',
    '--color-text-primary',
    '--color-cat-teal',
    '--color-cat-violet',
    '--color-cat-orange',
  ]) as string[];
  const shades = { high, moderate, low, noData: undefined };
  const shade = shades[level];
  const face = level === 'noData' ? null : faces[level];
  const today = t('exerciseStatistics.recovery.today', {
    defaultValue: 'Today',
  });
  const guidance = readinessGuidance(t, level, !!readiness?.learning?.length);
  const hrv = readiness?.vitals?.hrv;
  const resting = readiness?.vitals?.restingHeartRate;
  const sleep = readiness?.sleep;
  const compared = (current: number, baseline: number, unit: string) =>
    `${number(current, 1)} / ${number(baseline, 1)} ${unit}`;
  return (
    <AdditionCard
      size={size}
      title={title(t)}
      showTitle={settings.showTitle}
      onPress={onPress}
      tone="icon-success"
    >
      {!readiness || !face || readiness.score == null ? (
        <CardStatus
          label={guidance}
          loading={loading}
          error={error || !isConnected}
          connected={isConnected}
        >
          <Caption>{today}</Caption>
        </CardStatus>
      ) : (
        <Panel>
          <View className="flex-row items-center gap-1">
            <Svg
              width={wide ? 68 : 48}
              height={wide ? 68 : 48}
              viewBox="0 0 86 86"
              accessible={false}
            >
              <Path d={face.shape} fill={shade} transform="translate(0 5)" />
              <Path d={face.shape} fill={fill} stroke={shade} strokeWidth={2} />
              <Path
                d={face.eyes}
                stroke={eyes}
                fill="none"
                strokeWidth={3}
                strokeLinecap="round"
              />
              <Path
                d="M75 10v12m-6-6h12M8 61v8m-4-4h8"
                stroke={shade}
                strokeWidth={2}
                strokeLinecap="round"
              />
            </Svg>
            <View className="flex-1">
              <Caption>{today}</Caption>
              <Headline>
                {number(readiness.score)}
                <Text className="text-xs text-text-secondary"> /100</Text>
              </Headline>
            </View>
          </View>
          <Caption>{guidance}</Caption>
        </Panel>
      )}
      {tall && settings.factors && (hrv || resting || sleep) && (
        <Panel>
          <Caption>
            {t('dashboardAdditions.readinessBaseline', {
              defaultValue: 'Recent signals / personal baseline',
            })}
          </Caption>
          {hrv && (
            <Caption>
              {t('exerciseStatistics.fitness.factor.hrv', {
                defaultValue: 'HRV',
              })}{' '}
              · {compared(hrv.current, hrv.baseline, 'ms')}
            </Caption>
          )}
          {resting && (
            <Caption>
              {t('exerciseStatistics.fitness.factor.restingHeartRate', {
                defaultValue: 'Resting heart rate',
              })}{' '}
              ·{' '}
              {compared(
                resting.current,
                resting.baseline,
                t('activeWorkout.exercise.heartRateUnit', {
                  defaultValue: 'bpm',
                })
              )}
            </Caption>
          )}
          {sleep && (
            <Caption>
              {t('dashboardAdditions.sleepNeed', {
                defaultValue: 'Sleep / sleep need',
              })}{' '}
              ·{' '}
              {compared(
                sleep.hours,
                sleep.needHours,
                t('time.hoursShort', { defaultValue: 'h' })
              )}
            </Caption>
          )}
        </Panel>
      )}
      {tall && settings.form && form && (
        <Panel>
          <View className="flex-row flex-wrap gap-2">
            <Caption>
              {t('exerciseStatistics.fitness.fitness', {
                defaultValue: 'Fitness',
              })}{' '}
              {number(form.fitness)}
            </Caption>
            <Caption>
              {t('exerciseStatistics.fitness.fatigue', {
                defaultValue: 'Fatigue',
              })}{' '}
              {number(form.fatigue)}
            </Caption>
            <Caption>
              {t('exerciseStatistics.fitness.formLabel', {
                defaultValue: 'Form',
              })}{' '}
              {number(form.form)}
            </Caption>
          </View>
        </Panel>
      )}
    </AdditionCard>
  );
}
