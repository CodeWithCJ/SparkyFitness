import type {
  TransformedExerciseSession,
  WorkoutGpsPoint,
  WorkoutHrSample,
  WorkoutLapWindow,
  WorkoutTelemetry,
} from '../../types/healthRecords';
import {
  WORKOUT_INCOMPLETE_SERIES_KEYS,
  type AppleWorkoutZoneDuration,
  type WorkoutIncompleteSeriesKey,
} from '@workspace/shared';

/**
 * Moves telemetry a provider collected onto the outgoing exercise session.
 *
 * Shared by the HealthKit and Health Connect transformers: both providers reach
 * this point with the same optional fields on their raw record, and the rules
 * for what to upload (and what to strip from raw_data) are identical.
 */

/** Raw record fields the providers stash telemetry on before transformation. */
export interface RawWorkoutTelemetry {
  gps_points?: unknown;
  hr_samples?: unknown;
  laps?: unknown;
  telemetry?: unknown;
  /** Apple's heart-rate zone group for this workout, when HealthKit had one. */
  hr_zones?: unknown;
  /** Telemetry series whose native read failed transiently during collection. */
  incomplete_series?: unknown;
}

/** Keys carrying telemetry, stripped from raw_data to avoid sending it twice. */
const TELEMETRY_KEYS: readonly (keyof RawWorkoutTelemetry)[] = [
  'gps_points',
  'hr_samples',
  'laps',
  'telemetry',
  'hr_zones',
  'incomplete_series',
];

const VALID_INCOMPLETE_SERIES_KEYS: ReadonlySet<string> = new Set(
  WORKOUT_INCOMPLETE_SERIES_KEYS
);

const nonEmptyArray = <T>(value: unknown): T[] | undefined =>
  Array.isArray(value) && value.length > 0 ? (value as T[]) : undefined;

const validIncompleteSeries = (
  value: unknown
): WorkoutIncompleteSeriesKey[] | undefined => {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const seen = new Set<WorkoutIncompleteSeriesKey>();
  for (const item of value) {
    if (typeof item === 'string' && VALID_INCOMPLETE_SERIES_KEYS.has(item)) {
      seen.add(item as WorkoutIncompleteSeriesKey);
    }
  }
  if (seen.size === 0) return undefined;
  return WORKOUT_INCOMPLETE_SERIES_KEYS.filter((key) => seen.has(key));
};

/**
 * Returns a copy of the raw record without the telemetry arrays.
 *
 * raw_data is uploaded verbatim into exercise_entry_activity_details. Left
 * alone it would carry a second full copy of the GPS track and heart-rate
 * series, roughly doubling an already large payload for no benefit.
 */
export function stripTelemetryFromRawData(record: unknown): unknown {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return record;
  }
  const copy = { ...(record as Record<string, unknown>) };
  let stripped = false;
  for (const key of TELEMETRY_KEYS) {
    if (key in copy) {
      delete copy[key];
      stripped = true;
    }
  }
  return stripped ? copy : record;
}

/**
 * Attaches whatever telemetry the provider collected, leaving the session
 * untouched when there is none — so a device or OS version that yields no
 * telemetry produces exactly the payload it did before this existed.
 */
export function attachWorkoutTelemetry(
  session: TransformedExerciseSession,
  raw: RawWorkoutTelemetry
): TransformedExerciseSession {
  const gpsPoints = nonEmptyArray<WorkoutGpsPoint>(raw.gps_points);
  const hrSamples = nonEmptyArray<WorkoutHrSample>(raw.hr_samples);
  const laps = nonEmptyArray<WorkoutLapWindow>(raw.laps);
  const telemetry =
    raw.telemetry &&
    typeof raw.telemetry === 'object' &&
    !Array.isArray(raw.telemetry) &&
    Object.keys(raw.telemetry).length > 0
      ? (raw.telemetry as WorkoutTelemetry)
      : undefined;
  const hrZones = nonEmptyArray<AppleWorkoutZoneDuration>(raw.hr_zones);
  const incompleteSeries = validIncompleteSeries(raw.incomplete_series);

  if (
    !gpsPoints &&
    !hrSamples &&
    !laps &&
    !telemetry &&
    !hrZones &&
    !incompleteSeries
  )
    return session;

  if (gpsPoints) session.gps_points = gpsPoints;
  if (hrSamples) session.hr_samples = hrSamples;
  if (laps) session.laps = laps;
  if (telemetry) session.telemetry = telemetry;
  if (hrZones) session.hr_zones = hrZones;
  if (incompleteSeries) session.incomplete_series = incompleteSeries;

  session.raw_data = stripTelemetryFromRawData(session.raw_data);

  return session;
}
