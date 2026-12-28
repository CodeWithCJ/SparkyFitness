// Shared extraction of Garmin Connect's raw REST JSON (laps/splits, GPS/activity-detail
// metrics, and HR time-in-zone) into the relational shapes consumed by
// workoutTelemetryRepository. This is intentionally provider-shaped (Garmin field names
// in, camelCase/PascalCase variants tolerated) but produces a provider-neutral output.
//
// Used by both live sync (garminActivityProcessor.ts, session and simple-activity paths)
// and the one-off backfill script (scripts/backfillWorkoutTelemetry.script.ts) so the parsing
// logic only exists once — the "rule of two" in AGENTS.md applies here since this is
// already the third caller if you count both processor paths as one.

import { lapTypeFromProvider, type LapType } from '@workspace/shared';

export type UnknownRecord = Record<string, unknown>;

export function asRecord(val: unknown): UnknownRecord | null {
  if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
    return val as UnknownRecord;
  }
  return null;
}

export function asArray<T = unknown>(val: unknown): T[] {
  return Array.isArray(val) ? (val as T[]) : [];
}

export function num(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isNaN(n) ? null : n;
}

export function int(val: unknown): number | null {
  const n = num(val);
  return n === null ? null : Math.round(n);
}

export function str(val: unknown): string | null {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

export function firstNum(record: UnknownRecord, keys: string[]): number | null {
  for (const k of keys) {
    const v = record[k];
    const n = num(v);
    if (n !== null) return n;
  }
  return null;
}

export function firstInt(record: UnknownRecord, keys: string[]): number | null {
  const n = firstNum(record, keys);
  return n === null ? null : Math.round(n);
}

export function firstValue(record: UnknownRecord, keys: string[]): unknown {
  for (const k of keys) {
    const v = record[k];
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

/**
 * Parses a Garmin timestamp into a real instant.
 *
 * Garmin Connect sends naive wall-clock strings ("2026-07-30 06:12:34.0") with
 * no zone marker, which `new Date(...)` resolves against the *server's* zone.
 * That silently shifts every parsed instant by the server's UTC offset —
 * invisible on a UTC host, hours off on any host with TZ set. So a naive
 * string is pinned to UTC explicitly here, and callers must hand this a GMT
 * field rather than a Local one (see pickLapInstant below).
 *
 * Values that already carry a zone (ISO strings with Z/offset, epoch numbers,
 * Date objects) are unambiguous and pass through untouched.
 */
export function toUtcInstant(raw: unknown): Date | null {
  if (raw === undefined || raw === null || raw === '') return null;
  let value = raw as string | number | Date;
  if (typeof value === 'string') {
    const naive = value
      .trim()
      .match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/);
    if (naive) value = `${naive[1]}T${naive[2]}Z`;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Picks a lap boundary, preferring the unambiguous GMT field over the naive
 * local one. `startTimeLocal` is only reached when a payload carries no GMT
 * variant at all; it is a wall-clock reading with no offset attached, so
 * toUtcInstant can do no better than read it as UTC.
 */
function pickLapInstant(
  lap: UnknownRecord,
  gmtKeys: string[],
  localKeys: string[]
): Date | null {
  return (
    toUtcInstant(firstValue(lap, gmtKeys)) ??
    toUtcInstant(firstValue(lap, localKeys))
  );
}

export interface ExtractedLap {
  lap_index: number;
  start_time: Date;
  end_time: Date;
  duration_seconds: number;
  distance_meters: number | null;
  calories: number | null;
  avg_heart_rate: number | null;
  max_heart_rate: number | null;
  avg_speed_mps: number | null;
  max_speed_mps: number | null;
  avg_cadence: number | null;
  avg_power_watts: number | null;
  elevation_gain_meters: number | null;
  elevation_loss_meters: number | null;
  moving_time_seconds: number | null;
  avg_moving_speed_mps: number | null;
  /** Warm-up, active, recovery, ...; null when Garmin did not say. */
  lap_type: LapType | null;
  /** epoch ms, used only for windowing laps to the right exercise entry; not persisted */
  startMs: number;
  /** epoch ms, used only for windowing laps to the right exercise entry; not persisted */
  endMs: number;
}

export interface ExtractedGpsPoint {
  timestamp: Date;
  latitude: number;
  longitude: number;
  altitude_meters: number | null;
  speed_mps: number | null;
  heart_rate_bpm: number | null;
  respiration_rate_brpm: number | null;
  cadence: number | null;
  power_watts: number | null;
  /** Cumulative distance the device measured (sumDistance), metres. */
  distance_meters?: number | null;
  ground_contact_time_ms?: number | null;
  vertical_oscillation_mm?: number | null;
  stride_length_cm?: number | null;
  /** epoch ms, used only for windowing points to the right exercise entry; not persisted */
  timestampMs: number;
}

export interface ExtractedHrZone {
  zone_index: number;
  zone_lower_bpm: number | null;
  zone_upper_bpm: number | null;
  seconds_in_zone: number;
}

/**
 * Extracts lap/split data from a Garmin activity or workout-session payload.
 * Accepts `payload.laps` (already-normalized) or `payload.splits.lapDTOs` (raw Garmin Connect shape).
 */
export function extractGarminLaps(payload: UnknownRecord): ExtractedLap[] {
  const splits = asRecord(payload.splits);
  const rawLaps = asArray<UnknownRecord>(payload.laps ?? splits?.lapDTOs);
  if (rawLaps.length === 0) return [];

  return rawLaps.flatMap((lap: UnknownRecord, index: number) => {
    // A lap with no usable start time is skipped rather than stamped with the
    // import time: exercise_entry_laps.start_time is NOT NULL, and a fabricated
    // "now" is indistinguishable from a real reading once stored.
    const startTime = pickLapInstant(
      lap,
      ['start_time', 'startTimeGMT'],
      ['startTimeLocal']
    );
    if (startTime === null) return [];

    const durationSeconds = Math.round(
      firstNum(lap, ['duration_seconds', 'duration', 'elapsedDuration']) ?? 0
    );
    const endTime =
      pickLapInstant(lap, ['end_time', 'endTimeGMT'], ['endTimeLocal']) ??
      new Date(startTime.getTime() + durationSeconds * 1000);

    return [
      {
        lap_index: firstInt(lap, ['lap_index', 'lapIndex']) ?? index + 1,
        start_time: startTime,
        end_time: endTime,
        duration_seconds: durationSeconds,
        // Garmin reports lap distance in metres on every path we ingest: the FIT
        // transform maps LapMesg.totalDistance (metres) onto `distance`, and
        // Garmin Connect's lapDTOs are metres too.
        distance_meters: firstNum(lap, ['distance_meters', 'distance']),
        calories: firstNum(lap, ['calories']),
        avg_heart_rate: firstInt(lap, [
          'avg_heart_rate',
          'averageHR',
          'averageHeartRateInBeatsPerMinute',
        ]),
        max_heart_rate: firstInt(lap, [
          'max_heart_rate',
          'maxHR',
          'maxHeartRateInBeatsPerMinute',
        ]),
        avg_speed_mps: firstNum(lap, ['avg_speed_mps', 'averageSpeed']),
        max_speed_mps: firstNum(lap, ['max_speed_mps', 'maxSpeed']),
        avg_cadence: firstInt(lap, [
          'avg_cadence',
          'averageRunCadence',
          'averageCadence',
        ]),
        avg_power_watts: firstNum(lap, ['avg_power_watts', 'averagePower']),
        elevation_gain_meters: firstNum(lap, [
          'elevation_gain_meters',
          'elevationGain',
        ]),
        elevation_loss_meters: firstNum(lap, [
          'elevation_loss_meters',
          'elevationLoss',
        ]),
        // FIT laps duplicate duration/speed onto movingDuration/averageMovingSpeed
        // (fitActivityTransform.ts buildLapDtos): FIT's LapMesg has no separate
        // "excluding stops" figure at lap granularity, so moving and total are
        // the same value there. Garmin Connect's lapDTOs can differ.
        moving_time_seconds: firstInt(lap, [
          'moving_time_seconds',
          'movingDuration',
        ]),
        avg_moving_speed_mps: firstNum(lap, [
          'avg_moving_speed_mps',
          'averageMovingSpeed',
        ]),
        lap_type: lapTypeFromProvider(lap.lap_type ?? lap.intensityType),
        startMs: startTime.getTime(),
        endMs: endTime.getTime(),
      },
    ];
  });
}

/**
 * Parses a raw trackpoint time, returning null when it is missing or unusable.
 *
 * A point with no usable time is skipped rather than stamped with the import
 * time: the stored trackpoint would be indistinguishable from a real reading,
 * and _bulkInsertExerciseEntryGpsPointsWithClient orders the track by this
 * value, so fabricated "now" timestamps silently reorder the route. This mirrors
 * the same decision in extractGarminLaps above.
 */
function toTrackpointTimestamp(raw: unknown): Date | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const timestamp = new Date(raw as string | number | Date);
  return Number.isNaN(timestamp.getTime()) ? null : timestamp;
}

function scaled(value: number | null, factor: number): number | null {
  return value === null ? null : value * factor;
}

/**
 * Extracts GPS/telemetry trackpoints from a Garmin activity or workout-session payload.
 * Tries, in order: `payload.gps_points` (already-normalized), `payload.details.activityDetailMetrics`
 * (Garmin's column-indexed metric rows, using `metricDescriptors` to find each field's index),
 * then `payload.details.geoPolylineDTO.polyline` (map-only polyline, no telemetry).
 *
 * Points without a usable timestamp are dropped — see toTrackpointTimestamp.
 */
export function isValidCoordinate(
  lat: number | null,
  lon: number | null
): boolean {
  if (lat === null || lon === null) return false;
  if (lat === 0 && lon === 0) return false;
  return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

export function extractGarminGpsPoints(
  payload: UnknownRecord
): ExtractedGpsPoint[] {
  if (Array.isArray(payload.gps_points)) {
    return asArray<UnknownRecord>(payload.gps_points).flatMap(
      (rawPt: UnknownRecord) => {
        const pt = asRecord(rawPt);
        if (pt === null) return [];
        const timestamp = toTrackpointTimestamp(pt.timestamp);
        if (timestamp === null) return [];
        const lat = firstNum(pt, ['latitude']);
        const lon = firstNum(pt, ['longitude']);
        const validCoord = isValidCoordinate(lat, lon);
        return {
          timestamp,
          latitude: validCoord ? lat! : 0,
          longitude: validCoord ? lon! : 0,
          altitude_meters: firstNum(pt, ['altitude_meters']),
          speed_mps: firstNum(pt, ['speed_mps']),
          heart_rate_bpm: firstInt(pt, ['heart_rate_bpm']),
          respiration_rate_brpm: firstInt(pt, ['respiration_rate_brpm']),
          cadence: firstInt(pt, ['cadence']),
          power_watts: firstNum(pt, ['power_watts']),
          timestampMs: timestamp.getTime(),
        };
      }
    );
  }

  const details = asRecord(payload.details);
  const geoPolylineDTO = asRecord(details?.geoPolylineDTO);
  const polyline = asArray<UnknownRecord>(geoPolylineDTO?.polyline);
  const polyByTime = new Map<number, { lat: number; lon: number }>();
  for (const rawPt of polyline) {
    const pt = asRecord(rawPt);
    if (pt === null) continue;
    const ts = toTrackpointTimestamp(firstValue(pt, ['time']));
    const lat = firstNum(pt, ['lat', 'latitude']);
    const lon = firstNum(pt, ['lon', 'longitude']);
    if (ts !== null && isValidCoordinate(lat, lon)) {
      polyByTime.set(ts.getTime(), { lat: lat!, lon: lon! });
    }
  }

  const activityDetailMetrics = asArray<UnknownRecord>(
    details?.activityDetailMetrics
  );
  if (activityDetailMetrics.length > 0) {
    const descriptors = asArray<UnknownRecord>(details?.metricDescriptors);
    // Keys are tried in the order given, not the order Garmin lists them:
    // a run carries both directRunCadence (one foot) and directDoubleCadence
    // (steps a minute), and the descriptor order put the one-foot count first.
    const getMetricIdx = (...keys: string[]) => {
      for (const key of keys) {
        const desc = descriptors.find((d: UnknownRecord) => d.key === key);
        const idx = num(desc?.metricsIndex);
        if (idx !== null) return idx;
      }
      return -1;
    };

    const latIdx = getMetricIdx('directLatitude', 'latitude');
    const lonIdx = getMetricIdx('directLongitude', 'longitude');
    const altIdx = getMetricIdx('directElevation', 'elevation');
    const hrIdx = getMetricIdx('directHeartRate', 'heartRate');
    const speedIdx = getMetricIdx('directSpeed', 'speed');
    // directDoubleCadence is what our own FIT importer emits
    // (fitActivityTransform.ts); directRunCadence/cadence cover Garmin
    // Connect's REST payload shapes.
    // Every present descriptor, in priority order: a row whose preferred
    // cadence is null falls back to the next one.
    const cadIdxs: number[] = [];
    for (const key of CADENCE_KEYS) {
      const idx = getMetricIdx(key);
      if (idx >= 0) cadIdxs.push(idx);
    }
    const cadenceOf = (metrics: unknown[]): number | null => {
      for (const idx of cadIdxs) {
        const value = int(metrics[idx]);
        if (value !== null) return value;
      }
      return null;
    };
    const tsIdx = getMetricIdx('directTimestamp', 'timestamp');
    // Read for every activity, not only outdoor ones: an indoor run has no
    // coordinates, and these readings are all its track has.
    const powerIdx = getMetricIdx('directPower');
    const distIdx = getMetricIdx('sumDistance');
    const gctIdx = getMetricIdx('directGroundContactTime');
    // Garmin Connect reports vertical oscillation in centimetres.
    const voIdx = getMetricIdx('directVerticalOscillation');
    const strideIdx = getMetricIdx('directStrideLength');

    return activityDetailMetrics.flatMap((metricRow: UnknownRecord) => {
      const metrics = asArray<unknown>(metricRow.metrics);
      const at = (idx: number) => (idx >= 0 ? num(metrics[idx]) : null);
      const timestamp = toTrackpointTimestamp(
        tsIdx >= 0 ? metrics[tsIdx] : undefined
      );
      if (timestamp === null) return [];

      // 1. Prefer coordinates from geoPolylineDTO matched by timestamp.
      // geoPolylineDTO is unshifted and produced directly by Garmin's map polyline engine.
      const polyCoord = polyByTime.get(timestamp.getTime());
      let lat = polyCoord?.lat ?? null;
      let lon = polyCoord?.lon ?? null;

      if (lat === null || lon === null) {
        if (
          latIdx >= 0 &&
          lonIdx >= 0 &&
          latIdx < metrics.length &&
          lonIdx < metrics.length
        ) {
          lat = num(metrics[latIdx]);
          lon = num(metrics[lonIdx]);
        }
      }

      const validCoord = isValidCoordinate(lat, lon);

      return {
        timestamp,
        latitude: validCoord ? lat! : 0,
        longitude: validCoord ? lon! : 0,
        altitude_meters: altIdx >= 0 ? num(metrics[altIdx]) : null,
        speed_mps: speedIdx >= 0 ? num(metrics[speedIdx]) : null,
        heart_rate_bpm: hrIdx >= 0 ? int(metrics[hrIdx]) : null,
        respiration_rate_brpm: null,
        cadence: cadenceOf(metrics),
        power_watts: at(powerIdx),
        distance_meters: at(distIdx),
        ground_contact_time_ms: at(gctIdx),
        vertical_oscillation_mm: scaled(at(voIdx), 10),
        stride_length_cm: at(strideIdx),
        timestampMs: timestamp.getTime(),
      };
    });
  }

  if (polyline.length > 0) {
    return polyline.flatMap((rawPt: UnknownRecord) => {
      const pt = asRecord(rawPt);
      if (pt === null) return [];
      const timestamp = toTrackpointTimestamp(firstValue(pt, ['time']));
      if (timestamp === null) return [];
      const lat = firstNum(pt, ['lat', 'latitude']);
      const lon = firstNum(pt, ['lon', 'longitude']);
      if (!isValidCoordinate(lat, lon)) return [];
      return {
        timestamp,
        latitude: lat!,
        longitude: lon!,
        altitude_meters: firstNum(pt, ['altitude', 'altitude_meters']),
        speed_mps: firstNum(pt, ['speed']),
        heart_rate_bpm: firstInt(pt, ['heartRate', 'bpm']),
        respiration_rate_brpm: firstInt(pt, ['respiration']),
        cadence: firstInt(pt, ['cadence']),
        power_watts: firstNum(pt, ['power']),
        timestampMs: timestamp.getTime(),
      };
    });
  }

  return [];
}

/**
 * Extracts heart-rate time-in-zone splits from Garmin's `hr_in_timezones` payload
 * (python-garminconnect `get_activity_hr_in_timezones`, a list of per-zone objects).
 * The upper bound of each zone is inferred from the next zone's lower bound when the
 * list is sorted by zone number, since Garmin only reports the lower boundary per zone.
 */
export function extractGarminHrZones(
  payload: UnknownRecord
): ExtractedHrZone[] {
  const rawZones = asArray<UnknownRecord>(payload.hr_in_timezones);
  if (rawZones.length === 0) return [];

  const normalized = rawZones
    .map((zone: UnknownRecord) => ({
      // Keep this nullable rather than defaulting to 0: a missing zone-index
      // key and a genuine zero-indexed zone are otherwise indistinguishable,
      // and the old `?? 0` sentinel dropped every zone 0 for sources that
      // index zones from 0 (filtered out below by `zone_index > 0`).
      zone_index: firstInt(zone, [
        'zone_index',
        'zoneNumber',
        'zone_number',
        'zone',
      ]),
      zone_lower_bpm: firstNum(zone, [
        'zone_lower_bpm',
        'zoneLowBoundary',
        'zone_low_boundary',
        'lowerBound',
      ]),
      seconds_in_zone:
        firstInt(zone, ['seconds_in_zone', 'secsInZone', 'secs_in_zone']) ?? 0,
    }))
    .filter(
      (zone): zone is typeof zone & { zone_index: number } =>
        zone.zone_index !== null && zone.zone_index >= 0
    )
    .sort((a, b) => a.zone_index - b.zone_index);

  return normalized.map((zone, index) => ({
    zone_index: zone.zone_index,
    zone_lower_bpm: zone.zone_lower_bpm,
    zone_upper_bpm:
      index + 1 < normalized.length &&
      normalized[index + 1].zone_lower_bpm !== null
        ? (normalized[index + 1].zone_lower_bpm as number) - 1
        : null,
    seconds_in_zone: zone.seconds_in_zone,
  }));
}

export interface GarminExerciseEntryTelemetry {
  max_heart_rate: number | null;
  avg_speed_mps: number | null;
  max_speed_mps: number | null;
  avg_cadence: number | null;
  max_cadence: number | null;
  elevation_gain_meters: number | null;
  elevation_loss_meters: number | null;
  floors_climbed: number | null;
  vo2_max_estimate: number | null;
  moving_time_seconds: number | null;
  elapsed_time_seconds: number | null;
  resting_calories: number | null;
  active_calories: number | null;
  avg_moving_speed_mps: number | null;
  min_elevation_meters: number | null;
  max_elevation_meters: number | null;
  weather_temp_celsius: number | null;
  weather_condition: string | null;
  weather_wind_speed_mps: number | null;
  weather_humidity_percentage: number | null;
  gear_name: string | null;
  gear_external_id: string | null;
  avg_power_watts: number | null;
  max_power_watts: number | null;
  normalized_power_watts: number | null;
  training_load: number | null;
  aerobic_training_effect: number | null;
  anaerobic_training_effect: number | null;
  ground_contact_time_ms: number | null;
  vertical_oscillation_mm: number | null;
  stride_length_cm: number | null;
  avg_respiration_brpm: number | null;
  max_respiration_brpm: number | null;
  avg_temperature_celsius: number | null;
  max_temperature_celsius: number | null;
  stroke_count: number | null;
}

/**
 * Derives the exercise_entries telemetry columns (added in 20260730000000 and
 * 20260731000000) from a Garmin activity payload. Shared by the live simple-activity
 * sync path (garminActivityProcessor.ts) and the one-off backfill script
 * (scripts/backfillWorkoutTelemetry.script.ts) so this field mapping only exists once.
 */
export function extractGarminTelemetryFields(
  payload: UnknownRecord
): GarminExerciseEntryTelemetry {
  const activity = asRecord(payload.activity) ?? {};

  const maxHR = firstInt(activity, ['maxHR', 'maxHeartRateInBeatsPerMinute']);
  const avgCadence = firstInt(activity, [
    'averageRunningCadenceInStepsPerMinute',
    'averageCadence',
  ]);
  const maxCadence = firstInt(activity, [
    'maxRunningCadenceInStepsPerMinute',
    'maxCadence',
  ]);

  const movingDuration = firstNum(activity, ['movingDuration']);
  const movingTimeSeconds =
    movingDuration !== null ? Math.round(movingDuration * 60) : null;

  const elapsedDuration = firstNum(activity, ['elapsedDuration']);
  const elapsedTimeSeconds =
    elapsedDuration !== null ? Math.round(elapsedDuration * 60) : null;

  const restingCalories = firstInt(activity, ['bmrCalories']);
  const activeCaloriesValue = firstInt(activity, ['active_calories']);

  const weather = asRecord(payload.weather) ?? {};
  const measurementSystem = str(weather.measurementSystem)?.toLowerCase();
  const isMetricWeather = measurementSystem === 'metric';
  const rawWeatherTemp = firstNum(weather, [
    'temp',
    'apparentTemp',
    'currentTemp',
  ]);
  const weatherTempCelsius =
    rawWeatherTemp !== null
      ? isMetricWeather
        ? rawWeatherTemp
        : ((rawWeatherTemp - 32) * 5) / 9
      : null;

  const rawWindSpeed = firstNum(weather, ['windSpeed']);
  const weatherWindSpeedMps =
    rawWindSpeed !== null
      ? isMetricWeather
        ? rawWindSpeed / 3.6
        : rawWindSpeed * 0.44704
      : null;

  const weatherTypeDTO = asRecord(weather.weatherTypeDTO);
  const weatherCondition = str(weatherTypeDTO?.desc) ?? str(weather.conditions);

  const gearArr = asArray<UnknownRecord>(payload.gear);
  const rawGear =
    gearArr.length > 0 ? gearArr[0] : (asRecord(payload.gear) ?? {});

  const gearName =
    str(rawGear.displayName) ??
    str(rawGear.customMakeModel) ??
    str(rawGear.gearMakeName);

  const gearPkVal = firstValue(rawGear, ['uuid', 'gearPk']);
  const gearExternalId =
    gearPkVal !== undefined && gearPkVal !== null ? String(gearPkVal) : null;

  const verticalOscillationCm = firstNum(activity, ['avgVerticalOscillation']);

  return {
    max_heart_rate: maxHR,
    avg_speed_mps: firstNum(activity, ['averageSpeed']),
    max_speed_mps: firstNum(activity, ['maxSpeed']),
    avg_cadence: avgCadence,
    max_cadence: maxCadence,
    elevation_gain_meters: firstNum(activity, [
      'elevationGain',
      'elevationCorrectedGain',
    ]),
    elevation_loss_meters: firstNum(activity, [
      'elevationLoss',
      'elevationCorrectedLoss',
    ]),
    floors_climbed: firstInt(activity, ['floorsClimbed']),
    vo2_max_estimate: firstNum(activity, ['vo2MaxEstimate', 'vO2MaxValue']),
    moving_time_seconds: movingTimeSeconds,
    elapsed_time_seconds: elapsedTimeSeconds,
    resting_calories: restingCalories,
    active_calories: activeCaloriesValue,
    avg_moving_speed_mps: firstNum(activity, [
      'averageMovingSpeed',
      'avgMovingSpeed',
    ]),
    min_elevation_meters: firstNum(activity, ['minElevation']),
    max_elevation_meters: firstNum(activity, ['maxElevation']),
    weather_temp_celsius: weatherTempCelsius,
    weather_condition: weatherCondition,
    weather_wind_speed_mps: weatherWindSpeedMps,
    weather_humidity_percentage: firstNum(weather, ['relativeHumidity']),
    gear_name: gearName,
    gear_external_id: gearExternalId,
    avg_power_watts: firstNum(activity, ['avgPower', 'averagePower', 'power']),
    max_power_watts: firstNum(activity, ['maxPower']),
    normalized_power_watts: firstNum(activity, ['normPower']),
    training_load: firstNum(activity, [
      'activityTrainingLoad',
      'training_load',
    ]),
    aerobic_training_effect: firstNum(activity, ['aerobicTrainingEffect']),
    anaerobic_training_effect: firstNum(activity, ['anaerobicTrainingEffect']),
    ground_contact_time_ms: firstNum(activity, ['avgGroundContactTime']),
    // Garmin Connect reports vertical oscillation in centimetres.
    vertical_oscillation_mm:
      verticalOscillationCm !== null ? verticalOscillationCm * 10 : null,
    stride_length_cm: firstNum(activity, ['avgStrideLength']),
    avg_respiration_brpm: firstNum(activity, ['avgRespirationRate']),
    max_respiration_brpm: firstNum(activity, ['maxRespirationRate']),
    avg_temperature_celsius: firstNum(activity, ['avgTemperature']),
    max_temperature_celsius: firstNum(activity, ['maxTemperature']),
    stroke_count: firstInt(activity, ['strokes', 'totalStrokes']),
  };
}

/**
 * How hard the person rated the workout on the watch, 1 to 10. Kept out of the
 * telemetry fields: a workout that was not rated must not blank a rating given
 * in SparkyFitness, so there is no key at all then.
 */
export function garminWorkoutEffort(payload: UnknownRecord): {
  workout_effort?: number;
} {
  const effort = num(asRecord(payload.activity)?.workout_effort);
  return effort !== null &&
    Number.isInteger(effort) &&
    effort >= 1 &&
    effort <= 10
    ? { workout_effort: effort }
    : {};
}

/**
 * Finds the exercise-entry group whose [startMs, endMs] window contains the given
 * timestamp. Falls back to the first group so telemetry outside every group's window
 * (e.g. a warm-up lap before set tracking started) isn't silently dropped.
 */
export function findGroupForTimestamp<
  T extends { startMs: number | null; endMs: number | null },
>(groups: T[], timestampMs: number): T | undefined {
  if (groups.length === 0) return undefined;
  if (groups.length <= 16) {
    const match = groups.find(
      (g) =>
        g.startMs !== null &&
        g.endMs !== null &&
        timestampMs >= g.startMs &&
        timestampMs <= g.endMs
    );
    return match ?? groups[0];
  }

  // Binary search candidate interval when groups are chronologically ordered
  let low = 0;
  let high = groups.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const g = groups[mid];
    if (g.startMs !== null && g.endMs !== null) {
      if (timestampMs >= g.startMs && timestampMs <= g.endMs) {
        return g;
      }
      if (timestampMs < g.startMs) {
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    } else {
      break;
    }
  }

  const match = groups.find(
    (g) =>
      g.startMs !== null &&
      g.endMs !== null &&
      timestampMs >= g.startMs &&
      timestampMs <= g.endMs
  );
  return match ?? groups[0];
}

// Cadence descriptors in priority order. directDoubleCadence is what our own
// FIT importer emits; the rest cover Garmin Connect's REST payload shapes.
const CADENCE_KEYS = [
  'directDoubleCadence',
  'directCadence',
  'directRunCadence',
  'directBikeCadence',
  'cadence',
];

// Below this the watch's own figures already match its total (rounding).
const CALIBRATION_TOLERANCE = 0.005;
// Outside this the totals disagree for some other reason than calibration
// (a corrupt stream, a merged activity), and rescaling would hide it.
const CALIBRATION_MAX_CHANGE = 0.3;

/**
 * Rescales an indoor activity's laps and per-second readings to the distance
 * Garmin saved for the whole activity.
 *
 * Calibrating a treadmill run on the watch ("Calibrate and Save") corrects
 * only the activity's total: Garmin still sends the laps and the per-second
 * distance and speed the foot sensor measured. Left alone, the laps add up to
 * more (or less) than the run and every lap pace disagrees with the summary.
 * One corrected total cannot say which lap the error belongs to, so every lap
 * takes the same share of the correction.
 *
 * Outdoor activities are left as recorded: their distance comes from the
 * route. Returns the inputs unchanged when nothing needs scaling.
 */
export function calibrateIndoorTelemetry(
  laps: ExtractedLap[],
  points: ExtractedGpsPoint[],
  totalMeters: number | null
): {
  laps: ExtractedLap[];
  points: ExtractedGpsPoint[];
  factor: number;
  // Which streams were corrected: null when that stream was left as it was.
  lapFactor: number | null;
  pointFactor: number | null;
} {
  const unchanged = {
    laps,
    points,
    factor: 1,
    lapFactor: null,
    pointFactor: null,
  };
  if (totalMeters === null || !(totalMeters > 0)) return unchanged;
  // No readings at all does not prove an indoor activity: a failed details
  // request leaves an outdoor one with laps and no points.
  if (points.length === 0) return unchanged;
  if (points.some((p) => isValidCoordinate(p.latitude, p.longitude))) {
    return unchanged;
  }

  let pointMax = 0;
  for (const point of points) {
    const dist = point.distance_meters;
    if (typeof dist === 'number' && Number.isFinite(dist)) {
      pointMax = Math.max(pointMax, dist);
    }
  }
  const lapSum = laps.reduce((sum, lap) => sum + (lap.distance_meters ?? 0), 0);

  // Laps and the point stream come from separate Garmin requests and need not
  // agree, so each is corrected against its own measurement. The bounds are
  // inclusive; the epsilon absorbs floating-point error.
  const epsilon = 1e-9;
  const factorFor = (measured: number): number | null => {
    if (!(measured > 0)) return null;
    const factor = totalMeters / measured;
    const change = Math.abs(factor - 1);
    if (change < CALIBRATION_TOLERANCE - epsilon) return null;
    if (change > CALIBRATION_MAX_CHANGE + epsilon) return null;
    return factor;
  };
  const pointFactor = factorFor(pointMax);
  // A lap with no distance makes the sum a partial total, not a measurement.
  const lapsComplete = laps.every(
    (lap) => typeof lap.distance_meters === 'number'
  );
  const lapFactor = lapsComplete ? factorFor(lapSum) : null;
  if (pointFactor === null && lapFactor === null) return unchanged;

  const scaleBy = (factor: number | null) => {
    return (value: number | null | undefined): number | null => {
      if (typeof value !== 'number') return null;
      return factor === null ? value : value * factor;
    };
  };
  const scaleLap = scaleBy(lapFactor);
  // Without any point distance the laps' factor is the only measurement.
  const effectivePointFactor = pointFactor ?? (pointMax > 0 ? null : lapFactor);
  const scalePoint = scaleBy(effectivePointFactor);
  return {
    factor: pointFactor ?? lapFactor ?? 1,
    lapFactor,
    pointFactor: effectivePointFactor,
    laps: laps.map((lap) => ({
      ...lap,
      distance_meters: scaleLap(lap.distance_meters),
      avg_speed_mps: scaleLap(lap.avg_speed_mps),
      max_speed_mps: scaleLap(lap.max_speed_mps),
      avg_moving_speed_mps: scaleLap(lap.avg_moving_speed_mps),
    })),
    points: points.map((point) => ({
      ...point,
      speed_mps: scalePoint(point.speed_mps),
      distance_meters: scalePoint(point.distance_meters),
      stride_length_cm: scalePoint(point.stride_length_cm),
    })),
  };
}
