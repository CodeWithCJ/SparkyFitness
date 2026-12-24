import {
  getMockDataSource,
  isMockCaptureEnabled,
} from '../../utils/mockDataContext.js';
import http from 'http';
import https from 'https';
import { log } from '../../config/logging.js';
import axios from 'axios';
import type { AxiosResponse } from 'axios';
import externalProviderRepository from '../../models/externalProviderRepository.js';
import { encrypt, ENCRYPTION_KEY } from '../../security/encryption.js';
import {
  GarminJwtPayload,
  GarminTokenPayload,
  GarminLoginResponseDto,
} from '../../types/garmin.js';
import {
  openGarminMfaState,
  sealGarminMfaState,
  type GarminMfaState,
} from './garminMfaState.js';
import { addDays, GARMIN_PERSONAL_PROVIDER_TYPE } from '@workspace/shared';
import { expandPersonalApiActivities } from './garminPersonalActivityFiles.js';
import {
  getGarminConnection,
  PersonalApiKeyRefusedError,
  refreshPersonalApiToken,
  saveGarminPersonalApiConnection,
  type PersonalApiToken,
} from '../../models/garminPersonalApiRepository.js';

/** The Garmin service's login reply; a pending sign-in arrives unsealed. */
interface GarminServiceLoginResponse {
  status?: string;
  tokens?: GarminTokenPayload;
  client_state?: GarminMfaState;
}

const GARMIN_MICROSERVICE_URL =
  process.env.GARMIN_MICROSERVICE_URL || 'http://localhost:8000'; // Default for local dev

const httpAgent = new http.Agent({ keepAlive: true, timeout: 60000 });
const httpsAgent = new https.Agent({ keepAlive: true, timeout: 60000 });

const garminAxios = axios.create({
  httpAgent,
  httpsAgent,
  timeout: 120000,
});

/**
 * Execute a POST request to the Garmin microservice with automatic retries on transient connection errors.
 */
async function postWithRetry<T = unknown>(
  url: string,
  data: unknown,
  retries = 2
): Promise<AxiosResponse<T>> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await garminAxios.post<T>(url, data);
    } catch (err: unknown) {
      const isTransient =
        axios.isAxiosError(err) &&
        (err.code === 'ECONNRESET' ||
          err.code === 'ETIMEDOUT' ||
          err.code === 'ECONNREFUSED' ||
          err.code === 'ECONNABORTED' ||
          err.code === 'EAI_AGAIN' ||
          Boolean(
            err.message && err.message.toLowerCase().includes('timeout')
          ) ||
          (err.response?.status !== undefined && err.response.status >= 500));
      if (attempt < retries && isTransient) {
        const delayMs = (attempt + 1) * 1000;
        log(
          'warn',
          `[garminConnectService] Transient error calling ${url} (${err instanceof Error ? err.message : String(err)}). Retrying in ${delayMs}ms (attempt ${attempt + 1}/${retries})...`
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw new Error(`Failed after ${retries} retries`);
}

/**
 * Extract a human-meaningful detail string from any error thrown by an
 * axios call to the Garmin microservice. Handles three failure shapes:
 *
 *   1. The microservice returned an HTTPException with `detail` (most cases).
 *   2. axios threw a connection-level error before any response (e.g. the
 *      microservice container isn't running) — surface `error.code`
 *      (ECONNREFUSED / ETIMEDOUT / ENOTFOUND) so the operator can diagnose.
 *   3. Any other Error — fall back to `.message`, then `String(error)`,
 *      then a literal placeholder.
 *
 * Previously the four catch blocks in this file deduplicated this logic
 * inline, and when axios produced an error with empty `.message` (which
 * happens for some connection failures), the resulting toast read
 * "Failed to login to Garmin: " with nothing after.
 */
function formatGarminMicroserviceError(error: unknown): {
  detail: string;
  errorData: unknown;
} {
  const isAxiosError = axios.isAxiosError(error);
  const errorData = isAxiosError ? (error.response?.data ?? null) : null;
  const responseDetail =
    errorData && typeof errorData === 'object' && 'detail' in errorData
      ? String((errorData as { detail: unknown }).detail)
      : null;
  const messageDetail =
    error instanceof Error && error.message ? error.message : null;
  const codeDetail = isAxiosError && error.code ? error.code : null;
  const detail =
    responseDetail ||
    messageDetail ||
    codeDetail ||
    String(error) ||
    'Unknown error';
  return { detail, errorData: errorData ?? codeDetail ?? detail };
}

/** A status an error of ours already carries, such as the read-only refusal. */
function statusCodeOf(error: unknown): number | undefined {
  if (error && typeof error === 'object' && 'statusCode' in error) {
    const { statusCode } = error as { statusCode: unknown };
    return typeof statusCode === 'number' ? statusCode : undefined;
  }
  return undefined;
}

/**
 * Rethrows a Garmin service failure with its message, keeping a 4xx status
 * (a wrong password or code is 401, Garmin's rate limit 429) so the error
 * handler answers with it instead of a 500.
 */
function garminServiceError(message: string, error: unknown): Error {
  const status = axios.isAxiosError(error)
    ? error.response?.status
    : statusCodeOf(error);
  return Object.assign(
    new Error(message, { cause: error }),
    status !== undefined && status >= 400 && status < 500
      ? { statusCode: status }
      : {}
  );
}

async function garminLogin(
  userId: string,
  email: string,
  password: string
): Promise<GarminLoginResponseDto> {
  let data: GarminServiceLoginResponse;
  try {
    const response = await postWithRetry<GarminServiceLoginResponse>(
      `${GARMIN_MICROSERVICE_URL}/auth/garmin/login`,
      {
        user_id: userId,
        email: email,
        password: password,
      }
    );
    data = response.data;
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log('error', `Error during Garmin login for user ${userId}:`, errorData);
    throw garminServiceError(`Failed to login to Garmin: ${detail}`, error);
  }
  if (data.status === 'needs_mfa' && data.client_state) {
    return {
      status: 'needs_mfa',
      client_state: await sealGarminMfaState(userId, data.client_state),
    };
  }
  return { status: data.status, tokens: data.tokens };
}

async function garminResumeLogin(
  userId: string,
  clientState: string,
  mfaCode: string
): Promise<GarminLoginResponseDto> {
  const state = await openGarminMfaState(userId, clientState);
  try {
    // No retries: the code may already have reached Garmin, and sending it
    // again cannot succeed.
    const response = await postWithRetry<GarminLoginResponseDto>(
      `${GARMIN_MICROSERVICE_URL}/auth/garmin/resume_login`,
      {
        user_id: userId,
        client_state: state,
        mfa_code: mfaCode,
      },
      0
    );
    return response.data; // Should contain tokens
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log('error', `Error during Garmin MFA for user ${userId}:`, errorData);
    throw garminServiceError(`Failed to complete Garmin MFA: ${detail}`, error);
  }
}

async function prepareGarminTokens(
  userId: string,
  tokensObj: GarminTokenPayload
) {
  if (!tokensObj.di_token) {
    throw new Error('Unexpected token structure: missing di_token.');
  }

  let expiresAt: Date | null = null;
  let externalUserId: string = `garmin_user_${userId}`;

  try {
    // JWTs themselves are always base64 encoded, so this split/decode stays
    const payloadBase64 = tokensObj.di_token.split('.')[1];
    const payloadJson = JSON.parse(
      Buffer.from(payloadBase64, 'base64').toString('utf8')
    ) as GarminJwtPayload;

    if (payloadJson.exp) {
      expiresAt = new Date(payloadJson.exp * 1000);
    }
    if (payloadJson.garmin_guid) {
      externalUserId = payloadJson.garmin_guid;
    }
  } catch {
    log(
      'warn',
      `Failed to decode JWT payload from di_token for user ${userId}`
    );
  }

  log('debug', 'handleGarminTokens: Extracted Tokens', {
    di_client_id: tokensObj.di_client_id,
    expires_at: expiresAt,
    external_user_id: externalUserId,
  });

  // Stringify the pure JSON object for encryption/storage
  const tokensString = JSON.stringify(tokensObj);
  const encryptedGarthDump = await encrypt(tokensString, ENCRYPTION_KEY);
  return {
    encrypted_garth_dump: encryptedGarthDump.encryptedText,
    garth_dump_iv: encryptedGarthDump.iv,
    garth_dump_tag: encryptedGarthDump.tag,
    token_expires_at: expiresAt,
    external_user_id: externalUserId,
  };
}

async function resetWaterPushForNewAccount(userId: string): Promise<void> {
  // Loaded only here: this runs once, when the Garmin account changes.
  const waterPushRepo =
    await import('../../models/garminWaterPushRepository.js');
  await waterPushRepo.setPushSetting(userId, false);
  await waterPushRepo.clearPushes(userId);
}

async function handleGarminTokens(
  userId: string,
  tokensObj: GarminTokenPayload
) {
  try {
    const tokens = await prepareGarminTokens(userId, tokensObj);
    const provider =
      await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
        userId,
        'garmin'
      );

    const updateData = {
      provider_name: 'garmin',
      provider_type: 'garmin',
      user_id: userId,
      is_active: true,
      base_url: 'https://connect.garmin.com',
      ...tokens,
    };

    let savedProvider;
    if (provider && provider.id) {
      if (
        provider.external_user_id &&
        tokens.external_user_id &&
        provider.external_user_id !== tokens.external_user_id
      ) {
        // A different Garmin account: what was sent, and the opt-in to send,
        // belonged to the old one. Done before the link changes, so a failure
        // leaves the old link and a retry of the login does the reset again.
        await resetWaterPushForNewAccount(userId);
      }
      savedProvider =
        await externalProviderRepository.updateExternalDataProvider(
          provider.id,
          userId,
          updateData
        );
      log('info', `Updated Garmin provider entry for user ${userId}.`);
    } else {
      savedProvider =
        await externalProviderRepository.createExternalDataProvider(updateData);
      log('info', `Created new Garmin provider entry for user ${userId}.`);
    }
    return savedProvider;
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    log(
      'error',
      `Error handling Garmin tokens for user ${userId}:`,
      errorMessage
    );
    throw new Error(`Failed to handle Garmin tokens: ${errorMessage}`, {
      cause: error,
    });
  }
}

/**
 * Saves tokens the Garmin service refreshed while serving a request made with
 * sentTokens. Skips the save when newer tokens were stored in the meantime, so
 * a slower overlapping request cannot overwrite them with older ones.
 */
async function saveRefreshedGarminTokens(
  userId: string,
  sentTokens: string,
  newTokens: GarminTokenPayload
) {
  try {
    const tokens = await prepareGarminTokens(userId, newTokens);
    const saved =
      await externalProviderRepository.replaceGarminTokensIfUnchanged(
        userId,
        sentTokens,
        tokens
      );
    if (!saved) {
      log(
        'info',
        `Skipped saving refreshed Garmin tokens for user ${userId}: newer tokens were saved in the meantime.`
      );
    }
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    log(
      'error',
      `Error saving refreshed Garmin tokens for user ${userId}:`,
      errorMessage
    );
    throw new Error(`Failed to save refreshed Garmin tokens: ${errorMessage}`, {
      cause: error,
    });
  }
}

/**
 * Splits a calendar day range [startDate, endDate] into consecutive chunks of maximum chunkSizeDays days.
 */
function getGarminDateChunks(
  startDate: string,
  endDate: string,
  chunkSizeDays = 7
): Array<{ start: string; end: string }> {
  const chunks: Array<{ start: string; end: string }> = [];
  let currentStart = startDate;
  const endLimit = endDate;
  const daysOffset = Math.max(1, chunkSizeDays) - 1;

  while (currentStart <= endLimit) {
    const nextEndCandidate = addDays(currentStart, daysOffset);
    const nextEnd = nextEndCandidate <= endLimit ? nextEndCandidate : endLimit;
    chunks.push({
      start: currentStart,
      end: nextEnd,
    });
    currentStart = addDays(nextEnd, 1);
  }
  return chunks;
}

/**
 * The sign-in tokens, for what only the sign-in connection can do: sending
 * workouts and courses to Garmin. The Personal API is read-only.
 */
async function getDecryptedGarminTokens(userId: string): Promise<string> {
  const provider =
    await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
      userId,
      'garmin'
    );
  if (provider?.provider_type === GARMIN_PERSONAL_PROVIDER_TYPE) {
    throw Object.assign(
      new Error(
        'Sending to Garmin needs the Garmin (unofficial) sign-in. A Garmin Personal API key can only read data.'
      ),
      { statusCode: 409 }
    );
  }
  if (!provider || !provider.garth_dump) {
    throw new Error('Garmin tokens not found for this user.');
  }
  return provider.garth_dump;
}

/** What a data request sends the Garmin service to read with. */
type GarminCredentials = { tokens: string } | { personal_api_token: string };

// A token is traded again once it has less than an hour left, so one never
// runs out halfway through a sync.
const PERSONAL_API_TOKEN_MARGIN_MS = 60 * 60 * 1000;

/** Trades a Personal API key for the 24-hour token Garmin issues. */
async function exchangeGarminPersonalApiKey(
  userId: string,
  apiKey: string
): Promise<PersonalApiToken> {
  try {
    const response = await postWithRetry<{
      access_token?: string;
      expires_at?: string;
    }>(`${GARMIN_MICROSERVICE_URL}/auth/garmin/personal/token`, {
      user_id: userId,
      api_key: apiKey,
    });
    const expiresAt = new Date(response.data.expires_at ?? '');
    if (!response.data.access_token || Number.isNaN(expiresAt.getTime())) {
      throw new Error('The Garmin service returned no usable token.');
    }
    return { accessToken: response.data.access_token, expiresAt };
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    // The reply can echo the request; never log the key itself.
    log(
      'error',
      `Error exchanging a Garmin Personal API key for user ${userId}:`,
      errorData
    );
    throw garminServiceError(
      `Garmin did not accept the Personal API key: ${detail}`,
      error
    );
  }
}

/**
 * Connects Garmin with a Personal API key. The key is checked by trading it
 * for a token before anything is saved, and replaces a sign-in connection.
 */
async function connectGarminPersonalApi(userId: string, apiKey: string) {
  const token = await exchangeGarminPersonalApiKey(userId, apiKey);
  const provider = await saveGarminPersonalApiConnection(userId, apiKey, token);
  log('info', `Connected Garmin with a Personal API key for user ${userId}.`);
  return provider;
}

async function getGarminCredentials(
  userId: string,
  forceNewToken = false
): Promise<GarminCredentials> {
  const connection = await getGarminConnection(userId);
  if (!connection) {
    throw new Error('Garmin tokens not found for this user.');
  }
  if (connection.providerType !== GARMIN_PERSONAL_PROVIDER_TYPE) {
    if (!connection.garthDump) {
      throw new Error('Garmin tokens not found for this user.');
    }
    return { tokens: connection.garthDump };
  }
  const token = await refreshPersonalApiToken(userId, async (stored) => {
    const stillGood =
      !forceNewToken &&
      stored.accessToken &&
      stored.tokenExpiresAt &&
      stored.tokenExpiresAt.getTime() - Date.now() >
        PERSONAL_API_TOKEN_MARGIN_MS;
    if (stillGood) return null;
    if (!stored.apiKey) {
      throw new Error('The Garmin Personal API key is missing; connect again.');
    }
    try {
      return await exchangeGarminPersonalApiKey(userId, stored.apiKey);
    } catch (error: unknown) {
      if (isRefusedKey(error)) {
        throw new PersonalApiKeyRefusedError(
          'Garmin no longer accepts this Personal API key; connect a new one.',
          { cause: error }
        );
      }
      throw error;
    }
  });
  if (!token) {
    throw new Error('Garmin tokens not found for this user.');
  }
  return { personal_api_token: token.accessToken };
}

/** Garmin turned the key down itself (401/403), not a network or rate-limit failure. */
function isRefusedKey(error: unknown): boolean {
  const status = statusCodeOf(error);
  return status === 401 || status === 403;
}

function isAuthRejection(error: unknown): boolean {
  const status = axios.isAxiosError(error) ? error.response?.status : undefined;
  return status === 401 || status === 403;
}

/**
 * Posts a data request with the person's Garmin credentials and keeps any
 * sign-in tokens the service refreshed. A Personal API token can stop working
 * before it expires (the key was deleted or replaced in Garmin Connect), so a
 * refused one is traded for a new token once; a deleted key then fails there.
 */
async function postGarminData<T extends { new_tokens?: GarminTokenPayload }>(
  userId: string,
  path: string,
  body: Record<string, unknown>
): Promise<T> {
  let credentials = await getGarminCredentials(userId);
  const send = (current: GarminCredentials) =>
    postWithRetry<T>(`${GARMIN_MICROSERVICE_URL}${path}`, {
      user_id: userId,
      ...body,
      ...current,
    });
  let response: AxiosResponse<T>;
  try {
    response = await send(credentials);
  } catch (error: unknown) {
    if (!('personal_api_token' in credentials) || !isAuthRejection(error)) {
      throw error;
    }
    credentials = await getGarminCredentials(userId, true);
    response = await send(credentials);
  }
  if ('tokens' in credentials && response.data.new_tokens) {
    log(
      'info',
      `Detected token refresh during a Garmin request (${path}) for user ${userId}. Updating...`
    );
    await saveRefreshedGarminTokens(
      userId,
      credentials.tokens,
      response.data.new_tokens
    );
  }
  return response.data;
}

/**
 * The tokens of the caller's own Garmin link, picked from their own providers
 * so a public provider another account owns can never shadow it.
 */
async function getOwnGarminTokens(userId: string): Promise<string> {
  const providers =
    await externalProviderRepository.getExternalDataProvidersByUserId(
      userId,
      userId
    );
  const provider = providers.find(
    (p: { provider_name: string; user_id: string; garth_dump?: string }) =>
      p.provider_name === 'garmin' && p.user_id === userId
  );
  if (!provider || !provider.garth_dump) {
    throw new Error('Garmin tokens not found for this user.');
  }
  return provider.garth_dump;
}

/**
 * Fetches a single chunk of Health and Wellness data from the Garmin microservice.
 */
/**
 * The microservice takes the mock-data options per request rather than from its
 * own env, so each call forwards whatever the current sync's context holds.
 * Both are absent on a normal sync.
 */
function mockDataPayload(): {
  data_source?: string;
  save_mock_data?: boolean;
} {
  const dataSource = getMockDataSource();
  const saveMockData = isMockCaptureEnabled();
  return {
    ...(dataSource ? { data_source: dataSource } : {}),
    ...(saveMockData ? { save_mock_data: true } : {}),
  };
}

async function fetchGarminHealthAndWellnessChunk(
  userId: string,
  startDate: string,
  endDate: string,
  metricTypes?: string[]
): Promise<{
  data: Record<string, Array<Record<string, unknown>>>;
  new_tokens?: GarminTokenPayload;
}> {
  try {
    const result = await postGarminData<{
      data?: Record<string, Array<Record<string, unknown>>>;
      new_tokens?: GarminTokenPayload;
    }>(userId, '/data/health_and_wellness', {
      start_date: startDate,
      end_date: endDate,
      metric_types: metricTypes || [],
      // Intraday steps are stored under the check-in permission, which the
      // routes require before this runs; an older Server never sends this.
      include_intraday_steps: true,
      ...mockDataPayload(),
    });
    return {
      data: result.data || {},
      new_tokens: result.new_tokens,
    };
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log(
      'error',
      `Error fetching Garmin health and wellness chunk for user ${userId} from ${startDate} to ${endDate}:`,
      errorData
    );
    throw new Error(
      `Failed to fetch Garmin health and wellness chunk (${startDate} to ${endDate}): ${detail}`,
      { cause: error }
    );
  }
}

/**
 * Fetches a single chunk of Activities and Workouts from the Garmin microservice.
 */
async function fetchGarminActivitiesAndWorkoutsChunk(
  userId: string,
  startDate: string,
  endDate: string,
  activityType?: string
): Promise<{
  activities: unknown[];
  workouts: unknown[];
  new_tokens?: GarminTokenPayload;
}> {
  try {
    const result = await postGarminData<{
      activities?: unknown[];
      workouts?: unknown[];
      new_tokens?: GarminTokenPayload;
    }>(userId, '/data/activities_and_workouts', {
      start_date: startDate,
      end_date: endDate,
      activity_type: activityType,
      ...mockDataPayload(),
    });
    const activities = Array.isArray(result.activities)
      ? result.activities
      : [];
    return {
      // Only a Personal API answer carries original files; a sign-in's
      // activities pass through unchanged.
      activities: expandPersonalApiActivities(activities, userId),
      workouts: Array.isArray(result.workouts) ? result.workouts : [],
      new_tokens: result.new_tokens,
    };
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log(
      'error',
      `Error fetching Garmin activities chunk for user ${userId} from ${startDate} to ${endDate}:`,
      errorData
    );
    throw new Error(
      `Failed to fetch Garmin activities chunk (${startDate} to ${endDate}): ${detail}`,
      { cause: error }
    );
  }
}

/**
 * Fetches a single chunk of Nutrition Diary data from the Garmin microservice.
 */
async function fetchGarminNutritionDiaryChunk(
  userId: string,
  startDate: string,
  endDate: string
): Promise<{
  nutrition_data: Array<Record<string, unknown>>;
  new_tokens?: GarminTokenPayload;
}> {
  try {
    const result = await postGarminData<{
      nutrition_data?: Array<Record<string, unknown>>;
      new_tokens?: GarminTokenPayload;
    }>(userId, '/data/nutrition_diary', {
      start_date: startDate,
      end_date: endDate,
      ...mockDataPayload(),
    });
    return {
      nutrition_data: Array.isArray(result.nutrition_data)
        ? result.nutrition_data
        : [],
      new_tokens: result.new_tokens,
    };
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log(
      'error',
      `Error fetching Garmin nutrition diary chunk for user ${userId} from ${startDate} to ${endDate}:`,
      errorData
    );
    throw new Error(
      `Failed to fetch Garmin nutrition diary chunk (${startDate} to ${endDate}): ${detail}`,
      { cause: error }
    );
  }
}

async function syncGarminHealthAndWellness(
  userId: string,
  startDate: string,
  endDate: string,
  metricTypes?: string[]
): Promise<{ data: Record<string, Array<Record<string, unknown>>> }> {
  const chunks = getGarminDateChunks(startDate, endDate, 7);
  log(
    'info',
    `syncGarminHealthAndWellness: Split range ${startDate} to ${endDate} into ${chunks.length} chunks of max 7 days.`
  );

  const aggregatedResult: {
    data: Record<string, Array<Record<string, unknown>>>;
  } = {
    data: {},
  };

  for (const chunk of chunks) {
    log(
      'info',
      `syncGarminHealthAndWellness: Fetching chunk ${chunk.start} to ${chunk.end} for user ${userId}`
    );
    const chunkResult = await fetchGarminHealthAndWellnessChunk(
      userId,
      chunk.start,
      chunk.end,
      metricTypes
    );
    if (chunkResult.data) {
      for (const metric in chunkResult.data) {
        if (!aggregatedResult.data[metric]) {
          aggregatedResult.data[metric] = [];
        }
        if (Array.isArray(chunkResult.data[metric])) {
          aggregatedResult.data[metric].push(...chunkResult.data[metric]);
        }
      }
    }
  }
  return aggregatedResult;
}

async function fetchGarminActivitiesAndWorkouts(
  userId: string,
  startDate: string,
  endDate: string,
  activityType?: string
) {
  const chunks = getGarminDateChunks(startDate, endDate, 7);
  log(
    'info',
    `fetchGarminActivitiesAndWorkouts: Split range ${startDate} to ${endDate} into ${chunks.length} chunks of max 7 days.`
  );

  const aggregatedResult: {
    user_id: string;
    start_date: string;
    end_date: string;
    activities: unknown[];
    workouts: unknown[];
  } = {
    user_id: userId,
    start_date: startDate,
    end_date: endDate,
    activities: [],
    workouts: [],
  };

  for (const chunk of chunks) {
    log(
      'info',
      `fetchGarminActivitiesAndWorkouts: Fetching chunk ${chunk.start} to ${chunk.end} for user ${userId}`
    );
    const chunkResult = await fetchGarminActivitiesAndWorkoutsChunk(
      userId,
      chunk.start,
      chunk.end,
      activityType
    );
    if (chunkResult.activities && Array.isArray(chunkResult.activities)) {
      aggregatedResult.activities.push(...chunkResult.activities);
    }
    if (chunkResult.workouts && Array.isArray(chunkResult.workouts)) {
      aggregatedResult.workouts.push(...chunkResult.workouts);
    }
  }

  return aggregatedResult;
}

async function fetchGarminNutritionDiary(
  userId: string,
  startDate: string,
  endDate: string
): Promise<{
  user_id: string;
  start_date: string;
  end_date: string;
  nutrition_data: Array<Record<string, unknown>>;
}> {
  const chunks = getGarminDateChunks(startDate, endDate, 7);
  log(
    'info',
    `fetchGarminNutritionDiary: Split range ${startDate} to ${endDate} into ${chunks.length} chunks of max 7 days.`
  );

  const aggregatedResult: {
    user_id: string;
    start_date: string;
    end_date: string;
    nutrition_data: Array<Record<string, unknown>>;
  } = {
    user_id: userId,
    start_date: startDate,
    end_date: endDate,
    nutrition_data: [],
  };

  for (const chunk of chunks) {
    log(
      'info',
      `fetchGarminNutritionDiary: Fetching chunk ${chunk.start} to ${chunk.end} for user ${userId}`
    );
    const chunkResult = await fetchGarminNutritionDiaryChunk(
      userId,
      chunk.start,
      chunk.end
    );
    if (
      chunkResult.nutrition_data &&
      Array.isArray(chunkResult.nutrition_data)
    ) {
      aggregatedResult.nutrition_data.push(...chunkResult.nutrition_data);
    }
  }

  return aggregatedResult;
}

const GARMIN_HEALTH_CHECK_TIMEOUT_MS = 3000;

let healthCheckInFlight: Promise<boolean> | null = null;

/**
 * Whether the Garmin microservice answers its root route. Concurrent callers
 * share one running check; the result is not kept once it finishes.
 */
function checkGarminMicroserviceHealth(): Promise<boolean> {
  if (!healthCheckInFlight) {
    healthCheckInFlight = requestGarminMicroserviceHealth().finally(() => {
      healthCheckInFlight = null;
    });
  }
  return healthCheckInFlight;
}

/** A saved route as the Garmin service needs it to build a course. */
interface CourseToSend {
  name: string;
  activity: string;
  points: { lat: number; lon: number; alt?: number }[];
}

/**
 * Like `garminServiceError`, but Garmin rejecting the person's own credentials
 * (401 or 403) is reported as a 502 so a client never mistakes it for an
 * expired Sparky session.
 */
function garminIntegrationError(message: string, error: unknown): Error {
  const status = axios.isAxiosError(error)
    ? error.response?.status
    : statusCodeOf(error);
  if (status === 401 || status === 403) {
    return Object.assign(new Error(message, { cause: error }), {
      statusCode: 502,
    });
  }
  return garminServiceError(message, error);
}

/**
 * Creates a course on the person's Garmin account from a saved route and
 * returns Garmin's id for it, or null when Garmin gave none.
 */
async function pushCourse(
  userId: string,
  course: CourseToSend
): Promise<number | null> {
  try {
    const tokens = await getDecryptedGarminTokens(userId);
    // No retries: a lost answer after Garmin created the course would
    // create a second one.
    const response = await postWithRetry<{
      course_id?: number | null;
      new_tokens?: GarminTokenPayload;
    }>(
      `${GARMIN_MICROSERVICE_URL}/data/push_course`,
      {
        user_id: userId,
        tokens,
        ...course,
      },
      0
    );
    if (response.data.new_tokens) {
      // The course exists by now; a failure to keep refreshed tokens must not
      // turn into a failed send.
      try {
        await saveRefreshedGarminTokens(
          userId,
          tokens,
          response.data.new_tokens
        );
      } catch (saveError: unknown) {
        log(
          'error',
          `Could not save refreshed Garmin tokens for user ${userId} after sending a course:`,
          saveError
        );
      }
    }
    return response.data.course_id ?? null;
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log('error', `Error sending a course for user ${userId}:`, errorData);
    throw garminIntegrationError(
      `Failed to send the route to Garmin: ${detail}`,
      error
    );
  }
}

/**
 * The heart rate zones configured on the person's Garmin account, one entry
 * per sport profile.
 */
async function fetchHeartRateZones(userId: string): Promise<unknown[]> {
  try {
    const result = await postGarminData<{
      zones?: unknown[];
      new_tokens?: GarminTokenPayload;
    }>(userId, '/data/heart_rate_zones', {});
    return result.zones ?? [];
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log(
      'error',
      `Error fetching heart rate zones for user ${userId}:`,
      errorData
    );
    throw garminIntegrationError(
      `Failed to read heart rate zones from Garmin: ${detail}`,
      error
    );
  }
}

/** The gear (shoes, bikes, ...) on the person's Garmin account. */
async function fetchGarminGear(userId: string): Promise<unknown[]> {
  try {
    const tokens = await getOwnGarminTokens(userId);
    const response = await postWithRetry<{
      gear?: unknown[];
      new_tokens?: GarminTokenPayload;
    }>(`${GARMIN_MICROSERVICE_URL}/data/gear`, {
      user_id: userId,
      tokens,
    });
    if (response.data.new_tokens) {
      await saveRefreshedGarminTokens(userId, tokens, response.data.new_tokens);
    }
    return response.data.gear ?? [];
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log('error', `Error fetching gear for user ${userId}:`, errorData);
    throw garminIntegrationError(
      `Failed to read gear from Garmin: ${detail}`,
      error
    );
  }
}

/**
 * One request to the microservice's root route. Never throws: any failure,
 * including a timeout, reads as unreachable.
 */
/**
 * Uploads one running workout to Garmin Connect and schedules it on `date`.
 * Returns Garmin's workout id.
 */
async function pushRunWorkout(
  userId: string,
  workout: {
    name: string;
    date: string;
    activity: 'run' | 'walk';
    /** Treadmill run: heart-rate targets only, no pace bands. */
    indoor?: boolean;
    steps: object[];
  }
): Promise<number | string> {
  try {
    const tokens = await getDecryptedGarminTokens(userId);
    const response = await postWithRetry<{
      workout_id?: number | string;
      new_tokens?: GarminTokenPayload;
    }>(`${GARMIN_MICROSERVICE_URL}/workouts/push_run`, {
      user_id: userId,
      tokens,
      ...workout,
    });
    if (response.data.new_tokens) {
      await saveRefreshedGarminTokens(userId, tokens, response.data.new_tokens);
    }
    if (response.data.workout_id === undefined) {
      throw new Error('Garmin did not return a workout id.');
    }
    return response.data.workout_id;
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log('error', `Error pushing run workout for user ${userId}:`, errorData);
    throw garminServiceError(
      `Failed to send the workout to Garmin: ${detail}`,
      error
    );
  }
}

/**
 * Uploads several running workouts in one Garmin login, each scheduled on its
 * own day. A workout already on Garmin under the same name is replaced in
 * place, and one already on that day is not scheduled twice.
 */
async function pushRunWeek(
  userId: string,
  workouts: {
    name: string;
    date: string;
    activity: 'run' | 'walk';
    indoor?: boolean;
    steps: object[];
  }[]
): Promise<
  {
    date: string;
    name: string;
    workoutId: number | string;
    replaced: boolean;
  }[]
> {
  try {
    const tokens = await getDecryptedGarminTokens(userId);
    const response = await postWithRetry<{
      results?: {
        date: string;
        name: string;
        workout_id: number | string;
        replaced: boolean;
      }[];
      new_tokens?: GarminTokenPayload;
    }>(`${GARMIN_MICROSERVICE_URL}/workouts/push_run_week`, {
      user_id: userId,
      tokens,
      workouts,
    });
    if (response.data.new_tokens) {
      await saveRefreshedGarminTokens(userId, tokens, response.data.new_tokens);
    }
    return (response.data.results ?? []).map((result) => ({
      date: result.date,
      name: result.name,
      workoutId: result.workout_id,
      replaced: result.replaced,
    }));
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log('error', `Error pushing run week for user ${userId}:`, errorData);
    throw garminServiceError(
      `Failed to send the workouts to Garmin: ${detail}`,
      error
    );
  }
}

/**
 * Uploads one strength workout to Garmin Connect and schedules it on `date`.
 * `unmatched` lists exercises Garmin's catalog had no name for.
 */
async function pushStrengthWorkout(
  userId: string,
  workout: {
    name: string;
    date: string;
    exercises: {
      name: string;
      sets: {
        reps: number | null;
        weight_kg: number | null;
        duration_seconds: number | null;
        rest_seconds: number | null;
      }[];
    }[];
  }
): Promise<{ workoutId: number | string; unmatched: string[] }> {
  try {
    const tokens = await getDecryptedGarminTokens(userId);
    const response = await postWithRetry<{
      workout_id?: number | string;
      unmatched?: string[];
      new_tokens?: GarminTokenPayload;
    }>(`${GARMIN_MICROSERVICE_URL}/workouts/push_strength`, {
      user_id: userId,
      tokens,
      ...workout,
    });
    if (response.data.new_tokens) {
      await saveRefreshedGarminTokens(userId, tokens, response.data.new_tokens);
    }
    if (response.data.workout_id === undefined) {
      throw new Error('Garmin did not return a workout id.');
    }
    return {
      workoutId: response.data.workout_id,
      unmatched: response.data.unmatched ?? [],
    };
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log(
      'error',
      `Error pushing strength workout for user ${userId}:`,
      errorData
    );
    throw garminServiceError(
      `Failed to send the workout to Garmin: ${detail}`,
      error
    );
  }
}

export interface GarminStrengthPlanWorkout {
  name: string;
  /** Every day (YYYY-MM-DD) the workout is scheduled on. */
  dates: string[];
  exercises: {
    name: string;
    sets: {
      reps: number | null;
      weight_kg: number | null;
      duration_seconds: number | null;
      rest_seconds: number | null;
    }[];
  }[];
}

export interface GarminStrengthPlanResult {
  name: string;
  workoutId: number | string;
  replaced: boolean;
  scheduled: string[];
  unmatched: string[];
}

/**
 * Uploads several strength workouts and schedules each on all of its days.
 * The service takes at most 20 workouts and 120 days per request.
 */
async function pushStrengthPlan(
  userId: string,
  workouts: GarminStrengthPlanWorkout[]
): Promise<GarminStrengthPlanResult[]> {
  try {
    const tokens = await getDecryptedGarminTokens(userId);
    const response = await postWithRetry<{
      results?: {
        name: string;
        workout_id: number | string;
        replaced?: boolean;
        scheduled?: string[];
        unmatched?: string[];
      }[];
      new_tokens?: GarminTokenPayload;
    }>(`${GARMIN_MICROSERVICE_URL}/workouts/push_strength_plan`, {
      user_id: userId,
      tokens,
      workouts,
    });
    if (response.data.new_tokens) {
      await saveRefreshedGarminTokens(userId, tokens, response.data.new_tokens);
    }
    return (response.data.results ?? []).map((result) => ({
      name: result.name,
      workoutId: result.workout_id,
      replaced: result.replaced === true,
      scheduled: result.scheduled ?? [],
      unmatched: result.unmatched ?? [],
    }));
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log('error', `Error pushing strength plan for user ${userId}:`, errorData);
    throw garminServiceError(
      `Failed to send the plan to Garmin: ${detail}`,
      error
    );
  }
}

async function requestGarminMicroserviceHealth(): Promise<boolean> {
  try {
    await axios.get(`${GARMIN_MICROSERVICE_URL}/`, {
      timeout: GARMIN_HEALTH_CHECK_TIMEOUT_MS,
    });
    return true;
  } catch (error: unknown) {
    log(
      'warn',
      `Garmin microservice health check failed: ${formatGarminMicroserviceError(error).detail}`
    );
    return false;
  }
}

interface WeighInToSend {
  date: string;
  weight_kg: number;
  body_fat_percentage: number | null;
  previous_weight_kg: number | null;
}

interface WeighInResult {
  date: string;
  status: 'sent' | 'already_on_garmin';
}

/** Sends weigh-ins to the person's Garmin account (the service skips ones it already has). */
async function pushWeighIns(
  userId: string,
  entries: WeighInToSend[]
): Promise<WeighInResult[]> {
  try {
    const tokens = await getDecryptedGarminTokens(userId);
    const response = await postWithRetry<{
      results?: WeighInResult[];
      new_tokens?: GarminTokenPayload;
    }>(
      `${GARMIN_MICROSERVICE_URL}/data/push_weight`,
      {
        user_id: userId,
        tokens,
        entries,
      },
      // A write is never retried: the first attempt may still be running.
      0
    );
    if (response.data.new_tokens) {
      // Garmin has accepted the weigh-ins by now; a failure to keep refreshed
      // tokens must not turn into a failed send.
      try {
        await saveRefreshedGarminTokens(
          userId,
          tokens,
          response.data.new_tokens
        );
      } catch (saveError: unknown) {
        log(
          'error',
          `Could not save refreshed Garmin tokens for user ${userId} after sending weigh-ins:`,
          saveError
        );
      }
    }
    return response.data.results ?? [];
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log('error', `Error sending weigh-ins for user ${userId}:`, errorData);
    throw garminIntegrationError(
      `Failed to send weigh-ins to Garmin: ${detail}`,
      error
    );
  }
}

export interface WaterChangeToSend {
  date: string;
  /** Millilitres to add to Garmin's total for the day; negative takes away. */
  change_ml: number;
}

export interface WaterChangeResult {
  date: string;
  status: 'sent' | 'no_change' | 'partial';
  /** For 'partial', only the part Garmin took before a later part failed. */
  change_ml: number;
}

/**
 * Adds each day's change to the person's Garmin hydration total. Garmin adds
 * every log to the day, so the answer lists only the days it took; `error`
 * says why the rest were not sent.
 */
async function pushWaterChanges(
  userId: string,
  entries: WaterChangeToSend[]
): Promise<{ results: WaterChangeResult[]; error: string | null }> {
  try {
    const tokens = await getDecryptedGarminTokens(userId);
    const response = await postWithRetry<{
      results?: WaterChangeResult[];
      error?: string | null;
      new_tokens?: GarminTokenPayload;
    }>(
      `${GARMIN_MICROSERVICE_URL}/data/push_water`,
      { user_id: userId, tokens, entries },
      // A write is never retried: a repeat would add the water twice.
      0
    );
    if (response.data.new_tokens) {
      try {
        await saveRefreshedGarminTokens(
          userId,
          tokens,
          response.data.new_tokens
        );
      } catch (saveError: unknown) {
        log(
          'error',
          `Could not save refreshed Garmin tokens for user ${userId} after sending water:`,
          saveError
        );
      }
    }
    return {
      results: response.data.results ?? [],
      error: response.data.error ?? null,
    };
  } catch (error: unknown) {
    const { detail, errorData } = formatGarminMicroserviceError(error);
    log('error', `Error sending water for user ${userId}:`, errorData);
    throw garminIntegrationError(
      `Failed to send water to Garmin: ${detail}`,
      error
    );
  }
}

export {
  garminLogin,
  garminResumeLogin,
  handleGarminTokens,
  connectGarminPersonalApi,
  getGarminDateChunks,
  fetchGarminHealthAndWellnessChunk,
  fetchGarminActivitiesAndWorkoutsChunk,
  fetchGarminNutritionDiaryChunk,
  syncGarminHealthAndWellness,
  fetchGarminActivitiesAndWorkouts,
  fetchGarminNutritionDiary,
  fetchGarminGear,
  fetchHeartRateZones,
  pushRunWorkout,
  pushRunWeek,
  pushStrengthWorkout,
  pushStrengthPlan,
  formatGarminMicroserviceError,
  checkGarminMicroserviceHealth,
  pushCourse,
  pushWeighIns,
  pushWaterChanges,
};

export default {
  garminLogin,
  garminResumeLogin,
  handleGarminTokens,
  connectGarminPersonalApi,
  getGarminDateChunks,
  fetchGarminHealthAndWellnessChunk,
  fetchGarminActivitiesAndWorkoutsChunk,
  fetchGarminNutritionDiaryChunk,
  syncGarminHealthAndWellness,
  fetchGarminActivitiesAndWorkouts,
  fetchGarminNutritionDiary,
  fetchGarminGear,
  fetchHeartRateZones,
  pushRunWorkout,
  pushRunWeek,
  pushStrengthWorkout,
  pushStrengthPlan,
  formatGarminMicroserviceError,
  checkGarminMicroserviceHealth,
  pushCourse,
  pushWeighIns,
  pushWaterChanges,
};
