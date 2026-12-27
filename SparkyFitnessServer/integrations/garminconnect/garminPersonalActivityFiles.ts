import { log } from '../../config/logging.js';
import { describeError } from '../../utils/errors.js';
import { parseZipArchive } from '../../utils/zipUtils.js';
import { decodeFitBuffer } from '../garminfit/fitDecoder.js';
import {
  transformFitActivity,
  type FitStrengthExerciseGroup,
} from '../garminfit/fitActivityTransform.js';

/**
 * The Garmin Personal API serves an activity's summary and its original file,
 * but none of the detail endpoints the sign-in uses (samples, laps, zones,
 * sets). The Garmin service sends the original file (a ZIP holding the FIT
 * file) base64-encoded as `original_file`; this reads it with the FIT import's
 * transform, which already builds the shapes the activity processor reads, so
 * a key connection stores the same route, laps, zones and sets as a sign-in.
 */

/** The field the Garmin service puts the base64 ZIP in. */
export const ORIGINAL_FILE_FIELD = 'original_file';

// The service caps the ZIP at 8 MB before encoding; base64 adds a third.
const MAX_ORIGINAL_FILE_BASE64_LENGTH =
  Math.ceil((8 * 1024 * 1024 * 4) / 3) + 4;
// A FIT activity of a long day out is a few MB; anything far beyond is not one.
const MAX_FIT_FILE_BYTES = 32 * 1024 * 1024;

type UnknownRecord = Record<string, unknown>;

/** Garmin Connect's shape for one strength set, as the activity processor reads it. */
export interface GarminExerciseSetFromFit {
  setType: 'ACTIVE' | 'WARM_UP' | 'REST';
  duration: number;
  repetitionCount?: number;
  /** Grams, as Garmin Connect reports it. */
  weight?: number;
  startTime?: string;
  exercises?: Array<{ name: string; category: string }>;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** "Bench Press" -> "BENCH_PRESS", the form Garmin Connect names an exercise in. */
function toGarminKey(value: string): string {
  return value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toUpperCase();
}

/**
 * Turns the FIT import's exercise groups back into Garmin Connect exercise
 * sets, so the sync's session path files them as it does a sign-in's. A set
 * keeps the start time the file gave it; one without a start time is placed
 * after the ones before it in its exercise (sets and rest), which keeps laps
 * and samples on the right exercise.
 */
export function exerciseSetsFromFitGroups(
  groups: FitStrengthExerciseGroup[]
): GarminExerciseSetFromFit[] {
  const sets: GarminExerciseSetFromFit[] = [];
  for (const group of groups) {
    const exercise = {
      name: toGarminKey(group.name),
      category: toGarminKey(group.category),
    };
    let clockMs = group.startTime;
    for (const [index, set] of group.sets.entries()) {
      const recordedStart = group.setStartTimes?.[index];
      if (typeof recordedStart === 'number') clockMs = recordedStart;
      sets.push({
        setType: set.set_type === 'Warmup' ? 'WARM_UP' : 'ACTIVE',
        duration: set.duration,
        repetitionCount: set.reps,
        weight: Math.round(set.weight * 1000),
        ...(clockMs !== null
          ? { startTime: new Date(clockMs).toISOString() }
          : {}),
        exercises: [exercise],
      });
      if (clockMs !== null) clockMs += set.duration * 1000;
      if (set.rest_time > 0) {
        sets.push({
          setType: 'REST',
          duration: set.rest_time,
          ...(clockMs !== null
            ? { startTime: new Date(clockMs).toISOString() }
            : {}),
        });
        if (clockMs !== null) clockMs += set.rest_time * 1000;
      }
    }
  }
  return sets;
}

/** The FIT file inside the original-file ZIP, or null when there is none. */
function fitFileFromZip(zip: Buffer): Buffer | null {
  const entry = parseZipArchive(zip).find(
    (candidate) =>
      !candidate.isDirectory && candidate.path.toLowerCase().endsWith('.fit')
  );
  if (!entry || entry.uncompressedSize > MAX_FIT_FILE_BYTES) return null;
  return entry.getData();
}

/**
 * Fills one activity from its original file and drops the file. The summary
 * keeps its own values (and its activity id, so entries match a sign-in's);
 * the file only adds what the summary lacks. An activity whose file is
 * missing or unreadable is kept as the summary alone, never dropped.
 */
export function expandPersonalApiActivity(
  item: unknown,
  userId: string
): unknown {
  if (!isRecord(item) || !(ORIGINAL_FILE_FIELD in item)) return item;
  const { [ORIGINAL_FILE_FIELD]: encoded, ...rest } = item;
  const summary = isRecord(rest.activity) ? rest.activity : null;
  const activityId = summary?.activityId ?? 'unknown';
  if (
    !summary ||
    typeof encoded !== 'string' ||
    encoded.length === 0 ||
    encoded.length > MAX_ORIGINAL_FILE_BASE64_LENGTH
  ) {
    return rest;
  }
  try {
    const fit = fitFileFromZip(Buffer.from(encoded, 'base64'));
    if (!fit) {
      log(
        'warn',
        `Garmin activity ${activityId} for user ${userId} has no FIT file in its original file; keeping the summary.`
      );
      return rest;
    }
    const decoded = decodeFitBuffer(fit);
    if (!decoded.messages) {
      log(
        'warn',
        `Could not read the FIT file of Garmin activity ${activityId} for user ${userId}: ${decoded.errors.join('; ')}`
      );
      return rest;
    }
    const transformed = transformFitActivity(decoded.messages, fit);
    if (!transformed.ok) {
      log(
        'warn',
        `Could not use the FIT file of Garmin activity ${activityId} for user ${userId}: ${transformed.reason}`
      );
      return rest;
    }
    const fromFile = transformed.detailData;
    const activity: UnknownRecord = { ...fromFile.activity };
    for (const [key, value] of Object.entries(summary)) {
      if (value !== null && value !== undefined) activity[key] = value;
    }
    const exerciseSets = transformed.strengthWorkout
      ? exerciseSetsFromFitGroups(transformed.strengthWorkout.groupedExercises)
      : [];
    return {
      ...rest,
      activity,
      details: fromFile.details,
      splits: fromFile.splits,
      hr_in_timezones: fromFile.hr_in_timezones,
      ...(exerciseSets.length > 0 ? { exercise_sets: { exerciseSets } } : {}),
    };
  } catch (error) {
    log(
      'warn',
      `Could not read the original file of Garmin activity ${activityId} for user ${userId}: ${describeError(error)}`
    );
    return rest;
  }
}

/** Fills every activity of a Personal API answer from its original file. */
export function expandPersonalApiActivities(
  activities: unknown[],
  userId: string
): unknown[] {
  return activities.map((item) => expandPersonalApiActivity(item, userId));
}
