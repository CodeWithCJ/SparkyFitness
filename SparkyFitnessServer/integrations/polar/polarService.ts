import axios from 'axios';
import { getClient, getSystemClient } from '../../db/poolManager.js';
import { encrypt, decrypt, ENCRYPTION_KEY } from '../../security/encryption.js';
import { log } from '../../config/logging.js';
import polarDataProcessor, {
  type PolarActivityRecord,
} from './polarDataProcessor.js';
import { describeError } from '../../utils/errors.js';
import { loadUserTimezone } from '../../utils/timezoneLoader.js';
import { todayInZone, addDays, compareDays } from '@workspace/shared';
import { logRawResponse } from '../../utils/diagnosticLogger.js';
import { claimOAuthState, persistOAuthState } from '../../utils/oauthState.js';
const POLAR_AUTH_URL = 'https://flow.polar.com/oauth2/authorization';
const POLAR_TOKEN_URL = 'https://polarremote.com/v2/oauth2/token';
const POLAR_API_BASE_URL = 'https://www.polaraccesslink.com/v3';
/**
 * Construct the Polar authorization URL.
 */

async function getAuthorizationUrl(
  userId: string,
  redirectUri: string,
  providerId?: string | null
) {
  const client = await getSystemClient();
  try {
    // One statement issues the nonce and returns the credentials, so the
    // client_id in this URL always belongs to the row holding the nonce.
    const { state, encrypted_app_id, app_id_iv, app_id_tag } =
      await persistOAuthState(client, {
        userId,
        providerType: 'polar',
        providerId,
      });
    const clientId = await decrypt(
      encrypted_app_id,
      app_id_iv,
      app_id_tag,
      ENCRYPTION_KEY
    );
    const scope = 'accesslink.read_all';
    return `${POLAR_AUTH_URL}?response_type=code&client_id=${clientId}&scope=${scope}&state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`;
  } finally {
    client.release();
  }
}
/**
 * Exchange authorization code for tokens.
 */
async function exchangeCodeForTokens(
  state: unknown,
  code: string,
  redirectUri: string,
  actorUserId: string
) {
  const client = await getSystemClient();
  try {
    // Replaces the old compare-then-use: the previous providerId branch reached
    // the credential row by id+user_id with oauth_state absent from the lookup,
    // and the only thing behind it was a non-atomic equality check.
    const {
      id: finalProviderId,
      user_id: ownerUserId,
      encrypted_app_id,
      app_id_iv,
      app_id_tag,
      encrypted_app_key,
      app_key_iv,
      app_key_tag,
    } = await claimOAuthState(client, {
      state,
      providerType: 'polar',
      actorUserId,
    });
    const clientId = await decrypt(
      encrypted_app_id,
      app_id_iv,
      app_id_tag,
      ENCRYPTION_KEY
    );
    const clientSecret = await decrypt(
      encrypted_app_key,
      app_key_iv,
      app_key_tag,
      ENCRYPTION_KEY
    );
    const authHeader = Buffer.from(`${clientId}:${clientSecret}`).toString(
      'base64'
    );
    const response = await axios.post(
      POLAR_TOKEN_URL,
      `grant_type=authorization_code&code=${code}&redirect_uri=${encodeURIComponent(redirectUri)}`,
      {
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
      }
    );
    const { access_token, expires_in, x_user_id } = response.data;
    const encryptedAccess = await encrypt(access_token, ENCRYPTION_KEY);
    // Polar AccessLink tokens are long-lived and don't typically include a refresh token.
    // However, if the API ever provides one, we should store it. For now, we'll store a placeholder.
    const encryptedRefresh = await encrypt('no_refresh_token', ENCRYPTION_KEY); // Placeholder
    const expiresAt = new Date(Date.now() + (expires_in || 0) * 1000);
    const polarUserId = x_user_id;
    // Clear oauth_state after use and update tokens
    await client.query(
      `UPDATE external_data_providers
             SET encrypted_access_token = $1, access_token_iv = $2, access_token_tag = $3,
                 encrypted_refresh_token = $4, refresh_token_iv = $5, refresh_token_tag = $6,
                 token_expires_at = $7, external_user_id = $8, oauth_state = NULL, is_active = TRUE, updated_at = NOW()
             WHERE id = $9`,
      [
        encryptedAccess.encryptedText,
        encryptedAccess.iv,
        encryptedAccess.tag,
        encryptedRefresh.encryptedText,
        encryptedRefresh.iv,
        encryptedRefresh.tag,
        expiresAt,
        polarUserId,
        finalProviderId,
      ]
    );
    // Polar AccessLink. Check if user is already registered.
    try {
      // Try to fetch user info first. If this succeeds, the user is already registered.
      await axios.get(`${POLAR_API_BASE_URL}/users/${x_user_id}`, {
        headers: {
          Authorization: `Bearer ${access_token}`,
          Accept: 'application/json',
        },
      });
      log(
        'info',
        `User ${ownerUserId} (Polar ID: ${x_user_id}) is already registered with Polar AccessLink.`
      );
    } catch (getError) {
      // If 404 or 403 (unauthorized might mean not registered yet?), proceed to register
      // Note: Docs say 204 No Content if not found, or 404?
      // Docs say: "204 No Content when user with given userId is not found."
      // But getting a 401/403 here might mean the token is valid but user not linked?
      log(
        'info',
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        `User ${x_user_id} lookup status: ${getError.response ? getError.response.status : getError.message}. Proceeding to registration.`
      );
      const inputBody = `<register><member-id>${ownerUserId}</member-id></register>`;
      try {
        await axios.post(`${POLAR_API_BASE_URL}/users`, inputBody, {
          headers: {
            Authorization: `Bearer ${access_token}`,
            'Content-Type': 'application/xml',
            Accept: 'application/json',
          },
        });
        log(
          'info',
          `Successfully registered user ${ownerUserId} with Polar AccessLink.`
        );
      } catch (regError) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        if (regError.response && regError.response.status === 409) {
          log(
            'info',
            `User ${ownerUserId} already registered with Polar AccessLink (Conflict).`
          );
          // @ts-expect-error TS(2571): Object is of type 'unknown'.
        } else if (regError.response && regError.response.status === 401) {
          // Log details about 401 which is the current issue
          log(
            'error',
            // @ts-expect-error TS(2571): Object is of type 'unknown'.
            `401 Unauthorized during Polar Registration. Body: ${JSON.stringify(regError.response.data)}`
          );
          // If we got a 401 here, maybe the token is bad? But we just got it.
          // It is possible that V3 access requires a different flow?
          // For now, re-throw, but after logging.
          throw regError;
        } else {
          log(
            'error',
            // @ts-expect-error TS(2571): Object is of type 'unknown'.
            `Error registering user ${ownerUserId} with Polar AccessLink: ${regError.message} - ${JSON.stringify(regError.response?.data)}`
          );
          throw regError;
        }
      }
    }
    return { success: true, externalUserId: x_user_id, ownerUserId };
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    log('error', `Error exchanging Polar code for tokens: ${error.message}`);
    throw error;
  } finally {
    client.release();
  }
}
/**
 * Check for available notifications (Basic Auth).
 * Lists users who have new data available.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function checkNotifications(userId: any, providerId: any) {
  const client = await getSystemClient();
  try {
    const query = providerId
      ? {
          text: `SELECT encrypted_app_id, app_id_iv, app_id_tag, encrypted_app_key, app_key_iv, app_key_tag, external_user_id
                       FROM external_data_providers
                       WHERE id = $1 AND user_id = $2`,
          values: [providerId, userId],
        }
      : {
          text: `SELECT encrypted_app_id, app_id_iv, app_id_tag, encrypted_app_key, app_key_iv, app_key_tag, external_user_id
                       FROM external_data_providers
                       WHERE user_id = $1 AND provider_type = 'polar'`,
          values: [userId],
        };
    const result = await client.query(query.text, query.values);
    if (result.rows.length === 0) {
      log(
        'warn',
        `[Polar] Credentials not found for user ${userId} when checking notifications.`
      );
      return null;
    }
    const {
      encrypted_app_id,
      app_id_iv,
      app_id_tag,
      encrypted_app_key,
      app_key_iv,
      app_key_tag,
      external_user_id,
    } = result.rows[0];
    const clientId = await decrypt(
      encrypted_app_id,
      app_id_iv,
      app_id_tag,
      ENCRYPTION_KEY
    );
    const clientSecret = await decrypt(
      encrypted_app_key,
      app_key_iv,
      app_key_tag,
      ENCRYPTION_KEY
    );
    const authHeader = Buffer.from(`${clientId}:${clientSecret}`).toString(
      'base64'
    );
    log(
      'info',
      `Checking Polar notifications for user ${userId} (Polar ID: ${external_user_id})...`
    );
    const response = await axios.get(`${POLAR_API_BASE_URL}/notifications`, {
      headers: {
        Authorization: `Basic ${authHeader}`,
        Accept: 'application/json',
      },
    });
    // Response: { "available-user-data": [ { "user-id": 123, "data-type": "EXERCISE", ... } ] }
    const availableData = response.data['available-user-data'] || [];
    log('info', `[Polar] Notifications found: ${availableData.length}.`);
    // Filter for our user
    // external_user_id is stored as string in DB but might be number in API response?
    const userNotifications = availableData.filter(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (n: any) => String(n['user-id']) === String(external_user_id)
    );
    if (userNotifications.length > 0) {
      log(
        'info',
        `[Polar] Found ${userNotifications.length} pending notifications for this user: ${JSON.stringify(userNotifications)}`
      );
    } else {
      log(
        'info',
        '[Polar] No pending notifications found specifically for this user.'
      );
    }
    return userNotifications;
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error checking Polar notifications for user ${userId}: ${error.message}`
    );
    return null; // Don't throw, just log
  } finally {
    client.release();
  }
}
/**
 * Get a valid access token and external user ID.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getValidAccessToken(userId: any, providerId: any) {
  const client = await getClient(userId);
  try {
    const query = providerId
      ? {
          text: `SELECT encrypted_access_token, access_token_iv, access_token_tag, token_expires_at, external_user_id
                       FROM external_data_providers
                       WHERE id = $1 AND user_id = $2`,
          values: [providerId, userId],
        }
      : {
          text: `SELECT encrypted_access_token, access_token_iv, access_token_tag, token_expires_at, external_user_id
                       FROM external_data_providers
                       WHERE user_id = $1 AND provider_type = 'polar'`,
          values: [userId],
        };
    const providerResult = await client.query(query.text, query.values);
    if (providerResult.rows.length === 0) {
      throw new Error('Polar provider not configured for user.');
    }
    const {
      encrypted_access_token,
      access_token_iv,
      access_token_tag,
      external_user_id,
    } = providerResult.rows[0];
    const accessToken = await decrypt(
      encrypted_access_token,
      access_token_iv,
      access_token_tag,
      ENCRYPTION_KEY
    );
    // Note: Polar AccessLink access tokens are valid for life unless revoked.
    return { accessToken, externalUserId: external_user_id };
  } finally {
    client.release();
  }
}
/**
 * Create a transaction for a specific resource type.
 */

async function createTransaction(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  externalUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  accessToken: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type: any
) {
  try {
    // type is 'exercise' or 'physical-information'
    const response = await axios.post(
      `${POLAR_API_BASE_URL}/users/${externalUserId}/${type}-transactions`,
      {},
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      }
    );
    return response.data; // Contains resource url list (e.g. "exercises": [...]) and "resource-uri" etc.
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.response && error.response.status === 204) {
      // No content = no new data
      log('info', `No new Polar ${type} data available for user ${userId}.`);
      return null;
    }
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error creating Polar transaction (${type}) for user ${userId}: ${error.message}`
    );
    throw error;
  }
}
/**
 * Commit a transaction.
 */
async function commitTransaction(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  externalUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  accessToken: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  transactionId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type: any
) {
  try {
    await axios.put(
      `${POLAR_API_BASE_URL}/users/${externalUserId}/${type}-transactions/${transactionId}`,
      {},
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    return true;
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error committing Polar transaction (${type}:${transactionId}) for user ${userId}: ${error.message}`
    );
    return false;
  }
}
/**
 * Fetch Polar Physical Info.
 */

async function fetchPhysicalInfo(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  externalUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  accessToken: any
) {
  try {
    log(
      'info',
      `Creating Polar transaction (physical-information) for user ${userId}...`
    );
    // 1. Create Transaction
    const transaction = await createTransaction(
      userId,
      externalUserId,
      accessToken,
      'physical-information'
    );
    if (!transaction) return [];
    const transactionId = transaction['transaction-id'];
    const resourceUrls = transaction['physical-informations'] || [];
    const results = [];
    // 2. Fetch Data
    for (const url of resourceUrls) {
      try {
        const response = await axios.get(url, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
          },
        });
        const resourceId = url.split('/').pop();
        logRawResponse(
          'polar',
          `raw_physical_info_item_${resourceId}`,
          response.data
        );
        results.push(response.data);
      } catch (err) {
        log(
          'error',
          // @ts-expect-error TS(2571): Object is of type 'unknown'.
          `Error fetching physical info resource ${url}: ${err.message}`
        );
      }
    }
    // 3. Commit Transaction
    if (transactionId) {
      await commitTransaction(
        userId,
        externalUserId,
        accessToken,
        transactionId,
        'physical-information'
      );
    }
    return results;
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error fetching Polar physical info for user ${userId}: ${error.message}`
    );
    return [];
  }
}
/**
 * Fetch recent Polar Physical Info using List API.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchRecentPhysicalInfo(userId: any, accessToken: any) {
  try {
    log(
      'info',
      `Fetching recent Polar physical info (via User Profile fallback) for user ${userId}...`
    );
    // Find the external user ID first
    const client = await getSystemClient();
    let externalUserId = null;
    try {
      const result = await client.query(
        "SELECT external_user_id FROM external_data_providers WHERE user_id = $1 AND provider_type = 'polar'",
        [userId]
      );
      if (result.rows.length > 0) {
        externalUserId = result.rows[0].external_user_id;
      }
    } finally {
      client.release();
    }
    if (!externalUserId) {
      log(
        'warn',
        `Polar provider ID not found for user ${userId} to fetch profile fallback.`
      );
      return [];
    }
    const profile = await fetchUserProfile(userId, externalUserId, accessToken);
    if (profile && (profile.weight || profile.height)) {
      const data = {
        weight: profile.weight,
        height: profile.height,
        created: new Date().toISOString(),
      };
      logRawResponse('polar', 'raw_physical_info_list', [data]);
      return [data];
    }
    return [];
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error fetching recent Polar physical info fallback for user ${userId}: ${error.message}`
    );
    return [];
  }
}
/**
 * Fetch Polar Exercises.
 */

async function fetchExercises(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  externalUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  accessToken: any
) {
  return await fetchRecentExercises(userId, accessToken);
}
/**
 * Fetch recent exercises using the List API (last 30 days).
 * Use this for initial sync or manual sync to get data even if no new notification exists.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchRecentExercises(userId: any, accessToken: any) {
  try {
    log(
      'info',
      `Fetching recent Polar exercises (List API) for user ${userId}...`
    );
    // Use samples=true and zones=true to get full details
    const response = await axios.get(
      `${POLAR_API_BASE_URL}/exercises?samples=true&zones=true`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      }
    );
    logRawResponse('polar', 'raw_exercises_recent', response.data);
    const exercisesData = response.data || {};
    const exercises = Array.isArray(exercisesData)
      ? exercisesData
      : exercisesData.exercises || [];
    log(
      'info',
      `Fetched ${exercises.length} recent exercises (List API) for user ${userId}.`
    );
    return exercises;
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error fetching recent Polar exercises (List API) for user ${userId}: ${error.message}`
    );
    return [];
  }
}
/** Polar rejects a range whose `from` and `to` are more than 28 days apart. */
const POLAR_MAX_RANGE_DAYS = 28;

export interface PolarDateRange {
  from: string;
  to: string;
}

/**
 * Splits [startDate, endDate] into ranges Polar accepts, oldest first.
 */
export function splitPolarRange(
  startDate: string,
  endDate: string
): PolarDateRange[] {
  const ranges: PolarDateRange[] = [];
  let from = startDate;
  while (compareDays(from, endDate) <= 0) {
    const last = addDays(from, POLAR_MAX_RANGE_DAYS);
    const to = compareDays(last, endDate) > 0 ? endDate : last;
    ranges.push({ from, to });
    from = addDays(to, 1);
  }
  return ranges;
}

/**
 * Fetch daily activity for a range, or the last 28 days without one. A failed
 * part of a long range is skipped and listed in `failed`, so the rest is still
 * returned.
 */
async function fetchDailyActivity(
  userId: string,
  accessToken: string | null | undefined,
  startDate?: string | null,
  endDate?: string | null
): Promise<{ activities: PolarActivityRecord[]; failed: PolarDateRange[] }> {
  const today = todayInZone(await loadUserTimezone(userId));
  const end = endDate ?? today;
  const start = startDate ?? addDays(end, -POLAR_MAX_RANGE_DAYS);
  const activities: PolarActivityRecord[] = [];
  const failed: PolarDateRange[] = [];
  for (const { from, to } of splitPolarRange(start, end)) {
    try {
      log('debug', `Requesting Polar activity from ${from} to ${to}`);
      const response = await axios.get(
        `${POLAR_API_BASE_URL}/users/activities?from=${from}&to=${to}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
          },
        }
      );
      const data = response.data || {};
      activities.push(
        ...(Array.isArray(data)
          ? data
          : data.activities || data['activity-log'] || [])
      );
    } catch (error: unknown) {
      failed.push({ from, to });
      log(
        'error',
        `Error fetching Polar daily activity from ${from} to ${to} for user ${userId}: ${describeError(error)}`
      );
    }
  }
  logRawResponse('polar', 'raw_activity_list', activities);
  log(
    'info',
    `Fetched ${activities.length} days of Polar daily activity for user ${userId}.`
  );
  return { activities, failed };
}
/**
 * Fetch Polar User Profile (for weight/height).
 */

async function fetchUserProfile(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  externalUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  accessToken: any
) {
  try {
    log(
      'info',
      `Fetching Polar user profile for user ${userId} (Polar ID: ${externalUserId})...`
    );
    const response = await axios.get(
      `${POLAR_API_BASE_URL}/users/${externalUserId}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      }
    );
    logRawResponse('polar', 'raw_user_profile', response.data);
    return response.data;
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error fetching Polar user profile for user ${userId}: ${error.message}`
    );
    return null;
  }
}
/**
 * Fetch recent Sleep data using List API (last 28 days).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchRecentSleepData(userId: any, accessToken: any) {
  try {
    log(
      'info',
      `Fetching recent Polar sleep data (List API) for user ${userId}...`
    );
    const response = await axios.get(`${POLAR_API_BASE_URL}/users/sleep`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    logRawResponse('polar', 'raw_sleep', response.data);
    const sleepData = response.data.nights || [];
    log(
      'info',
      `Fetched ${sleepData.length} nights of recent sleep data (List API) for user ${userId}.`
    );
    return sleepData;
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error fetching recent Polar sleep data (List API) for user ${userId}: ${error.message}`
    );
    return [];
  }
}
/**
 * Fetch recent Nightly Recharge data using List API (last 28 days).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchRecentNightlyRecharge(userId: any, accessToken: any) {
  try {
    log(
      'info',
      `Fetching recent Polar nightly recharge data (List API) for user ${userId}...`
    );
    const response = await axios.get(
      `${POLAR_API_BASE_URL}/users/nightly-recharge`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      }
    );
    logRawResponse('polar', 'raw_nightly_recharge', response.data);
    const rechargeData = response.data.recharges || [];
    log(
      'info',
      `Fetched ${rechargeData.length} records of recent nightly recharge data (List API) for user ${userId}.`
    );
    return rechargeData;
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error fetching recent Polar nightly recharge data (List API) for user ${userId}: ${error.message}`
    );
    return [];
  }
}
/**
 * Fetch recent Cardio Load data (last 28 days).
 */
async function fetchRecentCardioLoad(
  userId: string,
  accessToken: string | null | undefined
): Promise<Record<string, unknown>[]> {
  if (!accessToken) return [];
  try {
    log('info', `Fetching recent Polar cardio load data for user ${userId}...`);
    const response = await axios.get(
      `${POLAR_API_BASE_URL}/users/cardio-load`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      }
    );
    logRawResponse('polar', 'raw_cardio_load', response.data);
    const data = response.data;
    const cardioLoadData = Array.isArray(data)
      ? data
      : data?.['cardio-loads'] || data?.cardio_loads || [];
    log(
      'info',
      `Fetched ${cardioLoadData.length} records of recent cardio load data for user ${userId}.`
    );
    return cardioLoadData;
  } catch (error: unknown) {
    const errMessage = error instanceof Error ? error.message : String(error);
    log(
      'error',
      `Error fetching recent Polar cardio load data for user ${userId}: ${errMessage}`
    );
    return [];
  }
}

/**
 * Fetch continuous heart rate for one range from `splitPolarRange`. Polar
 * requires both dates.
 */
async function fetchContinuousHeartRate(
  userId: string,
  accessToken: string | null | undefined,
  from: string,
  to: string
): Promise<unknown> {
  if (!accessToken) return null;
  try {
    log(
      'info',
      `Fetching Polar continuous heart rate from ${from} to ${to} for user ${userId}...`
    );
    const response = await axios.get(
      `${POLAR_API_BASE_URL}/users/continuous-heart-rate?from=${from}&to=${to}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      }
    );
    logRawResponse('polar', `raw_continuous_heart_rate_${from}`, response.data);
    return response.data;
  } catch (error: unknown) {
    log(
      'error',
      `Error fetching Polar continuous heart rate from ${from} to ${to} for user ${userId}: ${describeError(error)}`
    );
    return null;
  }
}

/**
 * Fetch recent SpO2 biosensing data.
 */
async function fetchRecentSpO2(
  userId: string,
  accessToken: string | null | undefined
): Promise<unknown> {
  if (!accessToken) return null;
  try {
    log('info', `Fetching recent Polar SpO2 data for user ${userId}...`);
    const response = await axios.get(
      `${POLAR_API_BASE_URL}/users/biosensing/spo2`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      }
    );
    logRawResponse('polar', 'raw_spo2', response.data);
    return response.data;
  } catch (error: unknown) {
    const errMessage = error instanceof Error ? error.message : String(error);
    log(
      'error',
      `Error fetching recent Polar SpO2 data for user ${userId}: ${errMessage}`
    );
    return null;
  }
}

/**
 * Fetch recent Body Temperature biosensing data.
 */
async function fetchRecentBodyTemperature(
  userId: string,
  accessToken: string | null | undefined
): Promise<unknown> {
  if (!accessToken) return null;
  try {
    log(
      'info',
      `Fetching recent Polar body temperature data for user ${userId}...`
    );
    const response = await axios.get(
      `${POLAR_API_BASE_URL}/users/biosensing/bodytemperature`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      }
    );
    logRawResponse('polar', 'raw_body_temperature', response.data);
    return response.data;
  } catch (error: unknown) {
    const errMessage = error instanceof Error ? error.message : String(error);
    log(
      'error',
      `Error fetching recent Polar body temperature data for user ${userId}: ${errMessage}`
    );
    return null;
  }
}

/**
 * Fetch recent Skin Temperature biosensing data.
 */
async function fetchRecentSkinTemperature(
  userId: string,
  accessToken: string | null | undefined
): Promise<unknown> {
  if (!accessToken) return null;
  try {
    log(
      'info',
      `Fetching recent Polar skin temperature data for user ${userId}...`
    );
    const response = await axios.get(
      `${POLAR_API_BASE_URL}/users/biosensing/skintemperature`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      }
    );
    logRawResponse('polar', 'raw_skin_temperature', response.data);
    return response.data;
  } catch (error: unknown) {
    const errMessage = error instanceof Error ? error.message : String(error);
    log(
      'error',
      `Error fetching recent Polar skin temperature data for user ${userId}: ${errMessage}`
    );
    return null;
  }
}

/**
 * Fetch and process Polar data.
 * @deprecated Use services/polarService.js for orchestration and mock data support.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchAndProcessPolarData(userId: any, createdByUserId: any) {
  log(
    'warn',
    '[polarIntegrationService] fetchAndProcessPolarData is deprecated. Use services/polarService.js instead.'
  );
  // @ts-expect-error TS(2554): Expected 2 arguments, but got 1.
  const accessToken = await getValidAccessToken(userId);
  // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
  const physicalInfo = await fetchPhysicalInfo(userId, accessToken);
  if (physicalInfo) {
    await polarDataProcessor.processPolarPhysicalInfo(
      userId,
      createdByUserId,
      // @ts-expect-error TS(2345): Argument of type 'any[]' is not assignable to para... Remove this comment to see the full error message
      physicalInfo
    );
  }
  // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
  const exercises = await fetchExercises(userId, accessToken);
  if (exercises) {
    await polarDataProcessor.processPolarExercises(
      userId,
      createdByUserId,
      exercises
    );
  }
  return { success: true };
}
/**
 * Disconnect Polar account.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function disconnectPolar(userId: any, providerId: any) {
  const client = await getClient(userId);
  try {
    const query = providerId
      ? {
          text: `UPDATE external_data_providers
                       SET encrypted_access_token = NULL, access_token_iv = NULL, access_token_tag = NULL,
                           token_expires_at = NULL, external_user_id = NULL, is_active = FALSE, updated_at = NOW()
                       WHERE id = $1 AND user_id = $2`,
          values: [providerId, userId],
        }
      : {
          text: `UPDATE external_data_providers
                       SET encrypted_access_token = NULL, access_token_iv = NULL, access_token_tag = NULL,
                           token_expires_at = NULL, external_user_id = NULL, is_active = FALSE, updated_at = NOW()
                       WHERE user_id = $1 AND provider_type = 'polar'`,
          values: [userId],
        };
    await client.query(query.text, query.values);
    log(
      'info',
      `Polar account disconnected for user ${userId}${providerId ? ` (Provider ID: ${providerId})` : ''}`
    );
    return { success: true };
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error disconnecting Polar account for user ${userId}: ${error.message}`
    );
    throw error;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getStatus(userId: any, providerId: any) {
  const client = await getClient(userId);
  try {
    const query = providerId
      ? {
          text: `SELECT last_sync_at, token_expires_at, is_active
                       FROM external_data_providers
                       WHERE id = $1 AND user_id = $2`,
          values: [providerId, userId],
        }
      : {
          text: `SELECT last_sync_at, token_expires_at, is_active
                       FROM external_data_providers
                       WHERE user_id = $1 AND provider_type = 'polar'`,
          values: [userId],
        };
    const result = await client.query(query.text, query.values);
    if (result.rows.length === 0) {
      return { connected: false, lastSyncAt: null, tokenExpiresAt: null };
    }
    const { last_sync_at, token_expires_at, is_active } = result.rows[0];
    return {
      connected: is_active,
      lastSyncAt: last_sync_at,
      tokenExpiresAt: token_expires_at,
    };
  } finally {
    client.release();
  }
}
export { getAuthorizationUrl };
export { exchangeCodeForTokens };
export { fetchPhysicalInfo };
export { fetchRecentPhysicalInfo };
export { fetchExercises };
export { fetchRecentExercises };
export { fetchDailyActivity };
export { fetchRecentSleepData };
export { fetchRecentNightlyRecharge };
export { fetchRecentCardioLoad };
export { fetchContinuousHeartRate };
export { fetchRecentSpO2 };
export { fetchRecentBodyTemperature };
export { fetchRecentSkinTemperature };
export { fetchUserProfile };
export { checkNotifications };
export { fetchAndProcessPolarData };
export { disconnectPolar };
export { getStatus };
export { getValidAccessToken };
export { createTransaction };
export { commitTransaction };
export default {
  getAuthorizationUrl,
  exchangeCodeForTokens,
  fetchPhysicalInfo,
  fetchRecentPhysicalInfo,
  fetchExercises,
  fetchRecentExercises,
  fetchDailyActivity,
  fetchRecentSleepData,
  fetchRecentNightlyRecharge,
  fetchRecentCardioLoad,
  fetchContinuousHeartRate,
  splitPolarRange,
  fetchRecentSpO2,
  fetchRecentBodyTemperature,
  fetchRecentSkinTemperature,
  fetchUserProfile,
  checkNotifications,
  fetchAndProcessPolarData,
  disconnectPolar,
  getStatus,
  getValidAccessToken,
  createTransaction,
  commitTransaction,
};
