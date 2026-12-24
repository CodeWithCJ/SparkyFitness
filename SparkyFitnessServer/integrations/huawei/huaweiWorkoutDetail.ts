/**
 * Route, laps and heart-rate series of a Huawei activity record. Storage is
 * the same as the phone's own recordings and ZeppBridge's: all three writers
 * replace by entry, so applying a workout twice stores it once.
 */
import {
  MAX_WORKOUT_TRACK_POINTS,
  type AttachExerciseEntryGpsTrackRequest,
} from '@workspace/shared';
import exerciseEntryService from '../../services/exerciseEntryService.js';
import exerciseEntryRepository, {
  type TelemetryFields,
} from '../../models/exerciseEntry.js';
import { HUAWEI_SOURCE } from './huaweiConstants.js';
import {
  fieldNumber,
  samplePointSchema,
  sectionSchema,
  type HuaweiActivityRecord,
  type HuaweiSamplePoint,
} from './huaweiTypes.js';

type TrackPoint = AttachExerciseEntryGpsTrackRequest['points'][number];

/** A reading counts for a route point when it is this close in time. */
const MAX_SAMPLE_GAP_MS = 5_000;
const MIN_BPM = 30;
const MAX_BPM = 250;
/** Huawei's `coordinate` value for China's shifted GCJ-02 system. */
const GCJ_02 = 2;

interface Lap {
  lap_index: number;
  start_time: string;
  end_time: string;
  distance_meters?: number;
  avg_heart_rate?: number;
}

export interface HuaweiWorkoutTrack {
  points: TrackPoint[];
  hrSamples: Array<{ t: string; bpm: number }>;
  laps: Lap[];
}

interface Reading {
  ms: number;
  value: number;
}

/** Detail points by data type. `details` holds sample sets of sample points. */
function detailPoints(record: HuaweiActivityRecord) {
  const byType = new Map<string, Array<HuaweiSamplePoint & { ms: number }>>();
  for (const set of record.details ?? []) {
    const points = (set as { samplePoints?: unknown } | null)?.samplePoints;
    if (!Array.isArray(points)) continue;
    for (const item of points) {
      const parsed = samplePointSchema.safeParse(item);
      if (!parsed.success) continue;
      const { dataTypeName, startTime } = parsed.data;
      if (!dataTypeName || !startTime) continue;
      const list = byType.get(dataTypeName) ?? [];
      // Detail times are nanoseconds.
      list.push({ ...parsed.data, ms: Math.round(startTime / 1e6) });
      byType.set(dataTypeName, list);
    }
  }
  for (const list of byType.values()) list.sort((a, b) => a.ms - b.ms);
  return byType;
}

function readings(
  points: Array<HuaweiSamplePoint & { ms: number }> | undefined,
  field: string,
  min: number,
  max: number
): Reading[] {
  return (points ?? []).flatMap((point) => {
    const value = fieldNumber(point, field);
    return value !== null && value >= min && value <= max
      ? [{ ms: point.ms, value }]
      : [];
  });
}

/**
 * The nearest reading to each time asked for. Times must be asked in order:
 * the cursor only moves forward.
 */
function nearest(list: Reading[]) {
  let index = 0;
  return (ms: number): number | undefined => {
    while (
      index + 1 < list.length &&
      Math.abs(list[index + 1]!.ms - ms) <= Math.abs(list[index]!.ms - ms)
    ) {
      index += 1;
    }
    const reading = list[index];
    return reading && Math.abs(reading.ms - ms) <= MAX_SAMPLE_GAP_MS
      ? reading.value
      : undefined;
  };
}

function buildLaps(record: HuaweiActivityRecord): Lap[] {
  return (record.activitySummary?.sectionSummary ?? [])
    .flatMap((item) => {
      const parsed = sectionSchema.safeParse(item);
      return parsed.success && parsed.data.endTime > parsed.data.startTime
        ? [parsed.data]
        : [];
    })
    .sort((a, b) => a.startTime - b.startTime)
    .map((section, index): Lap => {
      const data = (section.sectionDataList ?? []).flatMap((item) => {
        const parsed = samplePointSchema.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      });
      const named = (suffix: string) =>
        data.find((point) => point.dataTypeName?.endsWith(suffix));
      const distance = fieldNumber(named('.distance.total'), 'distance');
      const heartRate = fieldNumber(
        named('.exercise_heart_rate.statistics') ??
          named('.heart_rate.statistics'),
        'avg'
      );
      return {
        lap_index: index + 1,
        start_time: new Date(section.startTime).toISOString(),
        end_time: new Date(section.endTime).toISOString(),
        ...(distance !== null &&
          distance >= 0 && { distance_meters: distance }),
        ...(heartRate !== null &&
          heartRate > 0 &&
          heartRate <= 300 && { avg_heart_rate: heartRate }),
      };
    });
}

/**
 * The route with each point's nearest heart rate, cadence and altitude, the
 * heart rate series, and the watch's segments as laps. Speed is left out: the
 * server derives it from the coordinates.
 */
export function buildWorkoutTrack(
  record: HuaweiActivityRecord
): HuaweiWorkoutTrack {
  const byType = detailPoints(record);
  const heartRate = readings(
    byType.get('com.huawei.instantaneous.exercise_heart_rate'),
    'bpm',
    MIN_BPM,
    MAX_BPM
  );
  const cadence = readings(
    byType.get('com.huawei.instantaneous.steps.rate'),
    'step_rate',
    1,
    400
  );
  const altitude = readings(
    byType.get('com.huawei.instantaneous.altitude'),
    'altitude',
    -500,
    10_000
  );

  const route = (
    byType.get('com.huawei.instantaneous.location.sample') ?? []
  ).flatMap((point) => {
    const latitude = fieldNumber(point, 'latitude');
    const longitude = fieldNumber(point, 'longitude');
    // Shifted coordinates would draw the route in the wrong place.
    if (fieldNumber(point, 'coordinate') === GCJ_02) return [];
    if (latitude === null || longitude === null) return [];
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return [];
    // A fix of exactly 0,0 is "no fix", not a place.
    if (latitude === 0 && longitude === 0) return [];
    return [{ ms: point.ms, latitude, longitude }];
  });

  // Thin an over-long route evenly rather than failing the workout.
  const stride = Math.max(
    1,
    Math.ceil(route.length / MAX_WORKOUT_TRACK_POINTS)
  );
  const heartRateAt = nearest(heartRate);
  const cadenceAt = nearest(cadence);
  const altitudeAt = nearest(altitude);
  const points: TrackPoint[] = [];
  for (let i = 0; i < route.length; i += stride) {
    const { ms, latitude, longitude } = route[i]!;
    const hr = heartRateAt(ms);
    const cad = cadenceAt(ms);
    const alt = altitudeAt(ms);
    points.push({
      t: new Date(ms).toISOString(),
      lat: latitude,
      lon: longitude,
      ...(alt !== undefined && { alt }),
      ...(hr !== undefined && { hr: Math.round(hr) }),
      ...(cad !== undefined && { cad }),
    });
  }

  return {
    points,
    hrSamples: heartRate.map(({ ms, value }) => ({
      t: new Date(ms).toISOString(),
      bpm: Math.round(value),
    })),
    laps: buildLaps(record),
  };
}

/** Stores a workout's route, laps and heart rate series on its entry. */
export async function applyWorkoutDetail(
  userId: string,
  createdByUserId: string,
  entryId: string,
  record: HuaweiActivityRecord,
  /** Huawei's own figures for the workout, which win over derived ones. */
  summary: TelemetryFields & { avg_heart_rate?: unknown }
): Promise<void> {
  const track = buildWorkoutTrack(record);
  // A heart rate the person corrected in the diary stays theirs. Read before
  // the series import, which writes the samples' own average.
  const stored = await exerciseEntryRepository.getExerciseEntryById(
    entryId,
    userId
  );
  const own =
    stored?.manual_fields?.includes('avg_heart_rate') === true
      ? { ...summary, avg_heart_rate: stored.avg_heart_rate }
      : summary;
  try {
    if (track.points.length >= 2) {
      // The server derives each lap's distance, pace and elevation from the points.
      await exerciseEntryService.attachGpsTrackToExerciseEntry(
        userId,
        createdByUserId,
        entryId,
        {
          points: track.points,
          ...(track.laps.length > 0 && {
            laps: track.laps.map(({ lap_index, start_time, end_time }) => ({
              lap_index,
              start_time,
              end_time,
            })),
          }),
        }
      );
    } else if (track.laps.length > 0) {
      await exerciseEntryService.attachLapsToExerciseEntry(
        userId,
        createdByUserId,
        entryId,
        { laps: track.laps }
      );
    }
    if (track.hrSamples.length > 0) {
      // A stored maximum above the samples' own would make them look stale and
      // be dropped. It is written back below.
      if (summary.max_heart_rate !== undefined) {
        await exerciseEntryRepository.updateExerciseEntryTelemetryOnly(
          entryId,
          userId,
          { max_heart_rate: null }
        );
      }
      await exerciseEntryService.attachWatchTelemetryToExerciseEntry(
        userId,
        createdByUserId,
        entryId,
        track.hrSamples,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        HUAWEI_SOURCE,
        undefined,
        { requireHeartRateSeries: true }
      );
    }
  } finally {
    // Route and series writes replace these with derived values, and a failure
    // part way must not leave them, or a cleared maximum, behind.
    await exerciseEntryRepository.updateExerciseEntryTelemetryOnly(
      entryId,
      userId,
      summary
    );
    if (track.hrSamples.length > 0) {
      await exerciseEntryRepository.updateExerciseEntryHeartRate(
        entryId,
        userId,
        own
      );
    }
  }
}
