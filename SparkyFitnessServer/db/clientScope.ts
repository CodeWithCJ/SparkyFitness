import type { PoolClient } from 'pg';
import { log } from '../config/logging.js';
import { throwIfWorkAborted } from '../utils/abortScope.js';
import { getClient } from './poolManager.js';

// Only the checkout owner may release the client.
export type DatabaseClient = Pick<PoolClient, 'query'>;
type UserContext = { targetUserId: string; actorUserId?: string };
type Operation<T> = (client: DatabaseClient) => Promise<T>;

export async function withClient<T>(
  { targetUserId, actorUserId }: UserContext,
  operation: Operation<T>
): Promise<T> {
  const client: PoolClient = await getClient(targetUserId, actorUserId);
  try {
    return await operation(client);
  } finally {
    client.release();
  }
}

// Only the pool manager can retry acquisition. Once BEGIN is sent, never
// replay the callback, even if we lose the response to COMMIT.
export async function withTransaction<T>(
  { targetUserId, actorUserId }: UserContext,
  operation: Operation<T>
): Promise<T> {
  const client: PoolClient = await getClient(targetUserId, actorUserId);
  let discard = true;
  try {
    await client.query('BEGIN');
    let result: T;
    try {
      throwIfWorkAborted();
      result = await operation(client);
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
