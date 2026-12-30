import {
  initialize,
  requestPermission,
  getGrantedPermissions,
  readRecords,
  getChanges,
  aggregateRecord,
  aggregateGroupByDuration,
  aggregateGroupByPeriod,
} from 'react-native-health-connect';
import { loadHealthWaterSyncToken, saveHealthWaterSyncToken } from '../storage';
import { addLog } from '../LogService';
import {
  AggregatedHealthRecord,
  PermissionRequest,
  GrantedPermission,
  type HCZoneOffset,
  type ReadResult,
} from '../../types/healthRecords';
import { canDeriveActiveCalories } from '../../utils/healthPermissionGrants';
import { toLocalDateString } from '../../utils/dateUtils';
import {
  getOwnPackageName,
  isOwnWrittenExerciseRecord,
  mapHealthConnectSleepStage,
} from './dataTransformation';
import { EXERCISE_FILTER_OWN_PREF } from './exerciseWriteback';
import { ceilToLocalDayStart, getSyncStartDate } from '../../utils/syncUtils';
import {
  isClientUnavailableError,
  isQuotaExceededError,
  isRetryableHealthReadError,
} from '../shared/quotaError';
import {
  createGraceWindowClaimLimiter,
  type TelemetryRunContext,
} from '../shared/telemetryBudget';
import {
  enrichedSessionOrder,
  hasEnrichedSession,
  isWithinTelemetryGracePeriod,
  shouldCacheEnrichedSession,
} from '../shared/enrichedSessionCache';
import {
  createConcurrencyLimiter,
  runTasksInBatches,
  withTimeout,
} from '../../utils/concurrency';
import { getErrorMessage } from '../../utils/errors';
import { loadHealthPreference } from './preferences';
import {
  collectSessionTelemetry,
  embeddedRouteDistanceMeters,
  sessionCacheKey,
} from './workoutTelemetry';
import {
  deriveActiveCalories,
  keepMostDetailedSleep,
  type SleepPlacement,
} from '@workspace/shared';

// Re-export for backward compatibility with callers importing from this module
export { getSyncStartDate };
export { isQuotaExceededError };
export { sessionCacheKey };

/**
 * Enrichment runs two very different costs per session, so they get two limits.
 *
 * The scalar calorie/basal/distance/step/elevation/floors aggregates return a
 * single scalar each — cheap to carry over the bridge. Throttling those as hard
 * as telemetry is what would push a large workout library toward the 60s
 * per-metric timeout, so they run at the wider limit.
 *
 * Telemetry (route plus up to five sample series) returns large arrays that are
 * deserialized, flat-mapped and sorted on the JS thread — that is the burst
 * that froze the UI in #2191, and it stays tightly capped no matter how wide
 * the outer batch runs.
 *
 * Both are far below the unbounded fan-out that caused the bug, and well inside
 * the Health Connect API call quota (see shared/quotaError.ts).
 */
const AGGREGATE_CONCURRENCY = 4;
const TELEMETRY_CONCURRENCY = 2;

/**
 * Shared across concurrent enrichment runs (a foreground sync overlapping a
 * background one), so the cap is a real ceiling on native telemetry reads
 * rather than a per-run one.
 */
const limitTelemetry = createConcurrencyLimiter(TELEMETRY_CONCURRENCY);

export const initHealthConnect = async (): Promise<boolean> => {
  try {
    const isInitialized = await initialize();
    return isInitialized;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[HealthConnectService] Failed to initialize Health Connect: ${message}`
    );
    return false;
  }
};

const uniquePermissionRequests = (
  permissions: PermissionRequest[]
): PermissionRequest[] =>
  permissions.filter(
    (permission, index, allPermissions) =>
      allPermissions.findIndex(
        (candidate) =>
          candidate.recordType === permission.recordType &&
          candidate.accessType === permission.accessType
      ) === index
  );

/**
 * Returns the read/write health permissions currently granted in Health Connect.
 */
export const getGrantedHealthPermissions = async (): Promise<
  PermissionRequest[]
> => {
  const grantedPermissions = (await getGrantedPermissions()) as {
    accessType?: string;
    recordType?: string;
  }[];
  return grantedPermissions.filter(
    (permission): permission is PermissionRequest =>
      (permission.accessType === 'read' || permission.accessType === 'write') &&
      typeof permission.recordType === 'string'
  );
};

/**
 * Requests the permissions and returns the requested ones that came back
 * granted. The person can decline some, and an older Health Connect can't
 * grant record types it doesn't support, so callers that request many at once
 * use this to keep what was granted.
 */
export const requestGrantedHealthPermissions = async (
  permissionsToRequest: PermissionRequest[],
  // iOS-only: the medication toggle must fail when its per-object grant fails.
  // Android has no medication record type, so the flag is unused here.
  _options?: { requireMedicationGrant?: boolean }
): Promise<PermissionRequest[]> => {
  // Native grants belong to the app. Reaffirm existing writes even when
  // another profile is active, without asking for its ungranted permissions.
  const existing = (await getGrantedHealthPermissions()).filter(
    (p) => p.accessType === 'write'
  );
  const uniquePermissions = uniquePermissionRequests([
    ...permissionsToRequest,
    ...existing,
  ]);
  // Cast to library's Permission type - our PermissionRequest interface is compatible
  const grantedPermissions = (await requestPermission(
    uniquePermissions as Parameters<typeof requestPermission>[0]
  )) as GrantedPermission[];
  return uniquePermissionRequests(permissionsToRequest).filter(
    (requestedPerm) =>
      grantedPermissions.some(
        (grantedPerm) =>
          grantedPerm.recordType === requestedPerm.recordType &&
          grantedPerm.accessType === requestedPerm.accessType
      )
  );
};

export const requestHealthPermissions = async (
  permissionsToRequest: PermissionRequest[],
  // iOS-only: the medication toggle must fail when its per-object grant fails.
  // Android has no medication record type, so the flag is unused here.
  _options?: { requireMedicationGrant?: boolean }
): Promise<boolean> => {
  try {
    const uniquePermissions = uniquePermissionRequests(permissionsToRequest);
    const grantedPermissions =
      await requestGrantedHealthPermissions(uniquePermissions);
    const allGranted = grantedPermissions.length === uniquePermissions.length;

    if (allGranted) {
      addLog(
        '[HealthConnectService] All requested permissions granted.',
        'INFO'
      );
      return true;
    } else {
      addLog(
        '[HealthConnectService] Not all requested permissions granted.',
        'WARNING',
        [
          `requested: ${JSON.stringify(permissionsToRequest)}`,
          `granted: ${JSON.stringify(grantedPermissions)}`,
        ]
      );
      return false;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[HealthConnectService] Failed to request health permissions: ${message}`,
      'ERROR'
    );
    throw error;
  }
};

// Without history access, other apps' data is visible starting 30 days
// before the first health permission grant. Losing every grant can reset
// that boundary, and a range read can silently omit earlier records.
const HISTORY_READ_PERMISSION = {
  accessType: 'read',
  recordType: 'ReadHealthDataHistory',
} as const;

const isHistoryReadGrant = (permission: {
  accessType: string;
  recordType: string;
}): boolean =>
  permission.accessType === 'read' &&
  permission.recordType === 'ReadHealthDataHistory';

/**
 * Ensures the history read permission is granted, requesting it if not. Returns
 * whether it is granted; callers treat a decline as informational (probes then
 * reflect the earliest readable record), never as a hard failure.
 */
export const ensureHistoryReadPermission = async (): Promise<boolean> => {
  try {
    const granted = await getGrantedPermissions();
    if (granted.some(isHistoryReadGrant)) {
      return true;
    }
    const result = await requestPermission([HISTORY_READ_PERMISSION]);
    return result.some(isHistoryReadGrant);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[HealthConnectService] History read permission check failed: ${message}`,
      'WARNING'
    );
    return false;
  }
};

const PAGE_SIZE = 5000;
const MAX_PAGES = 100;

/**
 * Enrichment runs inside the SleepSession metric's own timeout; each optional
 * biometric read gets its own shorter limit, so a slow read cannot fail the
 * sleep sync or discard another metric's result.
 */
const SLEEP_BIOMETRICS_TIMEOUT_MS = 15_000;
/**
 * Tolerance around a sleep session when no overnight HRV, SpO2, or respiratory
 * rate record falls strictly inside [bedtime, wake_time] (e.g., trackers that
 * stamp the night's summary at midnight before a late bedtime or shortly after
 * waking). Strictly in-window readings always take priority.
 */
const SLEEP_BIOMETRICS_PADDING_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const FALLBACK_DAY_WINDOW_MS = DAY_MS;
const FALLBACK_HOUR_WINDOW_MS = 60 * 60 * 1000;

interface ReadRecordsOptions {
  timeRangeFilter: {
    operator: 'between';
    startTime: string;
    endTime: string;
  };
  pageSize: number;
  pageToken?: string;
  ascendingOrder?: boolean;
}

// Aliases of the platform-neutral ReadResult shared with iOS.
export type HealthConnectReadResult = ReadResult;

export type HealthConnectAggregateResult = ReadResult<AggregatedHealthRecord>;

const formatDateForLog = (date: Date): string => {
  const time = date.getTime();
  return Number.isFinite(time) ? date.toISOString() : String(date);
};

const getWindowError = (
  operation: string,
  startDate: Date,
  endDate: Date
): string | undefined => {
  const startMs = startDate.getTime();
  const endMs = endDate.getTime();

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return `Invalid Health Connect ${operation} window: startTime (${formatDateForLog(startDate)}) and endTime (${formatDateForLog(endDate)}) must be valid dates.`;
  }

  if (startMs >= endMs) {
    return `Invalid Health Connect ${operation} window: startTime (${formatDateForLog(startDate)}) must be before endTime (${formatDateForLog(endDate)}).`;
  }

  return undefined;
};

const buildFallbackWindows = (
  startDate: Date,
  endDate: Date,
  windowMs: number
): { start: Date; end: Date }[] => {
  const windows: { start: Date; end: Date }[] = [];
  let cursorMs = startDate.getTime();
  const endMs = endDate.getTime();

  while (cursorMs < endMs) {
    const nextMs = Math.min(cursorMs + windowMs, endMs);
    if (nextMs > cursorMs) {
      windows.push({ start: new Date(cursorMs), end: new Date(nextMs) });
    }
    cursorMs = nextMs;
  }

  return windows;
};

// Splitting a read cannot grant a missing permission. Match record access
// specifically so a restriction on older history can still yield recent data.
const isReadPermissionDenied = (error: unknown, message: string): boolean => {
  if (
    /READ_HEALTH_DATA_HISTORY|history|older than|before the permitted/i.test(
      message
    )
  )
    return false;
  return (
    (typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'PERMISSION_ERROR') ||
    /android\.permission\.health\.READ_|permission denied|permission not granted|missing (?:read )?permission|does not hold .*permission/i.test(
      message
    )
  );
};

const readHealthRecordsOnce = async (
  recordType: string,
  startDate: Date,
  endDate: Date
): Promise<
  HealthConnectReadResult & {
    failedOnFirstPage: boolean;
    stopSplitting?: boolean;
    clientUnavailable?: boolean;
  }
> => {
  const allRecords: unknown[] = [];
  let pageToken: string | undefined;
  let page = 0;
  const windowError = getWindowError(
    `read for ${recordType}`,
    startDate,
    endDate
  );
  if (windowError) {
    addLog(`[HealthConnectService] ${windowError}`, 'WARNING');
    return { records: [], error: windowError, failedOnFirstPage: true };
  }

  try {
    do {
      page++;
      const options: ReadRecordsOptions = {
        timeRangeFilter: {
          operator: 'between',
          startTime: startDate.toISOString(),
          endTime: endDate.toISOString(),
        },
        pageSize: PAGE_SIZE,
      };
      if (pageToken) {
        options.pageToken = pageToken;
      }

      const result = await readRecords(
        recordType as Parameters<typeof readRecords>[0],
        options as unknown as Parameters<typeof readRecords>[1]
      );

      const records = result.records || [];
      allRecords.push(...records);
      pageToken = result.pageToken;
    } while (pageToken && page < MAX_PAGES);

    if (page > 1) {
      addLog(
        `[HealthConnectService] Read ${allRecords.length} ${recordType} records across ${page} pages`
      );
    }
    if (pageToken && page >= MAX_PAGES) {
      const error = `Hit max page limit (${MAX_PAGES}) for ${recordType}; returning ${allRecords.length} records collected so far.`;
      addLog(`[HealthConnectService] ${error}`, 'WARNING');
      return { records: allRecords, error, failedOnFirstPage: false };
    }

    return { records: allRecords, failedOnFirstPage: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const clientUnavailable = isClientUnavailableError(error);
    addLog(
      `[HealthConnectService] Failed reading ${recordType} on page ${page}: ${message}. Returning ${allRecords.length} records collected so far.`,
      'ERROR'
    );
    return {
      records: allRecords,
      error: message,
      failedOnFirstPage: page <= 1 && allRecords.length === 0,
      stopSplitting:
        clientUnavailable ||
        isQuotaExceededError(error) ||
        isReadPermissionDenied(error, message),
      clientUnavailable,
    };
  }
};

const readHealthRecordsFallback = async (
  recordType: string,
  startDate: Date,
  endDate: Date
): Promise<HealthConnectReadResult> => {
  const records: unknown[] = [];
  const errors: string[] = [];
  const dayWindows = buildFallbackWindows(
    startDate,
    endDate,
    FALLBACK_DAY_WINDOW_MS
  );

  addLog(
    `[HealthConnectService] Retrying ${recordType} read in ${dayWindows.length} day window(s) after a page-1 failure.`,
    'WARNING'
  );

  for (const dayWindow of dayWindows) {
    const dayResult = await readHealthRecordsOnce(
      recordType,
      dayWindow.start,
      dayWindow.end
    );
    if (dayResult.stopSplitting) {
      return {
        records: [...records, ...dayResult.records],
        error: dayResult.error,
      };
    }
    if (!dayResult.error) {
      records.push(...dayResult.records);
      continue;
    }

    const durationMs = dayWindow.end.getTime() - dayWindow.start.getTime();
    if (dayResult.failedOnFirstPage && durationMs > FALLBACK_HOUR_WINDOW_MS) {
      const hourWindows = buildFallbackWindows(
        dayWindow.start,
        dayWindow.end,
        FALLBACK_HOUR_WINDOW_MS
      );
      for (const hourWindow of hourWindows) {
        const hourResult = await readHealthRecordsOnce(
          recordType,
          hourWindow.start,
          hourWindow.end
        );
        records.push(...hourResult.records);
        if (hourResult.stopSplitting)
          return { records, error: hourResult.error };
        if (hourResult.error) {
          errors.push(
            `${formatDateForLog(hourWindow.start)}-${formatDateForLog(hourWindow.end)}: ${hourResult.error}`
          );
        }
      }
      continue;
    }

    records.push(...dayResult.records);
    errors.push(
      `${formatDateForLog(dayWindow.start)}-${formatDateForLog(dayWindow.end)}: ${dayResult.error}`
    );
  }

  if (errors.length === 0) {
    addLog(
      `[HealthConnectService] Recovered ${records.length} ${recordType} records using fallback windows.`,
      'WARNING'
    );
    return { records };
  }

  const error = `Failed reading ${errors.length} fallback ${recordType} window(s); returning ${records.length} records collected. First error: ${errors[0]}`;
  addLog(`[HealthConnectService] ${error}`, 'ERROR');
  return { records, error };
};

/**
 * Client-unavailable bookkeeping for one sync run.
 *
 * The Health Connect client is created once at startup and never rebuilt, so
 * when it goes away (the app was backgrounded, the provider updated) every
 * remaining read in the run fails the same way. Reconnecting is nearly always
 * enough — but it must be attempted once per run, not once per metric, or 33
 * enabled metrics mean 33 reconnects. Mirrors the iOS locked-device counters
 * (`databaseInaccessibleCount` in healthkit/index.ts).
 */
let clientUnavailableCount = 0;
let reconnectAttemptedThisRun = false;
let inFlightReconnect: Promise<boolean> | null = null;

export function resetClientUnavailableState(): void {
  clientUnavailableCount = 0;
  reconnectAttemptedThisRun = false;
  inFlightReconnect = null;
}

export function getClientUnavailableCount(): number {
  return clientUnavailableCount;
}

/**
 * Reconnects once per run and reports whether a retry is worth attempting.
 * Concurrent callers in the same run await the in-flight attempt; a caller
 * arriving after that attempt has settled gets false (the client does not
 * become available by asking twice).
 */
const tryReconnectOnce = async (): Promise<boolean> => {
  if (inFlightReconnect) return inFlightReconnect;
  if (reconnectAttemptedThisRun) return false;
  reconnectAttemptedThisRun = true;

  addLog(
    '[HealthConnectService] Health Connect client is unavailable — reconnecting once before giving up.',
    'WARNING'
  );
  inFlightReconnect = initHealthConnect().finally(() => {
    inFlightReconnect = null;
  });
  return inFlightReconnect;
};

/** Retries a native aggregation once using the run's shared reconnect attempt. */
const withClientRecovery = async <T>(read: () => Promise<T>): Promise<T> => {
  try {
    return await read();
  } catch (error) {
    if (!isClientUnavailableError(error)) throw error;
    clientUnavailableCount++;
    if (!(await tryReconnectOnce())) throw error;
    return read();
  }
};

interface StagedWaterRun {
  token: string | null;
  configId: string | null;
  cancelled: boolean;
}
const stagedWaterRuns = new Map<number, StagedWaterRun>();
let nextWaterRunId = 1;

export const beginWaterDeletionRun = (configId?: string | null): number => {
  const runId = nextWaterRunId++;
  stagedWaterRuns.set(runId, {
    token: null,
    configId: configId ?? null,
    cancelled: false,
  });
  return runId;
};

export const cancelWaterDeletionRun = (runId?: number): void => {
  if (runId !== undefined) {
    const staged = stagedWaterRuns.get(runId);
    if (staged) {
      staged.cancelled = true;
      staged.token = null;
    }
  } else {
    for (const staged of stagedWaterRuns.values()) {
      staged.cancelled = true;
      staged.token = null;
    }
  }
};

export const commitWaterDeletionRun = async (runId?: number): Promise<void> => {
  if (runId !== undefined) {
    const staged = stagedWaterRuns.get(runId);
    if (!staged) return;
    stagedWaterRuns.delete(runId);
    if (staged.token && !staged.cancelled) {
      await saveHealthWaterSyncToken('android', staged.token, staged.configId);
    }
  } else {
    for (const [id, staged] of Array.from(stagedWaterRuns.entries())) {
      stagedWaterRuns.delete(id);
      if (staged.token && !staged.cancelled) {
        await saveHealthWaterSyncToken(
          'android',
          staged.token,
          staged.configId
        );
      }
    }
  }
};

const readHydrationDeletions = async (
  runId?: number
): Promise<Record<string, unknown>[]> => {
  const staged = runId != null ? stagedWaterRuns.get(runId) : undefined;
  try {
    const savedToken = await loadHealthWaterSyncToken(
      'android',
      staged?.configId
    );
    let currentToken = savedToken;
    let hasMore = true;
    const deletedRecords: Record<string, unknown>[] = [];

    if (!currentToken) {
      const initial = await getChanges({
        recordTypes: ['Hydration'],
      });
      if (initial.nextChangesToken && staged && !staged.cancelled) {
        staged.token = initial.nextChangesToken;
      }
      if (initial.deletionChanges) {
        for (const del of initial.deletionChanges) {
          if (del.recordId) {
            deletedRecords.push({
              deleted: true,
              source_id: del.recordId,
            });
          }
        }
      }
      return deletedRecords;
    }

    let pageToken = currentToken;
    while (hasMore) {
      const changes = await getChanges({
        changesToken: pageToken,
        recordTypes: ['Hydration'],
      });
      if (changes.changesTokenExpired) {
        const fresh = await getChanges({
          recordTypes: ['Hydration'],
        });
        if (fresh.nextChangesToken && staged && !staged.cancelled) {
          staged.token = fresh.nextChangesToken;
        }
        return [];
      }
      if (changes.deletionChanges) {
        for (const del of changes.deletionChanges) {
          if (del.recordId) {
            deletedRecords.push({
              deleted: true,
              source_id: del.recordId,
            });
          }
        }
      }
      if (changes.nextChangesToken) {
        pageToken = changes.nextChangesToken;
      }
      hasMore = changes.hasMore && !!changes.nextChangesToken;
    }
    // Only stage the new token once pagination completes without throwing and run is not cancelled
    if (staged && !staged.cancelled) {
      staged.token = pageToken;
    }
    return deletedRecords;
  } catch (error) {
    addLog(
      `[HealthConnectService] Failed reading changes for Hydration: ${(error as Error).message}`,
      'WARNING'
    );
    if (staged) {
      staged.token = null;
    }
    return [];
  }
};

export const readHealthRecordsDetailed = async (
  recordType: string,
  startDate: Date,
  endDate: Date,
  _telemetry?: TelemetryRunContext,
  runId?: number
): Promise<HealthConnectReadResult> => {
  if (recordType === 'Hydration') {
    // Establish deletion baseline/changes query BEFORE reading sample window
    // so any sample deleted during or after the window read is detected on the next sync
    const deletions = await readHydrationDeletions(runId);
    const result = await readHealthRecordsDetailedInner(
      recordType,
      startDate,
      endDate
    );
    if (deletions.length > 0) {
      return {
        records: [...result.records, ...deletions],
        error: result.error,
      };
    }
    return result;
  }
  return readHealthRecordsDetailedInner(recordType, startDate, endDate);
};

const readHealthRecordsDetailedInner = async (
  recordType: string,
  startDate: Date,
  endDate: Date
): Promise<HealthConnectReadResult> => {
  let result = await readHealthRecordsOnce(recordType, startDate, endDate);

  // A dead client is recoverable far more often than not, and the previous
  // behaviour (splitting the window and failing once per day) recovered
  // nothing. Reconnect and read again before treating it as fatal (#2191).
  if (result.clientUnavailable) {
    clientUnavailableCount++;
    if (await tryReconnectOnce()) {
      result = await readHealthRecordsOnce(recordType, startDate, endDate);
      if (!result.clientUnavailable) {
        addLog(
          `[HealthConnectService] Reconnected to Health Connect; ${recordType} read resumed.`,
          'INFO'
        );
      }
    }
  }

  // A smaller range cannot fix a missing grant, exhausted quota or dead
  // client. Surface the error so the sync cursor stays put, even if we
  // encountered it partway through a fallback read.
  if (!result.error || !result.failedOnFirstPage || result.stopSplitting) {
    return { records: result.records, error: result.error };
  }

  const windowMs = endDate.getTime() - startDate.getTime();
  if (!Number.isFinite(windowMs) || windowMs <= FALLBACK_HOUR_WINDOW_MS) {
    return { records: result.records, error: result.error };
  }

  return readHealthRecordsFallback(recordType, startDate, endDate);
};

export const readHealthRecords = async (
  recordType: string,
  startDate: Date,
  endDate: Date
): Promise<unknown[]> => {
  const result = await readHealthRecordsDetailed(
    recordType,
    startDate,
    endDate
  );
  return result.records;
};

// Probes read from the 1970 epoch: backdated manual entries and third-party
// imports can predate any "reasonable" floor, and the wider window costs nothing.
const PROBE_EPOCH_ISO = '1970-01-01T00:00:00.000Z';

/**
 * Earliest stored record of a type across all history, via a single ascending
 * pageSize-1 read. Interval records carry startTime, instantaneous ones (Weight,
 * Height, ...) carry time. No data = { records: [] }; failures = { records: [],
 * error } (quota errors stay string-detectable via isQuotaExceededError).
 */
export const readEarliestRecordDetailed = async (
  recordType: string
): Promise<ReadResult<{ startTime: string }>> => {
  try {
    const result = await readRecords(
      recordType as Parameters<typeof readRecords>[0],
      {
        timeRangeFilter: {
          operator: 'between',
          startTime: PROBE_EPOCH_ISO,
          endTime: new Date().toISOString(),
        },
        pageSize: 1,
        ascendingOrder: true,
      } as unknown as Parameters<typeof readRecords>[1]
    );
    const record = (
      result.records as { startTime?: string; time?: string }[]
    )[0];
    const startTime = record?.startTime ?? record?.time;
    return startTime ? { records: [{ startTime }] } : { records: [] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[HealthConnectService] Earliest-record probe for ${recordType} failed: ${message}`,
      'ERROR'
    );
    return { records: [], error: message };
  }
};

/**
 * Aggregates a cumulative metric by local day for [startDate, endDate].
 * HC's native aggregation handles cross-origin dedup using the user's source
 * priority list — matching what HC's own UI displays — so callers do not
 * need to deduplicate records themselves (issue #1279). Native call counts
 * stay bounded regardless of window length (per-day native calls previously
 * blew HC's API quota).
 *
 * Day attribution follows the zone offsets stored on the records, matching
 * how HC's own UI assigns records to days (issue #1712):
 *
 * - When the records' offsets match the device zone (the stationary case,
 *   including across DST — device zone rules cover it), a single
 *   aggregateGroupByPeriod call buckets by device-local days.
 * - When they diverge (the user changed timezone), day windows are rebuilt
 *   as fixed 24h instant ranges anchored at the *records'* midnights and
 *   aggregated with aggregateGroupByDuration — one call per offset segment,
 *   at most two segments. Without this, HC re-bins up to a week of pre-move
 *   records across the new zone's midnights and day totals drift by
 *   whatever crossed midnight.
 *
 * The server treats `date`-only payloads as authoritative for day
 * attribution (see resolveHealthEntryDate's basisIsDayOnly short-circuit in
 * measurementService.ts); `record_utc_offset_minutes` carries the offset
 * used for each day's attribution.
 */
export type CumulativeMetricRecordType =
  | 'Steps'
  | 'Distance'
  | 'ActiveCaloriesBurned'
  | 'TotalCaloriesBurned'
  | 'BasalMetabolicRate'
  | 'FloorsClimbed';

export interface CumulativeMetricSpec {
  recordType: CumulativeMetricRecordType;
  previewGrants?: ReadonlySet<string>;
  /** Pulls the scalar total out of HC's aggregateRecord result envelope. */
  extractValue: (result: unknown) => number;
  /** Value emitted as AggregatedHealthRecord.type. */
  outputType: string;
  /** Round to integer (true for kcal / meters). Steps + floors are already integral. */
  round?: boolean;
}

const formatLocalDay = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/**
 * Calendar day (YYYY-MM-DD) of an instant at the record's own UTC offset, the
 * way the server dates a record from its stored offset. Without an offset it
 * falls back to the device day.
 */
const dayAtRecordOffset = (
  time: string,
  offset: HCZoneOffset | undefined
): string => {
  const totalSeconds = offset?.totalSeconds;
  const ms = Date.parse(time);
  if (typeof totalSeconds !== 'number' || !Number.isFinite(ms)) {
    return toLocalDateString(time);
  }
  const shifted = new Date(ms + totalSeconds * 1000);
  const y = String(shifted.getUTCFullYear()).padStart(4, '0');
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

// Canonical implementation lives with the other sync window helpers; re-exported
// here because HC's aggregateGroupByPeriod anchors DAYS buckets at the supplied
// start, so callers of this module align cumulative query starts with it.
export { alignToLocalDayStart } from '../../utils/syncUtils';

type EdgeProbeResult =
  | { outcome: 'record'; instantMs: number; offsetMinutes?: number }
  | { outcome: 'empty' }
  | { outcome: 'error' };

/**
 * Reads the first (ascending) or last (descending) record in the range and
 * returns its start instant plus the zone offset stored on it, pairing the
 * offset with the matching timestamp (start with start, end with end) so a
 * record spanning a DST shift can't mix an end offset with a start instant.
 */
const readEdgeRecord = async (
  recordType: CumulativeMetricRecordType,
  startDate: Date,
  endDate: Date,
  ascending: boolean
): Promise<EdgeProbeResult> => {
  try {
    if (getWindowError(`offset probe for ${recordType}`, startDate, endDate)) {
      return { outcome: 'error' };
    }
    const result = await readRecords(
      recordType as Parameters<typeof readRecords>[0],
      {
        timeRangeFilter: {
          operator: 'between',
          startTime: startDate.toISOString(),
          endTime: endDate.toISOString(),
        },
        pageSize: 1,
        ascendingOrder: ascending,
      } as unknown as Parameters<typeof readRecords>[1]
    );
    type EdgeRecord = {
      startTime?: string;
      endTime?: string;
      startZoneOffset?: HCZoneOffset;
      endZoneOffset?: HCZoneOffset;
    };
    const record = (result.records as EdgeRecord[])[0];
    if (!record) {
      return { outcome: 'empty' };
    }
    const startMs = record.startTime
      ? new Date(record.startTime).getTime()
      : NaN;
    const endMs = record.endTime ? new Date(record.endTime).getTime() : NaN;
    if (
      record.startZoneOffset?.totalSeconds != null &&
      Number.isFinite(startMs)
    ) {
      return {
        outcome: 'record',
        instantMs: startMs,
        offsetMinutes: Math.round(record.startZoneOffset.totalSeconds / 60),
      };
    }
    if (record.endZoneOffset?.totalSeconds != null && Number.isFinite(endMs)) {
      return {
        outcome: 'record',
        instantMs: endMs,
        offsetMinutes: Math.round(record.endZoneOffset.totalSeconds / 60),
      };
    }
    const instantMs = Number.isFinite(startMs) ? startMs : endMs;
    if (!Number.isFinite(instantMs)) {
      return { outcome: 'error' };
    }
    return { outcome: 'record', instantMs };
  } catch {
    return { outcome: 'error' };
  }
};

/** UTC offset minutes the device zone applies at the given instant. */
const deviceOffsetMinutesAt = (instantMs: number): number =>
  -new Date(instantMs).getTimezoneOffset();

/** Device-local wall-clock fields, used for fixed-offset instant arithmetic. */
interface WallClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
}

const wallClockParts = (date: Date): WallClockParts => ({
  year: date.getFullYear(),
  month: date.getMonth(),
  day: date.getDate(),
  hour: date.getHours(),
  minute: date.getMinutes(),
  second: date.getSeconds(),
  ms: date.getMilliseconds(),
});

/**
 * Epoch ms of the wall clock shifted by dayShift days and interpreted at a
 * fixed UTC offset — "midnight of day k in the records' zone" when the parts
 * are a midnight.
 */
const instantAtOffset = (
  parts: WallClockParts,
  dayShift: number,
  offsetMinutes: number
): number =>
  Date.UTC(
    parts.year,
    parts.month,
    parts.day + dayShift,
    parts.hour,
    parts.minute,
    parts.second,
    parts.ms
  ) -
  offsetMinutes * 60_000;

/** YYYY-MM-DD label of the wall clock shifted by dayShift days. */
const dayLabelAt = (parts: WallClockParts, dayShift: number): string => {
  const shifted = new Date(
    Date.UTC(parts.year, parts.month, parts.day + dayShift)
  );
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/** Index of the last included calendar day relative to the parts' day (day 0). */
const dayIndexSpan = (parts: WallClockParts, endDate: Date): number => {
  // Health Connect time ranges are end-exclusive. Looking one millisecond back
  // keeps an end already at midnight from opening a bucket for the next day.
  const end = wallClockParts(new Date(endDate.getTime() - 1));
  return Math.round(
    (Date.UTC(end.year, end.month, end.day) -
      Date.UTC(parts.year, parts.month, parts.day)) /
      DAY_MS
  );
};

/**
 * One fixed-offset stretch of the window. Buckets are fixed 24h instant
 * ranges from startMs; a bucket landing past lastDayIndex is either folded
 * into it (the extended evening of the day before a westward switch) or
 * dropped (records the source stamped into a local day beyond the window —
 * the next sync's window covers that day).
 */
interface AggregationSegment {
  startMs: number;
  endMs: number;
  firstDayIndex: number;
  lastDayIndex: number;
  offsetMinutes: number;
  overflow: 'fold' | 'drop';
}

/**
 * Binary-searches the first day index (1..lastDayIndex + 1) whose midnight
 * boundary belongs to the post-transition offset. Assumes offsets form a
 * single step from off0 to off1 over the window; returns undefined as soon
 * as a probe contradicts that (third offset, probe failure) so the caller
 * can fall back to device-zone bucketing instead of guessing.
 */
const findSwitchDayIndex = async (
  recordType: CumulativeMetricRecordType,
  parts: WallClockParts,
  lastDayIndex: number,
  off0: number,
  off1: number,
  endDate: Date
): Promise<number | undefined> => {
  let lo = 1;
  let hi = lastDayIndex + 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const probeStart = Math.min(
      instantAtOffset(parts, mid, off0),
      instantAtOffset(parts, mid, off1)
    );
    const probe = await readEdgeRecord(
      recordType,
      new Date(probeStart),
      endDate,
      true
    );
    if (probe.outcome === 'empty') {
      // No records at or after this midnight; its boundary offset is moot.
      hi = mid;
      continue;
    }
    if (probe.outcome === 'error' || probe.offsetMinutes == null) {
      return undefined;
    }
    if (probe.offsetMinutes === off0) {
      lo = mid + 1;
    } else if (probe.offsetMinutes === off1) {
      hi = mid;
    } else {
      return undefined;
    }
  }
  return lo;
};

/**
 * Plans the offset-anchored segments for a window whose records were stamped
 * in a zone other than the device's. Returns undefined whenever the data
 * doesn't look like a clean timezone change — callers then keep device-zone
 * bucketing, which is the pre-#1712 behavior.
 */
const buildOffsetSegments = async (
  recordType: CumulativeMetricRecordType,
  startDate: Date,
  endDate: Date,
  firstOffsetMinutes: number
): Promise<AggregationSegment[] | undefined> => {
  const lastProbe = await readEdgeRecord(recordType, startDate, endDate, false);
  if (lastProbe.outcome !== 'record' || lastProbe.offsetMinutes == null) {
    return undefined;
  }
  const off0 = firstOffsetMinutes;
  const off1 = lastProbe.offsetMinutes;
  const parts = wallClockParts(startDate);
  const lastDayIndex = dayIndexSpan(parts, endDate);
  const endMs = endDate.getTime();
  const anchor = instantAtOffset(parts, 0, off0);
  const wholeWindow: AggregationSegment = {
    startMs: anchor,
    endMs,
    firstDayIndex: 0,
    lastDayIndex,
    offsetMinutes: off0,
    overflow: 'drop',
  };

  if (off0 === off1) {
    return [wholeWindow];
  }
  // A mid-window offset change is only trustworthy as travel when the window
  // ends in the device's current zone; otherwise it's likely one source
  // stamping bogus offsets (e.g. a UTC-stamping exporter) and re-bucketing
  // would scramble a stationary user's days.
  if (off1 !== deviceOffsetMinutesAt(lastProbe.instantMs)) {
    return undefined;
  }
  // An offset jump of a day or more (dateline hop) degenerates the day-window
  // math in both directions — eastward the segments invert, westward whole
  // misattributed buckets would fold into the pre-switch day.
  if (Math.abs(off1 - off0) * 60_000 >= DAY_MS) {
    return undefined;
  }
  const switchDay = await findSwitchDayIndex(
    recordType,
    parts,
    lastDayIndex,
    off0,
    off1,
    endDate
  );
  if (switchDay == null) {
    return undefined;
  }
  const boundary = instantAtOffset(parts, switchDay, off1);
  if (boundary >= endMs) {
    // Transition after the window's last midnight: every boundary is still
    // the old zone's.
    return [wholeWindow];
  }
  return [
    {
      startMs: anchor,
      endMs: boundary,
      firstDayIndex: 0,
      lastDayIndex: switchDay - 1,
      offsetMinutes: off0,
      overflow: 'fold',
    },
    {
      startMs: boundary,
      endMs,
      firstDayIndex: switchDay,
      lastDayIndex,
      offsetMinutes: off1,
      overflow: 'drop',
    },
  ];
};

// Daily totals exercise write-back also writes into (#1750). Health Connect
// derives total calories from active energy, so it is filtered too.
const EXERCISE_WRITTEN_DAILY_TYPES: ReadonlySet<string> = new Set([
  'ActiveCaloriesBurned',
  'TotalCaloriesBurned',
  'Distance',
]);

/**
 * Runs a daily aggregate, and when this app's own written workouts
 * contributed to it, runs it again limited to the other apps that did, so a
 * workout logged in Sparky is not read back as device activity and counted
 * twice. Only once something was written, so nobody who never turned exercise
 * write-back on sees a changed query. Health Connect has no "exclude" filter,
 * hence the second pass with the remaining origins.
 *
 * An aggregate's `dataOrigins` lists only the apps that contributed after
 * priority deduplication, so an app whose overlapping data lost to Sparky's is
 * missing from it. Those apps can only hide inside the windows of Sparky's own
 * records, so the records there are read to find them.
 */
const aggregateWithoutOwnWrites = async <B extends { result: unknown }>(
  spec: CumulativeMetricSpec,
  range: { startTime: string; endTime: string },
  run: (dataOriginFilter?: string[]) => Promise<B[]>
): Promise<B[]> => {
  const { recordType } = spec;
  const buckets = await run();
  if (!EXERCISE_WRITTEN_DAILY_TYPES.has(recordType)) return buckets;
  const own = getOwnPackageName();
  if (!own) return buckets;
  if (
    (await loadHealthPreference<boolean>(EXERCISE_FILTER_OWN_PREF)) !== true
  ) {
    return buckets;
  }
  const origins = new Set<string>();
  for (const bucket of buckets) {
    const list = (bucket.result as { dataOrigins?: unknown } | null)
      ?.dataOrigins;
    if (Array.isArray(list)) {
      for (const origin of list) {
        if (typeof origin === 'string') origins.add(origin);
      }
    }
  }
  if (!origins.has(own)) return buckets;
  for (const origin of await originsUnderOwnWrites(spec, range, own)) {
    origins.add(origin);
  }
  origins.delete(own);
  if (origins.size === 0) return [];
  return run([...origins]);
};

// Sparky writes active energy, not total; Health Connect derives the total
// from it, so the windows of a total come from the active records.
const OWN_WRITTEN_TYPE: Readonly<Record<string, string>> = {
  TotalCaloriesBurned: 'ActiveCaloriesBurned',
};
const ORIGIN_DISCOVERY_PAGE_LIMIT = 5;

type OriginRecord = {
  startTime?: string;
  endTime?: string;
  metadata?: { dataOrigin?: string };
};

const readAllPages = async (
  recordType: string,
  options: {
    timeRangeFilter: {
      operator: 'between';
      startTime: string;
      endTime: string;
    };
    dataOriginFilter?: string[];
  }
): Promise<OriginRecord[]> => {
  const records: OriginRecord[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < ORIGIN_DISCOVERY_PAGE_LIMIT; page++) {
    const result = await withClientRecovery(() =>
      readRecords(
        recordType as Parameters<typeof readRecords>[0],
        {
          ...options,
          ...(pageToken ? { pageToken } : {}),
        } as unknown as Parameters<typeof readRecords>[1]
      )
    );
    records.push(...(result.records as OriginRecord[]));
    pageToken = (result as { pageToken?: string }).pageToken || undefined;
    if (!pageToken) return records;
  }
  // A partial origin list would undercount the day, so it fails like a read.
  throw new Error(
    `${recordType} origin discovery exceeded ${ORIGIN_DISCOVERY_PAGE_LIMIT} pages`
  );
};

/**
 * The apps with records of `recordType` overlapping this app's own written
 * records in the range. A failed or truncated read throws, so the aggregate
 * fails and the sync retries, instead of reporting a day without them.
 */
const originsUnderOwnWrites = async (
  { recordType, previewGrants }: CumulativeMetricSpec,
  range: { startTime: string; endTime: string },
  own: string
): Promise<Set<string>> => {
  const found = new Set<string>();
  const writtenType = OWN_WRITTEN_TYPE[recordType] ?? recordType;
  // Sparky writes active calories, but the preview may only be allowed to
  // read totals. Look for hidden sources over the whole permitted range
  // when we cannot narrow it to our own workout windows.
  const windows =
    previewGrants && !previewGrants.has(writtenType)
      ? [range]
      : await readAllPages(writtenType, {
          timeRangeFilter: { operator: 'between', ...range },
          dataOriginFilter: [own],
        });
  for (const record of windows) {
    if (!record.startTime || !record.endTime) continue;
    const others = await readAllPages(recordType, {
      timeRangeFilter: {
        operator: 'between',
        startTime: record.startTime,
        endTime: record.endTime,
      },
    });
    for (const other of others) {
      const origin = other.metadata?.dataOrigin;
      if (typeof origin === 'string' && origin !== own) found.add(origin);
    }
  }
  return found;
};

/**
 * Today's stationary path: one aggregateGroupByPeriod call bucketing by
 * device-local calendar days.
 */
const aggregateByDeviceZone = async (
  spec: CumulativeMetricSpec,
  startDate: Date,
  endDate: Date,
  rangeOffsetMinutes: number | undefined
): Promise<HealthConnectAggregateResult> => {
  type PeriodBucket = { result: unknown; startTime: string; endTime: string };
  let buckets: PeriodBucket[];
  try {
    buckets = await aggregateWithoutOwnWrites(
      spec,
      { startTime: startDate.toISOString(), endTime: endDate.toISOString() },
      async (dataOriginFilter) =>
        (await withClientRecovery(() =>
          aggregateGroupByPeriod({
            recordType: spec.recordType as Parameters<
              typeof aggregateGroupByPeriod
            >[0]['recordType'],
            timeRangeFilter: {
              operator: 'between',
              startTime: startDate.toISOString(),
              endTime: endDate.toISOString(),
            },
            timeRangeSlicer: { period: 'DAYS', length: 1 },
            ...(dataOriginFilter ? { dataOriginFilter } : {}),
          })
        )) as unknown as PeriodBucket[]
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[HealthConnectService] aggregateGroupByPeriod(${spec.recordType}) failed: ${message}`,
      'ERROR'
    );
    return { records: [], error: message };
  }

  const results: AggregatedHealthRecord[] = [];
  for (const bucket of buckets) {
    const value = spec.extractValue(bucket.result);
    if (!Number.isFinite(value) || value <= 0) continue;

    const rec: AggregatedHealthRecord = {
      date: formatLocalDay(new Date(bucket.startTime)),
      value: spec.round ? Math.round(value) : value,
      type: spec.outputType,
    };
    if (rangeOffsetMinutes != null) {
      rec.record_utc_offset_minutes = rangeOffsetMinutes;
    }
    results.push(rec);
  }

  addLog(
    `[HealthConnectService] ${spec.recordType} aggregation: ${results.length} days`,
    'DEBUG'
  );
  return { records: results };
};

/**
 * Offset-anchored path: fixed 24h buckets per segment via
 * aggregateGroupByDuration, so day boundaries sit at the records' own
 * midnights instead of the device zone's. Native dedup applies within each
 * call exactly as in the device-zone path.
 */
const aggregateByRecordOffsets = async (
  spec: CumulativeMetricSpec,
  startDate: Date,
  segments: AggregationSegment[]
): Promise<HealthConnectAggregateResult> => {
  const parts = wallClockParts(startDate);
  const days = new Map<number, { value: number; offsetMinutes: number }>();

  for (const segment of segments) {
    type DurationBucket = {
      result: unknown;
      startTime: string;
      endTime: string;
    };
    let buckets: DurationBucket[];
    try {
      buckets = await aggregateWithoutOwnWrites(
        spec,
        {
          startTime: new Date(segment.startMs).toISOString(),
          endTime: new Date(segment.endMs).toISOString(),
        },
        async (dataOriginFilter) =>
          (await withClientRecovery(() =>
            aggregateGroupByDuration({
              recordType: spec.recordType as Parameters<
                typeof aggregateGroupByDuration
              >[0]['recordType'],
              timeRangeFilter: {
                operator: 'between',
                startTime: new Date(segment.startMs).toISOString(),
                endTime: new Date(segment.endMs).toISOString(),
              },
              timeRangeSlicer: { duration: 'DAYS', length: 1 },
              ...(dataOriginFilter ? { dataOriginFilter } : {}),
            })
          )) as unknown as DurationBucket[]
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addLog(
        `[HealthConnectService] aggregateGroupByDuration(${spec.recordType}) failed: ${message}`,
        'ERROR'
      );
      return { records: [], error: message };
    }

    for (const bucket of buckets) {
      const value = spec.extractValue(bucket.result);
      if (!Number.isFinite(value) || value <= 0) continue;

      const bucketIndex = Math.round(
        (new Date(bucket.startTime).getTime() - segment.startMs) / DAY_MS
      );
      const dayIndex = segment.firstDayIndex + bucketIndex;
      if (dayIndex > segment.lastDayIndex && segment.overflow === 'drop')
        continue;

      const boundedIndex = Math.min(dayIndex, segment.lastDayIndex);
      const existing = days.get(boundedIndex);
      days.set(boundedIndex, {
        value: (existing?.value ?? 0) + value,
        offsetMinutes: existing?.offsetMinutes ?? segment.offsetMinutes,
      });
    }
  }

  const results: AggregatedHealthRecord[] = [...days.entries()]
    .sort(([a], [b]) => a - b)
    .map(([dayIndex, day]) => ({
      date: dayLabelAt(parts, dayIndex),
      value: spec.round ? Math.round(day.value) : day.value,
      type: spec.outputType,
      record_utc_offset_minutes: day.offsetMinutes,
    }));

  addLog(
    `[HealthConnectService] ${spec.recordType} aggregation: ${results.length} days across ${segments.length} offset segment(s)`,
    'DEBUG'
  );
  return { records: results };
};

// HC anchors DAYS buckets at the supplied startTime, so callers emitting
// date-only rows must pass a calendar-day boundary (see alignToLocalDayStart).
export const aggregateCumulativeMetricByDayDetailed = async (
  spec: CumulativeMetricSpec,
  startDate: Date,
  endDate: Date
): Promise<HealthConnectAggregateResult> => {
  try {
    const rangeError = getWindowError(
      `aggregate for ${spec.recordType}`,
      startDate,
      endDate
    );
    if (rangeError) {
      addLog(`[HealthConnectService] ${rangeError}`, 'WARNING');
      return { records: [], error: rangeError };
    }

    // HC prorates interval records to the requested overlap. Some providers expose
    // a daily total as a midnight-to-midnight record, so querying only through
    // "now" returns a partial value. An existing midnight remains unchanged.
    const queryEndDate = ceilToLocalDayStart(endDate);

    const firstProbe = await readEdgeRecord(
      spec.recordType,
      startDate,
      queryEndDate,
      true
    );
    if (firstProbe.outcome === 'empty') {
      addLog(
        `[HealthConnectService] ${spec.recordType} aggregation: no records in range`,
        'DEBUG'
      );
      return { records: [] };
    }

    if (
      firstProbe.outcome === 'record' &&
      firstProbe.offsetMinutes != null &&
      firstProbe.offsetMinutes !== deviceOffsetMinutesAt(firstProbe.instantMs)
    ) {
      const segments = await buildOffsetSegments(
        spec.recordType,
        startDate,
        queryEndDate,
        firstProbe.offsetMinutes
      );
      if (segments) {
        return await aggregateByRecordOffsets(spec, startDate, segments);
      }
      addLog(
        `[HealthConnectService] ${spec.recordType}: record offsets diverge from the device zone but don't form a clean transition; using device-zone buckets`,
        'WARNING'
      );
    }

    const rangeOffsetMinutes =
      firstProbe.outcome === 'record' ? firstProbe.offsetMinutes : undefined;
    return await aggregateByDeviceZone(
      spec,
      startDate,
      queryEndDate,
      rangeOffsetMinutes
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[HealthConnectService] Error aggregating ${spec.recordType}: ${message}`,
      'ERROR'
    );
    return { records: [], error: message };
  }
};

export const getAggregatedStepsByDateDetailed = (
  startDate: Date,
  endDate: Date
): Promise<HealthConnectAggregateResult> =>
  aggregateCumulativeMetricByDayDetailed(
    {
      recordType: 'Steps',
      outputType: 'step',
      extractValue: (r) => (r as { COUNT_TOTAL?: number }).COUNT_TOTAL ?? 0,
    },
    startDate,
    endDate
  );

export const getAggregatedStepsByDate = (
  startDate: Date,
  endDate: Date
): Promise<AggregatedHealthRecord[]> =>
  getAggregatedStepsByDateDetailed(startDate, endDate).then(
    (result) => result.records
  );

/** Steps of one minute that starts at `t` (ISO instant). */
export interface MinuteSteps {
  t: string;
  steps: number;
}

/** One aggregate call covers at most a day, so a call holds at most 1,440 buckets. */
const STEPS_PER_MINUTE_CHUNK_MS = 24 * 60 * 60 * 1000;

/**
 * Steps per minute over [startDate, endDate), from Health Connect's own
 * aggregation in one-minute slices, a day per call. The aggregate applies the
 * same source priority as the Health Connect app, so a phone and a watch
 * walking together are counted once. Minutes with no steps are left out.
 *
 * A failed day stops the read and comes back as `{ records, error }`, so the
 * caller does not send a window with a hole in it.
 */
export const getStepsPerMinuteDetailed = async (
  startDate: Date,
  endDate: Date
): Promise<{ records: MinuteSteps[]; error?: string }> => {
  type MinuteBucket = { result: unknown; startTime: string };
  const end = Math.min(endDate.getTime(), Date.now());
  const records: MinuteSteps[] = [];
  for (
    let from = startDate.getTime();
    from < end;
    from += STEPS_PER_MINUTE_CHUNK_MS
  ) {
    const to = Math.min(from + STEPS_PER_MINUTE_CHUNK_MS, end);
    try {
      const buckets = (await withClientRecovery(() =>
        aggregateGroupByDuration({
          recordType: 'Steps',
          timeRangeFilter: {
            operator: 'between',
            startTime: new Date(from).toISOString(),
            endTime: new Date(to).toISOString(),
          },
          timeRangeSlicer: { duration: 'MINUTES', length: 1 },
        })
      )) as unknown as MinuteBucket[];
      for (const bucket of buckets) {
        const steps =
          (bucket.result as { COUNT_TOTAL?: number } | null)?.COUNT_TOTAL ?? 0;
        const ms = Date.parse(bucket.startTime);
        if (!Number.isFinite(ms) || !(steps > 0)) continue;
        records.push({
          t: new Date(ms).toISOString(),
          steps: Math.round(steps),
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addLog(
        `[HealthConnectService] Steps per minute aggregation failed: ${message}`,
        'WARNING'
      );
      return { records, error: message };
    }
  }
  return { records };
};

const getNativeActiveCaloriesByDateDetailed = (
  startDate: Date,
  endDate: Date
): Promise<HealthConnectAggregateResult> =>
  aggregateCumulativeMetricByDayDetailed(
    {
      recordType: 'ActiveCaloriesBurned',
      outputType: 'active_calories',
      extractValue: (r) =>
        (r as { ACTIVE_CALORIES_TOTAL?: { inKilocalories?: number } })
          .ACTIVE_CALORIES_TOTAL?.inKilocalories ?? 0,
      round: true,
    },
    startDate,
    endDate
  );

const getAggregatedBasalCaloriesByDateDetailed = (
  startDate: Date,
  endDate: Date
): Promise<HealthConnectAggregateResult> =>
  aggregateCumulativeMetricByDayDetailed(
    {
      recordType: 'BasalMetabolicRate',
      outputType: 'basal_calories',
      extractValue: (r) =>
        (r as { BASAL_CALORIES_TOTAL?: { inKilocalories?: number } })
          .BASAL_CALORIES_TOTAL?.inKilocalories ?? 0,
      round: true,
    },
    startDate,
    endDate
  );

/** Prefer reported active energy per day; derive total minus basal only for missing days. */
export const getAggregatedActiveCaloriesByDateDetailed = async (
  startDate: Date,
  endDate: Date,
  previewGrants?: ReadonlySet<string>
): Promise<HealthConnectAggregateResult> => {
  // Sync omits grants and still needs native failures to hold its cursor.
  const active: Promise<HealthConnectAggregateResult> =
    previewGrants && !previewGrants.has('ActiveCaloriesBurned')
      ? Promise.resolve({ records: [] })
      : getNativeActiveCaloriesByDateDetailed(startDate, endDate);
  if (previewGrants && !canDeriveActiveCalories(previewGrants)) return active;

  const [activeResult, totalResult] = await Promise.all([
    active,
    getAggregatedTotalCaloriesByDateDetailed(startDate, endDate, previewGrants),
  ]);

  const activeDates = new Set(
    activeResult.records.map((record) => record.date)
  );
  const fallbackTotals = totalResult.records.filter(
    (record) => !activeDates.has(record.date)
  );
  let derivedRecords: AggregatedHealthRecord[] = [];
  let basalError: string | undefined;
  if (fallbackTotals.length > 0) {
    const basalResult = await getAggregatedBasalCaloriesByDateDetailed(
      startDate,
      endDate
    );
    basalError = basalResult.error;
    const basalByDate = new Map(
      basalResult.records.map((record) => [record.date, record.value])
    );
    derivedRecords = fallbackTotals.flatMap((totalRecord) => {
      const basal = basalByDate.get(totalRecord.date);
      if (basal == null) return [];
      const derived = deriveActiveCalories(totalRecord.value, basal);
      if (derived == null) return [];
      return [
        {
          ...totalRecord,
          value: Math.round(derived),
          type: 'active_calories',
        },
      ];
    });
  }

  if (derivedRecords.length > 0) {
    addLog(
      '[HealthConnectService] Derived missing active-calorie days from total minus basal calories',
      'DEBUG'
    );
  }
  const expectedDayCount = Math.max(
    0,
    dayIndexSpan(wallClockParts(startDate), endDate) + 1
  );
  const activeDayCount = new Set(
    activeResult.records.map((record) => record.date)
  ).size;
  const activeCoversFullRange = activeDayCount >= expectedDayCount;
  const fallbackDependedOnTotal =
    !activeCoversFullRange || fallbackTotals.length > 0;
  const totalError = fallbackDependedOnTotal ? totalResult.error : undefined;
  const error = activeResult.error ?? totalError ?? basalError;
  const records = [...activeResult.records, ...derivedRecords].sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  return { records, ...(error ? { error } : {}) };
};

export const getAggregatedActiveCaloriesByDate = async (
  startDate: Date,
  endDate: Date,
  readable?: ReadonlySet<string>
): Promise<AggregatedHealthRecord[]> => {
  return (
    await getAggregatedActiveCaloriesByDateDetailed(
      startDate,
      endDate,
      readable
    )
  ).records;
};

export const getAggregatedTotalCaloriesByDateDetailed = (
  startDate: Date,
  endDate: Date,
  previewGrants?: ReadonlySet<string>
): Promise<HealthConnectAggregateResult> =>
  aggregateCumulativeMetricByDayDetailed(
    {
      recordType: 'TotalCaloriesBurned',
      previewGrants,
      outputType: 'total_calories',
      extractValue: (r) =>
        (r as { ENERGY_TOTAL?: { inKilocalories?: number } }).ENERGY_TOTAL
          ?.inKilocalories ?? 0,
      round: true,
    },
    startDate,
    endDate
  );

export const getAggregatedTotalCaloriesByDate = (
  startDate: Date,
  endDate: Date,
  readable?: ReadonlySet<string>
): Promise<AggregatedHealthRecord[]> =>
  getAggregatedTotalCaloriesByDateDetailed(startDate, endDate, readable).then(
    (result) => result.records
  );

export const getAggregatedDistanceByDateDetailed = (
  startDate: Date,
  endDate: Date
): Promise<HealthConnectAggregateResult> =>
  aggregateCumulativeMetricByDayDetailed(
    {
      recordType: 'Distance',
      outputType: 'distance',
      extractValue: (r) =>
        (r as { DISTANCE?: { inMeters?: number } }).DISTANCE?.inMeters ?? 0,
      round: true,
    },
    startDate,
    endDate
  );

export const getAggregatedDistanceByDate = (
  startDate: Date,
  endDate: Date
): Promise<AggregatedHealthRecord[]> =>
  getAggregatedDistanceByDateDetailed(startDate, endDate).then(
    (result) => result.records
  );

export const getAggregatedFloorsClimbedByDateDetailed = (
  startDate: Date,
  endDate: Date
): Promise<HealthConnectAggregateResult> =>
  aggregateCumulativeMetricByDayDetailed(
    {
      recordType: 'FloorsClimbed',
      outputType: 'floors_climbed',
      extractValue: (r) =>
        (r as { FLOORS_CLIMBED_TOTAL?: number }).FLOORS_CLIMBED_TOTAL ?? 0,
    },
    startDate,
    endDate
  );

export const getAggregatedFloorsClimbedByDate = (
  startDate: Date,
  endDate: Date
): Promise<AggregatedHealthRecord[]> =>
  getAggregatedFloorsClimbedByDateDetailed(startDate, endDate).then(
    (result) => result.records
  );

// Distance plausibility floor: drop tiny distance aggregates on long sessions —
// Health Sync writes a few dozen meters of passive step-distance over the
// session window for stationary or indoor workouts (issue #1296).
const MIN_DURATION_FOR_DISTANCE_CHECK_MS = 10 * 60 * 1000;
const MIN_DISTANCE_FOR_LONG_SESSION_M = 100;

// Calorie selection thresholds — see selectSessionCalories.
// Citing #593 (Garmin Total includes BMR → prefer Active) and #1296
// (Health Sync Active is passive contamination → prefer Total).
// Known data points: 0.8% (HealthSync bike), 16% (HealthSync walk),
// 87% (Garmin ride), and a HealthSync bike where Active was absent.
const CALORIE_ACTIVE_RATIO_MIN = 0.5;
const CALORIE_BMR_KCAL_PER_MIN_CAP = 2;

const isPositiveCalories = (value: number | undefined): value is number =>
  value != null && value > 0;

const activeCaloriesPassSessionCheck = (
  active: number,
  total: number,
  durationMs: number
): boolean => {
  if (active > total) return false;
  const ratio = active / total;
  const durationMinutes = durationMs / 60_000;
  const delta = total - active;
  const bmrCap = durationMinutes * CALORIE_BMR_KCAL_PER_MIN_CAP;
  return ratio >= CALORIE_ACTIVE_RATIO_MIN || delta <= bmrCap;
};

/**
 * Picks the session calorie value from the Active/Total pair.
 * Treats 0 and undefined as "missing" (Android bridge returns 0.0 for empty ranges).
 *
 * - Both missing → undefined
 * - One present → that one
 * - Both present and (ratio ≥ 0.5 OR delta ≤ duration_min × 2) → Active
 *   (Active is session-aligned; the Total - Active delta is plausibly just BMR)
 * - Otherwise → Total (Active is passive contamination from a separate stream)
 */
export const selectSessionCalories = (
  active: number | undefined,
  total: number | undefined,
  durationMs: number
): number | undefined => {
  const activeValid = isPositiveCalories(active) ? active : undefined;
  const totalValid = isPositiveCalories(total) ? total : undefined;

  if (activeValid == null && totalValid == null) return undefined;
  if (activeValid == null) return totalValid;
  if (totalValid == null) return activeValid;

  if (activeCaloriesPassSessionCheck(activeValid, totalValid, durationMs)) {
    return activeValid;
  }
  return totalValid;
};

const shouldTryCrossOriginCalories = (
  active: number | undefined,
  total: number | undefined,
  durationMs: number
): boolean => {
  if (!isPositiveCalories(active) || !isPositiveCalories(total)) return true;
  return !activeCaloriesPassSessionCheck(active, total, durationMs);
};

type SessionCaloriePair = {
  active?: number;
  total?: number;
};

/**
 * Selects active session energy after validating basal energy against the
 * duration-based resting-rate cap. Missing, non-finite, negative, or over-cap
 * basal values retain the legacy Active/Total fallback. An accepted basal value
 * may exceed Total; its derived zero is preserved instead of crediting resting
 * energy as exercise. A positive, session-valid Active value still takes priority
 * when it exceeds that derived estimate.
 */
const selectBasalNormalizedSessionCalories = (
  active: number | undefined,
  total: number | undefined,
  basal: number | undefined,
  durationMs: number
): number | undefined => {
  const totalValid = isPositiveCalories(total) ? total : undefined;
  // Without BMR records Health Connect synthesizes the basal aggregate, and it
  // can come back far above any real resting rate — 512 kcal over a 66-min
  // Samsung session, turning 606 total into 94 active (#2382). Basal above the
  // same per-minute BMR cap the Active/Total check uses is ignored.
  const basalCap = (durationMs / 60_000) * CALORIE_BMR_KCAL_PER_MIN_CAP;
  const basalValid =
    basal != null && Number.isFinite(basal) && basal >= 0 && basal <= basalCap
      ? basal
      : undefined;
  if (totalValid == null || basalValid == null) {
    return selectSessionCalories(active, total, durationMs);
  }

  const reportedActive =
    isPositiveCalories(active) && active <= totalValid ? active : undefined;
  const derivedActive = deriveActiveCalories(totalValid, basalValid);

  if (derivedActive == null) {
    return selectSessionCalories(active, total, durationMs);
  }
  // A plausible basal aggregate can account for all the total energy. That is
  // a valid zero active estimate, not a missing Android bridge value: falling
  // back to Total here would label the resting energy as workout calories.
  if (reportedActive == null) return derivedActive;
  return Math.max(reportedActive, derivedActive);
};

const assertSessionCalorieReads = (
  results: readonly PromiseSettledResult<unknown>[]
): void => {
  for (const result of results) {
    if (
      result.status === 'rejected' &&
      isRetryableHealthReadError(result.reason)
    ) {
      // Failed reads are not evidence of missing/zero energy. Reject the metric
      // so the sync layer holds its cursor and never uploads this partial result.
      throw result.reason;
    }
  }
};

const extractSessionCaloriePair = (
  activeResult: PromiseSettledResult<unknown>,
  totalResult: PromiseSettledResult<unknown>
): SessionCaloriePair => ({
  active:
    activeResult.status === 'fulfilled'
      ? (
          activeResult.value as {
            ACTIVE_CALORIES_TOTAL?: { inKilocalories?: number };
          }
        ).ACTIVE_CALORIES_TOTAL?.inKilocalories
      : undefined,
  total:
    totalResult.status === 'fulfilled'
      ? (totalResult.value as { ENERGY_TOTAL?: { inKilocalories?: number } })
          .ENERGY_TOTAL?.inKilocalories
      : undefined,
});

/**
 * Validates resting (basal) calories before attaching them as
 * `telemetry.resting_calories`. Android Health Connect returns 0.0 for empty
 * ranges and can synthesize implausibly high basal totals when no BMR records
 * exist (#2382), so only positive values within the resting-rate cap qualify.
 */
const plausibleRestingCalories = (
  basal: number | undefined,
  durationMs: number
): number | undefined => {
  if (typeof basal !== 'number' || !Number.isFinite(basal) || basal <= 0) {
    return undefined;
  }
  const basalCap = (durationMs / 60_000) * CALORIE_BMR_KCAL_PER_MIN_CAP;
  return basal <= basalCap ? basal : undefined;
};

/**
 * Distance is plausible when positive and finite, unless the session is long
 * enough that a real workout would have covered more than a token amount.
 * Rejects 0 because the Android bridge returns 0.0 when no Distance record
 * exists for the window.
 */
export const isPlausibleSessionDistance = (
  meters: number,
  durationMs: number
): boolean => {
  if (!Number.isFinite(meters) || meters <= 0) return false;
  if (durationMs <= MIN_DURATION_FOR_DISTANCE_CHECK_MS) return true;
  return meters >= MIN_DISTANCE_FOR_LONG_SESSION_M;
};

interface SleepEnrichmentWindow {
  startMs: number;
  endMs: number;
  wakeDay: string;
  asleepMs: number;
}

const sleepEnrichmentWindow = (
  record: unknown
): SleepEnrichmentWindow | null => {
  const rec = record as {
    startTime?: unknown;
    endTime?: unknown;
    startZoneOffset?: HCZoneOffset;
    endZoneOffset?: HCZoneOffset;
    stages?: { startTime: string; endTime: string; stage: number }[];
  };
  if (typeof rec.startTime !== 'string' || typeof rec.endTime !== 'string') {
    return null;
  }
  const startMs = Date.parse(rec.startTime);
  const endMs = Date.parse(rec.endTime);
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs
  ) {
    return null;
  }
  // Same "asleep" definition as the SleepSession transformer: light, deep and
  // REM stages only, falling back to the duration when no stage is recognised.
  let asleepMs = 0;
  let hasRecognizedStages = false;
  for (const stage of rec.stages ?? []) {
    const stageType = mapHealthConnectSleepStage(stage.stage);
    if (!stageType) continue;
    const stageMs = Date.parse(stage.endTime) - Date.parse(stage.startTime);
    if (!Number.isFinite(stageMs) || stageMs <= 0) continue;
    hasRecognizedStages = true;
    if (stageType !== 'awake') asleepMs += stageMs;
  }
  return {
    startMs,
    endMs,
    // The server dates a sleep entry from wake_time at the record's offset.
    wakeDay: dayAtRecordOffset(
      rec.endTime,
      rec.endZoneOffset ?? rec.startZoneOffset
    ),
    asleepMs: hasRecognizedStages ? asleepMs : endMs - startMs,
  };
};

/**
 * Sleep sessions with one per night: of the sessions two apps wrote for the
 * same night (same wake day, overlapping for most of the shorter one), only the
 * most detailed, by the shared `keepMostDetailedSleep` rule (among sessions
 * nearly as long as the longest: more stage kinds, then more stages, then the
 * longer session). Every session is uploaded as 'Health Connect', so the
 * server would otherwise merge both apps' nights into one entry. A nap that
 * does not overlap the night stays, and a session without usable times is
 * passed through.
 */
export const keepMostDetailedSleepSessions = (
  records: unknown[]
): unknown[] => {
  const placed: { index: number; placement: SleepPlacement }[] = [];
  records.forEach((record, index) => {
    const w = sleepEnrichmentWindow(record);
    if (!w) return;
    const stages =
      (
        record as {
          stages?: { startTime: string; endTime: string; stage: number }[];
        }
      ).stages ?? [];
    const kinds = stages.flatMap((stage) => {
      const stageType = mapHealthConnectSleepStage(stage.stage);
      const stageMs = Date.parse(stage.endTime) - Date.parse(stage.startTime);
      return stageType && Number.isFinite(stageMs) && stageMs > 0
        ? [stageType]
        : [];
    });
    placed.push({
      index,
      placement: {
        day: w.wakeDay,
        start: w.startMs,
        end: w.endMs,
        detail: {
          // As the shared rule: unstaged sleep is not a kind of staging.
          stageKinds: new Set(kinds.filter((kind) => kind !== 'asleep')).size,
          measures: 0,
          segments: kinds.length,
          durationSeconds: (w.endMs - w.startMs) / 1000,
        },
      },
    });
  });
  const kept = new Set(
    keepMostDetailedSleep(placed, (p) => p.placement).map((p) => p.index)
  );
  const placedIndexes = new Set(placed.map((p) => p.index));
  return records.filter(
    (_, index) => !placedIndexes.has(index) || kept.has(index)
  );
};

/**
 * Records of an optional read, or [] with a debug log when the type is not
 * enabled or the read failed. Uses a single paged read with no day/hour window
 * fallback: an unpermitted or failing read must cost one native call, not a
 * split storm. A truncated window would bias the mean/latest value, so any
 * error (including too many pages) yields [].
 */
const readOptionalSleepBiometric = async (
  recordType: string,
  enabled: ReadonlySet<string>,
  start: Date,
  end: Date
): Promise<unknown[]> => {
  if (!enabled.has(recordType)) {
    addLog(
      `[HealthConnectService] Skipping ${recordType} for sleep enrichment: sync disabled or read permission not granted`,
      'DEBUG'
    );
    return [];
  }
  let result: Awaited<ReturnType<typeof readHealthRecordsOnce>>;
  try {
    result = await withTimeout(
      readHealthRecordsOnce(recordType, start, end),
      SLEEP_BIOMETRICS_TIMEOUT_MS,
      `Sleep enrichment ${recordType} read`
    );
  } catch (error) {
    addLog(
      `[HealthConnectService] Skipping ${recordType} for sleep enrichment: ${getErrorMessage(error)}`,
      'DEBUG'
    );
    return [];
  }
  if (result.error) {
    addLog(
      `[HealthConnectService] Skipping ${recordType} for sleep enrichment: ${result.error}`,
      'DEBUG'
    );
    return [];
  }
  return result.records;
};

const isSleepBiometricSyncEnabled = async (
  preferenceKey: string
): Promise<boolean> => {
  try {
    return (await loadHealthPreference<boolean>(preferenceKey)) === true;
  } catch {
    return false;
  }
};

const selectSleepWindowReadings = (
  readings: readonly { ms: number; value: number }[],
  primary: SleepEnrichmentWindow
): { ms: number; value: number }[] => {
  const inWindow = readings.filter(
    (r) => r.ms >= primary.startMs && r.ms <= primary.endMs
  );
  if (inWindow.length > 0) return inWindow;
  return readings.filter(
    (r) =>
      r.ms >= primary.startMs - SLEEP_BIOMETRICS_PADDING_MS &&
      r.ms <= primary.endMs + SLEEP_BIOMETRICS_PADDING_MS
  );
};

const extractOxygenPercent = (rec: Record<string, unknown>): number | null => {
  const pct = rec.percentage as number | { inPercent?: unknown } | undefined;
  const raw =
    typeof pct === 'object' && pct !== null && typeof pct.inPercent === 'number'
      ? pct.inPercent
      : typeof pct === 'number'
        ? pct
        : typeof rec.value === 'number'
          ? rec.value
          : typeof rec.oxygenSaturation === 'number'
            ? rec.oxygenSaturation
            : typeof rec.spo2 === 'number'
              ? rec.spo2
              : null;
  if (raw === null || !Number.isFinite(raw) || raw <= 0 || raw > 100) {
    return null;
  }
  return raw <= 1 ? raw * 100 : raw;
};

/**
 * Attaches overnight HRV (RMSSD mean), wake-day latest resting heart rate,
 * overnight respiratory rate, and overnight blood oxygen saturation to every
 * sleep session of that wake day. Failed, empty or unpermitted reads leave the
 * fields unset and never fail the sync.
 */
export const enrichSleepSessions = async (
  records: unknown[],
  telemetry: TelemetryRunContext
): Promise<unknown[]> => {
  void telemetry;
  if (records.length === 0) return records;

  try {
    const windows = records.map(sleepEnrichmentWindow);
    const valid = windows.filter((w): w is SleepEnrichmentWindow => w !== null);
    if (valid.length === 0) return records;

    const primaryByDay = new Map<string, SleepEnrichmentWindow>();
    for (const w of valid) {
      const current = primaryByDay.get(w.wakeDay);
      if (!current || w.asleepMs > current.asleepMs) {
        primaryByDay.set(w.wakeDay, w);
      }
    }

    const minStartMs = Math.min(...valid.map((w) => w.startMs));
    const maxEndMs = Math.max(...valid.map((w) => w.endMs));
    const paddedStart = new Date(minStartMs - SLEEP_BIOMETRICS_PADDING_MS);
    const paddedEnd = new Date(maxEndMs + SLEEP_BIOMETRICS_PADDING_MS);
    const days = [...primaryByDay.keys()].sort();
    const firstDay = days[0].split('-').map(Number);
    const lastDay = days[days.length - 1].split('-').map(Number);

    let granted: ReadonlySet<string> = new Set();
    try {
      granted = new Set(
        (await getGrantedPermissions())
          .filter((p) => p.accessType === 'read')
          .map((p) => p.recordType)
      );
    } catch (error) {
      addLog(
        `[HealthConnectService] Sleep vitals enrichment skipped, permissions unavailable: ${getErrorMessage(error)}`,
        'DEBUG'
      );
    }

    // A metric switched off in the app keeps its Health Connect permission, so
    // both the permission and the in-app sync toggle must be on.
    const [hrvEnabled, rhrEnabled, respEnabled, spo2Enabled] =
      await Promise.all([
        isSleepBiometricSyncEnabled('syncHeartRateVariabilityEnabled'),
        isSleepBiometricSyncEnabled('syncRestingHeartRateEnabled'),
        isSleepBiometricSyncEnabled('syncRespiratoryRateEnabled'),
        isSleepBiometricSyncEnabled('syncBloodOxygenSaturationEnabled'),
      ]);
    const enabled = new Set<string>();
    if (hrvEnabled && granted.has('HeartRateVariabilityRmssd')) {
      enabled.add('HeartRateVariabilityRmssd');
    }
    if (rhrEnabled && granted.has('RestingHeartRate')) {
      enabled.add('RestingHeartRate');
    }
    if (respEnabled && granted.has('RespiratoryRate')) {
      enabled.add('RespiratoryRate');
    }
    if (spo2Enabled && granted.has('OxygenSaturation')) {
      enabled.add('OxygenSaturation');
    }

    // Each read carries its own time limit, so one slow metric only drops itself.
    const [hrvRecords, rhrRecords, respRecords, spo2Records] =
      await Promise.all([
        readOptionalSleepBiometric(
          'HeartRateVariabilityRmssd',
          enabled,
          paddedStart,
          paddedEnd
        ),
        readOptionalSleepBiometric(
          'RestingHeartRate',
          enabled,
          // One extra day each side: wake days are dated at the record's offset,
          // which can sit a day away from the device's local midnights.
          new Date(firstDay[0], firstDay[1] - 1, firstDay[2] - 1, 0, 0, 0, 0),
          new Date(lastDay[0], lastDay[1] - 1, lastDay[2] + 1, 23, 59, 59, 999)
        ),
        readOptionalSleepBiometric(
          'RespiratoryRate',
          enabled,
          paddedStart,
          paddedEnd
        ),
        readOptionalSleepBiometric(
          'OxygenSaturation',
          enabled,
          paddedStart,
          paddedEnd
        ),
      ]);

    const hrvReadings = hrvRecords.flatMap((r) => {
      const rec = r as { time?: unknown; heartRateVariabilityMillis?: unknown };
      const ms = typeof rec.time === 'string' ? Date.parse(rec.time) : NaN;
      const value = rec.heartRateVariabilityMillis;
      return Number.isFinite(ms) &&
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value > 0
        ? [{ ms, value }]
        : [];
    });

    const respReadings = respRecords.flatMap((r) => {
      const rec = r as { time?: unknown; startTime?: unknown; rate?: unknown };
      const rawTime =
        typeof rec.time === 'string'
          ? rec.time
          : typeof rec.startTime === 'string'
            ? rec.startTime
            : null;
      const ms = rawTime ? Date.parse(rawTime) : NaN;
      const value = rec.rate;
      return Number.isFinite(ms) &&
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 1 &&
        value <= 120
        ? [{ ms, value }]
        : [];
    });

    const spo2Readings = spo2Records.flatMap((r) => {
      const rec = r as Record<string, unknown>;
      const rawTime =
        typeof rec.time === 'string'
          ? rec.time
          : typeof rec.startTime === 'string'
            ? rec.startTime
            : null;
      const ms = rawTime ? Date.parse(rawTime) : NaN;
      const value = extractOxygenPercent(rec);
      return Number.isFinite(ms) && value !== null ? [{ ms, value }] : [];
    });

    const latestRhrByDay = new Map<string, { ms: number; value: number }>();
    for (const r of rhrRecords) {
      const rec = r as {
        time?: unknown;
        beatsPerMinute?: unknown;
        zoneOffset?: HCZoneOffset;
      };
      const ms = typeof rec.time === 'string' ? Date.parse(rec.time) : NaN;
      const value = rec.beatsPerMinute;
      if (
        !Number.isFinite(ms) ||
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value <= 0
      ) {
        continue;
      }
      const day = dayAtRecordOffset(rec.time as string, rec.zoneOffset);
      const current = latestRhrByDay.get(day);
      if (!current || ms > current.ms) latestRhrByDay.set(day, { ms, value });
    }

    const round1 = (value: number) => Math.round(value * 10) / 10;

    const biometricsByDay = new Map<
      string,
      {
        avg_overnight_hrv?: number;
        resting_heart_rate?: number;
        average_respiration_value?: number;
        lowest_respiration_value?: number;
        highest_respiration_value?: number;
        average_spo2_value?: number;
        lowest_spo2_value?: number;
        highest_spo2_value?: number;
      }
    >();
    for (const [day, primary] of primaryByDay) {
      const biometrics: {
        avg_overnight_hrv?: number;
        resting_heart_rate?: number;
        average_respiration_value?: number;
        lowest_respiration_value?: number;
        highest_respiration_value?: number;
        average_spo2_value?: number;
        lowest_spo2_value?: number;
        highest_spo2_value?: number;
      } = {};

      const selectedHrv = selectSleepWindowReadings(hrvReadings, primary);
      if (selectedHrv.length > 0) {
        const mean =
          selectedHrv.reduce((sum, h) => sum + h.value, 0) / selectedHrv.length;
        biometrics.avg_overnight_hrv = round1(mean);
      }

      const rhr = latestRhrByDay.get(day);
      if (rhr) biometrics.resting_heart_rate = rhr.value;

      const selectedResp = selectSleepWindowReadings(respReadings, primary);
      if (selectedResp.length > 0) {
        const values = selectedResp.map((r) => r.value);
        const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
        biometrics.average_respiration_value = round1(mean);
        if (values.length > 1) {
          biometrics.lowest_respiration_value = round1(Math.min(...values));
          biometrics.highest_respiration_value = round1(Math.max(...values));
        }
      }

      const selectedSpo2 = selectSleepWindowReadings(spo2Readings, primary);
      if (selectedSpo2.length > 0) {
        const values = selectedSpo2.map((r) => r.value);
        const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
        biometrics.average_spo2_value = round1(mean);
        if (values.length > 1) {
          biometrics.lowest_spo2_value = round1(Math.min(...values));
          biometrics.highest_spo2_value = round1(Math.max(...values));
        }
      }

      biometricsByDay.set(day, biometrics);
    }

    return records.map((record, i) => {
      const w = windows[i];
      const biometrics = w ? biometricsByDay.get(w.wakeDay) : undefined;
      return biometrics && Object.keys(biometrics).length > 0
        ? { ...(record as Record<string, unknown>), ...biometrics }
        : record;
    });
  } catch (error) {
    addLog(
      `[HealthConnectService] Sleep vitals enrichment skipped: ${getErrorMessage(error)}`,
      'DEBUG'
    );
    return records;
  }
};

/**
 * Clips Health Connect `SkinTemperature` records with deltas to the
 * overlapping sleep night cluster so daytime deltas never contaminate an
 * overnight temperature deviation. Records with deltas are skipped when
 * `SleepSession` read permission is not granted or no sleep session overlaps
 * them; transient `SleepSession` read failures propagate so the sync engine
 * holds its checkpoint and retries instead of silently dropping records.
 * Baseline-only records without deltas pass through unchanged.
 */
export const clipSkinTemperatureToSleep = async (
  records: unknown[],
  telemetry: TelemetryRunContext
): Promise<unknown[]> => {
  void telemetry;
  if (records.length === 0) return records;

  const hasRecordDeltas = (record: unknown): boolean => {
    const rec = record as { deltas?: unknown };
    return Array.isArray(rec?.deltas) && rec.deltas.length > 0;
  };
  const parsed = records.map((record) => {
    const rec = record as {
      startTime?: unknown;
      endTime?: unknown;
    };
    const startMs =
      typeof rec.startTime === 'string' ? Date.parse(rec.startTime) : NaN;
    const endMs =
      typeof rec.endTime === 'string' ? Date.parse(rec.endTime) : NaN;
    return Number.isFinite(startMs) &&
      Number.isFinite(endMs) &&
      endMs > startMs &&
      hasRecordDeltas(record)
      ? { startMs, endMs }
      : null;
  });
  const withoutDeltas = () => records.filter((r) => !hasRecordDeltas(r));

  const valid = parsed.filter(
    (p): p is { startMs: number; endMs: number } => p !== null
  );
  if (valid.length === 0) return records;

  const granted = new Set(
    (await getGrantedPermissions())
      .filter((p) => p.accessType === 'read')
      .map((p) => p.recordType)
  );
  if (!granted.has('SleepSession')) return withoutDeltas();

  const minStartMs = Math.min(...valid.map((v) => v.startMs));
  const maxEndMs = Math.max(...valid.map((v) => v.endMs));
  const padMs = 12 * 60 * 60 * 1000;
  const sleepResult = await withTimeout(
    readHealthRecordsOnce(
      'SleepSession',
      new Date(minStartMs - padMs),
      new Date(maxEndMs + padMs)
    ),
    SLEEP_BIOMETRICS_TIMEOUT_MS,
    'SkinTemperature sleep-window read'
  );
  if (sleepResult.error) {
    throw new Error(
      `SkinTemperature sleep-window read failed: ${sleepResult.error}`
    );
  }
  const sleepRecords = sleepResult.records;
  const validOffset = (
    o: HCZoneOffset | undefined
  ): HCZoneOffset | undefined =>
    typeof o?.totalSeconds === 'number' && Number.isFinite(o.totalSeconds)
      ? o
      : undefined;

  interface SleepClipBlock extends SleepEnrichmentWindow {
    endTime: string;
    endZoneOffset?: HCZoneOffset;
    startZoneOffset?: HCZoneOffset;
  }
  interface SleepNightCluster {
    startMs: number;
    endMs: number;
    endTime: string;
    endZoneOffset?: HCZoneOffset;
    startZoneOffset?: HCZoneOffset;
    asleepMs: number;
    blocks: { startMs: number; endMs: number }[];
  }

  const rawSleepBlocks: SleepClipBlock[] = sleepRecords.flatMap((s) => {
    const w = sleepEnrichmentWindow(s);
    const rec = s as {
      endTime?: unknown;
      endZoneOffset?: HCZoneOffset;
      startZoneOffset?: HCZoneOffset;
    };
    return w && typeof rec.endTime === 'string'
      ? [
          {
            ...w,
            endTime: rec.endTime,
            endZoneOffset: validOffset(rec.endZoneOffset),
            startZoneOffset: validOffset(rec.startZoneOffset),
          },
        ]
      : [];
  });
  const toReconcileRemoval = (record: unknown) => ({
    ...(record as Record<string, unknown>),
    _reconcileRemoval: true,
  });
  if (rawSleepBlocks.length === 0) {
    return records.map((record, i) =>
      parsed[i] !== null ? toReconcileRemoval(record) : record
    );
  }

  // Group sleep blocks belonging to the same night (same wake day with
  // gaps <= 2h, matching Recovery V4's mainNight clustering) while keeping
  // different nights and daytime naps separate.
  const twoHoursMs = 2 * 60 * 60 * 1000;
  const blocksByWakeDay = new Map<string, SleepClipBlock[]>();
  for (const block of rawSleepBlocks) {
    const list = blocksByWakeDay.get(block.wakeDay);
    if (list) list.push(block);
    else blocksByWakeDay.set(block.wakeDay, [block]);
  }
  const sleepClusters: SleepNightCluster[] = [];
  for (const dayBlocks of blocksByWakeDay.values()) {
    dayBlocks.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
    let current: SleepNightCluster | null = null;
    for (const block of dayBlocks) {
      if (!current || block.startMs > current.endMs + twoHoursMs) {
        current = {
          startMs: block.startMs,
          endMs: block.endMs,
          endTime: block.endTime,
          endZoneOffset: block.endZoneOffset,
          startZoneOffset: block.startZoneOffset,
          asleepMs: block.asleepMs,
          blocks: [{ startMs: block.startMs, endMs: block.endMs }],
        };
        sleepClusters.push(current);
      } else {
        const last = current.blocks[current.blocks.length - 1];
        if (block.startMs <= last.endMs) {
          last.endMs = Math.max(last.endMs, block.endMs);
        } else {
          current.blocks.push({ startMs: block.startMs, endMs: block.endMs });
        }
        current.asleepMs += block.asleepMs;
        if (block.endMs > current.endMs) {
          current.endMs = block.endMs;
          current.endTime = block.endTime;
          current.endZoneOffset = block.endZoneOffset;
          current.startZoneOffset = block.startZoneOffset;
        } else if (block.endMs === current.endMs) {
          current.endZoneOffset ??= block.endZoneOffset;
          current.startZoneOffset ??= block.startZoneOffset;
        }
      }
    }
  }

  return records.flatMap((record, i) => {
    const span = parsed[i];
    if (!span) return [record];
    const overlapping = sleepClusters
      .map((cluster) => ({
        cluster,
        overlapMs: cluster.blocks.reduce(
          (sum, b) =>
            sum +
            Math.max(
              0,
              Math.min(b.endMs, span.endMs) - Math.max(b.startMs, span.startMs)
            ),
          0
        ),
      }))
      .filter((entry) => entry.overlapMs > 0)
      .sort(
        (a, b) =>
          b.overlapMs - a.overlapMs || b.cluster.asleepMs - a.cluster.asleepMs
      );
    const rec = record as Record<string, unknown> & {
      endTime?: string;
      time?: string;
      zoneOffset?: HCZoneOffset;
      endZoneOffset?: HCZoneOffset;
      startZoneOffset?: HCZoneOffset;
      deltas: { time?: unknown; delta?: unknown }[];
    };
    const overlappingWithDeltas = overlapping.map(({ cluster }) => ({
      sleep: cluster,
      inSleepDeltas: rec.deltas.filter((d) => {
        const ms = typeof d?.time === 'string' ? Date.parse(d.time) : NaN;
        return (
          Number.isFinite(ms) &&
          cluster.blocks.some((b) => ms >= b.startMs && ms <= b.endMs)
        );
      }),
    }));
    const matched =
      overlappingWithDeltas.find((entry) => entry.inSleepDeltas.length > 0) ??
      overlappingWithDeltas[0];
    if (!matched) return [toReconcileRemoval(rec)];
    const { sleep, inSleepDeltas } = matched;
    if (inSleepDeltas.length === 0) {
      // Delta-bearing records whose deltas all fall outside sleep blocks
      // (daytime or awake gaps) emit a deletion-only reconciliation record
      // so any previously uploaded sample for this record is cleaned up.
      return [toReconcileRemoval(rec)];
    }
    const extendsOutsideSleep =
      span.startMs < sleep.startMs - twoHoursMs ||
      span.endMs > sleep.endMs + twoHoursMs;
    if (!extendsOutsideSleep) {
      return [{ ...rec, deltas: inSleepDeltas }];
    }
    const clipped: Record<string, unknown> = {
      ...rec,
      deltas: inSleepDeltas,
      endTime: sleep.endTime,
    };
    const origOffset =
      (typeof rec.time === 'string'
        ? validOffset(rec.zoneOffset)
        : undefined) ??
      validOffset(rec.endZoneOffset) ??
      validOffset(rec.startZoneOffset);
    const sleepOffset = sleep.endZoneOffset ?? sleep.startZoneOffset;
    const origDate =
      typeof rec.endTime === 'string'
        ? dayAtRecordOffset(rec.endTime, origOffset)
        : undefined;
    const newDate = dayAtRecordOffset(sleep.endTime, sleepOffset);
    if (
      typeof rec.endTime === 'string' &&
      (span.endMs !== sleep.endMs || (origDate && origDate !== newDate))
    ) {
      clipped.replaced_timestamp = new Date(span.endMs).toISOString();
      if (origDate) clipped.replaced_date = origDate;
    }
    delete clipped.endZoneOffset;
    delete clipped.startZoneOffset;
    delete clipped.zoneOffset;
    if (sleepOffset) {
      clipped.endZoneOffset = sleepOffset;
    }
    return [clipped];
  });
};

/**
 * Enriches raw exercise session records with calories and distance data.
 * Health Connect stores these as separate record types, so we query
 * ActiveCaloriesBurned, TotalCaloriesBurned, BasalMetabolicRate, and Distance
 * over each session's time range. Total minus basal is compared as an active-
 * energy candidate before applying legacy plausibility fallbacks (see #593,
 * #1296, #2295).
 */
export const enrichExerciseSessions = async (
  records: unknown[],
  telemetry: TelemetryRunContext
): Promise<unknown[]> => {
  // Sessions exercise write-back saved from the diary (#1750) are already in
  // Sparky; drop them before they claim telemetry-budget slots.
  records = records.filter((r) => !isOwnWrittenExerciseRecord(r));
  if (records.length === 0) return records;

  addLog(
    `[HealthConnectService] Enriching ${records.length} exercise session(s) with calories/distance`,
    'DEBUG'
  );

  const ctx = telemetry;

  // Budget slots are assigned newest-first before any read starts. Claiming
  // inside the concurrent map below would award them in Promise completion
  // order instead — whichever session's aggregate reads happen to resolve
  // first — so a capped background run could spend its budget on old sessions
  // while the newest go unenriched.
  const telemetryAllowed = new Set<unknown>();
  const byNewest = [...records].sort((a, b) => {
    const aStart = (a as { startTime?: string }).startTime ?? '';
    const bStart = (b as { startTime?: string }).startTime ?? '';
    return bStart.localeCompare(aStart);
  });
  const startedAtMs = Date.now();
  let skippedInvalid = 0;
  let skippedAlreadyCollected = 0;
  const allowGraceWindowClaim = createGraceWindowClaimLimiter(ctx.budget);
  const deferredGraceSessions: unknown[] = [];
  // A forced run re-reads cached sessions, so the cache no longer thins the
  // candidates and the budget alone decides. Taken newest-first that would
  // pick the same few every run and never reach the rest of the range, so
  // order by how long ago each was collected: never-collected first, then
  // least recently collected. Re-read sessions are re-committed to the back
  // of the cache, so the next forced run continues where this one stopped.
  const selectionOrder = ctx.force ? await enrichedSessionOrder() : null;
  const collectionRank = (record: unknown): number => {
    const key = sessionCacheKey(record);
    if (!key || !selectionOrder) return -1;
    return selectionOrder.get(key) ?? -1;
  };
  const candidates = selectionOrder
    ? [...byNewest].sort((a, b) => collectionRank(a) - collectionRank(b))
    : byNewest;
  for (const record of candidates) {
    const rec = record as Record<string, unknown>;
    if (typeof rec.startTime !== 'string' || typeof rec.endTime !== 'string') {
      skippedInvalid++;
      continue;
    }
    // Claimed slots are never refunded, so a record the enrichment loop below
    // would reject for an invalid window must not consume one.
    const startMs = Date.parse(rec.startTime);
    const endMs = Date.parse(rec.endTime);
    if (
      !Number.isFinite(startMs) ||
      !Number.isFinite(endMs) ||
      endMs <= startMs
    ) {
      skippedInvalid++;
      continue;
    }
    // Already-collected sessions neither consume a slot nor get re-read, so a
    // bounded budget works through the backlog across syncs instead of
    // re-picking the same newest few every run (#2191). A forced run re-reads
    // them anyway — that is the user asking for exactly this window again.
    if (!ctx.force && (await hasEnrichedSession(sessionCacheKey(record)))) {
      skippedAlreadyCollected++;
      continue;
    }
    // Sessions inside the grace window come back every sync until their heart
    // rate lands (#2300), and this loop runs newest-first — so they are capped
    // at a share of the budget rather than allowed to take all of it, or the
    // older backlog behind them would never advance (#2191). Deferred, not
    // dropped: the second pass below returns the reservation if the backlog it
    // was held for turned out to be empty.
    if (!allowGraceWindowClaim(isWithinTelemetryGracePeriod(rec.endTime))) {
      deferredGraceSessions.push(record);
      continue;
    }
    if (!ctx.claim()) break;
    telemetryAllowed.add(record);
  }

  // The reservation is a floor for the backlog, not a ceiling on the run. Once
  // the walk above has offered every backlog session a slot, anything still
  // unspent goes back to the sessions the cap deferred — otherwise a user with
  // a drained backlog would collect fewer per run than before the cap existed.
  // Still newest-first, since that is the order they were deferred in.
  for (const record of deferredGraceSessions) {
    if (!ctx.claim()) break;
    telemetryAllowed.add(record);
  }

  // Bounded fan-out. An unbounded Promise.all over a busy window issued well
  // over a hundred concurrent native calls, whose results are deserialized and
  // sorted on the JS thread, which starves the UI until they drain (#2191).
  // The expensive half is capped separately by limitTelemetry below.
  const settled = await runTasksInBatches(
    records,
    AGGREGATE_CONCURRENCY,
    async (record) => {
      const rec = record as Record<string, unknown>;
      const startTime = rec.startTime as string | undefined;
      const endTime = rec.endTime as string | undefined;
      if (!startTime || !endTime) return record;

      const metadata = rec.metadata as { dataOrigin?: string } | undefined;
      const dataOriginFilter = metadata?.dataOrigin
        ? [metadata.dataOrigin]
        : undefined;

      const timeRangeFilter = {
        operator: 'between' as const,
        startTime,
        endTime,
      };

      const durationMs =
        new Date(endTime).getTime() - new Date(startTime).getTime();
      if (!Number.isFinite(durationMs) || durationMs <= 0) {
        return record;
      }

      // Start activity and total energy at the session origin, matching Health
      // Connect's associated-session guidance and preventing another concurrent
      // activity from donating energy or distance. Basal energy is intentionally
      // unfiltered because it comes from the user's metabolism source, not the
      // workout writer. If the origin has an incomplete or implausible calorie pair,
      // retry activity and total energy without an origin filter so Health Connect
      // can apply the user's Activity source priority (for example, Hevy session +
      // Samsung calories).
      const [
        activeCaloriesResult,
        totalCaloriesResult,
        basalCaloriesResult,
        distanceResult,
        stepsResult,
        elevationGainedResult,
        floorsClimbedResult,
      ] = await Promise.allSettled([
        aggregateRecord({
          recordType: 'ActiveCaloriesBurned',
          timeRangeFilter,
          dataOriginFilter,
        }),
        aggregateRecord({
          recordType: 'TotalCaloriesBurned',
          timeRangeFilter,
          dataOriginFilter,
        }),
        aggregateRecord({
          recordType: 'BasalMetabolicRate',
          timeRangeFilter,
        }),
        aggregateRecord({
          recordType: 'Distance',
          timeRangeFilter,
          dataOriginFilter,
        }),
        // Only the session writer's steps belong to this workout. An unfiltered
        // time-window query would misclassify incidental steps during a Hevy
        // strength session as workout steps and suppress valid step calories.
        dataOriginFilter
          ? aggregateRecord({
              recordType: 'Steps',
              timeRangeFilter,
              dataOriginFilter,
            })
          : Promise.resolve(null),
        aggregateRecord({
          recordType: 'ElevationGained',
          timeRangeFilter,
          dataOriginFilter,
        }),
        aggregateRecord({
          recordType: 'FloorsClimbed',
          timeRangeFilter,
          dataOriginFilter,
        }),
      ]);

      // Only attach enriched values when an aggregate call succeeded and returned
      // a plausible value. Leave the record untouched otherwise so we don't
      // overwrite potentially valid data with a synthetic zero.
      const enrichedFields: Record<string, unknown> = {};

      assertSessionCalorieReads([
        activeCaloriesResult,
        totalCaloriesResult,
        basalCaloriesResult,
      ]);
      const scopedCalories = extractSessionCaloriePair(
        activeCaloriesResult,
        totalCaloriesResult
      );
      const basalCalories =
        basalCaloriesResult.status === 'fulfilled'
          ? (
              basalCaloriesResult.value as {
                BASAL_CALORIES_TOTAL?: { inKilocalories?: number };
              }
            ).BASAL_CALORIES_TOTAL?.inKilocalories
          : undefined;
      let kcal = selectBasalNormalizedSessionCalories(
        scopedCalories.active,
        scopedCalories.total,
        basalCalories,
        durationMs
      );
      if (
        dataOriginFilter &&
        shouldTryCrossOriginCalories(
          scopedCalories.active,
          scopedCalories.total,
          durationMs
        )
      ) {
        const [unfilteredActiveResult, unfilteredTotalResult] =
          await Promise.allSettled([
            aggregateRecord({
              recordType: 'ActiveCaloriesBurned',
              timeRangeFilter,
            }),
            aggregateRecord({
              recordType: 'TotalCaloriesBurned',
              timeRangeFilter,
            }),
          ]);
        assertSessionCalorieReads([
          unfilteredActiveResult,
          unfilteredTotalResult,
        ]);
        const unfilteredCalories = extractSessionCaloriePair(
          unfilteredActiveResult,
          unfilteredTotalResult
        );
        const unfilteredKcal = selectBasalNormalizedSessionCalories(
          unfilteredCalories.active,
          unfilteredCalories.total,
          basalCalories,
          durationMs
        );
        if (unfilteredKcal != null && (kcal == null || unfilteredKcal > kcal)) {
          kcal = unfilteredKcal;
        }
      }

      if (kcal != null) {
        enrichedFields.energy = { inKilocalories: kcal };
      }

      if (distanceResult.status === 'fulfilled') {
        const result = distanceResult.value as {
          DISTANCE?: { inMeters?: number };
        };
        const meters = result.DISTANCE?.inMeters;
        if (meters != null && isPlausibleSessionDistance(meters, durationMs)) {
          enrichedFields.distance = { inMeters: meters };
        }
      }

      if (stepsResult.status === 'fulfilled' && stepsResult.value !== null) {
        const steps = (stepsResult.value as { COUNT_TOTAL?: number })
          .COUNT_TOTAL;
        if (typeof steps === 'number' && Number.isFinite(steps) && steps > 0) {
          enrichedFields.steps = Math.round(steps);
        }
      }

      // Cheap scalar telemetry aggregates (matching HealthKit parity: resting
      // calories, elevation gain, and floors climbed) are gathered regardless
      // of the per-session sample telemetry budget.
      const sessionTelemetry: Record<string, unknown> = {};
      const restingCalories = plausibleRestingCalories(
        basalCalories,
        durationMs
      );
      if (restingCalories != null) {
        sessionTelemetry.resting_calories = restingCalories;
      }
      if (elevationGainedResult.status === 'fulfilled') {
        const elevationMeters = (
          elevationGainedResult.value as {
            ELEVATION_GAINED_TOTAL?: { inMeters?: number };
          }
        )?.ELEVATION_GAINED_TOTAL?.inMeters;
        if (
          typeof elevationMeters === 'number' &&
          Number.isFinite(elevationMeters) &&
          elevationMeters > 0
        ) {
          sessionTelemetry.elevation_gain_meters = elevationMeters;
        }
      }
      if (floorsClimbedResult.status === 'fulfilled') {
        const floors = (
          floorsClimbedResult.value as { FLOORS_CLIMBED_TOTAL?: number }
        )?.FLOORS_CLIMBED_TOTAL;
        if (
          typeof floors === 'number' &&
          Number.isFinite(floors) &&
          floors > 0
        ) {
          sessionTelemetry.floors_climbed = Math.round(floors);
        }
      }

      // Route + series collection. Interactive only when a user is present:
      // reading a route can prompt for per-session consent, which a headless
      // background task cannot present. Sessions skipped here are re-sent with
      // telemetry on a later interactive sync (while they remain inside the
      // foreground range) and upserted in place server-side.
      if (telemetryAllowed.has(record)) {
        const bundle = await limitTelemetry(() =>
          collectSessionTelemetry(rec, {
            interactive: ctx.interactive,
          })
        );
        if (bundle.gps_points) enrichedFields.gps_points = bundle.gps_points;
        if (bundle.hr_samples) enrichedFields.hr_samples = bundle.hr_samples;
        if (bundle.laps) enrichedFields.laps = bundle.laps;
        if (bundle.incompleteSeries && bundle.incompleteSeries.length > 0) {
          enrichedFields.incomplete_series = bundle.incompleteSeries;
        }
        // Fallback to outlier-filtered GPS Haversine distance ONLY when Health
        // Connect Distance is absent or rejected by plausibility checks; never
        // override a plausible Health Connect Distance aggregate.
        if (
          enrichedFields.distance == null &&
          bundle.routeDistanceMeters != null &&
          isPlausibleSessionDistance(bundle.routeDistanceMeters, durationMs)
        ) {
          enrichedFields.distance = { inMeters: bundle.routeDistanceMeters };
        }
        if (bundle.telemetry) {
          Object.assign(sessionTelemetry, bundle.telemetry);
        }
        // Recorded when the session has telemetry, or when an empty session has
        // aged past the grace period (so manual/summary-only workouts are not
        // checked infinitely). Recent empty sessions remain uncached so late-arriving
        // wearable samples (e.g. from Gadgetbridge, Zepp, etc.) can be collected (#2300).
        //
        // Not recorded when the bundle came back `incomplete` — a failed read is
        // not the same answer as an empty one, and this cache has no expiry, so
        // caching a transient failure strands the session's telemetry for good.
        //
        // Interactive runs only. A headless run cannot present the per-session
        // route-consent dialog, so collectSessionRoute returns no route for a
        // session awaiting consent — caching that would make the next foreground
        // sync skip it and the route would never be collected at all.
        const canCache = shouldCacheEnrichedSession(
          bundle,
          rec.endTime as string
        );
        if (ctx.interactive && !bundle.incomplete && canCache) {
          ctx.stageCollected(sessionCacheKey(record));
        }
      }

      // Even when telemetry collection was skipped (cached session or budget
      // cap), an embedded `exerciseRoute` is already in memory on the session
      // record — derive fallback distance at zero native cost so re-syncs keep
      // the same distance when HC has no plausible Distance aggregate.
      if (enrichedFields.distance == null) {
        const embeddedDistance = embeddedRouteDistanceMeters(rec);
        if (
          embeddedDistance != null &&
          isPlausibleSessionDistance(embeddedDistance, durationMs)
        ) {
          enrichedFields.distance = { inMeters: embeddedDistance };
        }
      }

      if (Object.keys(sessionTelemetry).length > 0) {
        if (kcal != null) sessionTelemetry.active_calories = kcal;
        enrichedFields.telemetry = sessionTelemetry;
      }

      return Object.keys(enrichedFields).length > 0
        ? { ...rec, ...enrichedFields }
        : record;
    }
  );

  // Index-aligned with `records`; a rejected task keeps the original record so
  // a telemetry failure never drops a session from the sync.
  const enriched = settled.map((result, index) =>
    result.status === 'fulfilled' ? result.value : records[index]
  );

  // Batching must not change failure semantics: Promise.all rejected the whole
  // read before, which surfaced as a metric error and held the sync cursor so
  // the window is retried. Swallowing the rejection here would advance the
  // cursor past a session we never actually read.
  const failure = settled.find((result) => result.status === 'rejected');
  if (failure && failure.status === 'rejected') {
    addLog(
      `[HealthConnectService] Exercise session enrichment failed: ${getErrorMessage(failure.reason)}`,
      'ERROR'
    );
    throw failure.reason;
  }

  // One summary line per run, so the budget and the reuse cache are visible in
  // the in-app log and in the exported diagnostic. This is the field-verifiable
  // signal for #2191: on a healthy run the telemetry count is bounded and the
  // "already collected" count carries the rest.
  const overBudget =
    records.length -
    skippedInvalid -
    skippedAlreadyCollected -
    telemetryAllowed.size;
  addLog(
    `[HealthConnectService] Enriched ${records.length} session(s) in ${Date.now() - startedAtMs}ms ` +
      `(telemetry: ${telemetryAllowed.size}, already collected: ${skippedAlreadyCollected}, ` +
      `over budget: ${Math.max(overBudget, 0)}, invalid: ${skippedInvalid})`,
    'INFO'
  );

  return enriched;
};
