/**
 * Liftosaur integration service. Talks to the Liftosaur REST API v1
 * (https://www.liftosaur.com/api/v1) using the user's Liftosaur API key
 * (`lftsk_...`, stored encrypted in external_data_providers.encrypted_app_key),
 * parses the returned Liftohistory text records, and persists them through
 * liftosaurDataProcessor. Mirrors the Hevy service
 * (integrations/hevy/hevyService.ts) for provider lookup, pagination, status,
 * and last-sync bookkeeping.
 */
import axios, { AxiosError } from 'axios';
import { getSystemClient } from '../../db/poolManager.js';
import { decrypt, ENCRYPTION_KEY } from '../../security/encryption.js';
import { log } from '../../config/logging.js';
import { logRawResponse } from '../../utils/diagnosticLogger.js';
import { loadUserTimezone } from '../../utils/timezoneLoader.js';
import {
  addDays,
  dayToUtcRange,
  instantToDay,
  todayInZone,
} from '@workspace/shared';
import { parseLiftohistory } from './liftohistoryParser.js';
import liftosaurDataProcessor, {
  type LiftosaurCleanupRange,
} from './liftosaurDataProcessor.js';
import {
  LiftosaurApiEnvelope,
  LiftosaurHistoryResponseData,
  LiftosaurProviderStatus,
  LiftosaurSyncResult,
  getValidatedLiftosaurBaseUrl,
} from './liftosaurTypes.js';
import { importMeasurementsFromLiftosaur } from './liftosaurMeasurementsService.js';
import { resolveLiftosaurMuscles } from './liftosaurMuscles.js';
import { attachHeartRateToImportedWorkouts } from '../../services/importedWorkoutHeartRate.js';

const HISTORY_PAGE_SIZE = 200; // Liftosaur API cap

interface ProviderRow {
  id: string;
  is_active: boolean;
  last_sync_at: Date | null;
  encrypted_app_key: string | null;
  app_key_iv: string | null;
  app_key_tag: string | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Resolve the Liftosaur API key for a provider instance.
 */
async function getLiftosaurApiKey(
  userId: string,
  providerId?: string
): Promise<string> {
  const client = await getSystemClient();
  try {
    let query = `SELECT encrypted_app_key, app_key_iv, app_key_tag
                 FROM external_data_providers
                 WHERE user_id = $1 AND provider_type = 'liftosaur'`;
    const params: string[] = [userId];
    if (providerId) {
      query += ' AND id = $2';
      params.push(providerId);
    } else {
      query += ' ORDER BY is_active DESC, created_at DESC LIMIT 1';
    }
    const result = (await client.query(query, params)) as {
      rows: ProviderRow[];
    };
    if (result.rows.length === 0) {
      throw new Error('Liftosaur provider not found.');
    }
    const { encrypted_app_key, app_key_iv, app_key_tag } = result.rows[0]!;
    if (!encrypted_app_key || !app_key_iv || !app_key_tag) {
      throw new Error('Liftosaur API key is missing for this provider.');
    }
    const decrypted = await decrypt(
      encrypted_app_key,
      app_key_iv,
      app_key_tag,
      ENCRYPTION_KEY
    );
    if (typeof decrypted !== 'string' || decrypted === '') {
      throw new Error('Failed to decrypt the stored Liftosaur API key.');
    }
    return decrypted;
  } finally {
    client.release();
  }
}

/**
 * Resolve a Liftosaur provider id for a user (prefers active rows).
 */
async function getLiftosaurProviderId(userId: string): Promise<string | null> {
  const client = await getSystemClient();
  try {
    const result = (await client.query(
      `SELECT id FROM external_data_providers
       WHERE user_id = $1 AND provider_type = 'liftosaur'
       ORDER BY is_active DESC, created_at DESC LIMIT 1`,
      [userId]
    )) as { rows: { id: string }[] };
    return result.rows[0]?.id ?? null;
  } finally {
    client.release();
  }
}

/**
 * Fetch one page of history records from the Liftosaur API.
 */
async function getHistoryPage(
  userId: string,
  providerId: string,
  params: {
    startDate?: string;
    endDate?: string;
    cursor?: number;
  }
): Promise<LiftosaurHistoryResponseData> {
  const apiKey = await getLiftosaurApiKey(userId, providerId);
  try {
    const response = await axios.get<
      LiftosaurApiEnvelope<LiftosaurHistoryResponseData>
    >(`${getValidatedLiftosaurBaseUrl()}/api/v1/history`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      params: {
        ...(params.startDate ? { startDate: params.startDate } : {}),
        ...(params.endDate ? { endDate: params.endDate } : {}),
        ...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
        limit: HISTORY_PAGE_SIZE,
      },
      timeout: 10000,
    });
    logRawResponse(
      'liftosaur',
      `raw_history_page${params.cursor ?? ''}`,
      response.data
    );
    return response.data.data ?? { records: [], hasMore: false };
  } catch (error) {
    log(
      'error',
      `Error fetching Liftosaur history for user ${userId}: ${errorMessage(error)}`
    );
    throw error;
  }
}

/**
 * Extract a machine-readable reason from a Liftosaur API error so routes can
 * surface friendly messages (invalid key vs. missing subscription).
 */
export function liftosaurErrorReason(error: unknown): {
  status: number;
  code: string;
} {
  const axiosError = error as AxiosError<{ error?: { code?: string } }>;
  const status = axiosError?.response?.status ?? 0;
  const code = axiosError?.response?.data?.error?.code ?? '';
  return { status, code };
}

/**
 * Synchronize Liftosaur data for a user.
 *
 * @param fullSync  Fetch the entire history (ignores the 7-day window).
 * @param providerId Optional provider id (recommended).
 * @param startDate Optional calendar-day start (YYYY-MM-DD, user timezone).
 * @param endDate   Optional calendar-day end (YYYY-MM-DD, user timezone).
 */
async function syncLiftosaurData(
  userId: string,
  createdByUserId: string,
  fullSync = false,
  providerId?: string,
  startDate?: string | null,
  endDate?: string | null
): Promise<LiftosaurSyncResult> {
  const tz = await loadUserTimezone(userId);
  log(
    'info',
    `Starting Liftosaur ${fullSync ? 'FULL' : 'INCREMENTAL'} synchronization for user ${userId}${startDate ? ` from ${startDate}` : ''}${endDate ? ` to ${endDate}` : ''}...`
  );

  const resolvedProviderId =
    providerId ?? (await getLiftosaurProviderId(userId));
  if (!resolvedProviderId) {
    throw new Error('Liftosaur provider not found.');
  }

  // Calendar-day ranges are converted to UTC instants in the user's timezone so
  // the Liftosaur API filters by the same day the user sees in the UI.
  let startInstant: string | undefined;
  let endInstant: string | undefined;
  // The days this sync reconciles: Liftosaur rows on them that are not
  // re-sent were deleted in Liftosaur. A full sync has no window, so it
  // reconciles the days between its first and last fetched workout.
  let syncDays: LiftosaurCleanupRange | undefined;
  if (startDate && endDate) {
    const range = dayRangeToInstants(startDate, endDate, tz);
    startInstant = range.start;
    endInstant = range.end;
    syncDays = { startDate, endDate };
  }

  // An incremental sync covers the last 7 days: recent enough to pick up
  // workouts edited, added late or deleted in Liftosaur, which the history
  // API has no change timestamp for. Liftosaur filters by startDate, so only
  // those workouts are fetched and re-applied, not the whole history.
  const cutoffMs = fullSync ? 0 : Date.now() - 7 * 24 * 60 * 60 * 1000;
  if (!fullSync && startInstant === undefined) {
    // Fetch whole days, from the start of the user's day 7 calendar days ago
    // (calendar days, so a clock change cannot shorten the window), so every
    // workout on a reconciled day is fetched before anything is deleted.
    const today = todayInZone(tz);
    const startDay = addDays(today, -7);
    startInstant = dayToUtcRange(startDay, tz).start.toISOString();
    syncDays = { startDate: startDay, endDate: today };
  }

  const allWorkouts = [];
  let skippedCount = 0;
  let cursor: number | undefined;
  let hasMore = true;
  // Only a fetch that ended with Liftosaur reporting no more pages shows
  // which workouts are gone. Any other stop leaves rows alone.
  let fetchComplete = false;
  // A record that did not parse cleanly may hide a workout (or shift the
  // positions entry ids depend on), so its absence proves nothing either.
  let parseComplete = true;

  while (hasMore) {
    const page = await getHistoryPage(userId, resolvedProviderId, {
      startDate: startInstant,
      endDate: endInstant,
      cursor,
    });
    const records = page.records ?? [];
    if (records.length === 0) {
      fetchComplete = !page.hasMore;
      break;
    }

    for (const record of records) {
      const parsed = parseLiftohistory(record.text);
      for (const err of parsed.errors) {
        log(
          'warn',
          `[liftosaurService] Record ${record.id} line ${err.line}: ${err.message}`
        );
        skippedCount += 1;
        parseComplete = false;
      }
      // Each history record is one workout, identified by Liftosaur's record
      // id, which stays the same when its start time is edited in Liftosaur.
      // A record holding more than one would need ids of its own; rather than
      // guess them, import the first, say so, and delete nothing this sync.
      if (parsed.workouts.length > 1) {
        log(
          'warn',
          `[liftosaurService] Record ${record.id} holds ${parsed.workouts.length} workouts; importing the first only.`
        );
        parseComplete = false;
      }
      const [parsedWorkout] = parsed.workouts;
      if (parsedWorkout) {
        allWorkouts.push({ ...parsedWorkout, id: record.id });
      }
    }

    // Liftosaur applies the date range itself, so follow hasMore. A provider
    // that keeps reporting hasMore without moving the cursor would re-fetch
    // the same page forever, so stop when the cursor does not advance.
    hasMore = !!page.hasMore;
    if (!hasMore) {
      fetchComplete = true;
    }
    if (
      hasMore &&
      (page.nextCursor === undefined || page.nextCursor === cursor)
    ) {
      log(
        'warn',
        `[liftosaurService] Liftosaur reported more history for user ${userId} without advancing the cursor; stopping pagination.`
      );
      hasMore = false;
    }
    cursor = page.nextCursor;
  }

  log(
    'debug',
    `[liftosaurService] Parsed ${allWorkouts.length} workouts for user ${userId}.`
  );
  const apiKey = await getLiftosaurApiKey(userId, resolvedProviderId);

  if (!fetchComplete) {
    log(
      'warn',
      `[liftosaurService] Liftosaur history fetch for user ${userId} ended before the last page; importing what was fetched without deleting anything.`
    );
  }
  if (fetchComplete && !parseComplete) {
    log(
      'warn',
      `[liftosaurService] Some Liftosaur records for user ${userId} did not parse; importing the rest without deleting anything.`
    );
  }
  const cleanup = fetchComplete && parseComplete ? syncDays : null;
  // With a window, process even an empty fetch: the only workout in the
  // window may have been deleted in Liftosaur.
  let workoutsFailed = 0;
  if (allWorkouts.length > 0 || cleanup) {
    // Muscles come from Liftosaur's program-stats endpoint, asked only for
    // exercises that do not have any yet (see liftosaurMuscles.ts).
    ({ workoutsFailed } = await liftosaurDataProcessor.processLiftosaurWorkouts(
      userId,
      createdByUserId,
      allWorkouts,
      tz,
      cleanup,
      (names) => resolveLiftosaurMuscles(apiKey, names)
    ));
  }
  const workoutsImported = allWorkouts.length - workoutsFailed;
  // Liftosaur records no heart rate; fill it in from a tracker's stored
  // readings. Re-run on every sync of these days, so readings that arrive
  // later are picked up. Best effort: it never fails the sync.
  const workoutDays = allWorkouts
    .map((workout) => instantToDay(new Date(workout.date), tz))
    .sort();
  const heartRateDays =
    syncDays ??
    (workoutDays.length > 0
      ? {
          startDate: workoutDays[0]!,
          endDate: workoutDays[workoutDays.length - 1]!,
        }
      : null);
  if (heartRateDays) {
    await attachHeartRateToImportedWorkouts(
      userId,
      heartRateDays.startDate,
      heartRateDays.endDate
    );
  }
  if (workoutsFailed > 0) {
    log(
      'warn',
      `[liftosaurService] ${workoutsFailed} Liftosaur workouts could not be saved for user ${userId}.`
    );
  }

  // 2. Ingest measurements from Liftosaur into SparkyFitness
  let measurementsImported = 0;
  let measurementsFailed = false;
  try {
    const measurements = await importMeasurementsFromLiftosaur(
      userId,
      createdByUserId,
      apiKey,
      tz,
      cutoffMs
    );
    measurementsImported = measurements.imported;
    log(
      'info',
      `[liftosaurService] Imported ${measurementsImported} measurement records for user ${userId}.`
    );
    if (measurements.failedKeys.length > 0) {
      log(
        'warn',
        `[liftosaurService] Liftosaur measurement keys failed for user ${userId}: ${measurements.failedKeys.join(', ')}`
      );
      measurementsFailed = true;
    }
    if (measurements.failedRecords > 0) {
      log(
        'warn',
        `[liftosaurService] ${measurements.failedRecords} Liftosaur measurement records could not be saved for user ${userId}.`
      );
      measurementsFailed = true;
    }
  } catch (mErr) {
    log(
      'error',
      `[liftosaurService] Error importing measurements for user ${userId}: ${errorMessage(mErr)}`
    );
    measurementsFailed = true;
  }

  // The scheduler reads last_sync_at to decide when a daily sync is due, so a
  // sync whose history fetch stopped early, that could not save a workout or
  // whose measurements failed leaves it alone to be retried next tick.
  if (fetchComplete && workoutsFailed === 0 && !measurementsFailed) {
    const client = await getSystemClient();
    try {
      await client.query(
        `UPDATE external_data_providers
         SET last_sync_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND user_id = $2`,
        [resolvedProviderId, userId]
      );
    } finally {
      client.release();
    }
  } else {
    log(
      'warn',
      `[liftosaurService] Liftosaur sync for user ${userId} did not import all ${!fetchComplete ? 'history' : workoutsFailed > 0 ? 'workouts' : 'measurements'}; last_sync_at not updated.`
    );
  }

  const totalProcessed = workoutsImported + measurementsImported;

  log(
    'info',
    `Liftosaur synchronization completed for user ${userId}. Total imported: ${totalProcessed} (${workoutsImported} workouts, ${measurementsImported} measurements)`
  );
  return {
    success: true,
    processedCount: totalProcessed,
    parsedCount: workoutsImported,
    skippedCount,
    workoutsImported,
    workoutsFailed,
    measurementsImported,
    source: 'live_api',
  };
}

/**
 * Connection status for a user's Liftosaur provider.
 */
async function getStatus(
  userId: string,
  providerId?: string
): Promise<LiftosaurProviderStatus> {
  const client = await getSystemClient();
  try {
    let query = `SELECT is_active, last_sync_at
       FROM external_data_providers
       WHERE user_id = $1 AND provider_type = 'liftosaur'`;
    const params: string[] = [userId];
    if (providerId) {
      query += ' AND id = $2';
      params.push(providerId);
    } else {
      query += ' ORDER BY is_active DESC, created_at DESC LIMIT 1';
    }
    const result = (await client.query(query, params)) as {
      rows: ProviderRow[];
    };
    const row = result.rows[0];
    if (!row) {
      return { connected: false, lastSyncAt: null };
    }
    return {
      connected: row.is_active,
      lastSyncAt: row.last_sync_at ? row.last_sync_at.toISOString() : null,
    };
  } finally {
    client.release();
  }
}

/**
 * Disconnect a user's Liftosaur provider: revokes the API key usage by
 * deactivating the provider row (the stored key is retained so a later
 * reconnect can re-enable it without re-entering credentials).
 */
async function disconnect(
  userId: string,
  providerId?: string
): Promise<boolean> {
  const client = await getSystemClient();
  try {
    const resolvedProviderId =
      providerId ?? (await getLiftosaurProviderId(userId));
    if (!resolvedProviderId) {
      return false;
    }
    const result = await client.query(
      `UPDATE external_data_providers
       SET is_active = FALSE, updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [resolvedProviderId, userId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

function dayRangeToInstants(
  startDate: string,
  endDate: string,
  tz: string
): { start: string; end: string } {
  const { start } = dayToUtcRange(startDate, tz);
  const { end } = dayToUtcRange(endDate, tz);
  return { start: start.toISOString(), end: end.toISOString() };
}

export { getLiftosaurApiKey };
export { getLiftosaurProviderId };
export { syncLiftosaurData };
export { getStatus };
export { disconnect };
export { getValidatedLiftosaurBaseUrl };
export default {
  getLiftosaurApiKey,
  getLiftosaurProviderId,
  syncLiftosaurData,
  getStatus,
  disconnect,
  getValidatedLiftosaurBaseUrl,
};
