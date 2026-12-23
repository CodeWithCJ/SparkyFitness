import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { log } from '../config/logging.js';
import { throwIfWorkAborted } from '../utils/abortScope.js';
import { getClient } from './poolManager.js';

// Promise queries only. pg's callback and streaming overloads can return
// before the work on the connection is complete.
export interface DatabaseClient {
  query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<Row>>;
}

// Also compatible with an explicitly managed pg client after BEGIN. Check
// the live status before taking a transaction-scoped lock.
export type TransactionClient = DatabaseClient &
  Pick<PoolClient, 'getTransactionStatus'>;

type UserContext = { targetUserId: string; actorUserId?: string };

// A legacy borrower may have returned an open transaction. PostgreSQL
// accepts another BEGIN with a warning, so our COMMIT could persist its work.
function requireIdleCheckout(client: PoolClient): PoolClient {
  if (client.getTransactionStatus() === 'I') return client;
  client.release(true);
  log(
    'error',
    'Database checkout was not idle. Discarding the connection before starting work.'
  );
  throw new Error('Database connection was not idle at checkout');
}

async function runScoped<T>(
  client: PoolClient,
  operation: (db: TransactionClient) => Promise<T>
): Promise<T> {
  let borrowed: PoolClient | undefined = client;
  let pending: Promise<void> | undefined;
  const settled = () => {
    pending = undefined;
  };

  function query<Row extends QueryResultRow = QueryResultRow>(
    ...args: [text: string, values?: unknown[]]
  ): Promise<QueryResult<Row>> {
    if (!borrowed) return Promise.reject(new Error('Database scope is closed'));
    if (pending)
      return Promise.reject(
        new Error('Only one query at a time is allowed per database client')
      );
    if (
      typeof args[0] !== 'string' ||
      (args[1] !== undefined && !Array.isArray(args[1])) ||
      args.length > 2
    ) {
      return Promise.reject(
        new TypeError('Expected SQL text and an optional array of values')
      );
    }
    // Cancellation can arrive between statements. Cleanup uses the owning
    // client directly so ROLLBACK still runs when the work has stopped.
    try {
      throwIfWorkAborted();
    } catch (error) {
      return Promise.reject(error);
    }
    const result = borrowed.query<Row>(...args);
    // Observe both outcomes before the caller resumes. The caller still
    // receives the original result or error.
    pending = result.then(settled, settled);
    return result;
  }

  function getTransactionStatus() {
    if (!borrowed) throw new Error('Database scope is closed');
    return borrowed.getTransactionStatus();
  }

  try {
    throwIfWorkAborted();
    const result = await operation({ query, getTransactionStatus });
    if (pending)
      throw new Error('Database callback returned with a pending query');
    return result;
  } finally {
    // An early rejection (e.g. Promise.all) can leave a sibling waiting
    // on SQL. Close first so its continuation cannot enqueue more work.
    borrowed = undefined;
    if (pending) await pending;
  }
}

export async function withClient<T>(
  { targetUserId, actorUserId }: UserContext,
  operation: (db: DatabaseClient) => Promise<T>
): Promise<T> {
  const client = requireIdleCheckout(
    await getClient(targetUserId, actorUserId)
  );
  let result: T;
  let discard: boolean;
  try {
    result = await runScoped(client, ({ query }) => operation({ query }));
  } finally {
    discard = client.getTransactionStatus() !== 'I';
    client.release(discard);
    if (discard) {
      log(
        'error',
        'withClient finished without an idle transaction status. Discarding the connection.'
      );
    }
  }
  // Reached only on success. A failing callback keeps its original error.
  if (discard)
    throw new Error('Database connection was not idle after withClient');
  return result;
}

// Only the pool manager can retry acquisition. Once BEGIN is sent, never
// replay the callback, even if we lose the response to COMMIT.
export async function withTransaction<T>(
  { targetUserId, actorUserId }: UserContext,
  operation: (db: TransactionClient) => Promise<T>
): Promise<T> {
  const client = requireIdleCheckout(
    await getClient(targetUserId, actorUserId)
  );
  let discard = true;
  try {
    await client.query('BEGIN');
    let result: T;
    try {
      result = await runScoped(client, operation);
      throwIfWorkAborted();
    } catch (error) {
      try {
        await client.query('ROLLBACK');
        discard = false;
      } catch {
        // Database errors can include query parameters and user data.
        log(
          'error',
          'Database ROLLBACK failed. Discarding the connection because the transaction state is unknown.'
        );
      }
      throw error;
    }
    const commit = await client.query('COMMIT');
    discard = false;
    // PostgreSQL ends an aborted transaction with ROLLBACK if a callback
    // caught a statement error and tried to continue.
    if (commit.command === 'ROLLBACK') {
      throw new Error('PostgreSQL rolled back the transaction at commit');
    }
    return result;
  } finally {
    client.release(discard);
  }
}
