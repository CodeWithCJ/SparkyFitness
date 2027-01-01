import { withClient } from '../db/clientScope.js';
import { getClient } from '../db/poolManager.js';

/**
 * One night's device details and overnight series
 * (`sleep_entries.device_details` / `overnight_series`), and the health metric
 * samples recorded around it. Kept apart from sleepRepository's list readers
 * on purpose: those name their columns and never load the series, except the
 * restless spans that have an end (`restless_segments`), for the hypnogram.
 */

export interface SleepNightRow {
  id: string;
  source: string;
  bedtime: Date | string;
  wake_time: Date | string;
  device_details: unknown;
  overnight_series: unknown;
}

export interface MetricSampleRow {
  metric: string;
  source_provider: string | null;
  samples: unknown;
}

/** Stores what the device reported beyond the night's totals. */
export async function saveSleepDeviceDetails(
  userId: string,
  actingUserId: string,
  entryId: string,
  details: unknown,
  series: unknown
): Promise<void> {
  const client = await getClient(userId, actingUserId);
  try {
    await client.query(
      `UPDATE sleep_entries
          SET device_details = $3::jsonb,
              overnight_series = $4::jsonb
        WHERE id = $1 AND user_id = $2`,
      [
        entryId,
        userId,
        details === null || details === undefined
          ? null
          : JSON.stringify(details),
        series === null || series === undefined ? null : JSON.stringify(series),
      ]
    );
  } finally {
    client.release();
  }
}

/**
 * Merges a subset of device-reported sleep details into `device_details`
 * without discarding unrelated fields stored for the same night.
 */
export async function mergeSleepDeviceDetails(
  userId: string,
  actingUserId: string,
  entryId: string,
  partialDetails: Record<string, unknown>
): Promise<void> {
  await withClient(
    { targetUserId: userId, actorUserId: actingUserId },
    (client) =>
      client.query(
        `UPDATE sleep_entries
            SET device_details = COALESCE(device_details, '{}'::jsonb) || $3::jsonb
          WHERE id = $1 AND user_id = $2`,
        [entryId, userId, JSON.stringify(partialDetails)]
      )
  );
}

/**
 * Stores a night's restless spans and their count in one statement, so the two
 * never disagree. No spans clears both.
 */
export async function saveSleepRestlessness(
  userId: string,
  actingUserId: string,
  entryId: string,
  restless: { t: string; end: string }[]
): Promise<void> {
  await withClient(
    { targetUserId: userId, actorUserId: actingUserId },
    (client) =>
      client.query(
        `UPDATE sleep_entries
            SET restless_moments_count = $3,
                overnight_series = $4::jsonb
          WHERE id = $1 AND user_id = $2`,
        [
          entryId,
          userId,
          restless.length || null,
          restless.length > 0 ? JSON.stringify({ restless }) : null,
        ]
      )
  );
}

/** The night itself, or null when it is not this person's. */
export async function getSleepNightRow(
  userId: string,
  actingUserId: string,
  entryId: string
): Promise<SleepNightRow | null> {
  const client = await getClient(userId, actingUserId);
  try {
    const result = (await client.query(
      `SELECT id, source, bedtime, wake_time, device_details, overnight_series
         FROM sleep_entries
        WHERE id = $1 AND user_id = $2`,
      [entryId, userId]
    )) as { rows: SleepNightRow[] };
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}

/**
 * Sample rows of these metrics stored for the days a night touches (the day
 * before bedtime to the day after waking, as rows are kept per local day).
 */
export async function getMetricSamplesAroundNight(
  userId: string,
  actingUserId: string,
  metrics: readonly string[],
  bedtime: Date,
  wakeTime: Date
): Promise<MetricSampleRow[]> {
  const client = await getClient(userId, actingUserId);
  try {
    const result = (await client.query(
      `SELECT metric, source_provider, samples
         FROM health_metric_samples
        WHERE user_id = $1
          AND metric = ANY($2::text[])
          AND entry_date BETWEEN ($3::timestamptz::date - 1)
                             AND ($4::timestamptz::date + 1)`,
      [userId, metrics, bedtime.toISOString(), wakeTime.toISOString()]
    )) as { rows: MetricSampleRow[] };
    return result.rows;
  } finally {
    client.release();
  }
}
