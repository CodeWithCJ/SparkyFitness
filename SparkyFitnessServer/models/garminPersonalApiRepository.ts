import { getClient } from '../db/poolManager.js';
import { encrypt, decrypt, ENCRYPTION_KEY } from '../security/encryption.js';
import { GARMIN_PROVIDER_ORDER_SQL } from './externalProviderRepository.js';
import {
  GARMIN_PERSONAL_PROVIDER_TYPE,
  GARMIN_PROVIDER_TYPE,
  GARMIN_PROVIDER_TYPES,
} from '@workspace/shared';

/**
 * The person's Garmin connection, whichever way it was made. Both kinds share
 * one Garmin provider row per user (regardless of its display name), so
 * connecting one way replaces the other.
 */
export interface GarminConnection {
  providerType: string;
  /** garminconnect's tokens, for a sign-in connection. */
  garthDump: string | null;
  /** The Personal API key, for a key connection. */
  apiKey: string | null;
  /** The 24-hour token Garmin traded the key for. */
  accessToken: string | null;
  tokenExpiresAt: Date | null;
}

export interface PersonalApiToken {
  accessToken: string;
  expiresAt: Date;
}

interface EncryptedColumn {
  encrypted: string | null;
  iv: string | null;
  tag: string | null;
}

async function decryptColumn(column: EncryptedColumn): Promise<string | null> {
  if (!column.encrypted || !column.iv || !column.tag) return null;
  return decrypt(column.encrypted, column.iv, column.tag, ENCRYPTION_KEY);
}

const CONNECTION_COLUMNS = `provider_type, token_expires_at,
  encrypted_garth_dump, garth_dump_iv, garth_dump_tag,
  encrypted_app_key, app_key_iv, app_key_tag,
  encrypted_access_token, access_token_iv, access_token_tag`;

interface ConnectionRow {
  provider_type: string;
  token_expires_at: Date | null;
  encrypted_garth_dump: string | null;
  garth_dump_iv: string | null;
  garth_dump_tag: string | null;
  encrypted_app_key: string | null;
  app_key_iv: string | null;
  app_key_tag: string | null;
  encrypted_access_token: string | null;
  access_token_iv: string | null;
  access_token_tag: string | null;
}

async function toConnection(row: ConnectionRow): Promise<GarminConnection> {
  return {
    providerType: row.provider_type,
    tokenExpiresAt: row.token_expires_at,
    garthDump: await decryptColumn({
      encrypted: row.encrypted_garth_dump,
      iv: row.garth_dump_iv,
      tag: row.garth_dump_tag,
    }),
    apiKey: await decryptColumn({
      encrypted: row.encrypted_app_key,
      iv: row.app_key_iv,
      tag: row.app_key_tag,
    }),
    accessToken: await decryptColumn({
      encrypted: row.encrypted_access_token,
      iv: row.access_token_iv,
      tag: row.access_token_tag,
    }),
  };
}

/** The person's own active Garmin connection, or null. */
export async function getGarminConnection(
  userId: string
): Promise<GarminConnection | null> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT ${CONNECTION_COLUMNS}
       FROM external_data_providers
       WHERE user_id = $1 AND is_public = FALSE AND provider_type = ANY($2::text[]) AND is_active = TRUE
       ORDER BY ${GARMIN_PROVIDER_ORDER_SQL}
       LIMIT 1`,
      [userId, [...GARMIN_PROVIDER_TYPES]]
    );
    const rows = result.rows as ConnectionRow[];
    return rows[0] ? toConnection(rows[0]) : null;
  } finally {
    client.release();
  }
}

/**
 * Garmin refused the stored key (deleted, replaced or expired in Garmin
 * Connect). Thrown by an `exchange` so the stored token is cleared and the
 * connection reads as needing a new key until one is connected.
 */
export class PersonalApiKeyRefusedError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PersonalApiKeyRefusedError';
  }
}

/**
 * Hands the Personal API connection to `exchange` with the row locked, and
 * stores the token it returns. Overlapping syncs then wait for one exchange
 * and reuse its token instead of each trading the key again. `exchange`
 * receives the stored connection and returns null to keep the stored token.
 */
export async function refreshPersonalApiToken(
  userId: string,
  exchange: (connection: GarminConnection) => Promise<PersonalApiToken | null>
): Promise<PersonalApiToken | null> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    try {
      const result = await client.query(
        `SELECT id, ${CONNECTION_COLUMNS}
         FROM external_data_providers
         WHERE user_id = $1 AND is_public = FALSE AND provider_type = $2 AND is_active = TRUE
         ORDER BY ${GARMIN_PROVIDER_ORDER_SQL}
         LIMIT 1
         FOR UPDATE`,
        [userId, GARMIN_PERSONAL_PROVIDER_TYPE]
      );
      const rows = result.rows as Array<ConnectionRow & { id: string }>;
      if (!rows[0]) return null;
      const rowId = rows[0].id;
      const connection = await toConnection(rows[0]);
      let token: PersonalApiToken | null;
      try {
        token = await exchange(connection);
      } catch (error) {
        if (error instanceof PersonalApiKeyRefusedError) {
          // A connection with a key and no token is one Garmin refused:
          // connecting always stores a token, so nothing else leaves it so.
          await client.query(
            `UPDATE external_data_providers
             SET encrypted_access_token = NULL, access_token_iv = NULL,
                 access_token_tag = NULL, token_expires_at = NULL, updated_at = NOW()
             WHERE user_id = $1 AND id = $2 AND is_public = FALSE AND provider_type = $3`,
            [userId, rowId, GARMIN_PERSONAL_PROVIDER_TYPE]
          );
        }
        throw error;
      }
      if (!token) {
        return connection.accessToken && connection.tokenExpiresAt
          ? {
              accessToken: connection.accessToken,
              expiresAt: connection.tokenExpiresAt,
            }
          : null;
      }
      const encrypted = await encrypt(token.accessToken, ENCRYPTION_KEY);
      await client.query(
        `UPDATE external_data_providers
         SET encrypted_access_token = $1, access_token_iv = $2, access_token_tag = $3,
             token_expires_at = $4, updated_at = NOW()
         WHERE user_id = $5 AND id = $6 AND is_public = FALSE AND provider_type = $7`,
        [
          encrypted.encryptedText,
          encrypted.iv,
          encrypted.tag,
          token.expiresAt,
          userId,
          rowId,
          GARMIN_PERSONAL_PROVIDER_TYPE,
        ]
      );
      return token;
    } finally {
      // Commits even when the exchange throws: the transaction only holds the
      // lock, as in withProviderTokenLock.
      await client.query('COMMIT');
    }
  } finally {
    client.release();
  }
}

/**
 * Saves a Personal API connection, replacing a sign-in one if there is one:
 * its garminconnect tokens are cleared, so a later refreshed-token save from a
 * sync still running on them finds nothing to replace.
 */
export async function saveGarminPersonalApiConnection(
  userId: string,
  apiKey: string,
  token: PersonalApiToken
) {
  const key = await encrypt(apiKey, ENCRYPTION_KEY);
  const access = await encrypt(token.accessToken, ENCRYPTION_KEY);
  const client = await getClient(userId);
  let destroyClient = false;
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('garmin_provider:' || $1::text))",
      [userId]
    );
    // A key does not say which Garmin account it belongs to, and it cannot
    // send water, so the water-push opt-in and the ledger of water sent to the
    // previous connection go with the replacement, in the same transaction: a
    // failed save leaves the old connection and its ledger as they were.
    await client.query(
      `INSERT INTO user_preferences (
         user_id, garmin_push_water, created_at, updated_at
       ) VALUES ($1, FALSE, now(), now())
       ON CONFLICT (user_id) DO UPDATE SET
         garmin_push_water = FALSE, updated_at = now()`,
      [userId]
    );
    await client.query('DELETE FROM garmin_water_pushes WHERE user_id = $1', [
      userId,
    ]);
    const existing = await client.query(
      `SELECT id
       FROM external_data_providers
       WHERE user_id = $1 AND is_public = FALSE AND provider_type = ANY($2::text[])
       ORDER BY ${GARMIN_PROVIDER_ORDER_SQL}
       LIMIT 1
       FOR UPDATE`,
      [userId, [...GARMIN_PROVIDER_TYPES]]
    );
    if (existing.rows[0]?.id) {
      const updated = await client.query(
        `UPDATE external_data_providers
         SET provider_type = $1,
             is_active = TRUE,
             encrypted_app_key = $2,
             app_key_iv = $3,
             app_key_tag = $4,
             encrypted_access_token = $5,
             access_token_iv = $6,
             access_token_tag = $7,
             token_expires_at = $8,
             encrypted_garth_dump = NULL,
             garth_dump_iv = NULL,
             garth_dump_tag = NULL,
             updated_at = NOW()
         WHERE id = $9 AND user_id = $10 AND is_public = FALSE AND provider_type = ANY($11::text[])
         RETURNING id, provider_name, provider_type, user_id, is_active,
                   base_url, is_public, sync_frequency, sort_order,
                   token_expires_at, external_user_id, created_at, updated_at`,
        [
          GARMIN_PERSONAL_PROVIDER_TYPE,
          key.encryptedText,
          key.iv,
          key.tag,
          access.encryptedText,
          access.iv,
          access.tag,
          token.expiresAt,
          existing.rows[0].id,
          userId,
          [...GARMIN_PROVIDER_TYPES],
        ]
      );
      if (!updated.rows[0]) {
        throw new Error(
          'Garmin provider was concurrently modified or removed.'
        );
      }
      await client.query('COMMIT');
      return updated.rows[0];
    }

    const occupied = await client.query(
      'SELECT provider_name FROM external_data_providers WHERE user_id = $1',
      [userId]
    );
    const taken = new Set(
      occupied.rows.map((r: { provider_name: string }) => r.provider_name)
    );
    let savedRow: Record<string, unknown> | undefined;
    let suffix = 2;
    for (let attempt = 0; attempt < 100; attempt++) {
      let candidate = attempt === 0 && !taken.has('garmin') ? 'garmin' : '';
      while (!candidate || taken.has(candidate)) {
        candidate = `garmin (${suffix++})`;
      }
      const { rows } = await client.query(
        `INSERT INTO external_data_providers (
           provider_name, provider_type, user_id, is_active, base_url, is_public,
           encrypted_app_key, app_key_iv, app_key_tag,
           encrypted_access_token, access_token_iv, access_token_tag,
           token_expires_at, external_user_id, sync_frequency, created_at, updated_at
         ) VALUES (
           $1, $2, $3, TRUE, 'https://connect.garmin.com', FALSE,
           $4, $5, $6, $7, $8, $9, $10, $11, 'manual', NOW(), NOW()
         )
         ON CONFLICT (user_id, provider_name) DO NOTHING
         RETURNING id, provider_name, provider_type, user_id, is_active,
                   base_url, is_public, sync_frequency, sort_order,
                   token_expires_at, external_user_id, created_at, updated_at`,
        [
          candidate,
          GARMIN_PERSONAL_PROVIDER_TYPE,
          userId,
          key.encryptedText,
          key.iv,
          key.tag,
          access.encryptedText,
          access.iv,
          access.tag,
          token.expiresAt,
          `garmin_user_${userId}`,
        ]
      );
      if (rows[0]) {
        savedRow = rows[0];
        break;
      }
      // Remember names occupied by concurrent or RLS-hidden rows (e.g. inactive global providers).
      taken.add(candidate);
    }
    if (!savedRow) {
      throw new Error(
        'Could not allocate a unique provider name for Garmin Personal API connection.'
      );
    }
    await client.query('COMMIT');
    return savedRow;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      destroyClient = true;
    }
    throw error;
  } finally {
    client.release(destroyClient || undefined);
  }
}

/**
 * Drops the Personal API key and token that a sign-in connection replaced, so
 * no credential of the old connection type stays in storage. Only a row that
 * is no longer a Personal API connection is touched.
 */
export async function clearGarminPersonalApiCredentials(userId: string) {
  const client = await getClient(userId);
  try {
    await client.query(
      `UPDATE external_data_providers
       SET encrypted_app_key = NULL, app_key_iv = NULL, app_key_tag = NULL,
           encrypted_access_token = NULL, access_token_iv = NULL,
           access_token_tag = NULL
       WHERE user_id = $1 AND is_public = FALSE AND provider_type = $2`,
      [userId, GARMIN_PROVIDER_TYPE]
    );
  } finally {
    client.release();
  }
}
