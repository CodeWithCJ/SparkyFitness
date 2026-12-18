/**
 * Bulk food import status against a migrated PostgreSQL: one import per user
 * and kind across instances, progress readable from any connection, and an
 * import whose connection died read as failed rather than running forever.
 *
 * Skipped when no database is reachable, like the other integration tests.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { endPool } from '../db/poolManager.js';
import { beginBulkImport, readBulkImport } from '../services/bulkImports.js';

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

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  it('runs one import per user and kind, and shows its progress', async () => {
    const [first, second] = await Promise.all([
      beginBulkImport('cnf-test', userId, running()),
      beginBulkImport('cnf-test', userId, running()),
    ]);
    const job = first ?? second;
    expect([first, second].filter(Boolean)).toHaveLength(1);
    // Another kind is a separate import.
    const other = await beginBulkImport('slv-test', userId, running());
    expect(other).not.toBeNull();
    await other!.finish({
      isRunning: false,
      status: 'completed',
      processed: 0,
    });
    // Restartable as soon as finish() returns.
    const again = await beginBulkImport('slv-test', userId, running());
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
    const next = await beginBulkImport('cnf-test', userId, running());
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
    const restarted = await beginBulkImport('dead-test', userId, running());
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
      const first = await beginBulkImport('scoped-test', userId, running(), {
        lockScope: 'shared-catalog',
      });
      expect(first).not.toBeNull();
      const second = await beginBulkImport(
        'scoped-test',
        otherUserId,
        running(),
        { lockScope: 'shared-catalog' }
      );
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
      const otherScope = await beginBulkImport(
        'scoped-test',
        otherUserId,
        running(),
        { lockScope: 'other-catalog' }
      );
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
      const restarted = await beginBulkImport(
        'scoped-test',
        otherUserId,
        running(),
        { lockScope: 'shared-catalog' }
      );
      expect(restarted).not.toBeNull();
      await restarted!.finish({
        isRunning: false,
        status: 'completed',
        processed: 0,
      });
    } finally {
      await db.query('DELETE FROM public."user" WHERE id = $1', [otherUserId]);
    }
  });
});
