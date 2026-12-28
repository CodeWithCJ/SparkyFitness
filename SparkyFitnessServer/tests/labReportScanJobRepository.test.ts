import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
const release = vi.fn();
vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(async () => ({ query, release })),
  getSystemClient: vi.fn(),
}));

import {
  createJobIfRoom,
  readJob,
} from '../models/labReportScanJobRepository.js';

const sqlOf = (call: unknown[]) => String(call[0]);

describe('createJobIfRoom', () => {
  beforeEach(() => {
    query.mockReset();
    release.mockReset();
  });

  it('counts and inserts in one transaction under a per-person lock', async () => {
    query
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({}) // lock
      .mockResolvedValueOnce({ rows: [{ n: 1 }] }) // count
      .mockResolvedValueOnce({ rows: [{ id: 'job-1' }] }) // insert
      .mockResolvedValueOnce({}); // COMMIT

    await expect(createJobIfRoom('u1', 3)).resolves.toBe('job-1');

    const sql = query.mock.calls.map(sqlOf);
    expect(sql[0]).toBe('BEGIN');
    expect(sql[1]).toContain('pg_advisory_xact_lock');
    expect(sql[2]).toContain("status = 'running'");
    // Every running row counts, whatever its expiry.
    expect(sql[2]).not.toContain('expires_at');
    expect(sql[4]).toBe('COMMIT');
    expect(release).toHaveBeenCalled();
  });

  it('refuses, and inserts nothing, once the person has the maximum running', async () => {
    query
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [{ n: 3 }] })
      .mockResolvedValueOnce({}); // ROLLBACK

    await expect(createJobIfRoom('u1', 3)).resolves.toBeNull();

    const sql = query.mock.calls.map(sqlOf);
    expect(sql.some((q) => q.includes('INSERT'))).toBe(false);
    expect(sql).toContain('ROLLBACK');
  });

  it('rolls back and rethrows when the insert fails', async () => {
    query
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({});

    await expect(createJobIfRoom('u1', 3)).rejects.toThrow('boom');
    expect(query.mock.calls.map(sqlOf)).toContain('ROLLBACK');
    expect(release).toHaveBeenCalled();
  });
});

describe('readJob', () => {
  beforeEach(() => {
    query.mockReset();
    release.mockReset();
  });

  it('hands over a finished job and keeps it readable only briefly', async () => {
    const report = { lab_name: 'Lab', collected_on: null, results: [] };
    query.mockResolvedValueOnce({ rows: [{ status: 'done', result: report }] });

    await expect(readJob('u1', 'job-1')).resolves.toEqual({
      status: 'done',
      report,
    });

    const sql = sqlOf(query.mock.calls[0]!);
    expect(sql).toContain('UPDATE lab_report_scan_jobs');
    expect(sql).toContain('LEAST(expires_at');
    expect(sql).toContain("status <> 'running'");
    expect(query.mock.calls[0]![1]).toEqual(['job-1', 'u1', 120]);
    expect(sql).not.toContain('DELETE');
    expect(release).toHaveBeenCalled();
  });

  it('hands over the same finished job again on a repeat read', async () => {
    const failed = { status: 'failed', http_status: 504, error: 'Timed out' };
    query
      .mockResolvedValueOnce({ rows: [failed] })
      .mockResolvedValueOnce({ rows: [failed] });

    const expected = { status: 'failed', http_status: 504, error: 'Timed out' };
    await expect(readJob('u1', 'job-1')).resolves.toEqual(expected);
    await expect(readJob('u1', 'job-1')).resolves.toEqual(expected);
  });

  it('reports a running job without writing to it', async () => {
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ live: true }] });

    await expect(readJob('u1', 'job-1')).resolves.toEqual({
      status: 'running',
    });
    expect(query).toHaveBeenCalledTimes(2);
    expect(sqlOf(query.mock.calls[1]!)).toMatch(/^\s*SELECT/);
  });

  it('removes an expired job and reports it as unknown', async () => {
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ live: false }] })
      .mockResolvedValueOnce({});

    await expect(readJob('u1', 'job-1')).resolves.toBeNull();
    const sql = sqlOf(query.mock.calls[2]!);
    expect(sql).toContain('DELETE FROM lab_report_scan_jobs');
    expect(sql).toContain('expires_at <= now()');
  });

  it('reports an unknown job as null', async () => {
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(readJob('u1', 'job-1')).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
  });
});
