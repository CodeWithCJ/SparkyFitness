import {
  getMockDataSource,
  isMockCaptureEnabled,
} from '../../utils/mockDataContext.js';
import { randomUUID } from 'crypto';
import http from 'http';
import https from 'https';
import { log } from '../../config/logging.js';
import axios from 'axios';
import type { AxiosResponse } from 'axios';
import externalProviderRepository, {
  type ExpectedGarminLink,
} from '../../models/externalProviderRepository.js';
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
  clearGarminPersonalApiCredentials,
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
  retries = 2,
  beforeRetry?: () => Promise<unknown>
): Promise<AxiosResponse<T>> {
  let payload = data;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await garminAxios.post<T>(url, payload);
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
        if (beforeRetry) {
          payload = await beforeRetry();
        }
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

function decodeGarminDiToken(diToken: string): {
  expiresAt: Date | null;
  garminGuid: string | null;
  decoded: boolean;
} {
  try {
    const payloadBase64 = diToken.split('.')[1];
    if (!payloadBase64) {
      return { expiresAt: null, garminGuid: null, decoded: false };
    }
    const payloadJson = JSON.parse(
      Buffer.from(payloadBase64, 'base64').toString('utf8')
    ) as GarminJwtPayload;
    return {
      expiresAt: payloadJson.exp ? new Date(payloadJson.exp * 1000) : null,
      garminGuid:
        typeof payloadJson.garmin_guid === 'string' &&
        payloadJson.garmin_guid.length > 0
          ? payloadJson.garmin_guid
          : null,
      decoded: true,
    };
  } catch {
    return { expiresAt: null, garminGuid: null, decoded: false };
  }
}

async function prepareGarminTokens(
  userId: string,
  tokensObj: GarminTokenPayload,
  syntheticLinkToken?: string
) {
  if (!tokensObj.di_token) {
    throw new Error('Unexpected token structure: missing di_token.');
  }

  const { expiresAt, garminGuid, decoded } = decodeGarminDiToken(
    tokensObj.di_token
  );
  if (!decoded) {
    log(
      'warn',
      `Failed to decode JWT payload from di_token for user ${userId}`
    );
  }
  const externalUserId =
    garminGuid ??
    (syntheticLinkToken
      ? `${syntheticGarminExternalUserId(userId)}_${syntheticLinkToken}`
      : syntheticGarminExternalUserId(userId));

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
    // Give each explicit login without a garmin_guid a distinct synthetic link
    // id so an in-place relink never collides with a previous link's pin.
    const tokens = await prepareGarminTokens(userId, tokensObj, randomUUID());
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
      if (provider.provider_type === GARMIN_PERSONAL_PROVIDER_TYPE) {
        // Signing in replaced a key connection: retire its key and token.
        await clearGarminPersonalApiCredentials(userId);
      }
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

export type GarminLinkStopReason = 'link_removed' | 'link_changed';

/**
 * Thrown when a pinned multi-batch Garmin send detects before the next batch
 * that the caller's Garmin link was unlinked or replaced by another link.
 */
export class GarminLinkChangedError extends Error {
  readonly reason: GarminLinkStopReason;
  readonly statusCode = 409;

  constructor(reason: GarminLinkStopReason) {
    super(
      reason === 'link_removed'
        ? 'Garmin Connect account was unlinked while sending workouts.'
        : 'Garmin Connect account changed while sending workouts.'
    );
    this.name = 'GarminLinkChangedError';
    this.reason = reason;
  }
}

export interface GarminLinkPin {
  providerId: string;
  /** Verified Garmin account id when known, else the stored fallback (or null). */
  externalUserId: string | null;
  /** Raw `external_user_id` column stored on the provider row. */
  storedExternalUserId: string | null;
  /** True when `externalUserId` is a real Garmin GUID, not null or synthetic `garmin_user_<userId>*`. */
  hasVerifiedExternalUserId: boolean;
}

export interface GarminLinkSession {
  pinned: GarminLinkPin | null;
  /** Verified Garmin account id observed from a refreshed token before DB promotion, so conflicting later GUIDs fail closed. */
  observedExternalUserId?: string;
  /** Set if an accepted batch returned tokens for another verified Garmin account so remaining batches stop cleanly. */
  abortedReason?: GarminLinkStopReason;
}

function syntheticGarminExternalUserId(userId: string): string {
  return `garmin_user_${userId}`;
}

function isPerLinkSyntheticGarminExternalUserId(
  userId: string,
  externalUserId: string | null | undefined
): externalUserId is string {
  return (
    typeof externalUserId === 'string' &&
    externalUserId.startsWith(`${syntheticGarminExternalUserId(userId)}_`)
  );
}

function isSyntheticGarminExternalUserId(
  userId: string,
  externalUserId: string
): boolean {
  const prefix = syntheticGarminExternalUserId(userId);
  return externalUserId === prefix || externalUserId.startsWith(`${prefix}_`);
}

function isVerifiedGarminExternalUserId(
  userId: string,
  externalUserId: string | null | undefined
): externalUserId is string {
  return (
    typeof externalUserId === 'string' &&
    externalUserId.length > 0 &&
    !isSyntheticGarminExternalUserId(userId, externalUserId)
  );
}

function extractGarminGuidFromRawTokens(rawTokens: string): string | null {
  try {
    const parsed = JSON.parse(rawTokens) as Partial<GarminTokenPayload>;
    if (typeof parsed?.di_token === 'string') {
      return decodeGarminDiToken(parsed.di_token).garminGuid;
    }
  } catch {
    // Non-JSON or opaque token strings carry no embedded GUID.
  }
  return null;
}

interface OwnGarminProviderSnapshot {
  providerId: string;
  externalUserId: string | null;
  storedExternalUserId: string | null;
  hasVerifiedExternalUserId: boolean;
  tokens: string;
}

/**
 * Saves tokens the Garmin service refreshed while serving a request made with
 * sentTokens. Skips the save when newer tokens were stored in the meantime, so
 * a slower overlapping request cannot overwrite them with older ones.
 */
async function saveRefreshedGarminTokens(
  userId: string,
  sentTokens: string,
  newTokens: GarminTokenPayload,
  expectedLink?: ExpectedGarminLink,
  verifiedExternalUserId?: string
): Promise<{
  saved: boolean;
  externalUserId: string;
  tokensString: string;
}> {
  try {
    const tokens = await prepareGarminTokens(userId, newTokens);
    if (
      verifiedExternalUserId &&
      !isVerifiedGarminExternalUserId(userId, tokens.external_user_id)
    ) {
      tokens.external_user_id = verifiedExternalUserId;
    }
    const saved = expectedLink
      ? await externalProviderRepository.replaceGarminTokensIfUnchanged(
          userId,
          sentTokens,
          tokens,
          expectedLink
        )
      : await externalProviderRepository.replaceGarminTokensIfUnchanged(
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
    return {
      saved,
      externalUserId: tokens.external_user_id,
      tokensString: JSON.stringify(newTokens),
    };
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
        'Sending to Garmin needs the Garmin Connect (unofficial) sign-in. A Garmin Personal API key can only read data.'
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
  // A key does not say which Garmin account it belongs to, and it cannot send
  // water, so the push opt-in and the ledger of water Sparky sent to the
  // previous connection are dropped rather than carried over to this one.
  // Done before the connection is saved, as handleGarminTokens does: a failure
  // leaves the old connection, and a retry resets again.
  await resetWaterPushForNewAccount(userId);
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

function buildOwnGarminProviderSnapshot(
  userId: string,
  provider: {
    id?: string;
    user_id: string;
    external_user_id?: string | null;
    garth_dump?: string | null;
  }
): OwnGarminProviderSnapshot | null {
  if (!provider.id || !provider.garth_dump) {
    return null;
  }
  const storedExternalUserId =
    typeof provider.external_user_id === 'string'
      ? provider.external_user_id
      : null;
  const tokenGuid = extractGarminGuidFromRawTokens(provider.garth_dump);
  const externalUserId = isVerifiedGarminExternalUserId(
    userId,
    storedExternalUserId
  )
    ? storedExternalUserId
    : (tokenGuid ?? storedExternalUserId);
  return {
    providerId: String(provider.id),
    externalUserId,
    storedExternalUserId,
    hasVerifiedExternalUserId: isVerifiedGarminExternalUserId(
      userId,
      externalUserId
    ),
    tokens: provider.garth_dump,
  };
}

/**
 * Reads link identity and decrypted credentials from the same owner-scoped
 * Garmin provider snapshot so a public or shared provider owned by another
 * account can never shadow the caller's own Garmin link.
 */
async function getOwnGarminProviderSnapshot(
  userId: string
): Promise<OwnGarminProviderSnapshot | null> {
  const providers =
    await externalProviderRepository.getExternalDataProvidersByUserId(
      userId,
      userId
    );
  const provider = providers.find(
    (p: {
      id?: string;
      provider_name: string;
      user_id: string;
      external_user_id?: string | null;
      garth_dump?: string | null;
    }) => p.provider_name === 'garmin' && String(p.user_id) === String(userId)
  );
  if (!provider) {
    return null;
  }
  return buildOwnGarminProviderSnapshot(userId, provider);
}

/**
 * The tokens of the caller's own Garmin link, picked from their own providers
 * so a public provider another account owns can never shadow it.
 */
async function getOwnGarminTokens(userId: string): Promise<string> {
  const snapshot = await getOwnGarminProviderSnapshot(userId);
  if (!snapshot) {
    throw new Error('Garmin tokens not found for this user.');
  }
  return snapshot.tokens;
}

async function pinOwnGarminProviderSnapshot(
  userId: string
): Promise<OwnGarminProviderSnapshot | null> {
  const provider =
    await externalProviderRepository.pinOwnGarminProviderSnapshot(
      userId,
      `${syntheticGarminExternalUserId(userId)}_${randomUUID()}`,
      (storedExternalUserId, garthDump) =>
        !isVerifiedGarminExternalUserId(userId, storedExternalUserId) &&
        !isPerLinkSyntheticGarminExternalUserId(userId, storedExternalUserId) &&
        !isVerifiedGarminExternalUserId(
          userId,
          extractGarminGuidFromRawTokens(garthDump)
        )
    );
  if (!provider || String(provider.user_id) !== String(userId)) {
    return null;
  }
  return buildOwnGarminProviderSnapshot(userId, provider);
}

/**
 * Reads the caller's own Garmin provider snapshot under a row lock (promoting
 * an unverified generic/null id atomically) and returns an already-pinned
 * session when linked with stored tokens, or `null` when unlinked / missing tokens.
 */
async function pinGarminLinkSession(
  userId: string
): Promise<GarminLinkSession | null> {
  const pinnedSnapshot = await pinOwnGarminProviderSnapshot(userId);
  if (!pinnedSnapshot) {
    return null;
  }
  return {
    pinned: {
      providerId: pinnedSnapshot.providerId,
      externalUserId: pinnedSnapshot.externalUserId,
      storedExternalUserId: pinnedSnapshot.storedExternalUserId,
      hasVerifiedExternalUserId: pinnedSnapshot.hasVerifiedExternalUserId,
    },
  };
}

/**
 * Pins the caller's Garmin link (`provider.id` + `external_user_id`) on the
 * first batch (if not already pinned at route entry) and verifies on every
 * batch and retry that the owner-scoped snapshot still belongs to that same link.
 */
async function resolvePinnedGarminSnapshot(
  userId: string,
  linkSession?: GarminLinkSession
): Promise<OwnGarminProviderSnapshot> {
  if (linkSession?.abortedReason) {
    throw new GarminLinkChangedError(linkSession.abortedReason);
  }
  if (!linkSession) {
    const snapshot = await getOwnGarminProviderSnapshot(userId);
    if (!snapshot) {
      throw new Error('Garmin tokens not found for this user.');
    }
    return snapshot;
  }
  if (!linkSession.pinned) {
    const pinnedSnapshot = await pinOwnGarminProviderSnapshot(userId);
    if (!pinnedSnapshot) {
      throw new Error('Garmin tokens not found for this user.');
    }
    linkSession.pinned = {
      providerId: pinnedSnapshot.providerId,
      externalUserId: pinnedSnapshot.externalUserId,
      storedExternalUserId: pinnedSnapshot.storedExternalUserId,
      hasVerifiedExternalUserId: pinnedSnapshot.hasVerifiedExternalUserId,
    };
    return pinnedSnapshot;
  }
  const snapshot = await getOwnGarminProviderSnapshot(userId);
  const pinned = linkSession.pinned;
  if (!snapshot) {
    throw new GarminLinkChangedError('link_removed');
  }
  if (snapshot.providerId !== pinned.providerId) {
    throw new GarminLinkChangedError('link_changed');
  }
  // A per-link synthetic generation id (`garmin_user_<userId>_<uuid>`) stays
  // fixed across CAS token refreshes and is replaced on explicit login/relink.
  // Check it before the externalUserId-equality fast path so explicit same-GUID
  // relinks are still rejected.
  if (
    isPerLinkSyntheticGarminExternalUserId(
      userId,
      pinned.storedExternalUserId
    ) &&
    snapshot.storedExternalUserId !== pinned.storedExternalUserId
  ) {
    throw new GarminLinkChangedError('link_changed');
  }
  if (snapshot.externalUserId !== pinned.externalUserId) {
    if (
      isPerLinkSyntheticGarminExternalUserId(
        userId,
        pinned.storedExternalUserId
      ) &&
      snapshot.storedExternalUserId === pinned.storedExternalUserId
    ) {
      // If the same link generation learned its verified GUID from a refreshed
      // token payload, promote the pin unless a different verified GUID was
      // already observed earlier in this session.
      if (
        !pinned.hasVerifiedExternalUserId &&
        snapshot.hasVerifiedExternalUserId
      ) {
        if (
          linkSession.observedExternalUserId &&
          snapshot.externalUserId !== linkSession.observedExternalUserId
        ) {
          throw new GarminLinkChangedError('link_changed');
        }
        pinned.externalUserId = snapshot.externalUserId;
        pinned.hasVerifiedExternalUserId = true;
        return snapshot;
      }
      // If a later same-link refresh omitted garmin_guid, keep the verified
      // pin so subsequent batches continue while conflicting GUIDs still fail.
      if (
        pinned.hasVerifiedExternalUserId &&
        !snapshot.hasVerifiedExternalUserId
      ) {
        return snapshot;
      }
    }
    throw new GarminLinkChangedError('link_changed');
  }
  return snapshot;
}

/**
 * Persists refreshed tokens for a batch sent with `snapshot`, rejecting any
 * verified `garmin_guid` that conflicts with the pinned account. DB save errors
 * are logged rather than failing a batch Garmin already accepted.
 */
async function saveBatchRefreshedGarminTokens(
  userId: string,
  snapshot: OwnGarminProviderSnapshot,
  newTokens: GarminTokenPayload,
  linkSession?: GarminLinkSession
): Promise<void> {
  const refreshedGuid = decodeGarminDiToken(newTokens.di_token).garminGuid;
  const knownVerifiedExternalUserId = linkSession?.pinned
    ?.hasVerifiedExternalUserId
    ? linkSession.pinned.externalUserId
    : linkSession?.observedExternalUserId;
  if (
    linkSession &&
    knownVerifiedExternalUserId &&
    refreshedGuid &&
    refreshedGuid !== knownVerifiedExternalUserId
  ) {
    // Garmin already accepted this batch; refuse to persist or repin to the
    // conflicting account and mark the session so remaining batches stop.
    log(
      'warn',
      `Skipped saving refreshed Garmin tokens for user ${userId}: refreshed token belongs to a different Garmin account; stopping remaining batches.`
    );
    linkSession.abortedReason = 'link_changed';
    return;
  }
  if (
    linkSession?.pinned &&
    !linkSession.pinned.hasVerifiedExternalUserId &&
    isVerifiedGarminExternalUserId(userId, refreshedGuid)
  ) {
    // Remember the first verified GUID observed in this session even if DB
    // promotion throws or CAS skips onto an unverified row, so a later
    // conflicting GUID still fails closed.
    linkSession.observedExternalUserId = refreshedGuid;
  }
  let saved: boolean;
  try {
    const saveResult = await saveRefreshedGarminTokens(
      userId,
      snapshot.tokens,
      newTokens,
      {
        providerId: snapshot.providerId,
        externalUserId: snapshot.storedExternalUserId,
      },
      snapshot.hasVerifiedExternalUserId && snapshot.externalUserId
        ? snapshot.externalUserId
        : undefined
    );
    saved = saveResult.saved;
  } catch (saveError: unknown) {
    log(
      'error',
      `Could not save refreshed Garmin tokens for user ${userId} after sending workouts:`,
      saveError
    );
    return;
  }
  if (
    !linkSession?.pinned ||
    linkSession.pinned.hasVerifiedExternalUserId ||
    !isVerifiedGarminExternalUserId(userId, refreshedGuid)
  ) {
    return;
  }
  if (saved) {
    linkSession.pinned.externalUserId = refreshedGuid;
    if (
      !isPerLinkSyntheticGarminExternalUserId(
        userId,
        linkSession.pinned.storedExternalUserId
      )
    ) {
      linkSession.pinned.storedExternalUserId = refreshedGuid;
    }
    linkSession.pinned.hasVerifiedExternalUserId = true;
    return;
  }
  // CAS skipped the write; reconcile against the current owner-scoped snapshot
  // so we never advance past an unchanged row or ignore a conflicting GUID.
  try {
    const currentSnapshot = await getOwnGarminProviderSnapshot(userId);
    if (!currentSnapshot) {
      linkSession.abortedReason = 'link_removed';
      return;
    }
    if (currentSnapshot.providerId !== linkSession.pinned.providerId) {
      linkSession.abortedReason = 'link_changed';
      return;
    }
    if (
      isPerLinkSyntheticGarminExternalUserId(
        userId,
        linkSession.pinned.storedExternalUserId
      ) &&
      currentSnapshot.storedExternalUserId !==
        linkSession.pinned.storedExternalUserId
    ) {
      linkSession.abortedReason = 'link_changed';
      return;
    }
    if (currentSnapshot.hasVerifiedExternalUserId) {
      if (currentSnapshot.externalUserId !== refreshedGuid) {
        linkSession.abortedReason = 'link_changed';
        return;
      }
      linkSession.pinned.externalUserId = currentSnapshot.externalUserId;
      linkSession.pinned.storedExternalUserId =
        currentSnapshot.storedExternalUserId;
      linkSession.pinned.hasVerifiedExternalUserId = true;
    }
  } catch (readError: unknown) {
    log(
      'warn',
      `Could not reconcile Garmin link snapshot for user ${userId} after skipped token save:`,
      readError
    );
  }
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
  }[],
  linkSession?: GarminLinkSession
): Promise<
  {
    date: string;
    name: string;
    workoutId: number | string;
    replaced: boolean;
  }[]
> {
  try {
    let snapshot = await resolvePinnedGarminSnapshot(userId, linkSession);
    const response = await postWithRetry<{
      results?: {
        date: string;
        name: string;
        workout_id: number | string;
        replaced: boolean;
      }[];
      new_tokens?: GarminTokenPayload;
    }>(
      `${GARMIN_MICROSERVICE_URL}/workouts/push_run_week`,
      {
        user_id: userId,
        tokens: snapshot.tokens,
        workouts,
      },
      2,
      async () => {
        snapshot = await resolvePinnedGarminSnapshot(userId, linkSession);
        return {
          user_id: userId,
          tokens: snapshot.tokens,
          workouts,
        };
      }
    );
    if (response.data.new_tokens) {
      await saveBatchRefreshedGarminTokens(
        userId,
        snapshot,
        response.data.new_tokens,
        linkSession
      );
    }
    return (response.data.results ?? []).map((result) => ({
      date: result.date,
      name: result.name,
      workoutId: result.workout_id,
      replaced: result.replaced,
    }));
  } catch (error: unknown) {
    if (error instanceof GarminLinkChangedError) {
      throw error;
    }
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
  workouts: GarminStrengthPlanWorkout[],
  linkSession?: GarminLinkSession
): Promise<GarminStrengthPlanResult[]> {
  try {
    let snapshot = await resolvePinnedGarminSnapshot(userId, linkSession);
    const response = await postWithRetry<{
      results?: {
        name: string;
        workout_id: number | string;
        replaced?: boolean;
        scheduled?: string[];
        unmatched?: string[];
      }[];
      new_tokens?: GarminTokenPayload;
    }>(
      `${GARMIN_MICROSERVICE_URL}/workouts/push_strength_plan`,
      {
        user_id: userId,
        tokens: snapshot.tokens,
        workouts,
      },
      2,
      async () => {
        snapshot = await resolvePinnedGarminSnapshot(userId, linkSession);
        return {
          user_id: userId,
          tokens: snapshot.tokens,
          workouts,
        };
      }
    );
    if (response.data.new_tokens) {
      await saveBatchRefreshedGarminTokens(
        userId,
        snapshot,
        response.data.new_tokens,
        linkSession
      );
    }
    return (response.data.results ?? []).map((result) => ({
      name: result.name,
      workoutId: result.workout_id,
      replaced: result.replaced === true,
      scheduled: result.scheduled ?? [],
      unmatched: result.unmatched ?? [],
    }));
  } catch (error: unknown) {
    if (error instanceof GarminLinkChangedError) {
      throw error;
    }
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
  pinGarminLinkSession,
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
  pinGarminLinkSession,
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
