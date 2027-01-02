import { ActivityCadenceChart } from '@/components/ExerciseCharts/ActivityCadenceChart';
import { ActivitySensorChart } from '@/components/ExerciseCharts/ActivitySensorChart';
import {
  ActivityDynamicsCard,
  ActivityPowerCard,
} from '@/components/ExerciseCharts/ActivityPowerDynamicsCards';
import { ActivityCyclingPowerCard } from '@/components/ExerciseCharts/ActivityCyclingPowerCard';
import { ActivityElevationChart } from '@/components/ExerciseCharts/ActivityElevationChart';
import { ActivityHeartRateChart } from '@/components/ExerciseCharts/ActivityHeartRateChart';
import { ActivityHeartRateZonesChart } from '@/components/ExerciseCharts/ActivityHeartRateZoneChart';
import { ActivityPaceChart } from '@/components/ExerciseCharts/ActivityPaceChart';
import { ActivityStatsGrid } from '@/components/ExerciseCharts/ActivityStatsGrid';
import ZoomableChart from '@/components/ZoomableChart';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useResolvedHeartRateZones } from '@/hooks/Settings/useHeartRateZones';
import { storedZoneMethodOf } from '@/utils/heartRateZoneLabels';
import {
  useActivityDetailsQuery,
  useExerciseEntryById,
  useGroupedWorkoutSession,
} from '@/hooks/Exercises/useExercises';
import {
  useWorkoutGpsPoints,
  useWorkoutLaps,
  useWorkoutHrZones,
  useHealthMetricSamples,
} from '@/hooks/useGenericHealth';
import {
  processChartData,
  processGpsPointsToChartData,
  extractUnsampledHeartRateSamples,
  extractUnsampledHeartRateSummary,
  getActivityIcon,
  getEventTypeLabel,
  readActivityStats,
  readActivityStatsFromRelational,
  formatDuration,
  formatPace,
  formatSpeed,
  computeElapsedAverageSpeedMps,
  paceMinPerUnit,
} from '@/utils/activityReportUtil';
import {
  convertMlToSelectedUnit,
  getEnergyUnitString,
} from '@/utils/nutritionCalculations';
import { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import ActivityReportLapTable from './ActivityReportLapTable';
import WorkoutSessionBreakdown from '@/components/ExerciseCharts/WorkoutSessionBreakdown';
import { useLinkedExercisesEntry } from '@/hooks/Exercises/useLinkedExercisesEntry';
import ActivityReportMap from './ActivityReportMap';
import TrimActivityControls from './TrimActivityControls';
import WorkoutReportVisualizer from './WorkoutReportVisualizer';
import { ChartDataPoint } from '@/types/reports';
import {
  HrSample,
  buildWorkoutHeartRateSeries,
  classifyActivitySport,
  computeTimeInZones,
  exerciseEntrySport,
  filterGpsTrackOutliers,
  pointsWithCoordinates,
  runningPartOfLaps,
  withHeartRateSamples,
  storedZone2Bounds,
  zone2ShareOfRun,
} from '@workspace/shared';

interface ActivityReportVisualizerProps {
  exerciseEntryId: string;
  providerName: string;
  /** `outdoor` is the cardio list: route map and heart-rate chart only. */
  variant?: 'full' | 'outdoor';
}

type XAxisMode = 'timeOfDay' | 'activityDuration' | 'distance';

interface RawHrZone {
  zoneNumber: number;
  zoneLowBoundary: number;
}

const ActivityReportVisualizer = ({
  exerciseEntryId,
  providerName,
  variant = 'full',
}: ActivityReportVisualizerProps) => {
  const { t } = useTranslation();
  const [xAxisMode, setXAxisMode] = useState<XAxisMode>('timeOfDay');
  const { data: exerciseEntry, isLoading: entryLoading } =
    useExerciseEntryById(exerciseEntryId);
  const { data: activityData, isLoading: activityLoading } =
    useActivityDetailsQuery(exerciseEntryId, providerName);
  const linkedDetails = useLinkedExercisesEntry(exerciseEntry);
  const { data: groupedSession, isLoading: sessionLoading } =
    useGroupedWorkoutSession(
      (
        exerciseEntry as
          { exercise_preset_entry_id?: string | null } | undefined
      )?.exercise_preset_entry_id ?? undefined
    );

  const {
    distanceUnit,
    convertDistance,
    loggingLevel,
    energyUnit,
    convertEnergy,
    water_display_unit,
    timezone,
  } = usePreferences();

  // useWorkoutGpsPoints returns one row for the whole workout (its `points`
  // array holds every trackpoint), not a list of point-rows.
  const { data: gpsRow, isLoading: gpsLoading } =
    useWorkoutGpsPoints(exerciseEntryId);
  const gpsPoints = gpsRow?.points;
  const entryRecord = exerciseEntry as
    | {
        entry_date?: string;
        entry_time?: string | null;
        record_timezone?: string | null;
        duration_minutes?: number | null;
        category?: string | null;
      }
    | undefined;
  const entryDateRaw = entryRecord?.entry_date;
  const entryDate = entryDateRaw ? String(entryDateRaw).slice(0, 10) : '';
  const sampleEndDate = entryDate
    ? new Date(Date.parse(`${entryDate}T00:00:00Z`) + 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10)
    : undefined;
  const { data: hrBuckets } = useHealthMetricSamples(
    'heart_rate',
    entryDate,
    sampleEndDate
  );
  const workoutHrSeries = useMemo(
    () =>
      buildWorkoutHeartRateSeries(
        hrBuckets,
        exerciseEntryId,
        entryRecord,
        timezone
      ).map((point): ChartDataPoint => ({
        timestamp: point.timestamp,
        activityDuration: point.elapsedMinutes,
        distance: 0,
        speed: 0,
        pace: 0,
        heartRate: point.bpm,
        runCadence: 0,
        elevation: null,
      })),
    [hrBuckets, exerciseEntryId, entryRecord, timezone]
  );
  // Running power and dynamics are for runs only; a ride's watts are not
  // classified against running critical power.
  const isRun = exerciseEntry
    ? exerciseEntrySport(exerciseEntry) === 'running'
    : false;
  const isRide = exerciseEntry
    ? exerciseEntrySport(exerciseEntry) === 'cycling'
    : false;
  const powerTrack = useMemo(
    () =>
      gpsPoints
        ? withHeartRateSamples(
            gpsPoints,
            workoutHrSeries.flatMap((point) =>
              point.heartRate
                ? [{ timestamp: point.timestamp, bpm: point.heartRate }]
                : []
            )
          )
        : undefined,
    [gpsPoints, workoutHrSeries]
  );
  const { data: dbLaps } = useWorkoutLaps(exerciseEntryId);
  const { data: dbHrZones, isLoading: hrZonesLoading } =
    useWorkoutHrZones(exerciseEntryId);
  const resolvedZones = useResolvedHeartRateZones(timezone);
  const zone2Share = useMemo(() => {
    if (!isRun || !dbLaps?.length) return null;
    // The run's own stored zones, as the chart above draws them, come first.
    const raw: unknown = activityData?.activity?.hr_in_timezones;
    let storedRows: Parameters<typeof storedZone2Bounds>[0] = [];
    if (dbHrZones?.length) {
      storedRows = dbHrZones.map((zone) => ({
        zone: zone.zone_index,
        lowerBpm: zone.zone_lower_bpm,
        upperBpm: zone.zone_upper_bpm,
      }));
    } else if (Array.isArray(raw)) {
      storedRows = raw.map((zone: RawHrZone) => ({
        zone: zone.zoneNumber,
        lowerBpm: zone.zoneLowBoundary,
        upperBpm: null,
      }));
    }
    const stored = storedZone2Bounds(storedRows);
    if (!stored && resolvedZones.isDefault) return null;
    const trackHr = (gpsPoints ?? []).flatMap((point) =>
      point.hr ? [{ timestamp: Date.parse(point.t), bpm: point.hr }] : []
    );
    const workoutHr = workoutHrSeries.flatMap((point) =>
      point.heartRate
        ? [{ timestamp: point.timestamp, bpm: point.heartRate }]
        : []
    );
    // The track's readings first; the workout series when they are too few.
    return (
      zone2ShareOfRun(dbLaps, trackHr, resolvedZones.resolved, stored) ??
      zone2ShareOfRun(dbLaps, workoutHr, resolvedZones.resolved, stored)
    );
  }, [
    isRun,
    dbLaps,
    dbHrZones,
    activityData,
    gpsPoints,
    workoutHrSeries,
    resolvedZones.isDefault,
    resolvedZones.resolved,
  ]);
  const zone2ShareLine = zone2Share ? (
    <p data-testid="zone2-share" className="text-sm text-muted-foreground">
      {t('reports.activityReport.zone2Share', {
        defaultValue:
          'While running: {{inZone}}% in Zone 2 ({{lower}} to {{upper}} bpm), {{above}}% above it and {{below}}% below it.',
        inZone: zone2Share.inZonePercent,
        above: zone2Share.abovePercent,
        below: zone2Share.belowPercent,
        lower: zone2Share.lowerBpm,
        upper: zone2Share.upperBpm,
      })}
    </p>
  ) : null;

  // `||` (not `&&`): render the loading state until every source has settled, so we
  // never flash a chart built from partial data while a slower query is still in flight.
  const loading =
    entryLoading || activityLoading || gpsLoading || sessionLoading;

  const effectiveLaps = useMemo(() => {
    if (dbLaps && dbLaps.length > 0) {
      return dbLaps.map((l) => ({
        lapIndex: l.lap_index,
        startTimeLocal: l.start_time ? String(l.start_time) : '',
        endTimeLocal: l.end_time ? String(l.end_time) : '',
        duration: l.duration_seconds,
        distance: l.distance_meters != null ? l.distance_meters / 1000 : 0,
        calories: l.calories ?? 0,
        averageHR: l.avg_heart_rate ?? 0,
        maxHR: l.max_heart_rate ?? 0,
        averageSpeed: l.avg_speed_mps ?? 0,
        maxSpeed: l.max_speed_mps ?? 0,
        averageRunCadence: l.avg_cadence ?? 0,
        elevationGain: l.elevation_gain_meters ?? 0,
        elevationLoss: l.elevation_loss_meters ?? 0,
        // 0 rather than null: the lap table treats 0 as "no data" and renders
        // N/A. Rows written before the moving-telemetry columns existed stay
        // null until a re-sync or the Garmin backfill repopulates them.
        averageMovingSpeed: l.avg_moving_speed_mps ?? 0,
        movingDuration: l.moving_time_seconds ?? 0,
        lapType: l.lap_type ?? null,
      }));
    }
    return activityData?.activity?.splits?.lapDTOs || [];
  }, [dbLaps, activityData]);

  const allChartData = useMemo(() => {
    if (gpsPoints && gpsPoints.length > 0) {
      return processGpsPointsToChartData(
        gpsPoints,
        convertDistance,
        distanceUnit
      );
    }
    const metrics = activityData?.activity?.details?.activityDetailMetrics;
    if (activityData && Array.isArray(metrics) && metrics.length > 0) {
      return processChartData(
        metrics,
        activityData,
        loggingLevel,
        convertDistance,
        distanceUnit
      );
    }
    return [];
  }, [gpsPoints, activityData, loggingLevel, convertDistance, distanceUnit]);

  const unsampledHrSummary = useMemo(() => {
    if (gpsPoints && gpsPoints.length > 0) return null;
    const metrics = activityData?.activity?.details?.activityDetailMetrics;
    if (!activityData || !Array.isArray(metrics) || metrics.length === 0) {
      return null;
    }
    return extractUnsampledHeartRateSummary(metrics, activityData);
  }, [gpsPoints, activityData]);

  const hasStoredHrZones = Boolean(
    (dbHrZones && dbHrZones.length > 0) ||
    (Array.isArray(activityData?.activity?.hr_in_timezones) &&
      activityData.activity.hr_in_timezones.length > 0)
  );

  // Keep the full unsampled provider HR series when rendering from
  // activityDetailMetrics without stored zones so computeTimeInZones (which
  // caps each gap at 60 s) is not understated by processChartData's ~50-point
  // chart downsampling.
  const unsampledProviderHrSamples = useMemo(() => {
    if (hasStoredHrZones || hrZonesLoading || resolvedZones.isDefault) {
      return [];
    }
    if (gpsPoints && gpsPoints.length > 0) return [];
    const metrics = activityData?.activity?.details?.activityDetailMetrics;
    if (!activityData || !Array.isArray(metrics) || metrics.length === 0) {
      return [];
    }
    return extractUnsampledHeartRateSamples(metrics, activityData);
  }, [
    hasStoredHrZones,
    hrZonesLoading,
    resolvedZones.isDefault,
    gpsPoints,
    activityData,
  ]);

  const hasDistanceData =
    allChartData.length > 0 &&
    allChartData.some((d: ChartDataPoint) => d.distance > 0);

  const effectiveXAxisMode: XAxisMode =
    !hasDistanceData && xAxisMode === 'distance' ? 'timeOfDay' : xAxisMode;

  const stats = useMemo(() => {
    if (exerciseEntry) {
      const entryStats = readActivityStatsFromRelational(exerciseEntry);
      // The card is for the whole workout, so a session's time and calories
      // are the sum over its exercises, as in the diary.
      const exercises = groupedSession?.exercises ?? [];
      const relStats =
        exercises.length > 1
          ? {
              ...entryStats,
              duration: exercises.reduce(
                (sum, item) => sum + (Number(item.duration_minutes) || 0),
                0
              ),
              calories: exercises.reduce(
                (sum, item) => sum + (Number(item.calories_burned) || 0),
                0
              ),
            }
          : entryStats;
      if (
        relStats.distance != null ||
        relStats.duration != null ||
        relStats.heartRate != null ||
        relStats.activityName != null
      ) {
        return relStats;
      }
    }
    return readActivityStats(activityData);
  }, [exerciseEntry, activityData, groupedSession]);

  const exerciseCount = useMemo(() => {
    const activityObj = activityData?.['activity'] as
      Record<string, unknown> | undefined;
    const exerciseSetsObj = activityObj?.['exercise_sets'] as
      Record<string, unknown> | undefined;
    const rawSets = exerciseSetsObj?.['exerciseSets'] as
      Array<Record<string, unknown>> | undefined;

    if (Array.isArray(rawSets) && rawSets.length > 0) {
      const names = new Set<string>();
      rawSets.forEach((s: Record<string, unknown>) => {
        if (s['setType'] === 'REST') return;
        const exList = s['exercises'] as
          Array<Record<string, unknown>> | undefined;
        if (exList && exList[0]) {
          names.add(
            (exList[0]['name'] as string) ||
              (exList[0]['category'] as string) ||
              'Exercise'
          );
        } else if (s['category']) {
          names.add(s['category'] as string);
        }
      });
      return names.size;
    }
    return 0;
  }, [activityData]);

  if (loading) {
    return <div>{t('reports.activityReport.loadingActivityReport')}</div>;
  }

  if (
    !exerciseEntry &&
    !activityData &&
    (!gpsPoints || gpsPoints.length === 0)
  ) {
    return <div>{t('reports.activityReport.noActivityDataAvailable')}</div>;
  }

  const paceData = allChartData.filter(
    (data: ChartDataPoint) => data.speed > 0
  );
  const heartRateData = allChartData.filter(
    (data: ChartDataPoint) => data.heartRate !== null && data.heartRate > 0
  );
  const effectiveHeartRateData =
    heartRateData.length > 0 ? heartRateData : workoutHrSeries;
  const hrHasDistance =
    heartRateData.length > 0 &&
    heartRateData.some((data: ChartDataPoint) => data.distance > 0);
  const hrXAxisMode: XAxisMode =
    effectiveXAxisMode === 'distance' && !hrHasDistance
      ? 'timeOfDay'
      : effectiveXAxisMode;
  const runCadenceData = allChartData.filter(
    (data: ChartDataPoint) => data.runCadence > 0
  );
  const sensorData = (key: keyof ChartDataPoint) =>
    allChartData.filter((data: ChartDataPoint) => Number(data[key] ?? 0) > 0);
  // Zero watts is a real reading; only a missing one is left out.
  const powerData = allChartData.filter(
    (data: ChartDataPoint) =>
      typeof data.power === 'number' &&
      Number.isFinite(data.power) &&
      data.power >= 0
  );
  const groundContactData = sensorData('groundContactTime');
  const verticalOscillationData = sensorData('verticalOscillation');
  const strideLengthData = sensorData('strideLength');
  const elevationData = allChartData.filter(
    (data: ChartDataPoint) => data.elevation !== null
  );

  // Prefer the relational hr_zones table; only fall back to the raw provider blob for
  // activities synced before this table existed / before the backfill has run, and
  // finally compute a 5-zone breakdown client-side from the HR series when stored
  // zones are absent (e.g. workouts whose HR came only from all-day samples).
  let hrInTimezonesData:
    Array<{ name: string; [key: string]: string | number }> | undefined;
  let hrZoneMethod: ReturnType<typeof storedZoneMethodOf> = null;
  if (dbHrZones && dbHrZones.length > 0) {
    hrZoneMethod = storedZoneMethodOf(dbHrZones);
    hrInTimezonesData = dbHrZones.map((zone) => ({
      name: `Zone ${zone.zone_index} (${zone.zone_lower_bpm ?? 0} bpm)`,
      [t('reports.activityReport.timeInZoneS')]: zone.seconds_in_zone,
    }));
  } else {
    const rawHrZones = activityData?.activity?.hr_in_timezones as
      | Array<{
          zoneNumber: number;
          zoneLowBoundary: number;
          secsInZone: number;
        }>
      | undefined;
    if (Array.isArray(rawHrZones) && rawHrZones.length > 0) {
      hrInTimezonesData = rawHrZones.map((zone) => ({
        name: `Zone ${zone.zoneNumber} (${zone.zoneLowBoundary} bpm)`,
        [t('reports.activityReport.timeInZoneS')]: zone.secsInZone,
      }));
    } else if (!hrZonesLoading && !resolvedZones.isDefault) {
      const toHrSamples = (points: readonly ChartDataPoint[]): HrSample[] =>
        points.flatMap((point) => {
          if (
            typeof point.heartRate !== 'number' ||
            !Number.isFinite(point.heartRate) ||
            point.heartRate <= 0 ||
            !Number.isFinite(point.timestamp)
          ) {
            return [];
          }
          const date = new Date(point.timestamp);
          if (Number.isNaN(date.getTime())) return [];
          return [{ t: date.toISOString(), bpm: point.heartRate }];
        });

      const primaryZoneSeries: HrSample[] =
        unsampledProviderHrSamples.length > 1
          ? unsampledProviderHrSamples
          : toHrSamples(effectiveHeartRateData);
      const hrSeriesForZones: HrSample[] =
        primaryZoneSeries.length > 1
          ? primaryZoneSeries
          : effectiveHeartRateData === workoutHrSeries
            ? primaryZoneSeries
            : toHrSamples(workoutHrSeries);
      if (hrSeriesForZones.length > 1) {
        const computedZones = computeTimeInZones(
          hrSeriesForZones,
          resolvedZones.resolved.floors
        );
        if (computedZones.length > 0) {
          hrInTimezonesData = computedZones.map((zone) => ({
            name: `Zone ${zone.zone_index} (${zone.zone_lower_bpm} bpm)`,
            [t('reports.activityReport.timeInZoneS')]: zone.seconds_in_zone,
          }));
        }
      }
    }
  }

  // Distance: prefer chart data (most accurate after conversion), fall back to stats
  let totalActivityDistanceForDisplay: number | null = null;
  // The chart carries the last distance across points that have none; that
  // is not the activity's total, so a track that ends without one falls back
  // to the saved distance.
  // Only a GPS track has a last point to check; a chart built from the
  // provider's own metrics supplies the total itself.
  const lastPointHasDistance =
    !gpsPoints ||
    gpsPoints.length === 0 ||
    typeof gpsPoints[gpsPoints.length - 1]?.dist === 'number';
  // A track with no coordinates may hold only part of the distance readings,
  // so the saved total is preferred there when there is one.
  const preferSavedTotal =
    !!gpsPoints &&
    gpsPoints.length > 0 &&
    pointsWithCoordinates(gpsPoints).length === 0 &&
    stats.distance != null &&
    stats.distance > 0;
  const trackHasAnyDeviceDistance = Boolean(
    gpsPoints?.some((pt) => typeof pt.dist === 'number')
  );
  if (
    allChartData.length > 0 &&
    hasDistanceData &&
    lastPointHasDistance &&
    !preferSavedTotal
  ) {
    totalActivityDistanceForDisplay =
      allChartData[allChartData.length - 1]?.distance ?? null;
  } else if (stats.distance != null && stats.distance > 0) {
    totalActivityDistanceForDisplay = convertDistance(
      stats.distance,
      'km',
      distanceUnit
    );
  } else if (
    allChartData.length > 0 &&
    hasDistanceData &&
    !trackHasAnyDeviceDistance &&
    !preferSavedTotal
  ) {
    totalActivityDistanceForDisplay =
      allChartData[allChartData.length - 1]?.distance ?? null;
  }

  // Pace: prefer stored value, fall back to chart calculation
  let averagePaceForDisplay: number | null = null;
  if (stats.pace != null && stats.pace > 0) {
    averagePaceForDisplay = stats.pace;
    if (distanceUnit === 'miles') {
      averagePaceForDisplay = averagePaceForDisplay * 1.60934;
    }
  } else if (paceData.length > 0) {
    const totalPace = paceData.reduce(
      (sum: number, dp: ChartDataPoint) => sum + dp.pace,
      0
    );
    let calculatedPace = totalPace / paceData.length;
    if (distanceUnit === 'miles') {
      calculatedPace = calculatedPace * 1.60934;
    }
    averagePaceForDisplay = calculatedPace > 0 ? calculatedPace : null;
  }

  // Duration in seconds for formatting
  const durationSeconds =
    stats.duration != null && stats.duration > 0 ? stats.duration * 60 : null;

  // Formatted stat strings — null means "hide the card"
  // Minimum display threshold: hides values that would round to "0.00" (e.g. GPS drift).
  const MIN_DISTANCE_FOR_DISPLAY = 0.005;
  const distanceFormatted =
    totalActivityDistanceForDisplay != null &&
    totalActivityDistanceForDisplay >= MIN_DISTANCE_FOR_DISPLAY
      ? `${totalActivityDistanceForDisplay.toFixed(2)} ${distanceUnit}`
      : null;

  const durationFormatted =
    durationSeconds != null ? formatDuration(durationSeconds, true) : null;

  const paceFormatted = formatPace(averagePaceForDisplay, distanceUnit);

  const entrySport = exerciseEntry
    ? exerciseEntrySport(exerciseEntry)
    : 'other';
  const resolvedSport =
    entrySport !== 'other'
      ? entrySport
      : classifyActivitySport({
          exerciseName: stats.activityName,
          category: stats.activityTypeKey,
          providerName,
        }).sport;
  const isCycling = resolvedSport === 'cycling';

  const avgSpeedFormatted = (() => {
    if (!isCycling) return null;
    let speedMps: number | null = stats.avgSpeedMps;
    if (speedMps == null) {
      const distanceKm =
        stats.distance != null && stats.distance > 0
          ? stats.distance
          : totalActivityDistanceForDisplay != null &&
              totalActivityDistanceForDisplay > 0
            ? convertDistance(
                totalActivityDistanceForDisplay,
                distanceUnit,
                'km'
              )
            : null;
      const totalSeconds = stats.elapsedTimeSeconds ?? durationSeconds;
      speedMps = computeElapsedAverageSpeedMps(
        allChartData,
        distanceKm,
        totalSeconds
      );
    }
    return formatSpeed(speedMps, distanceUnit);
  })();

  const ascentFormatted =
    stats.ascent != null && stats.ascent > 0
      ? `${stats.ascent.toFixed(0)} m`
      : null;

  const caloriesFormatted =
    stats.calories != null && stats.calories > 0
      ? `${Math.round(convertEnergy(stats.calories, 'kcal', energyUnit))} ${getEnergyUnitString(energyUnit)}`
      : null;

  const heartRateFormatted =
    stats.heartRate != null && stats.heartRate > 0
      ? `${stats.heartRate.toFixed(0)} bpm`
      : null;

  const cadenceFormatted =
    stats.cadence != null && stats.cadence > 0
      ? `${stats.cadence.toFixed(0)} ${isCycling ? 'rpm' : 'spm'}`
      : null;

  const waterLossFormatted =
    stats.waterEstimated != null && stats.waterEstimated > 0
      ? `${convertMlToSelectedUnit(stats.waterEstimated, water_display_unit).toFixed(water_display_unit === 'ml' ? 0 : 1)} ${water_display_unit}`
      : null;

  // Garmin-parity stats (Phase C3) — all sourced from the relational exercise_entries
  // columns added in 20260731000000_complete_workout_telemetry.sql, never the JSON blob.
  const movingTimeFormatted =
    stats.movingTimeSeconds != null
      ? formatDuration(stats.movingTimeSeconds, true)
      : null;

  const elapsedTimeFormatted =
    stats.elapsedTimeSeconds != null
      ? formatDuration(stats.elapsedTimeSeconds, true)
      : null;

  // Stored values are kcal; convert before labelling with the selected unit.
  // HealthKit reports active energy only, so `restingCalories` is routinely
  // NULL — render that side as "—" rather than `?? 0`, which would print a
  // fabricated zero (e.g. "57 / 0 kcal") that reads as "burned zero resting
  // calories" instead of "resting calories weren't reported".
  const caloriesBreakdownFormatted =
    stats.activeCalories != null || stats.restingCalories != null
      ? `${stats.activeCalories != null ? Math.round(convertEnergy(stats.activeCalories, 'kcal', energyUnit)) : '—'} / ${stats.restingCalories != null ? Math.round(convertEnergy(stats.restingCalories, 'kcal', energyUnit)) : '—'} ${getEnergyUnitString(energyUnit)}`
      : null;

  // formatPace only formats — the caller converts, as the average-pace block
  // above does. Without this the value stayed min/km under a "/mi" label.
  //
  // Distance over moving time, mirroring the distance-over-elapsed-time
  // definition Avg Pace uses, so the two tiles differ only by which time span
  // they divide by and both stay hand-checkable. avg_moving_speed_mps (the
  // mean of the moving GPS samples) is the fallback for entries that have a
  // moving speed but no moving duration.
  const avgMovingPaceFormatted = (() => {
    const minPerKm =
      stats.distance && stats.movingTimeSeconds
        ? stats.movingTimeSeconds / 60 / stats.distance
        : stats.avgMovingSpeedMps != null && stats.avgMovingSpeedMps > 0
          ? 1000 / (stats.avgMovingSpeedMps * 60)
          : null;
    if (minPerKm == null || !Number.isFinite(minPerKm) || minPerKm <= 0) {
      return null;
    }
    const paceForUnit =
      distanceUnit === 'miles' ? minPerKm * 1.60934 : minPerKm;
    return formatPace(paceForUnit, distanceUnit);
  })();

  // The active laps only, so a structured run's warm-up and cool-down walk do
  // not slow it. Shown when it differs from Avg Pace: some lap was left out.
  const runningPart =
    resolvedSport === 'running' ? runningPartOfLaps(dbLaps ?? []) : null;
  const runningPaceFormatted = runningPart?.leavesOutLaps
    ? formatPace(
        paceMinPerUnit(
          convertDistance(
            runningPart.distanceMeters / 1000,
            'km',
            distanceUnit
          ),
          runningPart.seconds
        ),
        distanceUnit
      )
    : null;

  const elevationRangeFormatted =
    stats.minElevation != null && stats.maxElevation != null
      ? `${stats.minElevation.toFixed(0)} / ${stats.maxElevation.toFixed(0)} m`
      : null;

  const weatherFormatted =
    stats.weatherTempCelsius != null || stats.weatherCondition
      ? [
          stats.weatherTempCelsius != null
            ? `${stats.weatherTempCelsius.toFixed(0)}°C`
            : null,
          stats.weatherCondition,
        ]
          .filter(Boolean)
          .join(', ')
      : null;

  const gearFormatted = stats.gearName || null;

  const getXAxisDataKey = (mode: XAxisMode = effectiveXAxisMode) => {
    switch (mode) {
      case 'activityDuration':
        return 'activityDuration';
      case 'distance':
        return 'distance';
      case 'timeOfDay':
      default:
        return 'timestamp';
    }
  };

  const getXAxisLabel = (mode: XAxisMode = effectiveXAxisMode) => {
    switch (mode) {
      case 'activityDuration':
        return t('reports.activityReport.activityDurationMin');
      case 'distance':
        return (
          t('reports.activityReport.distance') +
          ` (${distanceUnit === 'km' ? 'km' : 'mi'})`
        );
      case 'timeOfDay':
      default:
        return t('reports.activityReport.timeOfDayLocal');
    }
  };

  const rawTypeKey = stats.activityTypeKey;
  const isGeneric =
    !rawTypeKey || rawTypeKey === 'custom' || rawTypeKey === 'other';
  const activityTypeKey = isGeneric
    ? stats.activityName ||
      ((exerciseEntry as Record<string, unknown>)?.[
        'exercise_name'
      ] as string) ||
      ((exerciseEntry as Record<string, unknown>)?.[
        'exercise_preset_entry_name'
      ] as string) ||
      activityData?.workout?.workoutName ||
      activityData?.activity?.activity?.activityName ||
      rawTypeKey
    : rawTypeKey;

  const recordedTitle =
    groupedSession?.name ||
    ((exerciseEntry as Record<string, unknown>)?.[
      'exercise_preset_entry_name'
    ] as string) ||
    activityData?.workout?.workoutName ||
    activityData?.activity?.activity?.activityName ||
    stats.activityName ||
    ((exerciseEntry as Record<string, unknown>)?.['exercise_name'] as string) ||
    t('common.workout', 'Workout');
  // A linked recording is titled by the workout it belongs to.
  const displayTitle = linkedDetails.name || recordedTitle;

  if (variant === 'outdoor') {
    const rawPolyline =
      gpsPoints && pointsWithCoordinates(gpsPoints).length > 0
        ? pointsWithCoordinates(gpsPoints).map((p) => ({
            lat: p.lat,
            lon: p.lon,
          }))
        : activityData?.activity?.details?.geoPolylineDTO?.polyline || [];
    const mapPolyline = filterGpsTrackOutliers(rawPolyline);
    return (
      <div className="space-y-4">
        <TrimActivityControls entryId={exerciseEntryId} />
        {mapPolyline.length > 0 ? (
          <ActivityReportMap polylineData={mapPolyline} height={260} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {t(
              'exerciseAnalytics.cardio.noRoute',
              'No GPS route stored. Indoor workouts do not have one, and a workout synced from another app only has a route if that app shared it.'
            )}
          </p>
        )}
        {paceData.length > 0 ? (
          <ActivityPaceChart
            data={paceData}
            // Pace against distance reads best for a run or ride, so use it
            // whenever the track has distance, whatever the full report shows.
            xAxisMode={hasDistanceData ? 'distance' : effectiveXAxisMode}
            getXAxisDataKey={() =>
              hasDistanceData ? 'distance' : getXAxisDataKey()
            }
            getXAxisLabel={() =>
              getXAxisLabel(hasDistanceData ? 'distance' : effectiveXAxisMode)
            }
            distanceUnit={distanceUnit}
          />
        ) : null}
        {effectiveHeartRateData.length > 0 ? (
          <ActivityHeartRateChart
            data={effectiveHeartRateData}
            xAxisMode={hrXAxisMode}
            getXAxisDataKey={() => getXAxisDataKey(hrXAxisMode)}
            getXAxisLabel={() => getXAxisLabel(hrXAxisMode)}
            distanceUnit={distanceUnit}
            hrSummary={heartRateData.length > 0 ? unsampledHrSummary : null}
          />
        ) : stats.heartRate ? (
          <p className="text-sm text-muted-foreground">
            {t('exerciseAnalytics.cardio.avgHeartRate', {
              defaultValue:
                'Average heart rate {{bpm}} bpm. Beat-by-beat samples were not stored.',
              bpm: Math.round(stats.heartRate),
            })}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t(
              'exerciseAnalytics.cardio.noHeartRate',
              'No heart-rate samples for this workout.'
            )}
          </p>
        )}
        {hrInTimezonesData && hrInTimezonesData.length > 0 && (
          <ActivityHeartRateZonesChart
            data={hrInTimezonesData}
            providerName={providerName}
            zoneMethod={hrZoneMethod}
          />
        )}
        {zone2ShareLine}
      </div>
    );
  }

  return (
    <div className="activity-report-visualizer p-4">
      <div className="flex items-center mb-4 flex-wrap gap-2">
        <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mr-2 shadow-sm border border-border/60">
          <span className="text-2xl">
            {getActivityIcon(
              activityTypeKey,
              `${recordedTitle} ${entryRecord?.category ?? ''}`
            )}
          </span>
        </div>
        <h2 className="text-2xl font-bold">{displayTitle}</h2>
        {exerciseCount > 0 && (
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300">
            {exerciseCount} {exerciseCount === 1 ? 'exercise' : 'exercises'}
          </span>
        )}
        <div className="ml-auto">
          <TrimActivityControls entryId={exerciseEntryId} />
        </div>
      </div>

      {activityData?.activity?.activity && (
        <div className="flex flex-wrap gap-4 mb-6 text-sm text-muted-foreground">
          {(() => {
            const eventLabel = getEventTypeLabel(
              activityData.activity.activity.eventType
            );
            return eventLabel ? (
              <span>
                {t('reports.activityReport.event')} {eventLabel}
              </span>
            ) : null;
          })()}
          {!!activityData.activity?.activity.course && (
            <span className="mr-4">
              {t('reports.activityReport.course')}{' '}
              {typeof activityData.activity.activity.course === 'object' &&
              activityData.activity.activity.course !== null
                ? (
                    activityData.activity.activity.course as {
                      typeKey: string;
                    }
                  ).typeKey || t('common.notApplicable')
                : String(activityData.activity.activity.course)}
            </span>
          )}
          {!!activityData.activity?.activity.gear && (
            <span className="mr-4">
              {t('reports.activityReport.gear')}{' '}
              {typeof activityData.activity.activity.gear === 'object' &&
              activityData.activity.activity.gear !== null
                ? (
                    activityData.activity.activity.gear as {
                      typeKey: string;
                    }
                  ).typeKey || t('common.notApplicable')
                : String(activityData.activity.activity.gear)}
            </span>
          )}
        </div>
      )}

      {(() => {
        const rawPolyline =
          gpsPoints && pointsWithCoordinates(gpsPoints).length > 0
            ? pointsWithCoordinates(gpsPoints).map((p) => ({
                lat: p.lat,
                lon: p.lon,
              }))
            : activityData?.activity?.details?.geoPolylineDTO?.polyline || [];
        const mapPolyline = filterGpsTrackOutliers(rawPolyline);
        if (mapPolyline.length === 0) return null;
        return (
          <div className="mb-8">
            <h3 className="text-xl font-semibold mb-2">
              {t('reports.activityReport.activityMap')}
            </h3>
            <ActivityReportMap polylineData={mapPolyline} />
          </div>
        );
      })()}

      <div className="mb-8">
        <h3 className="text-xl font-semibold mb-2">
          {t('reports.activityReport.stats')}
        </h3>
        <ActivityStatsGrid
          distance={distanceFormatted}
          duration={durationFormatted}
          pace={paceFormatted}
          runningPace={runningPaceFormatted}
          avgSpeed={avgSpeedFormatted}
          ascent={ascentFormatted}
          calories={caloriesFormatted}
          heartRate={heartRateFormatted}
          cadence={cadenceFormatted}
          waterLoss={waterLossFormatted}
          movingTime={movingTimeFormatted}
          elapsedTime={elapsedTimeFormatted}
          caloriesBreakdown={caloriesBreakdownFormatted}
          avgMovingPace={avgMovingPaceFormatted}
          elevationRange={elevationRangeFormatted}
          weather={weatherFormatted}
          gear={gearFormatted}
        />
      </div>

      {(allChartData.length > 0 || workoutHrSeries.length > 0) && (
        <div className="mb-4">
          <span className="mr-2">{t('reports.activityReport.xAxis')}</span>
          <button
            className={`px-3 py-1 rounded-md text-sm ${effectiveXAxisMode === 'timeOfDay' ? 'bg-blue-500 text-white' : 'bg-gray-700 text-white'}`}
            onClick={() => setXAxisMode('timeOfDay')}
          >
            {t('reports.activityReport.timeOfDay')}
          </button>
          <button
            className={`ml-2 px-3 py-1 rounded-md text-sm ${effectiveXAxisMode === 'activityDuration' ? 'bg-blue-500 text-white' : 'bg-gray-700 text-white'}`}
            onClick={() => setXAxisMode('activityDuration')}
          >
            {t('reports.activityReport.duration')}
          </button>
          {hasDistanceData && (
            <button
              className={`ml-2 px-3 py-1 rounded-md text-sm ${effectiveXAxisMode === 'distance' ? 'bg-blue-500 text-white' : 'bg-gray-700 text-white'}`}
              onClick={() => setXAxisMode('distance')}
            >
              {t('reports.activityReport.distance')}
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {paceData && paceData.length > 0 && (
          <ActivityPaceChart
            data={paceData}
            xAxisMode={effectiveXAxisMode}
            getXAxisDataKey={getXAxisDataKey}
            getXAxisLabel={getXAxisLabel}
            distanceUnit={distanceUnit}
          />
        )}
        {effectiveHeartRateData.length > 0 && (
          <ActivityHeartRateChart
            data={effectiveHeartRateData}
            xAxisMode={hrXAxisMode}
            getXAxisDataKey={() => getXAxisDataKey(hrXAxisMode)}
            getXAxisLabel={() => getXAxisLabel(hrXAxisMode)}
            distanceUnit={distanceUnit}
            hrSummary={heartRateData.length > 0 ? unsampledHrSummary : null}
          />
        )}
        {runCadenceData && runCadenceData.length > 0 && (
          <ActivityCadenceChart
            isCycling={isCycling}
            data={runCadenceData}
            xAxisMode={effectiveXAxisMode}
            getXAxisDataKey={getXAxisDataKey}
            getXAxisLabel={getXAxisLabel}
            distanceUnit={distanceUnit}
          />
        )}

        {isRun && powerTrack && <ActivityPowerCard points={powerTrack} />}
        {isRide && powerTrack && (
          <ActivityCyclingPowerCard points={powerTrack} entryDate={entryDate} />
        )}
        {powerData && powerData.length > 0 && (
          <ActivitySensorChart
            data={powerData}
            xAxisMode={effectiveXAxisMode}
            getXAxisDataKey={getXAxisDataKey}
            getXAxisLabel={getXAxisLabel}
            distanceUnit={distanceUnit}
            dataKey="power"
            title={
              isRun
                ? t('reports.activityReport.runPowerW')
                : t('reports.activityReport.powerW')
            }
            color="#2563eb"
          />
        )}
        {isRun && powerTrack && <ActivityDynamicsCard points={powerTrack} />}
        {groundContactData && groundContactData.length > 0 && (
          <ActivitySensorChart
            data={groundContactData}
            xAxisMode={effectiveXAxisMode}
            getXAxisDataKey={getXAxisDataKey}
            getXAxisLabel={getXAxisLabel}
            distanceUnit={distanceUnit}
            dataKey="groundContactTime"
            title={t('reports.activityReport.groundContactMs')}
            color="#d97706"
          />
        )}
        {verticalOscillationData && verticalOscillationData.length > 0 && (
          <ActivitySensorChart
            data={verticalOscillationData}
            xAxisMode={effectiveXAxisMode}
            getXAxisDataKey={getXAxisDataKey}
            getXAxisLabel={getXAxisLabel}
            distanceUnit={distanceUnit}
            dataKey="verticalOscillation"
            title={t('reports.activityReport.verticalOscillationMm')}
            color="#9333ea"
          />
        )}
        {strideLengthData && strideLengthData.length > 0 && (
          <ActivitySensorChart
            data={strideLengthData}
            xAxisMode={effectiveXAxisMode}
            getXAxisDataKey={getXAxisDataKey}
            getXAxisLabel={getXAxisLabel}
            distanceUnit={distanceUnit}
            dataKey="strideLength"
            title={t('reports.activityReport.strideLengthCm')}
            color="#0d9488"
          />
        )}

        {elevationData && elevationData.length > 0 && (
          <ActivityElevationChart
            data={elevationData}
            xAxisMode={effectiveXAxisMode}
            getXAxisDataKey={getXAxisDataKey}
            getXAxisLabel={getXAxisLabel}
            distanceUnit={distanceUnit}
          />
        )}

        {hrInTimezonesData && hrInTimezonesData.length > 0 ? (
          <div className="space-y-2">
            <ActivityHeartRateZonesChart
              data={hrInTimezonesData}
              providerName={providerName}
              zoneMethod={hrZoneMethod}
            />
            {zone2ShareLine}
          </div>
        ) : (
          zone2ShareLine
        )}
      </div>

      {(() => {
        const isPresetChild = Boolean(
          (exerciseEntry as Record<string, unknown>)?.[
            'exercise_preset_entry_id'
          ]
        );
        const totalLapsSeconds = effectiveLaps.reduce(
          (sum, lap) => sum + (lap.duration || 0),
          0
        );
        const entryDurationSeconds = (stats.duration || 0) * 60;
        const isDurationMismatch =
          isPresetChild &&
          entryDurationSeconds > 0 &&
          totalLapsSeconds > 0 &&
          Math.abs(totalLapsSeconds - entryDurationSeconds) > 180;

        if (
          !effectiveLaps ||
          effectiveLaps.length === 0 ||
          isDurationMismatch
        ) {
          return null;
        }

        return (
          <ZoomableChart title={t('reports.activityReport.lapsTable')}>
            {(isMaximized, zoomLevel) => (
              <ActivityReportLapTable
                isCycling={isCycling}
                lapDTOs={effectiveLaps}
                isMaximized={isMaximized}
                zoomLevel={zoomLevel}
              />
            )}
          </ZoomableChart>
        );
      })()}

      {activityData?.workout && (
        <WorkoutReportVisualizer workoutData={activityData.workout} />
      )}

      <WorkoutSessionBreakdown
        key={String(linkedDetails.entry?.['id'] ?? '')}
        exerciseEntry={linkedDetails.entry}
      />
    </div>
  );
};

export default ActivityReportVisualizer;
