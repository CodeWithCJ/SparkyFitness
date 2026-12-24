/**
 * Calls to Huawei's Health Kit cloud API for one sync run: regional redirect,
 * one token refresh on 401, and Huawei's error answers sorted into kinds.
 */
import axios from 'axios';
import {
  HUAWEI_API_HOST,
  HUAWEI_API_HOST_PATTERN,
  HUAWEI_API_PATH,
} from './huaweiConstants.js';

const CROSS_SITE_ERROR = 121001;
const REQUEST_TIMEOUT_MS = 30_000;

export type HuaweiErrorKind =
  /** No data source holds this type: the same as an empty answer. */
  | 'no_data'
  /** Older than the history Huawei lets this app read. */
  | 'out_of_range'
  /** The scope was not granted. */
  | 'permission'
  /** Sharing is switched off in the Huawei Health app. */
  | 'privacy'
  | 'rate_limit'
  | 'auth'
  | 'other';

export class HuaweiApiError extends Error {
  constructor(
    readonly kind: HuaweiErrorKind,
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = 'HuaweiApiError';
  }
}

export const PRIVACY_OFF_MESSAGE =
  'Huawei Health is not sharing your data. In the Huawei Health app, turn on ' +
  'sharing for HUAWEI Health Kit (Android: Me > Privacy management; iPhone: ' +
  'Me > Third party services), then sync again.';

interface ErrorBody {
  error?: { code?: number | string; message?: string } | number | string;
  error_description?: string;
}

/** The host a cross-site answer points to, when it is a Huawei host. */
export function regionalHost(location: unknown): string | null {
  if (typeof location !== 'string') return null;
  try {
    const url = new URL(location);
    return url.protocol === 'https:' &&
      url.port === '' &&
      HUAWEI_API_HOST_PATTERN.test(url.hostname)
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

function classify(status: number, body: ErrorBody | undefined) {
  const error = typeof body?.error === 'object' ? body.error : undefined;
  const message = error?.message ?? body?.error_description ?? '';
  const text = JSON.stringify(body ?? {});
  let kind: HuaweiErrorKind = 'other';
  if (/no default dataCollector/i.test(text)) kind = 'no_data';
  else if (/query time is out of range/i.test(text)) kind = 'out_of_range';
  else if (status === 403) kind = 'permission';
  else if (status === 401) kind = 'auth';
  else if (status === 429) kind = 'rate_limit';
  return new HuaweiApiError(
    kind,
    `Huawei Health request failed (${status}${message ? `: ${message}` : ''}).`,
    status
  );
}

export interface HuaweiSession {
  get<T>(path: string, params: URLSearchParams): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
}

export function createHuaweiSession(options: {
  accessToken: string;
  clientId: string;
  refresh: () => Promise<string>;
}): HuaweiSession {
  let accessToken = options.accessToken;
  // Kept for this run only; the next run is redirected again.
  let host = HUAWEI_API_HOST;

  async function request<T>(
    method: 'GET' | 'POST',
    path: string,
    params?: URLSearchParams,
    body?: unknown
  ): Promise<T> {
    let redirected = false;
    let refreshed = false;
    for (;;) {
      const query = params ? `?${params.toString()}` : '';
      const response = await axios.request({
        method,
        url: `${host}${HUAWEI_API_PATH}${path}${query}`,
        data: body,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'x-client-id': options.clientId,
        },
        timeout: REQUEST_TIMEOUT_MS,
        maxRedirects: 0,
        validateStatus: () => true,
      });
      const { status } = response;
      const privacy = String(response.headers?.['x-health-app-privacy'] ?? '');
      // 3 means "not a Health app user, no authorization required".
      if (privacy === '2') {
        throw new HuaweiApiError('privacy', PRIVACY_OFF_MESSAGE, status);
      }
      if (status >= 200 && status < 300) return response.data as T;

      const errorBody = response.data as ErrorBody | undefined;
      const code =
        typeof errorBody?.error === 'object'
          ? Number(errorBody.error.code)
          : NaN;
      if (status === 403 && code === CROSS_SITE_ERROR && !redirected) {
        const next = regionalHost(response.headers?.['location']);
        if (next) {
          host = next;
          redirected = true;
          continue;
        }
      }
      if (status === 401 && !refreshed) {
        accessToken = await options.refresh();
        refreshed = true;
        continue;
      }
      throw classify(status, errorBody);
    }
  }

  return {
    get: <T>(path: string, params: URLSearchParams) =>
      request<T>('GET', path, params),
    post: <T>(path: string, body: unknown) =>
      request<T>('POST', path, undefined, body),
  };
}
