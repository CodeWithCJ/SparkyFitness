import type { PoolClient } from 'pg';
import { getClient, getSystemClient } from '../db/poolManager.js';
import {
  GRADED_VARIANT_FIELDS,
  type FoodSourceSyncItemOutcome,
  type FoodSourceSyncItemStatus,
  type FoodSourceSyncJobStatus,
  type FoodSourceSyncOptions,
} from '@workspace/shared';
import { lockServingsThenFood } from './providerGradeInvalidation.js';
import {
  REFRESH_SCALABLE_FIELDS,
  getVariantRefreshRatio,
  scaleVariantNutrients,
  toPositiveNumber,
} from '../utils/foodVariantRefresh.js';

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
  cancel_requested: boolean;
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
  claim_token: string | null;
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
  id, user_id, status, cancel_requested, options,
  total_items, processed_items, updated_items, unchanged_items,
  skipped_items, failed_items, error,
  created_at, started_at, finished_at, updated_at
`;

const ITEM_COLUMNS = `
  id, job_id, user_id, food_id, food_name, provider_type,
  status, outcome, reason, detail, attempts, diary_entries_updated,
  locked_at, claim_token, processed_at, created_at, updated_at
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
  return {
    ...row,
    cancel_requested: Boolean(row.cancel_requested),
    options: normalizeOptions(row.options),
  };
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
    return await loadJobWithItems(client, id);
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
    return await loadJobWithItems(client, jobId);
  } finally {
    client.release();
  }
}

/**
 * Requests cancellation of a queued or running job for its owner. Pending
 * items stop immediately; items already processing are allowed to finish so
 * the food updates they are writing cannot land after the job reports a
 * terminal state. The job becomes `cancelled` once no pending or processing
 * items remain. A finished job is returned unchanged (idempotent cancel).
 */
export async function requestCancelFoodSourceSyncJob(
  userId: string,
  jobId: string
): Promise<FoodSourceSyncJobWithItems | null> {
  const client = await getClient(userId);
  let changed: boolean;
  try {
    await client.query('BEGIN');
    const cancelled = await client.query(
      `UPDATE food_source_sync_jobs
          SET cancel_requested = TRUE, updated_at = now()
        WHERE id = $1 AND user_id = $2 AND status IN ('queued', 'running')
        RETURNING id`,
      [jobId, userId]
    );
    changed = (cancelled.rowCount ?? 0) > 0;
    if (changed) {
      await client.query(
        `UPDATE food_source_sync_job_items
            SET status = 'cancelled', locked_at = NULL, claim_token = NULL,
                updated_at = now()
          WHERE job_id = $1 AND user_id = $2 AND status = 'pending'`,
        [jobId, userId]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (changed) {
    await refreshFoodSourceSyncJobProgress(jobId);
  }
  const reader = await getClient(userId);
  try {
    return await loadJobWithItems(reader, jobId);
  } finally {
    reader.release();
  }
}

/**
 * Worker sweep: returns abandoned processing claims to the queue (or fails them
 * after too many attempts), finishes jobs whose work is exhausted, and deletes
 * finished jobs past retention. Claims belonging to a job that was asked to
 * cancel become cancelled items instead of being retried.
 */
export async function sweepFoodSourceSyncJobs(): Promise<{
  resetItems: number;
  failedItems: number;
  removedJobs: number;
}> {
  const client = await getSystemClient();
  try {
    // Any pending item left on a cancel-requested job stops now.
    await client.query(
      `UPDATE food_source_sync_job_items i
          SET status = 'cancelled', locked_at = NULL, claim_token = NULL,
              updated_at = now()
         FROM food_source_sync_jobs j
        WHERE i.job_id = j.id
          AND j.cancel_requested = TRUE
          AND j.status IN ('queued', 'running')
          AND i.status = 'pending'`
    );
    const failed = await client.query(
      `UPDATE food_source_sync_job_items i
          SET status = CASE WHEN j.cancel_requested THEN 'cancelled' ELSE 'done' END,
              outcome = CASE WHEN j.cancel_requested THEN NULL ELSE 'failed' END,
              reason = CASE WHEN j.cancel_requested THEN NULL ELSE 'worker_timeout' END,
              detail = NULL, locked_at = NULL, claim_token = NULL,
              processed_at = now(), updated_at = now()
         FROM food_source_sync_jobs j
        WHERE i.job_id = j.id
          AND j.status IN ('queued', 'running')
          AND i.status = 'processing'
          AND i.locked_at < now() - make_interval(mins => $1)
          AND i.attempts >= $2
        RETURNING i.status`,
      [FOOD_SOURCE_SYNC_STALE_CLAIM_MINUTES, FOOD_SOURCE_SYNC_MAX_ATTEMPTS]
    );
    const reset = await client.query(
      `UPDATE food_source_sync_job_items i
          SET status = CASE WHEN j.cancel_requested THEN 'cancelled' ELSE 'pending' END,
              locked_at = NULL, claim_token = NULL,
              processed_at = CASE WHEN j.cancel_requested THEN now() ELSE i.processed_at END,
              updated_at = now()
         FROM food_source_sync_jobs j
        WHERE i.job_id = j.id
          AND j.status IN ('queued', 'running')
          AND i.status = 'processing'
          AND i.locked_at < now() - make_interval(mins => $1)
          AND i.attempts < $2
        RETURNING i.status`,
      [FOOD_SOURCE_SYNC_STALE_CLAIM_MINUTES, FOOD_SOURCE_SYNC_MAX_ATTEMPTS]
    );
    // A job whose only remaining work was the failed/cancelled stale claims can
    // now finish; recompute its counters from the final item states.
    await client.query(
      `UPDATE food_source_sync_jobs j
          SET processed_items = (
                SELECT COUNT(*)::int FROM food_source_sync_job_items i
                 WHERE i.job_id = j.id AND i.status = 'done'
              ),
              updated_items = (
                SELECT COUNT(*)::int FROM food_source_sync_job_items i
                 WHERE i.job_id = j.id AND i.outcome = 'updated'
              ),
              unchanged_items = (
                SELECT COUNT(*)::int FROM food_source_sync_job_items i
                 WHERE i.job_id = j.id AND i.outcome = 'unchanged'
              ),
              skipped_items = (
                SELECT COUNT(*)::int FROM food_source_sync_job_items i
                 WHERE i.job_id = j.id AND i.outcome = 'skipped'
              ),
              failed_items = (
                SELECT COUNT(*)::int FROM food_source_sync_job_items i
                 WHERE i.job_id = j.id AND i.outcome = 'failed'
              ),
              status = CASE WHEN j.cancel_requested THEN 'cancelled' ELSE 'done' END,
              finished_at = COALESCE(j.finished_at, now()),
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
    const failedRows = failed.rows as Array<{ status: string }>;
    const resetRows = reset.rows as Array<{ status: string }>;
    return {
      failedItems: failedRows.filter((row) => row.status === 'done').length,
      resetItems: resetRows.filter((row) => row.status === 'pending').length,
      removedJobs: removed.rowCount ?? 0,
    };
  } finally {
    client.release();
  }
}

/**
 * Claims the least recently updated queued/running job that still has pending
 * items and marks it running. Progress refreshes bump updated_at, so a job
 * deferred by provider backpressure moves behind other jobs. Safe to call from
 * every instance: the row lock is skipped while another worker claims it.
 */
export async function claimNextFoodSourceSyncJob(
  options: {
    excludeJobIds?: string[];
  } = {}
): Promise<string | null> {
  const client = await getSystemClient();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT j.id, j.status
         FROM food_source_sync_jobs j
        WHERE j.status IN ('queued', 'running')
          AND j.cancel_requested = FALSE
          AND NOT (j.id = ANY($1::uuid[]))
          AND EXISTS (
            SELECT 1 FROM food_source_sync_job_items i
             WHERE i.job_id = j.id AND i.status = 'pending'
          )
        ORDER BY j.updated_at ASC, j.created_at ASC
        LIMIT 1
        FOR UPDATE OF j SKIP LOCKED`,
      [options.excludeJobIds ?? []]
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
              locked_at = now(), claim_token = gen_random_uuid(),
              updated_at = now()
        WHERE id = (
          SELECT id FROM food_source_sync_job_items
           WHERE job_id = $1 AND status = 'pending'
             AND EXISTS (
               SELECT 1 FROM food_source_sync_jobs j
                WHERE j.id = $1
                  AND j.status IN ('queued', 'running')
                  AND j.cancel_requested = FALSE
             )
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

/**
 * True while this exact claim still holds the item inside a transaction.
 * A stale-claim sweep resets the item and the next claim gets a new token, so
 * the previous worker can no longer apply or acknowledge the work.
 */
export async function isFoodSourceSyncItemClaimCurrent(
  client: PoolClient,
  item: Pick<FoodSourceSyncJobItemRow, 'id' | 'job_id' | 'claim_token'>
): Promise<boolean> {
  if (!item.claim_token) return false;
  const result = await client.query(
    `SELECT 1
       FROM food_source_sync_job_items i
      WHERE i.id = $1 AND i.job_id = $2
        AND i.status = 'processing'
        AND i.claim_token = $3::uuid
        AND i.locked_at IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM food_source_sync_jobs j
           WHERE j.id = i.job_id AND j.status IN ('queued', 'running')
        )
      FOR UPDATE OF i`,
    [item.id, item.job_id, item.claim_token]
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Puts a claimed item back in the queue without counting the attempt, unless
 * its job was cancelled or asked to cancel, in which case it becomes cancelled.
 */
export async function deferFoodSourceSyncItem(
  itemId: string,
  claimToken: string | null
): Promise<void> {
  const client = await getSystemClient();
  try {
    await client.query(
      `UPDATE food_source_sync_job_items i
          SET status = CASE
                WHEN j.cancel_requested OR j.status NOT IN ('queued', 'running')
                THEN 'cancelled' ELSE 'pending' END,
              attempts = CASE
                WHEN j.cancel_requested OR j.status NOT IN ('queued', 'running')
                THEN i.attempts ELSE GREATEST(i.attempts - 1, 0) END,
              locked_at = NULL, claim_token = NULL,
              processed_at = CASE
                WHEN j.cancel_requested OR j.status NOT IN ('queued', 'running')
                THEN now() ELSE i.processed_at END,
              updated_at = now()
         FROM food_source_sync_jobs j
        WHERE i.id = $1 AND i.job_id = j.id AND i.status = 'processing'
          AND i.claim_token = $2::uuid`,
      [itemId, claimToken]
    );
  } finally {
    client.release();
  }
}

export async function completeFoodSourceSyncItem(
  itemId: string,
  claimToken: string | null,
  outcome: FoodSourceSyncItemOutcome,
  reason: string | null,
  detail: unknown | null,
  diaryEntriesUpdated: number
): Promise<void> {
  const client = await getSystemClient();
  try {
    await client.query(
      `UPDATE food_source_sync_job_items
          SET status = 'done', outcome = $3, reason = $4, detail = $5::jsonb,
              diary_entries_updated = $6, locked_at = NULL, claim_token = NULL,
              processed_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'processing' AND claim_token = $2::uuid`,
      [
        itemId,
        claimToken,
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
                WHEN j.status IN ('cancelled', 'failed') THEN j.status
                WHEN j.cancel_requested AND s.pending_count = 0
                  AND s.processing_count = 0 THEN 'cancelled'
                WHEN s.pending_count = 0 AND s.processing_count = 0 THEN 'done'
                ELSE j.status
              END,
              finished_at = CASE
                WHEN j.status IN ('cancelled', 'failed') THEN j.finished_at
                WHEN s.pending_count = 0 AND s.processing_count = 0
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
          SET status = 'cancelled', locked_at = NULL, claim_token = NULL,
              updated_at = now()
        WHERE job_id = $1 AND status IN ('pending', 'processing')`,
      [jobId]
    );
    await client.query(
      `UPDATE food_source_sync_jobs j
          SET processed_items = (SELECT COUNT(*)::int FROM food_source_sync_job_items i WHERE i.job_id = j.id AND i.status = 'done'),
              updated_items = (SELECT COUNT(*)::int FROM food_source_sync_job_items i WHERE i.job_id = j.id AND i.outcome = 'updated'),
              unchanged_items = (SELECT COUNT(*)::int FROM food_source_sync_job_items i WHERE i.job_id = j.id AND i.outcome = 'unchanged'),
              skipped_items = (SELECT COUNT(*)::int FROM food_source_sync_job_items i WHERE i.job_id = j.id AND i.outcome = 'skipped'),
              failed_items = (SELECT COUNT(*)::int FROM food_source_sync_job_items i WHERE i.job_id = j.id AND i.outcome = 'failed')
        WHERE j.id = $1`,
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

export interface FoodSourceSyncVariantUpdate {
  id: string;
  fields: Record<string, unknown>;
}

export interface FoodSourceSyncVariantInsert {
  serving_size: number;
  serving_unit: string;
  fields: Record<string, unknown>;
}

export interface ApplyFoodSourceSyncPlanParams {
  foodId: string;
  defaultVariantId: string;
  foodUpdates: Record<string, unknown>;
  variantUpdates: FoodSourceSyncVariantUpdate[];
  /** Provider servings the food did not have; added as non-default servings. */
  variantInserts?: FoodSourceSyncVariantInsert[];
  providerGrade?: string | null;
}

// A sync never renames a food, so name and brand are not writable here.
const SYNC_FOOD_COLUMNS: Record<string, { column: string; json?: boolean }> = {
  nutri_score_category: { column: 'nutri_score_category' },
  fruit_veg_legume_percent: { column: 'fruit_veg_legume_percent' },
  provider_nutriscore_grade: { column: 'provider_nutriscore_grade' },
  images: { column: 'images', json: true },
};

const SYNC_VARIANT_COLUMNS = new Set<string>([
  ...REFRESH_SCALABLE_FIELDS,
  'abv_percent',
  'custom_nutrients',
]);

const GRADED_FIELD_SET = new Set<string>(GRADED_VARIANT_FIELDS);

/**
 * Runs `work` inside a transaction after locking the food's servings in id
 * order and then the food row itself (the same order as a serving edit). The
 * food and variants handed to `work` are reloaded under those locks, so a
 * provider fetch that raced an edit still plans and writes against the latest
 * serving basis and photos. Returns `{ found: false }` when the caller no
 * longer owns the food.
 */
export async function withLockedFoodForSync<T>(
  userId: string,
  foodId: string,
  work: (context: {
    client: PoolClient;
    food: Record<string, unknown>;
    variants: Record<string, unknown>[];
  }) => Promise<T>
): Promise<{ found: true; result: T } | { found: false }> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // Serialize with custom-nutrient renames/deletes: they update the
    // definition row first, then clean food_variants. Lock the owner's
    // definitions before the variant rows so the rename cleanup sees any
    // matched value this sync writes, and every writer locks in one order.
    await client.query(
      'SELECT 1 FROM user_custom_nutrients WHERE user_id = $1 FOR SHARE',
      [userId]
    );
    await lockServingsThenFood(client, foodId);
    const foodResult = await client.query(
      `SELECT id, user_id, name, brand, images, provider_type,
              provider_external_id, fruit_veg_legume_percent,
              nutri_score_category, provider_nutriscore_grade
         FROM foods
        WHERE id = $1 AND user_id = $2`,
      [foodId, userId]
    );
    const food = foodResult.rows[0] as Record<string, unknown> | undefined;
    if (!food) {
      await client.query('ROLLBACK');
      return { found: false };
    }
    const variantsResult = await client.query(
      'SELECT * FROM food_variants WHERE food_id = $1 ORDER BY id',
      [foodId]
    );
    const result = await work({
      client,
      food,
      variants: variantsResult.rows as Record<string, unknown>[],
    });
    await client.query('COMMIT');
    return { found: true, result };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Applies a planned refresh inside the locked transaction from
 * `withLockedFoodForSync`. Provider-reported grades are written after the
 * variant updates so a default-variant edit's blanking does not lose them;
 * without a reported grade the usual clear-on-change rule still applies.
 */
export async function applyFoodSourceSyncPlanInTransaction(
  client: PoolClient,
  params: ApplyFoodSourceSyncPlanParams
): Promise<void> {
  const { foodId, defaultVariantId, foodUpdates, variantUpdates } = params;
  const foodAssignments: string[] = [];
  const foodValues: unknown[] = [foodId];
  for (const [key, value] of Object.entries(foodUpdates)) {
    const definition = SYNC_FOOD_COLUMNS[key];
    if (!definition || value === undefined) continue;
    foodValues.push(definition.json ? JSON.stringify(value) : value);
    foodAssignments.push(
      `${definition.column} = $${foodValues.length}${definition.json ? '::jsonb' : ''}`
    );
  }
  const categoryOrFvlChanged =
    Object.prototype.hasOwnProperty.call(foodUpdates, 'nutri_score_category') ||
    Object.prototype.hasOwnProperty.call(
      foodUpdates,
      'fruit_veg_legume_percent'
    );
  if (foodAssignments.length > 0) {
    await client.query(
      `UPDATE foods
          SET ${foodAssignments.join(', ')}, updated_at = now()
        WHERE id = $1`,
      foodValues
    );
  }

  let defaultGradedChanged = false;
  for (const update of variantUpdates) {
    const assignments: string[] = [];
    const values: unknown[] = [update.id, foodId];
    for (const [field, value] of Object.entries(update.fields)) {
      if (!SYNC_VARIANT_COLUMNS.has(field) || value === undefined) continue;
      if (field === 'custom_nutrients') {
        values.push(value === null ? null : JSON.stringify(value));
        assignments.push(`custom_nutrients = $${values.length}::jsonb`);
      } else {
        values.push(value);
        assignments.push(`${field} = $${values.length}`);
      }
    }
    if (assignments.length === 0) continue;
    if (
      update.id === defaultVariantId &&
      Object.keys(update.fields).some((field) => GRADED_FIELD_SET.has(field))
    ) {
      defaultGradedChanged = true;
    }
    await client.query(
      `UPDATE food_variants
          SET ${assignments.join(', ')}, updated_at = now()
        WHERE id = $1 AND food_id = $2`,
      values
    );
  }

  for (const insert of params.variantInserts ?? []) {
    const columns = ['food_id', 'serving_size', 'serving_unit'];
    const values: unknown[] = [
      foodId,
      insert.serving_size,
      insert.serving_unit,
    ];
    const placeholders = ['$1', '$2', '$3'];
    for (const [field, value] of Object.entries(insert.fields)) {
      if (!SYNC_VARIANT_COLUMNS.has(field) || value === undefined) continue;
      const isJson = field === 'custom_nutrients';
      columns.push(field);
      values.push(isJson ? JSON.stringify(value) : value);
      placeholders.push(`$${values.length}${isJson ? '::jsonb' : ''}`);
    }
    await client.query(
      `INSERT INTO food_variants (${columns.join(', ')}, is_default, source)
       VALUES (${placeholders.join(', ')}, FALSE, 'imported')`,
      values
    );
  }

  const providerGrade =
    typeof params.providerGrade === 'string' && params.providerGrade.trim()
      ? params.providerGrade.trim()
      : null;
  if (providerGrade) {
    await client.query(
      `UPDATE foods
          SET provider_nutriscore_grade = $2, updated_at = now()
        WHERE id = $1`,
      [foodId, providerGrade]
    );
  } else if (categoryOrFvlChanged || defaultGradedChanged) {
    await client.query(
      `UPDATE foods
          SET provider_nutriscore_grade = NULL, updated_at = now()
        WHERE id = $1 AND provider_nutriscore_grade IS NOT NULL`,
      [foodId]
    );
  }
}

/**
 * The food's and its servings' `updated_at`, read inside the sync's locked
 * transaction, so a later diary update can tell whether the food changed again.
 */
export async function getFoodRevisionInTransaction(
  client: PoolClient,
  foodId: string
): Promise<{
  foodUpdatedAt: string | undefined;
  variantUpdatedAt: Record<string, string>;
}> {
  const result = await client.query(
    `SELECT f.updated_at::text AS food_updated_at,
            v.id AS variant_id,
            v.updated_at::text AS variant_updated_at
       FROM foods f
       LEFT JOIN food_variants v ON v.food_id = f.id
      WHERE f.id = $1`,
    [foodId]
  );
  const rows = result.rows as Array<{
    food_updated_at?: string | null;
    variant_id?: string | null;
    variant_updated_at?: string | null;
  }>;
  const variantUpdatedAt: Record<string, string> = {};
  for (const row of rows) {
    if (row.variant_id && row.variant_updated_at) {
      variantUpdatedAt[String(row.variant_id)] = row.variant_updated_at;
    }
  }
  return {
    foodUpdatedAt: rows[0]?.food_updated_at ?? undefined,
    variantUpdatedAt,
  };
}

export interface MealFoodSnapshotUpdateResult {
  updated: number;
  skippedConversion: number;
}

interface MealFoodSnapshotSourceRow {
  id: string;
  food_id: string;
  variant_ref: string | null;
  variant_id: string;
  variant_updated_at: string;
  saved_size: number | string | null;
  saved_unit: string | null;
  variant_size: number | string | null;
  variant_unit: string | null;
  [column: string]: unknown;
}

/**
 * Rewrites the stored nutrition snapshot of the caller's own meal ingredients
 * (meal_foods) after a food variant changed. Serving size/unit, quantity and
 * unit stay as saved. When an ingredient row saved a serving basis that
 * differs from the variant's current basis, the refreshed nutrients are scaled
 * to that saved serving; if the units cannot be converted the row is left
 * unchanged and counted as skipped. Other people's meals and all meal
 * plans/templates (which join the live food) are untouched.
 */
export async function updateOwnMealFoodSnapshotsForFood(
  userId: string,
  foodId: string
): Promise<MealFoodSnapshotUpdateResult> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // Food merge can repoint a meal ingredient and bump its variant revision
    // while this runs. The guarded UPDATE below re-checks both, so a stale
    // write is skipped without locking the food row (which would deadlock
    // with food deletion, where meal items are deleted before the food row).
    const rows = await client.query(
      `SELECT mf.id,
              mf.food_id,
              mf.variant_id AS variant_ref,
              fv.id AS variant_id,
              fv.updated_at::text AS variant_updated_at,
              mf.serving_size AS saved_size,
              mf.serving_unit AS saved_unit,
              fv.serving_size AS variant_size,
              fv.serving_unit AS variant_unit,
              ${MEAL_SNAPSHOT_NUTRIENT_COLUMNS.map((column) => `fv.${column}`).join(', ')}
         FROM meal_foods mf
         JOIN meals m ON mf.meal_id = m.id
         JOIN LATERAL (
           SELECT candidate.*
             FROM food_variants candidate
            WHERE candidate.food_id = mf.food_id
              AND (
                candidate.id = mf.variant_id
                OR (mf.variant_id IS NULL AND candidate.is_default = TRUE)
              )
            ORDER BY CASE WHEN candidate.id = mf.variant_id THEN 0 ELSE 1 END,
                     candidate.updated_at DESC, candidate.id
            LIMIT 1
         ) fv ON TRUE
        WHERE m.user_id = $1
          AND mf.food_id = $2
          AND mf.item_type = 'food'`,
      [userId, foodId]
    );
    let updated = 0;
    let skippedConversion = 0;
    for (const row of rows.rows as MealFoodSnapshotSourceRow[]) {
      let ratio = 1;
      const variantSize = toPositiveNumber(row.variant_size);
      const variantUnit = row.variant_unit?.trim() ?? '';
      const savedSize = toPositiveNumber(row.saved_size);
      const savedUnit = row.saved_unit?.trim() ?? '';
      // The meal reader fills a missing saved field from the variant
      // (COALESCE), so convert against that same effective basis.
      const savedSizeIsEmpty =
        row.saved_size === null ||
        row.saved_size === undefined ||
        String(row.saved_size).trim() === '';
      const effectiveSavedSize = savedSizeIsEmpty ? variantSize : savedSize;
      const effectiveSavedUnit = savedUnit || variantUnit;
      if (
        effectiveSavedSize === null ||
        !effectiveSavedUnit ||
        variantSize === null ||
        !variantUnit
      ) {
        skippedConversion += 1;
        continue;
      }
      if (!(
        effectiveSavedSize === variantSize && effectiveSavedUnit === variantUnit
      )) {
        const converted = getVariantRefreshRatio(
          { serving_size: variantSize, serving_unit: variantUnit },
          { serving_size: effectiveSavedSize, serving_unit: effectiveSavedUnit }
        );
        if (!converted) {
          skippedConversion += 1;
          continue;
        }
        ratio = converted.ratio;
      }
      const nextValues: Record<string, unknown> = {};
      if (ratio === 1) {
        for (const column of MEAL_SNAPSHOT_NUTRIENT_COLUMNS) {
          nextValues[column] = row[column] ?? null;
        }
      } else {
        const scaled = scaleVariantNutrients(
          row as Parameters<typeof scaleVariantNutrients>[0],
          ratio
        ) as Record<string, unknown>;
        for (const column of MEAL_SNAPSHOT_NUTRIENT_COLUMNS) {
          if (column === 'glycemic_index') {
            nextValues[column] = row[column] ?? null;
          } else if (column === 'custom_nutrients') {
            nextValues[column] =
              scaled.custom_nutrients ?? row.custom_nutrients ?? null;
          } else {
            nextValues[column] = Object.prototype.hasOwnProperty.call(
              scaled,
              column
            )
              ? scaled[column]
              : (row[column] ?? null);
          }
        }
      }
      const values: unknown[] = [
        row.id,
        row.food_id,
        row.variant_ref,
        row.variant_id,
        row.variant_updated_at,
      ];
      const assignments = MEAL_SNAPSHOT_NUTRIENT_COLUMNS.map((column) => {
        const value = nextValues[column];
        if (column === 'custom_nutrients') {
          values.push(
            value === null || value === undefined ? null : JSON.stringify(value)
          );
          return `${column} = $${values.length}::jsonb`;
        }
        values.push(value);
        return `${column} = $${values.length}`;
      });
      // Re-check the food link, pinned variant and variant revision in the
      // write itself so a concurrent merge or edit cannot leave stale values
      // on an ingredient that moved to another food.
      const result = await client.query(
        `UPDATE meal_foods mf
            SET ${assignments.join(', ')}
           FROM food_variants fv
          WHERE mf.id = $1
            AND mf.food_id = $2
            AND mf.variant_id IS NOT DISTINCT FROM $3::uuid
            AND fv.id = $4::uuid
            AND fv.food_id = $2
            AND fv.updated_at::text = $5`,
        values
      );
      updated += result.rowCount ?? 0;
    }
    await client.query('COMMIT');
    return { updated, skippedConversion };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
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
  isFoodSourceSyncItemClaimCurrent,
  deferFoodSourceSyncItem,
  completeFoodSourceSyncItem,
  refreshFoodSourceSyncJobProgress,
  failFoodSourceSyncJob,
  withLockedFoodForSync,
  applyFoodSourceSyncPlanInTransaction,
  getFoodRevisionInTransaction,
  updateOwnMealFoodSnapshotsForFood,
};
