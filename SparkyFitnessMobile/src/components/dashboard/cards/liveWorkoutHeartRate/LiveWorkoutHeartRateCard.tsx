import { useEffect, useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import { addDays, heartRateZoneFor } from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useCSSVariable } from 'uniwind';
import Icon from '../../../Icon';
import { useToday } from '../../../../hooks/useDeviceClock';
import { useHeartRateSamples } from '../../../../hooks/useHeartRateTimelines';
import { usePreferences } from '../../../../hooks/usePreferences';
import { useWatchHeartRateZoneFloors } from '../../../../hooks/useWatchHeartRateZoneFloors';
import { useAppLocale } from '../../../../localization';
import {
  elapsedSeconds,
  useGpsRecording,
} from '../../../../services/gpsRecordingService';
import { useActiveWorkoutStore } from '../../../../stores/activeWorkoutStore';
import {
  useLiveHeartRate,
  useRecordingHeartRate,
} from '../../../../stores/liveHeartRateStore';
import {
  formatClock,
  summarizeRecording,
} from '../../../../utils/gpsRecording';
import { heartRateZoneColor } from '../../../../utils/heartRateZoneColor';
import { distanceFromKm } from '../../../../utils/unitConversions';
import { additionLabels } from '../additionLabels';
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
  DashboardNavigation,
} from '../defineDashboardCard';
import { title, type Settings } from './index';

function Beat({ bpm, color }: { bpm: number | null; color: string }) {
  const scale = useSharedValue(1);
  const reduce = useReducedMotion();
  const style = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));
  useEffect(() => {
    if (bpm == null || bpm <= 0 || reduce) {
      scale.set(1);
      return;
    }
    const cycle = Math.max(240, 60_000 / bpm);
    scale.set(
      withRepeat(
        withSequence(
          withTiming(1.19, { duration: cycle * 0.3 }),
          withTiming(1, { duration: cycle * 0.7 })
        ),
        -1
      )
    );
    return () => cancelAnimation(scale);
  }, [bpm, reduce, scale]);
  return (
    <Animated.View style={style} importantForAccessibility="no">
      <Icon name="heart-rate" size={22} color={color} />
    </Animated.View>
  );
}

export default function LiveWorkoutHeartRateCard({
  settings,
  size,
  isConnected,
}: DashboardCardProps<Settings>) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const navigation = useNavigation<DashboardNavigation>();
  const today = useToday();
  const color = useCSSVariable('--color-heart-rate') as string;
  const { preferences } = usePreferences({ enabled: isConnected });
  const workout = useActiveWorkoutStore((state) => state.session);
  const started = useActiveWorkoutStore((state) => state.startedAt);
  const setId = useActiveWorkoutStore((state) => state.activeSetId);
  const intervalPause = useActiveWorkoutStore(
    (state) => state.intervalPauseStartedAt
  );
  const intervalPausedMs = useActiveWorkoutStore(
    (state) => state.watchExcludedPauseMs
  );
  const { session: recording, points } = useGpsRecording();
  const exercise = workout?.exercises.find((entry) =>
    entry.sets.some((set) => String(set.id) === setId)
  );
  const strength = workout != null && started != null;
  const gps = !strength && recording?.status !== 'finished' ? recording : null;
  const active = strength || gps != null;
  const paused = strength ? intervalPause != null : gps?.status === 'paused';
  const strengthBpm = useLiveHeartRate();
  const gpsBpm = useRecordingHeartRate(gps?.id ?? null);
  const live = strength ? strengthBpm : gpsBpm;
  const floors = useWatchHeartRateZoneFloors(settings.zone && live != null);
  const zone = live != null && floors ? heartRateZoneFor(live, floors) : null;
  const zoneColor =
    live != null && floors ? heartRateZoneColor(live, floors) : color;
  const now = useElapsedClock(active && !paused && size.rowSpan > 1);
  const showLatest = !active && settings.idle === 'latestSynced';
  const samples = useHeartRateSamples(
    addDays(today, -29),
    today,
    showLatest && isConnected
  );
  const latest = showLatest
    ? samples.data?.reduce<{ bpm: number; t: string } | null>((newest, day) => {
        if (day.metric !== 'heart_rate') return newest;
        return day.samples.reduce((last, sample) => {
          const at = Date.parse(sample.t);
          return sample.bpm > 0 &&
            Number.isFinite(at) &&
            (!last || at > Date.parse(last.t))
            ? sample
            : last;
        }, newest);
      }, null)
    : null;
  const bpm = active ? live : latest?.bpm;
  const returnToWorkout = strength
    ? () => navigation.navigate('ActiveWorkout')
    : gps
      ? () => navigation.navigate('RecordActivity')
      : undefined;
  const open =
    returnToWorkout ??
    (showLatest ? () => navigation.navigate('HeartRateReport') : undefined);
  const status = paused
    ? t('recordActivity.status.paused', { defaultValue: 'Paused' })
    : active && bpm == null
      ? t('dashboardAdditions.waitingForHeartRate', {
          defaultValue: 'Waiting for heart rate',
        })
      : active
        ? t('dashboardAdditions.live', { defaultValue: 'Live' })
        : latest
          ? t('dashboardAdditions.syncedAt', {
              defaultValue: 'Synced {{time}}',
              time: new Intl.DateTimeFormat(locale, {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
                ...(preferences?.time_format === 'HH:mm'
                  ? { hourCycle: 'h23' }
                  : preferences?.time_format
                    ? { hour12: true }
                    : {}),
              }).format(new Date(latest.t)),
            })
          : showLatest
            ? t('dashboardAdditions.noSyncedHeartRate', {
                defaultValue: 'No recent synced heart rate',
              })
            : additionLabels.idleWorkout(t);
  const elapsed = gps
    ? elapsedSeconds(gps, now)
    : started == null
      ? 0
      : Math.max(
          0,
          ((intervalPause ?? now) - started - intervalPausedMs) / 1000
        );
  const activity =
    gps?.activity === 'walk'
      ? t('recordActivity.activity.walk', { defaultValue: 'Walk' })
      : gps?.activity === 'ride'
        ? t('recordActivity.activity.ride', { defaultValue: 'Ride' })
        : t('recordActivity.activity.run', { defaultValue: 'Run' });
  const distanceUnit =
    preferences?.default_distance_unit === 'miles' ? 'miles' : 'km';
  const distance = gps
    ? distanceFromKm(
        summarizeRecording(points).distanceMeters / 1000,
        distanceUnit
      )
    : null;
  const context = [
    strength ? workout.name : activity,
    exercise?.exercise_snapshot?.name,
    distance != null && distance > 0
      ? distance.toLocaleString(locale, {
          style: 'unit',
          unit: distanceUnit === 'miles' ? 'mile' : 'kilometer',
          maximumFractionDigits: 2,
        })
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <HeartRateView
      {...{
        settings,
        size,
        isConnected,
        bpm,
        active,
        status,
        color,
        zone,
        zoneColor,
        elapsed,
        context,
        showLatest,
      }}
      onPress={open}
      beating={!paused ? live : null}
      loading={showLatest && samples.isLoading}
      error={showLatest && (samples.isError || !isConnected)}
    />
  );
}

export function Sample({
  date,
  settings,
  size,
}: DashboardSampleProps<Settings>) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const color = useCSSVariable('--color-heart-rate') as string;
  const zoneColor = useCSSVariable('--color-icon-warning') as string;
  const showLatest = settings.idle === 'latestSynced';
  const status = showLatest
    ? t('dashboardAdditions.syncedAt', {
        defaultValue: 'Synced {{time}}',
        time: new Intl.DateTimeFormat(locale, {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'UTC',
        }).format(new Date(date + 'T09:30:00Z')),
      })
    : t('dashboardAdditions.live', { defaultValue: 'Live' });
  return (
    <HeartRateView
      {...{ settings, size, status, color, zoneColor, showLatest }}
      isConnected
      bpm={showLatest ? 72 : 148}
      active={!showLatest}
      elapsed={1122}
      zone={showLatest ? null : 3}
      context={
        t('recordActivity.activity.run', { defaultValue: 'Run' }) +
        ' · ' +
        (3.2).toLocaleString(locale, { style: 'unit', unit: 'kilometer' })
      }
    />
  );
}

function HeartRateView({
  settings,
  size,
  isConnected,
  onPress,
  bpm,
  active,
  status,
  color,
  zoneColor,
  zone,
  elapsed,
  context,
  showLatest,
  beating,
  loading,
  error,
}: Omit<DashboardSampleProps<Settings>, 'date'> &
  ViewStatus & {
    bpm?: number | null;
    active: boolean;
    status: string;
    color: string;
    zoneColor: string;
    zone: number | null;
    elapsed: number;
    context: string;
    showLatest: boolean;
    beating?: number | null;
  }) {
  const { t } = useTranslation();
  const { wide } = useCardLayout(size);
  return (
    <AdditionCard
      size={size}
      title={title(t)}
      showTitle={settings.showTitle}
      onPress={onPress}
      tone="heart-rate"
    >
      {bpm == null && !active ? (
        <CardStatus
          label={status}
          error={error}
          loading={loading}
          connected={isConnected}
        />
      ) : (
        <View className={wide && size.rowSpan > 1 ? 'flex-row gap-2' : 'gap-1'}>
          <View className={wide ? 'flex-1' : undefined}>
            <View className="flex-row items-center flex-wrap gap-2">
              {bpm != null && (
                <Headline color={color} compact={size.rowSpan === 1}>
                  {number(bpm)}{' '}
                  <Text className="text-xs text-text-secondary">
                    {t('activeWorkout.exercise.heartRateUnit', {
                      defaultValue: 'bpm',
                    })}
                  </Text>
                </Headline>
              )}
              {active &&
                (beating === undefined ? (
                  <Icon name="heart-rate" size={22} color={color} />
                ) : (
                  <Beat bpm={beating} color={color} />
                ))}
              <Caption>{status}</Caption>
              {settings.zone && zone != null && zone > 0 && (
                <Text
                  className="text-xs font-semibold"
                  style={{ color: zoneColor }}
                >
                  {t('dashboardAdditions.zoneNumber', {
                    value: number(zone),
                    defaultValue: 'Zone {{value}}',
                  })}
                </Text>
              )}
            </View>
          </View>
          {active && size.rowSpan > 1 && (
            <View className={wide ? 'flex-1' : undefined}>
              <Panel>
                <Caption>
                  {t('dashboardAdditions.elapsed', {
                    time: formatClock(elapsed),
                    defaultValue: '{{time}} elapsed',
                  })}
                </Caption>
                {settings.context && <Caption>{context}</Caption>}
                {(onPress || beating === undefined) && (
                  <Caption>
                    {t('dashboardAdditions.returnWorkout', {
                      defaultValue: 'Return to workout',
                    })}
                  </Caption>
                )}
              </Panel>
            </View>
          )}
          {!active && showLatest && wide && (
            <Caption>
              {t('dashboardAdditions.heartRateReport', {
                defaultValue: 'Heart Rate report',
              })}
            </Caption>
          )}
        </View>
      )}
    </AdditionCard>
  );
}

function useElapsedClock(running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}
