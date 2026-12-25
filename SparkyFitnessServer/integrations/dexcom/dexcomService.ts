import axios from 'axios';
import { getClient, getSystemClient } from '../../db/poolManager.js';
import { encrypt, decrypt, ENCRYPTION_KEY } from '../../security/encryption.js';
import { log } from '../../config/logging.js';
import externalProviderRepository, {
  withProviderTokenLock,
} from '../../models/externalProviderRepository.js';
import {
  claimOAuthState,
  OAuthStateError,
  persistOAuthState,
} from '../../utils/oauthState.js';
import { dexcomHostFor } from './dexcomRegions.js';

const LOGIN_PATH = '/v3/oauth2/login';
const TOKEN_PATH = '/v3/oauth2/token';
const EGVS_PATH = '/v3/users/self/egvs';
const DATA_RANGE_PATH = '/v3/users/self/dataRange';

/**
 * Dexcom refuses an egvs window longer than 30 days (start inclusive, end
 * exclusive). 29 days keeps every request clear of that limit.
 */
export const EGV_CHUNK_MS = 29 * 24 * 60 * 60 * 1000;

/** A refresh holds the provider row lock, so a silent Dexcom must not hang it. */
const REQUEST_TIMEOUT_MS = 30_000;

/** Every column that belongs to one link; cleared together when it ends. */
const CLEAR_TOKENS_SQL = `
  encrypted_access_token = NULL, access_token_iv = NULL, access_token_tag = NULL,
  encrypted_refresh_token = NULL, refresh_token_iv = NULL, refresh_token_tag = NULL,
  token_expires_at = NULL, external_user_id = NULL, updated_at = NOW()`;

/** Refresh this long before the stored expiry, so a request never races it. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

/** One estimated glucose value as Dexcom's v3 egvs endpoint returns it. */
export interface DexcomEgvRecord {
  recordId?: string | null;
  systemTime?: string | null;
  displayTime?: string | null;
  value?: number | null;
  unit?: string | null;
  trend?: string | null;
  status?: string | null;
  [key: string]: unknown;
}

interface DexcomTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}

/**
 * Dexcom no longer accepts the stored refresh token (revoked, expired, used
 * already, a password reset, or a region change). The stored tokens have been
 * cleared; the person must connect again.
 */
export class DexcomReauthRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DexcomReauthRequiredError';
  }
}

/**
 * The link a callback was finishing is gone: a disconnect, a changed client id
 * or region, or a newer Connect ended it. Nothing was stored.
 */
export class DexcomLinkSupersededError extends Error {
  constructor() {
    super(
      'This Dexcom sign-in is no longer valid because the connection was changed or cancelled meanwhile. Press Connect to sign in again.'
    );
    this.name = 'DexcomLinkSupersededError';
  }
}

/** An access token with the regional host it was issued by, read together. */
export interface DexcomSession {
  accessToken: string;
  host: string;
}

/** Dexcom's date parameters: UTC, to the second, without a zone suffix. */
export function formatDexcomDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19);
}

async function decryptRequired(
  encrypted: string,
  iv: string,
  tag: string
): Promise<string> {
  return (await decrypt(encrypted, iv, tag, ENCRYPTION_KEY)) as string;
}

/**
 * Builds the Dexcom sign-in URL and stores a single-use state nonce on the
 * provider row, so the callback can only link the account that started it.
 */
async function getAuthorizationUrl(userId: string, redirectUri: string) {
  const client = await getSystemClient();
  try {
    const { id, state, encrypted_app_id, app_id_iv, app_id_tag } =
      await persistOAuthState(client, { userId, providerType: 'dexcom' });
    const regionResult = await client.query(
      'SELECT base_url FROM external_data_providers WHERE id = $1',
      [id]
    );
    const host = dexcomHostFor(regionResult.rows[0]?.base_url);
    const clientId = await decryptRequired(
      encrypted_app_id as string,
      app_id_iv as string,
      app_id_tag as string
    );
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'offline_access',
      state,
    });
    return `${host}${LOGIN_PATH}?${params.toString()}`;
  } finally {
    client.release();
  }
}

/**
 * Exchanges the authorization code for tokens on the provider row that holds
 * the given state.
 *
 * `oauth_state` says how far this link attempt got: `<state>` once Connect
 * issued it, `linking:<state>` once a callback claimed it, `linked:<state>`
 * once its tokens are stored. Disconnect and a changed client id or region
 * clear it, and a newer Connect replaces it. So the tokens are stored only
 * while this attempt's `linking:` value is still there, and a callback whose
 * state is already `linking:` or `linked:` is a repeat (OAuthStateError
 * 'unknown'), while any other unclaimable state was superseded. The prefixed
 * values never match the state grammar, so no callback can claim one.
 */
async function exchangeCodeForTokens(
  state: unknown,
  code: string,
  redirectUri: string,
  actorUserId: string
) {
  const linking = `linking:${String(state)}`;
  const linked = `linked:${String(state)}`;
  const client = await getSystemClient();
  let claimedId: string | null = null;
  try {
    // withProviderTokenLock commits even when the claim throws, so an expired
    // state is still burned; the marker is written only after a good claim.
    const {
      id: providerId,
      user_id: ownerUserId,
      encrypted_app_id,
      app_id_iv,
      app_id_tag,
      encrypted_app_key,
      app_key_iv,
      app_key_tag,
    } = await withProviderTokenLock(client, async () => {
      const claimed = await claimOAuthState(client, {
        state,
        providerType: 'dexcom',
        actorUserId,
      });
      await client.query(
        'UPDATE external_data_providers SET oauth_state = $1 WHERE id = $2',
        [linking, claimed.id]
      );
      return claimed;
    }).catch(async (error: unknown) => {
      if (!(error instanceof OAuthStateError) || error.reason !== 'unknown') {
        throw error;
      }
      const repeat = await client.query(
        `SELECT 1 FROM external_data_providers
          WHERE user_id = $1 AND provider_type = 'dexcom' AND oauth_state IN ($2, $3)`,
        [actorUserId, linking, linked]
      );
      throw repeat.rowCount ? error : new DexcomLinkSupersededError();
    });
    claimedId = providerId;
    if (!encrypted_app_key || !app_key_iv || !app_key_tag) {
      throw new Error('Dexcom client secret is not configured.');
    }
    const regionResult = await client.query(
      'SELECT base_url FROM external_data_providers WHERE id = $1',
      [providerId]
    );
    const host = dexcomHostFor(regionResult.rows[0]?.base_url);
    const clientId = await decryptRequired(
      encrypted_app_id as string,
      app_id_iv as string,
      app_id_tag as string
    );
    const clientSecret = await decryptRequired(
      encrypted_app_key,
      app_key_iv,
      app_key_tag
    );
    const params = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
    });
    const response = await axios.post<DexcomTokenResponse>(
      `${host}${TOKEN_PATH}`,
      params.toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: REQUEST_TIMEOUT_MS,
      }
    );
    const { access_token, refresh_token, expires_in, scope } = response.data;
    if (!access_token || !refresh_token) {
      throw new Error(
        'Missing access_token or refresh_token in Dexcom token response.'
      );
    }
    const externalUserId = await fetchUserId(host, access_token);
    const encryptedAccessToken = await encrypt(access_token, ENCRYPTION_KEY);
    const encryptedRefreshToken = await encrypt(refresh_token, ENCRYPTION_KEY);
    const tokenExpiresAt = new Date(Date.now() + (expires_in ?? 7200) * 1000);
    const stored = await client.query(
      `UPDATE external_data_providers
          SET encrypted_access_token = $1, access_token_iv = $2, access_token_tag = $3,
              encrypted_refresh_token = $4, refresh_token_iv = $5, refresh_token_tag = $6,
              scope = $7, token_expires_at = $8, external_user_id = $9,
              oauth_state = $12, is_active = TRUE, updated_at = NOW()
        WHERE id = $10 AND oauth_state = $11`,
      [
        encryptedAccessToken.encryptedText,
        encryptedAccessToken.iv,
        encryptedAccessToken.tag,
        encryptedRefreshToken.encryptedText,
        encryptedRefreshToken.iv,
        encryptedRefreshToken.tag,
        scope ?? 'offline_access',
        tokenExpiresAt,
        externalUserId,
        providerId,
        linking,
        linked,
      ]
    );
    if (!stored.rowCount) throw new DexcomLinkSupersededError();
    return { success: true, ownerUserId, externalUserId };
  } catch (error) {
    if (claimedId) {
      // This attempt failed, so a reload of the page is not a repeat of a
      // link still in progress. Best effort: the first error is the one to report.
      await client
        .query(
          'UPDATE external_data_providers SET oauth_state = NULL WHERE id = $1 AND oauth_state = $2',
          [claimedId, linking]
        )
        .catch(() => undefined);
    }
    log(
      'error',
      `Error exchanging code for Dexcom tokens: ${(error as Error).message}`
    );
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Dexcom has no profile endpoint; the data range answer names the account
 * when it includes `userId`. Best effort: a failure leaves the id empty.
 */
async function fetchUserId(
  host: string,
  accessToken: string
): Promise<string | null> {
  try {
    const response = await axios.get(`${host}${DATA_RANGE_PATH}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: REQUEST_TIMEOUT_MS,
    });
    const userId = (response.data as { userId?: unknown } | undefined)?.userId;
    return typeof userId === 'string' && userId.length > 0 ? userId : null;
  } catch (error) {
    log(
      'warn',
      `[dexcomIntegration] Could not read the Dexcom data range after linking: ${(error as Error).message}`
    );
    return null;
  }
}

function isRejectedRefresh(error: unknown): boolean {
  if (!axios.isAxiosError(error) || !error.response) return false;
  const status = error.response.status;
  const code = (error.response.data as { error?: unknown } | undefined)?.error;
  // A 400 is Dexcom's answer for a refresh token that no longer works. A 401
  // is a wrong client id or secret, which a fixed secret can recover from, so
  // the stored refresh token is kept for that case.
  return status === 400 || code === 'invalid_grant';
}

/**
 * Exchanges the stored refresh token for a new pair. Dexcom refresh tokens
 * are single use, so this runs in a transaction holding the provider row
 * `FOR UPDATE` and stores the new pair before commit: a second sync waiting
 * on the lock reads the new tokens, finds them fresh, and spends nothing.
 *
 * `rejectedToken` is an access token Dexcom answered 401 to. It is refreshed
 * even when it has not expired yet, but only while it is still the stored one:
 * after a reconnect the newer pair is returned as it is.
 */
async function refreshAccessToken(
  userId: string,
  rejectedToken?: string
): Promise<DexcomSession> {
  const client = await getSystemClient();
  try {
    return await withProviderTokenLock(client, async () => {
      const providerResult = await client.query(
        `SELECT id, base_url, encrypted_app_id, app_id_iv, app_id_tag,
                encrypted_app_key, app_key_iv, app_key_tag,
                encrypted_refresh_token, refresh_token_iv, refresh_token_tag,
                encrypted_access_token, access_token_iv, access_token_tag,
                token_expires_at
           FROM external_data_providers
          WHERE user_id = $1 AND provider_type = 'dexcom'
          FOR UPDATE`,
        [userId]
      );
      if (providerResult.rows.length === 0) {
        throw new Error('Dexcom credentials not found for token refresh.');
      }
      const row = providerResult.rows[0];
      const host = dexcomHostFor(row.base_url);
      if (
        row.encrypted_access_token &&
        row.token_expires_at &&
        new Date(row.token_expires_at).getTime() >
          Date.now() + REFRESH_MARGIN_MS
      ) {
        const stored = await decryptRequired(
          row.encrypted_access_token,
          row.access_token_iv,
          row.access_token_tag
        );
        // Refreshed or linked again while this one waited for the lock.
        if (stored !== rejectedToken) return { accessToken: stored, host };
      }
      if (!row.encrypted_refresh_token) {
        throw new DexcomReauthRequiredError(
          'Dexcom is not connected. Click Connect to sign in again.'
        );
      }
      const clientId = await decryptRequired(
        row.encrypted_app_id,
        row.app_id_iv,
        row.app_id_tag
      );
      const clientSecret = await decryptRequired(
        row.encrypted_app_key,
        row.app_key_iv,
        row.app_key_tag
      );
      const refreshToken = await decryptRequired(
        row.encrypted_refresh_token,
        row.refresh_token_iv,
        row.refresh_token_tag
      );
      const params = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      });
      let response;
      try {
        response = await axios.post<DexcomTokenResponse>(
          `${host}${TOKEN_PATH}`,
          params.toString(),
          {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: REQUEST_TIMEOUT_MS,
          }
        );
      } catch (error) {
        if (isRejectedRefresh(error)) {
          log(
            'warn',
            `Dexcom rejected the refresh token for user ${userId}; the account needs to be connected again.`
          );
          // Committed by withProviderTokenLock, so no later sync spends it again.
          await client.query(
            `UPDATE external_data_providers SET ${CLEAR_TOKENS_SQL} WHERE id = $1`,
            [row.id]
          );
          throw new DexcomReauthRequiredError(
            'Your Dexcom connection has expired. Click Connect to sign in again.'
          );
        }
        throw error;
      }
      const {
        access_token,
        refresh_token: newRefreshToken,
        expires_in,
        scope,
      } = response.data;
      if (!access_token || !newRefreshToken) {
        throw new Error(
          'Missing access_token or refresh_token in Dexcom refresh response.'
        );
      }
      const encryptedAccessToken = await encrypt(access_token, ENCRYPTION_KEY);
      const encryptedNewRefreshToken = await encrypt(
        newRefreshToken,
        ENCRYPTION_KEY
      );
      const tokenExpiresAt = new Date(Date.now() + (expires_in ?? 7200) * 1000);
      await client.query(
        `UPDATE external_data_providers
            SET encrypted_access_token = $1, access_token_iv = $2, access_token_tag = $3,
                encrypted_refresh_token = $4, refresh_token_iv = $5, refresh_token_tag = $6,
                scope = COALESCE($7, scope), token_expires_at = $8, updated_at = NOW()
          WHERE id = $9`,
        [
          encryptedAccessToken.encryptedText,
          encryptedAccessToken.iv,
          encryptedAccessToken.tag,
          encryptedNewRefreshToken.encryptedText,
          encryptedNewRefreshToken.iv,
          encryptedNewRefreshToken.tag,
          scope ?? null,
          tokenExpiresAt,
          row.id,
        ]
      );
      return { accessToken: access_token, host };
    });
  } catch (error) {
    log(
      'error',
      `Error refreshing Dexcom access token: ${(error as Error).message}`
    );
    throw error;
  } finally {
    client.release();
  }
}

/**
 * The stored access token and its host, refreshed first when it expires within five
 * minutes. Null when the account has no tokens (never linked, disconnected,
 * or cleared after Dexcom rejected the refresh token).
 */
async function getValidSession(userId: string): Promise<DexcomSession | null> {
  const client = await getSystemClient();
  let row;
  try {
    const result = await client.query(
      `SELECT base_url, encrypted_access_token, access_token_iv, access_token_tag,
              token_expires_at
         FROM external_data_providers
        WHERE user_id = $1 AND provider_type = 'dexcom'`,
      [userId]
    );
    if (result.rows.length === 0) {
      throw new Error('Dexcom provider not found for user.');
    }
    row = result.rows[0];
  } finally {
    client.release();
  }
  if (!row.encrypted_access_token) return null;
  if (
    !row.token_expires_at ||
    new Date(row.token_expires_at).getTime() < Date.now() + REFRESH_MARGIN_MS
  ) {
    return await refreshAccessToken(userId);
  }
  return {
    accessToken: await decryptRequired(
      row.encrypted_access_token,
      row.access_token_iv,
      row.access_token_tag
    ),
    host: dexcomHostFor(row.base_url),
  };
}

/** Connection status, in the same shape as the other OAuth providers. */
async function getStatus(userId: string) {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT is_active, last_sync_at, token_expires_at, external_user_id,
              encrypted_access_token IS NOT NULL AS has_token
         FROM external_data_providers
        WHERE user_id = $1 AND provider_type = 'dexcom'`,
      [userId]
    );
    if (result.rows.length === 0) {
      return { connected: false, isActive: false };
    }
    const {
      is_active,
      last_sync_at,
      token_expires_at,
      external_user_id,
      has_token,
    } = result.rows[0];
    return {
      connected: !!has_token,
      isActive: is_active,
      lastSyncAt: last_sync_at,
      tokenExpiresAt: token_expires_at,
      externalUserId: external_user_id,
    };
  } finally {
    client.release();
  }
}

/**
 * Runs `SET setSql` on the Dexcom row while `accessToken` is still its stored
 * token, compared under the row lock. Answers 'replaced' when a reconnect
 * stored another pair and 'gone' when the link ended; the row is then untouched.
 */
async function updateWhileLinked(
  userId: string,
  accessToken: string,
  setSql: string
): Promise<'updated' | 'replaced' | 'gone'> {
  const client = await getSystemClient();
  try {
    return await withProviderTokenLock(client, async () => {
      const { rows } = await client.query(
        `SELECT id, encrypted_access_token, access_token_iv, access_token_tag
           FROM external_data_providers
          WHERE user_id = $1 AND provider_type = 'dexcom'
          FOR UPDATE`,
        [userId]
      );
      const row = rows[0];
      if (!row?.encrypted_access_token) return 'gone';
      const stored = await decryptRequired(
        row.encrypted_access_token,
        row.access_token_iv,
        row.access_token_tag
      );
      if (stored !== accessToken) return 'replaced';
      await client.query(
        `UPDATE external_data_providers SET ${setSql} WHERE id = $1`,
        [row.id]
      );
      return 'updated';
    });
  } finally {
    client.release();
  }
}

/**
 * Moves `last_sync_at` after a complete sync. A sync that outlived its link
 * says nothing about the next one, which has to start with a full first read.
 */
async function markSynced(userId: string, session: DexcomSession) {
  return updateWhileLinked(userId, session.accessToken, 'last_sync_at = NOW()');
}

/**
 * Saves an edit of a row that is, or becomes, a Dexcom provider. Tokens and a
 * pending sign-in belong to one client id in one region, so when either
 * changes, or the row's type does, the same transaction ends the link; the
 * next sync then starts over like a first one. The comparison runs under the
 * row lock, against the values this edit replaces.
 */
async function updateDexcomProvider(
  providerId: string,
  userId: string,
  update: Parameters<
    typeof externalProviderRepository.updateExternalDataProvider
  >[2]
) {
  const client = await getClient(userId);
  try {
    return await withProviderTokenLock(client, async () => {
      const { rows } = await client.query(
        `SELECT provider_type, base_url, encrypted_app_id, app_id_iv, app_id_tag
           FROM external_data_providers
          WHERE id = $1 AND user_id = $2
          FOR UPDATE`,
        [providerId, userId]
      );
      const row = rows[0];
      if (!row) return undefined;
      // One that can't be decrypted is unknown, so it never matches a new one
      // and never stops the owner from replacing it.
      const storedClientId = row.encrypted_app_id
        ? await decryptRequired(
            row.encrypted_app_id,
            row.app_id_iv,
            row.app_id_tag
          ).catch(() => undefined)
        : null;
      const endsLink =
        (update.provider_type ?? row.provider_type) !== row.provider_type ||
        (update.base_url !== undefined &&
          dexcomHostFor(update.base_url) !== dexcomHostFor(row.base_url)) ||
        (update.app_id !== undefined && update.app_id !== storedClientId);
      const updated =
        await externalProviderRepository.updateExternalDataProvider(
          providerId,
          userId,
          update,
          client
        );
      if (!updated || !endsLink) return updated;
      await client.query(
        `UPDATE external_data_providers
            SET ${CLEAR_TOKENS_SQL}, oauth_state = NULL, last_sync_at = NULL
          WHERE id = $1`,
        [providerId]
      );
      return { ...updated, token_expires_at: null, external_user_id: null };
    });
  } finally {
    client.release();
  }
}

/**
 * Forgets the tokens; the client id, secret and region stay for a reconnect.
 * That may be another Dexcom account, so its first sync starts over too.
 */
async function disconnectDexcom(userId: string) {
  const client = await getSystemClient();
  try {
    await client.query(
      `UPDATE external_data_providers
          SET ${CLEAR_TOKENS_SQL}, oauth_state = NULL, last_sync_at = NULL,
              is_active = FALSE
        WHERE user_id = $1 AND provider_type = 'dexcom'`,
      [userId]
    );
    return { success: true };
  } finally {
    client.release();
  }
}

/**
 * Reads the estimated glucose values with `systemTime` in [startMs, endMs).
 * The caller keeps the span under `EGV_CHUNK_MS`. A 401 on a token that had
 * not expired yet is answered with one refresh and one retry. An answer without
 * a `records` list is an error: it says nothing about the span.
 */
async function fetchEgvs(
  userId: string,
  session: DexcomSession,
  startMs: number,
  endMs: number
): Promise<{ records: DexcomEgvRecord[]; session: DexcomSession }> {
  const request = ({ host, accessToken }: DexcomSession) =>
    axios.get(`${host}${EGVS_PATH}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: REQUEST_TIMEOUT_MS,
      params: {
        startDate: formatDexcomDate(startMs),
        endDate: formatDexcomDate(endMs),
      },
    });
  let current = session;
  let response;
  try {
    response = await request(current);
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      current = await refreshAccessToken(userId, current.accessToken);
      try {
        response = await request(current);
      } catch (retryError) {
        if (
          axios.isAxiosError(retryError) &&
          retryError.response?.status === 401 &&
          // A fresh token refused too: stop rather than refresh per span, and
          // forget the pair so the card offers Connect instead of Sync. After a
          // reconnect meanwhile only this span fails.
          (await updateWhileLinked(
            userId,
            current.accessToken,
            CLEAR_TOKENS_SQL
          )) !== 'replaced'
        ) {
          throw new DexcomReauthRequiredError(
            'Dexcom refused a freshly issued access token. Click Connect to sign in again.'
          );
        }
        throw retryError;
      }
    } else {
      const err = error as Error & { response?: { status?: number } };
      log(
        'error',
        `[dexcomIntegration] Error fetching glucose readings for user ${userId}: ${err.message}${err.response?.status ? ` (HTTP ${err.response.status})` : ''}`
      );
      throw error;
    }
  }
  const body = response.data as { records?: unknown } | undefined;
  if (!Array.isArray(body?.records)) {
    throw new Error('Dexcom answered without a list of readings.');
  }
  return { records: body.records as DexcomEgvRecord[], session: current };
}

export {
  getAuthorizationUrl,
  exchangeCodeForTokens,
  refreshAccessToken,
  getValidSession,
  markSynced,
  updateDexcomProvider,
  getStatus,
  disconnectDexcom,
  fetchEgvs,
};
export default {
  getAuthorizationUrl,
  exchangeCodeForTokens,
  refreshAccessToken,
  getValidSession,
  markSynced,
  updateDexcomProvider,
  getStatus,
  disconnectDexcom,
  fetchEgvs,
};
