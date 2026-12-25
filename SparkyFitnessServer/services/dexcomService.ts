import { setMockDataContext } from '../utils/mockDataContext.js';
import { log } from '../config/logging.js';
import dexcomIntegrationService, {
  DexcomReauthRequiredError,
  EGV_CHUNK_MS,
  formatDexcomDate,
  type DexcomEgvRecord,
} from '../integrations/dexcom/dexcomService.js';
import dexcomDataProcessor from '../integrations/dexcom/dexcomDataProcessor.js';
import { getSystemClient } from '../db/poolManager.js';
import { loadRawBundle, logRawResponse } from '../utils/diagnosticLogger.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { throwIfWorkAborted } from '../utils/abortScope.js';
import { todayInZone, dayRangeToUtcRange } from '@workspace/shared';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A sync re-reads this much before the last successful one. */
export const DEXCOM_RESYNC_OVERLAP_MS = 2 * DAY_MS;

/** How far back the first sync reaches. */
export const DEXCOM_FIRST_SYNC_MS = 30 * DAY_MS;

export interface DexcomSyncResult {
  success: boolean;
  source: 'live_api' | 'local_raw_replay' | 'nothing_to_sync';
  samplesWritten: number;
  failedRequiredFetches: string[];
  bundle_updated?: string;
}

/** One span that was read, with the window it was asked for (inclusive). */
interface CapturedSpan {
  startMs: number;
  endMs: number;
  records: DexcomEgvRecord[];
}

/** Dexcom dates go to the second, so spans are kept on whole seconds. */
const toWholeSecond = (ms: number) => Math.floor(ms / 1000) * 1000;

async function getLastSyncAt(userId: string): Promise<Date | null> {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT last_sync_at FROM external_data_providers
        WHERE user_id = $1 AND provider_type = 'dexcom'`,
      [userId]
    );
    const value = result.rows[0]?.last_sync_at;
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  } finally {
    client.release();
  }
}

async function updateLastSyncAt(userId: string) {
  const client = await getSystemClient();
  try {
    await client.query(
      "UPDATE external_data_providers SET last_sync_at = NOW() WHERE user_id = $1 AND provider_type = 'dexcom'",
      [userId]
    );
  } finally {
    client.release();
  }
}

/**
 * Pulls Dexcom readings and stores them as `blood_glucose` samples.
 *
 * Without a range (scheduled, or a manual sync with no dates) the window runs
 * from two days before the last successful sync, or 30 days back on the first
 * one, to now. A manual range covers its calendar days in the user's zone, up
 * to now; an end sent alone is that one day. Either way it is read in spans
 * under Dexcom's 30-day limit, and each span is written on its own, so a
 * failed span leaves its stored readings as they were and holds back
 * `last_sync_at`.
 *
 * @param customStartDate Optional first day (YYYY-MM-DD) of a manual range.
 * @param customEndDate Optional last day (YYYY-MM-DD); defaults to today.
 * @param dataSource 'local' replays a captured raw bundle instead of the API.
 * @param saveMockData Capture this sync's raw responses.
 */
async function syncDexcomData(
  userId: string,
  syncType: 'manual' | 'scheduled' | string = 'manual',
  customStartDate: string | null = null,
  customEndDate: string | null = null,
  dataSource: string | null = null,
  saveMockData = false
): Promise<DexcomSyncResult> {
  if (syncType !== 'manual' && syncType !== 'scheduled') {
    throw new Error("Invalid syncType. Must be 'manual' or 'scheduled'.");
  }
  const tz = await loadUserTimezone(userId);
  setMockDataContext({ dataSource, saveMockData });

  if (dataSource === 'local') {
    return replayFromBundle(userId, tz);
  }

  const now = Date.now();
  let rangeStart: number;
  let rangeEnd = now;
  const firstDay = customStartDate || customEndDate;
  if (firstDay) {
    const { start, end } = dayRangeToUtcRange(
      firstDay,
      customEndDate || todayInZone(tz),
      tz
    );
    rangeStart = start.getTime();
    rangeEnd = Math.min(end.getTime(), now);
  } else {
    const lastSyncAt = await getLastSyncAt(userId);
    rangeStart = lastSyncAt
      ? lastSyncAt.getTime() - DEXCOM_RESYNC_OVERLAP_MS
      : now - DEXCOM_FIRST_SYNC_MS;
  }
  rangeStart = toWholeSecond(rangeStart);
  rangeEnd = toWholeSecond(rangeEnd);
  if (rangeStart >= rangeEnd) {
    log(
      'info',
      `[dexcomService] Nothing to sync for user ${userId}: the range ends before it starts.`
    );
    return {
      success: true,
      source: 'nothing_to_sync',
      samplesWritten: 0,
      failedRequiredFetches: [],
    };
  }

  log(
    'info',
    `[dexcomService] Starting Dexcom sync (${syncType}) for user ${userId} from ${formatDexcomDate(rangeStart)} to ${formatDexcomDate(rangeEnd)} UTC.`
  );

  let session = await dexcomIntegrationService.getValidSession(userId);
  if (!session) {
    throw new DexcomReauthRequiredError(
      'No Dexcom access token available. Please connect Dexcom first.'
    );
  }

  const failedRequiredFetches: string[] = [];
  const captured: CapturedSpan[] = [];
  let samplesWritten = 0;
  for (let cursor = rangeStart; cursor < rangeEnd;) {
    throwIfWorkAborted();
    const chunkEnd = Math.min(cursor + EGV_CHUNK_MS, rangeEnd);
    try {
      const fetched = await dexcomIntegrationService.fetchEgvs(
        userId,
        session,
        cursor,
        chunkEnd
      );
      session = fetched.session;
      // Dexcom's end is exclusive; the writer's window is inclusive.
      const window = { startMs: cursor, endMs: chunkEnd - 1 };
      captured.push({ ...window, records: fetched.records });
      const { samples } = await dexcomDataProcessor.processDexcomEgvs(
        userId,
        userId,
        fetched.records,
        window,
        tz
      );
      samplesWritten += samples;
    } catch (error) {
      throwIfWorkAborted();
      if (error instanceof DexcomReauthRequiredError) throw error;
      failedRequiredFetches.push(
        `glucose readings from ${formatDexcomDate(cursor)}`
      );
      log(
        'warn',
        `[dexcomService] Failed to sync Dexcom readings from ${formatDexcomDate(cursor)} for user ${userId}: ${(error as Error).message}`
      );
    }
    cursor = chunkEnd;
  }
  // logRawResponse stores this under `data`, where replayFromBundle reads it.
  // Span by span, so a replay replaces only what this sync read.
  logRawResponse('dexcom', 'raw_egvs', captured);

  if (firstDay) {
    // A chosen range says nothing about the days since the last sync, so it
    // leaves last_sync_at (and the next scheduled window) alone.
  } else if (failedRequiredFetches.length === 0) {
    await updateLastSyncAt(userId);
  } else {
    log(
      'warn',
      `[dexcomService] Dexcom sync for user ${userId} is incomplete (${failedRequiredFetches.join(', ')}); last_sync_at not updated.`
    );
  }
  log(
    'info',
    `[dexcomService] Dexcom sync completed for user ${userId}: ${samplesWritten} readings stored.`
  );
  return {
    success: true,
    source: 'live_api',
    samplesWritten,
    failedRequiredFetches,
  };
}

/** Re-processes a captured raw bundle. Leaves `last_sync_at` alone. */
async function replayFromBundle(
  userId: string,
  tz: string
): Promise<DexcomSyncResult> {
  const bundle = loadRawBundle('dexcom');
  const captured: unknown = bundle?.responses?.['raw_egvs']?.data;
  const isSpan = (span: Partial<CapturedSpan> | null) =>
    Number.isFinite(span?.startMs) &&
    Number.isFinite(span?.endMs) &&
    Array.isArray(span?.records);
  if (!Array.isArray(captured) || !captured.every(isSpan)) {
    throw new Error(
      'Raw diagnostic bundle not found. Run a sync with "Sync and save ' +
        'this sync\'s raw responses" selected first to capture one.'
    );
  }
  let samplesWritten = 0;
  for (const { records, startMs, endMs } of captured as CapturedSpan[]) {
    const { samples } = await dexcomDataProcessor.processDexcomEgvs(
      userId,
      userId,
      records,
      { startMs, endMs },
      tz
    );
    samplesWritten += samples;
  }
  log(
    'info',
    `[dexcomService] Dexcom sync from raw bundle completed for user ${userId}.`
  );
  return {
    success: true,
    source: 'local_raw_replay',
    bundle_updated: bundle.last_updated,
    samplesWritten,
    failedRequiredFetches: [],
  };
}

const getStatus = (userId: string) =>
  dexcomIntegrationService.getStatus(userId);
const disconnectDexcom = (userId: string) =>
  dexcomIntegrationService.disconnectDexcom(userId);

export { syncDexcomData };
export { getStatus };
export { disconnectDexcom };
export default {
  syncDexcomData,
  getStatus,
  disconnectDexcom,
};
