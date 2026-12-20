import type { PoolClient } from 'pg';
import { getSystemClient } from '../db/poolManager.js';

interface ImportStatus {
  isRunning: boolean;
  status: string;
  error?: string;
}

const INTERRUPTED_IMPORT_MESSAGE =
  'The import stopped before it finished. Start it again.';

export interface BulkImport<S> {
  /**
   * The connection holding the import's lock. Write the import's data through
   * it: once it is lost, another instance may start the same import, and a
   * write on any other connection would race that one.
   */
  client: PoolClient;
  /** Saves progress where every instance reads it. */
  save(status: S): Promise<void>;
  /** Saves the final status and lets the next import start. */
  finish(status: S): Promise<void>;
}

export interface BulkImportOptions {
  /**
   * Scopes the advisory lock to a shared resource instead of the user (for
   * example 'shared-catalog' for an instance-wide catalog every admin
   * imports into), so two users cannot run the same import concurrently.
   * The status row in system.bulk_imports stays keyed by (user_id, kind);
   * only the lock key changes.
   */
  lockScope?: string;
}

/**
 * The advisory-lock key of a `kind` import: per user by default, or scoped to
 * a shared resource when `lockScope` is set (for example 'shared-catalog' for
 * an instance-wide catalog every admin imports into). Exported so the
 * mutations that must not race a running import (catalog delete/visibility)
 * can try the very same lock.
 */
export function bulkImportLockKey(
  kind: string,
  userId: string,
  lockScope?: string
): string {
  return `bulk-import:${kind}:${lockScope ?? userId}`;
}

/**
 * Starts the user's `kind` import, or returns null while one runs on any
 * instance. The run holds a session advisory lock on its own connection until
 * finish(), so an instance that dies mid-import frees it with the connection.
 */
export async function beginBulkImport<S extends ImportStatus>(
  kind: string,
  userId: string,
  status: S,
  options: BulkImportOptions = {}
): Promise<BulkImport<S> | null> {
  const client = await getSystemClient();
  const key = bulkImportLockKey(kind, userId, options.lockScope);
  const save = async (next: S) => {
    await client.query(
      `INSERT INTO system.bulk_imports (user_id, kind, status, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (user_id, kind) DO UPDATE
         SET status = EXCLUDED.status, updated_at = EXCLUDED.updated_at`,
      [userId, kind, next]
    );
  };
  try {
    const { rows }: { rows: { locked: boolean }[] } = await client.query(
      'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
      [key]
    );
    if (!rows[0]!.locked) {
      client.release();
      return null;
    }
    await save(status);
  } catch (error) {
    client.release(true);
    throw error;
  }
  return {
    client,
    save,
    async finish(final) {
      try {
        await save(final);
      } finally {
        // Unlock first: closing the connection frees the lock only once the
        // backend exits, and a restart meanwhile would be refused. A dead
        // connection has already lost it. A pooled one would keep the lock.
        await client
          .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key])
          .catch(() => {});
        client.release(true);
      }
    },
  };
}

/**
 * Marks a `kind` import still recorded as running as interrupted. Call it only
 * while holding that kind's advisory lock on `client`: an import keeps the lock
 * for its whole life, so a running record found while the lock is free to take
 * belongs to an import that died. Without this, the record would read as running
 * again as soon as another mutation of the same shared resource (a catalog
 * delete) takes the lock, because the status read treats a held lock as proof
 * that the import is alive. `updated_at` is left alone on purpose: the scoped
 * status read picks the latest import by it, so repairing an old crashed
 * record must not make it look newer than an import that completed since.
 */
export async function failAbandonedBulkImports(
  client: PoolClient,
  kind: string
): Promise<void> {
  await client.query(
    `UPDATE system.bulk_imports
     SET status = status || jsonb_build_object(
           'isRunning', false,
           'status', 'failed',
           'error', $2::text)
     WHERE kind = $1 AND status->>'isRunning' = 'true'`,
    [kind, INTERRUPTED_IMPORT_MESSAGE]
  );
}

/**
 * The latest `kind` import, from whichever instance ran it. With a
 * `lockScope` the import is shared across users, so the read is the latest
 * row of the kind regardless of user (a second admin sees the running
 * import's status); without one it stays the caller's own row. The pg_locks
 * cross-check always uses the scoped key.
 */
export async function readBulkImport<S extends ImportStatus>(
  kind: string,
  userId: string,
  options: BulkImportOptions = {}
): Promise<S | null> {
  const client = await getSystemClient();
  try {
    const key = bulkImportLockKey(kind, userId, options.lockScope);
    // The lock key is the last parameter in both variants ($3 unscoped,
    // $2 scoped).
    const keyParam = options.lockScope ? '$2' : '$3';
    const where = options.lockScope
      ? 'WHERE kind = $1 ORDER BY updated_at DESC LIMIT 1'
      : 'WHERE user_id = $1 AND kind = $2';
    const params = options.lockScope ? [kind, key] : [userId, kind, key];
    const { rows }: { rows: { status: S; held: boolean }[] } =
      await client.query(
        `SELECT status, EXISTS (
         SELECT 1 FROM pg_locks l
          WHERE l.locktype = 'advisory' AND l.granted AND l.objsubid = 1
            AND l.database = (SELECT oid FROM pg_database
                               WHERE datname = current_database())
            AND ((l.classid::bigint << 32) | l.objid::bigint)
                = hashtextextended(${keyParam}, 0)
       ) AS held
       FROM system.bulk_imports ${where}`,
        params
      );
    const row = rows[0];
    if (!row) return null;
    // Scoped imports also report whether the lock is held right now, apart
    // from the recorded status: the lock outlives the final status save
    // (cleanup runs after it) and is also taken by other mutations of the
    // shared resource, such as a catalog delete. Clients keep their
    // start/delete actions off while it is held, since each would be refused.
    const lockInfo = options.lockScope ? { lockHeld: row.held } : {};
    if (row.status.isRunning && !row.held) {
      return {
        ...row.status,
        ...lockInfo,
        isRunning: false,
        status: 'failed',
        error: INTERRUPTED_IMPORT_MESSAGE,
      };
    }
    return { ...row.status, ...lockInfo };
  } finally {
    client.release();
  }
}
