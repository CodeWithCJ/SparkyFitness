import {
  bodyBatteryLevel,
  bodyBatteryStressPaths,
  dayFraction,
  sourceDisplayName,
  STRESS_BANDS,
  stressBand,
  type BodyBatteryEvent,
  type BodyBatteryEventKind,
  type BodyBatteryLevel,
  type BodyBatteryStressDay,
  type BodyBatteryStressPoint,
  type StressBand,
} from '@workspace/shared';
import { Canvas, LinearGradient, Path, vec } from '@shopify/react-native-skia';
import type { TFunction } from 'i18next';
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';

import { useBodyBatteryStress } from '../hooks/useBodyBatteryStress';
import { usePreferences } from '../hooks/usePreferences';
import { formatLocalizedNumber } from '../localization';
import { fireSelectionHaptic } from '../services/haptics';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useDiaryDateStore } from '../stores/diaryDateStore';
import { withAlpha } from '../utils/colors';
import { formatDateToTimeLabel } from '../utils/entryTimeDisplay';
import { formatSleepDuration } from '../utils/sleepDay';
import ChartTouchOverlay, { type ChartTouchLayout } from './ChartTouchOverlay';
import Icon, { type IconName } from './Icon';

const CHART_HEIGHT = 160;
const LEVEL_LABEL_WIDTH = 28;
const GRID_LEVELS = [100, 75, 50, 25, 0];
/** Midnight at both ends goes without saying, and would not fit. */
const HOUR_MARKS = [6, 12, 18];
const HOUR_MS = 3_600_000;
const HOUR_LABEL_WIDTH = 72;
const MARKER_SIZE = 24;
const READING_DOT_SIZE = 12;
/** Between the line under the finger and its reading. */
const READING_GAP = 12;

/** Rest in blue, stress in orange that deepens as it rises, as on the web. */
const BAND_COLORS: Record<StressBand, string> = {
  rest: '#3b82f6',
  low: '#fdba74',
  medium: '#f97316',
  high: '#c2410c',
};
const LEVEL_COLORS: Record<BodyBatteryLevel, string> = {
  low: '#ef4444',
  moderate: '#f97316',
  good: '#3b82f6',
  excellent: '#22c55e',
};
const EVENT_STYLES: Record<
  BodyBatteryEventKind,
  { icon: IconName; color: string }
> = {
  sleep: { icon: 'sleep-bedtime', color: '#2563eb' },
  nap: { icon: 'sleep-nap', color: '#818cf8' },
  workout: { icon: 'exercise-default', color: '#10b981' },
};

const levelLabel = (t: TFunction, level: BodyBatteryLevel): string => {
  switch (level) {
    case 'low':
      return t('bodyBatteryStress.level.low', { defaultValue: 'Low' });
    case 'moderate':
      return t('bodyBatteryStress.level.moderate', {
        defaultValue: 'Moderate',
      });
    case 'good':
      return t('bodyBatteryStress.level.good', { defaultValue: 'Good' });
    case 'excellent':
      return t('bodyBatteryStress.level.excellent', {
        defaultValue: 'Excellent',
      });
  }
};

const bandLabel = (t: TFunction, band: StressBand): string => {
  switch (band) {
    case 'rest':
      return t('bodyBatteryStress.band.rest', { defaultValue: 'Rest' });
    case 'low':
      return t('bodyBatteryStress.band.low', { defaultValue: 'Low' });
    case 'medium':
      return t('bodyBatteryStress.band.medium', { defaultValue: 'Medium' });
    case 'high':
      return t('bodyBatteryStress.band.high', { defaultValue: 'High' });
  }
};

const eventLabel = (t: TFunction, event: BodyBatteryEvent): string => {
  switch (event.kind) {
    case 'sleep':
      return t('bodyBatteryStress.event.sleep', { defaultValue: 'Sleep' });
    case 'nap':
      return t('bodyBatteryStress.event.nap', { defaultValue: 'Nap' });
    case 'workout':
      return (
        event.name ??
        t('bodyBatteryStress.event.workout', { defaultValue: 'Workout' })
      );
  }
};

interface ChartProps {
  day: BodyBatteryStressDay;
  formatClock: (ms: number) => string;
}

interface ReadingProps {
  point: BodyBatteryStressPoint;
  /** Where the point is across the chart, in its own pixels. */
  x: number;
  width: number;
  time: string;
}

/** The moment under the finger: a line, a dot on the curve and both values. */
const Reading: React.FC<ReadingProps> = ({ point, x, width, time }) => {
  const { t } = useTranslation();
  const rows = [
    {
      label: t('bodyBatteryStress.bodyBattery', {
        defaultValue: 'Body Battery',
      }),
      value: point.bodyBattery,
    },
    {
      label: t('bodyBatteryStress.stress', { defaultValue: 'Stress' }),
      value: point.stress,
    },
  ];
  return (
    <View
      className="absolute inset-0"
      pointerEvents="none"
      testID="body-battery-stress-reading"
    >
      <View
        className="absolute top-0 bottom-0 bg-text-muted"
        style={{ left: x, width: 1 }}
      />
      {point.bodyBattery !== null ? (
        <View
          className="absolute rounded-full border-2 border-surface bg-text-primary"
          style={{
            left: x - READING_DOT_SIZE / 2,
            top:
              (1 - point.bodyBattery / 100) * CHART_HEIGHT -
              READING_DOT_SIZE / 2,
            width: READING_DOT_SIZE,
            height: READING_DOT_SIZE,
          }}
        />
      ) : null}
      <View
        className="absolute top-1 rounded-lg border border-border-subtle bg-surface px-3 py-2"
        style={
          x < width / 2
            ? { left: x + READING_GAP }
            : { right: width - x + READING_GAP }
        }
      >
        <Text className="text-text-secondary text-xs font-medium">{time}</Text>
        {rows.map(({ label, value }) =>
          value !== null ? (
            <View key={label} className="flex-row justify-between gap-3">
              <Text className="text-text-primary text-xs">{label}</Text>
              <Text className="text-text-primary text-xs font-bold">
                {formatLocalizedNumber(value)}
              </Text>
            </View>
          ) : null
        )}
      </View>
    </View>
  );
};

/** The Body Battery curve over the day's stress, with sleep and workouts below. */
const LevelsChart: React.FC<ChartProps> = ({ day, formatClock }) => {
  const { t } = useTranslation();
  const { points, events } = day;
  const [width, setWidth] = useState(0);
  const lineColor = useCSSVariable('--color-text-primary') as string;
  const paths = useMemo(
    () => bodyBatteryStressPaths(points, width, CHART_HEIGHT),
    [points, width]
  );
  const dayStart = points[0]?.startMs ?? 0;
  const [selected, setSelected] = useState<number | null>(null);
  const touchLayout = useMemo<ChartTouchLayout>(
    () => ({
      chartBounds:
        width > 0
          ? { left: 0, right: width, top: 0, bottom: CHART_HEIGHT }
          : null,
      points: points.map(({ startMs, bodyBattery }, index) => ({
        x: ((index + 0.5) / points.length) * width,
        xValue: startMs,
        y: (1 - (bodyBattery ?? 0) / 100) * CHART_HEIGHT,
        yValue: bodyBattery,
      })),
    }),
    [points, width]
  );
  const point = selected === null ? undefined : points[selected];
  const selectedX = selected === null ? 0 : touchLayout.points[selected]?.x;

  return (
    <View style={{ paddingLeft: LEVEL_LABEL_WIDTH }}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={t('bodyBatteryStress.chart', {
          defaultValue: 'Body Battery and stress through the day',
        })}
        style={{ height: CHART_HEIGHT }}
        testID="body-battery-stress-chart"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      >
        {GRID_LEVELS.map((level) => (
          <View
            key={level}
            className="absolute left-0 right-0 border-t border-border-subtle"
            style={{ top: (1 - level / 100) * CHART_HEIGHT }}
          >
            <Text
              className="absolute text-text-muted text-right"
              style={{
                left: -LEVEL_LABEL_WIDTH,
                width: LEVEL_LABEL_WIDTH - 6,
                top: -7,
                fontSize: 10,
                lineHeight: 14,
              }}
            >
              {formatLocalizedNumber(level)}
            </Text>
          </View>
        ))}
        {width > 0 ? (
          <Canvas style={{ width, height: CHART_HEIGHT }}>
            {/* Behind the bars, so their colors stay the legend's. */}
            {paths.area ? (
              <Path path={paths.area}>
                <LinearGradient
                  start={vec(0, 0)}
                  end={vec(0, CHART_HEIGHT)}
                  colors={[withAlpha(lineColor, 0.4), withAlpha(lineColor, 0)]}
                />
              </Path>
            ) : null}
            {STRESS_BANDS.map((band) =>
              paths.bands[band] ? (
                <Path
                  key={band}
                  path={paths.bands[band]}
                  color={BAND_COLORS[band]}
                />
              ) : null
            )}
            {paths.line ? (
              <Path
                path={paths.line}
                color={lineColor}
                style="stroke"
                strokeWidth={2.5}
                strokeJoin="round"
                strokeCap="round"
              />
            ) : null}
          </Canvas>
        ) : null}
        {point &&
        selectedX !== undefined &&
        (point.bodyBattery !== null || point.stress !== null) ? (
          <Reading
            point={point}
            x={selectedX}
            width={width}
            time={formatClock(point.startMs)}
          />
        ) : null}
        {/* Hold, then slide; a plain swipe still scrolls the Dashboard. */}
        <ChartTouchOverlay
          layout={touchLayout}
          onSelect={(index) => {
            if (selected === null) fireSelectionHaptic();
            setSelected(index);
          }}
          onClear={() => setSelected(null)}
          testIDPrefix="body-battery-stress-touch"
        />
      </View>

      {width > 0 && events.length > 0 ? (
        <View
          className="bg-raised rounded-full mt-2"
          style={{ height: MARKER_SIZE }}
        >
          {events.map((event) => {
            const from = dayFraction(event.startMs, points) * width;
            const to = dayFraction(event.endMs, points) * width;
            const markerWidth = Math.max(MARKER_SIZE, to - from);
            const left = (from + to - markerWidth) / 2;
            return (
              <View
                key={event.id}
                className="absolute items-center justify-center rounded-full border-2 border-surface"
                style={{
                  // Centered, and kept whole at either end of the day.
                  left: Math.min(width - markerWidth, Math.max(0, left)),
                  width: markerWidth,
                  height: MARKER_SIZE,
                  backgroundColor: EVENT_STYLES[event.kind].color,
                }}
              >
                <Icon
                  name={EVENT_STYLES[event.kind].icon}
                  size={12}
                  color="#ffffff"
                />
              </View>
            );
          })}
        </View>
      ) : null}

      {width > 0 ? (
        <View className="mt-1" style={{ height: 16 }}>
          {HOUR_MARKS.map((hour) => {
            const ms = dayStart + hour * HOUR_MS;
            return (
              <Text
                key={hour}
                numberOfLines={1}
                className="absolute text-text-muted text-center"
                style={{
                  left: dayFraction(ms, points) * width - HOUR_LABEL_WIDTH / 2,
                  width: HOUR_LABEL_WIDTH,
                  fontSize: 10,
                }}
              >
                {formatClock(ms)}
              </Text>
            );
          })}
        </View>
      ) : null}
    </View>
  );
};

interface StatProps {
  title: string;
  value: number;
  color: string;
  word: string;
  details: (string | null)[];
}

const Stat: React.FC<StatProps> = ({ title, value, color, word, details }) => (
  <View className="flex-1">
    <View
      accessible
      accessibilityLabel={`${title}: ${formatLocalizedNumber(value)}, ${word}`}
    >
      <Text className="text-text-secondary text-xs">{title}</Text>
      <View className="flex-row items-baseline gap-1.5">
        <Text className="text-text-primary text-4xl font-bold">
          {formatLocalizedNumber(value)}
        </Text>
        <View
          className="rounded-full"
          style={{ width: 9, height: 9, backgroundColor: color }}
        />
        <Text className="text-text-primary text-sm font-medium">{word}</Text>
      </View>
    </View>
    {details.map((detail) =>
      detail ? (
        <Text key={detail} className="text-text-secondary text-xs">
          {detail}
        </Text>
      ) : null
    )}
  </View>
);

/** One sleep or workout, with the points it charged or drained. */
const FactorRow: React.FC<{ event: BodyBatteryEvent }> = ({ event }) => {
  const { t } = useTranslation();
  const { icon, color } = EVENT_STYLES[event.kind];
  return (
    <View
      accessible
      className="bg-raised flex-row items-center gap-3 rounded-xl px-3 py-2"
    >
      <View
        className="items-center justify-center rounded-full"
        style={{ width: 28, height: 28, backgroundColor: color }}
      >
        <Icon name={icon} size={14} color="#ffffff" />
      </View>
      <View className="flex-1">
        <Text
          className="text-text-primary text-sm font-medium"
          numberOfLines={1}
        >
          {eventLabel(t, event)}
        </Text>
        <Text className="text-text-secondary text-xs">
          {formatSleepDuration(event.seconds, t)}
        </Text>
      </View>
      {event.change !== null ? (
        <Text className="text-text-primary text-lg font-semibold">
          {formatLocalizedNumber(event.change, { signDisplay: 'exceptZero' })}
        </Text>
      ) : null}
    </View>
  );
};

interface BodyBatteryStressViewProps {
  day: BodyBatteryStressDay;
  formatClock: (ms: number) => string;
}

/** Draws a day; split from the card so it can be tested without the query. */
export const BodyBatteryStressView: React.FC<BodyBatteryStressViewProps> = ({
  day,
  formatClock,
}) => {
  const { t } = useTranslation();
  const { bodyBattery, stress, points, events } = day;
  const factors = events.filter((event) => !event.endsLater);
  const sources = [
    ...new Set(
      [bodyBattery?.source, stress?.source]
        .filter((source) => source !== undefined)
        .map(sourceDisplayName)
    ),
  ];
  // Without readings through the day there is no latest level, only the peak.
  const batteryValue = bodyBattery?.latest?.value ?? bodyBattery?.highest;

  return (
    <View
      testID="body-battery-stress-card"
      className="bg-surface rounded-xl p-4 mb-3 shadow-sm"
    >
      <View className="flex-row items-center justify-between mb-3">
        <Text className="font-bold text-text-secondary">
          {t('bodyBatteryStress.title', {
            defaultValue: 'Body Battery & Stress',
          })}
        </Text>
        <Text className="text-text-muted text-xs">{sources.join(' · ')}</Text>
      </View>

      <View className="flex-row gap-3">
        {bodyBattery && batteryValue != null ? (
          <Stat
            title={t('bodyBatteryStress.bodyBattery', {
              defaultValue: 'Body Battery',
            })}
            value={batteryValue}
            color={LEVEL_COLORS[bodyBatteryLevel(batteryValue)]}
            word={levelLabel(t, bodyBatteryLevel(batteryValue))}
            details={[
              bodyBattery.latest
                ? t('bodyBatteryStress.asOf', {
                    defaultValue: 'At {{time}}',
                    time: formatClock(bodyBattery.latest.atMs),
                  })
                : t('bodyBatteryStress.dayPeak', {
                    defaultValue: "The day's peak",
                  }),
              bodyBattery.charged !== null && bodyBattery.drained !== null
                ? t('bodyBatteryStress.chargedDrained', {
                    defaultValue: '+{{charged}} / -{{drained}}',
                    charged: formatLocalizedNumber(bodyBattery.charged),
                    drained: formatLocalizedNumber(bodyBattery.drained),
                  })
                : null,
            ]}
          />
        ) : null}
        {stress ? (
          <Stat
            title={t('bodyBatteryStress.stress', { defaultValue: 'Stress' })}
            value={stress.average}
            color={BAND_COLORS[stressBand(stress.average)]}
            word={bandLabel(t, stressBand(stress.average))}
            details={[
              t('bodyBatteryStress.dayAverage', {
                defaultValue: 'Average for the day',
              }),
              stress.highest !== null
                ? t('bodyBatteryStress.max', {
                    defaultValue: 'Max {{value}}',
                    value: formatLocalizedNumber(stress.highest),
                  })
                : null,
            ]}
          />
        ) : null}
      </View>

      {points.length > 0 ? (
        <View className="mt-3">
          <LevelsChart day={day} formatClock={formatClock} />
          <View className="flex-row flex-wrap justify-center gap-x-3 gap-y-1 mt-2">
            {bodyBattery?.latest ? (
              <View className="flex-row items-center gap-1.5">
                <View
                  className="bg-text-primary rounded-full"
                  style={{ width: 14, height: 3 }}
                />
                <Text className="text-text-secondary text-xs">
                  {t('bodyBatteryStress.bodyBattery', {
                    defaultValue: 'Body Battery',
                  })}
                </Text>
              </View>
            ) : null}
            {stress?.bandSeconds
              ? STRESS_BANDS.map((band) => (
                  <View key={band} className="flex-row items-center gap-1.5">
                    <View
                      className="rounded-full"
                      style={{
                        width: 8,
                        height: 8,
                        backgroundColor: BAND_COLORS[band],
                      }}
                    />
                    <Text className="text-text-secondary text-xs">
                      {bandLabel(t, band)}{' '}
                      {formatSleepDuration(stress.bandSeconds?.[band], t)}
                    </Text>
                  </View>
                ))
              : null}
          </View>
        </View>
      ) : null}

      {factors.length > 0 ? (
        <View className="mt-3 gap-2">
          {factors.map((event) => (
            <FactorRow key={event.id} event={event} />
          ))}
        </View>
      ) : null}
    </View>
  );
};

/**
 * The Dashboard's Body Battery and stress for the day it shows, as a watch
 * reported them. Nothing is drawn for a day without either, so an account
 * without such a watch never sees the card.
 */
const BodyBatteryStressCard: React.FC = () => {
  const visible = useAppPreferencesStore((s) => s.bodyBatteryStressCardVisible);
  const date = useDiaryDateStore((s) => s.selectedDate);
  const { preferences } = usePreferences();
  const { day, timeZone } = useBodyBatteryStress(date, visible);
  if (!day) return null;
  return (
    <BodyBatteryStressView
      day={day}
      formatClock={(ms) =>
        formatDateToTimeLabel(
          new Date(ms),
          preferences?.time_format,
          undefined,
          timeZone
        )
      }
    />
  );
};

export default BodyBatteryStressCard;
