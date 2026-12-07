import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
const release = vi.fn();
vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(async () => ({ query, release })),
  getSystemClient: vi.fn(),
}));

import { createJobIfRoom } from '../models/labReportScanJobRepository.js';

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
