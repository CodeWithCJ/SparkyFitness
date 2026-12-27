/**
 * Creates the mobile app may repeat (#4263): it picks the row's id itself, so
 * what it saves offline can already refer to it, and sends the create again
 * when a reply was lost. A repeat answers with the stored row.
 */
import type { PoolClient, QueryResultRow } from 'pg';
import { getClient } from '../db/poolManager.js';

/** The person's own row under `id`, if there is one. */
export async function findOwnRow<T extends QueryResultRow>(
  userId: string,
  table: string,
  columns: string,
  id: string
): Promise<T | null> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT ${columns} FROM ${table} WHERE id = $1 AND user_id = $2`,
      [id, userId]
    );
    return (result.rows[0] as T | undefined) ?? null;
  } finally {
    client.release();
  }
}

/**
 * What an `ON CONFLICT (id) DO NOTHING` insert that wrote nothing answers:
 * the row an identical request just made. An id in use by anyone else is
 * refused without saying whose it is.
 */
export async function storedRowForTakenId<T extends QueryResultRow>(
  client: PoolClient,
  userId: string,
  table: string,
  columns: string,
  id: string | undefined
): Promise<T> {
  const result = await client.query(
    `SELECT ${columns} FROM ${table} WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  const row = result.rows[0] as T | undefined;
  if (row) return row;
  throw Object.assign(new Error('This id is already in use.'), {
    statusCode: 409,
  });
}
