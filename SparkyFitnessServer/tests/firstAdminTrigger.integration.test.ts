/**
 * The first real user becomes the admin even when demo mode created the demo
 * account (and its family) first. The trigger function is created from the
 * migration file inside a scratch schema, so the test never touches real users.
 *
 * The database cases are skipped unless a test database is reachable.
 */

import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_ACCOUNT_MARKER } from '../middleware/demoGuardMiddleware.js';
import { DEMO_FAMILY_BIO_MARKER } from '../services/demoSeed/familySeedData.js';

const MIGRATION = readFileSync(
  new URL(
    '../db/migrations/20261222120000_first_admin_ignores_demo_accounts.sql',
    import.meta.url
  ),
  'utf8'
);

describe('first admin migration text', () => {
  it('uses the same demo markers as the code', () => {
    // The SQL cannot import the constants, so this fails if they drift apart.
    expect(MIGRATION).toContain(`'${DEMO_ACCOUNT_MARKER}'`);
    expect(MIGRATION).toContain(`'${DEMO_FAMILY_BIO_MARKER}'`);
  });
});

function ownerClient() {
  return new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
}

async function isDbReachable(): Promise<boolean> {
  if (process.env.SKIP_RLS_MATRIX === '1') return false;
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  if (!/(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? ''))
    return false;
  const probe = ownerClient();
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await isDbReachable();
const SCHEMA = `first_admin_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

describe.skipIf(!RUN)('ensure_first_user_is_admin trigger', () => {
  const db = ownerClient();

  beforeAll(async () => {
    await db.connect();
    await db.query(`CREATE SCHEMA ${SCHEMA}`);
    await db.query(`SET search_path TO ${SCHEMA}`);
    await db.query(
      'CREATE TABLE "user" (id uuid PRIMARY KEY, email text, role text)'
    );
    await db.query(
      'CREATE TABLE profiles (id uuid PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE, bio text)'
    );
    await db.query(MIGRATION);
    // Running the migration twice must be harmless.
    await db.query(MIGRATION);
  });

  afterAll(async () => {
    await db.query('RESET search_path');
    await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await db.end();
  });

  async function add(email: string, bio: string | null): Promise<string> {
    const id = randomUUID();
    await db.query('INSERT INTO "user" (id, email) VALUES ($1, $2)', [
      id,
      email,
    ]);
    if (bio !== null) {
      await db.query('INSERT INTO profiles (id, bio) VALUES ($1, $2)', [
        id,
        bio,
      ]);
    }
    return id;
  }
  const roleOf = async (id: string) =>
    (await db.query('SELECT role FROM "user" WHERE id = $1', [id])).rows[0]
      ?.role as string | null;
  const reset = () => db.query('DELETE FROM "user"');

  it('promotes the first user of an empty table', async () => {
    await reset();
    expect(await roleOf(await add('a@example.com', 'hello'))).toBe('admin');
  });

  it('promotes the first real user when only the demo account exists', async () => {
    await reset();
    const demo = await add('demo@example.com', `${DEMO_ACCOUNT_MARKER} — x`);
    await db.query('UPDATE "user" SET role = \'user\' WHERE id = $1', [demo]);
    expect(await roleOf(await add('real@example.com', 'hello'))).toBe('admin');
  });

  it('promotes the first real user when the demo family exists too', async () => {
    await reset();
    const demo = await add('demo@example.com', `${DEMO_ACCOUNT_MARKER} — x`);
    const family = await add('fam@example.com', DEMO_FAMILY_BIO_MARKER);
    await db.query('UPDATE "user" SET role = \'user\' WHERE id = ANY($1)', [
      [demo, family],
    ]);
    expect(await roleOf(await add('real@example.com', 'hello'))).toBe('admin');
  });

  it('does not promote anyone when real users exist and none is an admin', async () => {
    await reset();
    const first = await add('first@example.com', 'hello');
    await db.query('UPDATE "user" SET role = \'user\' WHERE id = $1', [first]);
    expect(await roleOf(await add('later@example.com', 'hello'))).not.toBe(
      'admin'
    );
  });

  it('counts a user with no profile or no bio as a real user', async () => {
    await reset();
    const demo = await add('demo@example.com', `${DEMO_ACCOUNT_MARKER} — x`);
    await add('noprofile@example.com', null);
    await db.query('UPDATE "user" SET role = \'user\' WHERE id = $1', [demo]);
    expect(await roleOf(await add('later@example.com', 'hello'))).not.toBe(
      'admin'
    );
  });

  it('does not promote anyone once an admin exists', async () => {
    await reset();
    await add('admin@example.com', 'hello');
    expect(await roleOf(await add('later@example.com', 'hello'))).not.toBe(
      'admin'
    );
  });
});
