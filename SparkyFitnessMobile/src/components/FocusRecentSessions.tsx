import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import { useCSSVariable } from 'uniwind';
import { ownDistanceUnit, type PresetSessionResponse } from '@workspace/shared';
import Icon from './Icon';
import { useLiveExerciseUnits } from '../hooks/useExerciseDisplayUnit';
import { useExerciseStats } from '../hooks/useExerciseStats';
import { formatLocalizedNumber, useAppLocale } from '../localization';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { formatDateLabel } from '../utils/dateUtils';
import {
  formatFocusWeight,
  formatLastTimeSets,
  RECENT_SESSIONS_LISTED,
  recentSessionTrend,
} from '../utils/focusView';
import { storedWeightInUnit } from '../utils/unitConversions';
import {
  formatDurationSeconds,
  resolveSnapshotModality,
  setDistanceFromKm,
  setDistanceUnitLabel,
} from '../utils/workoutSession';

const CHART_HEIGHT = 56;
/** Keeps the end dots and their rings inside the drawing. */
const CHART_INSET = 8;

interface TrendPoint {
  date: string;
  value: number;
}

/** One value per past session as a line, oldest on the left. */
function TrendLine({
  points,
  accessibilityLabel,
}: {
  points: readonly TrendPoint[];
  accessibilityLabel: string;
}) {
  const [width, setWidth] = useState(0);
  const [accent, surface] = useCSSVariable([
    '--color-accent-primary',
    '--color-surface',
  ]) as [string, string];
  const values = points.map((point) => point.value);
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  const plotted = points.map((point, index) => ({
    x: CHART_INSET + (index / (points.length - 1)) * (width - CHART_INSET * 2),
    // Equal sessions draw a level line through the middle.
    y:
      range === 0
        ? CHART_HEIGHT / 2
        : CHART_HEIGHT -
          CHART_INSET -
          ((point.value - min) / range) * (CHART_HEIGHT - CHART_INSET * 2),
  }));
  return (
    <View
      testID="focus-recent-trend"
      style={{ height: CHART_HEIGHT }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      {width > 0 && (
        <Svg width={width} height={CHART_HEIGHT}>
          <Polyline
            points={plotted.map(({ x, y }) => `${x},${y}`).join(' ')}
            stroke={accent}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            fill="none"
          />
          {plotted.map(({ x, y }, index) => (
            <Circle
              key={index}
              cx={x}
              cy={y}
              r={5}
              fill={accent}
              stroke={surface}
              strokeWidth={2}
            />
          ))}
        </Svg>
      )}
    </View>
  );
}

interface Props {
  exercise: PresetSessionResponse['exercises'][number];
  /** The live session, left out of its own history. */
  sessionId: string | null;
  verifiedSourcePresetId: number | undefined;
  /** The account's units; the exercise's own switch wins over them (#4049). */
  weightUnit: 'kg' | 'lbs';
  distanceUnit?: 'km' | 'miles';
  /** On a superset's page: titled with the exercise and closed until tapped. */
  named?: boolean;
}

/**
 * The exercise's last few sessions under its sets (#4825): what was logged on
 * each day, and a small line of the best set per session once two have one.
 * Reads the stats the page already has, so it adds no request, and goes away
 * with the Previous values setting.
 */
function FocusRecentSessions({
  exercise,
  sessionId,
  verifiedSourcePresetId,
  weightUnit: preferredWeightUnit,
  distanceUnit: preferredDistanceUnit = 'km',
  named = false,
}: Props) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const textSecondary = useCSSVariable('--color-text-secondary') as string;
  const showPrevious = useAppPreferencesStore((s) => s.focusShowPrevious);
  const [open, setOpen] = useState(!named);
  const liveUnits = useLiveExerciseUnits(
    String(exercise.id),
    preferredWeightUnit,
    preferredDistanceUnit
  );
  const { weightUnit } = liveUnits;
  // The exercise's own distance unit (#4307) wins here as in set entry.
  const distanceUnit =
    ownDistanceUnit(exercise.exercise_snapshot) ?? liveUnits.distanceUnit;
  const { data: stats } = useExerciseStats(
    exercise.exercise_id,
    sessionId ?? undefined,
    verifiedSourcePresetId
  );
  const modality = resolveSnapshotModality(exercise.exercise_snapshot);
  const sessions = stats?.recentSessions;
  const rows = useMemo(
    () =>
      (sessions ?? [])
        .slice(0, RECENT_SESSIONS_LISTED)
        .map((session) => ({
          date: session.entryDate,
          sets: formatLastTimeSets(
            session.sets,
            weightUnit,
            modality,
            distanceUnit
          ),
        }))
        .filter((row) => row.sets.length > 0),
    [sessions, weightUnit, modality, distanceUnit]
  );
  const trend = useMemo(
    () => recentSessionTrend(sessions ?? [], modality),
    [sessions, modality]
  );
  if (!showPrevious || rows.length === 0) return null;

  const name =
    exercise.exercise_snapshot?.name ??
    t('workout.exercise', { defaultValue: 'Exercise' });
  const title = named
    ? t('activeWorkout.focus.recent.titleFor', {
        defaultValue: 'Recent: {{name}}',
        name,
      })
    : t('activeWorkout.focus.recent.title', {
        defaultValue: 'Recent sessions',
      });
  const metricLabel = {
    weight: t('activeWorkout.focus.recent.topWeight', {
      defaultValue: 'Top weight',
    }),
    reps: t('activeWorkout.focus.recent.topReps', {
      defaultValue: 'Most reps',
    }),
    duration: t('activeWorkout.focus.recent.topDuration', {
      defaultValue: 'Longest time',
    }),
    distance: t('activeWorkout.focus.recent.topDistance', {
      defaultValue: 'Farthest distance',
    }),
  };
  const unitText =
    weightUnit === 'kg'
      ? t('workout.kg', { defaultValue: 'kg' })
      : t('workout.lbs', { defaultValue: 'lb' });
  const valueText = (value: number) => {
    switch (trend?.metric) {
      case 'weight':
        return `${formatFocusWeight(storedWeightInUnit(value, weightUnit), weightUnit)} ${unitText}`;
      case 'duration':
        return formatDurationSeconds(value);
      case 'distance':
        return `${formatLocalizedNumber(setDistanceFromKm(value, distanceUnit, modality), { maximumFractionDigits: 2 })} ${setDistanceUnitLabel(distanceUnit, modality)}`;
      default:
        return formatLocalizedNumber(value);
    }
  };
  const endLabel = (point: TrendPoint) => (
    <Text
      className="text-[12px] text-text-secondary"
      style={{ fontVariant: ['tabular-nums'] }}
    >
      {valueText(point.value)}
    </Text>
  );

  return (
    <View testID="focus-recent-sessions" className="rounded-3xl bg-surface p-4">
      <Pressable
        testID="focus-recent-toggle"
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        hitSlop={12}
        className="flex-row items-center justify-between gap-2 active:opacity-70"
      >
        <Text
          numberOfLines={1}
          className="min-w-0 flex-1 text-[15px] font-bold text-text-primary"
        >
          {title}
        </Text>
        <Icon
          name={open ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={textSecondary}
        />
      </Pressable>
      {open && trend != null && (
        <View className="mt-3 gap-1">
          <Text className="text-[12px] font-semibold text-text-secondary">
            {metricLabel[trend.metric]}
          </Text>
          <TrendLine
            points={trend.points}
            accessibilityLabel={t('activeWorkout.focus.recent.trendLabel', {
              defaultValue: '{{metric}}, oldest to newest: {{values}}',
              metric: metricLabel[trend.metric],
              values: trend.points.map((p) => valueText(p.value)).join(', '),
            })}
          />
          <View className="flex-row justify-between">
            {endLabel(trend.points[0])}
            {endLabel(trend.points[trend.points.length - 1])}
          </View>
        </View>
      )}
      {open && (
        <View className="mt-3 gap-2">
          {rows.map((row, index) => (
            <View
              key={`${row.date}-${index}`}
              testID="focus-recent-row"
              className="flex-row gap-3"
            >
              <Text className="w-24 text-[13px] text-text-secondary">
                {formatDateLabel(row.date, t, locale)}
              </Text>
              <Text
                className="min-w-0 flex-1 text-[13px] font-semibold text-text-primary"
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {row.sets.join(', ')}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

export default React.memo(FocusRecentSessions);
