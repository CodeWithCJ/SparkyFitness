import {
  computeSleepScore,
  DEFAULT_SLEEP_NEED_HOURS,
  type SleepScoreResult,
} from '@workspace/shared';
import { getClient, getSystemClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { mainSleepOrderSql } from '../utils/mainSleepOrderSql.js';

/**
 * Sparky's own sleep score (`sleep_entries.sparky_sleep_score`, #3776). A
 * device's score stays in `sleep_score`; this one is worked out the same way
 * for every night from every source by the shared `computeSleepScore`, and is
 * stored so SQL readers (Compare, coaches) and old nights stay stable.
 *
 * Every write path calls `rescoreSleepEntry` once the entry (and, for synced
 * nights, its stages) is saved. A night's regularity part uses the nights
 * before it as they were when it was scored.
 */

/** Earlier nights read for the regularity part. */
const REGULARITY_LOOKBACK_DAYS = 7;
/** Rows a backfill tick scores. */
const BACKFILL_BATCH = 200;
/** A main sleep shorter than this is a nap and not part of the regularity spread. */
const MIN_MAIN_SLEEP_SECONDS = 3 * 3600;

interface SleepRow {
  id: string;
  entry_date: string;
  bedtime: Date | null;
  wake_time: Date | null;
  duration_in_seconds: number | string | null;
  time_asleep_in_seconds: number | string | null;
  deep_sleep_seconds: number | string | null;
  light_sleep_seconds: number | string | null;
  rem_sleep_seconds: number | string | null;
  awake_sleep_seconds: number | string | null;
  awake_count: number | string | null;
  record_timezone: string | null;
  record_utc_offset_minutes: number | string | null;
}

const num = (value: number | string | null | undefined): number | null =>
  value === null || value === undefined || value === '' ? null : Number(value);

/** Minutes after local midnight of the middle of the sleep, in the zone it was recorded in, else the person's. */
function midSleepMinutes(row: SleepRow, fallbackZone: string): number | null {
  if (!row.bedtime || !row.wake_time) return null;
  const start = new Date(row.bedtime).getTime();
  const end = new Date(row.wake_time).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return null;
  }
  const middle = start + (end - start) / 2;
  const offset = num(row.record_utc_offset_minutes);
  if (offset !== null) {
    const local = new Date(middle + offset * 60_000);
    return local.getUTCHours() * 60 + local.getUTCMinutes();
  }
  const zone = row.record_timezone || fallbackZone;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(middle));
    const hour = Number(parts.find((p) => p.type === 'hour')?.value);
    const minute = Number(parts.find((p) => p.type === 'minute')?.value);
    return Number.isFinite(hour) && Number.isFinite(minute)
      ? hour * 60 + minute
      : null;
  } catch {
    return null;
  }
}

const SLEEP_COLUMNS = `se.id, TO_CHAR(se.entry_date, 'YYYY-MM-DD') AS entry_date,
  se.bedtime, se.wake_time, se.duration_in_seconds, se.time_asleep_in_seconds,
  se.deep_sleep_seconds, se.light_sleep_seconds, se.rem_sleep_seconds,
  se.awake_sleep_seconds, se.awake_count, se.record_timezone,
  se.record_utc_offset_minutes`;

type Queryable = {
  query: (
    text: string,
    values?: unknown[]
  ) => Promise<{ rows: Record<string, unknown>[] }>;
};

/** Works out one saved entry's score and its parts; null when the entry does not exist. */
async function computeEntryScore(
  client: Queryable,
  userId: string,
  entryId: string,
  zone: string
): Promise<SleepScoreResult | null> {
  const entryResult = await client.query(
    `SELECT ${SLEEP_COLUMNS} FROM sleep_entries se WHERE se.id = $1 AND se.user_id = $2`,
    [entryId, userId]
  );
  const row = entryResult.rows[0] as unknown as SleepRow | undefined;
  if (!row) return null;

  const [needResult, previousResult] = await Promise.all([
    client.query('SELECT baseline_sleep_need FROM profiles WHERE id = $1', [
      userId,
    ]),
    client.query(
      `SELECT DISTINCT ON (se.entry_date) ${SLEEP_COLUMNS}
       FROM sleep_entries se
       WHERE se.user_id = $1
         AND se.entry_date < $2::date
         AND se.entry_date >= $2::date - $3::int
         AND se.duration_in_seconds >= $4
       ORDER BY ${mainSleepOrderSql('se')}`,
      [userId, row.entry_date, REGULARITY_LOOKBACK_DAYS, MIN_MAIN_SLEEP_SECONDS]
    ),
  ]);

  const need = num(
    needResult.rows[0]?.baseline_sleep_need as number | string | null
  );
  const previous = (previousResult.rows as unknown as SleepRow[])
    .map((r) => midSleepMinutes(r, zone))
    .filter((m): m is number => m !== null);

  const timeAsleep = num(row.time_asleep_in_seconds) ?? 0;
  const inBed = num(row.duration_in_seconds);
  const deep = num(row.deep_sleep_seconds) ?? 0;
  const rem = num(row.rem_sleep_seconds) ?? 0;
  const light = num(row.light_sleep_seconds) ?? 0;
  const awake = num(row.awake_sleep_seconds);
  const result = computeSleepScore(
    {
      timeAsleepSeconds: timeAsleep,
      inBedSeconds: inBed,
      awakeSeconds: awake,
      awakeCount: num(row.awake_count),
      stages: { deepSeconds: deep, remSeconds: rem, lightSeconds: light },
      midSleepMinutes: midSleepMinutes(row, zone),
    },
    {
      needHours: need ?? DEFAULT_SLEEP_NEED_HOURS,
      previousMidSleepMinutes: previous,
    }
  );
  return result;
}

/** Scores one saved entry and stores the result. Returns the score, or null when there is nothing to score. */
async function scoreEntryOn(
  client: Queryable,
  userId: string,
  entryId: string,
  zone: string
): Promise<number | null> {
  const result = await computeEntryScore(client, userId, entryId, zone);
  if (!result) return null;
  await client.query(
    `UPDATE sleep_entries SET sparky_sleep_score = $3
     WHERE id = $1 AND user_id = $2 AND sparky_sleep_score IS DISTINCT FROM $3`,
    [entryId, userId, result.score]
  );
  return result.score;
}

/** The parts behind a night's score, worked out now with the same inputs the writer uses (for the breakdown). */
async function explainSleepScore(
  userId: string,
  entryId: string
): Promise<SleepScoreResult | null> {
  const zone = await loadUserTimezone(userId);
  const client = await getClient(userId);
  try {
    return await computeEntryScore(client, userId, entryId, zone);
  } finally {
    client.release();
  }
}

/** Scores one entry; throws on a failure, so the backfill can tell "nothing to score" from "could not". */
async function scoreOrThrow(
  userId: string,
  entryId: string
): Promise<number | null> {
  const zone = await loadUserTimezone(userId);
  const client = await getClient(userId);
  try {
    return await scoreEntryOn(client, userId, entryId, zone);
  } finally {
    client.release();
  }
}

/** Scores one entry after it was written. Never throws: a score is derived data and must not fail a sync. */
async function rescoreSleepEntry(
  userId: string,
  entryId: string
): Promise<number | null> {
  try {
    return await scoreOrThrow(userId, entryId);
  } catch (error) {
    log(
      'warn',
      `Could not score sleep entry ${entryId} for user ${userId}:`,
      error
    );
    return null;
  }
}

/**
 * Nights the backfill could not score. They are skipped until the server
 * restarts, so a few rows that keep failing cannot fill every batch and keep
 * the rest of the history from ever being reached. Bounded in size.
 */
const failedBackfillIds = new Set<string>();
const MAX_FAILED_BACKFILL_IDS = 5000;

/**
 * Scores up to one batch of stored nights that have no Sparky score yet,
 * oldest first per person, for the backfill job. Only nights with time asleep
 * are selected, since a night with none has nothing to score. Returns how many
 * were scored.
 */
async function backfillSleepScores(): Promise<number> {
  const system = await getSystemClient();
  let pending: { id: string; user_id: string }[];
  try {
    const result = await system.query(
      `SELECT id, user_id FROM sleep_entries
       WHERE sparky_sleep_score IS NULL AND time_asleep_in_seconds > 0
         AND NOT (id = ANY($2::uuid[]))
       ORDER BY user_id, entry_date ASC
       LIMIT $1`,
      [BACKFILL_BATCH, [...failedBackfillIds]]
    );
    pending = result.rows as { id: string; user_id: string }[];
  } finally {
    system.release();
  }
  let scored = 0;
  let failed = 0;
  for (const { id, user_id: userId } of pending) {
    try {
      const score = await scoreOrThrow(userId, id);
      if (score !== null) scored += 1;
    } catch (error) {
      failed += 1;
      if (failedBackfillIds.size < MAX_FAILED_BACKFILL_IDS) {
        failedBackfillIds.add(id);
      }
      log('warn', `Sleep score backfill skipped entry ${id}:`, error);
    }
  }
  if (failed > 0) {
    log(
      'warn',
      `Sleep score backfill: ${failed} night(s) could not be scored and are skipped until the server restarts.`
    );
  }
  return scored;
}

export { rescoreSleepEntry, backfillSleepScores, explainSleepScore };
export default { rescoreSleepEntry, backfillSleepScores, explainSleepScore };
