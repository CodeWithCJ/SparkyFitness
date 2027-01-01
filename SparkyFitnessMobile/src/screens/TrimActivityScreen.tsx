import React, { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  deriveGpsTrackMetrics,
  formatRaceTime,
  trimRatios,
  MIN_TRIMMED_SECONDS,
  type ActivityTrimState,
} from '@workspace/shared';
import Button from '../components/ui/Button';
import StatusView from '../components/StatusView';
import PercentSlider from '../components/PercentSlider';
import RouteMap from '../components/exerciseStats/RouteMap';
import { useTrimActivity, useTrimState } from '../hooks/useActivityTrim';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { distanceFromKm } from '../utils/unitConversions';
import { formatLocalizedNumber } from '../localization';
import type { RootStackScreenProps } from '../types/navigation';

const BARS = 60;
const STEP_SECONDS = 10;

const TrimEditor: React.FC<{
  state: ActivityTrimState;
  saving: boolean;
  onSave: (window: { keep_from: string; keep_to: string }) => void;
}> = ({ state, saving, onSave }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { preferences } = usePreferences();
  const unit = (preferences?.default_distance_unit as 'km' | 'miles') ?? 'km';
  const points = useMemo(
    () => deriveGpsTrackMetrics(state.points),
    [state.points]
  );
  const startMs = Date.parse(points[0]?.t ?? '');
  const seconds = useMemo(
    () => points.map((p) => (Date.parse(p.t) - startMs) / 1000),
    [points, startMs]
  );
  const total = seconds[seconds.length - 1] ?? 0;
  const secondsAt = (instant: string | null | undefined, fallback: number) =>
    instant ? (Date.parse(instant) - startMs) / 1000 : fallback;

  // Opens on the current trim, else on the suggested end.
  const [from, setFrom] = useState(() => secondsAt(state.keep_from, 0));
  const [to, setTo] = useState(() =>
    secondsAt(state.keep_to ?? state.suggestion?.at, total)
  );

  const firstKept = Math.max(
    0,
    seconds.findIndex((s) => s >= from)
  );
  const lastKept = seconds.reduce(
    (last, s, index) => (s <= to ? index : last),
    firstKept
  );
  const window = {
    keep_from: points[firstKept]?.t ?? '',
    keep_to: points[lastKept]?.t ?? '',
  };
  const ratios = trimRatios(points, window);
  const distance =
    state.distance_km === null
      ? null
      : distanceFromKm(state.distance_km * ratios.distance, unit);
  const minutes =
    state.duration_minutes === null
      ? null
      : state.duration_minutes * ratios.time;

  // Speed over time as bars; the red ones are what a save removes.
  const bars = useMemo(() => {
    const speeds = Array.from({ length: BARS }, () => [] as number[]);
    points.forEach((p, i) => {
      const bar = Math.min(
        BARS - 1,
        Math.floor(((seconds[i] ?? 0) / Math.max(1, total)) * BARS)
      );
      speeds[bar]?.push(p.speed ?? 0);
    });
    const means = speeds.map((values) =>
      values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : 0
    );
    const top = Math.max(1, ...means);
    return means.map((mean) => mean / top);
  }, [points, seconds, total]);

  const changed =
    window.keep_from !== (state.keep_from ?? points[0]?.t) ||
    window.keep_to !== (state.keep_to ?? points[points.length - 1]?.t);
  const clock = (value: number) => formatRaceTime(Math.round(value));
  // The saved window runs between the retained samples, not the handles.
  const keptStart = Date.parse(points[firstKept]?.t ?? '');
  const keptEnd = Date.parse(points[lastKept]?.t ?? '');
  const tooShort = (keptEnd - keptStart) / 1000 < MIN_TRIMMED_SECONDS;
  const unitLabel =
    unit === 'miles'
      ? t('exerciseStatistics.cardio.unitMi', { defaultValue: 'mi' })
      : t('exerciseStatistics.cardio.unitKm', { defaultValue: 'km' });
  const paceLabel =
    unit === 'miles'
      ? t('exerciseStatistics.cardio.perMile', { defaultValue: '/mi' })
      : t('exerciseStatistics.cardio.perKm', { defaultValue: '/km' });
  const moveFrom = (next: number) =>
    setFrom(Math.max(0, Math.min(next, to - MIN_TRIMMED_SECONDS)));
  const moveTo = (next: number) =>
    setTo(Math.min(total, Math.max(next, from + MIN_TRIMMED_SECONDS)));

  const handle = (
    label: string,
    value: number,
    move: (next: number) => void
  ) => (
    <View className="mt-4">
      <View className="flex-row justify-between">
        <Text className="text-sm text-text-primary">{label}</Text>
        <Text className="text-sm text-text-secondary">{clock(value)}</Text>
      </View>
      <View className="flex-row items-center gap-2">
        <Button variant="ghost" onPress={() => move(value - STEP_SECONDS)}>
          {t('trimActivity.earlier', { defaultValue: '−10s' })}
        </Button>
        <View className="flex-1">
          <PercentSlider
            accessibilityLabel={label}
            value={total > 0 ? Math.round((value / total) * 100) : 0}
            onChange={(percent) => move((percent / 100) * total)}
          />
        </View>
        <Button variant="ghost" onPress={() => move(value + STEP_SECONDS)}>
          {t('trimActivity.later', { defaultValue: '+10s' })}
        </Button>
      </View>
    </View>
  );

  const figure = (label: string, value: string) => (
    <View className="flex-1 bg-surface rounded-xl p-3">
      <Text className="text-xs text-text-secondary">{label}</Text>
      <Text className="text-lg font-semibold text-text-primary">{value}</Text>
    </View>
  );

  const kept = points.slice(firstKept, lastKept + 1);

  return (
    <ScrollView
      className="flex-1"
      contentContainerClassName="p-4"
      contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
    >
      <Text className="text-sm text-text-secondary mb-3">
        {t('trimActivity.description', {
          defaultValue:
            'The red parts will be removed. You can undo this at any time.',
        })}
      </Text>
      {!state.trimmed && state.suggestion ? (
        <Text className="text-sm text-text-primary bg-surface rounded-xl p-3 mb-3">
          {state.suggestion.reason === 'too_fast'
            ? t('trimActivity.suggestedTooFast', {
                defaultValue:
                  'The end is faster than a person can run, so the end handle has been placed where that starts.',
              })
            : t('trimActivity.suggestedStopped', {
                defaultValue:
                  'The recording stays in one place at the end, so the end handle has been placed where you stopped.',
              })}
        </Text>
      ) : null}

      <RouteMap
        points={kept}
        accessibilityLabel={t('trimActivity.routeA11y', {
          defaultValue: 'The part of the route that will be kept',
        })}
      />

      <View
        className="flex-row items-end h-20 mt-3 gap-px"
        accessible
        accessibilityLabel={t('trimActivity.speedChart', {
          defaultValue: 'Speed over time',
        })}
      >
        {bars.map((height, index) => {
          const at = ((index + 0.5) / BARS) * total;
          const removed = at < from || at > to;
          return (
            <View
              key={index}
              className={`flex-1 ${removed ? 'bg-bg-danger' : 'bg-accent-primary'}`}
              style={{ height: `${Math.max(3, height * 100)}%` }}
            />
          );
        })}
      </View>

      {handle(
        t('trimActivity.start', { defaultValue: 'Start' }),
        from,
        moveFrom
      )}
      {handle(t('trimActivity.end', { defaultValue: 'End' }), to, moveTo)}

      <View className="flex-row gap-2 mt-4">
        {figure(
          t('trimActivity.distance', { defaultValue: 'Distance' }),
          distance === null
            ? '–'
            : `${formatLocalizedNumber(distance, { maximumFractionDigits: 2 })} ${unitLabel}`
        )}
        {figure(
          t('trimActivity.time', { defaultValue: 'Time' }),
          minutes === null ? '–' : clock(minutes * 60)
        )}
        {figure(
          t('trimActivity.pace', { defaultValue: 'Pace' }),
          distance && minutes
            ? `${clock((minutes * 60) / distance)} ${paceLabel}`
            : '–'
        )}
      </View>

      <Button
        className="mt-5"
        testID="save-trim"
        disabled={!changed || tooShort || saving}
        loading={saving}
        onPress={() => onSave(window)}
      >
        {t('common.save', { defaultValue: 'Save' })}
      </Button>
    </ScrollView>
  );
};

const TrimActivityScreen: React.FC<RootStackScreenProps<'TrimActivity'>> = ({
  navigation,
  route,
}) => {
  const { t } = useTranslation();
  const { entryId } = route.params;
  const { data: state, isLoading } = useTrimState(entryId);
  const { trim } = useTrimActivity(entryId);

  const header = useScreenHeader({
    title: t('screens.trimActivity', { defaultValue: 'Trim activity' }),
    nativeTitle: t('screens.trimActivity', { defaultValue: 'Trim activity' }),
    left: { kind: 'back' },
  });

  const body = () => {
    if (isLoading) {
      return (
        <StatusView
          loading
          title={t('common.loading', { defaultValue: 'Loading...' })}
        />
      );
    }
    if (!state?.can_trim) {
      return (
        <Text className="p-4 text-text-secondary">
          {t('trimActivity.unavailable', {
            defaultValue: 'This activity has no route to trim.',
          })}
        </Text>
      );
    }
    return (
      <TrimEditor
        state={state}
        saving={trim.isPending}
        onSave={(window) =>
          trim.mutate(window, { onSuccess: () => navigation.goBack() })
        }
      />
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      {body()}
    </View>
  );
};

export default TrimActivityScreen;
