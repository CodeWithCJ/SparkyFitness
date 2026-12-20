/**
 * Bulk food import status against a migrated PostgreSQL: one import per user
 * and kind across instances, progress readable from any connection, and an
 * import whose connection died read as failed rather than running forever.
 *
 * Skipped when no database is reachable, like the other integration tests.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { PoolClient } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { endPool } from '../db/poolManager.js';
import {
  beginBulkImport,
  bulkImportLockKey,
  failAbandonedBulkImports,
  readBulkImport,
} from '../services/bulkImports.js';
import type { BulkImport } from '../services/bulkImports.js';

const userId = randomUUID();

function client() {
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
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  const probe = client();
  try {
    try {
      await probe.connect();
    } catch {
      return false;
    }
    try {
      await probe.query('SELECT 1 FROM system.bulk_imports LIMIT 0');
      return true;
    } catch (error) {
      // CI always migrates its database, so a missing table there is a failure, not a skip.
      if (process.env.CI === 'true') throw error;
      return false;
    }
  } finally {
    await probe.end().catch(() => {});
  }
}

const reachable = await isDbReachable();

function running(processed = 0) {
  return { isRunning: true, status: 'running', processed };
}

type TestStatus = ReturnType<typeof running>;
const FINISHED = { isRunning: false, status: 'completed', processed: 0 };

// Every job a test opens, including one it did not expect to get: a failed
// assertion must not leave a connection checked out with its advisory lock
// held (suite teardown would then wait on the pool forever).
const unfinished = new Set<BulkImport<TestStatus>>();

async function begin(
  ...args: Parameters<typeof beginBulkImport<TestStatus>>
): Promise<BulkImport<TestStatus> | null> {
  const job = await beginBulkImport<TestStatus>(...args);
  if (job) {
    unfinished.add(job);
    const finish = job.finish.bind(job);
    job.finish = async (final) => {
      unfinished.delete(job);
      await finish(final);
    };
  }
  return job;
}

/** Finishes what a test left open; a cleanup error never hides the test's own. */
async function releaseUnfinished(): Promise<void> {
  for (const job of [...unfinished]) {
    await job.finish(FINISHED).catch(() => {});
  }
  unfinished.clear();
}

describe.skipIf(!reachable)('bulk food imports (PostgreSQL)', () => {
  let db: pg.Client;

  beforeAll(async () => {
    db = client();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `bulk-import-${userId}@example.test`]
    );
  });

  afterEach(releaseUnfinished);

  afterAll(async () => {
    await releaseUnfinished();
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  it('runs one import per user and kind, and shows its progress', async () => {
    const [first, second] = await Promise.all([
      begin('cnf-test', userId, running()),
      begin('cnf-test', userId, running()),
    ]);
    const job = first ?? second;
    expect([first, second].filter(Boolean)).toHaveLength(1);
    // Another kind is a separate import.
    const other = await begin('slv-test', userId, running());
    expect(other).not.toBeNull();
    await other!.finish({
      isRunning: false,
      status: 'completed',
      processed: 0,
    });
    // Restartable as soon as finish() returns.
    const again = await begin('slv-test', userId, running());
    expect(again).not.toBeNull();
    await again!.finish({
      isRunning: false,
      status: 'completed',
      processed: 0,
    });

    await job!.save(running(40));
    expect(await readBulkImport('cnf-test', userId)).toEqual(running(40));

    await job!.finish({ isRunning: false, status: 'completed', processed: 80 });
    expect(await readBulkImport('cnf-test', userId)).toMatchObject({
      status: 'completed',
      processed: 80,
    });
    const next = await begin('cnf-test', userId, running());
    expect(next).not.toBeNull();
    await next!.finish({ isRunning: false, status: 'completed', processed: 0 });
  });

  it('reads an import whose server died as failed', async () => {
    await db.query(
      `INSERT INTO system.bulk_imports (user_id, kind, status)
       VALUES ($1, 'dead-test', $2)`,
      [userId, running(10)]
    );

    expect(await readBulkImport('dead-test', userId)).toMatchObject({
      isRunning: false,
      status: 'failed',
      processed: 10,
    });
    const restarted = await begin('dead-test', userId, running());
    expect(restarted).not.toBeNull();
    await restarted!.finish({
      isRunning: false,
      status: 'completed',
      processed: 0,
    });
  });

  it('is not readable by the app role', async () => {
    const app = new pg.Client({
      host: process.env.SPARKY_FITNESS_DB_HOST,
      port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
      database: process.env.SPARKY_FITNESS_DB_NAME,
      user: process.env.SPARKY_FITNESS_APP_DB_USER,
      password: process.env.SPARKY_FITNESS_APP_DB_PASSWORD,
    });
    await app.connect();
    try {
      await expect(
        app.query('SELECT 1 FROM system.bulk_imports')
      ).rejects.toThrow(/permission denied/);
    } finally {
      await app.end();
    }
  });

  it('scopes the advisory lock to a shared resource across users', async () => {
    const otherUserId = randomUUID();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [otherUserId, `bulk-import-${otherUserId}@example.test`]
    );
    try {
      // Same kind and same lockScope: the second user cannot start while the
      // first user's import holds the shared lock, even though the status rows
      // are keyed per user.
      const first = await begin('scoped-test', userId, running(), {
        lockScope: 'shared-catalog',
      });
      expect(first).not.toBeNull();
      const second = await begin('scoped-test', otherUserId, running(), {
        lockScope: 'shared-catalog',
      });
      expect(second).toBeNull();
      // With a lockScope the status read is the latest row of the kind
      // regardless of user: a second admin sees the running import, and the
      // pg_locks cross-check (always the scoped key) keeps it reading as
      // running rather than failed. (Read before the other-scope import
      // below writes its own row of the same kind.)
      for (const reader of [userId, otherUserId]) {
        expect(
          await readBulkImport('scoped-test', reader, {
            lockScope: 'shared-catalog',
          })
        ).toMatchObject({ isRunning: true, status: 'running' });
      }
      // A different scope is a separate lock.
      const otherScope = await begin('scoped-test', otherUserId, running(), {
        lockScope: 'other-catalog',
      });
      expect(otherScope).not.toBeNull();
      await otherScope!.finish({
        isRunning: false,
        status: 'completed',
        processed: 0,
      });
      // The import is restartable once finish() returns.
      await first!.finish({
        isRunning: false,
        status: 'completed',
        processed: 0,
      });
      const restarted = await begin('scoped-test', otherUserId, running(), {
        lockScope: 'shared-catalog',
      });
      expect(restarted).not.toBeNull();
      await restarted!.finish({
        isRunning: false,
        status: 'completed',
        processed: 0,
      });
    } finally {
      // Jobs first: deleting the user while one still holds the lock would
      // make its final status write fail on the user's foreign key.
      await releaseUnfinished();
      await db.query('DELETE FROM public."user" WHERE id = $1', [otherUserId]);
    }
  });

  it('reports whether the shared lock is held apart from the recorded status', async () => {
    const scope = { lockScope: 'lock-held-test' };
    const job = await begin('lock-held-test', userId, running(), scope);
    expect(job).not.toBeNull();
    expect(await readBulkImport('lock-held-test', userId, scope)).toMatchObject(
      { isRunning: true, lockHeld: true }
    );
    // The final status is saved while cleanup may still hold the lock; a
    // reader sees "finished" but "still busy" until finish() unlocks.
    await job!.save({ isRunning: false, status: 'completed', processed: 1 });
    expect(await readBulkImport('lock-held-test', userId, scope)).toMatchObject(
      { isRunning: false, status: 'completed', lockHeld: true }
    );
    await job!.finish(FINISHED);
    expect(await readBulkImport('lock-held-test', userId, scope)).toMatchObject(
      { status: 'completed', lockHeld: false }
    );
    // Without a lock scope the status carries no such field.
    const own = await begin('lock-held-own', userId, running());
    await own!.finish(FINISHED);
    expect(await readBulkImport('lock-held-own', userId)).not.toHaveProperty(
      'lockHeld'
    );
  });

  it('does not read a dead import as running while another mutation holds the shared lock', async () => {
    const kind = 'delete-lock-test';
    const scope = { lockScope: 'delete-lock-test' };
    await db.query(
      `INSERT INTO system.bulk_imports (user_id, kind, status)
       VALUES ($1, $2, $3)`,
      [userId, kind, running(5)]
    );
    // A catalog delete takes the very lock an import holds.
    const deleter = client();
    await deleter.connect();
    try {
      const key = bulkImportLockKey(kind, userId, scope.lockScope);
      await deleter.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
        key,
      ]);
      // The lock being held is no proof that the recorded import is alive:
      // before the delete reconciles it, it reads as running again.
      expect(await readBulkImport(kind, userId, scope)).toMatchObject({
        isRunning: true,
      });
      // Holding the lock, the delete knows no import is alive.
      await failAbandonedBulkImports(deleter as unknown as PoolClient, kind);
      expect(await readBulkImport(kind, userId, scope)).toMatchObject({
        isRunning: false,
        status: 'failed',
        processed: 5,
        lockHeld: true,
      });
    } finally {
      await deleter.end();
    }
  });

  it('keeps the latest import first when an older crashed one is repaired', async () => {
    const kind = 'order-test';
    const scope = { lockScope: 'order-test' };
    const otherUserId = randomUUID();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [otherUserId, `bulk-import-${otherUserId}@example.test`]
    );
    const deleter = client();
    try {
      // Administrator A's import crashed an hour ago and is still recorded as
      // running; administrator B has completed one since.
      await db.query(
        `INSERT INTO system.bulk_imports (user_id, kind, status, updated_at)
         VALUES ($1, $2, $3, now() - interval '1 hour')`,
        [userId, kind, running(5)]
      );
      await db.query(
        `INSERT INTO system.bulk_imports (user_id, kind, status, updated_at)
         VALUES ($1, $2, $3, now())`,
        [
          otherUserId,
          kind,
          { isRunning: false, status: 'completed', processed: 99 },
        ]
      );
      // A catalog delete repairs A's record while holding the lock.
      await deleter.connect();
      await deleter.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
        bulkImportLockKey(kind, userId, scope.lockScope),
      ]);
      await failAbandonedBulkImports(deleter as unknown as PoolClient, kind);

      // Repairing A's record must not make it newer than B's result.
      expect(await readBulkImport(kind, userId, scope)).toMatchObject({
        status: 'completed',
        processed: 99,
      });
      // The repair itself happened: A's own row is no longer "running".
      const repaired = await db.query(
        'SELECT status FROM system.bulk_imports WHERE user_id = $1 AND kind = $2',
        [userId, kind]
      );
      expect(repaired.rows[0].status).toMatchObject({
        isRunning: false,
        status: 'failed',
      });
    } finally {
      await deleter.end().catch(() => {});
      await db.query('DELETE FROM public."user" WHERE id = $1', [otherUserId]);
    }
  });
});
