import {
  dayRangeToUtcRange,
  daysInRange,
  instantToDay,
  type HeartRateSampleRequest,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import {
  upsertSamplesByDay,
  type FlatHealthSample,
} from '../../services/healthMetricSampleWriter.js';
import { fetchHeartRateSamples } from './googleHealthService.js';
import { parseHeartRateSamples } from './googleHealthWorkoutHeartRate.js';

/**
 * Stores the all-day heart rate a Fitbit or other Google Health tracker
 * records, not just resting heart rate and the readings during logged
 * workouts. Fills the same health_metric_samples 'heart_rate' rows the mobile
 * Health Connect sync and the Garmin and Polar integrations write, so the
 * heart rate reports (daily average, day timeline) work from the server sync
 * alone.
 */

/** Same label the workout heart rate path stores its samples under. */
const SOURCE = 'Google Health';

const MINUTE_MS = 60_000;

/**
 * Averages readings into one sample per clock minute. Trackers such as the
 * Fitbit Air report every 2-3 seconds (30,000+ readings a day), which is far
 * more than the reports need and would make each day's row very large.
 * Samples must be sorted oldest first (parseHeartRateSamples does this).
 */
export function downsampleToMinutes(
  samples: readonly HeartRateSampleRequest[]
): HeartRateSampleRequest[] {
  const out: HeartRateSampleRequest[] = [];
  let bucketStart = NaN;
  let sum = 0;
  let count = 0;
  const flush = () => {
    if (count > 0) {
      out.push({
        t: new Date(bucketStart).toISOString(),
        bpm: Math.round(sum / count),
      });
    }
  };
  for (const sample of samples) {
    const ms = Date.parse(sample.t);
    if (!Number.isFinite(ms)) continue;
    const minute = Math.floor(ms / MINUTE_MS) * MINUTE_MS;
    if (minute !== bucketStart) {
      flush();
      bucketStart = minute;
      sum = 0;
      count = 0;
    }
    sum += sample.bpm;
    count += 1;
  }
  flush();
  return out;
}

/**
 * Fetches and stores all-day heart rate for the calendar days
 * [startDate, endDate] in the user's timezone. Returns the number of
 * per-minute samples written.
 *
 * Writes in merge mode over the fetched window with keepLinked, so the
 * per-workout series attachHeartRateToLoggedWorkouts stores under the same
 * source (tagged with their exercise entry) survive every resync.
 */
export async function syncIntradayHeartRate(
  userId: string,
  startDate: string,
  endDate: string,
  timezone: string,
  accessToken: string,
  nowMs = Date.now()
): Promise<number> {
  const range = dayRangeToUtcRange(startDate, endDate, timezone);
  const startMs = range.start.getTime();
  const endMs = Math.min(range.end.getTime(), nowMs);
  if (endMs <= startMs) return 0;

  const raw = parseHeartRateSamples(
    await fetchHeartRateSamples(
      userId,
      new Date(startMs).toISOString(),
      new Date(endMs).toISOString(),
      accessToken
    )
  );
  const perMinute = downsampleToMinutes(raw);

  const flat: FlatHealthSample[] = perMinute.map((sample) => ({
    entry_date: instantToDay(sample.t, timezone),
    timestamp: new Date(sample.t),
    bpm: sample.bpm,
  }));

  await upsertSamplesByDay(userId, userId, 'heart_rate', SOURCE, flat, {
    mode: 'merge',
    window: { startMs, endMs },
    keepLinked: true,
    days: daysInRange(startDate, endDate),
  });

  log(
    'info',
    `[googleHealthIntradayHeartRate] Stored ${flat.length} per-minute heart rate samples (from ${raw.length} readings) for user ${userId}, ${startDate} to ${endDate}.`
  );
  return flat.length;
}

export default { syncIntradayHeartRate };
