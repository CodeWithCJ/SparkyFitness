import {
  getActiveServerConfig,
  proxyHeadersToRecord,
  type ServerConfig,
} from '../storage';
import { addLog } from '../LogService';
import { getAuthHeaders, notifySessionExpired } from './authService';
import { ApiError } from './errors';
import {
  DEFAULT_API_TIMEOUT_MS,
  fetchWithTimeout,
} from '../../utils/concurrency';
import { normalizeUrl } from '../../utils/serverUrl';

export { normalizeUrl };

interface ApiFetchOptions {
  endpoint: string;
  serviceName: string;
  operation: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /**
   * Whether a failed response's body goes in the app log. It does by default,
   * which helps with diagnostics. Turn it off where the request carries health
   * data: the body can quote the request, and the log is stored on the device
   * and can be shared in a diagnostic report. The caller still gets the body
   * on the `ApiError`.
   */
  logResponseBody?: boolean;
  /**
   * Cancels the request, including reading the response body, which
   * `timeoutMs` does not cover.
   */
  signal?: AbortSignal;
  /**
   * The server and credentials to send with, in place of whichever config is
   * active when the request starts. For work that belongs to one account and
   * must never reach another one switched to meanwhile.
   */
  serverConfig?: ServerConfig;
  /** An answer the caller expects, which is then no error in the app log. */
  expectedStatus?: number;
  /** Public probes use proxy headers only. A 401 cannot expire the session. */
  publicEndpoint?: boolean;
}

export async function apiFetch<T>(options: ApiFetchOptions): Promise<T> {
  const {
    endpoint,
    serviceName,
    operation,
    method = 'GET',
    body,
    headers: customHeaders,
    timeoutMs = DEFAULT_API_TIMEOUT_MS,
    logResponseBody = true,
    signal,
    serverConfig,
    expectedStatus,
  } = options;

  const config = serverConfig ?? (await getActiveServerConfig());
  if (!config) {
    throw new Error('Server configuration not found.');
  }

  const baseUrl = normalizeUrl(config.url);

  if (!__DEV__ && baseUrl.toLowerCase().startsWith('http://')) {
    throw new Error(
      'HTTPS is required for server connections. Please update your server URL in Settings.'
    );
  }

  try {
    const response = await fetchWithTimeout(
      `${baseUrl}${endpoint}`,
      {
        method,
        // Expo fetch includes native session cookies by default.
        ...(options.publicEndpoint ? { credentials: 'omit' as const } : {}),
        // Defeat the native HTTP cache (iOS NSURLCache/CFNetwork, Android OkHttp).
        // Left cacheable, it stores GET responses and silently replays
        // If-None-Match/If-Modified-Since on the next request, so the server (or a
        // reverse proxy in front of it) answers 304 with an empty body — which
        // surfaces in the app as "Failed to Load" (#1353). The native bridge does
        // not forward a fetch cache policy; instead RN's whatwg-fetch polyfill
        // rewrites the GET URL with a `_=<timestamp>` cache-buster when this is
        // set, so every request misses the native cache. React Query owns all
        // caching here, so the HTTP layer should never revalidate. Only GET is
        // cacheable, and the polyfill appends the cache-buster regardless of
        // method, so we scope this to GET to avoid pinning `_` onto mutating URLs.
        ...(method === 'GET' ? { cache: 'no-store' as const } : {}),
        headers: {
          ...proxyHeadersToRecord(config.proxyHeaders),
          ...(!options.publicEndpoint && getAuthHeaders(config)),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          // Identify this client to the server as understanding the new meal
          // serving model (issue #1023). Older mobile builds omit this header
          // and the server applies legacy "unit === 'serving' → multiplier =
          // quantity" math for backwards compatibility on diary-meal creates.
          'X-Meal-Model-Version': '2',
          ...customHeaders,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        ...(signal ? { signal } : {}),
      },
      timeoutMs
    );

    if (!response.ok) {
      if (
        !options.publicEndpoint &&
        response.status === 401 &&
        config.authType === 'session'
      ) {
        notifySessionExpired(config.id);
      }
      const errorText = await response.text();
      if (response.status !== expectedStatus)
        addLog(
          `[${serviceName}] Failed to ${operation}: ${response.status}`,
          'ERROR',
          logResponseBody ? [errorText] : undefined
        );
      throw new ApiError(
        `Server error: ${response.status} - ${errorText}`,
        response.status,
        errorText
      );
    }

    if (
      response.status === 204 ||
      response.headers?.get('content-length') === '0'
    ) {
      return undefined as T;
    }

    return await response.json();
  } catch (error) {
    if (
      signal?.aborted ||
      (error instanceof ApiError && error.statusCode === expectedStatus)
    )
      throw error;
    // An ApiError's message embeds the response body, so with body logging off
    // only its status is logged.
    const message =
      !logResponseBody && error instanceof ApiError
        ? `HTTP ${error.statusCode}`
        : error instanceof Error
          ? error.message
          : String(error);
    addLog(`[${serviceName}] Failed to ${operation}: ${message}`, 'ERROR');
    throw error;
  }
}
