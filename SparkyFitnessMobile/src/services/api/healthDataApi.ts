import type { HealthImport } from '../shared/writebackAccount';
import {
  getActiveServerConfig,
  proxyHeadersToRecord,
  ServerConfig,
} from '../storage';
import { addLog } from '../LogService';
import { normalizeUrl } from './apiClient';
import { ApiError } from './errors';
import { getAuthHeaders, notifySessionExpired } from './authService';
import { ensureTimezoneBootstrapped } from './preferencesApi';
import {
  CONNECTION_CHECK_TIMEOUT_MS,
  fetchWithTimeout,
  TimeoutError,
} from '../../utils/concurrency';
import {
  countJsonValues,
  HEALTH_UPLOAD_VALUE_BUDGET,
  instantToDay,
  instantToDayWithOffset,
  isDayString,
  isValidTimeZone,
  OTHER_SOURCE_IDS_FIELD,
  packSourceIds,
  packWorkoutSeries,
  type WorkoutIncompleteSeriesKey,
} from '@workspace/shared';
import type { SleepStageEvent } from '../../types/mobileHealthData';
import { serverReadsPackedSeries } from './healthDataCapabilities';

export {
  InsecureServerUrlError,
  serverSupportsMedicationSync,
} from './healthDataCapabilities';

interface BaseHealthDataPayloadItem {
  type: string;
  source?: string;
  timestamp?: string;
  date?: string;
  entry_date?: string;
  value?: number;
  /** IANA timezone when available (best source for HealthKit) */
  record_timezone?: string | null;
  /** Fixed UTC offset in minutes (best fallback for Health Connect) */
  record_utc_offset_minutes?: number | null;
}

export interface HealthDataPayloadItem extends BaseHealthDataPayloadItem {
  bedtime?: string;
  wake_time?: string;
  duration_in_seconds?: number;
  time_asleep_in_seconds?: number;
  sleep_score?: number;
  deep_sleep_seconds?: number;
  light_sleep_seconds?: number;
  rem_sleep_seconds?: number;
  awake_sleep_seconds?: number;
  stage_events?: SleepStageEvent[];
  activityType?: string;
  title?: string;
  startTime?: string;
  endTime?: string;
  duration?: number;
  caloriesBurned?: number;
  distance?: number;
  notes?: string;
  raw_data?: unknown;
  sets?: unknown[];
  source_id?: string;
  unit?: string;
  incomplete_series?: WorkoutIncompleteSeriesKey[];
  [key: string]: unknown;
}

export type HealthDataPayload = HealthDataPayloadItem[];

/** Per-record rejection reported by the server for an otherwise-accepted sync request. */
export interface RecordSyncError {
  error: string;
  entry?: unknown;
}

/**
 * Outcome of a chunked health-data upload. Per-record rejections are reported
 * here instead of thrown so the sync cursor can advance past poison records;
 * only whole-request failures (network, auth, all-records-rejected chunks)
 * throw.
 */
export interface HealthDataSyncSummary {
  /** Records transmitted in chunks the server accepted (including partially rejected ones). */
  recordsSent: number;
  /** Per-record rejections aggregated across all chunks. */
  recordErrors: RecordSyncError[];
}

/** Shape of the server's POST /api/health-data response body (fields absent on old servers). */
interface HealthDataResponseBody {
  processed?: unknown[];
  errors?: RecordSyncError[];
  skipped?: { reason?: string; entry?: unknown }[];
}

// --- Chunking, timeout, and retry constants ---

// A 5,000-record chunk (~1.5 MB) could take a small self-hosted server over
// 30 s, so a cold import never finished (#3667). The smallest record holds three
// JSON values, so this is also the most that fits HEALTH_UPLOAD_VALUE_BUDGET.
export const CHUNK_SIZE = 300;
// Sleep sessions are expensive server-side (per-session upsert + per-stage merge
// + aggregate recompute), so they get a smaller cap than simple measurements. #1263
export const SESSION_CHUNK_SIZE = 50;
// Uploads are write-heavy and slow on a cold import, so they get more time than
// a normal API call. A chunk that still times out is split rather than resent
// (see sendHealthDataChunked).
export const FETCH_TIMEOUT_MS = 120_000;
export const MAX_RETRIES = 3;
export const RETRY_BASE_DELAY_MS = 1_000;

// --- Internal helpers ---

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A 504 from a reverse proxy in front of the server: it stopped waiting for the
 * answer. Most proxies give up after 60 s by default, well before
 * FETCH_TIMEOUT_MS, so this is usually how a slow chunk shows up.
 */
class GatewayTimeoutError extends Error {
  constructor(errorText: string) {
    super(`Server error: 504 - ${errorText}`);
    this.name = 'GatewayTimeoutError';
  }
}

/** The request ran out of time, in the app (TimeoutError) or at a proxy (504). */
const isRequestTimeout = (error: unknown): boolean =>
  error instanceof TimeoutError || error instanceof GatewayTimeoutError;

const isJsonObject = (text: string): boolean => {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null;
  } catch {
    return false;
  }
};

interface RetryConfig {
  owner?: HealthImport;
  timeoutMs: number;
  maxRetries: number;
  baseDelayMs: number;
  serverConfig?: ServerConfig;
  /**
   * false throws the first timeout (the app's own, or a 504 from a proxy)
   * instead of resending, so the caller can split. Default true.
   */
  retryOnTimeout?: boolean;
}

/**
 * Wraps fetchWithTimeout with retry logic.
 * Retries on network errors, timeouts and 504s (unless retryOnTimeout is false), and other 5xx responses.
 * Does NOT retry on 4xx (including 401 which triggers session expiry).
 */
export const _fetchWithRetry = async (
  url: string,
  options: RequestInit,
  {
    timeoutMs,
    maxRetries,
    baseDelayMs,
    serverConfig,
    owner,
    retryOnTimeout = true,
  }: RetryConfig
): Promise<Response> => {
  let lastError: Error | undefined;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    owner?.check();
    try {
      const response = await fetchWithTimeout(url, options, timeoutMs);

      if (response.ok) {
        return response;
      }

      // 4xx — not retryable
      if (response.status < 500) {
        if (response.status === 401 && serverConfig?.authType === 'session') {
          notifySessionExpired(serverConfig.id);
        }
        const errorText = await response.text();
        if (response.status === 403 && !isJsonObject(errorText)) {
          // The server always answers a 403 in JSON. The page is left out: it
          // is long, and the log should say who refused the upload.
          throw new ApiError(
            'Server error: 403 - Blocked by a proxy or firewall in front of the server, not by SparkyFitness. See "Web application firewalls" in the reverse proxy documentation.',
            response.status,
            errorText
          );
        }
        throw new ApiError(
          `Server error: ${response.status} - ${errorText}`,
          response.status,
          errorText
        );
      }

      // 5xx — retryable
      const errorText = await response.text();
      lastError =
        response.status === 504
          ? new GatewayTimeoutError(errorText)
          : new Error(`Server error: ${response.status} - ${errorText}`);
      if (!retryOnTimeout && lastError instanceof GatewayTimeoutError) {
        throw lastError;
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      // If it's a 4xx error we threw above, don't retry
      if (lastError.message.startsWith('Server error: 4')) {
        throw lastError;
      }
      if (!retryOnTimeout && isRequestTimeout(lastError)) {
        throw lastError;
      }
    }

    // Retry with exponential backoff (skip delay after last attempt)
    if (attempt < maxRetries - 1) {
      const delay = baseDelayMs * Math.pow(2, attempt);
      addLog(
        `[API] Retry ${attempt + 1}/${maxRetries - 1}: waiting ${delay}ms`,
        'WARNING'
      );
      await sleep(delay);
    }
  }

  throw lastError ?? new Error('All retry attempts failed');
};

// Exercise/Workout use server-side delete-then-insert per source (delete that
// source's rows for the affected days, then re-insert), so a source's records
// must stay in one request: splitting across overlapping date ranges lets a later
// chunk's pre-cleanup wipe an earlier chunk's inserts.
const RANGE_DELETE_TYPES = new Set(['ExerciseSession', 'Workout']);

// Soft cap on one workout chunk's JSON size. Reverse proxies commonly cap
// request bodies at 10 MB; telemetry-heavy sessions run ~250 KB each, and a
// backfill window can hold a month of them for one source, so oversized groups
// are split at calendar-day boundaries (see splitWorkoutGroupBySize). Kept well
// under the proxy cap to leave room for JSON escaping and header overhead.
export const WORKOUT_CHUNK_SOFT_LIMIT_BYTES = 2 * 1024 * 1024;

// Chunk day keys must match the day the server resolves for its per-request
// range delete (resolveHealthEntryDate): the basis instant is `timestamp`,
// bucketed in the record's own timezone or UTC offset when present. A key that
// lands on a different day than the server's lets one chunk's pre-cleanup
// range overlap another chunk's days and delete its freshly inserted rows.
// Day-only basis strings are trusted as-is, exactly as the server does. The
// final fallback must be the server's stored ACCOUNT timezone, not the device
// timezone: ensureTimezoneBootstrapped only fills an unset account timezone
// from the device — it preserves an existing one — so a traveling user (or a
// device with the wrong local clock) can have a device zone that no longer
// matches their account zone. Records with no parseable basis share one ''
// bucket; the server excludes them from its cleanup range, so their grouping
// is inconsequential.
const recordDay = (
  record: HealthDataPayloadItem,
  accountTimezone: string
): string => {
  const basis =
    record.timestamp || record.date || record.entry_date || record.startTime;
  if (!basis) return '';
  if (isDayString(basis)) return basis;
  const instant = new Date(basis);
  if (isNaN(instant.getTime())) return '';
  if (record.record_timezone && isValidTimeZone(record.record_timezone)) {
    return instantToDay(instant, record.record_timezone);
  }
  if (typeof record.record_utc_offset_minutes === 'number') {
    return instantToDayWithOffset(instant, record.record_utc_offset_minutes);
  }
  return instantToDay(instant, accountTimezone);
};

// A summary-only workout is about this many JSON values and is sent as it is.
const PACK_WORKOUT_ABOVE_VALUES = 100;

/**
 * Splits one source's workout records into chunks under the size cap and the
 * value budget without breaking the range-delete contract: whole calendar days
 * only, packed in date order, so consecutive chunks cover disjoint contiguous day ranges and each
 * request's server-side pre-cleanup touches no other chunk's days. A single
 * day that alone exceeds either cannot be split and ships as its own chunk.
 *
 * `readsPacked` servers (#4789) get the value budget too, and each chunk names
 * the workouts of the other chunks so its pre-cleanup leaves them alone.
 */
const splitWorkoutGroupBySize = (
  records: HealthDataPayloadItem[],
  accountTimezone: string,
  readsPacked: boolean
): HealthDataPayloadItem[][] => {
  const valueBudget = readsPacked ? HEALTH_UPLOAD_VALUE_BUDGET : Infinity;
  const sizeOf = (record: HealthDataPayloadItem): number =>
    JSON.stringify(record).length;

  let totalBytes = 0;
  let totalValues = 0;
  const byDay = new Map<
    string,
    { records: HealthDataPayloadItem[]; bytes: number; values: number }
  >();
  for (const record of records) {
    const day = recordDay(record, accountTimezone);
    const bytes = sizeOf(record);
    const values = countJsonValues(record);
    totalBytes += bytes;
    totalValues += values;
    const bucket = byDay.get(day);
    if (bucket) {
      bucket.records.push(record);
      bucket.bytes += bytes;
      bucket.values += values;
    } else {
      byDay.set(day, { records: [record], bytes, values });
    }
  }

  if (
    totalBytes <= WORKOUT_CHUNK_SOFT_LIMIT_BYTES &&
    totalValues <= valueBudget
  ) {
    return [records];
  }

  const chunks: HealthDataPayloadItem[][] = [];
  let current: HealthDataPayloadItem[] = [];
  let currentBytes = 0;
  let currentValues = 0;
  const days = [...byDay.keys()].sort();
  for (const day of days) {
    const bucket = byDay.get(day)!;
    if (
      current.length > 0 &&
      (currentBytes + bucket.bytes > WORKOUT_CHUNK_SOFT_LIMIT_BYTES ||
        currentValues + bucket.values > valueBudget)
    ) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
      currentValues = 0;
    }
    current.push(...bucket.records);
    currentBytes += bucket.bytes;
    currentValues += bucket.values;
  }
  if (current.length > 0) chunks.push(current);
  if (!readsPacked || chunks.length < 2) return chunks;
  const idsOf = (chunk: HealthDataPayloadItem[]): string[] =>
    chunk.flatMap(({ source_id }) =>
      typeof source_id === 'string' && source_id ? [source_id] : []
    );
  return chunks.map((chunk) => {
    const others = chunks.flatMap((other) =>
      other === chunk ? [] : idsOf(other)
    );
    const [first, ...rest] = chunk;
    return others.length > 0 && first
      ? [{ ...first, [OTHER_SOURCE_IDS_FIELD]: packSourceIds(others) }, ...rest]
      : chunk;
  });
};

// Records the server reads against others of the same day in one request: body
// water (a mass) is stored as a share of that day's weight and skipped without
// one, a deleted drink wins over the same drink sent again, and a replaced
// night's skin temperature comes with its removal.
const SAME_DAY_FAMILIES: Record<string, string> = {
  weight: 'weight',
  body_water_mass: 'weight',
  water: 'water',
  skin_temperature: 'skin_temperature',
  blood_pressure_systolic: 'blood_pressure',
  blood_pressure_diastolic: 'blood_pressure',
};

// A blood pressure reading only needs its two halves, which share a source and
// an instant, so a day of many readings can still be split between them.
const familyKey = (
  family: string,
  record: HealthDataPayloadItem,
  accountTimezone: string
): string =>
  family === 'blood_pressure' && record.timestamp
    ? `${family}|${record.source}|${record.timestamp}`
    : `${family}|${recordDay(record, accountTimezone)}`;

/**
 * Chunks of at most `maxRecords` records and HEALTH_UPLOAD_VALUE_BUDGET JSON
 * values, in order. Records sharing a SAME_DAY_FAMILIES key (familyKey) move up
 * to the first of them and stay together unless they alone exceed `maxRecords`.
 */
const chunkRecords = (
  records: HealthDataPayloadItem[],
  maxRecords: number,
  accountTimezone: string
): HealthDataPayloadItem[][] => {
  const units: HealthDataPayloadItem[][] = [];
  const openUnits = new Map<string, HealthDataPayloadItem[]>();
  for (const record of records) {
    const family = Object.hasOwn(SAME_DAY_FAMILIES, record.type)
      ? SAME_DAY_FAMILIES[record.type]
      : undefined;
    const key = family && familyKey(family, record, accountTimezone);
    const open = key ? openUnits.get(key) : undefined;
    if (open && open.length < maxRecords) {
      open.push(record);
      continue;
    }
    const unit = [record];
    units.push(unit);
    if (key) openUnits.set(key, unit);
  }

  const chunks: HealthDataPayloadItem[][] = [];
  let current: HealthDataPayloadItem[] = [];
  let currentValues = 0;
  for (const unit of units) {
    const values = countJsonValues(unit);
    if (
      current.length > 0 &&
      (current.length + unit.length > maxRecords ||
        currentValues + values > HEALTH_UPLOAD_VALUE_BUDGET)
    ) {
      chunks.push(current);
      current = [];
      currentValues = 0;
    }
    current.push(...unit);
    currentValues += values;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
};

// Types the server ingests idempotently by natural key (no range-delete), so they
// can be chunked freely — but each record is expensive to process server-side
// (multiple queries / merges), so they're capped at SESSION_CHUNK_SIZE rather than
// the much larger simple-measurement CHUNK_SIZE. Sleep merges by key (#1180);
// Nutrition upserts each food entry by (source, source_id).
const SMALL_CHUNK_TYPES = new Set(['SleepSession', 'Nutrition']);

// Old servers (pre per-record contract) 400 the whole batch when any record
// fails, but only after processing the valid ones. A 400 whose body carries
// per-record results with at least one processed record is that legacy partial
// success. A 400 with no processed records (all rejected, or a malformed-body
// {error} shape) stays a real failure.
const parseLegacyPartialFailure = (
  error: unknown
): RecordSyncError[] | null => {
  if (!(error instanceof ApiError) || error.statusCode !== 400 || !error.body) {
    return null;
  }
  try {
    const parsed = JSON.parse(error.body);
    if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray(parsed.errors) &&
      Array.isArray(parsed.processed) &&
      parsed.processed.length > 0
    ) {
      return parsed.errors as RecordSyncError[];
    }
  } catch {
    // body wasn't JSON — not a legacy partial-failure response
  }
  return null;
};

/** Splits the payload into request-sized chunks (see RANGE_DELETE_TYPES). */
const sendHealthDataChunked = async (
  url: string,
  headers: Record<string, string>,
  data: HealthDataPayload,
  serverConfig: ServerConfig,
  accountTimezone: string,
  readsPacked: boolean,
  owner: HealthImport
): Promise<HealthDataSyncSummary> => {
  const simpleRecords: HealthDataPayloadItem[] = [];
  const smallChunkRecords: HealthDataPayloadItem[] = [];
  const rangeDeleteBySource = new Map<string, HealthDataPayloadItem[]>();

  for (const record of data) {
    if (SMALL_CHUNK_TYPES.has(record.type)) {
      smallChunkRecords.push(record);
    } else if (RANGE_DELETE_TYPES.has(record.type)) {
      const source =
        ((record as unknown as Record<string, unknown>).source as string) ??
        'manual';
      const group = rangeDeleteBySource.get(source);
      if (group) {
        group.push(record);
      } else {
        rangeDeleteBySource.set(source, [record]);
      }
    } else {
      simpleRecords.push(record);
    }
  }

  // `splittable` chunks may be halved after a timeout. Exercise/Workout chunks
  // never are: each one is a whole-day range the server deletes and re-inserts.
  const chunks: { records: HealthDataPayloadItem[]; splittable: boolean }[] =
    [];

  // Exercise/Workout: one chunk per source, split only at whole-day boundaries
  // when telemetry pushes a group past the size cap.
  for (const sessionRecords of rangeDeleteBySource.values()) {
    for (const chunk of splitWorkoutGroupBySize(
      sessionRecords,
      accountTimezone,
      readsPacked
    )) {
      chunks.push({ records: chunk, splittable: false });
    }
  }

  // Sleep/Nutrition by SESSION_CHUNK_SIZE, simple measurements by CHUNK_SIZE,
  // both also within the value budget.
  for (const [records, maxRecords] of [
    [smallChunkRecords, SESSION_CHUNK_SIZE],
    [simpleRecords, CHUNK_SIZE],
  ] as const) {
    for (const chunk of chunkRecords(records, maxRecords, accountTimezone)) {
      chunks.push({ records: chunk, splittable: true });
    }
  }

  let recordsSent = 0;
  let chunksSent = 0;
  const recordErrors: RecordSyncError[] = [];

  while (chunks.length > 0) {
    const { records: chunk, splittable } = chunks[0];
    const chunkNumber = chunksSent + 1;
    const totalChunks = chunksSent + chunks.length;
    const chunkStart = recordsSent + 1;
    const chunkEnd = recordsSent + chunk.length;
    const canSplit = splittable && chunk.length > 1;

    if (totalChunks > 1) {
      addLog(
        `[API] Sending chunk ${chunkNumber}/${totalChunks} (records ${chunkStart}-${chunkEnd} of ${data.length})`,
        'INFO'
      );
    }

    try {
      const response = await _fetchWithRetry(
        url,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(chunk),
        },
        {
          timeoutMs: FETCH_TIMEOUT_MS,
          maxRetries: MAX_RETRIES,
          baseDelayMs: RETRY_BASE_DELAY_MS,
          serverConfig,
          owner,
          // Resending a chunk the server could not finish in time (our timeout
          // or a proxy's 504) only gives it the same work again; split it below.
          retryOnTimeout: !canSplit,
        }
      );

      const result = (await response.json()) as HealthDataResponseBody | null;
      // Old servers omit errors/skipped — treat as clean.
      const chunkErrors = Array.isArray(result?.errors) ? result.errors : [];
      const chunkProcessed = Array.isArray(result?.processed)
        ? result.processed
        : [];
      const chunkSkipped = Array.isArray(result?.skipped) ? result.skipped : [];

      if (chunkSkipped.length > 0) {
        addLog(
          `[API] Server skipped ${chunkSkipped.length} record(s) in chunk ${chunkNumber}/${totalChunks} (intentionally not written)`,
          'INFO'
        );
      }

      // A chunk where every record was rejected is indistinguishable from a
      // systemic failure — advancing the cursor there would silently drop the
      // whole window, so treat it like a failed chunk.
      if (chunkErrors.length > 0 && chunkProcessed.length === 0) {
        addLog(
          `[API] chunk ${chunkNumber}/${totalChunks} rejected in full by server: ${chunkErrors.length} records`,
          'ERROR'
        );
        throw new Error(
          `Chunk ${chunkNumber}/${totalChunks} rejected in full by server: ${chunkErrors.length} records rejected.`
        );
      }

      recordErrors.push(...chunkErrors);
      recordsSent += chunk.length;
      chunksSent += 1;
      chunks.shift();
    } catch (error) {
      if (canSplit && isRequestTimeout(error)) {
        // Simple measurements, sleep and nutrition are upserted by natural key,
        // so sending part of a chunk again cannot duplicate rows.
        const half = Math.ceil(chunk.length / 2);
        const reason =
          error instanceof GatewayTimeoutError
            ? 'got 504 Gateway Timeout from a proxy'
            : `timed out after ${FETCH_TIMEOUT_MS / 1000}s`;
        addLog(
          `[API] Chunk ${chunkNumber}/${totalChunks} ${reason}; splitting its ${chunk.length} records into ${half} and ${chunk.length - half}`,
          'WARNING'
        );
        chunks.splice(
          0,
          1,
          { records: chunk.slice(0, half), splittable },
          { records: chunk.slice(half), splittable }
        );
        continue;
      }
      const legacyErrors = parseLegacyPartialFailure(error);
      if (legacyErrors) {
        addLog(
          `[API] Legacy server reported ${legacyErrors.length} rejected record(s) in chunk ${chunkNumber}/${totalChunks}; continuing`,
          'WARNING'
        );
        recordErrors.push(...legacyErrors);
        recordsSent += chunk.length;
        chunksSent += 1;
        chunks.shift();
        continue;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (recordsSent > 0) {
        throw new Error(
          `Sync partially completed: ${recordsSent} of ${data.length} records sent. Failed on chunk ${chunkNumber}/${totalChunks}: ${message}`
        );
      }
      throw error;
    }
  }

  return { recordsSent, recordErrors };
};

/**
 * Sends health data to the server. Resolves with a summary whose recordErrors
 * carry per-record server rejections; callers must not treat those as a failed
 * sync (see HealthDataSyncSummary).
 */
export const syncHealthData = async (
  data: HealthDataPayload,
  owner: HealthImport
): Promise<HealthDataSyncSummary | undefined> => {
  owner.check();
  const config = owner.serverConfig;
  if (!config) {
    throw new Error('Server configuration not found.');
  }

  const url = normalizeUrl(config.url);

  if (!__DEV__ && url.toLowerCase().startsWith('http://')) {
    throw new Error(
      'HTTPS is required for server connections. Please update your server URL in Settings.'
    );
  }

  if (data.length === 0) {
    addLog('[API] No health data to sync', 'INFO');
    return undefined;
  }

  // throwOnFailure guarantees a resolved timezone here, but the fallback still
  // covers it defensively rather than assuming the non-null return holds.
  const accountTimezone =
    (await ensureTimezoneBootstrapped({ throwOnFailure: true })) ??
    Intl.DateTimeFormat().resolvedOptions().timeZone;

  addLog(`[API] Syncing to ${url}/api/health-data`, 'DEBUG');

  addLog(`[API] Starting sync of ${data.length} records to server`, 'INFO');

  try {
    const worthPacking = (record: HealthDataPayloadItem) =>
      RANGE_DELETE_TYPES.has(record.type) &&
      countJsonValues(record) > PACK_WORKOUT_ABOVE_VALUES;
    // Asked only when the workouts are too much for one plain request.
    const workoutValues = data.reduce(
      (sum, record) =>
        RANGE_DELETE_TYPES.has(record.type)
          ? sum + countJsonValues(record)
          : sum,
      0
    );
    const readsPacked =
      (data.some(worthPacking) || workoutValues > HEALTH_UPLOAD_VALUE_BUDGET) &&
      (await serverReadsPackedSeries(config));
    const payload = readsPacked
      ? data.map((record) =>
          worthPacking(record) ? packWorkoutSeries(record) : record
        )
      : data;
    const summary = await sendHealthDataChunked(
      `${url}/api/health-data`,
      {
        'Content-Type': 'application/json',
        // 2 declares per-set exercise durations as integer seconds (an absent
        // header means the legacy contract, where those durations are minutes).
        // 3 additionally signals that workout records may carry telemetry —
        // gps_points, hr_samples, laps and telemetry. Those fields are all
        // optional, so a server that predates 3 simply ignores them.
        'X-Workout-Model-Version': '3',
        ...proxyHeadersToRecord(config.proxyHeaders),
        ...getAuthHeaders(config),
      },
      payload,
      config,
      accountTimezone,
      readsPacked,
      owner
    );
    owner.check();

    if (summary.recordErrors.length > 0) {
      addLog(
        `[API] Sync sent ${summary.recordsSent} records; server rejected ${summary.recordErrors.length} record(s)`,
        'WARNING',
        summary.recordErrors.slice(0, 10).map((e) => e.error)
      );
    } else {
      addLog(
        `[API] Sync successful: ${data.length} records sent to server`,
        'INFO'
      );
    }
    return summary;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(`[API] Sync failed: ${message}`, 'ERROR');
    throw error;
  }
};

/**
 * Checks the server connection status.
 */
export const checkServerConnection = async (): Promise<boolean> => {
  const config = await getActiveServerConfig();
  if (!config || !config.url) {
    addLog(
      '[API] No active server configuration found for connection check.',
      'DEBUG'
    );
    return false; // No configuration, so no connection
  }

  const url = normalizeUrl(config.url);

  if (!__DEV__ && url.toLowerCase().startsWith('http://')) {
    addLog('[API] Connection check blocked: HTTPS is required', 'WARNING');
    return false;
  }

  try {
    const response = await fetchWithTimeout(
      `${url}/api/identity/user`,
      {
        method: 'GET',
        cache: 'no-store', // skip native HTTP cache to avoid 304 empty bodies (#1353)
        headers: {
          ...proxyHeadersToRecord(config.proxyHeaders),
          ...getAuthHeaders(config),
        },
      },
      CONNECTION_CHECK_TIMEOUT_MS
    );
    if (response.ok) {
      return true;
    } else {
      if (response.status === 401 && config.authType === 'session') {
        notifySessionExpired(config.id);
      }
      const errorText = await response.text();
      addLog(
        `[API] Server connection check failed: status ${response.status}`,
        'WARNING',
        [errorText]
      );
      return false;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(`[API] Server connection check failed: ${message}`, 'ERROR');
    return false;
  }
};
