import React from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, ScrollView, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import {
  POWER_CURVE_DURATIONS,
  activityStreamPace,
  buildActivityStreams,
  withHeartRateSamples,
  classifyActivitySport,
  resolvedHeartRateZonesFromResponse,
  runningPartOfLaps,
  storedZone2Bounds,
  zone2ShareOfRun,
  type ActivitySport,
  powerCurve,
  trackHasPower,
  type ExerciseEntryResponse,
} from '@workspace/shared';

import { useScreenHeader } from '../hooks/useScreenHeader';
import { useCardioSessionDetail } from '../hooks/useCardioSessionDetail';
import { useHeartRateZones } from '../hooks/useHeartRateZones';
import { useBestEfforts } from '../hooks/useBestEfforts';
import { formatLocalizedNumber, getAppLocale } from '../localization';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import {
  METERS_PER_KM,
  METERS_PER_MILE,
  formatPace,
  paceSecondsPerUnit,
} from '../utils/gpsRecording';
import {
  averageStreamSpeedMps,
  fallbackHeartRateZoneRows,
  paceSeriesFromDistance,
  paceSeriesFromTrack,
  splitsFromTrack,
} from '../utils/cardioSession';
import { isRunSession, runBestEfforts } from '../utils/bestEfforts';
import { toFiniteNumber } from '../utils/numericInput';
import { useTemperatureUnit } from '../hooks/useTemperatureUnit';
import {
  bpmText,
  sessionStats,
  type CardioSessionItem,
} from '../utils/cardioSessionStats';
import Button from '../components/ui/Button';
import { shareRouteAsGpx } from '../services/gpxExport';
import { saveActivityAsRoute } from '../services/routeService';
import RouteMap from '../components/exerciseStats/RouteMap';
import TrimActivityRow from '../components/TrimActivityRow';
import HeartRateChart from '../components/exerciseStats/HeartRateChart';
import PaceChart from '../components/exerciseStats/PaceChart';
import ActivityTelemetryCharts from '../components/exerciseStats/ActivityTelemetryCharts';
import SplitsTable from '../components/recording/SplitsTable';
import { rateDisplay } from '../utils/rideSpeed';
import LapsTable from '../components/exerciseStats/LapsTable';
import { lapRows } from '../utils/activityLaps';
import RunBestEfforts from '../components/exerciseStats/RunBestEfforts';
import HeartRateZones from '../components/exerciseStats/HeartRateZones';
import RunningPowerCard from '../components/exerciseStats/RunningPowerCard';
import CyclingPowerCard from '../components/exerciseStats/CyclingPowerCard';
import RunningDynamicsCard from '../components/exerciseStats/RunningDynamicsCard';
import ProgramWorkoutBadge from '../components/recording/ProgramWorkoutBadge';
import FitnessTestBadge from '../components/recording/FitnessTestBadge';
import ActivityFitnessTestCard from '../components/recording/ActivityFitnessTestCard';
import { LinkSyncedWorkoutForEntry } from '../components/LinkSyncedWorkoutCard';
import ShoePickerCard from '../components/ShoePickerCard';
import Vo2EstimateForEntry from '../components/Vo2EstimateForEntry';
import { WorkoutNotesForEntry } from '../components/WorkoutNotesCard';
import { cardioSessionDetailQueryKey } from '../hooks/queryKeys';
import type { RootStackScreenProps } from '../types/navigation';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { usePowerCurve } from '../hooks/usePowerCurve';
import RidePowerCurveCard from '../components/exerciseStats/RidePowerCurveCard';

type CardioSessionScreenProps = RootStackScreenProps<'CardioSession'>;

const ON_FOOT_SPORTS: ReadonlySet<ActivitySport> = new Set([
  'running',
  'walking',
  'hiking',
]);
const Card: React.FC<{ title: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
    <Text className="text-text-primary text-base font-bold mb-3">{title}</Text>
    {children}
  </View>
);

const CardioSessionScreen: React.FC<CardioSessionScreenProps> = ({
  navigation,
  route,
}) => {
  const { session, distanceUnit, diaryEntry } = route.params;
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [savingNote, setSavingNote] = React.useState(false);
  const [savingLink, setSavingLink] = React.useState(false);
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');

  const header = useScreenHeader({
    title: session.exerciseName,
    // The native iOS header only takes a title through nativeTitle; without
    // it the route's static "Cardio Session" shows instead.
    nativeTitle: session.exerciseName,
    left: { kind: 'back' },
    // A run or walk made in the app opens here from the diary; its editor is
    // the activity screen, which this hands over to. Hide while a note or
    // link save is pending so the editor cannot open with stale values.
    right:
      diaryEntry && !savingNote && !savingLink
        ? {
            kind: 'text',
            label: t('common.edit', { defaultValue: 'Edit' }),
            role: 'secondary',
            onPress: () => {
              const cached = queryClient.getQueryData<ExerciseEntryResponse>(
                cardioSessionDetailQueryKey('entry', diaryEntry.id)
              );
              navigation.replace('ActivityDetail', {
                session: cached
                  ? {
                      ...diaryEntry,
                      // A linked workout can show another copy's recording;
                      // its notes stay with that copy.
                      ...(diaryEntry.id === session.id
                        ? { notes: cached.notes }
                        : {}),
                      // A link made on this screen since the diary was read.
                      calorie_link_resolution: cached.calorie_link_resolution,
                      calorie_link_role: cached.calorie_link_role,
                      calories_applied: cached.calories_applied,
                    }
                  : diaryEntry,
              });
            },
            accessibilityLabel: t('activityDetail.accessibility.edit', {
              defaultValue: 'Edit activity',
            }),
            identifier: 'cardio-session-edit',
          }
        : null,
  });

  const detail = useCardioSessionDetail(session.id, session.entryDate);
  const temperatureUnit = useTemperatureUnit();
  const energyUnit = useEnergyUnit();
  const exportGpx = async () => {
    try {
      await shareRouteAsGpx({
        name: session.exerciseName,
        day: session.entryDate.slice(0, 10),
        points: detail.route,
      });
    } catch {
      Toast.show({
        type: 'error',
        text1: t('exerciseStatistics.cardio.exportGpxFailed', {
          defaultValue: 'Could not export the route',
        }),
      });
    }
  };
  const [savingRoute, setSavingRoute] = React.useState(false);
  const saveAsRoute = () => {
    setSavingRoute(true);
    void saveActivityAsRoute(session.id)
      .then((saved) => {
        Toast.show({
          type: 'success',
          text1: t('routes.savedAsRoute', { defaultValue: 'Saved to Routes' }),
        });
        navigation.navigate('RouteDetail', { id: saved.id });
      })
      .catch(() => {
        Toast.show({
          type: 'error',
          text1: t('routes.saveAsRouteFailed', {
            defaultValue: 'Could not save the route',
          }),
        });
      })
      .finally(() => setSavingRoute(false));
  };
  const [year, month, day] = session.entryDate
    .slice(0, 10)
    .split('-')
    .map(Number);
  const dateText = new Date(
    year ?? 1970,
    (month ?? 1) - 1,
    day ?? 1
  ).toLocaleDateString(getAppLocale(), {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  const unitMeters = distanceUnit === 'miles' ? METERS_PER_MILE : METERS_PER_KM;
  const paceSeries = React.useMemo(
    () =>
      // The whole track, not only the route: an indoor run's readings carry
      // the watch's own distance.
      detail.track.length > 0
        ? paceSeriesFromTrack(detail.track, unitMeters)
        : paceSeriesFromDistance(detail.distanceSeries ?? [], unitMeters),
    [detail.track, detail.distanceSeries, unitMeters]
  );
  const splits = React.useMemo(
    () =>
      detail.route.length > 1
        ? splitsFromTrack(detail.route, unitMeters, detail.heartRate)
        : [],
    [detail.route, detail.heartRate, unitMeters]
  );
  const isRun = isRunSession(session);
  const runEfforts = React.useMemo(
    () => (isRun ? runBestEfforts(detail.route) : []),
    [isRun, detail.route]
  );
  const board = useBestEfforts(isRun && runEfforts.length > 0);

  // The session item carries no sport; its name and category decide, as on
  // the other cardio screens. Overlays are remembered per sport.
  const sport = classifyActivitySport({
    exerciseName: session.exerciseName,
    category: session.category,
    notes: session.notes,
  }).sport;
  // A ride with power in its track gets its power curve, set against the
  // person's recent bests.
  const isRide = sport === 'cycling';
  const rideCurve = React.useMemo(
    () =>
      isRide && trackHasPower(detail.route) ? powerCurve(detail.route) : null,
    [isRide, detail.route]
  );
  const powerBests = usePowerCurve(rideCurve != null);
  const rate = rateDisplay(t, isRide, distanceUnit);
  const paceUnitLabel =
    distanceUnit === 'miles'
      ? t('exerciseStatistics.cardio.perMile', { defaultValue: '/mi' })
      : t('exerciseStatistics.cardio.perKm', { defaultValue: '/km' });

  // Grade-adjusted pace models moving on foot; a ride has none.
  const onFoot = ON_FOOT_SPORTS.has(sport);
  // Heart rate the watch stored apart from the track still reaches the
  // charts and the power card; with no track at all it becomes the track.
  const mergedTrack = React.useMemo(
    () => withHeartRateSamples(detail.track, detail.heartRate),
    [detail.track, detail.heartRate]
  );
  const streams = React.useMemo(
    () => buildActivityStreams(mergedTrack, { gradeAdjust: onFoot }),
    [mergedTrack, onFoot]
  );
  const rawSessionAvgSpeedMps = toFiniteNumber(
    (session as CardioSessionItem).avgSpeedMps
  );
  const sessionAvgSpeedMps =
    rawSessionAvgSpeedMps > 0 ? rawSessionAvgSpeedMps : null;
  const rawDiaryAvgSpeedMps = toFiniteNumber(diaryEntry?.avg_speed_mps);
  const diaryAvgSpeedMps = rawDiaryAvgSpeedMps > 0 ? rawDiaryAvgSpeedMps : null;
  const hasSessionDistance =
    (session.distanceMeters != null && session.distanceMeters > 0) ||
    (session.distanceFormatted != null && session.distanceFormatted > 0);
  const streamAvgSpeedMps = React.useMemo(() => {
    if (
      sessionAvgSpeedMps != null ||
      diaryAvgSpeedMps != null ||
      hasSessionDistance
    ) {
      return null;
    }
    return averageStreamSpeedMps(streams);
  }, [sessionAvgSpeedMps, diaryAvgSpeedMps, hasSessionDistance, streams]);
  const sessionForStats: CardioSessionItem = React.useMemo(() => {
    const resolvedSpeed =
      sessionAvgSpeedMps ?? diaryAvgSpeedMps ?? streamAvgSpeedMps;
    if (
      resolvedSpeed == null ||
      resolvedSpeed === (session as CardioSessionItem).avgSpeedMps
    ) {
      return session;
    }
    return { ...session, avgSpeedMps: resolvedSpeed };
  }, [session, sessionAvgSpeedMps, diaryAvgSpeedMps, streamAvgSpeedMps]);
  const stats = sessionStats(
    t,
    sessionForStats,
    distanceUnit,
    temperatureUnit,
    energyUnit
  );
  // Pace and heart rate fall back to the older charts when the track lacks
  // them: an indoor session's distance series, or the day's stored samples.
  // Pace counts only when a reading survives the display unit's cutoff.
  const streamPace =
    streams.available.includes('pace') &&
    streams.points.some(
      (point) => activityStreamPace(point.speed, unitMeters) != null
    );
  const streamMetrics = streams.available.filter(
    (metric) => metric !== 'pace' || streamPace
  );
  const streamHeartRate = streams.available.includes('heartRate');
  // "Best" on the telemetry pace chart comes from the points it plots.
  const bestPaceSeconds = streams.points.reduce<number | null>(
    (best, point) => {
      const pace = activityStreamPace(point.speed, unitMeters);
      return pace != null && (best == null || pace < best) ? pace : best;
    },
    null
  );
  const laps = React.useMemo(() => lapRows(detail.laps), [detail.laps]);
  // The active laps only; worth showing when a warm-up, recovery or cool-down
  // lap was left out of them.
  const runningPart = React.useMemo(
    () => (isRun ? runningPartOfLaps(detail.laps) : null),
    [isRun, detail.laps]
  );
  const runningPace = runningPart?.leavesOutLaps
    ? paceSecondsPerUnit(
        runningPart.distanceMeters,
        runningPart.seconds,
        unitMeters
      )
    : null;
  const [selectedLap, setSelectedLap] = React.useState<number | null>(null);
  // The point under a finger on the charts, marked on the route.
  const [routeHighlight, setRouteHighlight] = React.useState<{
    lat: number;
    lon: number;
  } | null>(null);
  const validHeartRate = detail.heartRate.filter(
    (p) => Number.isFinite(p.bpm) && p.bpm > 0
  );
  const minHeartRate =
    validHeartRate.length > 0
      ? validHeartRate.reduce((min, p) => Math.min(min, p.bpm), Infinity)
      : 0;
  const peak = detail.heartRate.reduce((max, p) => Math.max(max, p.bpm), 0);
  const average =
    detail.heartRate.length > 0
      ? detail.heartRate.reduce((sum, p) => sum + p.bpm, 0) /
        detail.heartRate.length
      : 0;

  // Stored exercise_entry_hr_zones win whenever present; when empty (e.g.
  // workouts whose HR came only from all-day samples), derive a fallback
  // 5-zone breakdown using the user's resolved HR zones.
  const needsFallbackZones =
    !detail.isZonesLoading &&
    detail.zones.length === 0 &&
    detail.heartRate.length > 1;
  const { zones: userHeartRateZones, isLoading: isUserHeartRateZonesLoading } =
    useHeartRateZones(needsFallbackZones || (isRun && detail.laps.length > 0));
  const displayZones = React.useMemo(() => {
    if (detail.zones.length > 0) return detail.zones;
    if (!needsFallbackZones || isUserHeartRateZonesLoading) return [];
    const resolved = resolvedHeartRateZonesFromResponse(userHeartRateZones);
    return fallbackHeartRateZoneRows(detail.heartRate, resolved.floors);
  }, [
    detail.zones,
    detail.heartRate,
    needsFallbackZones,
    isUserHeartRateZonesLoading,
    userHeartRateZones,
  ]);
  const zone2Share = React.useMemo(() => {
    if (!isRun) return null;
    // The run's own stored zones, as the chart draws them, come first.
    const stored = storedZone2Bounds(detail.zones);
    if (!stored && !userHeartRateZones) return null;
    return zone2ShareOfRun(
      detail.laps,
      detail.heartRate,
      userHeartRateZones
        ? resolvedHeartRateZonesFromResponse(userHeartRateZones)
        : null,
      stored
    );
  }, [isRun, userHeartRateZones, detail.zones, detail.laps, detail.heartRate]);

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        showsVerticalScrollIndicator={false}
      >
        <Text className="text-text-secondary text-sm mb-3">{dateText}</Text>

        <ProgramWorkoutBadge entryId={session.id} />
        <FitnessTestBadge entryId={session.id} unit={distanceUnit} />

        {stats.length > 0 ? (
          <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm flex-row flex-wrap">
            {stats.map((stat) => (
              <View key={stat.key} className="w-1/2 py-1.5">
                <Text className="text-text-secondary text-xs">
                  {stat.label}
                </Text>
                <Text className="text-text-primary text-base font-semibold">
                  {stat.value}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <Button
          variant="secondary"
          className="mb-4 py-3 items-center"
          testID="share-as-image"
          onPress={() =>
            navigation.navigate('ActivityShare', {
              session: sessionForStats,
              distanceUnit,
            })
          }
        >
          {t('exerciseStatistics.cardio.shareImage', {
            defaultValue: 'Share as image',
          })}
        </Button>
        {/* A linked workout can show the other copy's recording; its link is
            changed from the copy the diary row stands for. */}
        <LinkSyncedWorkoutForEntry
          exerciseEntryId={diaryEntry?.id ?? session.id}
          onSavingChange={setSavingLink}
        />
        <TrimActivityRow entryId={session.id} />
        <ShoePickerCard exerciseEntryId={session.id} />
        <Vo2EstimateForEntry exerciseEntryId={session.id} />
        <ActivityFitnessTestCard
          exerciseEntryId={session.id}
          unit={distanceUnit}
        />
        <WorkoutNotesForEntry
          exerciseEntryId={session.id}
          onSavingChange={setSavingNote}
        />

        {/* A duration-only workout (a jump rope) has no distance, so no route. */}
        {(session.modality ?? 'duration_distance') !== 'duration' ? (
          <Card
            title={t('exerciseStatistics.cardio.route', {
              defaultValue: 'Route',
            })}
          >
            {detail.isRouteLoading ? (
              <ActivityIndicator />
            ) : detail.route.length > 1 ? (
              <>
                <RouteMap
                  points={detail.route}
                  highlight={routeHighlight}
                  accessibilityLabel={t('exerciseStatistics.cardio.routeA11y', {
                    defaultValue:
                      'Route of this workout, from the green dot to the red ring',
                  })}
                />
                <Button
                  variant="link"
                  testID="export-gpx"
                  onPress={() => void exportGpx()}
                >
                  {t('exerciseStatistics.cardio.exportGpx', {
                    defaultValue: 'Export GPX',
                  })}
                </Button>
                <Button
                  variant="link"
                  testID="save-as-route"
                  loading={savingRoute}
                  onPress={saveAsRoute}
                >
                  {t('routes.saveAsRoute', { defaultValue: 'Save as route' })}
                </Button>
              </>
            ) : (
              <Text className="text-text-secondary text-sm">
                {t('exerciseStatistics.cardio.noRouteStored', {
                  defaultValue:
                    'No GPS route stored. Indoor workouts do not have one, and a workout synced from another app only has a route if that app shared it.',
                })}
              </Text>
            )}
          </Card>
        ) : null}

        {streamMetrics.length > 0 ? (
          <ActivityTelemetryCharts
            streams={streams}
            sport={sport}
            distanceUnit={distanceUnit}
            unitMeters={unitMeters}
            metrics={streamMetrics.filter(
              (metric) => metric !== 'gradeAdjustedPace'
            )}
            overlayMetrics={streamMetrics}
            bestPaceSeconds={bestPaceSeconds}
            laps={laps}
            selectedLap={selectedLap}
            onScrub={setRouteHighlight}
          />
        ) : null}

        {runEfforts.length > 0 ? (
          <RunBestEfforts
            efforts={runEfforts}
            distanceUnit={distanceUnit}
            board={board.efforts}
            activityId={session.id}
          />
        ) : null}

        {!streamPace && paceSeries.length >= 2 ? (
          <Card
            title={
              isRide
                ? t('exerciseStatistics.cardio.speed', {
                    defaultValue: 'Speed',
                  })
                : t('exerciseStatistics.cardio.pace', { defaultValue: 'Pace' })
            }
          >
            <View className="flex-row mb-2">
              <Text className="text-text-secondary text-sm mr-4">
                {t('exerciseStatistics.cardio.bestPace', {
                  defaultValue: 'Best {{value}}',
                  value: rate.text(
                    Math.min(...paceSeries.map((p) => p.paceSeconds))
                  ),
                })}
              </Text>
            </View>
            <PaceChart
              data={paceSeries}
              asSpeed={isRide}
              xAxisCaption={
                distanceUnit === 'miles'
                  ? t('exerciseStatistics.cardio.milesAxis', {
                      defaultValue: 'Miles from start',
                    })
                  : t('exerciseStatistics.cardio.kilometersAxis', {
                      defaultValue: 'Kilometers from start',
                    })
              }
            />
          </Card>
        ) : null}

        {rideCurve ? (
          <Card title={t('powerCurve.title', { defaultValue: 'Power Curve' })}>
            <RidePowerCurveCard
              activityId={session.id}
              durations={POWER_CURVE_DURATIONS}
              curve={rideCurve}
              bests={powerBests.data}
            />
          </Card>
        ) : null}

        {splits.length > 0 ? (
          <Card
            title={t('exerciseStatistics.cardio.splits', {
              defaultValue: 'Splits',
            })}
          >
            <SplitsTable
              splits={splits}
              asSpeed={isRide}
              unitMeters={unitMeters}
              unit={distanceUnit}
            />
          </Card>
        ) : null}

        {laps.length > 0 || runningPace != null ? (
          <Card
            title={t('exerciseStatistics.cardio.laps', {
              defaultValue: 'Laps',
            })}
          >
            {runningPace != null ? (
              <Text
                testID="running-pace"
                className="text-text-secondary text-sm mb-2"
              >
                {t('exerciseStatistics.cardio.runningPace', {
                  defaultValue:
                    'Running pace {{value}}, without warm-up, recovery and cool-down laps',
                  value: `${formatPace(runningPace)} ${paceUnitLabel}`,
                })}
              </Text>
            ) : null}
            {laps.length > 0 ? (
              <LapsTable
                laps={laps}
                unitMeters={unitMeters}
                distanceUnitLabel={
                  distanceUnit === 'miles'
                    ? t('exerciseStatistics.cardio.unitMi', {
                        defaultValue: 'mi',
                      })
                    : t('exerciseStatistics.cardio.unitKm', {
                        defaultValue: 'km',
                      })
                }
                paceUnitLabel={isRide ? rate.unit : paceUnitLabel}
                asSpeed={isRide}
                selectedLap={selectedLap}
                onSelectLap={setSelectedLap}
              />
            ) : null}
          </Card>
        ) : null}

        {!streamHeartRate ? (
          <Card
            title={t('exerciseStatistics.cardio.heartRate', {
              defaultValue: 'Heart Rate',
            })}
          >
            {detail.isHeartRateLoading ? (
              <ActivityIndicator />
            ) : detail.heartRate.length > 0 ? (
              <>
                <View className="flex-row flex-wrap mb-2">
                  {minHeartRate > 0 ? (
                    <Text className="text-text-secondary text-sm mr-4">
                      {t('exerciseStatistics.cardio.minimum', {
                        defaultValue: 'Min {{value}}',
                        value: bpmText(t, minHeartRate),
                      })}
                    </Text>
                  ) : null}
                  <Text className="text-text-secondary text-sm mr-4">
                    {t('exerciseStatistics.cardio.average', {
                      defaultValue: 'Avg {{value}}',
                      value: bpmText(t, average),
                    })}
                  </Text>
                  <Text className="text-text-secondary text-sm">
                    {t('exerciseStatistics.cardio.peak', {
                      defaultValue: 'Max {{value}}',
                      value: bpmText(t, peak),
                    })}
                  </Text>
                </View>
                <HeartRateChart
                  data={detail.heartRate}
                  xAxisCaption={t('exerciseStatistics.cardio.minutesAxis', {
                    defaultValue: 'Minutes from start',
                  })}
                />
              </>
            ) : session.avgHeartRate != null && session.avgHeartRate > 0 ? (
              <Text className="text-text-secondary text-sm">
                {t('exerciseStatistics.cardio.onlyAverage', {
                  defaultValue:
                    'Average heart rate {{value}}. Beat-by-beat samples were not stored.',
                  value: bpmText(t, session.avgHeartRate),
                })}
              </Text>
            ) : (
              <Text className="text-text-secondary text-sm">
                {t('exerciseStatistics.cardio.noHeartRate', {
                  defaultValue: 'No heart-rate samples for this workout.',
                })}
              </Text>
            )}
          </Card>
        ) : null}

        {displayZones.length > 0 || zone2Share ? (
          <Card
            title={t('exerciseStatistics.cardio.zones', {
              defaultValue: 'Heart Rate Zones',
            })}
          >
            {displayZones.length > 0 ? (
              <HeartRateZones zones={displayZones} />
            ) : null}
            {zone2Share ? (
              <Text
                testID="zone2-share"
                className="text-text-secondary text-sm mt-1"
              >
                {t('exerciseStatistics.cardio.zone2Share', {
                  defaultValue:
                    'While running: {{inZone}}% in Zone 2 ({{lower}} to {{upper}} bpm), {{above}}% above it and {{below}}% below it.',
                  inZone: formatLocalizedNumber(zone2Share.inZonePercent),
                  above: formatLocalizedNumber(zone2Share.abovePercent),
                  below: formatLocalizedNumber(zone2Share.belowPercent),
                  lower: formatLocalizedNumber(zone2Share.lowerBpm),
                  upper: formatLocalizedNumber(zone2Share.upperBpm),
                })}
              </Text>
            ) : null}
          </Card>
        ) : null}

        {isRun ? <RunningPowerCard points={mergedTrack} /> : null}
        {isRide ? (
          <CyclingPowerCard
            points={mergedTrack}
            entryDate={session.entryDate.slice(0, 10)}
          />
        ) : null}
        {isRun ? (
          <RunningDynamicsCard
            points={mergedTrack}
            distanceUnit={distanceUnit}
          />
        ) : null}
      </ScrollView>
    </View>
  );
};

export default CardioSessionScreen;
