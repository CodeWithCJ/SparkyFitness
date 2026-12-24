import {
  addDays,
  compareDays,
  isDayString,
  todayInZone,
} from '@workspace/shared';
import { setMockDataContext } from '../utils/mockDataContext.js';
import { loadRawBundle, logRawResponse } from '../utils/diagnosticLogger.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { MAX_SYNC_RANGE_DAYS } from '../utils/syncDateRange.js';
import { getSystemClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import huaweiIntegration from '../integrations/huawei/huaweiService.js';
import {
  createHuaweiSession,
  HuaweiApiError,
} from '../integrations/huawei/huaweiClient.js';
import {
  fetchActivityWindow,
  fetchDailyGroups,
  splitDays,
  type ActivityWindowResult,
} from '../integrations/huawei/huaweiFetch.js';
import huaweiDataProcessor, {
  type HuaweiDailyGroups,
} from '../integrations/huawei/huaweiDataProcessor.js';
import {
  HUAWEI_SCHEDULED_SYNC_DAYS,
  type HuaweiDailyKind,
} from '../integrations/huawei/huaweiConstants.js';

const DAILY_KINDS: HuaweiDailyKind[] = ['steps', 'distance', 'activeCalories'];

/** Errors that would repeat on every further request of the run. */
const stopsTheRun = (error: unknown) =>
  error instanceof HuaweiApiError &&
  (error.kind === 'privacy' ||
    error.kind === 'auth' ||
    error.kind === 'rate_limit');

function resolveRange(
  syncType: string,
  today: string,
  customStartDate: string | null,
  customEndDate: string | null
) {
  if (customStartDate && isDayString(customStartDate)) {
    const end =
      customEndDate && compareDays(customEndDate, today) < 0
        ? customEndDate
        : today;
    const earliest = addDays(end, -MAX_SYNC_RANGE_DAYS);
    return {
      startDate:
        compareDays(customStartDate, earliest) < 0 ? earliest : customStartDate,
      endDate: end,
    };
  }
  if (syncType !== 'manual' && syncType !== 'scheduled') {
    throw new Error("Invalid syncType. Must be 'manual' or 'scheduled'.");
  }
  return {
    startDate: addDays(today, -HUAWEI_SCHEDULED_SYNC_DAYS),
    endDate: today,
  };
}

async function updateLastSyncAt(userId: string) {
  const client = await getSystemClient();
  try {
    await client.query(
      "UPDATE external_data_providers SET last_sync_at = NOW() WHERE user_id = $1 AND provider_type = 'huawei'",
      [userId]
    );
  } finally {
    client.release();
  }
}

async function replayRawBundle(userId: string, tz: string) {
  const bundle = loadRawBundle('huawei');
  if (!bundle?.responses) {
    throw new Error(
      'Raw diagnostic bundle not found. Run a sync with "Sync and save ' +
        'this sync\'s raw responses" selected first to capture one.'
    );
  }
  const { responses } = bundle;
  const groups: HuaweiDailyGroups = {};
  for (const kind of DAILY_KINDS) {
    groups[kind] = responses[`raw_${kind}`]?.data?.group ?? [];
  }
  await huaweiDataProcessor.processDailyTotals(userId, userId, groups, tz);
  const activity = responses['raw_activity_records']?.data;
  // Replayed records are only added or updated: a saved file never deletes.
  const window: ActivityWindowResult = {
    start: '',
    end: '',
    records: activity?.activityRecord ?? [],
    deleted: [],
    complete: false,
  };
  const { failed } = await huaweiDataProcessor.processWorkouts(
    userId,
    userId,
    [window],
    tz
  );
  // A replay fetches nothing new, so last_sync_at stays.
  return {
    success: true,
    source: 'local_raw_replay',
    bundle_updated: bundle.last_updated as string,
    workoutsFailed: failed,
    failedRequiredFetches: [] as string[],
  };
}

/**
 * Orchestrates one Huawei Health sync for a user.
 */
async function syncHuaweiData(
  userId: string,
  syncType = 'manual',
  customStartDate: string | null = null,
  customEndDate: string | null = null,
  dataSource: string | null = null,
  saveMockData = false
) {
  const tz = await loadUserTimezone(userId);
  setMockDataContext({ dataSource, saveMockData });
  if (dataSource === 'local') return replayRawBundle(userId, tz);

  const { startDate, endDate } = resolveRange(
    syncType,
    todayInZone(tz),
    customStartDate,
    customEndDate
  );
  log(
    'info',
    `[huaweiService] Starting Huawei sync (${syncType}) for user ${userId} from ${startDate} to ${endDate}.`
  );
  const credentials = await huaweiIntegration.getCredentials(userId);
  if (!credentials) {
    throw new Error('No Huawei access token available. Please connect first.');
  }
  const session = createHuaweiSession({
    ...credentials,
    refresh: () => huaweiIntegration.refreshAccessToken(userId),
  });

  const failedRequiredFetches: string[] = [];
  const attempt = async <T>(
    name: string,
    read: () => Promise<T>
  ): Promise<T | null> => {
    try {
      return await read();
    } catch (error) {
      if (stopsTheRun(error)) throw error;
      // A scope the person left out repeats every run, so it must not hold
      // last_sync_at back.
      const denied =
        error instanceof HuaweiApiError && error.kind === 'permission';
      if (!denied) failedRequiredFetches.push(name);
      log(
        'warn',
        `[huaweiService] Failed to fetch ${name} for user ${userId}: ${(error as Error).message}`
      );
      return null;
    }
  };

  const groups: HuaweiDailyGroups = {};
  for (const kind of DAILY_KINDS) {
    const result = await attempt(kind, () =>
      fetchDailyGroups(session, kind, startDate, endDate, tz)
    );
    if (result) {
      groups[kind] = result;
      logRawResponse('huawei', `raw_${kind}`, { group: result });
    }
  }
  const windows: ActivityWindowResult[] = [];
  for (const window of splitDays(startDate, endDate)) {
    const result = await attempt('workouts', () =>
      fetchActivityWindow(session, window, tz)
    );
    if (result) windows.push(result);
    if (result?.truncated) failedRequiredFetches.push('workouts');
  }
  logRawResponse('huawei', 'raw_activity_records', {
    activityRecord: windows.flatMap((window) => window.records),
    deletedActivityRecord: windows.flatMap((window) => window.deleted),
  });

  await huaweiDataProcessor.processDailyTotals(userId, userId, groups, tz);
  const { failed: workoutsFailed } = await huaweiDataProcessor.processWorkouts(
    userId,
    userId,
    windows,
    tz
  );

  if (failedRequiredFetches.length === 0 && workoutsFailed === 0) {
    await updateLastSyncAt(userId);
  } else {
    log(
      'warn',
      `[huaweiService] Huawei sync for user ${userId} is incomplete (failed fetches: ${failedRequiredFetches.join(', ') || 'none'}; failed workouts: ${workoutsFailed}); last_sync_at not updated.`
    );
  }
  return {
    success: true,
    source: 'live_api',
    workoutsFailed,
    failedRequiredFetches,
  };
}

const getStatus = (userId: string) => huaweiIntegration.getStatus(userId);
const disconnectHuawei = (userId: string) =>
  huaweiIntegration.disconnectHuawei(userId);

export { syncHuaweiData, getStatus, disconnectHuawei };
export default { syncHuaweiData, getStatus, disconnectHuawei };
