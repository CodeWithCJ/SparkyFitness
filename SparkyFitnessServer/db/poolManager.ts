import pg from 'pg';
import { log } from '../config/logging.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  getWorkAbortSignal,
  isInsideWorkScope,
  noteWorkActivity,
  throwIfWorkAborted,
} from '../utils/abortScope.js';
import {
  isWriteRequest,
  restoreInProgress,
  restoredSinceAdmitted,
} from '../services/restoreLock.js';
import { requestConnectRetry, retryOnConnectionError } from './connectRetry.js';
import { applicationName } from './applicationName.js';
import { trackPoolProgress } from './poolBusy.js';
const { Pool, types } = pg;

// Only scoped queries opt into cancellation at dispatch. Legacy transactions
// may still need to persist a rotated token or release a session lock.
export type ScopedQueryConfig = pg.QueryConfig<unknown[]> & {
  workSignal: AbortSignal;
};

export const dbContextStorage = new AsyncLocalStorage<{
  authenticatedUserId: string;
  actorIsFixed?: boolean;
}>();
// Parse numeric types
types.setTypeParser(types.builtins.NUMERIC, (value) => parseFloat(value));
// Keep DATE columns (oid 1082) as raw 'YYYY-MM-DD' calendar-day strings. The default
// parser builds a JS Date at the server process's local midnight, which then serializes
// to a UTC instant and shifts the calendar day backward on servers running ahead of UTC
// (e.g. TZ=Europe/Berlin). Returning the string keeps day values stable regardless of the
// process timezone. timestamp/timestamptz columns use different oids and are unaffected.
types.setTypeParser(types.builtins.DATE, (value) => value);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ownerPoolInstance: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let appPoolInstance: any = null;
/**
 * pg-pool listens for 'error' only on idle clients and stops on checkout, so a
 * checked-out client whose connection drops (database restart, failover)
 * emits 'error' with no listener: an uncaught exception that ends the process.
 * The caller still sees the failure on its query and the client is discarded
 * on release; this only keeps the process alive.
 */
function handleConnectionLoss(pool: pg.Pool, name: string): void {
  pool.on('connect', (client) => {
    client.on('error', (err) => {
      log('debug', `Lost a ${name} database connection`, err);
    });
  });
}
/**
 * Counts each query as progress of the surrounding work (utils/abortScope.ts),
 * so a sync writing through one connection it holds, such as a long import
 * transaction, is not taken for a stalled one. The listener is looked up per
 * call, so queries outside such work note nothing.
 */
function noteQueriesAsWorkActivity(pool: pg.Pool): void {
  pool.on('connect', (client) => {
    const query = client.query.bind(client) as (...args: unknown[]) => unknown;
    client.query = ((...args: unknown[]) => {
      noteWorkActivity();
      return query(...args);
    }) as typeof client.query;
  });
}
const RESTORED_WHILE_RUNNING =
  'A backup was restored while this work ran; it stopped so it does not write what it read before the restore.';

/**
 * A restore in place cannot end the sessions of a role the owner may not
 * signal (the app role on a reduced-privilege install), so a connection a
 * write request or job holds across it stays open. Its next query is refused
 * while a restore runs and once the restored database is in, as a new
 * connection would be. Callback and streaming queries (cursors, COPY) pass
 * unchecked, and so does ROLLBACK, so stopped work can still end its
 * transaction. COMMIT is refused like any statement: a transaction that wrote
 * before the restore began and commits after its safety backup would be
 * missing from that backup and then replaced by the load. A refused COMMIT
 * rolls the transaction back, as PostgreSQL does for a COMMIT of a failed
 * one, so a caller that commits in `finally` never returns a client with its
 * locks still held (they would keep the load waiting); a client whose
 * rollback fails is ended, so the pool drops it.
 */
function refuseHeldQueriesAfterRestore(pool: pg.Pool): void {
  pool.on('connect', (client) => {
    const query = client.query.bind(client) as (...args: unknown[]) => unknown;
    client.query = ((...args: unknown[]) => {
      if (!(isWriteRequest() || isInsideWorkScope()) || !isCheckableQuery(args))
        return query(...args);
      return refuseWorkDuringRestore({
        query: query as pg.ClientBase['query'],
      }).then(
        () => {
          // The restore probe can outlast the work that requested this query.
          if (typeof args[0] === 'object') {
            const config = args[0] as Partial<ScopedQueryConfig>;
            config.workSignal?.throwIfAborted();
          }
          return query(...args);
        },
        async (error: unknown) => {
          // Ending a client the rollback failed on makes the pool drop it
          // on release instead of handing it out mid-transaction.
          if (isCommit(args)) {
            await Promise.resolve(query('ROLLBACK')).catch(() =>
              client.end().catch(() => {})
            );
          }
          throw error;
        }
      );
    }) as typeof client.query;
  });
}

function queryText(args: unknown[]): unknown {
  const [first] = args;
  return typeof first === 'string'
    ? first
    : (first as { text?: unknown } | undefined)?.text;
}

function isCommit(args: unknown[]): boolean {
  const text = queryText(args);
  return typeof text === 'string' && /^\s*(COMMIT|END)\b/i.test(text);
}

function isCheckableQuery(args: unknown[]): boolean {
  const [first] = args;
  if (typeof args.at(-1) === 'function') return false;
  const config = first as { submit?: unknown; text?: unknown } | undefined;
  if (typeof config?.submit === 'function') return false;
  const text = queryText(args);
  return typeof text === 'string' && !/^\s*(ROLLBACK|ABORT)\b/i.test(text);
}

function createOwnerPoolInstance() {
  const newPool = new Pool({
    user: process.env.SPARKY_FITNESS_DB_USER,
    host: process.env.SPARKY_FITNESS_DB_HOST,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    // @ts-expect-error TS(2322): Type 'string | number' is not assignable to type '... Remove this comment to see the full error message
    port: process.env.SPARKY_FITNESS_DB_PORT || 5432,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    application_name: applicationName('owner'),
  });
  newPool.on('error', (err) => {
    log('error', 'Unexpected error on idle owner client', err);
  });
  handleConnectionLoss(newPool, 'owner');
  noteQueriesAsWorkActivity(newPool);
  refuseHeldQueriesAfterRestore(newPool);
  return newPool;
}
function createAppPoolInstance() {
  const newPool = new Pool({
    user: process.env.SPARKY_FITNESS_APP_DB_USER,
    host: process.env.SPARKY_FITNESS_DB_HOST,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    password: process.env.SPARKY_FITNESS_APP_DB_PASSWORD,
    // @ts-expect-error TS(2322): Type 'string | undefined' is not assignable to typ... Remove this comment to see the full error message
    port: process.env.SPARKY_FITNESS_DB_PORT || 5432,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    application_name: applicationName('app'),
  });
  newPool.on('error', (err) => {
    log('error', 'Unexpected error on idle app client', err);
  });
  handleConnectionLoss(newPool, 'app');
  noteQueriesAsWorkActivity(newPool);
  refuseHeldQueriesAfterRestore(newPool);
  trackPoolProgress(newPool);
  return newPool;
}
function _getRawOwnerPool() {
  if (!ownerPoolInstance) {
    ownerPoolInstance = createOwnerPoolInstance();
  }
  return ownerPoolInstance;
}
function _getRawAppPool() {
  if (!appPoolInstance) {
    appPoolInstance = createAppPoolInstance();
  }
  return appPoolInstance;
}
async function acquireWithAbortSignal(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  connect: () => Promise<any>,
  signal: AbortSignal | undefined
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  if (!signal) return connect();
  signal.throwIfAborted();
  let handedOff = false;
  let releasedLate = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const releaseLate = (lateClient: any) => {
    if (handedOff || releasedLate) return;
    releasedLate = true;
    lateClient.release();
  };
  const pending = connect();
  let onAbort: (() => void) | undefined;
  try {
    const client = await Promise.race([
      pending,
      new Promise<never>((_resolve, reject) => {
        onAbort = () => {
          pending.then(releaseLate, () => {});
          reject(signal.reason ?? new Error('Work aborted'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
    if (releasedLate) {
      signal.throwIfAborted();
    }
    handedOff = true;
    return client;
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

async function raceWithAbortSignal<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    throw signal.reason ?? new Error('Work aborted');
  }
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        onAbort = () => {
          promise.catch(() => {});
          reject(signal.reason ?? new Error('Work aborted'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

/**
 * Borrows a client with RLS context set for the target user and authenticated actor.
 * The caller must release it in a finally block; failed context setup discards it.
 * Connection errors while acquiring or setting the context are retried for a
 * few seconds; the caller's own statements are never retried. Refuses inside
 * work that was stopped (see utils/abortScope.ts), also when it was stopped
 * while the acquire or context setup waited.
 */
async function getClient(
  userId: string | number | null | undefined,
  authenticatedUserId: string | null = null
) {
  if (!userId) {
    throw new Error(
      'userId is required for getClient to ensure RLS is applied.'
    );
  }
  throwIfWorkAborted();
  const workSignal = getWorkAbortSignal();
  await raceWithAbortSignal(refuseWorkDuringRestore(), workSignal);
  const store = dbContextStorage.getStore();
  const actualAuthUserId =
    (store?.actorIsFixed && store.authenticatedUserId) ||
    authenticatedUserId ||
    store?.authenticatedUserId ||
    userId;
  const client = await retryOnConnectionError(
    async () => {
      const client = await acquireWithAbortSignal(
        () => _getRawAppPool().connect(),
        workSignal
      );
      if (workSignal?.aborted) {
        client.release();
        workSignal.throwIfAborted();
      }
      try {
        // PostgreSQL accepts a second BEGIN with a warning. Never set a new
        // actor's context or commit work inside a previous caller's transaction.
        if (client.getTransactionStatus() !== 'I') {
          log(
            'error',
            'Database checkout was not idle. Discarding the connection before starting work.'
          );
          throw new Error('Database connection was not idle at checkout');
        }
        await raceWithAbortSignal(
          client.query('SELECT public.set_app_context($1, $2)', [
            userId,
            actualAuthUserId,
          ]),
          workSignal
        );
        return client;
      } catch (error) {
        client.release(true);
        throw error;
      }
    },
    requestConnectRetry,
    workSignal
  );
  return unlessWorkAborted(client);
}
/**
 * Runs work whose connections all act as `actorUserId`, whatever actor the code
 * passes to getClient. Chat tools run this way so that one naming the target as
 * its own actor can't skip the Family Access checks in RLS.
 */
function withFixedActor<T>(actorUserId: string, work: () => T): T {
  return dbContextStorage.run(
    {
      ...dbContextStorage.getStore(),
      authenticatedUserId: actorUserId,
      actorIsFixed: true,
    },
    work
  );
}
async function getSystemClient() {
  throwIfWorkAborted();
  const workSignal = getWorkAbortSignal();
  await raceWithAbortSignal(refuseWorkDuringRestore(), workSignal);
  const client = await retryOnConnectionError(
    () =>
      acquireWithAbortSignal(() => _getRawOwnerPool().connect(), workSignal),
    requestConnectRetry,
    workSignal
  );
  return unlessWorkAborted(client);
}
/**
 * A job, sync or write request that was already running when a restore began
 * (new write requests are refused at the door, in
 * middleware/restoreWriteFence.ts) gets no further connection, so it cannot
 * write into the restored database or race the uploads swap. A write request
 * or scheduled job still running once the restored database is in gets none
 * either, since it may write what it read before. A connection it already
 * holds is ended by the swap, or refused its next query after a restore in
 * place (refuseHeldQueriesAfterRestore).
 */
async function refuseWorkDuringRestore(
  connection?: Pick<pg.ClientBase, 'query'>
): Promise<void> {
  if (!isInsideWorkScope() && !isWriteRequest()) return;
  if (await restoreInProgress(connection)) {
    throw new Error(
      'A backup is being restored; this work stopped so it does not write into data being replaced.'
    );
  }
  if (restoredSinceAdmitted()) {
    throw new Error(RESTORED_WHILE_RUNNING);
  }
}
// The acquire can wait (queued behind a full pool, connect retries) past the
// moment the work was stopped or a restore began.
async function unlessWorkAborted<
  T extends Pick<pg.PoolClient, 'release' | 'query'>,
>(client: T): Promise<T> {
  const workSignal = getWorkAbortSignal();
  let inFlight = false;
  try {
    throwIfWorkAborted();
    // On the connection already held: asking the pool for another while
    // holding this one can starve a full pool.
    inFlight = true;
    await raceWithAbortSignal(refuseWorkDuringRestore(client), workSignal);
    inFlight = false;
  } catch (error) {
    if (inFlight && workSignal?.aborted) {
      client.release(true);
    } else {
      client.release();
    }
    throw error;
  }
  noteWorkActivity();
  return client;
}
// node-pg counters for the app pool, for the admin-only dev tools. Guards
// against an uninitialized pool.
function getPoolStats() {
  if (!appPoolInstance) {
    return { totalCount: 0, idleCount: 0, waitingCount: 0 };
  }
  return {
    totalCount: appPoolInstance.totalCount,
    idleCount: appPoolInstance.idleCount,
    waitingCount: appPoolInstance.waitingCount,
  };
}
async function endPool() {
  if (ownerPoolInstance) {
    log('info', 'Ending existing owner database connection pool...');
    await ownerPoolInstance.end();
    log('info', 'Existing owner database connection pool ended.');
    ownerPoolInstance = null;
  }
  if (appPoolInstance) {
    log('info', 'Ending existing app database connection pool...');
    await appPoolInstance.end();
    log('info', 'Existing app database connection pool ended.');
    appPoolInstance = null;
  }
}
async function resetPool() {
  await endPool();
  ownerPoolInstance = createOwnerPoolInstance();
  appPoolInstance = createAppPoolInstance();
  log('info', 'New database connection pools initialized.');
  return { ownerPoolInstance, appPoolInstance };
}
// Initialize the pools when the module is first loaded
ownerPoolInstance = createOwnerPoolInstance();
appPoolInstance = createAppPoolInstance();
export { endPool };
export { resetPool };
export { getClient };
/**
 * The person doing the work: inside withFixedActor that is the fixed actor,
 * otherwise `userId` itself. Chat tools use it for the actor argument of
 * services that record who made an entry.
 */
function actorUserIdFor(userId: string): string {
  const store = dbContextStorage.getStore();
  return store?.actorIsFixed ? store.authenticatedUserId : userId;
}
/**
 * The signed-in person behind the current request (inside withFixedActor, the
 * fixed actor), or `userId` outside any request. For what stays with whoever is
 * signed in after a Profile Switcher switch, such as their AI services.
 */
function signedInUserIdOr(userId: string): string {
  return dbContextStorage.getStore()?.authenticatedUserId ?? userId;
}
export { withFixedActor, actorUserIdFor, signedInUserIdOr };
export { getSystemClient };
export { getPoolStats };
export { _getRawOwnerPool as getRawOwnerPool };
export { _getRawAppPool as getRawAppPool };
export { handleConnectionLoss };
export default {
  endPool,
  resetPool,
  getClient,
  getSystemClient,
  getPoolStats,
  getRawOwnerPool: _getRawOwnerPool,
};
