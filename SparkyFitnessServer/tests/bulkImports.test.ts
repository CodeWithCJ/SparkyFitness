import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db/poolManager.js', () => ({
  getSystemClient: vi.fn(),
}));

import { getSystemClient } from '../db/poolManager.js';
import {
  bulkImportLockKey,
  failAbandonedBulkImports,
  readBulkImport,
} from '../services/bulkImports.js';

describe('bulkImports', () => {
  const mockQuery = vi.fn();
  const mockClient = { query: mockQuery, release: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getSystemClient).mockResolvedValue(
      mockClient as unknown as import('pg').PoolClient
    );
    mockQuery.mockResolvedValue({ rows: [] });
  });

  it('builds the per-user lock key by default and the scoped key with a lockScope', () => {
    expect(bulkImportLockKey('bls', 'user-1')).toBe('bulk-import:bls:user-1');
    expect(bulkImportLockKey('bls', 'user-1', 'shared-catalog')).toBe(
      'bulk-import:bls:shared-catalog'
    );
  });

  it('reads the caller’s own row without a lockScope', async () => {
    await readBulkImport('cnf', 'user-1');

    const [sql, params] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('WHERE user_id = $1 AND kind = $2');
    expect(params).toEqual(['user-1', 'cnf', 'bulk-import:cnf:user-1']);
  });

  it('reads the latest row of the kind regardless of user with a lockScope', async () => {
    await readBulkImport('bls', 'user-2', { lockScope: 'shared-catalog' });

    const [sql, params] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('WHERE kind = $1 ORDER BY updated_at DESC LIMIT 1');
    expect(sql).not.toContain('WHERE user_id = $1');
    // The pg_locks cross-check keeps using the scoped key.
    expect(sql).toContain('hashtextextended($2, 0)');
    expect(params).toEqual(['bls', 'bulk-import:bls:shared-catalog']);
  });

  it('reads a running import whose lock is held as running', async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          status: { isRunning: true, status: 'running', processed: 40 },
          held: true,
        },
      ],
    });

    const result = await readBulkImport('bls', 'user-2', {
      lockScope: 'shared-catalog',
    });
    expect(result).toMatchObject({ isRunning: true, status: 'running' });
  });

  it('reads a running import whose lock is not held as failed', async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          status: { isRunning: true, status: 'running', processed: 10 },
          held: false,
        },
      ],
    });

    const result = await readBulkImport('bls', 'user-2', {
      lockScope: 'shared-catalog',
    });
    expect(result).toMatchObject({
      isRunning: false,
      status: 'failed',
      processed: 10,
    });
  });

  it('reports the held lock apart from the status for a scoped import only', async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          status: { isRunning: false, status: 'completed', processed: 40 },
          held: true,
        },
      ],
    });
    // Cleanup still holds the lock after the final status was saved.
    expect(
      await readBulkImport('bls', 'user-2', { lockScope: 'shared-catalog' })
    ).toMatchObject({ status: 'completed', lockHeld: true });
    // An unscoped read keeps its old shape.
    expect(await readBulkImport('cnf', 'user-2')).not.toHaveProperty(
      'lockHeld'
    );
  });

  it('marks only imports recorded as running as interrupted', async () => {
    await failAbandonedBulkImports(
      mockClient as unknown as import('pg').PoolClient,
      'bls'
    );
    const [sql, params] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('UPDATE system.bulk_imports');
    expect(sql).toContain("status->>'isRunning' = 'true'");
    expect(sql).toContain('WHERE kind = $1');
    expect(params[0]).toBe('bls');
    expect(String(params[1])).toMatch(/stopped before it finished/);
    // The scoped read picks the latest import by updated_at: repairing an old
    // crashed record must not make it look newer than a completed import.
    expect(sql).not.toContain('updated_at');
  });
});
