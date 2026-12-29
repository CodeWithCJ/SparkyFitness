import {
  filterGpsTrackOutliers,
  haversineMeters,
  mapRawSportValue,
  MAX_GPS_HOP_SPEED_MPS,
  PAUSE_GAP_SECONDS,
  routeElevationGainMeters,
} from '@workspace/shared';
import type { HrSample, RoutePoint } from '@workspace/shared';
import type {
  FitDetailData,
  FitEntryData,
} from '../garminfit/fitActivityTransform.js';
import type { TrackFileActivity, TrackLap, TrackSample } from './trackFile.js';

const MAX_SAMPLE_COUNT = 100_000;
const MAX_DETAIL_DATA_BYTES = 10 * 1024 * 1024;
/** A reading stands for the time to the next one, but never longer than this. */
const MAX_SAMPLE_WEIGHT_SECONDS = 30;
/** Slower than any walk: GPS drift and a few steps to the bench. */
const STANDING_STILL_MPS = 0.3;

/**
 * Files count the steps of one foot or of both, and never say which. Below this
 * average (steps a minute) it can only be one foot.
 */
const ONE_FOOT_CADENCE_BELOW: Record<string, number> = {
  running: 120,
  walking: 75,
  hiking: 75,
};

/** Strava's GPX export writes these two as numbers. */
const NUMERIC_SPORTS: Record<string, string> = {
  '1': 'cycling',
  '9': 'running',
};
const PLAIN_SPORT_NAMES: Record<string, string> = {
  run: 'running',
  ride: 'cycling',
  bike: 'cycling',
  biking: 'cycling',
  walk: 'walking',
  hike: 'hiking',
  swim: 'swimming',
  row: 'rowing',
};
const NO_SPORT = new Set([
  '',
  'other',
  'default',
  'generic',
  'unknown',
  'uncategorized',
  'workout',
  'activity',
  'track',
]);
const SPORTS_READ_FROM_A_NAME = new Set([
  'running',
  'cycling',
  'walking',
  'hiking',
  'swimming',
  'rowing',
]);
const UNKNOWN_SPORT = 'workout';

/** The sport as a snake_case key (`trail_running`), from the type or else the name. */
export function resolveTrackSport(
  rawSport: string | null,
  name: string | null
): { sport: string; known: boolean } {
  const key = (rawSport ?? '')
    .trim()
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1_$2')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  const numeric = NUMERIC_SPORTS[key];
  if (numeric) return { sport: numeric, known: true };
  if (!NO_SPORT.has(key) && !/^\d+$/.test(key)) {
    return { sport: PLAIN_SPORT_NAMES[key] ?? key, known: true };
  }
  const fromName = mapRawSportValue(name);
  return SPORTS_READ_FROM_A_NAME.has(fromName)
    ? { sport: fromName, known: true }
    : { sport: UNKNOWN_SPORT, known: false };
}

const titleCase = (key: string): string =>
  key
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

/** Time order, one reading an instant, and distances only when they never fall. */
function cleanSamples(samples: readonly TrackSample[]): TrackSample[] {
  const ordered = [...samples]
    .sort((a, b) => a.timeMs - b.timeMs)
    .filter((s, i, all) => i === 0 || s.timeMs !== all[i - 1]!.timeMs);
  let last = 0;
  // Some apps restart the distance at each lap; the route then gives it instead.
  const falls = ordered.some((s) => {
    if (s.distance === null) return false;
    const fell = s.distance < last - 1;
    last = s.distance;
    return fell;
  });
  return falls ? ordered.map((s) => ({ ...s, distance: null })) : ordered;
}

/**
 * Splits a segment where the person stood still while nothing was recorded.
 * Strava, for one, exports a paused workout as a single unbroken segment.
 */
function splitAtPauses(samples: readonly TrackSample[]): TrackSample[] {
  let splits = 0;
  return samples.map((s, i) => {
    const previous = samples[i - 1];
    if (previous && previous.segment === s.segment) {
      const gap = (s.timeMs - previous.timeMs) / 1000;
      if (
        gap > PAUSE_GAP_SECONDS &&
        previous.lat !== null &&
        previous.lon !== null &&
        s.lat !== null &&
        s.lon !== null &&
        haversineMeters(
          { lat: previous.lat, lon: previous.lon },
          { lat: s.lat, lon: s.lon }
        ) /
          gap <
          STANDING_STILL_MPS
      ) {
        splits++;
      }
    }
    // Room for the splits without two file segments ever sharing a number.
    return { ...s, segment: s.segment * samples.length + splits };
  });
}

/** Seconds each reading stands for; a pause between two segments counts nothing. */
function sampleWeights(samples: readonly TrackSample[]): number[] {
  return samples.map((s, i) => {
    const next = samples[i + 1];
    if (!next || next.segment !== s.segment) return 1;
    return Math.min((next.timeMs - s.timeMs) / 1000, MAX_SAMPLE_WEIGHT_SECONDS);
  });
}

type SampleReading = 'heartRate' | 'cadence' | 'power';

function readingStats(
  samples: readonly TrackSample[],
  weights: readonly number[],
  key: SampleReading,
  skipZero: boolean
): { average: number; max: number } | null {
  let sum = 0;
  let weight = 0;
  let max = 0;
  samples.forEach((sample, i) => {
    const value = sample[key];
    if (value === null || (skipZero && value === 0)) return;
    sum += value * weights[i]!;
    weight += weights[i]!;
    max = Math.max(max, value);
  });
  return weight > 0 ? { average: sum / weight, max } : null;
}

const sumLaps = (
  laps: readonly TrackLap[],
  key: 'seconds' | 'meters' | 'calories'
): number => laps.reduce((sum, lap) => sum + (lap[key] ?? 0), 0);

export type TrackTransformResult =
  | {
      ok: true;
      entryData: FitEntryData;
      detailData: FitDetailData;
      heartRateSamples: HrSample[];
      sourceId: string;
      startTime: Date;
      activityName: string;
      sport: string;
      /** The file had no calories, so the caller estimates them. */
      caloriesMissing: boolean;
      /** Recorded with a position or a distance, so it is cardio whatever its name. */
      covered: boolean;
      warnings: string[];
    }
  | { ok: false; reason: string };

/**
 * Turns a parsed GPX or TCX workout into the payload the FIT import stores, so
 * all three formats share one way into the diary, the charts and the reports.
 */
export function transformTrackActivity(
  activity: TrackFileActivity
): TrackTransformResult {
  if (activity.samples.length > MAX_SAMPLE_COUNT) {
    return {
      ok: false,
      reason: `File contains ${activity.samples.length} track points (limit ${MAX_SAMPLE_COUNT}).`,
    };
  }
  const { laps } = activity;
  const { sport, known } = resolveTrackSport(activity.rawSport, activity.name);
  const warnings = known
    ? []
    : ['The file does not name the sport, so it was saved as "Workout".'];

  let samples = splitAtPauses(cleanSamples(activity.samples));
  const oneFootBelow = ONE_FOOT_CADENCE_BELOW[mapRawSportValue(sport)];
  const rawCadence = readingStats(
    samples,
    sampleWeights(samples),
    'cadence',
    true
  );
  const lapCadences = laps.flatMap((lap) => lap.avgCadence || []);
  const typicalCadence =
    rawCadence?.average ??
    (lapCadences.length > 0
      ? lapCadences.reduce((a, b) => a + b, 0) / lapCadences.length
      : null);
  const cadenceFactor =
    oneFootBelow !== undefined &&
    typicalCadence !== null &&
    typicalCadence < oneFootBelow
      ? 2
      : 1;
  if (cadenceFactor === 2) {
    samples = samples.map((s) => ({
      ...s,
      cadence: s.cadence === null ? null : s.cadence * 2,
    }));
  }
  const weights = sampleWeights(samples);

  // Length and climb of the route, one unbroken segment at a time: what lies
  // between a pause and a restart was not part of the workout.
  const located = filterGpsTrackOutliers(
    samples.flatMap((s) =>
      s.lat !== null && s.lon !== null ? [{ ...s, lat: s.lat, lon: s.lon }] : []
    )
  );
  let routeMeters = 0;
  located.forEach((point, i) => {
    const previous = located[i - 1];
    if (previous && previous.segment === point.segment) {
      const hop = haversineMeters(previous, point);
      const seconds = (point.timeMs - previous.timeMs) / 1000;
      // A faster jump is a GPS glitch, which the charts leave out too.
      if (hop <= seconds * MAX_GPS_HOP_SPEED_MPS) routeMeters += hop;
    }
  });
  const climbPoints: RoutePoint[] = located.flatMap((s) =>
    s.altitude === null ? [] : [{ lat: s.lat, lon: s.lon, alt: s.altitude }]
  );
  const climb = routeElevationGainMeters(climbPoints);
  const descent = routeElevationGainMeters([...climbPoints].reverse());

  const startMs = Math.min(
    ...[samples[0]?.timeMs, laps[0]?.startMs].filter((ms) => ms !== undefined)
  );
  const lastLap = laps[laps.length - 1];
  const endMs = Math.max(
    samples[samples.length - 1]?.timeMs ?? 0,
    lastLap?.endMs ?? 0
  );
  const elapsedSeconds = (endMs - startMs) / 1000;
  let recordedSeconds = 0;
  samples.forEach((s, i) => {
    const next = samples[i + 1];
    if (next && next.segment === s.segment) {
      recordedSeconds += (next.timeMs - s.timeMs) / 1000;
    }
  });
  const seconds = sumLaps(laps, 'seconds') || recordedSeconds || elapsedSeconds;
  if (!(seconds > 0)) {
    return { ok: false, reason: 'The workout in this file has no duration.' };
  }

  const deviceMeters = samples.reduce(
    (max, s) => Math.max(max, s.distance ?? 0),
    0
  );
  const meters = sumLaps(laps, 'meters') || deviceMeters || routeMeters;
  const calories = sumLaps(laps, 'calories');

  const lapHeartRates = laps.filter(
    (lap) => lap.avgHeartRate !== null && lap.seconds > 0
  );
  const heartRate =
    readingStats(samples, weights, 'heartRate', true) ??
    (lapHeartRates.length > 0
      ? {
          average:
            lapHeartRates.reduce(
              (sum, lap) => sum + lap.avgHeartRate! * lap.seconds,
              0
            ) / sumLaps(lapHeartRates, 'seconds'),
          max: Math.max(
            ...lapHeartRates.map((lap) => lap.maxHeartRate ?? lap.avgHeartRate!)
          ),
        }
      : null);
  const cadence = readingStats(samples, weights, 'cadence', true);
  const power = readingStats(samples, weights, 'power', false);
  const maxSpeed = Math.max(
    0,
    ...laps.map((lap) => lap.maxSpeed ?? 0),
    samples.reduce((max, s) => Math.max(max, s.speed ?? 0), 0)
  );

  const activityName = (activity.name?.trim() || titleCase(sport)).slice(
    0,
    200
  );
  const summary: Record<string, unknown> = {
    activityName,
    activityType: { typeKey: sport },
    duration: seconds / 60,
    movingDuration: seconds / 60,
    elapsedDuration: Math.max(elapsedSeconds, seconds) / 60,
    // A label only, as Garmin sends it; every stored time comes from the points.
    startTimeGMT: new Date(startMs).toISOString(),
  };
  if (calories > 0) {
    summary.calories = calories;
    summary.active_calories = calories;
  }
  if (meters > 0) {
    summary.distance = meters / 1000;
    summary.averageSpeed = meters / seconds;
  }
  if (maxSpeed > 0) summary.maxSpeed = maxSpeed;
  if (heartRate) {
    summary.averageHR = Math.round(heartRate.average);
    summary.maxHR = Math.round(heartRate.max);
  }
  if (cadence) {
    summary.averageCadence = Math.round(cadence.average);
    summary.maxCadence = Math.round(cadence.max);
    if (oneFootBelow !== undefined) {
      summary.averageRunCadenceInStepsPerMinute = summary.averageCadence;
    }
  }
  if (power) {
    summary.avgPower = Math.round(power.average);
    summary.maxPower = Math.round(power.max);
  }
  if (climb !== null) {
    summary.elevationGain = climb;
    summary.totalAscent = climb;
  }
  if (descent !== null) {
    summary.elevationLoss = descent;
    summary.totalDescent = descent;
  }

  // Only the readings this file has get a column.
  const allColumns: { key: string; read: (s: TrackSample) => number | null }[] =
    [
      { key: 'directTimestamp', read: (s) => s.timeMs },
      { key: 'directLatitude', read: (s) => s.lat },
      { key: 'directLongitude', read: (s) => s.lon },
      { key: 'directHeartRate', read: (s) => s.heartRate },
      { key: 'sumDistance', read: (s) => s.distance },
      { key: 'directSpeed', read: (s) => s.speed },
      { key: 'directElevation', read: (s) => s.altitude },
      { key: 'directDoubleCadence', read: (s) => s.cadence },
      { key: 'directPower', read: (s) => s.power },
    ];
  const columns = allColumns.filter(({ read }) =>
    samples.some((s) => read(s) !== null)
  );

  // Most apps mark every lap "Active", which says nothing; the kinds only
  // carry meaning once one lap was a rest.
  const hasRest = laps.some((lap) => lap.intensity === 'Resting');
  const detailData: FitDetailData = {
    activity: summary,
    details: {
      metricDescriptors: columns.map(({ key }, metricsIndex) => ({
        key,
        metricsIndex,
      })),
      activityDetailMetrics: samples.map((s) => ({
        metrics: columns.map(({ read }) => read(s)),
      })),
    },
    splits: {
      lapDTOs: laps.map((lap, i) => ({
        lapIndex: i + 1,
        startTimeGMT: new Date(lap.startMs).toISOString(),
        endTimeGMT: new Date(lap.endMs).toISOString(),
        duration: lap.seconds,
        movingDuration: lap.seconds,
        ...(lap.meters !== null && { distance: lap.meters }),
        ...(lap.avgSpeed !== null && {
          averageSpeed: lap.avgSpeed,
          averageMovingSpeed: lap.avgSpeed,
        }),
        ...(lap.maxSpeed !== null && { maxSpeed: lap.maxSpeed }),
        ...(lap.avgHeartRate !== null && { averageHR: lap.avgHeartRate }),
        ...(lap.maxHeartRate !== null && { maxHR: lap.maxHeartRate }),
        ...(lap.avgPower !== null && { averagePower: lap.avgPower }),
        ...(lap.avgCadence !== null && {
          averageRunCadence: lap.avgCadence * cadenceFactor,
        }),
        ...(lap.calories !== null && { calories: lap.calories }),
        ...(hasRest &&
          lap.intensity && {
            intensityType: lap.intensity === 'Resting' ? 'rest' : 'active',
          }),
      })),
    },
    hr_in_timezones: [],
  };
  if (Buffer.byteLength(JSON.stringify(detailData)) > MAX_DETAIL_DATA_BYTES) {
    return { ok: false, reason: 'The workout in this file is too large.' };
  }

  // The start stands in for an id: a file exported again under another name
  // still updates the entry it made the first time.
  const sourceId = `${activity.format}_${Math.floor(startMs / 1000)}`;
  return {
    ok: true,
    entryData: {
      duration_minutes: seconds / 60,
      calories_burned: Math.round(calories),
      distance: meters > 0 ? meters / 1000 : null,
      avg_heart_rate: heartRate ? Math.round(heartRate.average) : null,
      steps: null,
      notes: `${activity.format.toUpperCase()} import: ${activityName}`,
      source_id: sourceId,
    },
    detailData,
    heartRateSamples: samples.flatMap((s) =>
      s.heartRate === null
        ? []
        : [{ t: new Date(s.timeMs).toISOString(), bpm: s.heartRate }]
    ),
    sourceId,
    startTime: new Date(startMs),
    activityName,
    sport,
    caloriesMissing: !(calories > 0),
    covered: meters > 0 || located.length > 0,
    warnings,
  };
}
