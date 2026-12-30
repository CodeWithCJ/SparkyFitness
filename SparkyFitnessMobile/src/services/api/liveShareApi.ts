import type {
  CreateLiveShareBody,
  CreatedLiveShare,
  LiveShareStatus,
  UpdateLiveShareBody,
} from '@workspace/shared';
import type { ServerConfig } from '../storage';
import { apiFetch } from './apiClient';

const SERVICE = 'Live Share API';
const BASE = '/api/v2/live-shares';
/** Short: a position that is late is replaced by the next one. */
const SEND_TIMEOUT_MS = 10_000;

export const fetchLiveShareStatus = (): Promise<LiveShareStatus> =>
  apiFetch<LiveShareStatus>({
    endpoint: `${BASE}/status`,
    serviceName: SERVICE,
    operation: 'fetch live share status',
  });

export const createLiveShare = (
  serverConfig: ServerConfig,
  body: CreateLiveShareBody
): Promise<CreatedLiveShare> =>
  apiFetch<CreatedLiveShare>({
    endpoint: BASE,
    serviceName: SERVICE,
    operation: 'create live share',
    method: 'POST',
    body,
    serverConfig,
    logResponseBody: false,
  });

export const sendLivePosition = (
  serverConfig: ServerConfig,
  id: string,
  body: UpdateLiveShareBody,
  signal: AbortSignal
): Promise<void> =>
  apiFetch<void>({
    endpoint: `${BASE}/${id}/position`,
    serviceName: SERVICE,
    operation: 'send live position',
    method: 'PUT',
    body,
    serverConfig,
    signal,
    timeoutMs: SEND_TIMEOUT_MS,
    logResponseBody: false,
  });

export const finishLiveShare = (
  serverConfig: ServerConfig,
  id: string
): Promise<void> =>
  apiFetch<void>({
    endpoint: `${BASE}/${id}/finish`,
    serviceName: SERVICE,
    operation: 'finish live share',
    method: 'POST',
    serverConfig,
    timeoutMs: SEND_TIMEOUT_MS,
  });

export const deleteLiveShare = (
  serverConfig: ServerConfig,
  id: string
): Promise<void> =>
  apiFetch<void>({
    endpoint: `${BASE}/${id}`,
    serviceName: SERVICE,
    operation: 'stop live share',
    method: 'DELETE',
    serverConfig,
    timeoutMs: SEND_TIMEOUT_MS,
  });
