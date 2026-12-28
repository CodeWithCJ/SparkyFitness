import { useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import {
  LOAD_SPORT_GROUPS,
  type TrainingCalendarResponse,
} from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import DayMarks from '../../../trainingCalendar/DayMarks';
import Icon from '../../../Icon';
import { useTrainingCalendarColors } from '../../../../hooks/useTrainingCalendarColors';
import { useTrainingCalendar } from '../../../../hooks/useTrainingCalendar';
import { useAppLocale } from '../../../../localization';
import { getCalendarWeekdayShortNames } from '../../../../utils/calendarLocalization';
import { formatShortDate } from '../../../../utils/dateUtils';
import {
  dayMarks,
  SPORT_ICONS,
  itemsByDay,
  monthRange,
  weekDays,
} from '../../../../utils/trainingCalendar';
import {
  markA11yLabel,
  plannedItemLabel,
  plannedStatusLabel,
  sportLoadLabel,
} from '../../../../utils/trainingCalendarLabels';
import {
  AdditionCard,
  type ViewStatus,
  Caption,
  CardAction,
  CardStatus,
  number,
  Panel,
} from '../AdditionCard';
import { useTrainingFirstDay } from '../cardTraining';
import type {
  DashboardCardProps,
  DashboardSampleProps,
  DashboardSize,
  DashboardNavigation,
} from '../defineDashboardCard';
import { sampleTraining } from '../sampleTraining';
import { title, type Settings } from './index';

export default function TrainingCalendarCard(
  props: DashboardCardProps<Settings>
) {
  return <CalendarForDate key={props.date} {...props} />;
}

function CalendarForDate({
  date,
  settings,
  size,
  isConnected,
}: DashboardCardProps<Settings>) {
  const navigation = useNavigation<DashboardNavigation>();
  const first = useTrainingFirstDay(isConnected);
  const days = calendarDays(date, size, first);
  const query = useTrainingCalendar(
    days[0]!,
    days[days.length - 1]!,
    isConnected
  );
  return (
    <CalendarView
      {...{ date, settings, size, isConnected, first, days }}
      data={query.data}
      loading={query.isLoading}
      error={query.isError}
      onDay={(day) => navigation.navigate('TrainingCalendar', { date: day })}
    />
  );
}

function calendarDays(
  date: string,
  size: DashboardSize,
  first: ReturnType<typeof useTrainingFirstDay>
) {
  return size.columnSpan === 4 && size.rowSpan === 4
    ? monthRange(date.slice(0, 7), first).days
    : weekDays(date, first);
}

export function Sample({
  date,
  settings,
  size,
}: DashboardSampleProps<Settings>) {
  const first = 1;
  const days = calendarDays(date, size, first);
  const data = sampleTraining(days[0]!, days[days.length - 1]!);
  return (
    <CalendarView
      key={date}
      {...{ date, settings, size, first, days, data }}
      isConnected
    />
  );
}

function CalendarView({
  date,
  settings,
  size,
  isConnected,
  first,
  days,
  data,
  loading,
  error,
  onDay,
}: DashboardSampleProps<Settings> &
  ViewStatus & {
    first: ReturnType<typeof useTrainingFirstDay>;
    days: string[];
    data?: Pick<TrainingCalendarResponse, 'planned' | 'completed'>;
    onDay?: (day: string) => void;
  }) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const colors = useTrainingCalendarColors();
  const [picked, setPicked] = useState(date);
  const month = size.columnSpan === 4 && size.rowSpan === 4;
  const week = weekDays(date, first);
  const sport = (item: { sport: string }) =>
    settings.sport === 'all' || settings.sport === item.sport;
  const planned =
    settings.sessions === 'completed'
      ? []
      : (data?.planned.filter(sport) ?? []);
  const completed =
    settings.sessions === 'planned'
      ? []
      : (data?.completed.filter(sport) ?? []);
  const byDay = itemsByDay(data && { ...data, planned, completed });
  const empty = { planned: [], completed: [] };
  const details = byDay.get(picked) ?? empty;
  const open = onDay ? () => onDay(picked) : undefined;
  const [weekStart, , , , , , weekEnd] = weekDays(picked, first);
  const weeklyItems = settings.sessions === 'planned' ? planned : completed;
  const weekTotal = weeklyItems.filter(
    (item) => item.day >= weekStart! && item.day <= weekEnd!
  ).length;
  const weekdayNames = getCalendarWeekdayShortNames(locale);
  const rows = Array.from({ length: days.length / 7 }, (_, index) =>
    days.slice(index * 7, index * 7 + 7)
  );
  const legend = LOAD_SPORT_GROUPS.filter((group) =>
    [...planned, ...completed].some((item) => item.sport === group)
  );
  const emptyText = t('dashboardAdditions.noSessions', {
    defaultValue: 'No sessions',
  });
  return (
    <AdditionCard
      title={title(t)}
      showTitle={settings.showTitle}
      size={size}
      tone="sport-running"
    >
      {!data ? (
        <CardStatus
          label={emptyText}
          loading={loading}
          error={error || !isConnected}
          connected={isConnected}
        >
          <CardAction label={title(t)} onPress={open} />
        </CardStatus>
      ) : (
        <>
          <View className="flex-row justify-between flex-wrap gap-1">
            <Caption>
              {month
                ? new Intl.DateTimeFormat(locale, {
                    month: 'long',
                    year: 'numeric',
                  }).format(new Date(date + 'T12:00:00'))
                : `${formatShortDate(week[0]!, locale)} – ${formatShortDate(week[6]!, locale)}`}
            </Caption>
            {settings.weeklyTotal && (
              <Caption>
                {settings.sessions === 'planned'
                  ? t('dashboardAdditions.plannedCount', {
                      defaultValue: '{{value}} planned',
                      value: number(weekTotal),
                    })
                  : t('dashboardAdditions.completedCount', {
                      defaultValue: '{{value}} completed',
                      value: number(weekTotal),
                    })}
              </Caption>
            )}
          </View>
          <View className="flex-row">
            {week.map((day, i) => (
              <View key={day} className="flex-1 items-center">
                <Caption>{weekdayNames[(first + i) % 7]}</Caption>
              </View>
            ))}
          </View>
          {rows.map((row) => (
            <View key={row[0]} className="flex-row">
              {row.map((day) => {
                const marks = dayMarks(byDay.get(day) ?? empty);
                return (
                  <Pressable
                    key={day}
                    onPress={() => setPicked(day)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: day === picked }}
                    accessibilityLabel={[
                      formatShortDate(day, locale),
                      ...marks.map(({ sport, status }) =>
                        markA11yLabel(t, sport, status)
                      ),
                    ].join(', ')}
                    className={
                      day === picked
                        ? 'flex-1 items-center justify-center rounded-lg bg-accent-primary/20'
                        : 'flex-1 items-center justify-center'
                    }
                    style={{
                      minHeight: 31,
                      opacity:
                        month && day.slice(0, 7) !== date.slice(0, 7)
                          ? 0.65
                          : 1,
                    }}
                  >
                    <Text className="text-xs text-text-primary font-semibold">
                      {number(Number(day.slice(8)))}
                    </Text>
                    <DayMarks marks={marks} />
                  </Pressable>
                );
              })}
            </View>
          ))}
          {legend.length > 0 && (
            <View className="flex-row flex-wrap gap-x-3 gap-y-1">
              {legend.map((group) => (
                <View key={group} className="flex-row items-center gap-1">
                  <Icon
                    name={SPORT_ICONS[group]}
                    size={13}
                    color={colors.sport[group]}
                  />
                  <Caption>{sportLoadLabel(t, group)}</Caption>
                </View>
              ))}
            </View>
          )}
          {month && planned.length > 0 && (
            <View className="flex-row flex-wrap gap-x-2">
              {(['done', 'partial', 'missed', 'upcoming'] as const)
                .filter((status) =>
                  planned.some((item) => item.status === status)
                )
                .map((status) => (
                  <View key={status} className="flex-row items-center gap-1">
                    <View
                      className="size-2 rounded-full"
                      style={{ backgroundColor: colors.status[status] }}
                    />
                    <Caption>{plannedStatusLabel(t, status)}</Caption>
                  </View>
                ))}
            </View>
          )}
          <Panel>
            <Caption>
              {formatShortDate(picked, locale)} ·{' '}
              {details.planned[0]
                ? plannedItemLabel(t, details.planned[0])
                : (details.completed[0]?.name ??
                  (details.completed[0]
                    ? sportLoadLabel(t, details.completed[0].sport)
                    : emptyText))}
            </Caption>
            <CardAction
              label={t('dashboardAdditions.dayDetails', {
                defaultValue: 'Day details',
              })}
              onPress={open}
            />
          </Panel>
        </>
      )}
    </AdditionCard>
  );
}
