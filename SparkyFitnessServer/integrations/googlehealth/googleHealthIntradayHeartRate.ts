import {
  dayToUtcRange,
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
 * Stores the all-day heart rate a Fitbit Air or other Google Health trackers
 * record. Fills the same health_metric_samples 'heart_rate' rows the mobile
 * Health Connect sync and the Garmin/Polar integrations write, so the
 * heart rate reports the daily average and day timeline.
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
 * Most days one sync stores, matching the 365-day limit the other provider
 * sync routes enforce. The Google Health sync route does not cap its range,
 * and a full day is 30,000+ readings, so an unbounded window could exhaust the
 * shared server's memory.
 */
export const MAX_INTRADAY_DAYS = 365;

/** Same spacing as the rest of the sync: Google Health has per-minute quotas. */
const DAY_PAUSE_MS = 1500;

/**
 * Fetches and stores all-day heart rate for the calendar days
 * [startDate, endDate] in the user's timezone, one day at a time so peak
 * memory is a single day of readings. Days after today are ignored, and
 * ranges longer than MAX_INTRADAY_DAYS keep only the most recent days.
 * Returns the number of per-minute samples written.
 *
 * Each day's fetch looks up a valid access token itself (refreshing it when
 * close to expiry) instead of reusing one token for the whole loop, which a
 * long range with pauses between days could outlive.
 *
 * Each day is written in merge mode over that day's window with keepLinked,
 * so the per-workout series attachHeartRateToLoggedWorkouts stores under the
 * same source (tagged with their exercise entry) survive every resync, and
 * with skipLinkedMinutes, so a minute a workout already covers is not stored a
 * second time as a per-minute average (which would double-count it in daily
 * averages and timeline buckets).
 */
export async function syncIntradayHeartRate(
  userId: string,
  startDate: string,
  endDate: string,
  timezone: string,
  nowMs = Date.now(),
  pauseMs = DAY_PAUSE_MS
): Promise<number> {
  // Drop days that have not started yet before applying the cap, so a range
  // that runs past today cannot use up the cap with days that have no readings.
  const today = instantToDay(nowMs, timezone);
  const lastDay = endDate > today ? today : endDate;
  if (startDate > lastDay) return 0;

  let days = daysInRange(startDate, lastDay);
  if (days.length > MAX_INTRADAY_DAYS) {
    log(
      'warn',
      `[googleHealthIntradayHeartRate] Range ${startDate} to ${lastDay} is ${days.length} days; storing only the most recent ${MAX_INTRADAY_DAYS} for user ${userId}.`
    );
    days = days.slice(-MAX_INTRADAY_DAYS);
  }

  let written = 0;
  let readings = 0;
  let fetched = false;
  for (const day of days) {
    const range = dayToUtcRange(day, timezone);
    const startMs = range.start.getTime();
    const endMs = Math.min(range.end.getTime(), nowMs);
    if (endMs <= startMs) continue;

    if (fetched && pauseMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    fetched = true;
    // No token passed: the fetch gets (and if needed refreshes) one per day.
    const raw = parseHeartRateSamples(
      await fetchHeartRateSamples(
        userId,
        new Date(startMs).toISOString(),
        new Date(endMs).toISOString()
      )
    );
    readings += raw.length;

    const flat: FlatHealthSample[] = downsampleToMinutes(raw).map((sample) => ({
      entry_date: instantToDay(sample.t, timezone),
      timestamp: new Date(sample.t),
      bpm: sample.bpm,
    }));

    await upsertSamplesByDay(userId, userId, 'heart_rate', SOURCE, flat, {
      mode: 'merge',
      window: { startMs, endMs },
      keepLinked: true,
      skipLinkedMinutes: true,
      days: [day],
    });
    written += flat.length;
  }

  log(
    'info',
    `[googleHealthIntradayHeartRate] Stored ${written} per-minute heart rate samples (from ${readings} readings) for user ${userId}, ${days[0]} to ${days[days.length - 1]}.`
  );
  return written;
}

export default { syncIntradayHeartRate };
