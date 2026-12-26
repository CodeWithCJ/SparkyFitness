import { withClient } from '../db/clientScope.js';
import { getClient } from '../db/poolManager.js';
import type { ExerciseEntryActivityDetails } from '@workspace/shared';
import { log } from '../config/logging.js';
import type { PoolClient } from 'pg';
function parseActivityDetailData(detail_data: unknown): unknown {
  if (typeof detail_data === 'string') {
    try {
      return JSON.parse(detail_data);
    } catch {
      return JSON.stringify(detail_data);
    }
  }
  return detail_data;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function _createActivityDetailWithClient(client: any, detail: any) {
  const {
    exercise_entry_id,
    exercise_preset_entry_id, // New parameter
    provider_name,
    detail_type,
    detail_data,
    created_by_user_id,
    updated_by_user_id,
  } = detail;
  const processedDetailData = parseActivityDetailData(detail_data);
  const query = `
        INSERT INTO exercise_entry_activity_details (
            exercise_entry_id,
            exercise_preset_entry_id,
            provider_name,
            detail_type,
            detail_data,
            created_by_user_id,
            updated_by_user_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING *;
    `;
  const values = [
    exercise_entry_id,
    exercise_preset_entry_id,
    provider_name,
    detail_type,
    processedDetailData,
    created_by_user_id,
    updated_by_user_id,
  ];
  try {
    const result = await client.query(query, values);
    log(
      'debug',
      `[activityDetailsRepository] Successfully created activity detail in DB for entry ID: ${exercise_entry_id || exercise_preset_entry_id}, detail_type: ${detail_type}`
    );
    return result.rows[0];
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Failed to create activity detail for entry ID ${exercise_entry_id || exercise_preset_entry_id}: ${error.message}`,
      { query, values, error }
    );
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    throw new Error(`Failed to create activity detail: ${error.message}`, {
      cause: error,
    });
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function createActivityDetail(userId: any, detail: any) {
  const client = await getClient(userId);
  try {
    return await _createActivityDetailWithClient(client, detail);
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function createActivityDetails(userId: any, details: any[]) {
  if (details.length === 0) return [];
  const client = await getClient(userId);
  try {
    const rows = [];
    const batchSize = 500;
    for (let offset = 0; offset < details.length; offset += batchSize) {
      const batch = details.slice(offset, offset + batchSize);
      const values: unknown[] = [];
      const placeholders = batch.map((detail, index) => {
        const base = index * 7;
        values.push(
          detail.exercise_entry_id ?? null,
          detail.exercise_preset_entry_id ?? null,
          detail.provider_name,
          detail.detail_type,
          parseActivityDetailData(detail.detail_data),
          detail.created_by_user_id ?? null,
          detail.updated_by_user_id ?? null
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`;
      });
      const result = await client.query(
        `INSERT INTO exercise_entry_activity_details (
            exercise_entry_id,
            exercise_preset_entry_id,
            provider_name,
            detail_type,
            detail_data,
            created_by_user_id,
            updated_by_user_id
        )
        VALUES ${placeholders.join(', ')}
        RETURNING *`,
        values
      );
      rows.push(...result.rows);
    }
    return rows;
  } finally {
    client.release();
  }
}
/**
 * Replaces the CSV-imported detail rows for an entry. A failed import can be
 * retried, and createExerciseEntry may update the same entry in place, so
 * deleting each incoming detail type before inserting keeps retries from
 * stacking duplicate rows. The delete and inserts share one transaction.
 */
async function replaceActivityDetailsForEntry(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providerName: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  details: any[]
) {
  if (details.length === 0) return [];
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `activity-details:${entryId}:${providerName}`,
    ]);
    const detailTypes = Array.from(
      new Set(details.map((detail) => detail.detail_type))
    );
    for (const detailType of detailTypes) {
      await _deleteActivityDetailsByEntryIdAndProviderWithClient(
        client,
        userId,
        entryId,
        providerName,
        detailType
      );
    }
    const rows = [];
    for (const detail of details) {
      rows.push(await _createActivityDetailWithClient(client, detail));
    }
    await client.query('COMMIT');
    return rows;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
/** One provider detail of a synced workout entry, as a sync writes it. */
interface SyncedActivityDetail {
  exercise_entry_id: string;
  provider_name: string;
  detail_type: string;
  detail_data: unknown;
  created_by_user_id: string;
}
/**
 * Writes a sync's detail row for an entry, replacing the row of the same
 * provider and type it wrote last time. A re-sent workout is now updated in
 * place (so the person's edits survive, #3467) rather than deleted and
 * inserted again, and a plain insert would add another copy on every sync.
 * The delete and the insert share one transaction.
 */
async function replaceActivityDetail(
  userId: string,
  detail: SyncedActivityDetail
) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `activity-detail:${detail.exercise_entry_id}:${detail.provider_name}:${detail.detail_type}`,
    ]);
    await _deleteActivityDetailsByEntryIdAndProviderWithClient(
      client,
      userId,
      detail.exercise_entry_id,
      detail.provider_name,
      detail.detail_type
    );
    const row = await _createActivityDetailWithClient(client, detail);
    await client.query('COMMIT');
    return row;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
/**
 * Some rows hold double-stringified JSON: parses `detail_data` until it is no
 * longer a JSON string. A plain string that does not parse is left as it is.
 */
function parseDetailData<T extends { detail_data: unknown }>(row: T): T {
  while (typeof row.detail_data === 'string') {
    try {
      row.detail_data = JSON.parse(row.detail_data);
    } catch {
      break;
    }
  }
  return row;
}
async function getActivityDetailsByEntryOrPresetId(
  userId: string,
  entryId: string | null = null,
  presetEntryId: string | null = null
) {
  let query: string;
  let values: string[];
  if (entryId && presetEntryId) {
    throw new Error(
      'Cannot query activity details by both entryId and presetEntryId simultaneously.',
      { cause: { entryId, presetEntryId } }
    );
  }
  if (entryId) {
    query = `
            SELECT eead.*
            FROM exercise_entry_activity_details eead
            WHERE eead.exercise_entry_id = $1
              AND eead.created_by_user_id = $2;
        `;
    values = [entryId, userId];
  } else if (presetEntryId) {
    query = `
            SELECT eead.*
            FROM exercise_entry_activity_details eead
            WHERE eead.exercise_preset_entry_id = $1
              AND eead.created_by_user_id = $2;
        `;
    values = [presetEntryId, userId];
  } else {
    throw new Error('Either entryId or presetEntryId must be provided.');
  }
  return withClient({ targetUserId: userId }, async (client) => {
    try {
      const result = await client.query<ExerciseEntryActivityDetails>(
        query,
        values
      );
      return result.rows.map((row) => parseDetailData(row));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log('error', 'Failed to get activity details', { error });
      throw new Error(`Failed to get activity details: ${message}`, {
        cause: error,
      });
    }
  });
}
/**
 * Read-only: the `detail_data` of one detail type (e.g. `full_activity_data`)
 * of an exercise entry that `userId` owns, whoever wrote it. A diary
 * delegate's FIT import records the delegate as `created_by_user_id`, so the
 * owner's file would not match that filter.
 */
async function getActivityDetailsForOwnedEntry(
  userId: string,
  entryId: string,
  detailType: string
): Promise<Pick<ExerciseEntryActivityDetails, 'detail_data'>[]> {
  const client: PoolClient = await getClient(userId);
  try {
    const result = await client.query<
      Pick<ExerciseEntryActivityDetails, 'detail_data'>
    >(
      `SELECT eead.detail_data
       FROM exercise_entry_activity_details eead
       JOIN exercise_entries ee ON ee.id = eead.exercise_entry_id
       WHERE eead.exercise_entry_id = $1
         AND ee.user_id = $2
         AND eead.detail_type = $3`,
      [entryId, userId, detailType]
    );
    return result.rows.map((row) => parseDetailData(row));
  } finally {
    client.release();
  }
}
/**
 * The activity-details row whose `detail_data` the shared `classifyActivitySport`
 * reads for an entry: a provider's activity data first. A LATERAL subquery over
 * the outer `ee` (exercise_entries) row. The VO2 max report and the diary's
 * `activity_sport` both use it, so they read an entry as the same sport.
 */
export const SPORT_DETAIL_LATERAL_SQL = `SELECT provider_name, detail_data
         FROM exercise_entry_activity_details
         WHERE exercise_entry_id = ee.id
         ORDER BY CASE WHEN detail_type LIKE '%activity_data%' THEN 0 ELSE 1 END
         LIMIT 1`;

// Raw provider sync dumps (the JSON "backup" of everything Garmin returned for an
// activity). These are large (can include thousands of GPS points) and are meant to be
// fetched on demand via getActivityDetailsByEntryOrPresetId/the activity-details route,
// never inlined into a list response like the diary.
const RAW_PROVIDER_DUMP_DETAIL_TYPES = [
  'full_activity_data',
  'full_workout_data',
];

/**
 * Batched lookup of activity details for many exercise entries/preset entries at once
 * (e.g. one diary day), instead of one query per entry. Small user-authored detail rows
 * (added via ExerciseActivityDetailsEditor) come back with their data intact; rows
 * holding a raw provider sync dump come back with `detail_data: null` — the caller gets
 * enough to know a raw dump exists (to show a "view raw synced data" reference) without
 * the diary response ever carrying the full payload.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getActivityDetailsSummaryForEntriesAndPresets(
  userId: any,
  entryIds: string[],
  presetEntryIds: string[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{
  byEntryId: Map<string, any[]>;
  byPresetEntryId: Map<string, any[]>;
}> {
  const byEntryId = new Map<string, any[]>();
  const byPresetEntryId = new Map<string, any[]>();
  if (entryIds.length === 0 && presetEntryIds.length === 0) {
    return { byEntryId, byPresetEntryId };
  }
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, exercise_entry_id, exercise_preset_entry_id, provider_name, detail_type,
              created_by_user_id, created_at,
              CASE WHEN detail_type = ANY($3::text[]) THEN NULL ELSE detail_data END AS detail_data
       FROM exercise_entry_activity_details
       WHERE created_by_user_id = $4
         AND (exercise_entry_id = ANY($1::uuid[]) OR exercise_preset_entry_id = ANY($2::uuid[]))`,
      [entryIds, presetEntryIds, RAW_PROVIDER_DUMP_DETAIL_TYPES, userId]
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const row of result.rows as any[]) {
      parseDetailData(row);
      if (row.exercise_entry_id) {
        const list = byEntryId.get(row.exercise_entry_id) || [];
        list.push(row);
        byEntryId.set(row.exercise_entry_id, list);
      }
      if (row.exercise_preset_entry_id) {
        const list = byPresetEntryId.get(row.exercise_preset_entry_id) || [];
        list.push(row);
        byPresetEntryId.set(row.exercise_preset_entry_id, list);
      }
    }
    return { byEntryId, byPresetEntryId };
  } finally {
    client.release();
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function updateActivityDetail(userId: any, id: any, detail: any) {
  const client = await getClient(userId);
  const { provider_name, detail_type, detail_data, updated_by_user_id } =
    detail;
  const query = `
        UPDATE exercise_entry_activity_details
        SET
            provider_name = $1,
            detail_type = $2,
            detail_data = $3,
            updated_by_user_id = $4,
            updated_at = NOW()
        WHERE id = $5
          AND (exercise_entry_id IN (SELECT id FROM exercise_entries WHERE user_id = $6)
               OR exercise_preset_entry_id IN (SELECT id FROM exercise_preset_entries WHERE user_id = $6))
        RETURNING *;
    `;
  const values = [
    provider_name,
    detail_type,
    (() => {
      if (typeof detail_data === 'string') {
        try {
          return JSON.parse(detail_data);
        } catch {
          return JSON.stringify(detail_data);
        }
      }
      return detail_data;
    })(),
    updated_by_user_id,
    id,
    userId,
  ];
  try {
    const result = await client.query(query, values);
    if (result.rowCount === 0) {
      throw new Error('Activity detail not found or not authorized to update.');
    }
    log('debug', 'Successfully updated activity detail in DB', {
      result: result.rows[0],
    });
    return result.rows[0];
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Failed to update activity detail for id ${id}: ${error.message}`,
      { query, values, error }
    );
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    throw new Error(`Failed to update activity detail: ${error.message}`, {
      cause: error,
    });
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteActivityDetail(userId: any, id: any) {
  const client = await getClient(userId);
  const query = `
        DELETE FROM exercise_entry_activity_details
        WHERE id = $1
          AND (exercise_entry_id IN (SELECT id FROM exercise_entries WHERE user_id = $2)
               OR exercise_preset_entry_id IN (SELECT id FROM exercise_preset_entries WHERE user_id = $2));
    `;
  try {
    const result = await client.query(query, [id, userId]);
    if (result.rowCount === 0) {
      throw new Error('Activity detail not found or not authorized to delete.');
    }
    log('debug', `Successfully deleted activity detail with id ${id}`);
    return { message: 'Activity detail deleted successfully.' };
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Failed to delete activity detail with id ${id}: ${error.message}`,
      { error }
    );
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    throw new Error(`Failed to delete activity detail: ${error.message}`, {
      cause: error,
    });
  } finally {
    client.release();
  }
}
async function _deleteActivityDetailsByEntryIdAndProviderWithClient(
  client: PoolClient,
  userId: string,
  entryId: string,
  providerName: string,
  detailType?: string
) {
  const query = `
        DELETE FROM exercise_entry_activity_details
        WHERE (exercise_entry_id = $1 OR exercise_preset_entry_id = $1)
          AND provider_name = $2
          AND ($4::text IS NULL OR detail_type = $4)
          AND (exercise_entry_id IN (SELECT id FROM exercise_entries WHERE user_id = $3)
               OR exercise_preset_entry_id IN (SELECT id FROM exercise_preset_entries WHERE user_id = $3));
    `;
  try {
    const result = await client.query(query, [
      entryId,
      providerName,
      userId,
      detailType ?? null,
    ]);
    log(
      'debug',
      `Successfully deleted ${result.rowCount} activity details for entry ID ${entryId} and provider ${providerName}.`
    );
    return {
      message: `${result.rowCount} activity details deleted successfully.`,
    };
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Failed to delete activity details for entry ID ${entryId} and provider ${providerName}: ${error.message}`,
      { error }
    );
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    throw new Error(`Failed to delete activity details: ${error.message}`, {
      cause: error,
    });
  }
}
async function deleteActivityDetailsByEntryIdAndProvider(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providerName: any
) {
  const client = await getClient(userId);
  try {
    return await _deleteActivityDetailsByEntryIdAndProviderWithClient(
      client,
      userId,
      entryId,
      providerName
    );
  } finally {
    client.release();
  }
}
/**
 * Overwrites only the given top-level fields of an entry's stored raw record,
 * for a sync that has newer values for some of it but not a complete record to
 * replace it with. Returns false when the entry has none stored.
 */
async function _patchActivityDetailWithClient(
  client: PoolClient,
  entryId: string,
  providerName: string,
  detailType: string,
  fields: Record<string, unknown>
): Promise<boolean> {
  const result = await client.query(
    `UPDATE exercise_entry_activity_details
     SET detail_data = detail_data || $4::jsonb,
         updated_at = NOW()
     WHERE exercise_entry_id = $1
       AND provider_name = $2
       AND detail_type = $3
       AND jsonb_typeof(detail_data) = 'object'`,
    [entryId, providerName, detailType, JSON.stringify(fields)]
  );
  if ((result.rowCount ?? 0) > 0) return true;

  // A record stored as JSON text inside the JSONB is still the entry's record
  // (readers unwrap it), so it is merged as an object, not left beside a new row.
  const encoded = await client.query<{ id: string; detail_data: unknown }>(
    `SELECT id, detail_data
     FROM exercise_entry_activity_details
     WHERE exercise_entry_id = $1
       AND provider_name = $2
       AND detail_type = $3
       AND jsonb_typeof(detail_data) = 'string'
     FOR UPDATE`,
    [entryId, providerName, detailType]
  );
  let patched = false;
  for (const row of encoded.rows) {
    const stored = parseDetailData(row).detail_data;
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
      continue;
    }
    await client.query(
      `UPDATE exercise_entry_activity_details
       SET detail_data = $2::jsonb,
           updated_at = NOW()
       WHERE id = $1`,
      [row.id, JSON.stringify({ ...stored, ...fields })]
    );
    patched = true;
  }
  return patched;
}
export { createActivityDetail };
export { createActivityDetails };
export { replaceActivityDetailsForEntry };
export { replaceActivityDetail };
export { _createActivityDetailWithClient };
export { _patchActivityDetailWithClient };
export { getActivityDetailsByEntryOrPresetId };
export { getActivityDetailsForOwnedEntry };
export { getActivityDetailsSummaryForEntriesAndPresets };
export { updateActivityDetail };
export { deleteActivityDetail };
export { deleteActivityDetailsByEntryIdAndProvider };
export { _deleteActivityDetailsByEntryIdAndProviderWithClient };
export default {
  createActivityDetail,
  createActivityDetails,
  replaceActivityDetailsForEntry,
  replaceActivityDetail,
  _createActivityDetailWithClient,
  _patchActivityDetailWithClient,
  getActivityDetailsByEntryOrPresetId,
  getActivityDetailsForOwnedEntry,
  getActivityDetailsSummaryForEntriesAndPresets,
  updateActivityDetail,
  deleteActivityDetail,
  deleteActivityDetailsByEntryIdAndProvider,
  _deleteActivityDetailsByEntryIdAndProviderWithClient,
};
