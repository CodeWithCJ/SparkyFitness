import crypto from 'crypto';
import axios from 'axios';
import { getSystemClient } from '../../db/poolManager.js';
import { encrypt, decrypt, ENCRYPTION_KEY } from '../../security/encryption.js';
import { log } from '../../config/logging.js';
import { withProviderTokenLock } from '../../models/externalProviderRepository.js';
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
 * Claiming the state leaves a per-attempt marker in `oauth_state`, in the same
 * committed transaction, and the tokens are stored only while that marker is
 * still there. Disconnect clears it and a newer Connect replaces it, so a
 * callback that finishes after either one stores nothing and fails with
 * OAuthStateError('unknown') (409 from the route).
 */
async function exchangeCodeForTokens(
  state: unknown,
  code: string,
  redirectUri: string,
  actorUserId: string
) {
  const client = await getSystemClient();
  try {
    // Never matches the state grammar, so no callback can claim it.
    const linkMarker = `linking:${crypto.randomBytes(16).toString('hex')}`;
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
        [linkMarker, claimed.id]
      );
      return claimed;
    });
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
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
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
              oauth_state = NULL, is_active = TRUE, updated_at = NOW()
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
        linkMarker,
      ]
    );
    if (!stored.rowCount) {
      throw new OAuthStateError(
        'unknown',
        'Dexcom was disconnected or connected again while this link was in progress; nothing was stored.'
      );
    }
    return { success: true, ownerUserId, externalUserId };
  } catch (error) {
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
 * `force` refreshes even when the stored access token has not expired yet
 * (after Dexcom answered 401 to it).
 */
async function refreshAccessToken(userId: string, force = false) {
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
      if (
        !force &&
        row.encrypted_access_token &&
        row.token_expires_at &&
        new Date(row.token_expires_at).getTime() >
          Date.now() + REFRESH_MARGIN_MS
      ) {
        // Another sync refreshed while this one waited for the lock.
        return await decryptRequired(
          row.encrypted_access_token,
          row.access_token_iv,
          row.access_token_tag
        );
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
          `${dexcomHostFor(row.base_url)}${TOKEN_PATH}`,
          params.toString(),
          { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        );
      } catch (error) {
        if (isRejectedRefresh(error)) {
          log(
            'warn',
            `Dexcom rejected the refresh token for user ${userId}; the account needs to be connected again.`
          );
          // Committed by withProviderTokenLock, so no later sync spends it again.
          await client.query(
            `UPDATE external_data_providers
                SET encrypted_access_token = NULL, access_token_iv = NULL, access_token_tag = NULL,
                    encrypted_refresh_token = NULL, refresh_token_iv = NULL, refresh_token_tag = NULL,
                    token_expires_at = NULL, external_user_id = NULL, updated_at = NOW()
              WHERE id = $1`,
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
      return access_token;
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
 * The stored access token, refreshed first when it expires within five
 * minutes. Null when the account has no tokens (never linked, disconnected,
 * or cleared after Dexcom rejected the refresh token).
 */
async function getValidAccessToken(userId: string): Promise<string | null> {
  const client = await getSystemClient();
  let row;
  try {
    const result = await client.query(
      `SELECT encrypted_access_token, access_token_iv, access_token_tag, token_expires_at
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
  return await decryptRequired(
    row.encrypted_access_token,
    row.access_token_iv,
    row.access_token_tag
  );
}

/** The API host of the user's Dexcom region. */
async function getApiHost(userId: string): Promise<string> {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT base_url FROM external_data_providers
        WHERE user_id = $1 AND provider_type = 'dexcom'`,
      [userId]
    );
    return dexcomHostFor(result.rows[0]?.base_url);
  } finally {
    client.release();
  }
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

/** Forgets the token pair after Dexcom refused it; the link state is kept. */
async function clearTokens(userId: string) {
  const client = await getSystemClient();
  try {
    await client.query(
      `UPDATE external_data_providers
          SET encrypted_access_token = NULL, access_token_iv = NULL, access_token_tag = NULL,
              encrypted_refresh_token = NULL, refresh_token_iv = NULL, refresh_token_tag = NULL,
              token_expires_at = NULL, external_user_id = NULL, updated_at = NOW()
        WHERE user_id = $1 AND provider_type = 'dexcom'`,
      [userId]
    );
  } finally {
    client.release();
  }
}

/** Forgets the tokens; the client id, secret and region stay for a reconnect. */
async function disconnectDexcom(userId: string) {
  const client = await getSystemClient();
  try {
    await client.query(
      `UPDATE external_data_providers
          SET encrypted_access_token = NULL, access_token_iv = NULL, access_token_tag = NULL,
              encrypted_refresh_token = NULL, refresh_token_iv = NULL, refresh_token_tag = NULL,
              token_expires_at = NULL, external_user_id = NULL, oauth_state = NULL,
              is_active = FALSE, updated_at = NOW()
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
 * not expired yet is answered with one forced refresh and one retry.
 */
async function fetchEgvs(
  userId: string,
  host: string,
  startMs: number,
  endMs: number,
  accessToken: string
): Promise<{ records: DexcomEgvRecord[]; accessToken: string }> {
  const request = (token: string) =>
    axios.get(`${host}${EGVS_PATH}`, {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        startDate: formatDexcomDate(startMs),
        endDate: formatDexcomDate(endMs),
      },
    });
  let token = accessToken;
  let response;
  try {
    response = await request(token);
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      token = await refreshAccessToken(userId, true);
      try {
        response = await request(token);
      } catch (retryError) {
        if (
          axios.isAxiosError(retryError) &&
          retryError.response?.status === 401
        ) {
          // A fresh token refused too: stop rather than refresh per span, and
          // forget the pair so the card offers Connect instead of Sync.
          await clearTokens(userId);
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
  const records = Array.isArray(body?.records)
    ? (body.records as DexcomEgvRecord[])
    : [];
  return { records, accessToken: token };
}

export {
  getAuthorizationUrl,
  exchangeCodeForTokens,
  refreshAccessToken,
  getValidAccessToken,
  getApiHost,
  getStatus,
  disconnectDexcom,
  fetchEgvs,
};
export default {
  getAuthorizationUrl,
  exchangeCodeForTokens,
  refreshAccessToken,
  getValidAccessToken,
  getApiHost,
  getStatus,
  disconnectDexcom,
  fetchEgvs,
};
