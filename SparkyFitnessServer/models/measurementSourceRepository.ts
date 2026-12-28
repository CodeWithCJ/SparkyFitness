import type { PoolClient } from 'pg';
import type { TransactionClient } from '../db/clientScope.js';
import {
  isUserOriginatedSource,
  MAX_MEASUREMENT_SOURCE_LENGTH,
  measurementSourceKey,
  type MeasurementSourcePriorityResponse,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';

/** The source of each value of one check-in row, by column name. */
export type CheckInSources = Record<string, string>;

/** The select-list item that adds `sources` to rows of `check_in_measurements`. */
export const CHECK_IN_SOURCES_SQL = `(
  SELECT jsonb_object_agg(s.field, s.source)
  FROM check_in_measurement_sources s
  WHERE s.check_in_measurement_id = check_in_measurements.id
) AS sources`;

/** The select-list item that adds the weight's `source` to those rows. */
export const WEIGHT_SOURCE_SQL = `(
  SELECT s.source
  FROM check_in_measurement_sources s
  WHERE s.check_in_measurement_id = check_in_measurements.id AND s.field = 'weight'
) AS source`;

/**
 * The person's source ranking, highest first, read inside the caller's
 * transaction. Empty when they never set one.
 */
export async function getSourcePriorityWithClient(
  client: PoolClient,
  userId: string
): Promise<string[]> {
  const result = await client.query<{ measurement_source_priority: string[] }>(
    'SELECT measurement_source_priority FROM user_preferences WHERE user_id = $1',
    [userId]
  );
  return result.rows[0]?.measurement_source_priority ?? [];
}

/**
 * Makes one person's check-in writes take turns, ranked or not. Each write
 * reads the day's values and sources, then decides what to keep and whom to
 * credit, so a write in between could leave a value credited to the wrong
 * source or let a lower source land last. Take it right after BEGIN, before
 * any read or row lock. Held until the transaction ends.
 */
export async function lockCheckInSourcesWithClient(
  client: TransactionClient,
  userId: string
): Promise<void> {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('check-in-sources:' || $1))",
    [userId]
  );
}

/** The recorded sources of the given check-in rows, by row id. */
export async function getCheckInSourcesWithClient(
  client: PoolClient,
  checkInIds: string[]
): Promise<Map<string, CheckInSources>> {
  const byId = new Map<string, CheckInSources>();
  if (checkInIds.length === 0) return byId;
  const result = await client.query<{
    check_in_measurement_id: string;
    field: string;
    source: string;
  }>(
    `SELECT check_in_measurement_id, field, source
     FROM check_in_measurement_sources
     WHERE check_in_measurement_id = ANY($1::uuid[])`,
    [checkInIds]
  );
  for (const row of result.rows) {
    const sources = byId.get(row.check_in_measurement_id) ?? {};
    sources[row.field] = row.source;
    byId.set(row.check_in_measurement_id, sources);
  }
  return byId;
}

export interface CheckInSourceWrite {
  checkInId: string;
  field: string;
  /** Null when the value was cleared: an empty field has no source. */
  source: string | null;
}

/** Records who wrote each value, in the same transaction as the values. */
export async function recordCheckInSourcesWithClient(
  client: TransactionClient,
  userId: string,
  writes: CheckInSourceWrite[]
): Promise<void> {
  const recorded = writes.filter((write) => write.source !== null);
  const cleared = writes.filter((write) => write.source === null);
  if (recorded.length > 0) {
    await client.query(
      `INSERT INTO check_in_measurement_sources
         (check_in_measurement_id, user_id, field, source)
       SELECT u.check_in_measurement_id, $1, u.field, u.source
       FROM unnest($2::uuid[], $3::text[], $4::text[])
         AS u(check_in_measurement_id, field, source)
       ON CONFLICT (check_in_measurement_id, field) DO UPDATE
       SET source = EXCLUDED.source, recorded_at = now()`,
      [
        userId,
        recorded.map((write) => write.checkInId),
        recorded.map((write) => write.field),
        recorded.map((write) => write.source),
      ]
    );
  }
  if (cleared.length > 0) {
    await client.query(
      `DELETE FROM check_in_measurement_sources s
       USING unnest($1::uuid[], $2::text[]) AS u(check_in_measurement_id, field)
       WHERE s.check_in_measurement_id = u.check_in_measurement_id
         AND s.field = u.field`,
      [
        cleared.map((write) => write.checkInId),
        cleared.map((write) => write.field),
      ]
    );
  }
}

/**
 * Remembers the synced sources that sent a rankable value, whether or not it
 * was kept, so each stays available to rank after another source replaces its
 * values. A tag too long to be ranked is not offered.
 */
export async function recordSeenSourcesWithClient(
  client: PoolClient,
  userId: string,
  sources: Iterable<string>
): Promise<void> {
  const seen = new Set<string>();
  for (const source of sources) {
    const tag = source.trim();
    if (
      tag !== '' &&
      tag.length <= MAX_MEASUREMENT_SOURCE_LENGTH &&
      !isUserOriginatedSource(tag)
    ) {
      seen.add(tag);
    }
  }
  if (seen.size === 0) return;
  await client.query(
    `INSERT INTO measurement_sources_seen (user_id, source)
     SELECT $1, unnest($2::text[])
     ON CONFLICT DO NOTHING`,
    [userId, [...seen].sort()]
  );
}

/** The stored ranking and the synced sources there are to rank. */
async function getMeasurementSourcePriority(
  userId: string
): Promise<MeasurementSourcePriorityResponse> {
  const client: PoolClient = await getClient(userId);
  try {
    const priority = await getSourcePriorityWithClient(client, userId);
    const available = await client.query<{ source: string }>(
      `SELECT source FROM measurement_sources_seen
       WHERE user_id = $1
       ORDER BY lower(source), source`,
      [userId]
    );
    // One label per source, however its tag is spelled, since the ranking
    // takes each source once.
    const seen = new Set<string>();
    const availableSources = available.rows
      .map((row) => row.source)
      .filter((source) => {
        const key = measurementSourceKey(source);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    return {
      source_priority: priority,
      available_sources: availableSources,
    };
  } finally {
    client.release();
  }
}

/** Stores the ranking; false when the person has no preferences row. */
async function setMeasurementSourcePriority(
  userId: string,
  priority: string[]
): Promise<boolean> {
  const client: PoolClient = await getClient(userId);
  try {
    const result = await client.query(
      `UPDATE user_preferences
       SET measurement_source_priority = $2::text[], updated_at = now()
       WHERE user_id = $1`,
      [userId, priority]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

export default {
  getMeasurementSourcePriority,
  setMeasurementSourcePriority,
};
