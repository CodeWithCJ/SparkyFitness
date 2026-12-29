import {
  addDays,
  instantToDay,
  workoutClockWindow,
  type HeartRateSampleRequest,
  type WorkoutClockWindow,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import { getHealthMetricSamples } from '../../models/genericHealthRepository.js';
import {
  getExerciseEntryWorkoutIds,
  getWorkoutEntriesWithoutHeartRate,
  type WorkoutEntryWithoutHeartRate,
} from '../../models/workoutTelemetryRepository.js';
import exerciseEntryService from '../../services/exerciseEntryService.js';
import {
  STORAGE_DAY_MARGIN,
  taggedEntryIds,
  withUserLock,
} from '../../services/importedWorkoutHeartRate.js';
import {
  isShuttingDown,
  trackBackgroundWork,
} from '../../utils/shutdownHooks.js';
import { fetchHeartRateSamples } from './googleHealthService.js';

/**
 * Fills in heart rate for workouts logged in SparkyFitness (the live tracker,
 * the web player or by hand) from the readings a Fitbit or other Google Health
 * tracker took during them (#3285). Trackers that cannot run SparkyFitness's
 * watch app still record heart rate all day, so after the tracker syncs, each
 * workout gets the same average and max heart rate, time in zone and heart
 * rate series a paired Apple Watch writes, through the same
 * attachWatchTelemetryToExerciseEntry path. Calories are left alone.
 */

const SOURCE = 'Google Health';

/**
 * How far past a workout's end readings are requested, to see whether the
 * tracker has uploaded through its end. A tracker syncs in batches, so
 * readings that stop before the end mean the rest has not arrived yet; the
 * next sync retries.
 */
const SETTLE_MS = 5 * 60_000;

/** Workouts this close together share one request. */
const MERGE_GAP_MS = 60 * 60_000;

interface TimedWorkout {
  id: string;
  /** Its session, or its own id: exercises of one session share readings. */
  workoutId: string;
  /** The day it is logged on. */
  day: string;
  window: WorkoutClockWindow;
  /** The row the window was worked out from. */
  entry: WorkoutEntryWithoutHeartRate;
}

/** The entries whose start time and duration give a span of time. */
function timedWorkouts(
  entries: readonly WorkoutEntryWithoutHeartRate[],
  timezone: string
): TimedWorkout[] {
  return entries.flatMap((entry) => {
    const window = workoutClockWindow(entry, timezone);
    if (!window || window.endMs <= window.startMs) return [];
    return [
      {
        id: entry.id,
        workoutId: entry.workout_id,
        day: entry.entry_date,
        window,
        entry,
      },
    ];
  });
}

/** `{t, bpm}` samples from Google Health `heart-rate` data points, oldest first. */
export function parseHeartRateSamples(data: {
  dataPoints?: Record<string, unknown>[];
}): HeartRateSampleRequest[] {
  const samples: HeartRateSampleRequest[] = [];
  for (const point of data.dataPoints ?? []) {
    const heartRate = point.heartRate as
      | { sampleTime?: { physicalTime?: unknown }; beatsPerMinute?: unknown }
      | undefined;
    const t = heartRate?.sampleTime?.physicalTime;
    const bpm = Number(heartRate?.beatsPerMinute);
    if (typeof t !== 'string' || !Number.isFinite(Date.parse(t))) continue;
    if (!Number.isFinite(bpm) || bpm <= 0) continue;
    samples.push({ t: new Date(t).toISOString(), bpm });
  }
  return samples.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
}

/** Groups workout windows into the fewest spans to request readings for. */
export function mergeWindows(
  workouts: readonly Pick<TimedWorkout, 'id' | 'window'>[]
): WorkoutClockWindow[] {
  const sorted = [...workouts]
    .map((workout) => workout.window)
    .sort((a, b) => a.startMs - b.startMs);
  const spans: WorkoutClockWindow[] = [];
  for (const window of sorted) {
    const last = spans[spans.length - 1];
    if (last && window.startMs - last.endMs <= MERGE_GAP_MS) {
      last.endMs = Math.max(last.endMs, window.endMs);
    } else {
      spans.push({ ...window });
    }
  }
  return spans;
}

/** The workouts that hold each stored Google Health reading, by its instant. */
async function readingOwners(
  userId: string,
  timezone: string,
  samples: readonly HeartRateSampleRequest[]
): Promise<Map<number, Set<string>>> {
  const buckets = (
    await getHealthMetricSamples(
      userId,
      userId,
      'heart_rate',
      addDays(instantToDay(samples[0]!.t, timezone), -STORAGE_DAY_MARGIN),
      addDays(
        instantToDay(samples[samples.length - 1]!.t, timezone),
        STORAGE_DAY_MARGIN
      )
    )
  ).filter((bucket) => bucket.source_provider === SOURCE);
  // A tag whose entry was deleted is not in the map, so it owns nothing.
  const workoutIds = await getExerciseEntryWorkoutIds(
    userId,
    taggedEntryIds(buckets)
  );
  const owners = new Map<number, Set<string>>();
  for (const bucket of buckets) {
    if (bucket.metric !== 'heart_rate') continue;
    for (const sample of bucket.samples) {
      const owner = sample.ex && workoutIds.get(sample.ex.toLowerCase());
      if (owner) addOwner(owners, Date.parse(sample.t), owner);
    }
  }
  return owners;
}

function addOwner(
  owners: Map<number, Set<string>>,
  ms: number,
  workoutId: string
): void {
  const held = owners.get(ms);
  if (held) held.add(workoutId);
  else owners.set(ms, new Set([workoutId]));
}

/**
 * Attaches one span's readings to its workouts, leaving out readings that
 * belong to another workout. Runs under the user's lock, so the owners it
 * reads cannot change before it stores its own. `spanStartMs` is where the
 * fetched readings begin.
 */
async function attachSpan(
  userId: string,
  timezone: string,
  spanWorkouts: readonly TimedWorkout[],
  spanStartMs: number,
  samples: readonly HeartRateSampleRequest[]
): Promise<number> {
  // Read again under the lock: since the fetch, a workout may have been filled
  // by another pass or edited. One moved to where the fetched readings do not
  // cover it is left for the next sync.
  const ids = new Set(spanWorkouts.map(({ id }) => id));
  const days = spanWorkouts.map(({ day }) => day).sort();
  const syncedThroughMs = Date.parse(samples[samples.length - 1]!.t);
  const workouts = timedWorkouts(
    await getWorkoutEntriesWithoutHeartRate(
      userId,
      days[0]!,
      days[days.length - 1]!
    ),
    timezone
  ).filter(
    ({ id, window }) =>
      ids.has(id) &&
      window.startMs >= spanStartMs &&
      window.endMs <= syncedThroughMs
  );
  if (workouts.length === 0) return 0;
  const owners = await readingOwners(userId, timezone, samples);

  let attached = 0;
  for (const { id, workoutId, window, entry } of workouts) {
    const during = samples.filter((sample) => {
      const ms = Date.parse(sample.t);
      if (ms < window.startMs || ms > window.endMs) return false;
      return [...(owners.get(ms) ?? [])].every((owner) => owner === workoutId);
    });
    // Time in zone comes from the gaps between readings, so one is not enough.
    if (during.length < 2) continue;
    try {
      const written =
        await exerciseEntryService.attachWatchTelemetryToExerciseEntry(
          userId,
          userId,
          id,
          during,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          SOURCE,
          undefined,
          {
            onlyIfSessionFinished: true,
            // An edit since the read above does not take this pass's lock.
            onlyIfUnchanged: entry,
            // The stored series is what marks these readings as taken.
            requireHeartRateSeries: true,
          }
        );
      if (written === false) continue;
      attached += 1;
      for (const { t } of during) addOwner(owners, Date.parse(t), workoutId);
    } catch (error) {
      log(
        'warn',
        `[googleHealthWorkoutHeartRate] Could not attach heart rate to exercise entry ${id}: ${(error as Error).message}`
      );
    }
  }
  return attached;
}

/**
 * Runs attachSpan under the lock the imported workout fill also takes. Tries
 * once, so a manual sync's request is not held open; when the lock is taken,
 * the span is attached in the background instead and counts as 0 here.
 */
async function attachSpanUnderLock(
  userId: string,
  timezone: string,
  spanWorkouts: readonly TimedWorkout[],
  spanStartMs: number,
  samples: readonly HeartRateSampleRequest[]
): Promise<number> {
  const last = samples[samples.length - 1];
  const syncedThroughMs = last ? Date.parse(last.t) : -Infinity;
  const workouts = spanWorkouts.filter(
    ({ window }) => window.endMs <= syncedThroughMs
  );
  if (workouts.length === 0) return 0;

  const run = async (wait: boolean): Promise<number | null> => {
    try {
      return await withUserLock(
        userId,
        () => attachSpan(userId, timezone, workouts, spanStartMs, samples),
        wait
      );
    } catch (error) {
      log(
        'warn',
        `[googleHealthWorkoutHeartRate] Could not attach heart rate to logged workouts for user ${userId}: ${(error as Error).message}`
      );
      return 0;
    }
  };
  const attached = await run(false);
  if (attached === null && !isShuttingDown()) {
    log(
      'info',
      `[googleHealthWorkoutHeartRate] Attaching heart rate to ${workouts.length} logged workouts for user ${userId} in the background: another pass was running or no slot was free.`
    );
    void trackBackgroundWork(
      run(true).then((filled) => {
        if (filled !== null) return;
        // The scheduled sync covers only the last days, so say what is left.
        const days = workouts.map(({ day }) => day).sort();
        log(
          'warn',
          `[googleHealthWorkoutHeartRate] Skipped attaching heart rate to logged workouts from ${days[0]} to ${days[days.length - 1]} for user ${userId}: another pass was still running or the server is shutting down. Syncing those days again fills them.`
        );
      })
    );
  }
  return attached ?? 0;
}

/**
 * Attaches Google Health heart rate to the user's logged workouts between two
 * calendar days that have none yet. Returns how many workouts were filled in.
 */
export async function attachHeartRateToLoggedWorkouts(
  userId: string,
  startDate: string,
  endDate: string,
  timezone: string,
  accessToken: string,
  pauseMs = 1500,
  nowMs = Date.now()
): Promise<number> {
  const entries = await getWorkoutEntriesWithoutHeartRate(
    userId,
    startDate,
    endDate
  );
  const workouts = timedWorkouts(entries, timezone).filter(
    ({ window }) => window.endMs <= nowMs
  );
  if (workouts.length === 0) return 0;

  let attached = 0;
  for (const span of mergeWindows(workouts)) {
    // Same spacing as the rest of the sync: Google Health has per-minute quotas.
    if (pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
    // One failed request skips only this span's workouts; the rest still run.
    let samples: HeartRateSampleRequest[];
    try {
      samples = parseHeartRateSamples(
        await fetchHeartRateSamples(
          userId,
          new Date(span.startMs).toISOString(),
          new Date(span.endMs + SETTLE_MS).toISOString(),
          accessToken
        )
      );
    } catch (error) {
      log(
        'warn',
        `[googleHealthWorkoutHeartRate] Could not fetch heart rate for ${new Date(span.startMs).toISOString()} to ${new Date(span.endMs).toISOString()} for user ${userId}: ${(error as Error).message}`
      );
      continue;
    }
    const inSpan = workouts.filter(
      ({ window }) =>
        window.startMs >= span.startMs && window.endMs <= span.endMs
    );
    attached += await attachSpanUnderLock(
      userId,
      timezone,
      inSpan,
      span.startMs,
      samples
    );
  }

  log(
    'info',
    `[googleHealthWorkoutHeartRate] Attached heart rate to ${attached} of ${workouts.length} logged workouts for user ${userId}.`
  );
  return attached;
}

export default { attachHeartRateToLoggedWorkouts };
