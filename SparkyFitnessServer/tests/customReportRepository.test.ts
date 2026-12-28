import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCustomReport,
  CustomReportLimitError,
  CustomReportNameTakenError,
  updateCustomReport,
} from '../models/customReportRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const body = {
  name: 'Mine',
  config: {
    version: 1,
    bucket: 'week',
    series: [],
  },
} as never;

const row = {
  id: 'r1',
  user_id: 'u1',
  name: 'Mine',
  config: {},
  created_at: new Date('2026-12-01T00:00:00Z'),
  updated_at: new Date('2026-12-01T00:00:00Z'),
};

function arrangeClient(insert: () => Promise<{ rows: unknown[] }>) {
  const statements: string[] = [];
  const client = {
    query: vi.fn(async (sql: string) => {
      statements.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
      if (sql.includes('INSERT INTO custom_reports')) return insert();
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  vi.mocked(getClient).mockResolvedValue(client as never);
  return { client, statements };
}

beforeEach(() => vi.clearAllMocks());

describe('createCustomReport', () => {
  it("takes the person's lock inside a transaction before counting, so concurrent creates cannot pass the limit", async () => {
    const { statements, client } = arrangeClient(async () => ({ rows: [row] }));
    const saved = await createCustomReport('u1', body);
    expect(saved.id).toBe('r1');
    expect(statements[0]).toBe('BEGIN');
    expect(statements[1]).toContain('pg_advisory_xact_lock');
    expect(statements[2]).toBe('INSERT INTO custom_reports');
    expect(statements.at(-1)).toBe('COMMIT');
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('pg_advisory_xact_lock'),
      ['custom_reports:u1']
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back and reports the limit when the person already has the most', async () => {
    const { statements, client } = arrangeClient(async () => ({ rows: [] }));
    await expect(createCustomReport('u1', body)).rejects.toBeInstanceOf(
      CustomReportLimitError
    );
    expect(statements).toContain('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back and reports a name already taken', async () => {
    const { statements } = arrangeClient(async () => {
      throw Object.assign(new Error('duplicate'), {
        code: '23505',
        constraint: 'idx_custom_reports_user_name',
      });
    });
    await expect(createCustomReport('u1', body)).rejects.toBeInstanceOf(
      CustomReportNameTakenError
    );
    expect(statements).toContain('ROLLBACK');
  });
});

describe('updateCustomReport', () => {
  it('keeps the stored medication markers when an update leaves them out', async () => {
    const { client } = arrangeClient(async () => ({ rows: [] }));
    await updateCustomReport('u1', 'r1', body);
    const sql = client.query.mock.calls
      .map(([text]) => text)
      .find((text) => text.includes('UPDATE custom_reports'));
    expect(sql).toContain("$4::jsonb ? 'medicationIds'");
    expect(sql).toContain("config->'medicationIds'");
  });
});
