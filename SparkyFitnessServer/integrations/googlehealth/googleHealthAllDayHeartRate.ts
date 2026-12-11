import { dayToUtcRange, daysInRange } from '@workspace/shared';
import { log } from '../../config/logging.js';
import {
  upsertSamplesByDay,
  type FlatHealthSample,
} from '../../services/healthMetricSampleWriter.js';
import { throwIfWorkAborted } from '../../utils/abortScope.js';
import { fetchHeartRateSamples } from './googleHealthService.js';
import { parseHeartRateSamples } from './googleHealthWorkoutHeartRate.js';

/**
 * Stores the all-day heart rate readings a Fitbit or other Google Health
 * tracker records as `heart_rate` samples (#3817), so the passive series is
 * available the same way Garmin, Polar or Apple Health readings are, not only
 * the minutes covered by a logged workout (#3285).
 *
 * Readings are requested one calendar day at a time in the person's zone and
 * each day is merged inside its own fixed window, so a re-sync of the same day
 * replaces that day's readings instead of adding a second copy. Workout copies
 * written by attachHeartRateToLoggedWorkouts share this source and carry an
 * `ex` link: they are kept (`keepLinked`) and the all-day write skips readings
 * at their instants (`skipLinkedDuplicates`), so each reading is stored once.
 */

export const GOOGLE_HEALTH_SAMPLE_SOURCE = 'Google Health';

/** Longest range one sync walks. Older days in a longer range are left out. */
export const MAX_ALL_DAY_HEART_RATE_DAYS = 365;

export interface AllDayHeartRateResult {
  /** Days a row was written for. */
  daysWritten: number;
  /** Readings received from Google Health across those days. */
  samplesReceived: number;
  /**
   * Days whose request or write failed. Not persisted; retried only by a
   * later sync whose range includes that day.
   */
  failedDays: string[];
}

/**
 * Fetches and stores the readings for every calendar day from `startDate` to
 * `endDate` (inclusive) in `timezone`. Future days are left out first. A
 * range longer than `MAX_ALL_DAY_HEART_RATE_DAYS` started days is clamped
 * to the most recent of those. A failed
 * day is logged and skipped; the other days still run. A day Google Health
 * returns no readings for is left as stored, so a tracker that has not
 * uploaded yet never clears saved readings.
 */
export async function syncAllDayHeartRate(
  userId: string,
  startDate: string,
  endDate: string,
  timezone: string,
  accessToken: string,
  pauseMs = 1500,
  nowMs = Date.now()
): Promise<AllDayHeartRateResult> {
  const result: AllDayHeartRateResult = {
    daysWritten: 0,
    samplesReceived: 0,
    failedDays: [],
  };

  const requestedDays = daysInRange(startDate, endDate);
  const startedDays = requestedDays.filter((day) => {
    const { start } = dayToUtcRange(day, timezone);
    return start.getTime() <= nowMs;
  });
  const days =
    startedDays.length > MAX_ALL_DAY_HEART_RATE_DAYS
      ? startedDays.slice(-MAX_ALL_DAY_HEART_RATE_DAYS)
      : startedDays;
  if (days.length < startedDays.length) {
    log(
      'warn',
      `[googleHealthAllDayHeartRate] All-day heart rate for user ${userId} requested ${startedDays.length} days; processing the most recent ${days.length}.`
    );
  }

  for (const day of days) {
    throwIfWorkAborted();
    const { start, end } = dayToUtcRange(day, timezone);
    if (start.getTime() > nowMs) continue;

    // Same spacing as the rest of the sync: Google Health has per-minute quotas.
    if (pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));

    try {
      const samples = parseHeartRateSamples(
        await fetchHeartRateSamples(
          userId,
          start.toISOString(),
          end.toISOString(),
          accessToken
        )
      );
      if (samples.length === 0) continue;

      const flat: FlatHealthSample[] = samples.map((sample) => ({
        entry_date: day,
        timestamp: new Date(sample.t),
        bpm: Math.round(sample.bpm),
      }));
      await upsertSamplesByDay(
        userId,
        userId,
        'heart_rate',
        GOOGLE_HEALTH_SAMPLE_SOURCE,
        flat,
        {
          mode: 'merge',
          // The writer's window is inclusive at both ends; the day is half-open.
          window: { startMs: start.getTime(), endMs: end.getTime() - 1 },
          keepLinked: true,
          skipLinkedDuplicates: true,
        }
      );
      result.daysWritten += 1;
      result.samplesReceived += samples.length;
    } catch (error) {
      throwIfWorkAborted();
      result.failedDays.push(day);
      log(
        'warn',
        `[googleHealthAllDayHeartRate] Could not sync all-day heart rate for ${day} for user ${userId}: ${(error as Error).message}`
      );
    }
  }

  log(
    'info',
    `[googleHealthAllDayHeartRate] Stored all-day heart rate for ${result.daysWritten} day(s) for user ${userId}${result.failedDays.length > 0 ? `; failed: ${result.failedDays.join(', ')}` : ''}.`
  );
  return result;
}

export default { syncAllDayHeartRate };
