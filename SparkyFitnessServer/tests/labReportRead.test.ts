import { expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { getLabReport } from '../models/labReportRepository.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

it('preserves a report read error and discards the client if rollback also fails', async () => {
  const error = new Error('result lookup failed');
  const client = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM lab_results')) throw error;
      if (sql === 'ROLLBACK') throw new Error('rollback failed');
      return { rows: [{ id: 'report' }] };
    }),
    release: vi.fn(),
  };
  vi.mocked(getClient).mockResolvedValueOnce(client);
  await expect(getLabReport('owner', 'report', 'actor')).rejects.toBe(error);
  expect(getClient).toHaveBeenCalledWith('owner', 'actor');
  expect(client.query).toHaveBeenNthCalledWith(
    2,
    'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY'
  );
  expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
  expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
});
