import { PACKED_SERIES_FEATURE } from '@workspace/shared';
import {
  getActiveServerConfig,
  proxyHeadersToRecord,
  type ServerConfig,
} from '../storage';
import { addLog } from '../LogService';
import { normalizeUrl } from './apiClient';
import { getAuthHeaders } from './authService';
import {
  CONNECTION_CHECK_TIMEOUT_MS,
  fetchWithTimeout,
} from '../../utils/concurrency';

/** A stored server URL that release builds must not send health data to. */
export class InsecureServerUrlError extends Error {
  constructor() {
    super('HTTPS is required for server connections.');
    this.name = 'InsecureServerUrlError';
  }
}

interface HealthDataCapabilities {
  serverId: string;
  url: string;
  /** false when the check failed, so what the server supports is not known. */
  known: boolean;
  recordTypes: unknown[];
  features: unknown[];
}

let cached: HealthDataCapabilities | null = null;

const listOf = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

/**
 * What the server's health uploads accept. `shouldReuse` decides whether the
 * last answer for this server still does. A 404 is a definite "old server" with nothing extra. A failed check is
 * kept as not known, and each caller decides what is safe then.
 */
const loadCapabilities = async (
  config: ServerConfig,
  shouldReuse: (cached: HealthDataCapabilities) => boolean
): Promise<HealthDataCapabilities> => {
  // Editing a server keeps its id but can change its URL, so the endpoint is
  // part of the cache identity: an old server's answer must not hide a new one.
  const url = normalizeUrl(config.url);
  if (!__DEV__ && url.toLowerCase().startsWith('http://')) {
    addLog(
      '[API] Health upload capability check blocked: HTTPS is required',
      'WARNING'
    );
    // A distinct error, not "unsupported": the caller must fail the run instead
    // of advancing the cursor past data it did not send.
    throw new InsecureServerUrlError();
  }
  if (
    cached?.serverId === config.id &&
    cached.url === url &&
    shouldReuse(cached)
  ) {
    return cached;
  }

  const answer = (
    known: boolean,
    recordTypes: unknown[] = [],
    features: unknown[] = []
  ): HealthDataCapabilities => {
    cached = { serverId: config.id, url, known, recordTypes, features };
    return cached;
  };

  // The deadline covers the body read too: a server that sends headers and
  // then stalls must not hold this sync, and every later one, open.
  const controller = new AbortController();
  const deadline = setTimeout(
    () => controller.abort(),
    CONNECTION_CHECK_TIMEOUT_MS
  );
  try {
    const response = await fetchWithTimeout(
      `${url}/api/health-data/capabilities`,
      {
        method: 'GET',
        cache: 'no-store',
        headers: {
          ...proxyHeadersToRecord(config.proxyHeaders),
          ...getAuthHeaders(config),
        },
        signal: controller.signal,
      },
      CONNECTION_CHECK_TIMEOUT_MS
    );
    if (response.status === 404) return answer(true);
    if (!response.ok) {
      addLog(
        `[API] Health upload capability check failed: status ${response.status}`,
        'WARNING'
      );
      return answer(false);
    }
    const body = (await response.json()) as {
      recordTypes?: unknown;
      features?: unknown;
    } | null;
    return answer(true, listOf(body?.recordTypes), listOf(body?.features));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[API] Health upload capability check failed: ${message}`,
      'WARNING'
    );
    return answer(false);
  } finally {
    clearTimeout(deadline);
  }
};

/**
 * Whether the server stores imported medications and doses.
 *
 * An older server creates a custom measurement category for an unknown `type`
 * and then rejects each record, so the app must know before it sends a
 * medication record. A failed check assumes support, because dropping the
 * metric on a transient error would lose the window's doses.
 */
export const serverSupportsMedicationSync = async (
  refresh = false
): Promise<boolean> => {
  const config = await getActiveServerConfig();
  if (!config?.url) return false;
  // A failed check is reused too, so collection reads the same decision the
  // caller just got.
  const { known, recordTypes } = await loadCapabilities(config, () => !refresh);
  return (
    !known ||
    (recordTypes.includes('Medication') &&
      recordTypes.includes('MedicationDose'))
  );
};

/**
 * Whether the server reads long series sent as one text value (shared
 * `packedSeries`). Asked before every upload that needs it, because a server
 * can be updated or rolled back while the app runs. A failed check means no: a
 * server that does not know the packed fields would ignore them and store a
 * workout without its route.
 */
export const serverReadsPackedSeries = async (
  config: ServerConfig
): Promise<boolean> => {
  const previous = cached;
  const answer = await loadCapabilities(config, () => false);
  if (
    !answer.known &&
    previous?.known &&
    previous.serverId === answer.serverId &&
    previous.url === answer.url
  ) {
    // The medication check keeps what it already knew about this server.
    cached = previous;
  }
  const { known, features } = answer;
  return known && features.includes(PACKED_SERIES_FEATURE);
};
