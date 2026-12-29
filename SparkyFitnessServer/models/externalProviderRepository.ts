import type { PoolClient } from 'pg';
import {
  GARMIN_PROVIDER_TYPES,
  MCP_SERVER_PROVIDER_TYPE,
  type McpServerOptions,
} from '@workspace/shared';
import { getClient, getSystemClient } from '../db/poolManager.js';
import { encrypt, decrypt, ENCRYPTION_KEY } from '../security/encryption.js';
import { log } from '../config/logging.js';

/**
 * Runs a provider's token refresh inside a transaction so the caller's
 * `SELECT ... FOR UPDATE` on its external_data_providers row makes concurrent
 * refreshes for that row wait. The next refresher then reads the token the
 * previous one saved instead of a refresh token the provider already rotated.
 *
 * Always commits, even when `refresh` throws: the transaction only holds the
 * lock, and writes keep taking effect as they would without it (a refresh that
 * clears tokens before throwing still clears them).
 */
async function withProviderTokenLock<T>(
  client: PoolClient,
  refresh: () => Promise<T>
): Promise<T> {
  await client.query('BEGIN');
  try {
    return await refresh();
  } finally {
    await client.query('COMMIT');
  }
}
export interface ExpectedGarminLink {
  providerId?: string;
  externalUserId?: string | null;
}

/**
 * Deterministic ordering for selecting a user's canonical Garmin provider row
 * across lookup, pinning, token refresh, and Personal API updates.
 */
export const GARMIN_PROVIDER_ORDER_SQL =
  'is_active DESC NULLS LAST, updated_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC';

/**
 * Reads the caller's own Garmin provider row and, when its stored
 * `external_user_id` is still an unverified generic/null value and the caller
 * asks to assign a generation id, promotes `external_user_id` under the same
 * `SELECT ... FOR UPDATE` row lock. This eliminates any window where a
 * concurrent relink between reading the entry snapshot and assigning a
 * generation could be silently adopted as the send's starting account.
 */
async function pinOwnGarminProviderSnapshot(
  userId: string,
  generationExternalUserId: string,
  shouldAssignGeneration: (
    storedExternalUserId: string | null,
    garthDump: string
  ) => boolean
): Promise<{
  id: string;
  user_id: string;
  external_user_id: string | null;
  garth_dump: string;
} | null> {
  const client = await getClient(userId, userId);
  try {
    return await withProviderTokenLock(client, async () => {
      const { rows } = await client.query(
        `SELECT id, user_id, external_user_id, encrypted_garth_dump, garth_dump_iv, garth_dump_tag
         FROM external_data_providers
         WHERE user_id = $1
           AND is_public = FALSE
           AND provider_type = ANY($2::text[])
         ORDER BY ${GARMIN_PROVIDER_ORDER_SQL}
         LIMIT 1
         FOR UPDATE`,
        [userId, [...GARMIN_PROVIDER_TYPES]]
      );
      const row = rows[0];
      if (
        !row?.id ||
        !row.encrypted_garth_dump ||
        !row.garth_dump_iv ||
        !row.garth_dump_tag
      ) {
        return null;
      }
      let decryptedGarthDump: string | null;
      try {
        decryptedGarthDump = await decrypt(
          row.encrypted_garth_dump,
          row.garth_dump_iv,
          row.garth_dump_tag,
          ENCRYPTION_KEY
        );
      } catch (e) {
        log('error', 'Error decrypting garth_dump for provider:', row.id, e);
        return null;
      }
      if (!decryptedGarthDump) {
        return null;
      }
      const currentExternalUserId =
        typeof row.external_user_id === 'string' ? row.external_user_id : null;
      const syntheticExternalUserId = `garmin_user_${userId}`;
      const isAssignable =
        currentExternalUserId === null ||
        currentExternalUserId === '' ||
        currentExternalUserId === syntheticExternalUserId;
      let nextExternalUserId = currentExternalUserId;
      if (
        isAssignable &&
        shouldAssignGeneration(currentExternalUserId, decryptedGarthDump)
      ) {
        await client.query(
          `UPDATE external_data_providers
           SET external_user_id = $1, updated_at = NOW()
           WHERE id = $2`,
          [generationExternalUserId, row.id]
        );
        nextExternalUserId = generationExternalUserId;
      }
      return {
        id: String(row.id),
        user_id: String(row.user_id),
        external_user_id: nextExternalUserId,
        garth_dump: decryptedGarthDump,
      };
    });
  } finally {
    client.release();
  }
}

/**
 * Saves Garmin tokens that the Garmin service refreshed during a request, but
 * only if the stored tokens are still the ones that request sent. A slower
 * request that started from older tokens would otherwise overwrite newer ones
 * saved in the meantime. When `expectedLink` is given, the save is also scoped
 * to that provider row and external_user_id so an in-flight batch can never
 * overwrite a newly linked account. Returns whether the tokens were saved.
 */
async function replaceGarminTokensIfUnchanged(
  userId: string,
  sentTokens: string,
  update: {
    encrypted_garth_dump: string | null;
    garth_dump_iv: string | null;
    garth_dump_tag: string | null;
    token_expires_at: Date | null;
    external_user_id: string;
  },
  expectedLink?: ExpectedGarminLink
): Promise<boolean> {
  const client = await getClient(userId);
  try {
    return await withProviderTokenLock(client, async () => {
      const { rows } = expectedLink?.providerId
        ? await client.query(
            `SELECT id, external_user_id, encrypted_garth_dump, garth_dump_iv, garth_dump_tag
             FROM external_data_providers
             WHERE user_id = $1 AND is_public = FALSE AND provider_type IN ('garmin', 'garmin_personal') AND id = $2
             FOR UPDATE`,
            [userId, expectedLink.providerId]
          )
        : await client.query(
            `SELECT id, external_user_id, encrypted_garth_dump, garth_dump_iv, garth_dump_tag
             FROM external_data_providers
             WHERE user_id = $1 AND is_public = FALSE AND provider_type IN ('garmin', 'garmin_personal')
             ORDER BY ${GARMIN_PROVIDER_ORDER_SQL}
             LIMIT 1
             FOR UPDATE`,
            [userId]
          );
      const row = rows[0];
      if (!row?.encrypted_garth_dump) return false;
      if (
        expectedLink?.providerId &&
        String(row.id) !== String(expectedLink.providerId)
      ) {
        return false;
      }
      if (
        expectedLink?.externalUserId !== undefined &&
        (row.external_user_id ?? null) !== expectedLink.externalUserId
      ) {
        return false;
      }
      const storedTokens = await decrypt(
        row.encrypted_garth_dump,
        row.garth_dump_iv,
        row.garth_dump_tag,
        ENCRYPTION_KEY
      );
      if (storedTokens !== sentTokens) return false;
      // Never downgrade an existing link's external_user_id back to the generic
      // synthetic fallback, and preserve a per-link synthetic generation id
      // (`garmin_user_<userId>_<uuid>`) across refreshes so concurrent sends can
      // distinguish a same-link refresh from an explicit relink.
      const syntheticExternalUserId = `garmin_user_${userId}`;
      const isPerLinkSyntheticId =
        typeof row.external_user_id === 'string' &&
        row.external_user_id.startsWith(`${syntheticExternalUserId}_`);
      const nextExternalUserId =
        isPerLinkSyntheticId ||
        (update.external_user_id === syntheticExternalUserId &&
          typeof row.external_user_id === 'string' &&
          row.external_user_id.length > 0 &&
          row.external_user_id !== syntheticExternalUserId)
          ? row.external_user_id
          : update.external_user_id;
      await client.query(
        `UPDATE external_data_providers
         SET encrypted_garth_dump = $1, garth_dump_iv = $2, garth_dump_tag = $3,
             token_expires_at = $4, external_user_id = $5, updated_at = NOW()
         WHERE id = $6`,
        [
          update.encrypted_garth_dump,
          update.garth_dump_iv,
          update.garth_dump_tag,
          update.token_expires_at,
          nextExternalUserId,
          row.id,
        ]
      );
      return true;
    });
  } finally {
    client.release();
  }
}
async function getExternalDataProviders(
  targetUserId: string,
  authenticatedUserId?: string
) {
  const actorUserId = authenticatedUserId ?? targetUserId;
  const client = await getClient(targetUserId, authenticatedUserId ?? null);
  try {
    const result = await client.query(
      `SELECT edp.id, edp.user_id, edp.provider_name, edp.provider_type, edp.is_active, edp.base_url, 
              edp.is_public,
              edp.encrypted_access_token, edp.sync_frequency, edp.sort_order,
              CASE WHEN edp.user_id = $3 THEN edp.last_sync_at END AS last_sync_at,
              edp.encrypted_app_id, edp.app_id_iv, edp.app_id_tag,
              edp.encrypted_app_key, edp.app_key_iv, edp.app_key_tag,
              ept.is_strictly_private, ept.categories, ept.required_fields, ept.field_labels, ept.supports_barcode
       FROM external_data_providers edp
       LEFT JOIN external_provider_types ept ON edp.provider_type = ept.id
       WHERE (
         edp.user_id = $1
         OR (edp.is_public = TRUE AND edp.is_active = TRUE)
         OR (edp.is_public = FALSE AND edp.is_active = TRUE AND public.has_family_access(edp.user_id, 'share_external_providers') AND ept.is_strictly_private = FALSE)
       )
       AND edp.provider_type <> $2
       ORDER BY edp.sort_order ASC NULLS LAST, edp.created_at DESC`,
      [targetUserId, MCP_SERVER_PROVIDER_TYPE, actorUserId]
    );
    // log('debug', `getExternalDataProviders: Raw query results for user ${userId}:`, result.rows);
    const providers = await Promise.all(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      result.rows.map(async (row: any) => {
        let decryptedAppId = null;
        let decryptedAppKey = null;
        if (row.encrypted_app_id && row.app_id_iv && row.app_id_tag) {
          try {
            decryptedAppId = await decrypt(
              row.encrypted_app_id,
              row.app_id_iv,
              row.app_id_tag,
              ENCRYPTION_KEY
            );
          } catch (e) {
            log('error', 'Error decrypting app_id for provider:', row.id, e);
          }
        }
        if (row.encrypted_app_key && row.app_key_iv && row.app_key_tag) {
          try {
            decryptedAppKey = await decrypt(
              row.encrypted_app_key,
              row.app_key_iv,
              row.app_key_tag,
              ENCRYPTION_KEY
            );
          } catch (e) {
            log('error', 'Error decrypting app_key for provider:', row.id, e);
          }
        }

        return {
          ...row,
          app_id: decryptedAppId,
          app_key: decryptedAppKey,
          has_token: !!row.encrypted_access_token,
        };
      })
    );
    return providers;
  } finally {
    client.release();
  }
}

async function getExternalDataProvidersByUserId(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  viewerUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  targetUserId: any
) {
  // Keep the requested data owner in app.user_id while RLS evaluates sharing
  // against the actual logged-in actor in app.authenticated_user_id.
  const client = await getClient(targetUserId, viewerUserId);
  try {
    const result = await client.query(
      `SELECT
        edp.id, edp.user_id, edp.provider_name, edp.provider_type, edp.is_active, edp.base_url, edp.is_public, edp.sync_frequency,
        edp.encrypted_app_id, edp.app_id_iv, edp.app_id_tag,
        edp.encrypted_app_key, edp.app_key_iv, edp.app_key_tag,
        edp.token_expires_at, edp.external_user_id,
        edp.encrypted_garth_dump, edp.garth_dump_iv, edp.garth_dump_tag,
        edp.encrypted_access_token, -- Include encrypted_access_token
        ept.is_strictly_private, ept.categories, ept.required_fields, ept.field_labels, ept.supports_barcode
        FROM external_data_providers edp
        LEFT JOIN external_provider_types ept ON edp.provider_type = ept.id
        WHERE edp.user_id = $1
        AND edp.provider_type <> $2
        ORDER BY edp.created_at DESC`,
      [targetUserId, MCP_SERVER_PROVIDER_TYPE]
    );
    const providers = await Promise.all(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      result.rows.map(async (row: any) => {
        let decryptedAppId = null;
        let decryptedAppKey = null;
        let decryptedGarthDump = null;
        if (row.encrypted_app_id && row.app_id_iv && row.app_id_tag) {
          try {
            decryptedAppId = await decrypt(
              row.encrypted_app_id,
              row.app_id_iv,
              row.app_id_tag,
              ENCRYPTION_KEY
            );
          } catch (e) {
            log('error', 'Error decrypting app_id for provider:', row.id, e);
          }
        }
        if (row.encrypted_app_key && row.app_key_iv && row.app_key_tag) {
          try {
            decryptedAppKey = await decrypt(
              row.encrypted_app_key,
              row.app_key_iv,
              row.app_key_tag,
              ENCRYPTION_KEY
            );
          } catch (e) {
            log('error', 'Error decrypting app_key for provider:', row.id, e);
          }
        }
        if (
          row.encrypted_garth_dump &&
          row.garth_dump_iv &&
          row.garth_dump_tag
        ) {
          try {
            decryptedGarthDump = await decrypt(
              row.encrypted_garth_dump,
              row.garth_dump_iv,
              row.garth_dump_tag,
              ENCRYPTION_KEY
            );
          } catch (e) {
            log(
              'error',
              'Error decrypting garth_dump for provider:',
              row.id,
              e
            );
          }
        }
        return {
          id: row.id,
          provider_name: row.provider_name,
          provider_type: row.provider_type,
          user_id: row.user_id,
          is_public: row.is_public,
          app_id: decryptedAppId,
          app_key: decryptedAppKey,
          token_expires_at: row.token_expires_at,
          external_user_id: row.external_user_id,
          garth_dump: decryptedGarthDump,
          is_active: row.is_active,
          base_url: row.base_url,
          sync_frequency: row.sync_frequency,
          has_token: !!row.encrypted_access_token, // Add has_token property
          is_strictly_private: !!row.is_strictly_private,
          categories: row.categories,
          required_fields: row.required_fields,
          field_labels: row.field_labels,
        };
      })
    );
    return providers;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function createExternalDataProvider(providerData: any) {
  const client = await getClient(providerData.user_id); // User-specific operation
  try {
    const {
      provider_name,
      provider_type,
      user_id,
      is_active,
      base_url,
      app_id,
      app_key,
      token_expires_at,
      external_user_id,
      encrypted_garth_dump,
      garth_dump_iv,
      garth_dump_tag,
    } = providerData;
    let encryptedAppId = null;
    let appIdIv = null;
    let appIdTag = null;
    if (app_id) {
      const encrypted = await encrypt(app_id, ENCRYPTION_KEY);
      encryptedAppId = encrypted.encryptedText;
      appIdIv = encrypted.iv;
      appIdTag = encrypted.tag;
    }
    let encryptedAppKey = null;
    let appKeyIv = null;
    let appKeyTag = null;
    if (app_key) {
      const encrypted = await encrypt(app_key, ENCRYPTION_KEY);
      encryptedAppKey = encrypted.encryptedText;
      appKeyIv = encrypted.iv;
      appKeyTag = encrypted.tag;
    }
    const result = await client.query(
      `INSERT INTO external_data_providers (
        provider_name, provider_type, user_id, is_active, base_url, is_public,
        encrypted_app_id, app_id_iv, app_id_tag,
        encrypted_app_key, app_key_iv, app_key_tag,
        token_expires_at, external_user_id,
        encrypted_garth_dump, garth_dump_iv, garth_dump_tag,
        sync_frequency, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, now(), now())
      RETURNING id, provider_name, provider_type, user_id, is_active,
                base_url, is_public, sync_frequency, sort_order,
                token_expires_at, external_user_id, created_at, updated_at`,
      [
        provider_name,
        provider_type,
        user_id,
        is_active,
        base_url,
        providerData.is_public || false,
        encryptedAppId,
        appIdIv,
        appIdTag,
        encryptedAppKey,
        appKeyIv,
        appKeyTag,
        token_expires_at,
        external_user_id,
        encrypted_garth_dump,
        garth_dump_iv,
        garth_dump_tag,
        providerData.sync_frequency || 'manual',
      ]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

/**
 * Atomically links or updates a user's Garmin Connect provider under a
 * per-owner advisory lock so simultaneous logins produce a single Garmin row,
 * preserve any user-chosen display name, reset water-push state when switching
 * Garmin accounts, retire any previous Personal API credentials, and never
 * overwrite a concurrently retyped or unrelated provider named 'garmin'.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function upsertGarminConnectProvider(providerData: any) {
  const {
    user_id,
    provider_type = 'garmin',
    is_active = true,
    base_url = 'https://connect.garmin.com',
    token_expires_at = null,
    external_user_id = null,
    encrypted_garth_dump = null,
    garth_dump_iv = null,
    garth_dump_tag = null,
    sync_frequency = 'manual',
  } = providerData;
  const client = await getClient(user_id);
  let destroyClient = false;
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('garmin_provider:' || $1::text))",
      [user_id]
    );
    const existing = await client.query(
      `SELECT id, external_user_id
       FROM external_data_providers
       WHERE user_id = $1 AND is_public = FALSE AND provider_type = ANY($2::text[])
       ORDER BY ${GARMIN_PROVIDER_ORDER_SQL}
       LIMIT 1
       FOR UPDATE`,
      [user_id, [...GARMIN_PROVIDER_TYPES]]
    );
    if (existing.rows[0]?.id) {
      const existingExternalUserId = existing.rows[0].external_user_id;
      if (
        existingExternalUserId &&
        external_user_id &&
        existingExternalUserId !== external_user_id
      ) {
        // A different Garmin account: what was sent, and the opt-in to send,
        // belonged to the old one. Reset atomically in the same transaction.
        await client.query(
          `INSERT INTO user_preferences (
             user_id, garmin_push_water, created_at, updated_at
           ) VALUES ($1, FALSE, now(), now())
           ON CONFLICT (user_id) DO UPDATE SET
             garmin_push_water = FALSE, updated_at = now()`,
          [user_id]
        );
        await client.query(
          'DELETE FROM garmin_water_pushes WHERE user_id = $1',
          [user_id]
        );
      }
      const updated = await client.query(
        `UPDATE external_data_providers
         SET provider_type = $1,
             is_active = $2,
             base_url = $3,
             token_expires_at = $4,
             external_user_id = $5,
             encrypted_garth_dump = $6,
             garth_dump_iv = $7,
             garth_dump_tag = $8,
             encrypted_app_key = NULL,
             app_key_iv = NULL,
             app_key_tag = NULL,
             encrypted_access_token = NULL,
             access_token_iv = NULL,
             access_token_tag = NULL,
             updated_at = NOW()
         WHERE id = $9 AND user_id = $10 AND is_public = FALSE AND provider_type = ANY($11::text[])
         RETURNING id, provider_name, provider_type, user_id, is_active,
                   base_url, is_public, sync_frequency, sort_order,
                   token_expires_at, external_user_id, created_at, updated_at`,
        [
          provider_type,
          is_active,
          base_url,
          token_expires_at,
          external_user_id,
          encrypted_garth_dump,
          garth_dump_iv,
          garth_dump_tag,
          existing.rows[0].id,
          user_id,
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
      [user_id]
    );
    const taken = new Set(
      occupied.rows.map((r: { provider_name: string }) => r.provider_name)
    );
    let suffix = 2;
    for (let attempt = 0; attempt < 100; attempt++) {
      let candidate = attempt === 0 && !taken.has('garmin') ? 'garmin' : '';
      while (!candidate || taken.has(candidate)) {
        candidate = `garmin (${suffix++})`;
      }
      const inserted = await client.query(
        `INSERT INTO external_data_providers (
          provider_name, provider_type, user_id, is_active, base_url, is_public,
          token_expires_at, external_user_id,
          encrypted_garth_dump, garth_dump_iv, garth_dump_tag,
          sync_frequency, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7, $8, $9, $10, $11, now(), now())
        ON CONFLICT (user_id, provider_name) DO NOTHING
        RETURNING id, provider_name, provider_type, user_id, is_active,
                  base_url, is_public, sync_frequency, sort_order,
                  token_expires_at, external_user_id, created_at, updated_at`,
        [
          candidate,
          provider_type,
          user_id,
          is_active,
          base_url,
          token_expires_at,
          external_user_id,
          encrypted_garth_dump,
          garth_dump_iv,
          garth_dump_tag,
          sync_frequency,
        ]
      );
      if (inserted.rows[0]) {
        await client.query('COMMIT');
        return inserted.rows[0];
      }
      // Remember names occupied by concurrent or RLS-hidden rows (e.g. inactive global providers).
      taken.add(candidate);
    }
    throw new Error(
      'Could not allocate a unique provider name for Garmin connection.'
    );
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

// Note on OFF convention: the `app_id` / `app_key` columns (encrypted per-row)
// double as OFF username / password for providers of type `openfoodfacts`. For
// other providers they are API credential fields. Callers must honor the
// mutual-exclusion rule between populated OFF credentials and
// `is_public` — see externalProviderService.
//
// updateExternalDataProvider: passing `updateData.app_id === null` (and
// similarly `app_key === null`) is an explicit request to CLEAR the stored
// credential — all three encrypted columns are nulled out. Passing
// `undefined` leaves them unchanged (COALESCE semantics).

async function updateExternalDataProvider(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  id: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updateData: any,
  // A caller already in a transaction passes its own connection.
  existingClient?: PoolClient
) {
  const client = existingClient ?? (await getClient(userId)); // User-specific operation
  try {
    let encryptedAppId = updateData.encrypted_app_id || null;
    let appIdIv = updateData.app_id_iv || null;
    let appIdTag = updateData.app_id_tag || null;
    let encryptedAppKey = updateData.encrypted_app_key || null;
    let appKeyIv = updateData.app_key_iv || null;
    let appKeyTag = updateData.app_key_tag || null;
    let clearAppId = false;
    let clearAppKey = false;
    const clearBaseUrl = updateData.base_url === null;

    const encryptedGarthDump = updateData.encrypted_garth_dump || null;
    const garthDumpIv = updateData.garth_dump_iv || null;
    const garthDumpTag = updateData.garth_dump_tag || null;

    if (updateData.app_id === null) {
      clearAppId = true;
    } else if (updateData.app_id !== undefined) {
      const encryptedId = await encrypt(updateData.app_id, ENCRYPTION_KEY);
      encryptedAppId = encryptedId.encryptedText;
      appIdIv = encryptedId.iv;
      appIdTag = encryptedId.tag;
    }
    if (updateData.app_key === null) {
      clearAppKey = true;
    } else if (updateData.app_key !== undefined) {
      const encryptedKey = await encrypt(updateData.app_key, ENCRYPTION_KEY);
      encryptedAppKey = encryptedKey.encryptedText;
      appKeyIv = encryptedKey.iv;
      appKeyTag = encryptedKey.tag;
    }
    const result = await client.query(
      `UPDATE external_data_providers SET
        provider_name = COALESCE($1, provider_name),
        provider_type = COALESCE($2, provider_type),
        is_active = COALESCE($3, is_active),
        base_url = CASE WHEN $23 THEN NULL ELSE COALESCE($4, base_url) END,
        is_public = COALESCE($5, is_public),
        encrypted_app_id = CASE WHEN $19 THEN NULL ELSE COALESCE($6, encrypted_app_id) END,
        app_id_iv = CASE WHEN $19 THEN NULL ELSE COALESCE($7, app_id_iv) END,
        app_id_tag = CASE WHEN $19 THEN NULL ELSE COALESCE($8, app_id_tag) END,
        encrypted_app_key = CASE WHEN $20 THEN NULL ELSE COALESCE($9, encrypted_app_key) END,
        app_key_iv = CASE WHEN $20 THEN NULL ELSE COALESCE($10, app_key_iv) END,
        app_key_tag = CASE WHEN $20 THEN NULL ELSE COALESCE($11, app_key_tag) END,
        encrypted_garth_dump = COALESCE($12, encrypted_garth_dump),
        garth_dump_iv = COALESCE($13, garth_dump_iv),
        garth_dump_tag = COALESCE($14, garth_dump_tag),
        token_expires_at = COALESCE($15, token_expires_at),
        external_user_id = COALESCE($16, external_user_id),
        sync_frequency = COALESCE($18, sync_frequency),
        sort_order = COALESCE($21, sort_order),
        updated_at = now()
      WHERE id = $17 AND user_id = $22
      RETURNING id, provider_name, provider_type, user_id, is_active,
                base_url, is_public, sync_frequency, sort_order,
                token_expires_at, external_user_id, created_at, updated_at`,
      [
        updateData.provider_name,
        updateData.provider_type,
        updateData.is_active,
        updateData.base_url,
        updateData.is_public,
        encryptedAppId,
        appIdIv,
        appIdTag,
        encryptedAppKey,
        appKeyIv,
        appKeyTag,
        encryptedGarthDump,
        garthDumpIv,
        garthDumpTag,
        updateData.token_expires_at,
        updateData.external_user_id,
        id,
        updateData.sync_frequency,
        clearAppId,
        clearAppKey,
        updateData.sort_order,
        userId,
        clearBaseUrl,
      ]
    );
    return result.rows[0];
  } finally {
    if (!existingClient) client.release();
  }
}
async function getExternalDataProviderById(providerId: string) {
  const client = await getSystemClient(); // System-level operation
  try {
    const result = await client.query(
      `SELECT
        edp.id, edp.provider_name, edp.provider_type, edp.user_id, edp.is_active, edp.base_url, edp.is_public, edp.sync_frequency, edp.provider_options,
        edp.encrypted_app_id, edp.app_id_iv, edp.app_id_tag,
        edp.encrypted_app_key, edp.app_key_iv, edp.app_key_tag,
        edp.token_expires_at, edp.external_user_id,
        edp.encrypted_garth_dump, edp.garth_dump_iv, edp.garth_dump_tag,
        ept.is_strictly_private, ept.categories, ept.required_fields, ept.field_labels, ept.supports_barcode
      FROM external_data_providers edp
      LEFT JOIN external_provider_types ept ON edp.provider_type = ept.id
      WHERE edp.id = $1`,
      [providerId]
    );
    const data = result.rows[0];
    if (!data) return null;
    let decryptedAppId = null;
    let decryptedAppKey = null;
    let decryptedGarthDump = null;
    if (data.encrypted_app_id && data.app_id_iv && data.app_id_tag) {
      try {
        decryptedAppId = await decrypt(
          data.encrypted_app_id,
          data.app_id_iv,
          data.app_id_tag,
          ENCRYPTION_KEY
        );
      } catch (e) {
        log('error', 'Error decrypting app_id for provider:', providerId, e);
      }
    }
    if (data.encrypted_app_key && data.app_key_iv && data.app_key_tag) {
      try {
        decryptedAppKey = await decrypt(
          data.encrypted_app_key,
          data.app_key_iv,
          data.app_key_tag,
          ENCRYPTION_KEY
        );
      } catch (e) {
        log('error', 'Error decrypting app_key for provider:', providerId, e);
      }
    }
    if (
      data.encrypted_garth_dump &&
      data.garth_dump_iv &&
      data.garth_dump_tag
    ) {
      try {
        decryptedGarthDump = await decrypt(
          data.encrypted_garth_dump,
          data.garth_dump_iv,
          data.garth_dump_tag,
          ENCRYPTION_KEY
        );
      } catch (e) {
        log(
          'error',
          'Error decrypting garth_dump for provider:',
          providerId,
          e
        );
      }
    }
    return {
      id: data.id,
      provider_name: data.provider_name,
      provider_type: data.provider_type,
      user_id: data.user_id,
      is_public: data.is_public,
      is_active: data.is_active,
      base_url: data.base_url,
      sync_frequency: data.sync_frequency,
      provider_options: (data.provider_options ?? null) as Record<
        string,
        unknown
      > | null,
      app_id: decryptedAppId,
      app_key: decryptedAppKey,
      has_app_key:
        data.encrypted_app_key !== null && data.encrypted_app_key !== undefined,
      token_expires_at: data.token_expires_at,
      external_user_id: data.external_user_id,
      garth_dump: decryptedGarthDump,
      is_strictly_private: !!data.is_strictly_private,
      categories: data.categories,
      required_fields: data.required_fields,
      field_labels: data.field_labels,
      supports_barcode: !!data.supports_barcode,
    };
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function decryptProviderLookupRow(data: any) {
  let decryptedAppId = null;
  let decryptedAppKey = null;
  let decryptedGarthDump = null;
  if (data.encrypted_app_id && data.app_id_iv && data.app_id_tag) {
    try {
      decryptedAppId = await decrypt(
        data.encrypted_app_id,
        data.app_id_iv,
        data.app_id_tag,
        ENCRYPTION_KEY
      );
    } catch (e) {
      log('error', 'Error decrypting app_id for provider:', data.id, e);
    }
  }
  if (data.encrypted_app_key && data.app_key_iv && data.app_key_tag) {
    try {
      decryptedAppKey = await decrypt(
        data.encrypted_app_key,
        data.app_key_iv,
        data.app_key_tag,
        ENCRYPTION_KEY
      );
    } catch (e) {
      log('error', 'Error decrypting app_key for provider:', data.id, e);
    }
  }
  if (data.encrypted_garth_dump && data.garth_dump_iv && data.garth_dump_tag) {
    try {
      decryptedGarthDump = await decrypt(
        data.encrypted_garth_dump,
        data.garth_dump_iv,
        data.garth_dump_tag,
        ENCRYPTION_KEY
      );
    } catch (e) {
      log('error', 'Error decrypting garth_dump for provider:', data.id, e);
    }
  }
  return {
    id: data.id,
    provider_name: data.provider_name,
    provider_type: data.provider_type,
    user_id: data.user_id,
    is_public: data.is_public,
    is_active: data.is_active,
    base_url: data.base_url,
    sync_frequency: data.sync_frequency,
    app_id: decryptedAppId,
    app_key: decryptedAppKey,
    token_expires_at: data.token_expires_at,
    external_user_id: data.external_user_id,
    garth_dump: decryptedGarthDump,
    updated_at: data.updated_at,
    last_sync_at: (data.last_sync_at ?? null) as Date | null,
    is_strictly_private: !!data.is_strictly_private,
    categories: data.categories,
    required_fields: data.required_fields,
    field_labels: data.field_labels,
    supports_barcode: !!data.supports_barcode,
  };
}

async function getExternalDataProviderByUserIdAndProviderName(
  userId: string,
  providerName: string
) {
  const client = await getClient(userId); // User-specific operation
  try {
    log(
      'debug',
      `Fetching external data provider for user ${userId} and provider ${providerName}`
    );
    const result = await client.query(
      `SELECT
        edp.id, edp.provider_name, edp.provider_type, edp.user_id, edp.is_public, edp.sync_frequency, edp.encrypted_app_id, edp.app_id_iv, edp.app_id_tag,
        edp.encrypted_app_key, edp.app_key_iv, edp.app_key_tag,
        edp.token_expires_at, edp.external_user_id, edp.is_active, edp.base_url, edp.updated_at, edp.last_sync_at,
        edp.encrypted_garth_dump, edp.garth_dump_iv, edp.garth_dump_tag,
        ept.is_strictly_private, ept.categories, ept.required_fields, ept.field_labels, ept.supports_barcode
      FROM external_data_providers edp
      LEFT JOIN external_provider_types ept ON edp.provider_type = ept.id
      WHERE edp.provider_name = $1 AND (
        edp.user_id = $2
        OR (edp.is_public = TRUE AND edp.is_active = TRUE)
        OR (edp.is_public = FALSE AND edp.is_active = TRUE AND public.has_family_access(edp.user_id, 'share_external_providers') AND ept.is_strictly_private = FALSE)
      )
      AND edp.provider_type <> $3`,
      [providerName, userId, MCP_SERVER_PROVIDER_TYPE]
    );
    const data = result.rows[0];
    if (!data) {
      log(
        'debug',
        `No external data provider found for user ${userId} and provider ${providerName}`
      );
      return null;
    }
    return decryptProviderLookupRow(data);
  } finally {
    client.release();
  }
}

async function getExternalDataProviderByUserIdAndProviderTypes(
  userId: string,
  providerTypes: readonly string[]
) {
  if (providerTypes.length === 0) return null;
  const client = await getClient(userId);
  try {
    log(
      'debug',
      `Fetching external data provider for user ${userId} and provider types ${providerTypes.join(', ')}`
    );
    const result = await client.query(
      `SELECT
        edp.id, edp.provider_name, edp.provider_type, edp.user_id, edp.is_public, edp.sync_frequency, edp.encrypted_app_id, edp.app_id_iv, edp.app_id_tag,
        edp.encrypted_app_key, edp.app_key_iv, edp.app_key_tag,
        edp.token_expires_at, edp.external_user_id, edp.is_active, edp.base_url, edp.updated_at, edp.last_sync_at,
        edp.encrypted_garth_dump, edp.garth_dump_iv, edp.garth_dump_tag,
        ept.is_strictly_private, ept.categories, ept.required_fields, ept.field_labels, ept.supports_barcode
      FROM external_data_providers edp
      LEFT JOIN external_provider_types ept ON edp.provider_type = ept.id
      WHERE edp.user_id = $1
        AND edp.is_public = FALSE
        AND edp.provider_type = ANY($2::text[])
        AND edp.provider_type <> $3
      ORDER BY edp.is_active DESC NULLS LAST, edp.updated_at DESC NULLS LAST, edp.created_at DESC NULLS LAST, edp.id DESC
      LIMIT 1`,
      [userId, [...providerTypes], MCP_SERVER_PROVIDER_TYPE]
    );
    const data = result.rows[0];
    if (!data) {
      log(
        'debug',
        `No external data provider found for user ${userId} and provider types ${providerTypes.join(', ')}`
      );
      return null;
    }
    return decryptProviderLookupRow(data);
  } finally {
    client.release();
  }
}

async function checkExternalDataProviderAccess(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providerId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const checkAccess = await client.query(
      `SELECT 1 FROM external_data_providers edp
       LEFT JOIN external_provider_types ept ON edp.provider_type = ept.id
       WHERE edp.id = $1 AND (
         edp.user_id = $2
         OR (edp.is_public = TRUE AND edp.is_active = TRUE)
         OR (edp.is_public = FALSE AND edp.is_active = TRUE AND public.has_family_access(edp.user_id, 'share_external_providers') AND ept.is_strictly_private = FALSE)
       )`,
      [providerId, userId]
    );
    return checkAccess.rowCount > 0;
  } finally {
    client.release();
  }
}
async function checkExternalDataProviderOwnership(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providerId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const checkOwnership = await client.query(
      `SELECT 1 FROM external_data_providers
       WHERE id = $1 AND user_id = $2`,
      [providerId, userId]
    );
    return checkOwnership.rowCount > 0;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteExternalDataProvider(id: any, userId: any) {
  // Use a user-scoped client so RLS will prevent unauthorized deletions
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'DELETE FROM external_data_providers WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, userId]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
async function deleteExternalDataProvidersByUserIdAndProviderTypes(
  userId: string,
  providerTypes: readonly string[]
): Promise<number> {
  if (providerTypes.length === 0) return 0;
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `DELETE FROM external_data_providers
       WHERE user_id = $1 AND is_public = FALSE AND provider_type = ANY($2::text[])
       RETURNING id`,
      [userId, [...providerTypes]]
    );
    return result.rowCount ?? result.rows.length;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function updateProviderLastSync(providerId: any, lastSyncAt: any) {
  const client = await getSystemClient(); // System-level operation as it's updating a provider record directly
  try {
    const result = await client.query(
      `UPDATE external_data_providers
       SET last_sync_at = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING id`,
      [lastSyncAt, providerId]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getProvidersByType(providerType: any) {
  const client = await getSystemClient(); // System-level operation to fetch all providers of a type
  try {
    const result = await client.query(
      `SELECT
        id, user_id, provider_name, provider_type, is_active, base_url, is_public,
        encrypted_app_id, app_id_iv, app_id_tag,
        encrypted_app_key, app_key_iv, app_key_tag,
        token_expires_at, external_user_id,
        encrypted_access_token, access_token_iv, access_token_tag,
        encrypted_refresh_token, refresh_token_iv, refresh_token_tag,
        scope, last_sync_at, sync_frequency
       FROM external_data_providers
       WHERE provider_type = $1`,
      [providerType]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
/** Whether the user already has a provider row of this type, other than `exceptId`. */
async function userHasProviderOfType(
  userId: string,
  providerType: string,
  exceptId: string | null = null
): Promise<boolean> {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT 1 FROM external_data_providers
        WHERE user_id = $1 AND provider_type = $2
          AND ($3::uuid IS NULL OR id <> $3::uuid)
        LIMIT 1`,
      [userId, providerType, exceptId]
    );
    return result.rows.length > 0;
  } finally {
    client.release();
  }
}
/**
 * Claims the provider row(s) a sync is about to run on: the user's row with
 * that id, or the user's row(s) of one provider type. A row is claimable when
 * no sync holds it or the holder's claim is older than the expiry, which frees
 * rows a crashed server left claimed. Concurrent claims serialize on the row
 * lock, so only one of them can set sync_started_at.
 *
 * With a cooldown, a row is also refused while its last sync or last claimed
 * attempt (sync_attempted_at, which this claim then sets) is that recent, so
 * the limit holds across restarts and server instances. Without one, as for
 * scheduled syncs, sync_attempted_at is neither checked nor changed.
 * `running` counts matched rows another sync holds.
 */
async function claimProviderSyncRows(
  target:
    | { userId: string; providerId: string }
    | { userId: string; providerType: string },
  claimedAt: Date,
  expiryMinutes: number,
  cooldownMinutes?: number
): Promise<{ matched: number; claimedIds: string[]; running: number }> {
  // Always scoped to the user: provider ids can come from a request body, and
  // this runs as the system client, so an id alone could claim another user's row.
  const [where, params] =
    'providerId' in target
      ? ['id = $1 AND user_id = $2', [target.providerId, target.userId]]
      : [
          'user_id = $1 AND provider_type = $2',
          [target.userId, target.providerType],
        ];
  const n = params.length;
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `WITH target AS (
         SELECT id, sync_started_at FROM external_data_providers WHERE ${where}
       ),
       claimed AS (
         UPDATE external_data_providers
         SET sync_started_at = $${n + 1},
             sync_attempted_at = CASE WHEN $${n + 3}::int IS NULL
               THEN sync_attempted_at ELSE $${n + 1}::timestamptz END
         WHERE id IN (SELECT id FROM target)
           AND (sync_started_at IS NULL
             OR sync_started_at < $${n + 1}::timestamptz - make_interval(mins => $${n + 2}))
           AND ($${n + 3}::int IS NULL
             OR GREATEST(sync_attempted_at, last_sync_at) IS NULL
             OR GREATEST(sync_attempted_at, last_sync_at)
               < $${n + 1}::timestamptz - make_interval(mins => $${n + 3}::int))
         RETURNING id
       )
       SELECT (SELECT count(*)::int FROM target) AS matched,
              COALESCE((SELECT array_agg(id::text) FROM claimed), '{}') AS claimed_ids,
              (SELECT count(*)::int FROM target
                WHERE sync_started_at >= $${n + 1}::timestamptz - make_interval(mins => $${n + 2})) AS running`,
      [...params, claimedAt, expiryMinutes, cooldownMinutes ?? null]
    );
    return {
      matched: result.rows[0].matched,
      claimedIds: result.rows[0].claimed_ids,
      running: result.rows[0].running,
    };
  } finally {
    client.release();
  }
}
// Clears only the claim this sync made, so a sync whose claim expired cannot
// release a newer sync's claim on the same row.
async function releaseProviderSyncRows(
  ids: string[],
  claimedAt: Date
): Promise<void> {
  if (ids.length === 0) return;
  const client = await getSystemClient();
  try {
    await client.query(
      `UPDATE external_data_providers
       SET sync_started_at = NULL
       WHERE id = ANY($1::uuid[]) AND sync_started_at = $2`,
      [ids, claimedAt]
    );
  } finally {
    client.release();
  }
}
// Moves this sync's claim to a new time so a long sync keeps it past the
// expiry. Only rows still holding this sync's claim move; returns their ids.
async function renewProviderSyncRows(
  ids: string[],
  claimedAt: Date,
  renewedAt: Date
): Promise<string[]> {
  if (ids.length === 0) return [];
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `UPDATE external_data_providers
       SET sync_started_at = $3
       WHERE id = ANY($1::uuid[]) AND sync_started_at = $2
       RETURNING id::text`,
      [ids, claimedAt, renewedAt]
    );
    return result.rows.map((row: { id: string }) => row.id);
  } finally {
    client.release();
  }
}
// A user's active providers of the given types, in cascade order (manual
// sort_order first, then most recently created). Backs the chatbot
// lookup_food_nutrition provider cascade.
async function getActiveProvidersByTypes(
  userId: string,
  providerTypes: string[]
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT edp.id, edp.provider_type, edp.provider_name
       FROM external_data_providers edp
       LEFT JOIN external_provider_types ept ON edp.provider_type = ept.id
       WHERE (
         edp.user_id = $1
         OR (edp.is_public = TRUE AND edp.is_active = TRUE)
         OR (edp.is_public = FALSE AND edp.is_active = TRUE AND public.has_family_access(edp.user_id, 'share_external_providers') AND ept.is_strictly_private = FALSE)
       )
       AND edp.is_active = TRUE
       AND edp.provider_type = ANY($2::text[])
       ORDER BY edp.sort_order ASC NULLS LAST, edp.created_at DESC`,
      [userId, providerTypes]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

export interface SyncConnection {
  id: string;
  user_id: string;
  provider_type: string;
  is_active: boolean;
  sync_frequency: string | null;
  last_sync_at: Date | string | null;
}

// The user's own active connections of the given types, for starting a sync.
// Selects no credential column, so none can reach the caller.
async function getSyncConnections(
  userId: string,
  providerTypes: string[]
): Promise<SyncConnection[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, user_id, provider_type, is_active, sync_frequency, last_sync_at
       FROM external_data_providers
       WHERE user_id = $1 AND is_active = TRUE AND provider_type = ANY($2::text[])
       ORDER BY created_at, id`,
      [userId, providerTypes]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

interface StoredAppKey {
  id: string;
  encrypted_app_key: string | null;
  app_key_iv: string | null;
  app_key_tag: string | null;
}

// The row's decrypted key, or null when it has none or it cannot be read.
async function decryptStoredAppKey(row: StoredAppKey): Promise<string | null> {
  if (!row.encrypted_app_key || !row.app_key_iv || !row.app_key_tag) {
    return null;
  }
  try {
    return await decrypt(
      row.encrypted_app_key,
      row.app_key_iv,
      row.app_key_tag,
      ENCRYPTION_KEY
    );
  } catch (e) {
    log('error', 'Error decrypting app_key for provider:', row.id, e);
    return null;
  }
}

/** A routing provider as the routing layer needs it: the URL and the decrypted key. */
export interface RoutingProviderRow {
  id: string;
  user_id: string;
  provider_name: string;
  base_url: string;
  app_key: string | null;
}

// The active provider of one type the user may use, with its decrypted key:
// their own first, then an admin's public one, then a family member's shared
// one (same visibility as getExternalDataProviders), ties broken by the
// manual sort order. `sort_order` is set separately in each owner's list, so
// it only compares rows of the same tier and never ranks one owner's row
// against another's. Backs routing resolution, which needs the key server-side.
async function getActiveProviderWithKeyByType(
  userId: string,
  providerType: string
): Promise<RoutingProviderRow | null> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT edp.id, edp.user_id, edp.provider_name, edp.base_url,
              edp.encrypted_app_key, edp.app_key_iv, edp.app_key_tag
       FROM external_data_providers edp
       LEFT JOIN external_provider_types ept ON edp.provider_type = ept.id
       WHERE (
         edp.user_id = $1
         OR (edp.is_public = TRUE AND edp.is_active = TRUE)
         OR (edp.is_public = FALSE AND edp.is_active = TRUE AND public.has_family_access(edp.user_id, 'share_external_providers') AND ept.is_strictly_private = FALSE)
       )
       AND edp.is_active = TRUE
       AND edp.provider_type = $2
       AND edp.base_url IS NOT NULL AND edp.base_url <> ''
       ORDER BY (edp.user_id = $1) DESC, edp.is_public DESC, edp.sort_order ASC NULLS LAST, edp.created_at DESC
       LIMIT 1`,
      [userId, providerType]
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      user_id: row.user_id,
      provider_name: row.provider_name,
      base_url: row.base_url,
      app_key: await decryptStoredAppKey(row),
    };
  } finally {
    client.release();
  }
}

/** An MCP tool server as chat needs it: the URL, the decrypted token and the admin's options. */
export interface McpServerRow {
  id: string;
  user_id: string;
  provider_name: string;
  base_url: string;
  app_key: string | null;
  /** Checked by the caller: this is the stored JSON as it is. */
  provider_options: unknown;
  updated_at: Date;
}

// Global providers belong to their admin, so the shared catalog needs a system
// read. The person's settings receive only names and IDs, never credentials.
export async function getChatMcpServerChoices(): Promise<
  { id: string; name: string; send_user_id: boolean }[]
> {
  const client = await getSystemClient();
  try {
    const result = (await client.query(
      `SELECT id, provider_name AS name, COALESCE(provider_options->'send_user_id' = 'true'::jsonb, FALSE) AS send_user_id FROM external_data_providers
       WHERE provider_type = $1 AND is_public = TRUE AND is_active = TRUE
         AND base_url IS NOT NULL AND base_url <> ''
         AND jsonb_typeof(provider_options->'allowed_tools') = 'array'
         AND provider_options->'allowed_tools' <> '[]'::jsonb
       ORDER BY provider_name ASC, id ASC`,
      [MCP_SERVER_PROVIDER_TYPE]
    )) as { rows: { id: string; name: string; send_user_id: boolean }[] };
    return result.rows;
  } finally {
    client.release();
  }
}

// Every tool server chat may use. They are global rows only an admin can add,
// and they are not listed to the person chatting, so this reads with the
// system client. Ordered so the tools reach the model in the same order on
// every turn.
async function getActiveMcpServers(): Promise<McpServerRow[]> {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT edp.id, edp.user_id, edp.provider_name, edp.base_url,
              edp.provider_options, edp.updated_at,
              edp.encrypted_app_key, edp.app_key_iv, edp.app_key_tag
       FROM external_data_providers edp
       WHERE edp.provider_type = $1
         AND edp.is_public = TRUE
         AND edp.is_active = TRUE
         AND edp.base_url IS NOT NULL AND edp.base_url <> ''
       ORDER BY edp.provider_name ASC, edp.id ASC`,
      [MCP_SERVER_PROVIDER_TYPE]
    );
    return Promise.all(
      result.rows.map(
        async (row: StoredAppKey & Omit<McpServerRow, 'app_key'>) => ({
          id: row.id,
          user_id: row.user_id,
          provider_name: row.provider_name,
          base_url: row.base_url,
          app_key: await decryptStoredAppKey(row),
          provider_options: row.provider_options,
          updated_at: row.updated_at,
        })
      )
    );
  } finally {
    client.release();
  }
}
async function getExternalProviderTypes() {
  const client = await getSystemClient(); // System-level read operation
  try {
    const result = await client.query(
      'SELECT id, display_name, description, is_strictly_private, categories, required_fields, field_labels, supports_barcode FROM external_provider_types ORDER BY display_name ASC',
      []
    );
    return result.rows;
  } finally {
    client.release();
  }
}
// ─── Admin global provider CRUD ───────────────────────────────────────────────

async function getGlobalCustomProvider() {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT id, provider_name, provider_type, user_id, is_active, is_public
       FROM external_data_providers
       WHERE provider_type = 'custom' AND is_public = TRUE
       ORDER BY created_at ASC
       LIMIT 1`
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}

async function getGlobalExternalDataProviders() {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT edp.id, edp.provider_name, edp.provider_type, edp.is_active, edp.base_url,
              edp.is_public, edp.provider_options,
              edp.sync_frequency, edp.sort_order,
              edp.encrypted_app_id, edp.app_id_iv, edp.app_id_tag,
              edp.encrypted_app_key, edp.app_key_iv, edp.app_key_tag,
              ept.is_strictly_private, ept.categories, ept.required_fields, ept.field_labels, ept.supports_barcode
       FROM external_data_providers edp
       LEFT JOIN external_provider_types ept ON edp.provider_type = ept.id
       WHERE edp.is_public = TRUE
       ORDER BY edp.sort_order ASC NULLS LAST, edp.created_at DESC`
    );
    const providers = await Promise.all(
      result.rows.map(async (row: any) => {
        let decryptedAppId = null;
        let decryptedAppKey = null;
        if (row.encrypted_app_id && row.app_id_iv && row.app_id_tag) {
          try {
            decryptedAppId = await decrypt(
              row.encrypted_app_id,
              row.app_id_iv,
              row.app_id_tag,
              ENCRYPTION_KEY
            );
          } catch (e) {
            log(
              'error',
              'Error decrypting app_id for global provider:',
              row.id,
              e
            );
          }
        }
        if (row.encrypted_app_key && row.app_key_iv && row.app_key_tag) {
          try {
            decryptedAppKey = await decrypt(
              row.encrypted_app_key,
              row.app_key_iv,
              row.app_key_tag,
              ENCRYPTION_KEY
            );
          } catch (e) {
            log(
              'error',
              'Error decrypting app_key for global provider:',
              row.id,
              e
            );
          }
        }
        return {
          ...row,
          app_id: decryptedAppId,
          app_key: decryptedAppKey,
          is_public: true,
        };
      })
    );
    return providers;
  } finally {
    client.release();
  }
}

// What an admin's global provider write carries. On an update a field left out
// keeps its stored value, and null clears the base URL or a credential.
interface GlobalProviderWrite {
  provider_name?: string;
  provider_type?: string;
  user_id?: string;
  is_active?: boolean;
  base_url?: string | null;
  app_id?: string | null;
  app_key?: string | null;
  sync_frequency?: string;
  provider_options?: McpServerOptions;
}

async function createGlobalExternalDataProvider(
  providerData: GlobalProviderWrite
) {
  if (!providerData.user_id) {
    throw new Error(
      'user_id is required to create a global external data provider.'
    );
  }
  const client = await getSystemClient();
  try {
    let encryptedAppId = null,
      appIdIv = null,
      appIdTag = null;
    let encryptedAppKey = null,
      appKeyIv = null,
      appKeyTag = null;
    if (providerData.app_id) {
      const e = await encrypt(providerData.app_id, ENCRYPTION_KEY);
      encryptedAppId = e.encryptedText;
      appIdIv = e.iv;
      appIdTag = e.tag;
    }
    if (providerData.app_key) {
      const e = await encrypt(providerData.app_key, ENCRYPTION_KEY);
      encryptedAppKey = e.encryptedText;
      appKeyIv = e.iv;
      appKeyTag = e.tag;
    }
    const result = await client.query(
      `INSERT INTO external_data_providers (
        provider_name, provider_type, user_id, is_active, base_url, is_public,
        encrypted_app_id, app_id_iv, app_id_tag,
        encrypted_app_key, app_key_iv, app_key_tag,
        sync_frequency, provider_options, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, TRUE, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, now(), now())
      RETURNING id, provider_name, provider_type, user_id, is_active,
                base_url, is_public, sync_frequency, sort_order,
                provider_options, created_at, updated_at`,
      [
        providerData.provider_name,
        providerData.provider_type,
        providerData.user_id,
        providerData.is_active ?? false,
        providerData.base_url || null,
        encryptedAppId,
        appIdIv,
        appIdTag,
        encryptedAppKey,
        appKeyIv,
        appKeyTag,
        providerData.sync_frequency || 'manual',
        providerData.provider_options
          ? JSON.stringify(providerData.provider_options)
          : null,
      ]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function clearMcpChatOptIns(
  client: PoolClient,
  providerId: string
): Promise<number> {
  const result = await client.query(
    'UPDATE user_preferences SET chat_mcp_server_ids = array_remove(chat_mcp_server_ids, $1::uuid), updated_at = now() WHERE $1::uuid = ANY(chat_mcp_server_ids)',
    [providerId]
  );
  return result.rowCount ?? 0;
}

async function updateGlobalExternalDataProvider(
  id: string,
  updateData: GlobalProviderWrite
) {
  const client: PoolClient = await getSystemClient();
  try {
    await client.query('BEGIN');
    const previous = await client.query<{
      provider_type: string;
      base_url: string | null;
      provider_options: McpServerOptions | null;
    }>(
      'SELECT provider_type, base_url, provider_options FROM external_data_providers WHERE id = $1 AND is_public = TRUE FOR UPDATE',
      [id]
    );
    let encryptedAppId = null,
      appIdIv = null,
      appIdTag = null;
    let encryptedAppKey = null,
      appKeyIv = null,
      appKeyTag = null;
    let clearAppId = false,
      clearAppKey = false;
    const clearBaseUrl = updateData.base_url === null;
    if (updateData.app_id === null) {
      clearAppId = true;
    } else if (updateData.app_id !== undefined) {
      const e = await encrypt(updateData.app_id, ENCRYPTION_KEY);
      encryptedAppId = e.encryptedText;
      appIdIv = e.iv;
      appIdTag = e.tag;
    }
    if (updateData.app_key === null) {
      clearAppKey = true;
    } else if (updateData.app_key !== undefined) {
      const e = await encrypt(updateData.app_key, ENCRYPTION_KEY);
      encryptedAppKey = e.encryptedText;
      appKeyIv = e.iv;
      appKeyTag = e.tag;
    }
    const result = await client.query(
      `UPDATE external_data_providers SET
        provider_name = COALESCE($1, provider_name),
        provider_type = COALESCE($2, provider_type),
        is_active = COALESCE($3, is_active),
        base_url = CASE WHEN $15 THEN NULL ELSE COALESCE($4, base_url) END,
        encrypted_app_id = CASE WHEN $5 THEN NULL ELSE COALESCE($6, encrypted_app_id) END,
        app_id_iv = CASE WHEN $5 THEN NULL ELSE COALESCE($7, app_id_iv) END,
        app_id_tag = CASE WHEN $5 THEN NULL ELSE COALESCE($8, app_id_tag) END,
        encrypted_app_key = CASE WHEN $9 THEN NULL ELSE COALESCE($10, encrypted_app_key) END,
        app_key_iv = CASE WHEN $9 THEN NULL ELSE COALESCE($11, app_key_iv) END,
        app_key_tag = CASE WHEN $9 THEN NULL ELSE COALESCE($12, app_key_tag) END,
        sync_frequency = COALESCE($13, sync_frequency),
        provider_options = COALESCE($16::jsonb, provider_options),
        updated_at = now()
      WHERE id = $14 AND is_public = TRUE
      RETURNING id, provider_name, provider_type, user_id, is_active,
                base_url, is_public, sync_frequency, sort_order,
                provider_options, created_at, updated_at`,
      [
        updateData.provider_name,
        updateData.provider_type,
        updateData.is_active,
        updateData.base_url,
        clearAppId,
        encryptedAppId,
        appIdIv,
        appIdTag,
        clearAppKey,
        encryptedAppKey,
        appKeyIv,
        appKeyTag,
        updateData.sync_frequency,
        id,
        clearBaseUrl,
        updateData.provider_options
          ? JSON.stringify(updateData.provider_options)
          : null,
      ]
    );
    const before = previous.rows[0];
    const after = result.rows[0];
    if (
      before?.provider_type === 'mcp_server' &&
      after &&
      (before.base_url !== after.base_url ||
        (before.provider_options?.send_user_id ?? false) !==
          (after.provider_options?.send_user_id ?? false))
    ) {
      const cleared = await clearMcpChatOptIns(client, id);
      log(
        'info',
        `MCP server ${id}: cleared chat opt-ins for ${cleared} users`
      );
    }
    await client.query('COMMIT');
    return after;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function deleteGlobalExternalDataProvider(id: string) {
  const client: PoolClient = await getSystemClient();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      'DELETE FROM external_data_providers WHERE id = $1 AND is_public = TRUE RETURNING id, provider_type',
      [id]
    );
    if (result.rows[0]?.provider_type === 'mcp_server') {
      const cleared = await clearMcpChatOptIns(client, id);
      log(
        'info',
        `MCP server ${id}: cleared chat opt-ins for ${cleared} users`
      );
    }
    await client.query('COMMIT');
    return (result.rowCount ?? 0) > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export { getExternalDataProviders };
export { getExternalDataProvidersByUserId };
export { getActiveProvidersByTypes };
export { getActiveProviderWithKeyByType };
export { getActiveMcpServers };
export { createExternalDataProvider };
export { upsertGarminConnectProvider };
export { updateExternalDataProvider };
export { getExternalDataProviderById };
export { checkExternalDataProviderOwnership };
export { checkExternalDataProviderAccess };
export { deleteExternalDataProvider };
export { deleteExternalDataProvidersByUserIdAndProviderTypes };
export { getExternalDataProviderByUserIdAndProviderName };
export { getExternalDataProviderByUserIdAndProviderTypes };
export { updateProviderLastSync };
export { claimProviderSyncRows };
export { releaseProviderSyncRows };
export { renewProviderSyncRows };
export { withProviderTokenLock };
export { pinOwnGarminProviderSnapshot };
export { replaceGarminTokensIfUnchanged };
export { getProvidersByType };
export { userHasProviderOfType };
export { getExternalProviderTypes };
export { getGlobalCustomProvider };
export { getGlobalExternalDataProviders };
export { createGlobalExternalDataProvider };
export { updateGlobalExternalDataProvider };
export { deleteGlobalExternalDataProvider };
export default {
  getExternalDataProviders,
  getExternalDataProvidersByUserId,
  getActiveProvidersByTypes,
  getActiveProviderWithKeyByType,
  getActiveMcpServers,
  createExternalDataProvider,
  upsertGarminConnectProvider,
  updateExternalDataProvider,
  getExternalDataProviderById,
  checkExternalDataProviderOwnership,
  checkExternalDataProviderAccess,
  deleteExternalDataProvider,
  deleteExternalDataProvidersByUserIdAndProviderTypes,
  getExternalDataProviderByUserIdAndProviderName,
  getExternalDataProviderByUserIdAndProviderTypes,
  updateProviderLastSync,
  claimProviderSyncRows,
  releaseProviderSyncRows,
  renewProviderSyncRows,
  withProviderTokenLock,
  pinOwnGarminProviderSnapshot,
  replaceGarminTokensIfUnchanged,
  getProvidersByType,
  userHasProviderOfType,
  getSyncConnections,
  getExternalProviderTypes,
  getGlobalCustomProvider,
  getGlobalExternalDataProviders,
  createGlobalExternalDataProvider,
  updateGlobalExternalDataProvider,
  deleteGlobalExternalDataProvider,
};
