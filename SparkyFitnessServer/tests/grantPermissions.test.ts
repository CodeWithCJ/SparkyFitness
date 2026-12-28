import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { grantPermissions } from '../db/grantPermissions.js';

vi.mock('../db/poolManager.js', () => ({ getSystemClient: vi.fn() }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

// What has_function_privilege(..., 'EXECUTE WITH GRANT OPTION') leaves per
// schema: on a shared cluster, pg_stat_statements_reset() owned by postgres
// and the other pg_stat_statements functions are not grantable by the
// database owner, so they are not listed (#3824).
const grantable: Record<string, string[]> = {
  public: ['set_updated_at()'],
  auth: ['auth.uid()'],
};

/** `catalogTables`: the food catalog tables to_regclass reports as existing. */
function makeClient(catalogTables: string[] = []) {
  const query = vi.fn(
    async (
      sql: string,
      params?: string[]
    ): Promise<{ rows: Record<string, string>[] }> => {
      if (sql.includes('FROM pg_proc')) {
        return { rows: grantable[params![0]].map((fn) => ({ fn })) };
      }
      if (sql.includes('to_regclass')) {
        return { rows: catalogTables.map((name) => ({ name })) };
      }
      return { rows: [] };
    }
  );
  return { query, release: vi.fn() };
}

beforeEach(() => {
  vi.stubEnv('SPARKY_FITNESS_APP_DB_USER', 'test_app');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('grantPermissions functions', () => {
  it('grants each grantable function instead of every function of the schema', async () => {
    const client = makeClient();

    await grantPermissions(client as unknown as PoolClient);

    const sqls = client.query.mock.calls.map(([sql]) => sql);
    expect(sqls).not.toContainEqual(
      expect.stringContaining('ON ALL FUNCTIONS')
    );
    expect(sqls).toEqual(
      expect.arrayContaining([
        'GRANT EXECUTE ON FUNCTION set_updated_at() TO "test_app"',
        'GRANT EXECUTE ON FUNCTION auth.uid() TO "test_app"',
      ])
    );
    // Default privileges for functions created later are unchanged
    expect(sqls).toContain(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO "test_app"'
    );
  });

  it('lists only functions the current role may grant, per schema', async () => {
    const client = makeClient();

    await grantPermissions(client as unknown as PoolClient);

    const lookups = client.query.mock.calls.filter(([sql]) =>
      sql.includes('FROM pg_proc')
    );
    expect(lookups.map(([, params]) => params)).toEqual([['public'], ['auth']]);
    expect(lookups[0][0]).toContain('EXECUTE WITH GRANT OPTION');
  });
});

describe('grantPermissions food catalog tables (#3478)', () => {
  it('grants SELECT only on the catalog tables that exist', async () => {
    const client = makeClient([
      'system.food_catalog_sources',
      'system.food_catalog_items',
    ]);

    await grantPermissions(client as unknown as PoolClient);

    const sqls = client.query.mock.calls.map(([sql]) => sql);
    expect(sqls).toContain(
      'GRANT SELECT ON system.food_catalog_sources TO "test_app"'
    );
    expect(sqls).toContain(
      'GRANT SELECT ON system.food_catalog_items TO "test_app"'
    );
    // Read-only for the app role: never a write grant on the catalog.
    expect(
      sqls.filter(
        (sql) =>
          sql.includes('food_catalog') && /INSERT|UPDATE|DELETE/.test(sql)
      )
    ).toEqual([]);
  });

  it('skips catalog grants without failing when the tables do not exist yet', async () => {
    // The CI upgrade-path check runs this runner over a migration set that
    // predates the catalog tables; a GRANT on them would abort startup.
    const client = makeClient();

    await expect(
      grantPermissions(client as unknown as PoolClient)
    ).resolves.toBeUndefined();

    const sqls = client.query.mock.calls.map(([sql]) => sql);
    expect(
      sqls.filter((sql) =>
        sql.startsWith('GRANT SELECT ON system.food_catalog')
      )
    ).toEqual([]);
  });
});
