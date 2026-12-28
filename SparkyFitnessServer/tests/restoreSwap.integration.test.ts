/**
 * performRestore against a real PostgreSQL, in a throwaway database owned by
 * a role with CREATEDB but not superuser (like a self-hosted install's owner).
 * The backup loads beside the live database and replaces it only once it is
 * complete: a session another client holds on the live database never
 * blocks the swap, and a backup that fails to load leaves the live data and
 * uploads as they were. Without CREATEDB (an external database set up with
 * reduced privileges), or without the right to end every session, the
 * backup replaces the data in place, in one transaction, after backing it up.
 *
 * Skipped unless the configured database user is a superuser (to create the
 * role) and psql is installed.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import type { TaskContext, TaskFn } from 'node-cron';
import pg from 'pg';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const restoreMark = vi.hoisted(() => ({
  markRestoreRunning: vi.fn(),
  endRestoreMark: vi.fn(),
}));
vi.mock('../services/restoreLock.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/restoreLock.js')>()),
  markRestoreRunning: restoreMark.markRestoreRunning,
}));

const pools = vi.hoisted(() => ({ resetPool: vi.fn() }));
vi.mock('../db/poolManager.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/poolManager.js')>();
  pools.resetPool.mockImplementation(actual.resetPool);
  return { ...actual, resetPool: pools.resetPool };
});

const suffix = randomUUID().slice(0, 8);
const DB_NAME = `restore_swap_${suffix}`;
const OWNER = `restore_swap_owner_${suffix}`;
const OWNER_PASSWORD = randomBytes(16).toString('hex');
// The app role the owner can signal, as GRANT app TO owner gives; and a role
// it cannot, as any other client's would be.
const APP = `restore_swap_app_${suffix}`;
const STRANGER = `restore_swap_stranger_${suffix}`;
// Someone else's database that merely looks like a staging name.
const LOOKALIKE = `${DB_NAME}_restore`;

const target = {
  host: process.env.SPARKY_FITNESS_DB_HOST,
  port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
  user: process.env.SPARKY_FITNESS_DB_USER,
  password: process.env.SPARKY_FITNESS_DB_PASSWORD,
  connectionTimeoutMillis: 2000,
};

async function canRun(): Promise<boolean> {
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  try {
    execFileSync('psql', ['--version']);
  } catch {
    return false;
  }
  const probe = new pg.Client({ ...target, database: 'postgres' });
  try {
    await probe.connect();
    const { rows } = await probe.query(
      'SELECT rolsuper FROM pg_roles WHERE rolname = current_user'
    );
    return rows[0]?.rolsuper === true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const runnable = await canRun();

describe.skipIf(!runnable)('restore by staging and swap (PostgreSQL)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-swap-'));
  const uploads = path.join(root, 'uploads');
  const backups = path.join(root, 'backup');
  const savedEnv = { ...process.env };
  let admin: pg.Client;
  let backupService: typeof import('../services/backupService.js');
  let poolManager: typeof import('../db/poolManager.js');
  let fence: typeof import('../middleware/restoreWriteFence.js');
  let restoreLock: typeof import('../services/restoreLock.js');

  function fencedApp() {
    const app = express();
    app.use(fence.restoreWriteFence);
    app.all('/write', (_req, res) => res.status(200).json({ ok: true }));
    return app;
  }

  const asOwner = (database = DB_NAME) =>
    new pg.Client({
      ...target,
      user: OWNER,
      password: OWNER_PASSWORD,
      database,
    });

  async function liveRows(): Promise<string[]> {
    const db = asOwner();
    await db.connect();
    try {
      const { rows } = await db.query('SELECT v FROM t ORDER BY v');
      return rows.map((row) => row.v as string);
    } finally {
      await db.end();
    }
  }

  async function allowsConnections(): Promise<boolean> {
    const { rows } = await admin.query(
      'SELECT datallowconn FROM pg_database WHERE datname = $1',
      [DB_NAME]
    );
    return rows[0].datallowconn as boolean;
  }

  async function liveComment(): Promise<string | null> {
    const { rows } = await admin.query(
      `SELECT shobj_description(oid, 'pg_database') AS comment
         FROM pg_database WHERE datname = $1`,
      [DB_NAME]
    );
    return rows[0].comment as string | null;
  }

  /** Whether writes are refused right now, on a fresh look. */
  async function writesRefused(): Promise<boolean> {
    restoreLock.resetRestoreCheckForTests();
    return restoreLock.restoreInProgress();
  }

  async function databases(): Promise<string[]> {
    const { rows } = await admin.query(
      'SELECT datname FROM pg_database WHERE datname LIKE $1 ORDER BY datname COLLATE "C"',
      [`${DB_NAME}%`]
    );
    return rows.map((row) => row.datname as string);
  }

  /** A combined archive in the layout performBackup writes. */
  function archive(
    name: string,
    dumpGz: Buffer,
    files: Record<string, string>
  ) {
    const work = fs.mkdtempSync(path.join(root, 'archive-'));
    const tree = path.join(work, 'tree');
    fs.mkdirSync(tree);
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
      fs.writeFileSync(path.join(tree, file), content);
    }
    const parts = path.join(work, 'parts');
    fs.mkdirSync(parts);
    fs.writeFileSync(
      path.join(parts, 'sparkyfitness_db_backup_x.sql.gz'),
      dumpGz
    );
    execFileSync('tar', [
      '-czf',
      path.join(parts, 'sparkyfitness_uploads_backup_x.tar.gz'),
      '-C',
      tree,
      '.',
    ]);
    const out = path.join(root, name);
    execFileSync('tar', ['-czf', out, '-C', parts, '.']);
    return out;
  }

  const dump = (sql: string) => zlib.gzipSync(Buffer.from(sql));

  /** Waits for ready(), failing at once when the restore ends first. */
  async function untilReady(
    ready: () => boolean,
    restoring: Promise<unknown>
  ): Promise<void> {
    let ended: { result: unknown } | undefined;
    void restoring.then(
      (result) => (ended = { result }),
      (result: unknown) => (ended = { result })
    );
    while (!ready()) {
      if (ended) {
        throw new Error(
          `The restore ended before the test step: ${JSON.stringify(ended.result)}`
        );
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  beforeAll(async () => {
    admin = new pg.Client({ ...target, database: 'postgres' });
    await admin.connect();
    await admin.query(
      `CREATE ROLE ${OWNER} LOGIN CREATEDB NOSUPERUSER PASSWORD '${OWNER_PASSWORD}'`
    );
    await admin.query(`CREATE DATABASE ${DB_NAME} OWNER ${OWNER}`);
    await admin.query(`CREATE ROLE ${APP} LOGIN PASSWORD '${OWNER_PASSWORD}'`);
    await admin.query(`GRANT ${APP} TO ${OWNER}`);
    await admin.query(
      `CREATE ROLE ${STRANGER} LOGIN PASSWORD '${OWNER_PASSWORD}'`
    );
    await admin.query(`CREATE DATABASE ${LOOKALIKE} OWNER ${OWNER}`);

    process.env.SPARKY_FITNESS_DB_NAME = DB_NAME;
    process.env.SPARKY_FITNESS_DB_USER = OWNER;
    process.env.SPARKY_FITNESS_DB_PASSWORD = OWNER_PASSWORD;
    process.env.SPARKY_FITNESS_APP_DB_USER = APP;
    process.env.SPARKY_FITNESS_APP_DB_PASSWORD = OWNER_PASSWORD;
    process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY = uploads;
    process.env.SPARKY_FITNESS_CUSTOM_BACKUP_DIRECTORY = backups;
    fs.mkdirSync(backups);
    poolManager = await import('../db/poolManager.js');
    backupService = await import('../services/backupService.js');
    fence = await import('../middleware/restoreWriteFence.js');
    restoreLock = await import('../services/restoreLock.js');
  }, 30_000);

  afterAll(async () => {
    await poolManager?.endPool();
    process.env = savedEnv;
    for (const name of await databases()) {
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    }
    for (const role of [OWNER, APP, STRANGER]) {
      await admin.query(`DROP OWNED BY ${role} CASCADE`).catch(() => {});
      await admin.query(`DROP ROLE IF EXISTS ${role}`);
    }
    await admin.end();
    fs.rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    restoreMark.endRestoreMark.mockReset();
    restoreMark.markRestoreRunning
      .mockReset()
      .mockReturnValue(restoreMark.endRestoreMark);
  });

  async function resetLive() {
    const db = asOwner();
    await db.connect();
    await db.query(
      "DROP TABLE IF EXISTS t; CREATE TABLE t (v text); INSERT INTO t VALUES ('live')"
    );
    await db.end();
    fs.rmSync(uploads, { recursive: true, force: true });
    fs.mkdirSync(path.join(uploads, '_staging', 'request-1'), {
      recursive: true,
    });
    fs.writeFileSync(path.join(uploads, '_staging', 'request-1', 'part'), '1');
    fs.mkdirSync(path.join(uploads, 'food_images'));
    fs.writeFileSync(path.join(uploads, 'food_images', 'old.jpg'), 'old');
  }

  it('replaces the database and uploads while another client holds a session', async () => {
    await resetLive();
    // A client mid-transaction on the live database: the old dropdb refused
    // with "being accessed by other users".
    const other = asOwner();
    await other.connect();
    other.on('error', () => {});
    await other.query("BEGIN; INSERT INTO t VALUES ('other instance')");

    try {
      const backup = archive(
        'good.tar.gz',
        dump("CREATE TABLE t (v text);\nINSERT INTO t VALUES ('restored');\n"),
        { 'food_images/new.jpg': 'new', 'check-in/a.jpg': 'a' }
      );
      const result = await backupService.performRestore(backup);

      expect(result).toEqual({ success: true });
      // Readiness reports the restore only for the swap.
      expect(restoreMark.markRestoreRunning).toHaveBeenCalledOnce();
      expect(restoreMark.endRestoreMark).toHaveBeenCalledOnce();
      await expect(other.query('COMMIT')).rejects.toThrow();
    } finally {
      await other.end().catch(() => {});
    }
    expect(await liveRows()).toEqual(['restored']);
    // The previous database is kept, closed to connections, for a rollback.
    const retired = (await databases()).filter((name) =>
      name.startsWith(`${DB_NAME}_pre_restore_`)
    );
    expect(retired).toHaveLength(1);
    expect(await databases()).toEqual([DB_NAME, LOOKALIKE, retired[0]].sort());
    const { rows: closed } = await admin.query(
      'SELECT datallowconn FROM pg_database WHERE datname = $1',
      [retired[0]]
    );
    expect(closed).toEqual([{ datallowconn: false }]);
    // The copy was brought to this version's schema before the swap.
    const db = asOwner();
    await db.connect();
    try {
      const { rows: migrated } = await db.query(
        "SELECT to_regclass('system.rls_policy_state') IS NOT NULL AS ok"
      );
      expect(migrated).toEqual([{ ok: true }]);
    } finally {
      await db.end();
    }
    expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
      'new.jpg',
    ]);
    expect(fs.existsSync(path.join(uploads, 'check-in', 'a.jpg'))).toBe(true);
    // In-flight request uploads stay, the previous uploads are kept, and the
    // restore's own staging is gone.
    const staging = fs.readdirSync(path.join(uploads, '_staging')).sort();
    expect(staging).toHaveLength(2);
    expect(staging[0]).toMatch(/^pre-restore-\d{8}_\d{6}$/);
    expect(staging[1]).toBe('request-1');
    const kept = path.join(uploads, '_staging', staging[0]!);
    expect(
      fs.readdirSync(kept).filter((entry) => entry.startsWith('food_images-'))
    ).toHaveLength(1);
    // This instance's pools reconnect to the restored database.
    const owner = await poolManager.getSystemClient();
    try {
      const { rows } = await owner.query('SELECT v FROM t');
      expect(rows).toEqual([{ v: 'restored' }]);
    } finally {
      owner.release();
    }
    await admin.query(`DROP DATABASE ${retired[0]}`);
  }, 120_000);

  it('restores a backup it took of a fully migrated database', async () => {
    await resetLive();
    const live = asOwner();
    await live.connect();
    try {
      const { applyMigrations } = await import('../utils/dbMigrations.js');
      const { applyRlsPolicies } = await import('../utils/applyRlsPolicies.js');
      await applyMigrations(live as unknown as pg.PoolClient);
      await applyRlsPolicies(live as unknown as pg.PoolClient);
    } finally {
      await live.end();
    }
    const backup = await backupService.performBackup(true);
    expect(backup.success).toBe(true);

    // A plain dump taken by the owner reloads with every statement succeeding.
    const result = await backupService.performRestore(backup.path!);

    expect(result).toEqual({ success: true });
    expect(await liveRows()).toEqual(['live']);
    const retired = (await databases()).filter((name) =>
      name.startsWith(`${DB_NAME}_pre_restore_`)
    );
    expect(retired).toHaveLength(1);
    await admin.query(`DROP DATABASE ${retired[0]}`);
  }, 180_000);

  it('keeps the live data when a statement in the backup fails', async () => {
    await resetLive();
    const backup = archive(
      'bad-statement.tar.gz',
      dump(
        "CREATE TABLE t (v text);\nINSERT INTO t VALUES ('partial');\nINSERT INTO missing VALUES (1);\n"
      ),
      { 'food_images/new.jpg': 'new' }
    );

    const result = await backupService.performRestore(backup);

    expect(result.success).toBe(false);
    expect(restoreMark.markRestoreRunning).not.toHaveBeenCalled();
    expect(await liveRows()).toEqual(['live']);
    expect(await databases()).toEqual([DB_NAME, LOOKALIKE]);
    expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
      'old.jpg',
    ]);
  }, 60_000);

  it('loads a backup from an install with other roles and an older public schema', async () => {
    await resetLive();
    // Upgraded from PostgreSQL 14 or earlier, kept pg_stat_statements, and
    // ran under other role names; the owner here is no superuser.
    const backup = archive(
      'other-install.tar.gz',
      dump(
        [
          'ALTER SCHEMA public OWNER TO postgres;',
          "COMMENT ON SCHEMA public IS 'standard public schema';",
          'CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;',
          'CREATE TABLE t (v text);',
          'ALTER TABLE t OWNER TO some_other_owner;',
          'REVOKE ALL ON TABLE t FROM PUBLIC;',
          'GRANT SELECT ON TABLE t TO some_other_app;',
          `GRANT SELECT ON TABLE t TO ${APP};`,
          `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO ${APP};`,
          "INSERT INTO t VALUES ('restored');",
          '',
        ].join('\n')
      ),
      { 'food_images/new.jpg': 'new' }
    );

    const result = await backupService.performRestore(backup);

    expect(result).toEqual({ success: true });
    expect(await liveRows()).toEqual(['restored']);
    const db = asOwner();
    await db.connect();
    try {
      const { rows } = await db.query(
        "SELECT has_table_privilege($1, 'public.t', 'SELECT') AS app_reads",
        [APP]
      );
      expect(rows).toEqual([{ app_reads: true }]);
    } finally {
      await db.end();
    }
    const retired = (await databases()).filter((name) =>
      name.startsWith(`${DB_NAME}_pre_restore_`)
    );
    await admin.query(`DROP DATABASE ${retired[0]}`);
  }, 120_000);

  it('stops a write request that was admitted before the swap', async () => {
    await resetLive();
    restoreLock.resetRestoreCheckForTests();
    await restoreLock.restoreInProgress();
    let resume!: () => void;
    const waiting = new Promise<void>((resolve) => (resume = resolve));
    // Admitted before the restore, then waiting on something else (an
    // external API) until the restored database is in.
    const straddling = restoreLock.runAsWriteRequest(async () => {
      await waiting;
      return poolManager.getSystemClient();
    });
    const backup = archive(
      'straddled.tar.gz',
      dump("CREATE TABLE t (v text);\nINSERT INTO t VALUES ('restored');\n"),
      { 'food_images/new.jpg': 'new' }
    );

    expect(await backupService.performRestore(backup)).toEqual({
      success: true,
    });
    restoreLock.resetRestoreCheckForTests();
    resume();

    await expect(straddling).rejects.toThrow(/restored while this work ran/);
    // A request admitted after the restore goes ahead.
    await restoreLock.restoreInProgress();
    const fresh = await restoreLock.runAsWriteRequest(() =>
      poolManager.getSystemClient()
    );
    fresh.release();
    const retired = (await databases()).filter((name) =>
      name.startsWith(`${DB_NAME}_pre_restore_`)
    );
    await admin.query(`DROP DATABASE ${retired[0]}`);
  }, 120_000);

  it('waits for a connection while the database is closed for a swap', async () => {
    await resetLive();
    const { requestConnectRetry } = await import('../db/connectRetry.js');
    const { windowMs } = requestConnectRetry;
    requestConnectRetry.windowMs = 5_000;
    await admin.query(`ALTER DATABASE ${DB_NAME} WITH ALLOW_CONNECTIONS false`);
    try {
      await admin.query(
        'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1',
        [DB_NAME]
      );
      await expect(asOwner().connect()).rejects.toMatchObject({
        code: '55000',
      });
      // The pool notices its ended connections a moment after they end.
      await new Promise((resolve) => setTimeout(resolve, 200));
      let connected = false;
      const waiting = poolManager.getSystemClient().then((client) => {
        connected = true;
        return client;
      });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(connected).toBe(false);
      await admin.query(
        `ALTER DATABASE ${DB_NAME} WITH ALLOW_CONNECTIONS true`
      );

      const client = await waiting;
      try {
        await client.query('SELECT 1');
      } finally {
        client.release();
      }
    } finally {
      requestConnectRetry.windowMs = windowMs;
      await admin.query(
        `ALTER DATABASE ${DB_NAME} WITH ALLOW_CONNECTIONS true`
      );
    }
  }, 30_000);

  it('stops a scheduled job that was running before the swap', async () => {
    await resetLive();
    restoreLock.resetRestoreCheckForTests();
    const { default: cron } = await import('node-cron');
    const { scheduleJob } = await import('../services/scheduledJobs.js');
    const schedule = vi.spyOn(cron, 'schedule');
    let resume!: () => void;
    const waiting = new Promise<void>((resolve) => (resume = resolve));
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    // Started before the restore, then waiting on a provider's API until the
    // restored database is in.
    const task = scheduleJob('straddling-sync', '0 3 * * *', async () => {
      started();
      await waiting;
      (await poolManager.getSystemClient()).release();
    });
    const tick = schedule.mock.calls.at(-1)![1] as TaskFn;
    await task.destroy();
    schedule.mockRestore();
    const straddling = tick({} as TaskContext);
    await running;
    const backup = archive(
      'straddled-job.tar.gz',
      dump("CREATE TABLE t (v text);\nINSERT INTO t VALUES ('restored');\n"),
      { 'food_images/new.jpg': 'new' }
    );

    expect(await backupService.performRestore(backup)).toEqual({
      success: true,
    });
    restoreLock.resetRestoreCheckForTests();
    resume();

    await expect(straddling).rejects.toThrow(/restored while this work ran/);
    const retired = (await databases()).filter((name) =>
      name.startsWith(`${DB_NAME}_pre_restore_`)
    );
    await admin.query(`DROP DATABASE ${retired[0]}`);
  }, 120_000);

  it("restores in place when it could not end another role's sessions", async () => {
    await resetLive();
    const stranger = new pg.Client({
      ...target,
      user: STRANGER,
      password: OWNER_PASSWORD,
      database: DB_NAME,
    });
    await stranger.connect();
    try {
      const backup = archive(
        'blocked.tar.gz',
        dump("CREATE TABLE t (v text);\nINSERT INTO t VALUES ('blocked');\n"),
        { 'food_images/new.jpg': 'new' }
      );

      const result = await backupService.performRestore(backup);

      // Restored in place instead, around the session it could not end.
      expect(result).toEqual({ success: true });
      await expect(stranger.query('SELECT 1')).resolves.toBeDefined();
    } finally {
      await stranger.end();
    }
    expect(await liveRows()).toEqual(['blocked']);
    expect(await databases()).toEqual([DB_NAME, LOOKALIKE]);
    expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
      'new.jpg',
    ]);
  }, 60_000);

  it("restores in place when a superuser's session is open and the owner is not one", async () => {
    await resetLive();
    await admin.query(`GRANT pg_signal_backend TO ${OWNER}`);
    const superuser = new pg.Client({ ...target, database: DB_NAME });
    await superuser.connect();
    try {
      const backup = archive(
        'superuser.tar.gz',
        dump("CREATE TABLE t (v text);\nINSERT INTO t VALUES ('blocked');\n"),
        { 'food_images/new.jpg': 'new' }
      );

      const result = await backupService.performRestore(backup);

      expect(result).toEqual({ success: true });
      await expect(superuser.query('SELECT 1')).resolves.toBeDefined();
    } finally {
      await superuser.end();
      await admin.query(`REVOKE pg_signal_backend FROM ${OWNER}`);
    }
    expect(await liveRows()).toEqual(['blocked']);
    expect(await databases()).toEqual([DB_NAME, LOOKALIKE]);
  }, 60_000);

  it('leaves the restore unfinished when the pool reset after the swap fails, and finishes it later', async () => {
    await resetLive();
    // As when shutdown already ended the pools while the restore ran on.
    pools.resetPool.mockRejectedValueOnce(
      new Error('Called end on pool more than once')
    );
    const backup = archive(
      'reset-fails.tar.gz',
      dump("CREATE TABLE t (v text);\nINSERT INTO t VALUES ('restored');\n"),
      { 'food_images/new.jpg': 'new' }
    );

    const result = await backupService.performRestore(backup);

    await poolManager.resetPool();
    const staging = path.join(uploads, '_staging');
    const staged = fs
      .readdirSync(staging)
      .filter((entry) => entry.startsWith('restored-'));
    try {
      expect(result.success).toBe(false);
      expect(result.error).toContain('resetting the connection pools failed');
      expect(result.error).toContain('Changes stay refused');
      expect(await liveRows()).toEqual(['restored']);
      expect(staged).toHaveLength(1);
      // The swapped-in database names the uploads still waiting, and every
      // instance refuses writes until they are in.
      expect(
        restoreLock.unfinishedRestoreOf(await liveComment())?.stagedUploads
      ).toBe(staged[0]);
      expect(await writesRefused()).toBe(true);
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'old.jpg',
      ]);

      await backupService.finishInterruptedRestore();

      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'new.jpg',
      ]);
      expect(
        fs.readdirSync(staging).filter((entry) => entry.startsWith('restored-'))
      ).toEqual([]);
      expect(await liveComment()).toMatch(
        /^SparkyFitness restore [0-9a-f]{16}$/
      );
      expect(await writesRefused()).toBe(false);
    } finally {
      for (const entry of staged) {
        fs.rmSync(path.join(staging, entry), { recursive: true, force: true });
      }
      for (const name of await databases()) {
        if (name.startsWith(`${DB_NAME}_pre_restore_`)) {
          await admin.query(`DROP DATABASE ${name}`);
        }
      }
    }
  }, 120_000);

  it('moves the uploads when the swap committed but its acknowledgment failed', async () => {
    await resetLive();
    // The first COMMIT the restore sends is the swap's: it takes effect, and
    // the restore hears a failure, as when the acknowledgment is lost.
    const query = pg.Client.prototype.query;
    let failed = false;
    const spy = vi
      .spyOn(pg.Client.prototype, 'query')
      .mockImplementation(async function (
        this: pg.Client,
        ...args: Parameters<pg.Client['query']>
      ) {
        const result = await Reflect.apply(query, this, args);
        if (!failed && args[0] === 'COMMIT') {
          failed = true;
          throw new Error('Connection terminated unexpectedly');
        }
        return result;
      } as typeof query);
    let result: Awaited<ReturnType<typeof backupService.performRestore>>;
    try {
      result = await backupService.performRestore(
        archive(
          'swap-unacknowledged.tar.gz',
          dump(
            "CREATE TABLE t (v text);\nINSERT INTO t VALUES ('restored');\n"
          ),
          { 'food_images/new.jpg': 'new' }
        )
      );
    } finally {
      spy.mockRestore();
    }

    try {
      expect(failed).toBe(true);
      expect(result).toEqual({ success: true });
      expect(await liveRows()).toEqual(['restored']);
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'new.jpg',
      ]);
    } finally {
      for (const name of await databases()) {
        if (name.startsWith(`${DB_NAME}_pre_restore_`)) {
          await admin.query(`DROP DATABASE ${name}`);
        }
      }
    }
  }, 120_000);

  it('refuses while another restore holds the lock, touching nothing', async () => {
    await resetLive();
    const holder = new pg.Client({ ...target, database: 'postgres' });
    await holder.connect();
    try {
      await holder.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
        `sparkyfitness-restore:${DB_NAME}`,
      ]);
      const backup = archive(
        'second.tar.gz',
        dump("CREATE TABLE t (v text);\nINSERT INTO t VALUES ('second');\n"),
        { 'food_images/new.jpg': 'new' }
      );

      await expect(backupService.performRestore(backup)).rejects.toBeInstanceOf(
        backupService.RestoreInProgressError
      );

      // Every instance refuses writes while the lock is held; reads go on.
      restoreLock.resetRestoreCheckForTests();
      const refused = await request(fencedApp()).post('/write');
      expect(refused.statusCode).toBe(503);
      expect(refused.headers['retry-after']).toBe('30');
      await request(fencedApp()).get('/write').expect(200);
      // A job or sync already running gets no further connection.
      const { runWithAbortSignal } = await import('../utils/abortScope.js');
      await expect(
        runWithAbortSignal(new AbortController().signal, () =>
          poolManager.getSystemClient()
        )
      ).rejects.toThrow(/backup is being restored/);
      // So does a write request admitted before the restore began.
      await expect(
        restoreLock.runAsWriteRequest(() => poolManager.getSystemClient())
      ).rejects.toThrow(/backup is being restored/);
      // A database closed by the restore is not reopened while it runs.
      await admin.query(
        `ALTER DATABASE ${DB_NAME} WITH ALLOW_CONNECTIONS false`
      );
      await restoreLock.reopenAfterInterruptedRestore();
      expect(await allowsConnections()).toBe(false);
    } finally {
      await holder.end();
    }
    // Once no restore holds the lock, a database an interrupted restore left
    // closed is reopened.
    await restoreLock.reopenAfterInterruptedRestore();
    expect(await allowsConnections()).toBe(true);
    // The lock dies with its session, so writes resume.
    restoreLock.resetRestoreCheckForTests();
    await request(fencedApp()).post('/write').expect(200);
    expect(await liveRows()).toEqual(['live']);
    expect(await databases()).toEqual([DB_NAME, LOOKALIKE]);
    expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
      'old.jpg',
    ]);
  }, 60_000);

  it('leaves the live database and uploads untouched when the backup fails to load', async () => {
    await resetLive();
    const backup = archive('broken.tar.gz', Buffer.from('not gzip'), {
      'food_images/new.jpg': 'new',
    });

    const result = await backupService.performRestore(backup);

    expect(result.success).toBe(false);
    expect(await liveRows()).toEqual(['live']);
    expect(await databases()).toEqual([DB_NAME, LOOKALIKE]);
    expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
      'old.jpg',
    ]);
    expect(fs.readdirSync(path.join(uploads, '_staging'))).toEqual([
      'request-1',
    ]);
  }, 60_000);

  it('drops a staging database an interrupted restore left behind', async () => {
    await resetLive();
    const leftover = `${DB_NAME}_restore_0123456789ab`;
    await admin.query(`CREATE DATABASE ${leftover} OWNER ${OWNER}`);
    const backup = archive('after-crash.tar.gz', Buffer.from('not gzip'), {
      'food_images/new.jpg': 'new',
    });

    const result = await backupService.performRestore(backup);

    expect(result.success).toBe(false);
    expect(await liveRows()).toEqual(['live']);
    expect(await databases()).toEqual([DB_NAME, LOOKALIKE]);
  }, 60_000);

  it('stops moving the uploads at the next entry once the lock is lost', async () => {
    await resetLive();
    const staged = fs.mkdtempSync(path.join(root, 'staged-'));
    const retired = path.join(root, `retired-${Date.now()}`);
    fs.mkdirSync(path.join(staged, 'food_images'));
    fs.writeFileSync(path.join(staged, 'food_images', 'new.jpg'), 'new');
    fs.mkdirSync(path.join(uploads, 'profiles'), { recursive: true });
    const before = fs.readdirSync(uploads).sort();
    // Held for the first entry only, as when the lock's connection drops
    // during the move.
    let asked = 0;
    const holding = async () => ++asked === 1;

    await expect(
      backupService.swapUploads(staged, retired, holding)
    ).rejects.toThrow(/restore lock was lost/);

    // One entry was retired, the rest left where they were.
    expect(fs.readdirSync(retired)).toHaveLength(1);
    expect(fs.readdirSync(uploads).sort()).toHaveLength(before.length - 1);
    expect(fs.readdirSync(staged)).toEqual(['food_images']);
    for (const entry of fs.readdirSync(retired)) {
      fs.renameSync(
        path.join(retired, entry),
        path.join(uploads, entry.replace(/-[0-9a-f]{8}$/, ''))
      );
    }
    fs.rmSync(path.join(uploads, 'profiles'), { recursive: true });
    fs.rmSync(staged, { recursive: true });
    fs.rmSync(retired, { recursive: true });
  });

  it('counts the move as done and leaves nothing under the staged name when removing it is cut short', async () => {
    await resetLive();
    const staged = fs.mkdtempSync(path.join(root, 'staged-'));
    const retired = path.join(root, `retired-${Date.now()}`);
    fs.mkdirSync(path.join(staged, 'food_images'));
    fs.writeFileSync(path.join(staged, 'food_images', 'new.jpg'), 'new');
    // The removal gets as far as the marker, then the process stops.
    const rm = vi
      .spyOn(fs.promises, 'rm')
      .mockImplementationOnce(async (target) => {
        for (const entry of fs.readdirSync(target as string)) {
          fs.rmSync(path.join(target as string, entry), { recursive: true });
        }
        throw new Error('stopped');
      });
    try {
      // Done all the same: the restored uploads are in.
      await backupService.swapUploads(staged, retired, async () => true);
    } finally {
      rm.mockRestore();
    }

    // Nothing a move taken up again would start over from.
    expect(fs.existsSync(staged)).toBe(false);
    expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
      'new.jpg',
    ]);
    for (const entry of fs.readdirSync(root)) {
      if (entry.startsWith('restore-done-')) {
        fs.rmSync(path.join(root, entry), { recursive: true });
      }
    }
    fs.rmSync(retired, { recursive: true });
  });

  it('takes a move stopped while moving restored entries in up where it stopped', async () => {
    await resetLive();
    const staged = fs.mkdtempSync(path.join(root, 'staged-'));
    const retired = path.join(root, `retired-${Date.now()}`);
    for (const dir of ['food_images', 'profiles']) {
      fs.mkdirSync(path.join(staged, dir));
      fs.writeFileSync(path.join(staged, dir, 'new.jpg'), 'new');
    }
    // Held while the one current entry is set aside and the first restored
    // one moves in, then lost.
    let asked = 0;
    await expect(
      backupService.swapUploads(staged, retired, async () => ++asked <= 2)
    ).rejects.toThrow(/restore lock was lost/);
    expect(fs.readdirSync(uploads).sort()).toHaveLength(2);

    await backupService.swapUploads(staged, retired, async () => true);

    // The restored entry already in stays; nothing restored is set aside.
    expect(fs.readdirSync(uploads).sort()).toEqual([
      '_staging',
      'food_images',
      'profiles',
    ]);
    for (const dir of ['food_images', 'profiles']) {
      expect(fs.readdirSync(path.join(uploads, dir))).toEqual(['new.jpg']);
    }
    expect(fs.readdirSync(retired)).toHaveLength(1);
    expect(fs.existsSync(staged)).toBe(false);
    fs.rmSync(path.join(uploads, 'profiles'), { recursive: true });
    fs.rmSync(retired, { recursive: true });
  });

  describe('without CREATEDB', () => {
    beforeAll(async () => {
      await admin.query(`ALTER ROLE ${OWNER} NOCREATEDB`);
    });
    afterAll(async () => {
      await admin.query(`ALTER ROLE ${OWNER} CREATEDB`);
    });

    const safetyBackups = () =>
      fs
        .readdirSync(backups)
        .filter((name) => name.startsWith('sparkyfitness_full_backup_'));

    const ownerQuery = async (sql: string) => {
      const db = asOwner();
      await db.connect();
      try {
        return (await db.query(sql)).rows;
      } finally {
        await db.end();
      }
    };

    const asStranger = () =>
      new pg.Client({
        ...target,
        user: STRANGER,
        password: OWNER_PASSWORD,
        database: DB_NAME,
      });

    const restoredArchive = (name: string) =>
      archive(
        name,
        dump("CREATE TABLE t (v text);\nINSERT INTO t VALUES ('restored');\n"),
        { 'food_images/new.jpg': 'new' }
      );

    it('replaces the data and uploads in place, after backing them up', async () => {
      await resetLive();
      const before = safetyBackups();
      // An idle session of a role the owner may not end stays open
      // throughout.
      const other = asStranger();
      await other.connect();
      other.on('error', () => {});

      // As the route runs it: a POST is a write request for the fence.
      const result = await restoreLock.runAsWriteRequest(() =>
        backupService.performRestore(restoredArchive('in-place.tar.gz'))
      );

      expect(result).toEqual({ success: true });
      expect(restoreMark.markRestoreRunning).toHaveBeenCalledOnce();
      expect(restoreMark.endRestoreMark).toHaveBeenCalledOnce();
      expect(await liveRows()).toEqual(['restored']);
      // No database beside it, and the other session was not ended.
      expect(await databases()).toEqual([DB_NAME, LOOKALIKE]);
      expect((await other.query('SELECT 1 AS up')).rows).toEqual([{ up: 1 }]);
      await other.end();
      // Upgraded after the load, as a boot does.
      expect(
        await ownerQuery(
          "SELECT to_regclass('system.rls_policy_state') IS NOT NULL AS ok"
        )
      ).toEqual([{ ok: true }]);
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'new.jpg',
      ]);
      // The data from before is a regular backup, and restoring it brings
      // the data and uploads back.
      const added = safetyBackups().filter((name) => !before.includes(name));
      expect(added).toHaveLength(1);
      expect(
        await backupService.performRestore(path.join(backups, added[0]!))
      ).toEqual({ success: true });
      expect(await liveRows()).toEqual(['live']);
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'old.jpg',
      ]);
    }, 180_000);

    it('restores a backup it took of a fully migrated database', async () => {
      await resetLive();
      const live = asOwner();
      await live.connect();
      try {
        const { applyMigrations } = await import('../utils/dbMigrations.js');
        const { applyRlsPolicies } =
          await import('../utils/applyRlsPolicies.js');
        await applyMigrations(live as unknown as pg.PoolClient);
        await applyRlsPolicies(live as unknown as pg.PoolClient);
      } finally {
        await live.end();
      }
      const backup = await backupService.performBackup(true);
      expect(backup.success).toBe(true);
      await ownerQuery("UPDATE t SET v = 'changed'");

      // Every object of the schema is dropped and loaded in one transaction.
      const result = await backupService.performRestore(backup.path!);

      expect(result).toEqual({ success: true });
      expect(await liveRows()).toEqual(['live']);
      expect(await databases()).toEqual([DB_NAME, LOOKALIKE]);
      // The app role's grants came back with the load.
      expect(
        await ownerQuery(
          `SELECT has_table_privilege('${APP}', 'public.t', 'SELECT') AS reads`
        )
      ).toEqual([{ reads: true }]);
    }, 300_000);

    it('keeps the data as it was when a statement in the backup fails', async () => {
      await resetLive();

      const result = await backupService.performRestore(
        archive(
          'in-place-bad.tar.gz',
          dump(
            "CREATE TABLE t (v text);\nINSERT INTO t VALUES ('partial');\nINSERT INTO missing VALUES (1);\n"
          ),
          { 'food_images/new.jpg': 'new' }
        )
      );

      expect(result.success).toBe(false);
      expect(await liveRows()).toEqual(['live']);
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'old.jpg',
      ]);
      expect(fs.readdirSync(path.join(uploads, '_staging'))).toEqual([
        'request-1',
      ]);
    }, 120_000);

    it('keeps the data as it was when the dump is cut short', async () => {
      await resetLive();
      // Large enough that gunzip passes statements on before it reaches the
      // end, as it does with any real backup.
      const whole = dump(
        'CREATE TABLE t (v text);\n' +
          "INSERT INTO t VALUES ('truncated');\n".repeat(50_000)
      );

      // Every statement arrives, then gunzip fails on the missing trailer.
      const result = await backupService.performRestore(
        archive('in-place-truncated.tar.gz', whole.subarray(0, -8), {
          'food_images/new.jpg': 'new',
        })
      );

      expect(result.success).toBe(false);
      expect(await liveRows()).toEqual(['live']);
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'old.jpg',
      ]);
    }, 120_000);

    it('moves the uploads when psql fails after the load committed', async () => {
      await resetLive();
      // A psql that loads, then reports a failure, as when the connection
      // drops before the commit's acknowledgment arrives.
      const bin = fs.mkdtempSync(path.join(root, 'bin-'));
      const realPsql = execFileSync('sh', ['-c', 'command -v psql'])
        .toString()
        .trim();
      fs.writeFileSync(
        path.join(bin, 'psql'),
        `#!/bin/sh\n"${realPsql}" "$@"\nexit 2\n`,
        { mode: 0o755 }
      );
      const savedPath = process.env.PATH;
      process.env.PATH = `${bin}:${savedPath}`;
      try {
        const result = await backupService.performRestore(
          restoredArchive('in-place-unacknowledged.tar.gz')
        );

        expect(result).toEqual({ success: true });
      } finally {
        process.env.PATH = savedPath;
      }
      expect(await liveRows()).toEqual(['restored']);
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'new.jpg',
      ]);
    }, 120_000);

    it('keeps the uploads following when the commit finishes after psql failed', async () => {
      await resetLive();
      // A psql that reports a failure while its session waits right before
      // the COMMIT, on a lock the test holds, and commits once the test lets
      // it: as when psql dies after sending the COMMIT and the server
      // finishes it. A service file names sessions otherwise, as an
      // inherited PGSERVICE could.
      const barrier = 'restore-late-commit-barrier';
      const bin = fs.mkdtempSync(path.join(root, 'bin-'));
      const input = path.join(bin, 'input.sql');
      const reached = path.join(bin, 'reached');
      const services = path.join(bin, 'pg_service.conf');
      fs.writeFileSync(services, '[elsewhere]\napplication_name=elsewhere\n');
      const realPsql = execFileSync('sh', ['-c', 'command -v psql'])
        .toString()
        .trim();
      fs.writeFileSync(
        path.join(bin, 'psql'),
        `#!/bin/sh
if [ "$1" = "--version" ]; then exec "${realPsql}" "$@"; fi
cat > "${input}"
sed "s/^COMMIT;$/SELECT pg_advisory_lock(hashtext('${barrier}'));\\nCOMMIT;/" "${input}" | "${realPsql}" "$@" >/dev/null 2>&1 &
n=0
until "${realPsql}" "$@" -tAc "SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted" | grep -q 1; do
  n=$((n + 1)); [ $n -gt 400 ] && exit 3; sleep 0.05
done
touch "${reached}"
exit 2
`,
        { mode: 0o755 }
      );
      const saved = {
        PATH: process.env.PATH,
        PGSERVICEFILE: process.env.PGSERVICEFILE,
        PGSERVICE: process.env.PGSERVICE,
      };
      process.env.PATH = `${bin}:${saved.PATH}`;
      process.env.PGSERVICEFILE = services;
      process.env.PGSERVICE = 'elsewhere';
      // Advisory locks are per database: held in the one the load runs in,
      // by a superuser session, which the load leaves alone.
      const holder = new pg.Client({ ...target, database: DB_NAME });
      let restoring:
        ReturnType<typeof backupService.performRestore> | undefined;
      let locked = false;
      try {
        await holder.connect();
        await holder.query('SELECT pg_advisory_lock(hashtext($1))', [barrier]);
        locked = true;
        restoring = backupService.performRestore(
          restoredArchive('in-place-late-commit.tar.gz')
        );
        await untilReady(() => fs.existsSync(reached), restoring);
        // psql has failed while the COMMIT cannot finish yet: the restore
        // must wait for its session rather than decide now.
        let ended = false;
        void restoring.then(
          () => (ended = true),
          () => (ended = true)
        );
        await new Promise((r) => setTimeout(r, 1000));
        expect(ended).toBe(false);
        await holder.query('SELECT pg_advisory_unlock(hashtext($1))', [
          barrier,
        ]);
        locked = false;

        expect(await restoring).toEqual({ success: true });
      } finally {
        // The environment first, so later tests never inherit it.
        for (const [name, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
        if (locked) {
          await holder
            .query('SELECT pg_advisory_unlock(hashtext($1))', [barrier])
            .catch(() => {});
        }
        await holder.end().catch(() => {});
        await restoring?.catch(() => {});
      }
      expect(await liveRows()).toEqual(['restored']);
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'new.jpg',
      ]);
    }, 120_000);

    it('rolls back when the restore lock is lost after the whole dump was sent', async () => {
      await resetLive();
      // A psql that takes all of its input, COMMIT included, then waits to
      // run it until the test has ended the lock's session.
      const bin = fs.mkdtempSync(path.join(root, 'bin-'));
      const input = path.join(bin, 'input.sql');
      const go = path.join(bin, 'go');
      const realPsql = execFileSync('sh', ['-c', 'command -v psql'])
        .toString()
        .trim();
      fs.writeFileSync(
        path.join(bin, 'psql'),
        `#!/bin/sh
if [ "$1" = "--version" ]; then exec "${realPsql}" "$@"; fi
cat > "${input}.part" && mv "${input}.part" "${input}"
while [ ! -e "${go}" ]; do sleep 0.05; done
exec "${realPsql}" "$@" < "${input}"
`,
        { mode: 0o755 }
      );
      const savedPath = process.env.PATH;
      process.env.PATH = `${bin}:${savedPath}`;
      let result: Awaited<ReturnType<typeof backupService.performRestore>>;
      let restoring:
        ReturnType<typeof backupService.performRestore> | undefined;
      try {
        restoring = backupService.performRestore(
          restoredArchive('in-place-lock-lost.tar.gz')
        );
        await untilReady(() => fs.existsSync(input), restoring);
        const { rowCount } = await admin.query(
          `SELECT pg_terminate_backend(l.pid) FROM pg_locks l
            WHERE l.locktype = 'advisory' AND l.objsubid = 1 AND l.granted
              AND ((l.classid::bigint << 32) | l.objid::bigint)
                  = hashtextextended($1, 0)`,
          [restoreLock.restoreLockKey(DB_NAME)]
        );
        expect(rowCount).toBe(1);
        fs.writeFileSync(go, '');
        result = await restoring;
      } finally {
        // Releases the wrapper and settles the restore also when a step
        // above failed, so neither outlives the test.
        fs.writeFileSync(go, '');
        await restoring?.catch(() => {});
        process.env.PATH = savedPath;
      }

      expect(result.success).toBe(false);
      expect(result.error).toContain('restore lock was lost');
      expect(await liveRows()).toEqual(['live']);
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'old.jpg',
      ]);
    }, 120_000);

    /**
     * A psql that loads, then waits before it exits, so a test can end the
     * restore lock's session between the commit and the upload move.
     */
    function psqlPausingAfterLoad() {
      const bin = fs.mkdtempSync(path.join(root, 'bin-'));
      const loaded = path.join(bin, 'loaded');
      const go = path.join(bin, 'go');
      const realPsql = execFileSync('sh', ['-c', 'command -v psql'])
        .toString()
        .trim();
      fs.writeFileSync(
        path.join(bin, 'psql'),
        `#!/bin/sh
if [ "$1" = "--version" ]; then exec "${realPsql}" "$@"; fi
"${realPsql}" "$@"; code=$?
touch "${loaded}"
while [ ! -e "${go}" ]; do sleep 0.05; done
exit $code
`,
        { mode: 0o755 }
      );
      const savedPath = process.env.PATH;
      process.env.PATH = `${bin}:${savedPath}`;
      return {
        restore: () => {
          process.env.PATH = savedPath;
        },
        async afterLoad(
          restoring: Promise<unknown>,
          during: () => Promise<void>
        ) {
          await untilReady(() => fs.existsSync(loaded), restoring);
          try {
            await during();
          } finally {
            fs.writeFileSync(go, '');
          }
        },
      };
    }

    const endRestoreLockSession = async () => {
      const { rowCount } = await admin.query(
        `SELECT pg_terminate_backend(l.pid) FROM pg_locks l
          WHERE l.locktype = 'advisory' AND l.objsubid = 1 AND l.granted
            AND ((l.classid::bigint << 32) | l.objid::bigint)
                = hashtextextended($1, 0)`,
        [restoreLock.restoreLockKey(DB_NAME)]
      );
      expect(rowCount).toBe(1);
    };

    it('leaves the restore unfinished when the lock is lost after the commit, for the next lock holder to finish', async () => {
      await resetLive();
      const psql = psqlPausingAfterLoad();
      let result: Awaited<ReturnType<typeof backupService.performRestore>>;
      let restoring:
        ReturnType<typeof backupService.performRestore> | undefined;
      try {
        restoring = backupService.performRestore(
          restoredArchive('in-place-lock-lost-after.tar.gz')
        );
        // Once another instance could take the lock and start a restore.
        await psql.afterLoad(restoring, endRestoreLockSession);
        result = await restoring;
      } finally {
        psql.restore();
        await restoring?.catch(() => {});
      }

      expect(result.success).toBe(false);
      expect(result.error).toContain('uploads were not moved');
      expect(result.error).toContain('Changes stay refused');
      expect(await liveRows()).toEqual(['restored']);
      const upgraded = async () =>
        ownerQuery(
          "SELECT to_regclass('system.rls_policy_state') IS NOT NULL AS ok"
        );
      expect(await upgraded()).toEqual([{ ok: false }]);
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'old.jpg',
      ]);
      // The lock is gone, but the mark committed with the data keeps every
      // instance from writing restored rows beside the previous uploads.
      expect(await liveComment()).toMatch(/, unfinished: uploads in restored-/);
      expect(await writesRefused()).toBe(true);
      await request(fencedApp()).post('/write').expect(503);

      await backupService.finishInterruptedRestore();

      expect(await upgraded()).toEqual([{ ok: true }]);
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'new.jpg',
      ]);
      expect(await liveComment()).toMatch(
        /^SparkyFitness restore [0-9a-f]{16}$/
      );
      expect(await writesRefused()).toBe(false);
      await request(fencedApp()).post('/write').expect(200);
    }, 180_000);

    it('sets the current uploads aside when finishing a restore of a backup without any', async () => {
      await resetLive();
      const psql = psqlPausingAfterLoad();
      let restoring:
        ReturnType<typeof backupService.performRestore> | undefined;
      try {
        restoring = backupService.performRestore(
          archive(
            'in-place-no-uploads.tar.gz',
            dump(
              "CREATE TABLE t (v text);\nINSERT INTO t VALUES ('restored');\n"
            ),
            {}
          )
        );
        await psql.afterLoad(restoring, endRestoreLockSession);
        expect((await restoring).success).toBe(false);
      } finally {
        psql.restore();
        await restoring?.catch(() => {});
      }
      expect(fs.readdirSync(path.join(uploads, 'food_images'))).toEqual([
        'old.jpg',
      ]);

      await backupService.finishInterruptedRestore();

      // The backup had no uploads, so none of the previous ones stay.
      expect(fs.readdirSync(uploads)).toEqual(['_staging']);
      expect(await writesRefused()).toBe(false);
    }, 180_000);

    it('gives up, changing nothing, when a table stays locked', async () => {
      await resetLive();
      // A role the owner may not end, so its lock stays.
      await ownerQuery(`GRANT SELECT ON t TO ${STRANGER}`);
      const holder = asStranger();
      await holder.connect();
      holder.on('error', () => {});
      await holder.query('BEGIN');
      await holder.query('LOCK TABLE t IN ACCESS SHARE MODE');
      try {
        const result = await backupService.performRestore(
          restoredArchive('in-place-locked.tar.gz')
        );
        expect(result.success).toBe(false);
      } finally {
        await holder.query('ROLLBACK');
        await holder.end();
      }
      expect(await liveRows()).toEqual(['live']);
    }, 120_000);

    it('refuses up front when another role owns an object in the database', async () => {
      await resetLive();
      const before = safetyBackups();
      await ownerQuery(`GRANT CREATE ON SCHEMA public TO ${STRANGER}`);
      const stranger = asStranger();
      await stranger.connect();
      await stranger.query('CREATE TABLE strangers (v text)');
      try {
        const result = await backupService.performRestore(
          restoredArchive('in-place-foreign.tar.gz')
        );

        expect(result.success).toBe(false);
        expect(result.error).toContain('public.strangers');
        expect(result.error).toContain('Nothing was changed');
      } finally {
        await stranger.query('DROP TABLE strangers');
        await stranger.end();
      }
      expect(await liveRows()).toEqual(['live']);
      expect(safetyBackups()).toEqual(before);
    }, 60_000);

    it('refuses up front on a collation or other object another role owns', async () => {
      await resetLive();
      await ownerQuery(`GRANT CREATE ON SCHEMA public TO ${STRANGER}`);
      const stranger = asStranger();
      await stranger.connect();
      await stranger.query('CREATE COLLATION strangers_c FROM "C"');
      await stranger.query(
        'CREATE TEXT SEARCH CONFIGURATION strangers_ts (COPY = simple)'
      );
      try {
        const result = await backupService.performRestore(
          restoredArchive('in-place-foreign-kinds.tar.gz')
        );

        expect(result.success).toBe(false);
        expect(result.error).toContain('strangers_c');
        expect(result.error).toContain('strangers_ts');
      } finally {
        await stranger.query('DROP COLLATION strangers_c');
        await stranger.query('DROP TEXT SEARCH CONFIGURATION strangers_ts');
        await stranger.end();
      }
      expect(await liveRows()).toEqual(['live']);
    }, 60_000);

    // A grant the owner could revoke itself: made by a role it acts as (the
    // app role, here the owner of the other database).
    const grantAsApp = (database: string) =>
      admin.query(
        `SET ROLE ${APP}; GRANT CONNECT ON DATABASE ${database} TO ${OWNER}; RESET ROLE`
      );
    const holdsGrant = async (database: string) => {
      const { rows } = await admin.query(
        `SELECT EXISTS (
           SELECT 1 FROM pg_database d, aclexplode(d.datacl) a
            WHERE d.datname = $1 AND a.grantee = $2::regrole
         ) AS granted`,
        [database, OWNER]
      );
      return rows[0].granted as boolean;
    };

    it('refuses up front when it would revoke a grant on another database', async () => {
      await resetLive();
      const elsewhere = `${DB_NAME}_elsewhere`;
      await admin.query(`CREATE DATABASE ${elsewhere} OWNER ${APP}`);
      await grantAsApp(elsewhere);
      try {
        const result = await backupService.performRestore(
          restoredArchive('in-place-grants.tar.gz')
        );

        expect(result.success).toBe(false);
        expect(result.error).toContain(`database ${elsewhere}`);
      } finally {
        await admin.query(`DROP DATABASE ${elsewhere}`);
      }
      expect(await liveRows()).toEqual(['live']);
    }, 60_000);

    it('stops before the load when such a grant comes after the check', async () => {
      await resetLive();
      const elsewhere = `${DB_NAME}_late_grant`;
      await admin.query(`CREATE DATABASE ${elsewhere} OWNER ${APP}`);
      try {
        // Larger than a pipe holds, so psql stops while the dump is still
        // being written to it, as with a real backup.
        const restoring = backupService.performRestore(
          archive(
            'in-place-late-grant.tar.gz',
            dump(
              "CREATE TABLE t (v text);\nINSERT INTO t VALUES ('restored');\n" +
                `-- ${'x'.repeat(100)}\n`.repeat(50_000)
            ),
            { 'food_images/new.jpg': 'new' }
          )
        );
        // The restore unpacks the archive once the up-front check passed.
        await untilReady(
          () =>
            fs.readdirSync(backups).some((f) => f.startsWith('restore_temp_')),
          restoring
        );
        await grantAsApp(elsewhere);

        const result = await restoring;

        expect(result.success).toBe(false);
        expect(result.error).toContain(`database ${elsewhere}`);
        // DROP OWNED never ran, so the grant is still there.
        expect(await holdsGrant(elsewhere)).toBe(true);
      } finally {
        await admin.query(`DROP DATABASE ${elsewhere}`);
      }
      expect(await liveRows()).toEqual(['live']);
    }, 120_000);

    it("restores and keeps others' grants on other databases and settings", async () => {
      await resetLive();
      // Granted by a superuser, as on an install set up with reduced
      // privileges: DROP OWNED cannot revoke these and leaves a warning.
      const elsewhere = `${DB_NAME}_dba_grant`;
      await admin.query(`CREATE DATABASE ${elsewhere}`);
      await admin.query(`GRANT CONNECT ON DATABASE ${elsewhere} TO ${OWNER}`);
      await admin.query(`GRANT SET ON PARAMETER log_statement TO ${OWNER}`);
      try {
        expect(
          await backupService.performRestore(
            restoredArchive('in-place-dba-grants.tar.gz')
          )
        ).toEqual({ success: true });
        expect(await holdsGrant(elsewhere)).toBe(true);
        const { rows } = await admin.query(
          'SELECT has_parameter_privilege($1, $2, $3) AS sets',
          [OWNER, 'log_statement', 'SET']
        );
        expect(rows).toEqual([{ sets: true }]);
      } finally {
        await admin.query(
          `REVOKE SET ON PARAMETER log_statement FROM ${OWNER}`
        );
        await admin.query(`DROP DATABASE ${elsewhere}`);
      }
      expect(await liveRows()).toEqual(['restored']);
    }, 120_000);

    it("ends the owner's other sessions before replacing the data", async () => {
      await resetLive();
      // Held across the restore, as an import keeps its client while it
      // downloads.
      const held = asOwner();
      await held.connect();
      held.on('error', () => {});
      await held.query('SELECT 1');

      const result = await backupService.performRestore(
        restoredArchive('in-place-held.tar.gz')
      );

      expect(result).toEqual({ success: true });
      await expect(held.query('SELECT 1')).rejects.toThrow();
      await held.end().catch(() => {});
    }, 120_000);

    it('upgrades only once a starting instance is done with the schema', async () => {
      await resetLive();
      // A boot holding the schema initialization lock (a superuser session,
      // which the load leaves alone).
      const booting = new pg.Client({ ...target, database: DB_NAME });
      await booting.connect();
      const { SCHEMA_INITIALIZATION_LOCK } =
        await import('../db/schemaLock.js');
      await booting.query('SELECT pg_advisory_lock(hashtext($1))', [
        SCHEMA_INITIALIZATION_LOCK,
      ]);
      let settled = false;
      const restoring = backupService
        .performRestore(restoredArchive('in-place-booting.tar.gz'))
        .finally(() => (settled = true));
      const waitsForBoot = async () => {
        const { rows } = await booting.query(
          `SELECT 1 FROM pg_locks l JOIN pg_database d ON d.oid = l.database
            WHERE d.datname = current_database() AND l.locktype = 'advisory'
              AND NOT l.granted AND l.objid::int = hashtext($1)`,
          [SCHEMA_INITIALIZATION_LOCK]
        );
        return rows.length > 0;
      };
      try {
        while (!settled && !(await waitsForBoot())) {
          await new Promise((r) => setTimeout(r, 100));
        }
        // Loaded, and waiting on the boot before it upgrades.
        expect(settled).toBe(false);
        expect(await liveRows()).toEqual(['restored']);
      } finally {
        await booting.end();
      }
      expect(await restoring).toEqual({ success: true });
    }, 120_000);

    it("leaves other roles' sessions even when the owner may signal them", async () => {
      await resetLive();
      await admin.query(`GRANT pg_signal_backend TO ${OWNER}`);
      const stranger = asStranger();
      await stranger.connect();
      stranger.on('error', () => {});
      try {
        expect(
          await backupService.performRestore(
            restoredArchive('in-place-signal.tar.gz')
          )
        ).toEqual({ success: true });
        expect((await stranger.query('SELECT 1 AS up')).rows).toEqual([
          { up: 1 },
        ]);
      } finally {
        await admin.query(`REVOKE pg_signal_backend FROM ${OWNER}`);
        await stranger.end().catch(() => {});
      }
    }, 120_000);

    it('stops a write request that holds a connection the restore could not end', async () => {
      await resetLive();
      // As in a reduced-privilege setup, the owner may not end the app
      // role's sessions.
      await admin.query(`REVOKE ${APP} FROM ${OWNER}`);
      restoreLock.resetRestoreCheckForTests();
      let resume!: () => void;
      const waiting = new Promise<void>((resolve) => (resume = resolve));
      let holding!: () => void;
      const held = new Promise<void>((resolve) => (holding = resolve));
      const straddling = restoreLock.runAsWriteRequest(async () => {
        const client = await poolManager.getRawAppPool().connect();
        try {
          await client.query('SELECT 1');
          holding();
          await waiting;
          return await client.query('SELECT 1');
        } finally {
          client.release();
        }
      });
      try {
        await held;
        const restoring = backupService.performRestore(
          restoredArchive('in-place-held-app.tar.gz')
        );
        // The held work goes on once the load has committed; the pool reset
        // after it waits for the connection to come back.
        // As the owner, a look can be ended by the load itself. Looking for
        // the restore meanwhile leaves the cache holding the running restore
        // and the identity from before the commit, as an instance's requests
        // would.
        while (
          !(await liveRows().catch((): string[] => [])).includes('restored')
        ) {
          await restoreLock.restoreInProgress();
          await new Promise((r) => setTimeout(r, 100));
        }
        resume();

        await expect(straddling).rejects.toThrow(/restored/);
        expect(await restoring).toEqual({ success: true });
      } finally {
        resume();
        await straddling.catch(() => {});
        await admin.query(`GRANT ${APP} TO ${OWNER}`);
      }
    }, 120_000);

    it('refuses the commit of a write begun before the restore', async () => {
      await resetLive();
      await ownerQuery(`GRANT INSERT ON t TO ${APP}`);
      restoreLock.resetRestoreCheckForTests();
      const client = await restoreLock.runAsWriteRequest(() =>
        poolManager.getRawAppPool().connect()
      );
      let restoring: Promise<unknown> | undefined;
      try {
        await restoreLock.runAsWriteRequest(async () => {
          const { rows: own } = await client.query(
            'SELECT pg_backend_pid() AS pid'
          );
          const pid = (own as Array<{ pid: number }>)[0]!.pid;
          await client.query('BEGIN');
          await client.query("INSERT INTO t VALUES ('late')");
          restoring = backupService.performRestore(
            restoredArchive('in-place-late-commit.tar.gz')
          );
          while (!(await restoreLock.restoreInProgress())) {
            await new Promise((r) => setTimeout(r, 50));
          }
          // Committed now, it would miss the safety backup and then be
          // replaced by the load.
          await expect(client.query('COMMIT')).rejects.toThrow(/restore/i);
          // Rolled back with the refusal, as a caller that commits in
          // finally and releases right after never rolls back itself.
          const { rows } = await admin.query(
            'SELECT state FROM pg_stat_activity WHERE pid = $1',
            [pid]
          );
          expect(rows).toEqual([{ state: 'idle' }]);
        });
      } finally {
        client.release();
      }
      expect(await restoring).toEqual({ success: true });
      expect(await liveRows()).toEqual(['restored']);
    }, 120_000);

    it('stops a write request that was admitted before the restore', async () => {
      await resetLive();
      restoreLock.resetRestoreCheckForTests();
      await restoreLock.restoreInProgress();
      let resume!: () => void;
      const waiting = new Promise<void>((resolve) => (resume = resolve));
      const straddling = restoreLock.runAsWriteRequest(async () => {
        await waiting;
        return poolManager.getSystemClient();
      });

      expect(
        await backupService.performRestore(
          restoredArchive('in-place-straddled.tar.gz')
        )
      ).toEqual({ success: true });
      restoreLock.resetRestoreCheckForTests();
      resume();

      // The database keeps its oid, but not its identity.
      await expect(straddling).rejects.toThrow(/restored while this work ran/);
      await restoreLock.restoreInProgress();
      const fresh = await restoreLock.runAsWriteRequest(() =>
        poolManager.getSystemClient()
      );
      fresh.release();
    }, 120_000);
  });
});
