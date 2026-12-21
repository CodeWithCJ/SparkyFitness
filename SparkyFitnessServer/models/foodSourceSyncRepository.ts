import type { PoolClient } from 'pg';
import { getClient, getSystemClient } from '../db/poolManager.js';
import type {
  FoodSourceSyncItemOutcome,
  FoodSourceSyncItemStatus,
  FoodSourceSyncJobStatus,
  FoodSourceSyncOptions,
} from '@workspace/shared';

/** How long a finished job stays readable before it is swept. */
export const FOOD_SOURCE_SYNC_RETENTION_DAYS = 7;
/** A processing claim older than this is treated as abandoned by a dead worker. */
export const FOOD_SOURCE_SYNC_STALE_CLAIM_MINUTES = 5;
/** Attempts after which an abandoned claim is marked failed instead of retried. */
export const FOOD_SOURCE_SYNC_MAX_ATTEMPTS = 3;

export interface FoodSourceSyncJobRow {
  id: string;
  user_id: string;
  status: FoodSourceSyncJobStatus;
  options: FoodSourceSyncOptions;
  total_items: number;
  processed_items: number;
  updated_items: number;
  unchanged_items: number;
  skipped_items: number;
  failed_items: number;
  error: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  updated_at: Date;
}

export interface FoodSourceSyncJobItemRow {
  id: string;
  job_id: string;
  user_id: string;
  food_id: string;
  food_name: string;
  provider_type: string | null;
  status: FoodSourceSyncItemStatus;
  outcome: FoodSourceSyncItemOutcome | null;
  reason: string | null;
  detail: unknown | null;
  attempts: number;
  diary_entries_updated: number;
  locked_at: Date | null;
  processed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface OwnedFoodForSync {
  id: string;
  name: string;
  provider_type: string | null;
}

export interface FoodSourceSyncJobWithItems {
  job: FoodSourceSyncJobRow;
  items: FoodSourceSyncJobItemRow[];
}

const JOB_COLUMNS = `
  id, user_id, status, options,
  total_items, processed_items, updated_items, unchanged_items,
  skipped_items, failed_items, error,
  created_at, started_at, finished_at, updated_at
`;

const ITEM_COLUMNS = `
  id, job_id, user_id, food_id, food_name, provider_type,
  status, outcome, reason, detail, attempts, diary_entries_updated,
  locked_at, processed_at, created_at, updated_at
`;

function normalizeOptions(raw: unknown): FoodSourceSyncOptions {
  const record =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    update_diary_entries: record.update_diary_entries === true,
    sync_diary_photos: record.sync_diary_photos === true,
  };
}

function normalizeJobRow(row: FoodSourceSyncJobRow): FoodSourceSyncJobRow {
  return { ...row, options: normalizeOptions(row.options) };
}

/** Foods the person owns among the selected ids; anything else is ignored. */
export async function getOwnedFoodsForSync(
  userId: string,
  foodIds: string[]
): Promise<OwnedFoodForSync[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, name, provider_type
         FROM foods
        WHERE user_id = $1 AND id = ANY($2::uuid[])`,
      [userId, foodIds]
    );
    return result.rows as OwnedFoodForSync[];
  } finally {
    client.release();
  }
}

async function loadJobWithItems(
  client: PoolClient,
  jobId: string
): Promise<FoodSourceSyncJobWithItems | null> {
  const jobResult = await client.query(
    `SELECT ${JOB_COLUMNS} FROM food_source_sync_jobs WHERE id = $1`,
    [jobId]
  );
  const jobRow = jobResult.rows[0] as FoodSourceSyncJobRow | undefined;
  if (!jobRow) return null;
  const itemsResult = await client.query(
    `SELECT ${ITEM_COLUMNS}
       FROM food_source_sync_job_items
      WHERE job_id = $1
      ORDER BY food_name ASC, food_id ASC`,
    [jobId]
  );
  return {
    job: normalizeJobRow(jobRow),
    items: itemsResult.rows as FoodSourceSyncJobItemRow[],
  };
}

/**
 * Creates a job for `userId` unless one is already queued or running, in which
 * case the active job is returned instead. The check and insert share one
 * transaction under a per-person advisory lock so a double click cannot create
 * two jobs.
 */
export async function createFoodSourceSyncJob(
  userId: string,
  foods: OwnedFoodForSync[],
  options: FoodSourceSyncOptions
): Promise<FoodSourceSyncJobWithItems & { alreadyActive: boolean }> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
      [`food_source_sync:${userId}`]
    );
    const active = await client.query(
      `SELECT id FROM food_source_sync_jobs
        WHERE user_id = $1 AND status IN ('queued', 'running')
        ORDER BY created_at DESC
        LIMIT 1`,
      [userId]
    );
    if (active.rows[0]?.id) {
      const existing = await loadJobWithItems(
        client,
        active.rows[0].id as string
      );
      await client.query('COMMIT');
      if (existing) return { ...existing, alreadyActive: true };
    }
    const inserted = await client.query(
      `INSERT INTO food_source_sync_jobs (user_id, options, total_items)
       VALUES ($1, $2::jsonb, $3)
       RETURNING ${JOB_COLUMNS}`,
      [userId, JSON.stringify(options), foods.length]
    );
    const jobId = (inserted.rows[0] as FoodSourceSyncJobRow).id;
    await client.query(
      `INSERT INTO food_source_sync_job_items
         (job_id, user_id, food_id, food_name, provider_type)
       SELECT $1, $2, f.food_id, f.food_name, f.provider_type
         FROM unnest($3::uuid[], $4::text[], $5::text[]) AS f(food_id, food_name, provider_type)`,
      [
        jobId,
        userId,
        foods.map((food) => food.id),
        foods.map((food) => food.name),
        foods.map((food) => food.provider_type),
      ]
    );
    const created = await loadJobWithItems(client, jobId);
    await client.query('COMMIT');
    if (!created) {
      throw new Error('Food source sync job could not be loaded after insert.');
    }
    return { ...created, alreadyActive: false };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function getActiveFoodSourceSyncJob(
  userId: string
): Promise<FoodSourceSyncJobWithItems | null> {
  const client = await getClient(userId);
  try {
    const active = await client.query(
      `SELECT id FROM food_source_sync_jobs
        WHERE user_id = $1 AND status IN ('queued', 'running')
        ORDER BY created_at DESC
        LIMIT 1`,
      [userId]
    );
    const id = active.rows[0]?.id as string | undefined;
    if (!id) return null;
    return loadJobWithItems(client, id);
  } finally {
    client.release();
  }
}

export async function getFoodSourceSyncJob(
  userId: string,
  jobId: string
): Promise<FoodSourceSyncJobWithItems | null> {
  const client = await getClient(userId);
  try {
    return loadJobWithItems(client, jobId);
  } finally {
    client.release();
  }
}

/**
 * Cancels a queued or running job for its owner. A finished job is returned
 * unchanged (idempotent cancel); an unknown or someone else's job returns null.
 */
export async function requestCancelFoodSourceSyncJob(
  userId: string,
  jobId: string
): Promise<FoodSourceSyncJobWithItems | null> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    const cancelled = await client.query(
      `UPDATE food_source_sync_jobs
          SET status = 'cancelled', finished_at = now(), updated_at = now()
        WHERE id = $1 AND user_id = $2 AND status IN ('queued', 'running')
        RETURNING id`,
      [jobId, userId]
    );
    if ((cancelled.rowCount ?? 0) > 0) {
      await client.query(
        `UPDATE food_source_sync_job_items
            SET status = 'cancelled', locked_at = NULL, updated_at = now()
          WHERE job_id = $1 AND user_id = $2 AND status = 'pending'`,
        [jobId, userId]
      );
    }
    const result = await loadJobWithItems(client, jobId);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Worker sweep: returns abandoned processing claims to the queue (or fails them
 * after too many attempts) and deletes finished jobs past retention.
 */
export async function sweepFoodSourceSyncJobs(): Promise<{
  resetItems: number;
  failedItems: number;
  removedJobs: number;
}> {
  const client = await getSystemClient();
  try {
    const failed = await client.query(
      `UPDATE food_source_sync_job_items
          SET status = 'done', outcome = 'failed', reason = 'worker_timeout',
              detail = NULL, locked_at = NULL, processed_at = now(), updated_at = now()
        WHERE status = 'processing'
          AND locked_at < now() - make_interval(mins => $1)
          AND attempts >= $2`,
      [FOOD_SOURCE_SYNC_STALE_CLAIM_MINUTES, FOOD_SOURCE_SYNC_MAX_ATTEMPTS]
    );
    const reset = await client.query(
      `UPDATE food_source_sync_job_items
          SET status = 'pending', locked_at = NULL, updated_at = now()
        WHERE status = 'processing'
          AND locked_at < now() - make_interval(mins => $1)
          AND attempts < $2`,
      [FOOD_SOURCE_SYNC_STALE_CLAIM_MINUTES, FOOD_SOURCE_SYNC_MAX_ATTEMPTS]
    );
    // A job whose only remaining work was the failed stale claims can now finish.
    await client.query(
      `UPDATE food_source_sync_jobs j
          SET status = 'done', finished_at = COALESCE(j.finished_at, now()),
              updated_at = now()
        WHERE j.status IN ('queued', 'running')
          AND NOT EXISTS (
            SELECT 1 FROM food_source_sync_job_items i
             WHERE i.job_id = j.id AND i.status IN ('pending', 'processing')
          )`
    );
    const removed = await client.query(
      `DELETE FROM food_source_sync_jobs
        WHERE status IN ('done', 'failed', 'cancelled')
          AND COALESCE(finished_at, updated_at) < now() - make_interval(days => $1)`,
      [FOOD_SOURCE_SYNC_RETENTION_DAYS]
    );
    return {
      failedItems: failed.rowCount ?? 0,
      resetItems: reset.rowCount ?? 0,
      removedJobs: removed.rowCount ?? 0,
    };
  } finally {
    client.release();
  }
}

/**
 * Claims the oldest queued/running job that still has pending items and marks
 * it running. Safe to call from every instance: the row lock is skipped while
 * another worker claims it.
 */
export async function claimNextFoodSourceSyncJob(): Promise<string | null> {
  const client = await getSystemClient();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT j.id, j.status
         FROM food_source_sync_jobs j
        WHERE j.status IN ('queued', 'running')
          AND EXISTS (
            SELECT 1 FROM food_source_sync_job_items i
             WHERE i.job_id = j.id AND i.status = 'pending'
          )
        ORDER BY j.created_at ASC
        LIMIT 1
        FOR UPDATE OF j SKIP LOCKED`
    );
    const row = result.rows[0] as
      { id: string; status: FoodSourceSyncJobStatus } | undefined;
    if (!row) {
      await client.query('COMMIT');
      return null;
    }
    if (row.status === 'queued') {
      await client.query(
        `UPDATE food_source_sync_jobs
            SET status = 'running', started_at = COALESCE(started_at, now()),
                updated_at = now()
          WHERE id = $1`,
        [row.id]
      );
    }
    await client.query('COMMIT');
    return row.id;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function getFoodSourceSyncJobForWorker(jobId: string): Promise<{
  id: string;
  user_id: string;
  options: FoodSourceSyncOptions;
  status: FoodSourceSyncJobStatus;
} | null> {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT id, user_id, options, status
         FROM food_source_sync_jobs WHERE id = $1`,
      [jobId]
    );
    const row = result.rows[0] as
      | {
          id: string;
          user_id: string;
          options: unknown;
          status: FoodSourceSyncJobStatus;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      user_id: row.user_id,
      options: normalizeOptions(row.options),
      status: row.status,
    };
  } finally {
    client.release();
  }
}

/** Claims one pending item of `jobId` for processing, or returns null. */
export async function claimNextFoodSourceSyncItem(
  jobId: string
): Promise<FoodSourceSyncJobItemRow | null> {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `UPDATE food_source_sync_job_items
          SET status = 'processing', attempts = attempts + 1,
              locked_at = now(), updated_at = now()
        WHERE id = (
          SELECT id FROM food_source_sync_job_items
           WHERE job_id = $1 AND status = 'pending'
           ORDER BY created_at ASC, food_name ASC, id ASC
           FOR UPDATE SKIP LOCKED
           LIMIT 1
        )
        RETURNING ${ITEM_COLUMNS}`,
      [jobId]
    );
    return (result.rows[0] as FoodSourceSyncJobItemRow | undefined) ?? null;
  } finally {
    client.release();
  }
}

/** Puts a claimed item back in the queue without counting the attempt. */
export async function deferFoodSourceSyncItem(itemId: string): Promise<void> {
  const client = await getSystemClient();
  try {
    await client.query(
      `UPDATE food_source_sync_job_items
          SET status = 'pending', attempts = GREATEST(attempts - 1, 0),
              locked_at = NULL, updated_at = now()
        WHERE id = $1 AND status = 'processing'`,
      [itemId]
    );
  } finally {
    client.release();
  }
}

export async function completeFoodSourceSyncItem(
  itemId: string,
  outcome: FoodSourceSyncItemOutcome,
  reason: string | null,
  detail: unknown | null,
  diaryEntriesUpdated: number
): Promise<void> {
  const client = await getSystemClient();
  try {
    await client.query(
      `UPDATE food_source_sync_job_items
          SET status = 'done', outcome = $2, reason = $3, detail = $4::jsonb,
              diary_entries_updated = $5, locked_at = NULL,
              processed_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'processing'`,
      [
        itemId,
        outcome,
        reason,
        detail === null ? null : JSON.stringify(detail),
        diaryEntriesUpdated,
      ]
    );
  } finally {
    client.release();
  }
}

/**
 * Recomputes job progress counters from item outcomes and marks the job done
 * once no pending or processing items remain. A cancelled job stays cancelled.
 */
export async function refreshFoodSourceSyncJobProgress(
  jobId: string
): Promise<FoodSourceSyncJobStatus | null> {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `UPDATE food_source_sync_jobs j
          SET processed_items = s.done_count,
              updated_items = s.updated_count,
              unchanged_items = s.unchanged_count,
              skipped_items = s.skipped_count,
              failed_items = s.failed_count,
              status = CASE
                WHEN j.status = 'cancelled' THEN 'cancelled'
                WHEN s.pending_count = 0 AND s.processing_count = 0 THEN 'done'
                ELSE j.status
              END,
              finished_at = CASE
                WHEN j.status <> 'cancelled' AND s.pending_count = 0
                  AND s.processing_count = 0
                THEN COALESCE(j.finished_at, now())
                ELSE j.finished_at
              END,
              updated_at = now()
         FROM (
           SELECT
             COUNT(*) FILTER (WHERE status = 'done')::int AS done_count,
             COUNT(*) FILTER (WHERE outcome = 'updated')::int AS updated_count,
             COUNT(*) FILTER (WHERE outcome = 'unchanged')::int AS unchanged_count,
             COUNT(*) FILTER (WHERE outcome = 'skipped')::int AS skipped_count,
             COUNT(*) FILTER (WHERE outcome = 'failed')::int AS failed_count,
             COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
             COUNT(*) FILTER (WHERE status = 'processing')::int AS processing_count
           FROM food_source_sync_job_items
           WHERE job_id = $1
         ) s
        WHERE j.id = $1
        RETURNING j.status`,
      [jobId]
    );
    return (
      (result.rows[0]?.status as FoodSourceSyncJobStatus | undefined) ?? null
    );
  } finally {
    client.release();
  }
}

/** Marks a job failed for a job-level error and stops its remaining work. */
export async function failFoodSourceSyncJob(
  jobId: string,
  message: string
): Promise<void> {
  const client = await getSystemClient();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE food_source_sync_jobs
          SET status = 'failed', error = $2, finished_at = now(), updated_at = now()
        WHERE id = $1 AND status IN ('queued', 'running')`,
      [jobId, message]
    );
    await client.query(
      `UPDATE food_source_sync_job_items
          SET status = 'cancelled', locked_at = NULL, updated_at = now()
        WHERE job_id = $1 AND status = 'pending'`,
      [jobId]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

const MEAL_SNAPSHOT_NUTRIENT_COLUMNS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'saturated_fat',
  'polyunsaturated_fat',
  'monounsaturated_fat',
  'trans_fat',
  'cholesterol',
  'sodium',
  'potassium',
  'dietary_fiber',
  'sugars',
  'vitamin_a',
  'vitamin_c',
  'calcium',
  'iron',
  'caffeine_mg',
  'water_ml',
  'alcohol_g',
  'added_sugars',
  'glycemic_index',
  'custom_nutrients',
] as const;

/**
 * Rewrites the stored nutrition snapshot of the caller's own meal ingredients
 * (meal_foods) after a food variant changed. Serving size/unit, quantity and
 * unit stay as saved. Other people's meals and all meal plans/templates (which
 * join the live food) are untouched.
 */
export async function updateOwnMealFoodSnapshotsForFood(
  userId: string,
  foodId: string
): Promise<number> {
  const client = await getClient(userId);
  try {
    const assignments = MEAL_SNAPSHOT_NUTRIENT_COLUMNS.map(
      (column) => `${column} = fv.${column}`
    ).join(',\n          ');
    const result = await client.query(
      `UPDATE meal_foods mf
          SET ${assignments}
         FROM meals m, food_variants fv
        WHERE mf.meal_id = m.id
          AND m.user_id = $1
          AND mf.food_id = $2
          AND mf.item_type = 'food'
          AND fv.food_id = mf.food_id
          AND (
            fv.id = mf.variant_id
            OR (mf.variant_id IS NULL AND fv.is_default = TRUE)
          )`,
      [userId, foodId]
    );
    return result.rowCount ?? 0;
  } finally {
    client.release();
  }
}

export default {
  getOwnedFoodsForSync,
  createFoodSourceSyncJob,
  getActiveFoodSourceSyncJob,
  getFoodSourceSyncJob,
  requestCancelFoodSourceSyncJob,
  sweepFoodSourceSyncJobs,
  claimNextFoodSourceSyncJob,
  getFoodSourceSyncJobForWorker,
  claimNextFoodSourceSyncItem,
  deferFoodSourceSyncItem,
  completeFoodSourceSyncItem,
  refreshFoodSourceSyncJobProgress,
  failFoodSourceSyncJob,
  updateOwnMealFoodSnapshotsForFood,
};
