import type { PoolClient } from 'pg';
import { getSystemClient } from '../db/poolManager.js';

/**
 * SQL for account management (#3006). Everything here runs on the system client,
 * which bypasses RLS: the calling service decides who may do what.
 */

export async function withSystemClient<T>(
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client: PoolClient = await getSystemClient();
  try {
    return await work(client);
  } finally {
    client.release();
  }
}

export async function withSystemTransaction<T>(
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  return withSystemClient(async (client) => {
    await client.query('BEGIN');
    try {
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  });
}

export interface AccountIdentity {
  id: string;
  email: string;
  email_verified: boolean;
  role: string | null;
  banned: boolean | null;
  full_name: string | null;
  date_of_birth: string | null;
  is_restricted_child: boolean;
}

const IDENTITY_SQL = `
  SELECT u.id, u.email, u.email_verified, u.role, u.banned, p.full_name,
         p.date_of_birth, public.is_restricted_child(u.id) AS is_restricted_child
    FROM "user" u
    LEFT JOIN profiles p ON p.id = u.id`;

/** A caller already holding a client passes it, so no second one is taken. */
export async function findIdentityById(
  userId: string,
  held?: PoolClient
): Promise<AccountIdentity | null> {
  const read = async (client: PoolClient) => {
    const { rows } = await client.query<AccountIdentity>(
      `${IDENTITY_SQL} WHERE u.id = $1`,
      [userId]
    );
    return rows[0] ?? null;
  };
  return held ? read(held) : withSystemClient(read);
}

export async function findIdentityByEmail(
  email: string
): Promise<AccountIdentity | null> {
  return withSystemClient(async (client) => {
    const { rows } = await client.query<AccountIdentity>(
      `${IDENTITY_SQL} WHERE LOWER(u.email) = LOWER($1) LIMIT 1`,
      [email]
    );
    return rows[0] ?? null;
  });
}
