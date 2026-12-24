import type {
  ActivityStreamPoint,
  ActivityStreams,
  ExerciseEntryHrZones,
  StoredZoneMethod,
  GpsTrackPoint,
  IndividualSessionResponse,
  TimedGpsPosition,
  WorkoutHeartRatePoint,
} from '@workspace/shared';
import {
  MAX_GPS_HOP_SPEED_MPS,
  PAUSE_GAP_SECONDS,
  canEditGroupedWorkout,
  computeTimeInZones,
  evaluateGpsHop,
  hasCoordinates,
  haversineMeters,
} from '@workspace/shared';
import {
  METERS_PER_KM,
  METERS_PER_MILE,
  computeSplits,
  withSplitHeartRate,
  type RecordedPoint,
  type RecordedSplit,
} from './gpsRecording';
import type { CardioSessionItem } from './cardioSessionStats';
import { toFiniteNumber } from './numericInput';
import { distanceFromKm } from './unitConversions';

/** Trackpoints kept when drawing a route; plenty for a phone-width figure. */
const MAX_ROUTE_POINTS = 1500;

export interface ProjectedRoute {
  /** SVG path data in a `width` × `height` box. */
  d: string;
  start: { x: number; y: number };
  end: { x: number; y: number };
  /** Places any other point (a marker) in the same box. */
  project: (point: LatLon) => { x: number; y: number };
}

type LatLon = { lat: number; lon: number };
/** A point that may lack a fix: an indoor track carries readings only. */
type MaybeLatLon = Pick<GpsTrackPoint, 'lat' | 'lon'>;

/**
 * The fixes worth drawing, in order: finite, on the globe (maps clamp or
 * wrap anything else, so the map and the plain line would disagree), not 0,0
 * (what a sensor reports before it has a fix, not a place), and thinned to
 * at most MAX_ROUTE_POINTS while keeping the last one.
 */
export function usableRoutePoints(points: readonly MaybeLatLon[]): LatLon[] {
  const usable = points.filter(
    (p): p is LatLon =>
      typeof p.lat === 'number' &&
      typeof p.lon === 'number' &&
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lon) &&
      Math.abs(p.lat) <= 90 &&
      Math.abs(p.lon) <= 180 &&
      !(p.lat === 0 && p.lon === 0)
  );
  const step = Math.ceil(usable.length / MAX_ROUTE_POINTS);
  return usable.filter(
    (_, index) => index % step === 0 || index === usable.length - 1
  );
}

export interface RouteRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

/** Smallest span shown, about 200 m, so a short or stationary track has context. */
const MIN_REGION_DELTA = 0.002;
/**
 * Largest spans shown, just under a full turn. At exactly 360° of longitude
 * the region's two edges are the same meridian, and Google Maps cannot fit
 * bounds between them; latitude gets the same margin below 180°.
 */
const MAX_LONGITUDE_DELTA = 359;
const MAX_LATITUDE_DELTA = 179;

/**
 * A map region around the route with a margin on every side, for the map's
 * first frame. Returns null for fewer than two usable points.
 */
export function routeRegion(
  points: readonly MaybeLatLon[],
  margin = 1.3
): RouteRegion | null {
  const usable = usableRoutePoints(points);
  if (usable.length < 2) return null;
  const lats = usable.map((p) => p.lat);
  const lons = usable.map((p) => p.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const lon = longitudeSpan(lons);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: lon.center,
    latitudeDelta: Math.min(
      Math.max((maxLat - minLat) * margin, MIN_REGION_DELTA),
      MAX_LATITUDE_DELTA
    ),
    longitudeDelta: Math.min(
      Math.max(lon.span * margin, MIN_REGION_DELTA),
      MAX_LONGITUDE_DELTA
    ),
  };
}

export interface LongitudeArc {
  center: number;
  span: number;
  west: number;
  east: number;
}

/**
 * The shortest arc of longitude holding every point. Sorted around the
 * circle, the points leave one widest empty gap; the route is the rest. For
 * an ordinary route that gap is the one across ±180°, which gives the plain
 * min-to-max span; for a route over the date line it is somewhere else.
 */
export function longitudeSpan(lons: readonly number[]): LongitudeArc {
  if (lons.length === 0) return { center: 0, span: 0, west: 0, east: 0 };
  if (lons.length === 1) {
    const lon = lons[0] ?? 0;
    return { center: lon, span: 0, west: lon, east: lon };
  }
  const sorted = [...lons].sort((a, b) => a - b);
  const last = sorted.length - 1;
  // The gap after sorted[i] up to the next point, wrapping after the last.
  let gapIndex = last;
  let widestGap = (sorted[0] ?? 0) + 360 - (sorted[last] ?? 0);
  for (let i = 0; i < last; i++) {
    const gap = (sorted[i + 1] ?? 0) - (sorted[i] ?? 0);
    if (gap > widestGap) {
      widestGap = gap;
      gapIndex = i;
    }
  }
  const west = sorted[(gapIndex + 1) % sorted.length] ?? 0;
  const east = sorted[gapIndex] ?? 0;
  const span = 360 - widestGap;
  let center = west + span / 2;
  if (center >= 180) center -= 360;
  return { center, span, west, east };
}

/**
 * Projects a GPS track into a box for drawing without map tiles. Longitude
 * is scaled by the cosine of the mean latitude so the shape is not stretched
 * east-west, and the route is centered and fit with its aspect kept.
 * Returns null for fewer than two usable points.
 */
export function projectRoute(
  points: readonly MaybeLatLon[],
  width: number,
  height: number,
  padding = 12
): ProjectedRoute | null {
  const sampled = usableRoutePoints(points);
  if (sampled.length < 2) return null;

  const meanLat = sampled.reduce((sum, p) => sum + p.lat, 0) / sampled.length;
  const lonScale = Math.cos((meanLat * Math.PI) / 180);
  const xs = sampled.map((p) => p.lon * lonScale);
  const ys = sampled.map((p) => -p.lat);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const innerW = width - padding * 2;
  const innerH = height - padding * 2;
  const scale =
    spanX === 0 && spanY === 0
      ? 1
      : Math.min(
          spanX > 0 ? innerW / spanX : Infinity,
          spanY > 0 ? innerH / spanY : Infinity
        );
  const offsetX = padding + (innerW - spanX * scale) / 2;
  const offsetY = padding + (innerH - spanY * scale) / 2;

  const projected = xs.map((x, index) => ({
    x: offsetX + (x - minX) * scale,
    y: offsetY + ((ys[index] ?? 0) - minY) * scale,
  }));
  const d = projected
    .map(
      (p, index) =>
        `${index === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`
    )
    .join(' ');
  return {
    d,
    start: projected[0] ?? { x: 0, y: 0 },
    end: projected[projected.length - 1] ?? { x: 0, y: 0 },
    project: (point) => ({
      x: offsetX + (point.lon * lonScale - minX) * scale,
      y: offsetY + (-point.lat - minY) * scale,
    }),
  };
}

/** Heart rate recorded on the trackpoints themselves, in time order. */
export function gpsHeartRateSeries(
  points: readonly GpsTrackPoint[]
): WorkoutHeartRatePoint[] {
  const series = points
    .filter((p) => typeof p.hr === 'number' && p.hr > 0)
    .map((p) => ({
      timestamp: Date.parse(p.t),
      bpm: p.hr as number,
      elapsedMinutes: 0,
    }))
    .filter((p) => Number.isFinite(p.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp);
  const start = series[0]?.timestamp;
  if (start != null) {
    for (const point of series) {
      point.elapsedMinutes = (point.timestamp - start) / 60_000;
    }
  }
  return series;
}

export interface HeartRateZoneRow {
  zone: number;
  lowerBpm: number | null;
  upperBpm: number | null;
  seconds: number;
  /** Share of the time spent across all zones, 0-1. */
  share: number;
  /**
   * How the zone bounds were worked out when the workout was stored; null for
   * workouts stored before methods were recorded, 'mixed' when the entries of
   * one workout disagree.
   */
  method: StoredZoneMethod | 'mixed' | null;
}

export function heartRateZoneRows(
  zones: readonly ExerciseEntryHrZones[]
): HeartRateZoneRow[] {
  return combinedHeartRateZoneRows([zones]);
}

/**
 * Derives a 5-zone breakdown from workout heart-rate samples when the server
 * has no stored `exercise_entry_hr_zones` rows (for example, when heart rate
 * came from clipped all-day samples).
 */
export function fallbackHeartRateZoneRows(
  heartRate: readonly WorkoutHeartRatePoint[],
  floors: readonly number[]
): HeartRateZoneRow[] {
  if (heartRate.length < 2) return [];
  const samples = heartRate
    .filter((point) => Number.isFinite(point.timestamp) && point.bpm > 0)
    .map((point) => ({
      t: new Date(point.timestamp).toISOString(),
      bpm: point.bpm,
    }));
  if (samples.length < 2) return [];
  const buckets = computeTimeInZones(samples, floors).filter(
    (bucket) => bucket.seconds_in_zone > 0
  );
  const total = buckets.reduce(
    (sum, bucket) => sum + bucket.seconds_in_zone,
    0
  );
  if (total <= 0) return [];
  return buckets.map((bucket) => ({
    zone: bucket.zone_index,
    lowerBpm: bucket.zone_lower_bpm,
    upperBpm: bucket.zone_upper_bpm,
    seconds: bucket.seconds_in_zone,
    share: bucket.seconds_in_zone / total,
    method: null,
  }));
}

/**
 * Time in each zone across several exercise entries: a whole workout, where
 * the watch stored zones per exercise. Seconds add up by zone; a zone's
 * bounds come from whichever entries carry them (they are computed from the
 * same max heart rate, so they agree), widest first. One entry's rows are
 * exactly `heartRateZoneRows` of it.
 */
export function combinedHeartRateZoneRows(
  zonesPerEntry: readonly (readonly ExerciseEntryHrZones[])[]
): HeartRateZoneRow[] {
  const byZone = new Map<
    number,
    {
      lowerBpm: number | null;
      upperBpm: number | null;
      seconds: number;
      method: StoredZoneMethod | 'mixed' | null;
      methodSeen: boolean;
    }
  >();
  for (const zones of zonesPerEntry) {
    for (const zone of zones) {
      const row = byZone.get(zone.zone_index) ?? {
        lowerBpm: null,
        upperBpm: null,
        seconds: 0,
        method: null,
        methodSeen: false,
      };
      row.seconds += Math.max(0, zone.seconds_in_zone);
      const method = zone.zone_method ?? null;
      row.method = !row.methodSeen
        ? method
        : row.method === method
          ? method
          : 'mixed';
      row.methodSeen = true;
      if (zone.zone_lower_bpm != null) {
        row.lowerBpm =
          row.lowerBpm == null
            ? zone.zone_lower_bpm
            : Math.min(row.lowerBpm, zone.zone_lower_bpm);
      }
      if (zone.zone_upper_bpm != null) {
        row.upperBpm =
          row.upperBpm == null
            ? zone.zone_upper_bpm
            : Math.max(row.upperBpm, zone.zone_upper_bpm);
      }
      byZone.set(zone.zone_index, row);
    }
  }
  const total = [...byZone.values()].reduce((sum, row) => sum + row.seconds, 0);
  return [...byZone.entries()]
    .sort(([a], [b]) => a - b)
    .map(([zone, row]) => ({
      zone,
      lowerBpm: row.lowerBpm,
      upperBpm: row.upperBpm,
      seconds: row.seconds,
      share: total > 0 ? row.seconds / total : 0,
      method: row.method,
    }));
}

/**
 * Elapsed-time average speed (m/s) across an activity's streams when the
 * session summary has neither an explicit speed nor a stored distance.
 *
 * Prefers the pre-downsampling cumulative distance span (`rawDistanceSpan`) so
 * bucketed 600-point tracks stay exact, falling back to stream-point cumulative
 * distance when `rawDistanceSpan` is unavailable; otherwise integrates speed
 * over elapsed time (counting 0-speed readings and pause gaps as stopped time
 * so stopped intervals do not inflate the average).
 */
export function averageStreamSpeedMps(
  streams: Pick<ActivityStreams, 'points' | 'durationSeconds'> &
    Partial<Pick<ActivityStreams, 'rawDistanceSpan'>>
): number | null {
  const { rawDistanceSpan } = streams;
  if (rawDistanceSpan != null) {
    const distanceDelta =
      rawDistanceSpan.endMeters - rawDistanceSpan.startMeters;
    const elapsedSpan =
      rawDistanceSpan.endElapsedSeconds - rawDistanceSpan.startElapsedSeconds;
    if (
      Number.isFinite(distanceDelta) &&
      Number.isFinite(elapsedSpan) &&
      distanceDelta > 0 &&
      elapsedSpan > 0
    ) {
      return distanceDelta / elapsedSpan;
    }
  }

  const { points } = streams;
  if (points.length < 2) return null;

  let firstDistPoint: ActivityStreamPoint | null = null;
  let lastDistPoint: ActivityStreamPoint | null = null;
  for (const point of points) {
    if (
      point.distanceMeters != null &&
      Number.isFinite(point.distanceMeters) &&
      point.distanceMeters >= 0
    ) {
      if (firstDistPoint == null) firstDistPoint = point;
      lastDistPoint = point;
    }
  }
  if (firstDistPoint != null && lastDistPoint != null) {
    const distanceDelta =
      (lastDistPoint.distanceMeters as number) -
      (firstDistPoint.distanceMeters as number);
    const startSec = firstDistPoint.spanStart ?? firstDistPoint.elapsedSeconds;
    const endSec = lastDistPoint.spanEnd ?? lastDistPoint.elapsedSeconds;
    const elapsedSpan = endSec - startSec;
    if (distanceDelta > 0 && elapsedSpan > 0) {
      return distanceDelta / elapsedSpan;
    }
  }

  let estimatedMeters = 0;
  let firstSpeedStart: number | null = null;
  let lastSpeedEnd: number | null = null;
  let prev: ActivityStreamPoint | null = null;

  for (const point of points) {
    const hasSpeed =
      point.speed != null && Number.isFinite(point.speed) && point.speed >= 0;
    if (!hasSpeed) {
      if (prev != null) {
        const tailDt =
          (prev.spanEnd ?? prev.elapsedSeconds) - prev.elapsedSeconds;
        if (tailDt > 0) estimatedMeters += (prev.speed as number) * tailDt;
        prev = null;
      }
      continue;
    }
    const pointStart = point.spanStart ?? point.elapsedSeconds;
    const pointEnd = point.spanEnd ?? point.elapsedSeconds;
    if (firstSpeedStart == null) firstSpeedStart = pointStart;
    lastSpeedEnd = pointEnd;

    if (prev == null) {
      const headDt = point.elapsedSeconds - pointStart;
      if (headDt > 0) estimatedMeters += (point.speed as number) * headDt;
    } else {
      const dt = point.elapsedSeconds - prev.elapsedSeconds;
      if (dt > 0) estimatedMeters += (prev.speed as number) * dt;
    }
    prev = point;
  }

  if (prev != null) {
    const tailDt = (prev.spanEnd ?? prev.elapsedSeconds) - prev.elapsedSeconds;
    if (tailDt > 0) estimatedMeters += (prev.speed as number) * tailDt;
  }

  if (firstSpeedStart == null || lastSpeedEnd == null) return null;
  const totalElapsed = lastSpeedEnd - firstSpeedStart;
  if (!(totalElapsed > 0) || !(estimatedMeters > 0)) return null;
  return estimatedMeters / totalElapsed;
}

/**
 * Formats seconds per km to match the server's activity query (`m:ss /km` or `m:ss /mi`).
 */
function formatActivityPace(
  secondsPerKm: number,
  distanceUnit: 'km' | 'miles'
): string {
  const targetSeconds =
    distanceUnit === 'miles'
      ? secondsPerKm * (METERS_PER_MILE / METERS_PER_KM)
      : secondsPerKm;
  const mins = Math.floor(targetSeconds / 60);
  const secs = Math.floor(targetSeconds % 60);
  const formattedSecs = secs < 10 ? `0${secs}` : `${secs}`;
  const suffix = distanceUnit === 'miles' ? '/mi' : '/km';
  return `${mins}:${formattedSecs} ${suffix}`;
}

/**
 * Maps a diary workout to the shape the cardio detail screen takes, or null
 * when that screen has nothing to add. Only synced workouts qualify: in-app
 * entries (manual, sparky, workout plan, or no source) carry no route, heart
 * rate, or zones, and strength sessions are logged as weight and reps. Pass
 * `allowInApp` for an in-app entry that is a run, walk or ride (a GPS
 * recording or watch run is saved as one).
 */
export function cardioSessionFromDiaryEntry(
  session: IndividualSessionResponse,
  distanceUnit: 'km' | 'miles',
  options: { allowInApp?: boolean } = {}
): CardioSessionItem | null {
  if (!session.entry_date) return null;
  // In-app entries are skipped unless the caller asks for them.
  if (!options.allowInApp && canEditGroupedWorkout(session.source)) return null;
  if (session.exercise_snapshot?.modality === 'weight_reps') return null;
  if (session.sets.some((set) => set.weight != null || set.reps != null)) {
    return null;
  }

  const rawDistance = toFiniteNumber(session.distance);
  const distanceKm = rawDistance > 0 ? rawDistance : null;
  const rawDuration = toFiniteNumber(session.duration_minutes);
  const durMins = Math.round(rawDuration * 100) / 100;
  const rawPaceSecondsPerKm =
    distanceKm != null && durMins > 0
      ? Math.round((durMins * 60) / distanceKm)
      : null;
  const avgPaceSecondsPerKm =
    rawPaceSecondsPerKm != null && rawPaceSecondsPerKm > 0
      ? rawPaceSecondsPerKm
      : null;
  const formattedPace =
    avgPaceSecondsPerKm != null
      ? formatActivityPace(avgPaceSecondsPerKm, distanceUnit)
      : null;
  // The entry row comes straight from the database, where these columns are
  // numeric and so arrive as strings. Empty and zero both mean "not measured",
  // matching the server's activity item, so a walk shows no "0 floors".
  const floors = toFiniteNumber(session.floors_climbed);
  const elevationGain = toFiniteNumber(session.elevation_gain_meters);
  const movingSeconds = toFiniteNumber(session.moving_time_seconds);
  const avgCadence = toFiniteNumber(session.avg_cadence);
  const strideLengthCm = toFiniteNumber(session.stride_length_cm);
  const avgSpeedMps = toFiniteNumber(session.avg_speed_mps);
  const maxSpeedMps = toFiniteNumber(session.max_speed_mps);
  const rawWorkoutEffort = toFiniteNumber(session.workout_effort);
  const workoutEffort =
    Number.isInteger(rawWorkoutEffort) &&
    rawWorkoutEffort >= 1 &&
    rawWorkoutEffort <= 10
      ? rawWorkoutEffort
      : null;
  // Unlike the counts above, 0 °C is a real reading; only a missing value is null.
  const rawWeatherTemp: unknown = session.weather_temp_celsius;
  const weatherTemp =
    rawWeatherTemp == null ||
    (typeof rawWeatherTemp === 'string' && rawWeatherTemp.trim() === '') ||
    !Number.isFinite(Number(rawWeatherTemp))
      ? null
      : Number(rawWeatherTemp);
  return {
    id: session.id,
    userId: '',
    exerciseName:
      session.name ??
      session.exercise_snapshot?.name ??
      session.category ??
      'Workout',
    category: session.category ?? session.exercise_snapshot?.category ?? null,
    entryDate: session.entry_date,
    entryTime: session.entry_time ?? null,
    durationMinutes: session.duration_minutes,
    movingDurationMinutes:
      movingSeconds > 0 ? Math.round((movingSeconds / 60) * 100) / 100 : null,
    distanceMeters: distanceKm != null ? Math.round(distanceKm * 1000) : null,
    distanceFormatted:
      distanceKm != null ? distanceFromKm(distanceKm, distanceUnit) : null,
    avgPaceSecondsPerKm,
    formattedPace,
    caloriesBurned: session.calories_burned,
    avgHeartRate: session.avg_heart_rate,
    hrSource: session.hr_source ?? null,
    floorsClimbed: floors > 0 ? floors : null,
    elevationGainMeters: elevationGain > 0 ? elevationGain : null,
    avgCadence: avgCadence > 0 ? avgCadence : null,
    strideLengthCm: strideLengthCm > 0 ? strideLengthCm : null,
    workoutEffort,
    avgSpeedMps: avgSpeedMps > 0 ? avgSpeedMps : null,
    maxSpeedMps: maxSpeedMps > 0 ? maxSpeedMps : null,
    weatherTempCelsius: weatherTemp,
    weatherCondition: session.weather_condition ?? null,
    source: session.source,
    notes: session.notes,
    hasGpsTrack: false,
    modality: session.exercise_snapshot?.modality ?? null,
  };
}

export interface PacePoint {
  /** Distance from the start, in the display unit (km or mi). */
  distance: number;
  /** Seconds per display unit. */
  paceSeconds: number;
}

/** Each pace reading spans at least this long, which smooths GPS jitter. */
const PACE_WINDOW_SECONDS = 30;
/**
 * A distance series from an indoor run is a pedometer estimate whose rows are
 * stamped when a reading arrived, not when the distance was covered, so a 30 s
 * window can be off by several seconds and read 10 to 15% fast. Longer windows
 * average that out.
 */
const DISTANCE_SERIES_PACE_WINDOW_SECONDS = 120;
/** Readings slower than this (seconds per unit) are standing still. */
const MAX_PACE_SECONDS = 3600;
/** Points kept for the chart. */
const MAX_PACE_POINTS = 400;

interface PaceSample {
  t: number;
  meters: number;
  /** True when this sample starts a new stretch (e.g. after a pause gap). */
  breakBefore?: boolean;
}

type PaceTrackCandidate =
  | { t: number; dist: number; pos: TimedGpsPosition | null }
  | { t: number; dist: null; pos: TimedGpsPosition };

type GpsFixClassification =
  | { kind: 'valid'; hopMeters: number; nextAnchor: TimedGpsPosition }
  | { kind: 'pause'; nextAnchor: TimedGpsPosition }
  | { kind: 'confirmed-jump'; nextAnchor: TimedGpsPosition }
  | { kind: 'spike' };

function isPlausibleGpsHop(
  from: TimedGpsPosition,
  to: TimedGpsPosition
): boolean {
  const dtSeconds = (to.t - from.t) / 1000;
  if (!(dtSeconds > 0) || dtSeconds > PAUSE_GAP_SECONDS) return false;
  const meters = haversineMeters(from, to);
  return (
    Number.isFinite(meters) &&
    meters >= 0 &&
    meters / dtSeconds <= MAX_GPS_HOP_SPEED_MPS
  );
}

function classifyGpsFix(
  lastPositioned: TimedGpsPosition,
  pos: TimedGpsPosition,
  nextPos: TimedGpsPosition | null
): GpsFixClassification {
  const dtSeconds = (pos.t - lastPositioned.t) / 1000;
  const { hopMeters, nextAnchor, isIsolatedSpike } = evaluateGpsHop(
    lastPositioned,
    pos,
    nextPos,
    MAX_GPS_HOP_SPEED_MPS,
    PAUSE_GAP_SECONDS
  );
  if (dtSeconds > PAUSE_GAP_SECONDS) {
    return { kind: 'pause', nextAnchor };
  }
  const isSpeedCapViolation =
    hopMeters === 0 &&
    haversineMeters(lastPositioned, pos) / dtSeconds > MAX_GPS_HOP_SPEED_MPS;
  if (!isIsolatedSpike && !isSpeedCapViolation) {
    return { kind: 'valid', hopMeters, nextAnchor };
  }
  if (
    !isIsolatedSpike &&
    nextPos !== null &&
    !isPlausibleGpsHop(lastPositioned, nextPos) &&
    isPlausibleGpsHop(pos, nextPos)
  ) {
    return { kind: 'confirmed-jump', nextAnchor };
  }
  return { kind: 'spike' };
}

/**
 * Pace along a recorded or imported route: for each stretch of at least
 * `PACE_WINDOW_SECONDS` between trackpoints, the seconds per kilometer or mile
 * over it, plotted at the distance where it ended. Stretches that are
 * standing still are left out, so a red light is a gap and not a spike to an
 * hour per kilometer. Uses each point's own `dist` when the track carries it,
 * and falls back to the outlier-filtered path length between fixes
 * (`MAX_GPS_HOP_SPEED_MPS` cap, resetting across `PAUSE_GAP_SECONDS` gaps).
 */
export function paceSeriesFromTrack(
  points: readonly GpsTrackPoint[],
  unitMeters: number
): PacePoint[] {
  if (points.length < 2 || !(unitMeters > 0)) return [];

  const candidates: PaceTrackCandidate[] = [];
  for (const point of points) {
    const t = Date.parse(point.t);
    if (!Number.isFinite(t)) continue;
    // Out of order: leave the running distance and the last GPS fix alone.
    if (candidates.length > 0 && t <= candidates[candidates.length - 1].t) {
      continue;
    }
    const dist =
      typeof point.dist === 'number' &&
      Number.isFinite(point.dist) &&
      point.dist >= 0
        ? point.dist
        : null;
    const pos: TimedGpsPosition | null = hasCoordinates(point)
      ? { t, lat: point.lat, lon: point.lon }
      : null;
    if (dist !== null) {
      candidates.push({ t, dist, pos });
    } else if (pos !== null) {
      candidates.push({ t, dist: null, pos });
    }
  }

  const nextPosAfter: (TimedGpsPosition | null)[] =
    new Array<TimedGpsPosition | null>(candidates.length).fill(null);
  let upcomingPos: TimedGpsPosition | null = null;
  for (let i = candidates.length - 1; i >= 0; i--) {
    nextPosAfter[i] = upcomingPos;
    const pos = candidates[i].pos;
    if (pos !== null) upcomingPos = pos;
  }

  const samples: PaceSample[] = [];
  let running = 0;
  let lastPositioned: TimedGpsPosition | null = null;
  let lastPositionedMeters = 0;
  // True whenever `lastPositionedMeters` is no longer calibrated to the
  // authoritative `dist` frame at `lastPositioned.t` (e.g. after a GPS
  // blackout, a confirmed jump, or acquiring GPS mid-track after `dist`-only
  // readings). Cleared only when an accepted positioned `dist` point re-anchors
  // `lastPositioned`.
  let gpsBaselineDetached = false;
  // Deferred anchor for a detached GPS-only stretch during continuous `dist`
  // readings. Flushed with `breakBefore: true` only when another GPS-only fix
  // follows, so a lone resumed GPS fix never disturbs an active `dist` window.
  let pendingGpsAnchor: { t: number; meters: number } | null = null;
  let lastSampleProvenance: 'measured' | 'derived' | null = null;

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const { t } = candidate;
    const hasTrackPause =
      samples.length > 0 &&
      t - samples[samples.length - 1].t > PAUSE_GAP_SECONDS * 1000;
    let breakBefore =
      hasTrackPause && !(candidate.dist !== null && candidate.dist > running);
    let provenance: 'measured' | 'derived';

    if (candidate.dist !== null) {
      provenance = 'measured';
      running = candidate.dist;
      pendingGpsAnchor = null;
      if (lastSampleProvenance === 'derived' && gpsBaselineDetached) {
        breakBefore = true;
      }
      if (candidate.pos !== null) {
        if (!lastPositioned) {
          lastPositioned = candidate.pos;
          lastPositionedMeters = running;
          gpsBaselineDetached = false;
        } else {
          const fix = classifyGpsFix(
            lastPositioned,
            candidate.pos,
            nextPosAfter[i] ?? null
          );
          if (fix.kind !== 'spike') {
            lastPositioned = fix.nextAnchor;
            lastPositionedMeters = running;
            gpsBaselineDetached = false;
          }
        }
      }
    } else {
      const { pos } = candidate;
      provenance = 'derived';
      if (lastPositioned) {
        const fix = classifyGpsFix(
          lastPositioned,
          pos,
          nextPosAfter[i] ?? null
        );
        if (fix.kind === 'spike') {
          // Reject isolated, trailing, or uncorroborated GPS teleport outliers
          // without advancing the anchor or emitting a sample.
          continue;
        }
        if (fix.kind === 'pause' || fix.kind === 'confirmed-jump') {
          const hasInterveningDist =
            samples.length > 0 &&
            samples[samples.length - 1].t > lastPositioned.t;
          lastPositioned = fix.nextAnchor;
          lastPositionedMeters = running;
          gpsBaselineDetached = true;
          if (
            !hasTrackPause &&
            (fix.kind === 'pause' ||
              hasInterveningDist ||
              lastSampleProvenance === 'measured')
          ) {
            // A GPS blackout or jump occurred while coordinate-free `dist`
            // samples kept the track moving: reset the GPS anchor and defer
            // opening a derived pace window until a follow-up GPS fix arrives.
            pendingGpsAnchor = { t, meters: running };
            continue;
          }
          pendingGpsAnchor = null;
          breakBefore = true;
        } else {
          const nextMeters = Math.max(
            running,
            lastPositionedMeters + fix.hopMeters
          );
          lastPositioned = fix.nextAnchor;
          lastPositionedMeters = nextMeters;
          if (
            gpsBaselineDetached &&
            lastSampleProvenance === 'measured' &&
            pendingGpsAnchor === null
          ) {
            // Returning to GPS-only fixes after intervening `dist` samples on
            // an already-detached GPS baseline: re-anchor cleanly without
            // mixing provenances.
            running = nextMeters;
            if (!hasTrackPause) {
              pendingGpsAnchor = { t, meters: running };
              continue;
            }
            breakBefore = true;
          } else {
            running = nextMeters;
            if (pendingGpsAnchor !== null) {
              samples.push({
                t: pendingGpsAnchor.t,
                meters: pendingGpsAnchor.meters,
                breakBefore: true,
              });
              pendingGpsAnchor = null;
              breakBefore = false;
            }
          }
        }
      } else {
        lastPositioned = pos;
        lastPositionedMeters = running;
        if (samples.length > 0) {
          gpsBaselineDetached = true;
          if (!hasTrackPause) {
            pendingGpsAnchor = { t, meters: running };
            continue;
          }
          breakBefore = true;
        }
      }
    }

    samples.push({ t, meters: running, breakBefore });
    lastSampleProvenance = provenance;
  }

  return paceSeriesFromSamples(samples, unitMeters);
}

/**
 * A distance recorded against time with no route (an indoor session):
 * `[active seconds, cumulative metres]` rows, read in longer windows than a
 * track because the rows are a pedometer estimate (see
 * `DISTANCE_SERIES_PACE_WINDOW_SECONDS`).
 */
export function paceSeriesFromDistance(
  rows: readonly (readonly number[])[],
  unitMeters: number
): PacePoint[] {
  if (rows.length < 2 || !(unitMeters > 0)) return [];
  const samples = rows
    .filter((row) => row.length >= 2)
    .map((row) => ({ t: row[0] * 1000, meters: row[1] }))
    .sort((a, b) => a.t - b.t);
  return paceSeriesFromSamples(
    samples,
    unitMeters,
    DISTANCE_SERIES_PACE_WINDOW_SECONDS
  );
}

function paceSeriesFromSamples(
  samples: readonly PaceSample[],
  unitMeters: number,
  windowSeconds: number = PACE_WINDOW_SECONDS
): PacePoint[] {
  if (samples.length < 2) return [];
  const series: PacePoint[] = [];
  let anchor = samples[0];
  for (let i = 1; i < samples.length; i++) {
    const sample = samples[i];
    if (sample.breakBefore) {
      anchor = sample;
      continue;
    }
    const seconds = (sample.t - anchor.t) / 1000;
    if (seconds < windowSeconds) continue;
    const meters = sample.meters - anchor.meters;
    if (meters > 0) {
      const pace = seconds / (meters / unitMeters);
      if (pace > 0 && pace <= MAX_PACE_SECONDS) {
        series.push({
          distance: sample.meters / unitMeters,
          paceSeconds: pace,
        });
      }
    }
    anchor = sample;
  }

  if (series.length <= MAX_PACE_POINTS) return series;
  const step = Math.ceil(series.length / MAX_PACE_POINTS);
  const kept = series.filter(
    (_, i) => i % step === 0 || i === series.length - 1
  );
  let fastest = 0;
  for (let i = 1; i < series.length; i++) {
    if (series[i].paceSeconds < series[fastest].paceSeconds) fastest = i;
  }
  if (kept.includes(series[fastest])) return kept;
  const fastestPoint = series[fastest];
  const insertAt = kept.findIndex(
    (sample) => sample.distance > fastestPoint.distance
  );
  if (insertAt === -1) kept.push(fastestPoint);
  else kept.splice(insertAt, 0, fastestPoint);
  return kept;
}

/**
 * Per-km or per-mile splits for a stored workout, cut from its GPS track the
 * way a recording is. Heart rate per split comes from the readings that fall
 * inside it, when there are any. A stored track has no pause marks, so any
 * stop counts as time in the split.
 */
export function splitsFromTrack(
  points: readonly GpsTrackPoint[],
  unitMeters: number,
  heartRate: readonly { timestamp: number; bpm: number }[] = []
): RecordedSplit[] {
  const fixes: RecordedPoint[] = [];
  for (const point of points) {
    const t = Date.parse(point.t);
    // An indoor track has no fixes to measure splits along.
    if (!Number.isFinite(t) || !hasCoordinates(point)) continue;
    // Out of order or repeated: keep the first.
    if (fixes.length > 0 && t <= fixes[fixes.length - 1].t) continue;
    fixes.push({
      t,
      lat: point.lat,
      lon: point.lon,
      alt: typeof point.alt === 'number' ? point.alt : null,
      hacc: null,
      vacc: null,
      speed: null,
      course: null,
      seg: 0,
    });
  }
  return withSplitHeartRate(
    computeSplits(fixes, unitMeters),
    heartRate.map((sample) => ({ t: sample.timestamp, bpm: sample.bpm }))
  );
}
