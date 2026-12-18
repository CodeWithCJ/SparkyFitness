import { getClient, getSystemClient } from '../db/poolManager.js';
import type { LabReportScanJobStatus } from '@workspace/shared';

/** The most scans one person may have running at once. */
export const MAX_RUNNING_SCAN_JOBS = 3;

/** How long a finished job stays readable after its first read. */
const READ_GRACE_SECONDS = 120;

/**
 * Starts a job for `ownerId` unless they already have `max` running; null then.
 * The count and the insert are one transaction under a per-person lock, so a
 * burst of requests cannot all pass the check, and every row still marked
 * running counts, whatever its expiry, until it finishes or is swept.
 * `ownerId` is the signed-in account: the owner-only policy checks it, and a
 * family member's scan is held under whoever asked for it.
 */
export async function createJobIfRoom(
  ownerId: string,
  max: number
): Promise<string | null> {
  const client = await getClient(ownerId);
  try {
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
      [`lab_scan_jobs:${ownerId}`]
    );
    const running = await client.query(
      `SELECT COUNT(*)::int AS n FROM lab_report_scan_jobs
        WHERE user_id = $1 AND status = 'running'`,
      [ownerId]
    );
    if ((running.rows[0].n as number) >= max) {
      await client.query('ROLLBACK');
      return null;
    }
    const inserted = await client.query(
      'INSERT INTO lab_report_scan_jobs (user_id) VALUES ($1) RETURNING id',
      [ownerId]
    );
    await client.query('COMMIT');
    return inserted.rows[0].id as string;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function finishJob(
  userId: string,
  jobId: string,
  outcome:
    | { status: 'done'; report: unknown }
    | { status: 'failed'; httpStatus: number; error: string }
): Promise<void> {
  const client = await getClient(userId);
  try {
    await client.query(
      `UPDATE lab_report_scan_jobs
          SET status = $3, result = $4, http_status = $5, error = $6
        WHERE id = $1 AND user_id = $2 AND status = 'running'`,
      [
        jobId,
        userId,
        outcome.status,
        outcome.status === 'done' ? JSON.stringify(outcome.report) : null,
        outcome.status === 'failed' ? outcome.httpStatus : null,
        outcome.status === 'failed' ? outcome.error : null,
      ]
    );
  } finally {
    client.release();
  }
}

/**
 * The job's state for its owner, or null for an unknown id or someone else's
 * (RLS hides it, so both look the same). The report is medical data, so the
 * first read of a finished job cuts its life to `READ_GRACE_SECONDS`: a poll
 * whose answer was lost on the way can still collect it, then it expires and
 * is swept.
 */
export async function readJob(
  userId: string,
  jobId: string
): Promise<LabReportScanJobStatus | null> {
  const client = await getClient(userId);
  try {
    const finished = await client.query(
      `UPDATE lab_report_scan_jobs
          SET expires_at = LEAST(expires_at, now() + make_interval(secs => $3))
        WHERE id = $1 AND user_id = $2 AND status <> 'running'
          AND expires_at > now()
        RETURNING status, result, http_status, error`,
      [jobId, userId, READ_GRACE_SECONDS]
    );
    const row = finished.rows[0];
    if (!row) {
      // Running, expired or unknown. A job that finishes between the two
      // queries reads as running and is collected on the next poll.
      const current = await client.query(
        `SELECT expires_at > now() AS live
           FROM lab_report_scan_jobs WHERE id = $1 AND user_id = $2`,
        [jobId, userId]
      );
      const job = current.rows[0];
      if (!job) return null;
      if (job.live) return { status: 'running' };
      await client.query(
        `DELETE FROM lab_report_scan_jobs
          WHERE id = $1 AND user_id = $2 AND expires_at <= now()`,
        [jobId, userId]
      );
      return null;
    }
    if (row.status === 'done') {
      return {
        status: 'done',
        report: row.result as Extract<
          LabReportScanJobStatus,
          { status: 'done' }
        >['report'],
      };
    }
    return {
      status: 'failed',
      http_status: (row.http_status as number | null) ?? 500,
      error: (row.error as string | null) ?? 'The scan failed.',
    };
  } finally {
    client.release();
  }
}

/** Removes expired jobs, collected or not. */
export async function deleteExpiredJobs(): Promise<number> {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      'DELETE FROM lab_report_scan_jobs WHERE expires_at <= now()'
    );
    return result.rowCount ?? 0;
  } finally {
    client.release();
  }
}
