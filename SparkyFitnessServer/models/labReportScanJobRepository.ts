import { getClient, getSystemClient } from '../db/poolManager.js';
import type { LabReportScanJobStatus } from '@workspace/shared';

/** The most scans one person may have running at once. */
export const MAX_RUNNING_SCAN_JOBS = 3;

export async function countRunningJobs(userId: string): Promise<number> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT COUNT(*)::int AS n FROM lab_report_scan_jobs
        WHERE user_id = $1 AND status = 'running' AND expires_at > now()`,
      [userId]
    );
    return result.rows[0].n as number;
  } finally {
    client.release();
  }
}

export async function createJob(userId: string): Promise<string> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'INSERT INTO lab_report_scan_jobs (user_id) VALUES ($1) RETURNING id',
      [userId]
    );
    return result.rows[0].id as string;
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
 * (RLS hides it, so both look the same). A finished job is deleted as it is
 * read: the report is medical data and is handed over once.
 */
export async function readJob(
  userId: string,
  jobId: string
): Promise<LabReportScanJobStatus | null> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT status, result, http_status, error, expires_at
         FROM lab_report_scan_jobs WHERE id = $1 AND user_id = $2`,
      [jobId, userId]
    );
    const row = result.rows[0];
    if (!row) return null;
    if (new Date(row.expires_at as string).getTime() <= Date.now()) {
      await client.query('DELETE FROM lab_report_scan_jobs WHERE id = $1', [
        jobId,
      ]);
      return null;
    }
    if (row.status === 'running') return { status: 'running' };
    await client.query('DELETE FROM lab_report_scan_jobs WHERE id = $1', [
      jobId,
    ]);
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
