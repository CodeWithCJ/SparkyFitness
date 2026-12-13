import { setMockDataContext } from '../utils/mockDataContext.js';
import { log } from '../config/logging.js';
import withingsIntegrationService from '../integrations/withings/withingsService.js';
import withingsDataProcessor from '../integrations/withings/withingsDataProcessor.js';
import { getSystemClient } from '../db/poolManager.js';
import { loadRawBundle } from '../utils/diagnosticLogger.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { isPermissionRejection } from './providerFetchResult.js';
import { todayInZone, addDays, dayRangeToUtcRange } from '@workspace/shared';

/**
 * Orchestrate a full Withings data sync for a user
 * @param {number} userId - The ID of the user to sync data for
 * @param {string} syncType - 'manual' or 'scheduled'
 * @param {string} [customStartDate] - Optional start date (YYYY-MM-DD)
 * @param {string} [customEndDate] - Optional end date (YYYY-MM-DD)
 * @param {string} [dataSource] - Optional data source ('local' vs 'withings')
 * @param {boolean} [saveMockData] - Optional flag to capture raw API responses
 */
async function syncWithingsData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  syncType = 'manual',
  customStartDate: string | null = null,
  customEndDate: string | null = null,
  dataSource: string | null = null,
  saveMockData = false
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let startDate: any, endDate: any;
  const tz = await loadUserTimezone(userId);
  const today = todayInZone(tz);
  if (customStartDate) {
    startDate = customStartDate;
    endDate = customEndDate || today;
  } else if (syncType === 'manual') {
    endDate = today;
    startDate = addDays(today, -7);
  } else if (syncType === 'scheduled') {
    endDate = today;
    startDate = addDays(today, -7);
  } else {
    throw new Error("Invalid syncType. Must be 'manual' or 'scheduled'.");
  }

  const startDateYMD = startDate;
  const endDateYMD = addDays(endDate, 1);
  const { start: startDateUtc, end: endDateUtc } = dayRangeToUtcRange(
    startDate,
    endDate,
    tz
  );
  const startDateUnix = Math.floor(startDateUtc.getTime() / 1000);
  const nowUnix = Math.floor(Date.now() / 1000);
  const endDateUnix = Math.min(
    Math.floor(endDateUtc.getTime() / 1000),
    nowUnix
  );
  const withingsDataSource = dataSource || 'withings';
  setMockDataContext({ dataSource, saveMockData });
  log(
    'info',
    `[withingsService] Starting Withings sync (${syncType}) for user ${userId}. Loading from: ${withingsDataSource}`
  );
  if (withingsDataSource === 'local') {
    log(
      'info',
      `[withingsService] Replaying Withings sync from raw diagnostic bundle for user ${userId}`
    );
    const bundle = loadRawBundle('withings');
    if (!bundle || !bundle.responses) {
      throw new Error(
        'Raw diagnostic bundle not found. Run a sync with "Sync and save ' +
          'this sync\'s raw responses" selected first to capture one.'
      );
    }
    const responses = bundle.responses;
    try {
      log('debug', `[withingsService] Processing raw data for ${userId}...`);
      if (responses['raw_measures']) {
        await withingsDataProcessor.processWithingsMeasures(
          userId,
          userId,
          responses['raw_measures'].data.body?.measuregrps || [],
          tz
        );
      }
      if (responses['raw_heart']) {
        await withingsDataProcessor.processWithingsHeartData(
          userId,
          userId,
          responses['raw_heart'].data.body?.series || [],
          tz
        );
      }
      if (responses['raw_sleep']) {
        await withingsDataProcessor.processWithingsSleepData(
          userId,
          userId,
          responses['raw_sleep'].data.body?.series || [],
          responses['raw_sleep_summary']?.data.body?.series || [],
          tz
        );
      }
      if (responses['raw_workouts']) {
        await withingsDataProcessor.processWithingsWorkouts(
          userId,
          userId,
          responses['raw_workouts'].data.body?.series || []
        );
      }
      if (responses['raw_activity']) {
        await withingsDataProcessor.processWithingsActivity(
          userId,
          userId,
          responses['raw_activity'].data.body?.activities || []
        );
      }
      // Update last_sync_at
      const client = await getSystemClient();
      try {
        await client.query(
          "UPDATE external_data_providers SET last_sync_at = NOW() WHERE user_id = $1 AND provider_type = 'withings'",
          [userId]
        );
      } finally {
        client.release();
      }
      log(
        'info',
        `[withingsService] Withings sync from raw bundle completed for user ${userId}.`
      );
      return {
        success: true,
        source: 'local_raw_replay',
        bundle_updated: bundle.last_updated,
        failedRequiredFetches: [],
      };
    } catch (error) {
      log(
        'error',
        `[withingsService] Error replaying Withings data from raw bundle for user ${userId}:`,
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message
      );
      throw error;
    }
  }
  try {
    log(
      'info',
      `[withingsService] Fetching live Withings data for user ${userId}`
    );
    const failedRequiredFetches: string[] = [];
    // Helper to safely fetch raw data (logging is handled inside the integration methods)
    async function safeFetch<T>(
      dataType: string,
      fetchFn: () => Promise<T>,
      required = false
    ): Promise<T | null> {
      try {
        return await fetchFn();
      } catch (error) {
        if (required && !isPermissionRejection(error)) {
          failedRequiredFetches.push(dataType);
        }
        log(
          'warn',
          // @ts-expect-error TS(2571): Object is of type 'unknown'.
          `[withingsService] Failed to fetch ${dataType} for user ${userId}: ${error.message}`
        );
        return null; // Return null so we can continue with other data types
      }
    }
    // 1. Fetch EVERYTHING first (The Safe Phase)
    log('debug', '[withingsService] Phase 1: Capturing raw API responses...');
    const bundle = {
      measures: await safeFetch(
        'raw_measures',
        () =>
          withingsIntegrationService.fetchMeasuresData(
            userId,
            startDateUnix,
            endDateUnix
          ),
        true
      ),
      heart: await safeFetch('raw_heart', () =>
        withingsIntegrationService.fetchHeartData(
          userId,
          startDateUnix,
          endDateUnix
        )
      ),
      sleep: await safeFetch('raw_sleep', () =>
        withingsIntegrationService.fetchSleepData(
          userId,
          startDateUnix,
          endDateUnix
        )
      ),
      sleep_summary: await safeFetch('raw_sleep_summary', () =>
        withingsIntegrationService.fetchSleepSummaryData(
          userId,
          startDateYMD,
          endDateYMD
        )
      ),
      workouts: await safeFetch('raw_workouts', () =>
        withingsIntegrationService.fetchWorkoutsData(
          userId,
          startDateYMD,
          endDateYMD
        )
      ),
      activity: await safeFetch('raw_activity', () =>
        withingsIntegrationService.fetchActivityData(
          userId,
          startDateYMD,
          endDateYMD
        )
      ),
    };
    // 2. Process EVERYTHING second (The Action Phase)
    log('debug', '[withingsService] Phase 2: Processing captured data...');
    if (bundle.measures) {
      await withingsDataProcessor.processWithingsMeasures(
        userId,
        userId,
        bundle.measures,
        tz
      );
    }
    if (bundle.heart) {
      await withingsDataProcessor.processWithingsHeartData(
        userId,
        userId,
        bundle.heart,
        tz
      );
    }
    // The sleep processor replaces every Withings entry in the range, so a
    // failed summary fetch would leave stage-only entries without the scores.
    if (bundle.sleep_summary === null) {
      log(
        'warn',
        `[withingsService] Sleep summary fetch failed for user ${userId}; stored Withings sleep left as it is for this run.`
      );
    } else if (bundle.sleep || bundle.sleep_summary) {
      await withingsDataProcessor.processWithingsSleepData(
        userId,
        userId,
        bundle.sleep || [],
        bundle.sleep_summary || [],
        tz
      );
    }
    if (bundle.workouts) {
      await withingsDataProcessor.processWithingsWorkouts(
        userId,
        userId,
        bundle.workouts
      );
    }
    if (bundle.activity) {
      await withingsDataProcessor.processWithingsActivity(
        userId,
        userId,
        bundle.activity
      );
    }
    // Update last_sync_at, unless a required fetch failed
    if (failedRequiredFetches.length === 0) {
      const client = await getSystemClient();
      try {
        await client.query(
          "UPDATE external_data_providers SET last_sync_at = NOW() WHERE user_id = $1 AND provider_type = 'withings'",
          [userId]
        );
      } finally {
        client.release();
      }
    } else {
      log(
        'warn',
        `[withingsService] Withings sync for user ${userId} is incomplete (failed required fetches: ${failedRequiredFetches.join(', ')}); last_sync_at not updated.`
      );
    }
    log(
      'info',
      `[withingsService] Full Withings live sync completed for user ${userId}.`
    );
    return { success: true, source: 'live_api', failedRequiredFetches };
  } catch (error) {
    log(
      'error',
      `[withingsService] Error during full Withings sync for user ${userId}:`,
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message
    );
    throw error;
  }
}
export { syncWithingsData };
export default {
  syncWithingsData,
};
