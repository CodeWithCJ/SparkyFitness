import { vi, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { buildDevTools } from '../ai/tools/devTools.js';
import { getClient, getSystemClient, getPoolStats } from '../db/poolManager.js';
import { resolveIsAdmin } from '../utils/adminCheck.js';
import { isDevToolsEnabled } from '../models/globalSettingsRepository.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
  getPoolStats: vi.fn(() => ({
    totalCount: 1,
    idleCount: 1,
    waitingCount: 0,
  })),
}));
vi.mock('../utils/adminCheck', () => ({
  resolveIsAdmin: vi.fn(),
}));
vi.mock('../models/globalSettingsRepository', () => ({
  isDevToolsEnabled: vi.fn(),
}));
vi.mock('../config/logging', () => ({ log: vi.fn() }));

const TEST_USER = 'admin-user-1';
// Registry handlers read only rawArgs; a stub satisfies the execute() signature.
const EXEC_STUB = { toolCallId: 'test', messages: [] } as never;

interface QueryCall {
  text?: string;
  values?: unknown[];
  queryMode?: string;
}

function queryText(call: unknown): string {
  if (typeof call === 'string') return call;
  if (call && typeof call === 'object' && 'text' in call) {
    return String((call as QueryCall).text ?? '');
  }
  return '';
}

describe('dev tools least privilege', () => {
  let query: ReturnType<typeof vi.fn>;
  let release: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv('DEV_TOOLS_ENABLED', 'false');
    vi.mocked(isDevToolsEnabled).mockResolvedValue(true);
    vi.mocked(resolveIsAdmin).mockResolvedValue(true);
    vi.mocked(getPoolStats).mockReturnValue({
      totalCount: 1,
      idleCount: 1,
      waitingCount: 0,
    } as never);
    query = vi.fn().mockResolvedValue({ rows: [] });
    release = vi.fn();
    vi.mocked(getClient).mockResolvedValue({ query, release } as never);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('runs read-only SQL on the app role with the caller RLS context', async () => {
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 1 }] })
      .mockResolvedValueOnce({ rows: [] });

    const tools = buildDevTools(TEST_USER);
    const out = await tools.sparky_execute_read_only_sql.execute!(
      { query: 'SELECT id FROM food_entries' },
      EXEC_STUB
    );

    expect(out).toContain('Execute Read-Only SQL');
    expect(getClient).toHaveBeenCalledWith(TEST_USER);
    expect(getSystemClient).not.toHaveBeenCalled();

    const texts = query.mock.calls.map((args) => queryText(args[0]));
    expect(texts[0]).toBe('BEGIN READ ONLY');
    expect(texts[1]).toContain('SET LOCAL statement_timeout');
    expect(texts[3]).toBe('ROLLBACK');
    const sqlCall = query.mock.calls[2][0] as QueryCall;
    expect(sqlCall.text).toBe('SELECT id FROM food_entries');
    expect(sqlCall.queryMode).toBe('extended');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('runs sparky_query_table on the app role', async () => {
    const tools = buildDevTools(TEST_USER);
    const out = await tools.sparky_query_table.execute!(
      { table: 'food_entries', select: '*', limit: 5 },
      EXEC_STUB
    );

    expect(out).toContain('Query Table: food_entries');
    expect(getClient).toHaveBeenCalledWith(TEST_USER);
    expect(getSystemClient).not.toHaveBeenCalled();
  });

  it('runs sparky_inspect_schema on the app role', async () => {
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            column_name: 'id',
            data_type: 'uuid',
            is_nullable: 'NO',
            column_default: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });

    const tools = buildDevTools(TEST_USER);
    const out = await tools.sparky_inspect_schema.execute!(
      { table: 'foods' },
      EXEC_STUB
    );

    expect(out).toContain('Schema: foods');
    expect(getClient).toHaveBeenCalledWith(TEST_USER);
    expect(getSystemClient).not.toHaveBeenCalled();
  });

  it('rolls back and releases when the SQL fails', async () => {
    query.mockImplementation(async (arg: unknown) => {
      if (typeof arg === 'object' && arg !== null && 'text' in arg) {
        throw new Error('boom');
      }
      return { rows: [] };
    });

    const tools = buildDevTools(TEST_USER);
    const out = await tools.sparky_execute_read_only_sql.execute!(
      { query: 'SELECT 1' },
      EXEC_STUB
    );

    expect(out).toContain('DB_ERROR');
    const texts = query.mock.calls.map((args) => queryText(args[0]));
    expect(texts).toContain('ROLLBACK');
    expect(texts.indexOf('ROLLBACK')).toBeGreaterThan(0);
    expect(release).toHaveBeenCalledTimes(1);
    expect(getSystemClient).not.toHaveBeenCalled();
  });

  it('refuses when dev tools are disabled and takes no client', async () => {
    vi.mocked(isDevToolsEnabled).mockResolvedValue(false);

    const tools = buildDevTools(TEST_USER);
    const out = await tools.sparky_execute_read_only_sql.execute!(
      { query: 'SELECT 1' },
      EXEC_STUB
    );

    expect(out).toContain('Dev tools are disabled');
    expect(getClient).not.toHaveBeenCalled();
    expect(getSystemClient).not.toHaveBeenCalled();
  });

  it('refuses a non-admin caller and takes no client', async () => {
    vi.mocked(resolveIsAdmin).mockResolvedValue(false);

    const tools = buildDevTools(TEST_USER);
    const out = await tools.sparky_query_table.execute!(
      { table: 'foods', select: '*', limit: 20 },
      EXEC_STUB
    );

    expect(out).toContain('Admin access required');
    expect(getClient).not.toHaveBeenCalled();
    expect(getSystemClient).not.toHaveBeenCalled();
  });

  it('still refuses a query that is not SELECT or WITH', async () => {
    const tools = buildDevTools(TEST_USER);
    const out = await tools.sparky_execute_read_only_sql.execute!(
      { query: 'DELETE FROM foods' },
      EXEC_STUB
    );

    expect(out).toContain('read-only SELECT or WITH');
    expect(getClient).not.toHaveBeenCalled();
  });
});
