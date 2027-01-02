import {
  addDays,
  instantToDay,
  isAppLoggedWorkoutSource,
  isCalorieLinkWorkoutSource,
  workoutClockWindow,
  type WorkoutClockWindow,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import { getHealthMetricSamples } from '../models/genericHealthRepository.js';
import {
  getExistingExerciseEntryIds,
  getLinkedEntriesWithoutHeartRate,
  getLinkedEntryIdsWithClient,
  type LinkedEntryWithoutHeartRate,
  type TelemetryDbClient,
} from '../models/workoutTelemetryRepository.js';
import { describeError } from '../utils/errors.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import exerciseEntryService from './exerciseEntryService.js';
import { chooseSource, readingsBySource } from './importedWorkoutHeartRate.js';

/**
 * Fills in heart rate for a workout logged in SparkyFitness from the synced
 * workout it is linked to (#2353). A workout entered in a form often has no
 * start time, so its own clock cannot say which stored readings belong to it
 * (googleHealthWorkoutHeartRate.ts needs one). The linked workout is the same
 * session and does have times: the readings inside them give the logged
 * workout its average and max heart rate, time in zone and series.
 *
 * Only workouts of one exercise (a ride, a row, a run): a link spans the whole
 * session and does not say which readings belong to which exercise. Calories
 * stay with the link, and unlinking leaves the heart rate as it is.
 */

/** Longer than any workout; a raw record can hold anything. */
const MAX_WORKOUT_MS = 24 * 60 * 60_000;

/** Readings are stored by the zone at upload, up to two days off after a trip. */
const STORAGE_DAY_MARGIN = 2;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * When the synced workout took place: the exact start and end in its raw
 * record, else the start and length there, else the entry's own start time.
 */
export function syncedWorkoutWindow(
  entry: LinkedEntryWithoutHeartRate,
  timezone: string
): WorkoutClockWindow | null {
  const startMs = Date.parse(entry.synced_raw_start ?? '');
  const endMs = Date.parse(entry.synced_raw_end ?? '');
  const lengthMs =
    (Number(entry.synced_elapsed_seconds) || 0) * 1000 ||
    (entry.synced_duration_minutes ?? 0) * 60_000;
  let window: WorkoutClockWindow | null;
  if (Number.isFinite(startMs)) {
    window = {
      startMs,
      endMs: Number.isFinite(endMs) ? endMs : startMs + lengthMs,
    };
  } else {
    window = workoutClockWindow(
      {
        entry_date: entry.synced_entry_date,
        entry_time: entry.synced_entry_time,
        record_timezone: entry.synced_record_timezone,
        duration_minutes: lengthMs / 60_000,
      },
      timezone
    );
  }
  if (!window) return null;
  const length = window.endMs - window.startMs;
  return length > 0 && length <= MAX_WORKOUT_MS ? window : null;
}

async function attachOne(
  userId: string,
  actingUserId: string,
  timezone: string,
  rows: readonly LinkedEntryWithoutHeartRate[]
): Promise<boolean> {
  const synced = rows.flatMap((row) => {
    const span = syncedWorkoutWindow(row, timezone);
    return span ? [{ id: row.synced_id, span }] : [];
  });
  const windows = synced.map((each) => each.span);
  if (windows.length === 0) return false;
  // A synced session of several entries counts as one stretch of time.
  const window = {
    startMs: Math.min(...windows.map((each) => each.startMs)),
    endMs: Math.max(...windows.map((each) => each.endMs)),
  };
  if (window.endMs - window.startMs > MAX_WORKOUT_MS) return false;

  const buckets = await getHealthMetricSamples(
    userId,
    actingUserId,
    'heart_rate',
    addDays(
      instantToDay(new Date(window.startMs), timezone),
      -STORAGE_DAY_MARGIN
    ),
    addDays(instantToDay(new Date(window.endMs), timezone), STORAGE_DAY_MARGIN)
  );
  const taggedIds = new Set<string>();
  for (const bucket of buckets) {
    for (const sample of bucket.samples) {
      if (sample.ex && UUID.test(sample.ex)) {
        taggedIds.add(sample.ex.toLowerCase());
      }
    }
  }
  const others = await getExistingExerciseEntryIds(userId, [...taggedIds]);
  // Readings of the linked workout are of this same session, so they count.
  for (const row of rows) others.delete(row.synced_id.toLowerCase());

  const source = chooseSource(
    readingsBySource(buckets, window, others),
    window
  );
  if (!source) return false;
  // Tagging the readings for the logged workout takes them from the synced one
  // when its own chart uses them untagged, so that one gets a tagged copy too.
  const alsoStoreSeriesFor = synced
    .filter(({ id }) => !taggedIds.has(id.toLowerCase()))
    .map(({ id, span }) => ({
      exerciseEntryId: id,
      hrSamples: source.during.filter(({ t }) => {
        const ms = Date.parse(t);
        return ms >= span.startMs && ms <= span.endMs;
      }),
    }));
  return exerciseEntryService.attachWatchTelemetryToExerciseEntry(
    userId,
    actingUserId,
    rows[0]!.id,
    source.during,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    source.provider,
    undefined,
    {
      onlyIfSessionHasNoHeartRate: true,
      // A workout with an average but no series would never be tried again.
      requireHeartRateSeries: true,
      alsoStoreSeriesFor,
      // The link can be cleared or replaced after the readings were picked,
      // and a filled workout is never filled again.
      onlyIfConfirmed: async (client) => {
        const linkedIds = await getLinkedEntryIdsWithClient(
          client as unknown as TelemetryDbClient,
          userId,
          rows[0]!.id
        );
        return (
          linkedIds.size === rows.length &&
          rows.every((row) => linkedIds.has(row.synced_id))
        );
      },
    }
  );
}

/**
 * Fills the linked workouts of a range of days, or only the one just linked,
 * that have no heart rate yet. Returns how many were filled. Best effort: a
 * failure is logged, never thrown, so it cannot fail the link or the sync.
 */
export async function attachHeartRateToLinkedWorkouts(
  userId: string,
  scope: { entryId: string } | { startDate: string; endDate: string },
  actingUserId = userId
): Promise<number> {
  try {
    const linked = (
      await getLinkedEntriesWithoutHeartRate(userId, actingUserId, scope)
    ).filter(
      (row) =>
        isAppLoggedWorkoutSource(row.source) &&
        !isCalorieLinkWorkoutSource(row.synced_source)
    );
    if (linked.length === 0) return 0;
    const byEntry = new Map<string, LinkedEntryWithoutHeartRate[]>();
    for (const row of linked) {
      byEntry.set(row.id, [...(byEntry.get(row.id) ?? []), row]);
    }
    const timezone = await loadUserTimezone(userId);
    let attached = 0;
    for (const [entryId, rows] of byEntry) {
      try {
        if (await attachOne(userId, actingUserId, timezone, rows)) {
          attached += 1;
        }
      } catch (error) {
        log(
          'warn',
          `[linkedWorkoutHeartRate] Could not attach heart rate to exercise entry ${entryId}: ${describeError(error)}`
        );
      }
    }
    log(
      'info',
      `[linkedWorkoutHeartRate] Attached heart rate to ${attached} of ${byEntry.size} linked workouts for user ${userId}.`
    );
    return attached;
  } catch (error) {
    log(
      'warn',
      `[linkedWorkoutHeartRate] Could not attach heart rate to linked workouts for user ${userId}: ${describeError(error)}`
    );
    return 0;
  }
}

export default { attachHeartRateToLinkedWorkouts };
