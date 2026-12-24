/**
 * Huawei ID OAuth for a person's own Health Kit app: authorize, token exchange
 * and refresh, status and disconnect.
 */
import axios from 'axios';
import { getSystemClient } from '../../db/poolManager.js';
import { encrypt, decrypt, ENCRYPTION_KEY } from '../../security/encryption.js';
import { log } from '../../config/logging.js';
import { withProviderTokenLock } from '../../models/externalProviderRepository.js';
import { claimOAuthState, persistOAuthState } from '../../utils/oauthState.js';
import {
  HUAWEI_API_HOST,
  HUAWEI_API_PATH,
  HUAWEI_AUTHORIZE_URL,
  HUAWEI_PROVIDER,
  HUAWEI_SCOPES,
  HUAWEI_TOKEN_URL,
} from './huaweiConstants.js';

const RECONNECT_MESSAGE =
  'Huawei ended this connection. Disconnect Huawei Health and connect it again.';

interface HuaweiTokenResponse {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  scope?: string;
}

async function requestToken(
  params: Record<string, string>
): Promise<HuaweiTokenResponse> {
  try {
    const response = await axios.post<HuaweiTokenResponse>(
      HUAWEI_TOKEN_URL,
      new URLSearchParams(params),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );
    return response.data;
  } catch (error) {
    const data = (
      error as {
        response?: {
          data?: {
            error?: number | string;
            sub_error?: number | string;
            error_description?: string;
          };
        };
      }
    ).response?.data;
    // 1203 with these sub-errors means the refresh token is dead for good
    // (password changed, signed out, or access withdrawn).
    if (
      params['grant_type'] === 'refresh_token' &&
      Number(data?.error) === 1203 &&
      [11205, 31204].includes(Number(data?.sub_error))
    ) {
      throw new Error(RECONNECT_MESSAGE, { cause: error });
    }
    throw new Error(
      `Huawei sign-in failed${data?.error_description ? `: ${data.error_description}` : '.'}`,
      { cause: error }
    );
  }
}

/** The account id from the ID token. It arrives over TLS from Huawei itself. */
function subjectOf(idToken: string | undefined): string | null {
  const payload = idToken?.split('.')[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as { sub?: unknown };
    return typeof claims.sub === 'string' && claims.sub ? claims.sub : null;
  } catch {
    return null;
  }
}

async function getAuthorizationUrl(userId: string, redirectUri: string) {
  const client = await getSystemClient();
  try {
    const { state, encrypted_app_id, app_id_iv, app_id_tag } =
      await persistOAuthState(client, {
        userId,
        providerType: HUAWEI_PROVIDER,
      });
    const clientId = await decrypt(
      encrypted_app_id,
      app_id_iv,
      app_id_tag,
      ENCRYPTION_KEY
    );
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: String(clientId),
      redirect_uri: redirectUri,
      scope: HUAWEI_SCOPES.join(' '),
      state,
      // Without offline access Huawei returns no refresh token.
      access_type: 'offline',
      display: 'page',
    });
    return `${HUAWEI_AUTHORIZE_URL}?${query.toString()}`;
  } finally {
    client.release();
  }
}

async function exchangeCodeForTokens(
  state: unknown,
  code: string,
  redirectUri: string,
  actorUserId: string
) {
  const client = await getSystemClient();
  try {
    const row = await claimOAuthState(client, {
      state,
      providerType: HUAWEI_PROVIDER,
      actorUserId,
    });
    const clientId = await decrypt(
      row.encrypted_app_id,
      row.app_id_iv,
      row.app_id_tag,
      ENCRYPTION_KEY
    );
    const clientSecret = await decrypt(
      row.encrypted_app_key,
      row.app_key_iv,
      row.app_key_tag,
      ENCRYPTION_KEY
    );
    const token = await requestToken({
      grant_type: 'authorization_code',
      code,
      client_id: String(clientId),
      client_secret: String(clientSecret),
      redirect_uri: redirectUri,
    });
    if (!token.access_token || !token.refresh_token) {
      throw new Error(
        'Huawei did not return the tokens needed to stay linked.'
      );
    }
    const externalUserId = subjectOf(token.id_token);
    const access = await encrypt(token.access_token, ENCRYPTION_KEY);
    const refresh = await encrypt(token.refresh_token, ENCRYPTION_KEY);
    const saved = await client.query(
      `UPDATE external_data_providers
       SET encrypted_access_token = $1, access_token_iv = $2, access_token_tag = $3,
           encrypted_refresh_token = $4, refresh_token_iv = $5, refresh_token_tag = $6,
           scope = $7, token_expires_at = $8, external_user_id = $9, is_active = TRUE, updated_at = NOW()
       WHERE id = $10 AND user_id = $11 AND provider_type = 'huawei'`,
      [
        access.encryptedText,
        access.iv,
        access.tag,
        refresh.encryptedText,
        refresh.iv,
        refresh.tag,
        token.scope ?? null,
        new Date(Date.now() + (token.expires_in ?? 3600) * 1000),
        externalUserId,
        row.id,
        row.user_id,
      ]
    );
    if (!saved.rowCount) {
      throw new Error(
        'Huawei account could not be linked: the provider changed while linking.'
      );
    }
    return { success: true, externalUserId };
  } catch (error) {
    log('error', `[huawei] Token exchange failed: ${(error as Error).message}`);
    throw error;
  } finally {
    client.release();
  }
}

async function refreshAccessToken(userId: string): Promise<string> {
  const client = await getSystemClient();
  try {
    return await withProviderTokenLock(client, async () => {
      const result = await client.query(
        `SELECT id, encrypted_app_id, app_id_iv, app_id_tag, encrypted_app_key, app_key_iv, app_key_tag,
                encrypted_refresh_token, refresh_token_iv, refresh_token_tag
         FROM external_data_providers
         WHERE user_id = $1 AND provider_type = 'huawei'
         ORDER BY created_at ASC, id ASC
         LIMIT 1
         FOR UPDATE`,
        [userId]
      );
      const row = result.rows[0];
      if (!row?.encrypted_refresh_token) {
        throw new Error(RECONNECT_MESSAGE);
      }
      const clientId = await decrypt(
        row.encrypted_app_id,
        row.app_id_iv,
        row.app_id_tag,
        ENCRYPTION_KEY
      );
      const clientSecret = await decrypt(
        row.encrypted_app_key,
        row.app_key_iv,
        row.app_key_tag,
        ENCRYPTION_KEY
      );
      const refreshToken = await decrypt(
        row.encrypted_refresh_token,
        row.refresh_token_iv,
        row.refresh_token_tag,
        ENCRYPTION_KEY
      );
      const token = await requestToken({
        grant_type: 'refresh_token',
        refresh_token: String(refreshToken),
        client_id: String(clientId),
        client_secret: String(clientSecret),
      });
      if (!token.access_token) {
        throw new Error('Huawei did not return a new access token.');
      }
      const access = await encrypt(token.access_token, ENCRYPTION_KEY);
      // Huawei may or may not rotate the refresh token; keep the stored one
      // when it sends none.
      const refresh = token.refresh_token
        ? await encrypt(token.refresh_token, ENCRYPTION_KEY)
        : null;
      await client.query(
        `UPDATE external_data_providers
         SET encrypted_access_token = $1, access_token_iv = $2, access_token_tag = $3,
             encrypted_refresh_token = COALESCE($4, encrypted_refresh_token),
             refresh_token_iv = COALESCE($5, refresh_token_iv),
             refresh_token_tag = COALESCE($6, refresh_token_tag),
             token_expires_at = $7, updated_at = NOW()
         WHERE id = $9 AND user_id = $8 AND provider_type = 'huawei'`,
        [
          access.encryptedText,
          access.iv,
          access.tag,
          refresh?.encryptedText ?? null,
          refresh?.iv ?? null,
          refresh?.tag ?? null,
          new Date(Date.now() + (token.expires_in ?? 3600) * 1000),
          userId,
          row.id,
        ]
      );
      return token.access_token;
    });
  } catch (error) {
    log('error', `[huawei] Token refresh failed: ${(error as Error).message}`);
    throw error;
  } finally {
    client.release();
  }
}

/** A usable access token and the app's Client ID, or null when not linked. */
async function getCredentials(userId: string) {
  const client = await getSystemClient();
  let row;
  try {
    const result = await client.query(
      `SELECT encrypted_app_id, app_id_iv, app_id_tag,
              encrypted_access_token, access_token_iv, access_token_tag, token_expires_at
       FROM external_data_providers
       WHERE user_id = $1 AND provider_type = 'huawei'
       ORDER BY created_at ASC, id ASC
       LIMIT 1`,
      [userId]
    );
    row = result.rows[0];
  } finally {
    client.release();
  }
  if (!row?.encrypted_access_token) return null;
  const clientId = String(
    await decrypt(
      row.encrypted_app_id,
      row.app_id_iv,
      row.app_id_tag,
      ENCRYPTION_KEY
    )
  );
  const expiring =
    !row.token_expires_at ||
    new Date(row.token_expires_at) < new Date(Date.now() + 5 * 60 * 1000);
  const accessToken = expiring
    ? await refreshAccessToken(userId)
    : String(
        await decrypt(
          row.encrypted_access_token,
          row.access_token_iv,
          row.access_token_tag,
          ENCRYPTION_KEY
        )
      );
  return { accessToken, clientId };
}

async function getStatus(userId: string) {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT is_active, last_sync_at, token_expires_at, external_user_id,
              encrypted_access_token IS NOT NULL AS linked
       FROM external_data_providers
       WHERE user_id = $1 AND provider_type = 'huawei'
       ORDER BY created_at ASC, id ASC
       LIMIT 1`,
      [userId]
    );
    const row = result.rows[0];
    if (!row) return { connected: false, isActive: false };
    return {
      connected: !!row.linked,
      isActive: row.is_active,
      lastSyncAt: row.last_sync_at,
      tokenExpiresAt: row.token_expires_at,
      externalUserId: row.external_user_id,
    };
  } finally {
    client.release();
  }
}

/** Asks Huawei to withdraw the consent; the local tokens go either way. */
async function revokeConsent(userId: string) {
  try {
    const credentials = await getCredentials(userId);
    if (!credentials) return;
    await axios.delete(
      `${HUAWEI_API_HOST}${HUAWEI_API_PATH}/consents/${encodeURIComponent(credentials.clientId)}?deleteData=false`,
      {
        headers: { Authorization: `Bearer ${credentials.accessToken}` },
        timeout: 10_000,
        maxRedirects: 0,
      }
    );
  } catch (error) {
    log(
      'warn',
      `[huawei] Could not withdraw consent at Huawei: ${(error as Error).message}`
    );
  }
}

async function disconnectHuawei(userId: string) {
  await revokeConsent(userId);
  const client = await getSystemClient();
  try {
    await client.query(
      `UPDATE external_data_providers
       SET encrypted_access_token = NULL, access_token_iv = NULL, access_token_tag = NULL,
           encrypted_refresh_token = NULL, refresh_token_iv = NULL, refresh_token_tag = NULL,
           token_expires_at = NULL, external_user_id = NULL, is_active = FALSE, updated_at = NOW()
       WHERE user_id = $1 AND provider_type = 'huawei'`,
      [userId]
    );
    return { success: true };
  } finally {
    client.release();
  }
}

export {
  getAuthorizationUrl,
  exchangeCodeForTokens,
  refreshAccessToken,
  getCredentials,
  getStatus,
  disconnectHuawei,
};
export default {
  getAuthorizationUrl,
  exchangeCodeForTokens,
  refreshAccessToken,
  getCredentials,
  getStatus,
  disconnectHuawei,
};
