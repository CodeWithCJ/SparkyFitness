import pg from 'pg';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { endPool, getPoolStats, getRawAppPool } from '../../db/poolManager.js';

export function hasTestDatabase() {
  const configured =
    process.env.SKIP_RLS_MATRIX !== '1' &&
    !!process.env.SPARKY_FITNESS_DB_HOST &&
    /(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? '');
  if (!configured && process.env.REQUIRE_TEST_DB === '1') {
    throw new Error('A disposable test database is required');
  }
  return configured;
}

export function ownerClient() {
  return new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
}

// Use in an isolated integration suite. Fixture SQL has a separate owner
// connection so it never borrows the app's only slot or bypasses its RLS.
export function useSingleClientPool() {
  const owner = ownerClient();
  beforeAll(async () => {
    await owner.connect();
    const pool: pg.Pool = getRawAppPool();
    expect(pool.totalCount).toBe(0);
    pool.options.max = 1;
    pool.options.connectionTimeoutMillis = 750;
  });
  afterEach(() => {
    const { totalCount, idleCount, waitingCount } = getPoolStats();
    expect(totalCount).toBeLessThanOrEqual(1);
    expect(idleCount).toBe(totalCount);
    expect(waitingCount).toBe(0);
  });
  afterAll(async () => {
    await owner.end();
    await endPool();
  });
  return owner;
}
