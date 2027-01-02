import { useNavigation } from '@react-navigation/native';
import { addDays, sleepScoreOf } from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { useCSSVariable } from 'uniwind';
import { buildHypnogramSegments } from '../../../Hypnogram';
import { usePreferences } from '../../../../hooks/usePreferences';
import { useSleepDay } from '../../../../hooks/useSleepDay';
import { useAppLocale } from '../../../../localization';
import { formatShortDate } from '../../../../utils/dateUtils';
import {
  formatClockTime,
  formatSleepDuration,
  resolveSleepZone,
} from '../../../../utils/sleepDay';
import type { SleepEntry } from '../../../../types/sleep';
import { sleepScoreCaption } from '../../../../utils/sleepScoreCaption';
import {
  AdditionCard,
  type ViewStatus,
  Caption,
  CardAction,
  CardStatus,
  Headline,
  Panel,
  number,
  useCardLayout,
} from '../AdditionCard';
import { openCardDiary } from '../cardDiary';
import type {
  DashboardCardProps,
  DashboardSampleProps,
  DashboardNavigation,
} from '../defineDashboardCard';
import { title, type Settings } from './index';

export default function SleepSnapshotCard({
  date,
  size,
  settings,
  isConnected,
}: DashboardCardProps<Settings>) {
  const navigation = useNavigation<DashboardNavigation>();
  const { preferences } = usePreferences({ enabled: isConnected });
  const {
    wakeUp: entry,
    isLoading,
    isError,
  } = useSleepDay(date, { enabled: isConnected });
  return (
    <SleepSnapshotView
      {...{ date, size, settings, isConnected, entry }}
      loading={isLoading}
      error={isError}
      zone={entry ? resolveSleepZone(entry, preferences?.timezone) : null}
      timeFormat={preferences?.time_format}
      onPress={
        entry
          ? () =>
              navigation.navigate('SleepDetail', {
                entryId: entry.id,
                day: date,
              })
          : undefined
      }
      onDiary={() => openCardDiary(navigation, date, 'sleep')}
    />
  );
}

export function Sample({
  date,
  settings,
  size,
}: DashboardSampleProps<Settings>) {
  const bedtime = addDays(date, -1) + 'T23:00:00Z';
  const stages = [
    ['light', 35],
    ['deep', 72],
    ['light', 52],
    ['rem', 38],
    ['awake', 8],
    ['light', 66],
    ['deep', 26],
    ['rem', 52],
    ['light', 92],
  ] as const;
  let start = Date.parse(bedtime);
  const stageEvents = stages.map(([stage, minutes], index) => {
    const end = start + minutes * 60_000;
    const event = {
      id: String(index),
      entry_id: 'sample',
      stage_type: stage,
      start_time: new Date(start).toISOString(),
      end_time: new Date(end).toISOString(),
      duration_in_seconds: minutes * 60,
    };
    start = end;
    return event;
  });
  const entry = {
    bedtime,
    wake_time: new Date(start).toISOString(),
    duration_in_seconds: (start - Date.parse(bedtime)) / 1000,
    time_asleep_in_seconds: (start - Date.parse(bedtime)) / 1000 - 480,
    sleep_score: null,
    sparky_sleep_score: 88,
    stage_events: stageEvents,
  };
  return (
    <SleepSnapshotView
      {...{ date, size, settings, entry }}
      isConnected
      zone={resolveSleepZone({
        record_timezone: 'UTC',
        record_utc_offset_minutes: null,
      })}
    />
  );
}

function SleepSnapshotView({
  date,
  size,
  settings,
  isConnected,
  entry,
  zone,
  timeFormat,
  onPress,
  onDiary,
  loading,
  error,
}: DashboardSampleProps<Settings> &
  ViewStatus & {
    entry:
      | (Pick<
          SleepEntry,
          | 'bedtime'
          | 'wake_time'
          | 'duration_in_seconds'
          | 'time_asleep_in_seconds'
          | 'sleep_score'
          | 'sparky_sleep_score'
          | 'stage_events'
        > &
          Partial<Pick<SleepEntry, 'source'>>)
      | null;
    zone: ReturnType<typeof resolveSleepZone>;
    timeFormat?: Parameters<typeof formatClockTime>[1];
    onDiary?: () => void;
  }) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const { wide, tall, expanded } = useCardLayout(size);
  const [awake, rem, light, deep, muted, good, caution] = useCSSVariable([
    '--color-cat-orange',
    '--color-cat-violet',
    '--color-cat-blue',
    '--color-cat-teal',
    '--color-text-muted',
    '--color-icon-success',
    '--color-icon-warning',
  ]) as string[];
  const stageColors = { awake, rem, light, deep, asleep: light, other: muted };
  const lanes = { awake: 0, rem: 1, light: 2, deep: 3, asleep: 2, other: 2 };
  const score = entry ? sleepScoreOf(entry) : null;
  const seconds = entry?.time_asleep_in_seconds ?? entry?.duration_in_seconds;
  const hasDuration =
    seconds != null && Number.isFinite(seconds) && seconds > 0;
  const durationFirst =
    hasDuration && (settings.headline === 'duration' || score == null);
  const scoreColor =
    score != null && score >= 80
      ? good
      : score != null && score < 60
        ? caution
        : deep;
  const time = (iso: string | undefined) =>
    formatClockTime(iso, timeFormat, zone);
  const segments =
    expanded && settings.stages
      ? buildHypnogramSegments(entry?.stage_events ?? [], { width: 240 })
      : [];
  const duration = hasDuration ? (
    <View className="max-w-full shrink">
      <Headline>{formatSleepDuration(seconds, t)}</Headline>
      <Caption>
        {entry?.time_asleep_in_seconds != null
          ? t('sleep.timeAsleep', { defaultValue: 'Time asleep' })
          : t('sleep.timeInBed', { defaultValue: 'Time in bed' })}
      </Caption>
    </View>
  ) : null;
  const badge =
    score != null && entry ? (
      <View
        className="max-w-full shrink rounded-lg px-2 py-1"
        style={{
          backgroundColor: 'transparent',
          borderColor: scoreColor,
          borderWidth: 1,
        }}
      >
        <Headline color={scoreColor} compact={durationFirst} suffix="/100">
          {number(score)}
        </Headline>
        <Caption>{sleepScoreCaption(entry, t)}</Caption>
      </View>
    ) : null;
  return (
    <AdditionCard
      title={title(t)}
      showTitle={settings.showTitle}
      size={size}
      tone="cat-violet"
      onPress={onPress}
    >
      {!entry ? (
        <CardStatus
          label={t('dashboardAdditions.noSleep', {
            defaultValue: 'No sleep logged',
          })}
          loading={loading}
          error={error || !isConnected}
          connected={isConnected}
        >
          <Caption>{formatShortDate(date, locale)}</Caption>
          <CardAction
            label={t('navigation.diary', { defaultValue: 'Diary' })}
            onPress={onDiary}
          />
        </CardStatus>
      ) : (
        <>
          <Panel>
            <Caption>
              {t('dashboardAdditions.nightEnding', {
                date: formatShortDate(date, locale),
                defaultValue: 'Night ending {{date}}',
              })}
            </Caption>
            <View className="flex-row flex-wrap items-center gap-2">
              {durationFirst ? (
                <>
                  {duration}
                  {badge}
                </>
              ) : (
                <>
                  {badge}
                  {duration}
                </>
              )}
              {!duration && !badge && (
                <Caption>
                  {t('dashboardAdditions.unavailable', {
                    defaultValue: 'Data unavailable',
                  })}
                </Caption>
              )}
            </View>
          </Panel>
          {(wide || tall) && (
            <Panel>
              <View className="flex-row flex-wrap gap-3">
                <View className="max-w-full">
                  <Caption>
                    {t('dashboardAdditions.bedtime', {
                      defaultValue: 'Bedtime',
                    })}
                  </Caption>
                  <Text className="text-text-primary font-semibold">
                    {time(entry.bedtime)}
                  </Text>
                </View>
                <View className="max-w-full">
                  <Caption>
                    {t('dashboardAdditions.wakeTime', {
                      defaultValue: 'Wake time',
                    })}
                  </Caption>
                  <Text className="text-text-primary font-semibold">
                    {time(entry.wake_time)}
                  </Text>
                </View>
              </View>
            </Panel>
          )}
          {segments.length > 0 && (
            <Panel>
              <Caption>
                {t('dashboardAdditions.stages', {
                  defaultValue: 'Sleep stages',
                })}
              </Caption>
              <Svg
                width="100%"
                height={35}
                viewBox="0 0 240 35"
                preserveAspectRatio="none"
              >
                {segments.map((segment, index) => (
                  <Rect
                    key={index}
                    x={segment.x}
                    y={lanes[segment.lane] * 8}
                    width={segment.width}
                    height={6}
                    rx={2}
                    fill={stageColors[segment.lane]}
                  />
                ))}
              </Svg>
              <Caption>
                {t('dashboardAdditions.stageLegend', {
                  defaultValue: 'Awake · REM · Light · Deep',
                })}
              </Caption>
            </Panel>
          )}
        </>
      )}
    </AdditionCard>
  );
}
