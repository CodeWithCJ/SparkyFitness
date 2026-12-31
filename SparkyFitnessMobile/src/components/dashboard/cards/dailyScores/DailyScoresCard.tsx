import { addDays } from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import ProgressRing from '../../../ProgressRing';
import { useDailyScores } from '../../../../hooks/useDailyScores';
import { useDailyScoresRange } from '../../../../hooks/useDailyScoresRange';
import { useMorningRecovery } from '../../../../hooks/useMorningRecovery';
import { useAppLocale } from '../../../../localization';
import {
  DAILY_SCORE_COLOR_VARS,
  morningRecoveryScore,
  morningRecoverySubLabel,
  recoverySubLabel,
  recoveryTitle,
  shouldShowWeeklyRecovery,
  sleepAssessment,
  strainSubLabel,
} from '../../../../utils/dailyScoreCopy';
import { formatShortDate } from '../../../../utils/dateUtils';
import {
  AdditionCard,
  type ViewStatus,
  Caption,
  CardStatus,
  Headline,
  number,
  Panel,
  Trend,
  useCardLayout,
} from '../AdditionCard';
import { additionLabels } from '../additionLabels';
import type {
  DashboardCardProps,
  DashboardSampleProps,
} from '../defineDashboardCard';
import DailyScoresDashboardCard from './DailyScoresDashboardCard';
import { isDailyScoresOverviewSize, title, type Settings } from './index';

export default function DailyScoresCard(props: DashboardCardProps<Settings>) {
  return isDailyScoresOverviewSize(props.size) ? (
    <DailyScoresDashboardCard {...props} />
  ) : (
    <DailyScoresGridCard {...props} />
  );
}

function DailyScoresGridCard({
  date,
  settings,
  size,
  onPress,
  isConnected,
}: DashboardCardProps<Settings>) {
  const { t } = useTranslation();
  const { tall, wide } = useCardLayout(size);
  const { scores, isLoading, isError } = useDailyScores(date, isConnected);
  const days = Number(settings.days);
  const range = useDailyScoresRange(date, days, tall && isConnected);
  const showRecovery = wide || settings.primary === 'recovery';
  const morning = useMorningRecovery(date, 7, showRecovery && isConnected);
  const morningDay =
    morning.isFuture || morning.isUnsupported
      ? undefined
      : morning.rows?.find((row) => row.date === date);
  const weekly = shouldShowWeeklyRecovery(
    scores?.recovery.score ?? null,
    morningDay,
    { ...morning, isError: morning.isError || !isConnected }
  );
  const recovery = weekly
    ? (scores?.recovery.score ?? null)
    : morningRecoveryScore(morningDay);
  const values =
    scores || recovery !== null
      ? {
          recovery: { score: recovery },
          strain: { score: scores?.strain.score ?? null },
          sleep: { score: scores?.sleep.score ?? null },
        }
      : undefined;
  const reasons = {
    recovery:
      weekly && scores
        ? recoverySubLabel(t, scores.recovery)
        : morningRecoverySubLabel(t, morningDay, morning),
    strain: scores ? strainSubLabel(t, scores.strain) : '',
    sleep: scores ? sleepAssessment(t, scores.sleep.score) : '',
  };
  return (
    <ScoresView
      {...{
        date,
        settings,
        size,
        onPress,
        isConnected,
        range,
        reasons,
      }}
      scores={values}
      recoveryLabel={recoveryTitle(t, weekly)}
      loading={isLoading || (showRecovery && morning.isLoading)}
      error={isError}
    />
  );
}

export function Sample({
  date,
  settings,
  size,
}: DashboardSampleProps<Settings>) {
  const scores = {
    recovery: { score: 82 },
    strain: { score: 64 },
    sleep: { score: 88 },
  };
  const days = Number(settings.days);
  const range = {
    days: Array.from({ length: days }, (_, index) => {
      const offset = index - days + 1;
      const change = Math.round(Math.sin(offset * 1.2) * 11);
      return {
        date: addDays(date, offset),
        recovery: { score: 82 + change },
        strain: { score: 64 - change },
        sleep: { score: 88 + change },
      };
    }),
  };
  return (
    <ScoresView {...{ date, settings, size, scores, range }} isConnected />
  );
}

type ScoreValues = Record<Settings['primary'], { score: number | null }>;
function ScoresView({
  date,
  settings,
  size,
  onPress,
  isConnected,
  scores,
  range,
  loading,
  error,
  reasons,
  recoveryLabel,
}: DashboardSampleProps<Settings> &
  ViewStatus & {
    scores?: ScoreValues;
    range: {
      days?: (ScoreValues & { date: string })[];
      isLoading?: boolean;
      isError?: boolean;
    };
    reasons?: Record<Settings['primary'], string>;
    recoveryLabel?: string;
  }) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const { wide, tall } = useCardLayout(size);
  const [recovery, strain, sleep, track] = useCSSVariable([
    DAILY_SCORE_COLOR_VARS.recovery,
    DAILY_SCORE_COLOR_VARS.strain,
    DAILY_SCORE_COLOR_VARS.sleep,
    '--color-progress-track',
  ]) as string[];
  const colors = { recovery, strain, sleep };
  const days = Number(settings.days);
  const start = addDays(date, -(days - 1));
  const byDay = new Map(range.days?.map((row) => [row.date, row]));
  const primary = settings.primary;
  const waitingForScores = !scores && loading && !error && isConnected;
  const trend = Array.from(
    { length: days },
    (_, index) => byDay.get(addDays(start, index))?.[primary].score ?? null
  );
  const trendLabel =
    primary === 'recovery'
      ? recoveryTitle(t, true)
      : additionLabels[primary](t);
  const all = ['recovery', 'strain', 'sleep'] as const;
  const visible = wide ? all : [primary];
  return (
    <AdditionCard
      title={title(t)}
      showTitle={settings.showTitle}
      size={size}
      onPress={onPress}
      tone="cat-green"
    >
      {!scores && !waitingForScores ? (
        <CardStatus
          label={t('dashboardAdditions.noScores', {
            defaultValue: 'No scores yet',
          })}
          loading={loading}
          error={error || !isConnected}
          connected={isConnected}
        />
      ) : (
        <>
          <View
            accessible={waitingForScores}
            accessibilityLabel={
              waitingForScores
                ? t('common.loading', { defaultValue: 'Loading...' })
                : undefined
            }
            accessibilityState={waitingForScores ? { busy: true } : undefined}
            className={
              wide ? 'flex-row gap-1' : 'items-center justify-center flex-1'
            }
          >
            {visible.map((key) => {
              const value = scores?.[key].score;
              const diameter = wide ? 51 : 75;
              return (
                <View
                  key={key}
                  className={
                    wide
                      ? 'flex-1 items-center rounded-lg bg-surface/65 py-2 gap-1'
                      : 'items-center gap-1'
                  }
                >
                  <View className="items-center justify-center">
                    <ProgressRing
                      progress={value == null ? 0 : value / 100}
                      backgroundColor={track}
                      color={colors[key]}
                      size={diameter}
                      strokeWidth={6}
                    />
                    {!waitingForScores && (
                      <View className="absolute">
                        <Headline compact={wide}>
                          {value == null ? '—' : number(value)}
                        </Headline>
                      </View>
                    )}
                  </View>
                  <Caption>
                    {key === 'recovery' && recoveryLabel
                      ? recoveryLabel
                      : additionLabels[key](t)}
                  </Caption>
                  {!waitingForScores && value == null && (
                    <Caption>{reasons?.[key]}</Caption>
                  )}
                </View>
              );
            })}
          </View>
          {tall && (
            <Panel>
              <Caption>
                {t('dashboardAdditions.scoreTrend', {
                  score: trendLabel,
                  defaultValue: '{{score}} trend',
                })}
              </Caption>
              {trend.some((point) => point != null) ? (
                <Trend
                  label={trendLabel}
                  height={58}
                  series={[{ color: colors[primary], values: trend }]}
                />
              ) : (
                <CardStatus
                  label={t('dashboardAdditions.noTrend', {
                    defaultValue: 'No scores in this period',
                  })}
                  loading={range.isLoading}
                  error={range.isError || !isConnected}
                  connected={isConnected}
                />
              )}
              <Caption>
                {formatShortDate(start, locale)} –{' '}
                {formatShortDate(date, locale)}
              </Caption>
            </Panel>
          )}
        </>
      )}
    </AdditionCard>
  );
}
