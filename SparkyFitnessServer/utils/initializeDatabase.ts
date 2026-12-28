import type { PoolClient } from 'pg';
import { log } from '../config/logging.js';
import { getRawOwnerPool } from '../db/poolManager.js';
import { applyMigrations } from './dbMigrations.js';
import { applyRlsPolicies } from './applyRlsPolicies.js';
import {
  finishUnfinishedRestore,
  reopenAfterInterruptedRestore,
  restoreInProgress,
} from '../services/restoreLock.js';
import {
  retryOnConnectionError,
  type ConnectRetryOptions,
} from '../db/connectRetry.js';
import { SCHEMA_INITIALIZATION_LOCK } from '../db/schemaLock.js';

// Long enough to ride out a database restart or primary switchover while this
// instance boots, short enough that a database that is really gone still ends
// in a visible exit.
const bootConnectRetry: ConnectRetryOptions = {
  windowMs: 60_000,
  initialDelayMs: 500,
  maxDelayMs: 5_000,
  message: 'Database not reachable yet',
};

/**
 * Serializes schema initialization across server instances on one connection.
 * Keep schema startup work here and use the same client, so it cannot
 * continue on another connection after the lock-owning session is lost.
 */
async function initializeDatabase(): Promise<void> {
  // Best effort: a database left closed by an interrupted restore would
  // otherwise refuse this boot. Some setups give the owner no access to the
  // maintenance database; boot goes on and reports its own error.
  await reopenAfterInterruptedRestore().catch((error) =>
    log('debug', 'Skipped the interrupted-restore check:', error)
  );
  // Straight from the pool: getSystemClient's own shorter request retry
  // would run inside this one.
  const client: PoolClient = await retryOnConnectionError(
    () => getRawOwnerPool().connect(),
    bootConnectRetry
  );
  let destroyClient = true;
  try {
    // An instance that vanishes without closing its connection (node loss,
    // network partition) keeps holding the lock until PostgreSQL notices the
    // dead session. Server-side keepalives bound that to about a minute once
    // the session is idle, instead of the operating system default of hours;
    // a statement it was already running finishes first.
    await client.query(
      'SET tcp_keepalives_idle = 30; SET tcp_keepalives_interval = 10; SET tcp_keepalives_count = 3'
    );
    log('info', 'Waiting for the database initialization lock...');
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [
      SCHEMA_INITIALIZATION_LOCK,
    ]);
    await applyMigrations(client);
    await applyRlsPolicies(client);
    const { rows } = await client.query<{ unlocked: boolean }>(
      'SELECT pg_advisory_unlock(hashtext($1)) AS unlocked',
      [SCHEMA_INITIALIZATION_LOCK]
    );
    if (rows[0]?.unlocked !== true) {
      throw new Error('Failed to release the schema initialization lock.');
    }
    destroyClient = false;
  } finally {
    client.release(destroyClient);
  }
  // A restore whose lock was lost after its data went in keeps every instance
  // from writing until one finishes it; a start does so at the latest. Best
  // effort, as above: while the mark stays, the restore check retries it and
  // logs why it failed.
  await finishUnfinishedRestore().catch((error) =>
    log('debug', 'Skipped finishing an unfinished restore:', error)
  );
  // Another instance may hold the lock now: a check sets this one looking
  // again on its own while the mark stays, with no traffic needed.
  await restoreInProgress().catch(() => {});
}

export { initializeDatabase };
