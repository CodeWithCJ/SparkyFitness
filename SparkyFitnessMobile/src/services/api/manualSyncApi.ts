import {
  manualSyncStatusPath,
  type ManualSyncProviderRow,
  type ManualSyncProviderType,
  type ManualSyncRequest,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { ApiError } from './errors';
import { TimeoutError } from '../../utils/concurrency';
import type { ServerConfig } from '../storage';

const SERVICE = 'Manual Sync API';

/**
 * A Garmin or COROS full sync can take minutes, far past the 30 s default. The
 * server keeps the sync going if the phone gives up first.
 */
export const MANUAL_SYNC_TIMEOUT_MS = 5 * 60 * 1000;

/** Google Health answers before it syncs; the status route says when it did. */
export const MANUAL_SYNC_POLL_MS = 5000;
export const MANUAL_SYNC_POLL_LIMIT_MS = 3 * 60 * 1000;

/** The status the hook reads as "still syncing on the server". */
export const MANUAL_SYNC_SLOW_STATUS = 408;

/** A read-only API key is refused on a POST. */
export const MANUAL_SYNC_READ_ONLY_CODE = 'READ_ONLY_API_KEY';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function lastSyncAt(
  path: string,
  serverConfig?: ServerConfig,
  signal?: AbortSignal
): Promise<string | null> {
  const status = await apiFetch<{ lastSyncAt?: string | null }>({
    endpoint: `/api${path}`,
    serviceName: SERVICE,
    operation: 'read sync status',
    ...(serverConfig ? { serverConfig } : {}),
    ...(signal ? { signal } : {}),
  });
  return status.lastSyncAt ?? null;
}

/**
 * The adapter `runManualSync` calls: the shared request, sent with the app's
 * session or API key and a long timeout. An async type (Google Health) waits
 * until the server's last-sync time moves, up to a few minutes.
 */
export async function postManualSync(
  request: ManualSyncRequest,
  target: ManualSyncProviderRow & { provider_type: ManualSyncProviderType },
  serverConfig?: ServerConfig
): Promise<unknown> {
  const statusPath = manualSyncStatusPath(target.provider_type);
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    MANUAL_SYNC_TIMEOUT_MS
  );
  try {
    const before = statusPath
      ? await lastSyncAt(statusPath, serverConfig, controller.signal)
      : null;
    const answer = await apiFetch<unknown>({
      endpoint: `/api${request.path}`,
      method: request.method,
      body: request.body,
      serviceName: SERVICE,
      operation: `sync ${target.provider_type}`,
      timeoutMs: MANUAL_SYNC_TIMEOUT_MS,
      signal: controller.signal,
      ...(serverConfig ? { serverConfig } : {}),
      // The body can quote what was synced.
      logResponseBody: false,
    });
    if (!statusPath) return answer;
    const deadline = Date.now() + MANUAL_SYNC_POLL_LIMIT_MS;
    while (Date.now() < deadline && !controller.signal.aborted) {
      await wait(MANUAL_SYNC_POLL_MS);
      if (controller.signal.aborted) break;
      try {
        if (
          (await lastSyncAt(statusPath, serverConfig, controller.signal)) !==
          before
        ) {
          return answer;
        }
      } catch (error) {
        if (controller.signal.aborted) break;
        // A lost session will not come back by waiting; anything else may be a
        // blip while the server-side sync carries on.
        if (
          error instanceof ApiError &&
          (error.statusCode === 401 || error.statusCode === 403)
        ) {
          throw error;
        }
      }
    }
    throw new TimeoutError('Sync', MANUAL_SYNC_POLL_LIMIT_MS);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new TimeoutError('Sync', MANUAL_SYNC_TIMEOUT_MS);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

/** Reads what `runManualSync` needs out of a thrown request error. */
export function manualSyncErrorOf(error: unknown): {
  status?: number;
  code?: string;
} {
  if (error instanceof TimeoutError) return { status: MANUAL_SYNC_SLOW_STATUS };
  if (!(error instanceof ApiError)) return {};
  let code: string | undefined;
  let message = '';
  try {
    const parsed = JSON.parse(error.body ?? '{}') as {
      code?: unknown;
      error?: unknown;
    };
    if (typeof parsed.code === 'string') code = parsed.code;
    if (typeof parsed.error === 'string') message = parsed.error;
  } catch {
    // The body was not JSON.
  }
  if (!code && error.statusCode === 403 && /read-only/i.test(message)) {
    code = MANUAL_SYNC_READ_ONLY_CODE;
  }
  return { status: error.statusCode, ...(code ? { code } : {}) };
}
