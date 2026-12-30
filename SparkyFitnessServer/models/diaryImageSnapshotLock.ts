import type { TransactionClient } from '../db/clientScope.js';
import type { PoolClient } from 'pg';

/**
 * A food's or saved meal's pictures are copied onto every diary row logged from
 * it (`food_entries.images`, `food_entry_meals.images`). When the server saves
 * its own copy of a self-hosted recipe picture (#4031) it moves the diary rows
 * still holding the old value to that copy, but a diary write still in flight
 * would commit the old value after the move and keep depending on the
 * provider. The two therefore meet on one transaction-scoped advisory lock per
 * food or meal: a diary write holds it shared from before it reads the
 * pictures until it commits, and the save takes it exclusively before it
 * writes, so the save waits for writes already under way and later writes read
 * what the save stored.
 *
 * An advisory lock needs no privilege on the row. `SELECT ... FOR SHARE` would:
 * under RLS it also requires the row's UPDATE policy, so a food or meal someone
 * may only read (public, global or family-shared) would read as missing.
 */
type ImageSnapshotSource = 'food' | 'meal';

function lockKey(source: ImageSnapshotSource, id: string): string {
  // PostgreSQL compares uuids regardless of case, so the key must too: a
  // request may name a food in upper case while the save reads it from the
  // database in lower case.
  return `${source}-images:${id.toLowerCase()}`;
}

/** Taken by a diary write, inside its transaction, before it reads the pictures. */
export async function holdImageSnapshotSource(
  client: TransactionClient,
  source: ImageSnapshotSource,
  id: string
): Promise<void> {
  await client.query(
    'SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))',
    [lockKey(source, id)]
  );
}

/** Taken by the picture save, inside its transaction, before it writes. */
export async function lockImageSnapshotSource(
  client: PoolClient,
  source: ImageSnapshotSource,
  id: string
): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    lockKey(source, id),
  ]);
}

/**
 * For a transaction whose snapshot is fixed at its first statement (REPEATABLE
 * READ or SERIALIZABLE, such as the reviewed family copy): a lock taken inside
 * it would wait for a save in progress but still read the older pictures. So
 * these are session locks, taken on the connection before BEGIN, so the
 * snapshot is made after any save finished, and held until the returned
 * function releases them after COMMIT or ROLLBACK, so a later save waits for
 * the copy and then moves it. The caller must call it, and drop the connection
 * if it throws, or a pooled connection keeps holding them. Drop the
 * connection too when this function itself throws: a lock it took before the
 * one that failed stays held if releasing it failed as well.
 */
export async function holdImageSnapshotSourcesAcrossTransaction(
  client: PoolClient,
  source: ImageSnapshotSource,
  ids: Iterable<string>
): Promise<() => Promise<void>> {
  const keys = [...new Set([...ids].map((id) => lockKey(source, id)))].sort();
  const held: string[] = [];
  const release = async () => {
    let failure: unknown;
    for (const key of held.splice(0).reverse()) {
      try {
        await client.query(
          'SELECT pg_advisory_unlock_shared(hashtextextended($1, 0))',
          [key]
        );
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure !== undefined) throw failure;
  };
  try {
    for (const key of keys) {
      await client.query(
        'SELECT pg_advisory_lock_shared(hashtextextended($1, 0))',
        [key]
      );
      held.push(key);
    }
  } catch (error) {
    await release().catch(() => {});
    throw error;
  }
  return release;
}
