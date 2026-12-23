import { File } from 'expo-file-system';
import type {
  CreateJournalEntryRequest,
  JournalEntriesListResponse,
  JournalEntriesQuery,
  JournalEntryResponse,
  JournalPhotoResponse,
  JournalPromptsResponse,
  JournalStatsResponse,
  UpdateJournalEntryRequest,
} from '@workspace/shared';
import { apiFetch, normalizeUrl } from './apiClient';
import { ApiError } from './errors';
import {
  getActiveServerConfig,
  proxyHeadersToRecord,
  type ServerConfig,
} from '../storage';
import { getAuthHeaders, notifySessionExpired } from './authService';
import { addLog } from '../LogService';
import { UPLOAD_TIMEOUT_MS, fetchWithTimeout } from '../../utils/concurrency';

const SERVICE = 'Journal API';
const BASE = '/api/v2/journal';

function buildQuery(
  params: Record<string, string | number | undefined>
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const fetchJournalEntries = (
  filters: JournalEntriesQuery
): Promise<JournalEntriesListResponse> =>
  apiFetch<JournalEntriesListResponse>({
    endpoint: `${BASE}${buildQuery({
      startDate: filters.startDate,
      endDate: filters.endDate,
      category: filters.category,
      tag: filters.tag,
      status: filters.status,
      search: filters.search,
      limit: filters.limit,
      cursor: filters.cursor,
    })}`,
    serviceName: SERVICE,
    operation: 'list journal entries',
  });

export const fetchJournalStats = (
  today: string
): Promise<JournalStatsResponse> =>
  apiFetch<JournalStatsResponse>({
    endpoint: `${BASE}/stats${buildQuery({ today })}`,
    serviceName: SERVICE,
    operation: 'load journal insights',
  });

export const fetchJournalPrompts = (): Promise<JournalPromptsResponse> =>
  apiFetch<JournalPromptsResponse>({
    endpoint: `${BASE}/prompts`,
    serviceName: SERVICE,
    operation: 'load reflection prompts',
  });

export const updateJournalPrompts = (
  prompts: string[] | null
): Promise<JournalPromptsResponse> =>
  apiFetch<JournalPromptsResponse>({
    endpoint: `${BASE}/prompts`,
    serviceName: SERVICE,
    operation: 'save reflection prompts',
    method: 'PUT',
    body: { prompts },
  });

export async function createJournalEntry(
  body: CreateJournalEntryRequest,
  serverConfig?: ServerConfig
): Promise<JournalEntryResponse> {
  // Fixed before the first request, so a retry after an account or server
  // switch cannot send the note anywhere else.
  const target = serverConfig ?? (await getActiveServerConfig());
  if (!target) throw new Error('Server configuration not found.');
  const post = (value: CreateJournalEntryRequest) =>
    apiFetch<JournalEntryResponse>({
      serverConfig: target,
      endpoint: BASE,
      serviceName: SERVICE,
      operation: 'save journal entry',
      method: 'POST',
      body: value,
    });
  try {
    return await post(body);
  } catch (error) {
    // A server from before `client_id` refuses unknown fields. It stored
    // nothing, so sending without the key cannot make a second copy.
    const refused = error instanceof ApiError && error.statusCode === 400;
    if (!refused || !body.client_id) throw error;
    const { client_id: _unsupported, ...plain } = body;
    return post(plain);
  }
}

export const updateJournalEntry = (
  id: string,
  patch: UpdateJournalEntryRequest,
  serverConfig?: ServerConfig
): Promise<JournalEntryResponse> =>
  apiFetch<JournalEntryResponse>({
    serverConfig,
    endpoint: `${BASE}/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'update journal entry',
    method: 'PATCH',
    body: patch,
  });

export const deleteJournalEntry = (
  id: string,
  serverConfig?: ServerConfig
): Promise<unknown> =>
  apiFetch<unknown>({
    serverConfig,
    endpoint: `${BASE}/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'delete journal entry',
    method: 'DELETE',
  });

export const deleteJournalPhoto = (id: string): Promise<void> =>
  apiFetch<void>({
    endpoint: `${BASE}/photos/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'delete journal picture',
    method: 'DELETE',
  });

export async function uploadJournalPhoto(params: {
  uri: string;
  width?: number | null;
  height?: number | null;
}): Promise<JournalPhotoResponse> {
  const config = await getActiveServerConfig();
  if (!config) throw new Error('Server configuration not found.');
  const baseUrl = normalizeUrl(config.url);
  // These requests carry auth headers and private pictures, so never send
  // them over plaintext in a release build.
  if (!__DEV__ && baseUrl.toLowerCase().startsWith('http://')) {
    throw new Error(
      'HTTPS is required for server connections. Please update your server URL in Settings.'
    );
  }

  const form = new FormData();
  // Global fetch is expo/fetch, which rejects React Native's {uri, name, type}
  // parts; expo-file-system's File implements Blob, which it serializes.
  form.append('photo', new File(params.uri));
  if (params.width) form.append('width', String(params.width));
  if (params.height) form.append('height', String(params.height));

  let response: Response;
  try {
    response = await fetchWithTimeout(
      `${baseUrl}${BASE}/photos`,
      {
        method: 'POST',
        headers: {
          ...proxyHeadersToRecord(config.proxyHeaders),
          ...getAuthHeaders(config),
          // Multer sets the multipart boundary itself, so no Content-Type.
        },
        body: form,
      },
      UPLOAD_TIMEOUT_MS
    );
  } catch (err) {
    addLog(`[${SERVICE}] Picture upload failed without a response`, 'ERROR', [
      String(err),
    ]);
    throw err;
  }

  if (!response.ok) {
    if (response.status === 401 && config.authType === 'session') {
      notifySessionExpired(config.id);
    }
    const text = await response.text();
    addLog(`[${SERVICE}] Failed to upload picture`, 'ERROR', [text]);
    throw new ApiError(
      `Server error: ${response.status} - ${text}`,
      response.status,
      text
    );
  }
  return response.json();
}
