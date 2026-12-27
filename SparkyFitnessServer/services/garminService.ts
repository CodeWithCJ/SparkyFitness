import { setMockDataContext } from '../utils/mockDataContext.js';
import { log } from '../config/logging.js';
import garminConnectService from '../integrations/garminconnect/garminConnectService.js';
import { parseGarminHealthMeasurements } from '../integrations/garminconnect/garminMeasurementMapping.js';
import { subtractPushedWater } from '../integrations/garminconnect/garminWaterPush.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { todayInZone, addDays } from '@workspace/shared';
import measurementService from './measurementService.js';
import type { GarminSyncResult } from './garminSyncResult.js';

import {
  mapGarminExerciseCategory,
  formatExerciseName,
  getOrCreateGarminExercise,
} from './garmin/garminExerciseMapper.js';

import {
  processActivitiesAndWorkouts,
  processGarminWorkoutSession,
  processGarminWorkoutDefinition,
  processGarminSimpleActivity,
} from './garmin/garminActivityProcessor.js';

import {
  processGarminHealthAndWellnessData,
  processGarminSleepData,
  processGarminNutritionData,
} from './garmin/garminHealthProcessor.js';

/** Garmin answered 429: the failure carries that status or names the limit. */
function isGarminRateLimit(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const cause = error.cause as { response?: { status?: unknown } } | undefined;
  return cause?.response?.status === 429 || /rate limit/i.test(error.message);
}

/**
 * Helper to process and persist a single chunk of Health and Wellness data.
 */
async function processHealthChunk(
  userId: string,
  healthData: Record<string, Array<Record<string, unknown>>>,
  startDate: string,
  endDate: string
) {
  const processedGarminHealthData = await processGarminHealthAndWellnessData(
    userId,
    userId,
    healthData,
    startDate,
    endDate
  );

  // Garmin's hydration total includes the water this app sent it; only what
  // was logged on Garmin is stored as Garmin water.
  const measurementData = Array.isArray(healthData.hydration)
    ? {
        ...healthData,
        hydration:
          (await subtractPushedWater(userId, healthData.hydration)) ?? [],
      }
    : healthData;
  const processedHealthData = parseGarminHealthMeasurements(measurementData);

  let measurementServiceResult = {};
  if (processedHealthData.length > 0) {
    measurementServiceResult = await measurementService.processHealthData(
      processedHealthData,
      userId,
      userId
    );
  }

  let processedSleepData = {};
  if (
    healthData &&
    Array.isArray(healthData.sleep) &&
    healthData.sleep.length > 0
  ) {
    processedSleepData = await processGarminSleepData(
      userId,
      userId,
      healthData.sleep,
      startDate,
      endDate
    );
  }

  return {
    processedGarminHealthData,
    measurementServiceResult,
    processedSleepData,
    processedEntries: processedHealthData.length,
  };
}

/**
 * How many days before today the hourly scheduled sync re-requests.
 *
 * A watch that only reaches Garmin Connect after a day's last scheduled pull
 * (phone in a drawer, no Bluetooth contact overnight) would otherwise leave
 * that day frozen at a partial figure, because the scheduled sync used to ask
 * for today only. Re-pulling a short window each run lets the next hourly
 * sync correct it; the per-chunk upserts are idempotent so the extra days
 * are cheap.
 */
const SCHEDULED_SYNC_LOOKBACK_DAYS = 3;

/**
 * Main orchestrator for syncing all Garmin telemetry and health data streams for a given user.
 * Processes and persists data incrementally chunk-by-chunk to prevent memory bloating, socket timeouts,
 * and loss of partial sync progress.
 */
async function syncGarminData(
  userId: string,
  syncType = 'manual',
  customStartDate: string | null = null,
  customEndDate: string | null = null,
  dataSource?: string,
  saveMockData?: boolean
) {
  setMockDataContext({ dataSource, saveMockData });
  let startDate: string, endDate: string;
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
    startDate = addDays(today, -SCHEDULED_SYNC_LOOKBACK_DAYS);
  } else {
    throw new Error("Invalid syncType. Must be 'manual' or 'scheduled'.");
  }

  log(
    'info',
    `[garminService] Starting Garmin sync (${syncType}) for user ${userId} from ${startDate} to ${endDate}.`
  );

  const chunks = garminConnectService.getGarminDateChunks(
    startDate,
    endDate,
    7
  );
  log(
    'info',
    `[garminService] Range ${startDate} to ${endDate} split into ${chunks.length} incremental chunks.`
  );

  const results: GarminSyncResult = {
    health: null,
    activities: null,
    nutrition: null,
  };

  let totalProcessedHealth = 0;
  let totalProcessedActivities = 0;
  let totalFailedDefinitions = 0;
  let totalProcessedNutrition = 0;
  let lastHealthResult: Record<string, unknown> | null = null;
  const healthErrors: string[] = [];
  const activityErrors: string[] = [];
  const nutritionErrors: string[] = [];
  // Once Garmin has refused the activities request, asking again for the next
  // chunk only counts against the same limit, so the rest are skipped.
  let activitiesRateLimited = false;

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    log(
      'info',
      `[garminService] Processing chunk ${i + 1}/${chunks.length} (${chunk.start} to ${chunk.end}) for user ${userId}...`
    );

    // Phase 1: Health and Wellness for this chunk
    try {
      const healthData =
        await garminConnectService.fetchGarminHealthAndWellnessChunk(
          userId,
          chunk.start,
          chunk.end,
          []
        );
      const healthChunkResult = await processHealthChunk(
        userId,
        healthData.data,
        chunk.start,
        chunk.end
      );
      totalProcessedHealth += healthChunkResult.processedEntries || 0;
      lastHealthResult = healthChunkResult;
    } catch (healthError: unknown) {
      const errMsg =
        healthError instanceof Error
          ? healthError.message
          : String(healthError);
      log(
        'error',
        `[garminService] Error during health sync for chunk ${chunk.start} to ${chunk.end}:`,
        errMsg
      );
      healthErrors.push(`[${chunk.start}..${chunk.end}]: ${errMsg}`);
    }

    // Phase 2: Activities and Workouts for this chunk
    if (activitiesRateLimited) {
      activityErrors.push(
        `[${chunk.start}..${chunk.end}]: skipped, Garmin's rate limit was hit earlier in this sync`
      );
    } else {
      try {
        const activitiesData =
          await garminConnectService.fetchGarminActivitiesAndWorkoutsChunk(
            userId,
            chunk.start,
            chunk.end
          );
        const actResult = await processActivitiesAndWorkouts(
          userId,
          activitiesData,
          chunk.start,
          chunk.end,
          tz
        );
        totalProcessedActivities += actResult.processedEntries;
        totalFailedDefinitions += actResult.failedDefinitions;
      } catch (activitiesError: unknown) {
        const errMsg =
          activitiesError instanceof Error
            ? activitiesError.message
            : String(activitiesError);
        log(
          'error',
          `[garminService] Error during activities sync for chunk ${chunk.start} to ${chunk.end}:`,
          errMsg
        );
        activityErrors.push(`[${chunk.start}..${chunk.end}]: ${errMsg}`);
        if (isGarminRateLimit(activitiesError)) {
          activitiesRateLimited = true;
        }
      }
    }

    // Phase 3: Nutrition Diary for this chunk
    try {
      const nutritionData =
        await garminConnectService.fetchGarminNutritionDiaryChunk(
          userId,
          chunk.start,
          chunk.end
        );
      const nutrResult = await processGarminNutritionData(
        userId,
        nutritionData.nutrition_data,
        chunk.start,
        chunk.end
      );
      totalProcessedNutrition += nutrResult.processedEntries;
    } catch (nutritionError: unknown) {
      const errMsg =
        nutritionError instanceof Error
          ? nutritionError.message
          : String(nutritionError);
      log(
        'error',
        `[garminService] Error during nutrition sync for chunk ${chunk.start} to ${chunk.end}:`,
        errMsg
      );
      nutritionErrors.push(`[${chunk.start}..${chunk.end}]: ${errMsg}`);
    }
  }

  // Finalize Phase 1 result
  if (healthErrors.length === chunks.length) {
    results.health = { error: healthErrors.join('; ') };
  } else {
    results.health = {
      ...(lastHealthResult || {}),
      processedEntries: totalProcessedHealth,
      ...(healthErrors.length > 0 ? { partialErrors: healthErrors } : {}),
    };
  }

  // Finalize Phase 2 result
  if (activityErrors.length === chunks.length) {
    results.activities = { error: activityErrors.join('; ') };
  } else {
    results.activities = {
      processedEntries: totalProcessedActivities,
      ...(activityErrors.length > 0 || totalFailedDefinitions > 0
        ? {
            partialErrors: [
              ...activityErrors,
              ...(totalFailedDefinitions > 0
                ? [`${totalFailedDefinitions} workout definition(s) failed`]
                : []),
            ],
          }
        : {}),
    };
  }

  // Finalize Phase 3 result
  if (nutritionErrors.length === chunks.length) {
    results.nutrition = { error: nutritionErrors.join('; ') };
  } else {
    results.nutrition = {
      processedEntries: totalProcessedNutrition,
      ...(nutritionErrors.length > 0 ? { partialErrors: nutritionErrors } : {}),
    };
  }

  log('info', `[garminService] Full Garmin sync completed for user ${userId}.`);
  return results;
}

export {
  processActivitiesAndWorkouts,
  processGarminWorkoutSession,
  processGarminWorkoutDefinition,
  processGarminSimpleActivity,
  processGarminSleepData,
  processGarminHealthAndWellnessData,
  processGarminNutritionData,
  syncGarminData,
  mapGarminExerciseCategory,
  formatExerciseName,
  getOrCreateGarminExercise,
};

export default {
  processActivitiesAndWorkouts,
  processGarminWorkoutSession,
  processGarminWorkoutDefinition,
  processGarminSimpleActivity,
  processGarminSleepData,
  processGarminHealthAndWellnessData,
  processGarminNutritionData,
  syncGarminData,
  mapGarminExerciseCategory,
  formatExerciseName,
  getOrCreateGarminExercise,
};
