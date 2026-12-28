import {
  addDays,
  LOAD_SPORT_GROUPS,
  type TrainingCalendarResponse,
  weekStartOf,
  weeklyTotals,
} from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useTrainingCalendar } from '../../../../hooks/useTrainingCalendar';
import { useTrainingCalendarColors } from '../../../../hooks/useTrainingCalendarColors';
import { useAppLocale } from '../../../../localization';
import { formatShortDate } from '../../../../utils/dateUtils';
import { weekSummary } from '../../../../utils/trainingCalendar';
import { sportLoadLabel } from '../../../../utils/trainingCalendarLabels';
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
import { additionLabels } from '../additionLabels';
import { useTrainingFirstDay } from '../cardTraining';
import type {
  DashboardCardProps,
  DashboardSampleProps,
} from '../defineDashboardCard';
import { sampleTraining } from '../sampleTraining';
import { title, type Settings } from './index';

export default function WeeklyTrainingCard({
  date,
  settings,
  size,
  onPress,
  isConnected,
}: DashboardCardProps<Settings>) {
  const first = useTrainingFirstDay(isConnected);
  const selected = weekStartOf(date, first);
  const start = addDays(selected, -(Number(settings.weeks) - 1) * 7);
  const end = addDays(selected, 6);
  const { data, isLoading, isError } = useTrainingCalendar(
    start,
    end,
    isConnected
  );
  return (
    <WeeklyTrainingView
      {...{ date, settings, size, onPress, isConnected, first, data }}
      loading={isLoading}
      error={isError}
    />
  );
}

export function Sample({
  date,
  settings,
  size,
}: DashboardSampleProps<Settings>) {
  const first = 1;
  const selected = weekStartOf(date, first);
  const start = addDays(selected, -(Number(settings.weeks) - 1) * 7);
  const end = addDays(selected, 6);
  const events = sampleTraining(start, end);
  const data = {
    ...events,
    today: date,
    weeks: weeklyTotals(events.planned, events.completed, start, end, first),
  };
  return (
    <WeeklyTrainingView
      {...{ date, settings, size, first, data }}
      isConnected
    />
  );
}

function WeeklyTrainingView({
  date,
  settings,
  size,
  onPress,
  isConnected,
  first,
  data,
  loading,
  error,
}: DashboardSampleProps<Settings> &
  ViewStatus & {
    first: ReturnType<typeof useTrainingFirstDay>;
    data?: Pick<
      TrainingCalendarResponse,
      'planned' | 'completed' | 'today' | 'weeks'
    >;
  }) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const colors = useTrainingCalendarColors();
  const { wide, tall } = useCardLayout(size);
  const selected = weekStartOf(date, first);
  const start = addDays(selected, -(Number(settings.weeks) - 1) * 7);
  const end = addDays(selected, 6);
  const filtered = settings.sport !== 'all';
  const sports = LOAD_SPORT_GROUPS.filter(
    (sport) => !filtered || sport === settings.sport
  );
  const logged = (data?.completed ?? []).filter(
    (item) => !filtered || item.sport === settings.sport
  );
  const planned = (data?.planned ?? []).filter(
    (item) => !filtered || item.sport === settings.sport
  );
  const weeks = filtered
    ? weeklyTotals(planned, logged, start, end, first)
    : (data?.weeks ?? []);
  const selectedWeek = weeks.find((week) => week.start === selected);
  const summary = weekSummary(selectedWeek);
  const todayWeek = data ? weekStartOf(data.today, first) : null;
  const loggedThisWeek = logged.filter(
    (entry) => entry.day >= selected && entry.day <= end
  );
  const missingMinutes = loggedThisWeek.some((entry) => entry.minutes <= 0);
  const chart = weeks.map((week) => ({
    day: week.start,
    sports: sports.map((sport) => ({
      sport,
      value: logged.reduce(
        (total, entry) =>
          entry.sport === sport && weekStartOf(entry.day, first) === week.start
            ? total + (settings.chartBy === 'sessions' ? 1 : entry.minutes)
            : total,
        0
      ),
    })),
  }));
  const max = Math.max(
    1,
    ...chart.map((week) =>
      week.sports.reduce((sum, item) => sum + item.value, 0)
    )
  );
  const showChart = tall || wide;
  const unit = additionLabels[settings.chartBy](t);
  const extra = selectedWeek?.extraSessions ?? 0;
  return (
    <AdditionCard
      title={title(t)}
      showTitle={settings.showTitle}
      size={size}
      onPress={onPress}
      tone="sport-strength"
    >
      {!data || (!planned.length && !logged.length) ? (
        <CardStatus
          label={t('dashboardAdditions.noSessions', {
            defaultValue: 'No sessions',
          })}
          loading={loading}
          error={error || !isConnected}
          connected={isConnected}
        />
      ) : (
        <>
          <View className={wide ? 'flex-row items-center gap-2' : 'gap-1'}>
            <View className={wide ? 'flex-1' : undefined}>
              <Caption>
                {formatShortDate(selected, locale)} –{' '}
                {formatShortDate(end, locale)}
              </Caption>
              <Headline>
                {summary?.planned
                  ? `${number(summary.done)}/${number(summary.planned)}`
                  : number(summary?.done ?? 0)}
              </Headline>
              <Caption>
                {summary?.planned
                  ? t('dashboardAdditions.planProgress', {
                      defaultValue: 'Planned sessions done or partial',
                    })
                  : t('dashboardAdditions.loggedSessions', {
                      defaultValue: 'Logged sessions',
                    })}
              </Caption>
              {selected === todayWeek && (
                <Caption>
                  {t('dashboardAdditions.weekInProgress', {
                    defaultValue: 'Current week · in progress',
                  })}
                </Caption>
              )}
            </View>
            <View className={wide ? 'flex-1' : undefined}>
              <Headline compact>
                {t('dashboardAdditions.minutesValue', {
                  value: number(selectedWeek?.completedMinutes ?? 0),
                  defaultValue: '{{value}} min',
                })}
              </Headline>
              {missingMinutes && (
                <Caption>
                  {t('dashboardAdditions.missingDurations', {
                    defaultValue: 'Some durations unavailable',
                  })}
                </Caption>
              )}
              {summary?.planned ? (
                <Caption>
                  {t('dashboardAdditions.extraSessions', {
                    count: extra,
                    value: number(extra),
                    defaultValue: '{{value}} extra sessions',
                    defaultValue_one: '{{value}} extra session',
                    defaultValue_other: '{{value}} extra sessions',
                  })}
                </Caption>
              ) : null}
            </View>
          </View>
          {showChart && (
            <Panel>
              <Caption>{unit}</Caption>
              <View className="flex-row gap-1 items-end">
                {chart.map((week) => (
                  <View
                    key={week.day}
                    className="flex-1 items-center"
                    accessible
                    accessibilityLabel={`${formatShortDate(week.day, locale)}, ${week.sports.map(({ sport, value }) => `${sportLoadLabel(t, sport)} ${number(value)}`).join(', ')}`}
                  >
                    <View
                      className={
                        week.day === todayWeek
                          ? 'w-full justify-end rounded bg-accent-primary/10'
                          : 'w-full justify-end'
                      }
                      style={{ height: tall ? 54 : 26 }}
                    >
                      {week.sports
                        .filter(({ value }) => value > 0)
                        .map(({ sport, value }) => (
                          <View
                            key={sport}
                            style={{
                              backgroundColor: colors.sport[sport],
                              height: `${(100 * value) / max}%`,
                              minHeight: 1,
                            }}
                          />
                        ))}
                    </View>
                  </View>
                ))}
              </View>
              <Caption>
                {formatShortDate(start, locale)} –{' '}
                {formatShortDate(selected, locale)}
              </Caption>
              <Caption>
                {sports
                  .filter((sport) =>
                    logged.some((entry) => entry.sport === sport)
                  )
                  .map((sport) => sportLoadLabel(t, sport))
                  .join(' · ')}
              </Caption>
              {settings.chartBy === 'minutes' &&
                logged.some((entry) => entry.minutes <= 0) &&
                !missingMinutes && (
                  <Caption>
                    {t('dashboardAdditions.missingDurations', {
                      defaultValue: 'Some durations unavailable',
                    })}
                  </Caption>
                )}
            </Panel>
          )}
        </>
      )}
    </AdditionCard>
  );
}
