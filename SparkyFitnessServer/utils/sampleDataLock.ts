import type { PoolClient } from 'pg';

/**
 * Advisory transaction lock shared by sample-data cleanup and journal writes.
 * A sample reset/removal holds it while deleting journal rows, and journal
 * mutations take it before touching entries/photos, so a photo cannot be
 * attached between cleanup's photo capture and its journal-entry delete.
 */
export async function lockSampleDataAccount(
  client: PoolClient,
  userId: string
): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `sparkyfitness:sample:${userId}`,
  ]);
}
