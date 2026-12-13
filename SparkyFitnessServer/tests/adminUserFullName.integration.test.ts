/**
 * Admin rename of another account against a real database. The profiles
 * modify policy lets an account change only its own row, so a rename that
 * runs as the admin through the app role matched no row and the route
 * answered 404 ("User not found or full name could not be updated").
 *
 * Runs only against a database whose name marks it as a test database, like
 * the other integration tests.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbContextStorage, endPool, getClient } from '../db/poolManager.js';
import userRepository from '../models/userRepository.js';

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

// A request by a signed-in admin, as authMiddleware runs it.
const asAdmin = <T>(adminId: string, work: () => Promise<T>) =>
  dbContextStorage.run({ authenticatedUserId: adminId }, work);

describe.runIf(RUN)('admin rename of another account', () => {
  let db: pg.Client;
  const admin = randomUUID();
  const member = randomUUID();

  const fullName = async (id: string) =>
    (
      await db.query('SELECT full_name FROM public.profiles WHERE id = $1', [
        id,
      ])
    ).rows[0]?.full_name as string | undefined;

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    for (const [id, tag, name] of [
      [admin, 'admin', 'Alex Demo'],
      [member, 'member', 'Sam Demo'],
    ]) {
      await db.query(
        'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
        [id, `${tag}-${id}@example.test`]
      );
      await db.query(
        'INSERT INTO public.profiles (id, full_name) VALUES ($1, $2)',
        [id, name]
      );
    }
    await db.query('UPDATE public."user" SET role = $2 WHERE id = $1', [
      admin,
      'admin',
    ]);
  });

  afterAll(async () => {
    await db.query('DELETE FROM public.profiles WHERE id = ANY($1::uuid[])', [
      [admin, member],
    ]);
    await db.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
      [admin, member],
    ]);
    await db.end();
    await endPool();
  });

  it("refuses the app role a change to another account's profile (why the rename needs the system client)", async () => {
    const changed = await asAdmin(admin, async () => {
      const client = await getClient(member);
      try {
        const result = await client.query(
          'UPDATE profiles SET full_name = $1 WHERE id = $2',
          ['Not allowed', member]
        );
        return result.rowCount;
      } finally {
        client.release();
      }
    });
    expect(changed).toBe(0);
    expect(await fullName(member)).toBe('Sam Demo');
  });

  it('renames another account when an admin asks', async () => {
    await expect(
      asAdmin(admin, () =>
        userRepository.updateUserFullName(member, 'Sam Rivera')
      )
    ).resolves.toBe(true);
    expect(await fullName(member)).toBe('Sam Rivera');
    expect(await fullName(admin)).toBe('Alex Demo');
  });

  it('answers false for an id with no profile', async () => {
    await expect(
      asAdmin(admin, () =>
        userRepository.updateUserFullName(randomUUID(), 'Nobody')
      )
    ).resolves.toBe(false);
  });
});
