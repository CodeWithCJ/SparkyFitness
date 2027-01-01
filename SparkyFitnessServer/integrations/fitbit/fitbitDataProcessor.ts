import measurementRepository from '../../models/measurementRepository.js';
import exerciseEntryRepository from '../../models/exerciseEntry.js';
import exerciseRepository from '../../models/exercise.js';
import sleepRepository from '../../models/sleepRepository.js';
import { log } from '../../config/logging.js';
import { saveDailyVo2Max } from '../../utils/vo2MaxDailySummary.js';
import { localDateToDay, todayInZone } from '@workspace/shared';
/**
 * Helper to parse Fitbit local time string with a provided offset
 * @param {string} localTimeStr - e.g. "2023-10-27T10:00:00.000"
 * @param {number} offsetMs - Offset from UTC in milliseconds
 * @returns {string} - ISO string in UTC
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseFitbitTime(localTimeStr: any, offsetMs = 0) {
  if (!localTimeStr) return null;
  // If it already has an offset or 'Z', return as is
  if (localTimeStr.includes('Z') || /[+-]\d{2}:?\d{2}$/.test(localTimeStr)) {
    return new Date(localTimeStr).toISOString();
  }
  // Append the offset to the string if it's a simple ISO-like string.
  const sign = offsetMs >= 0 ? '+' : '-';
  const absOffset = Math.abs(offsetMs);
  const hours = Math.floor(absOffset / 3600000)
    .toString()
    .padStart(2, '0');
  const minutes = Math.floor((absOffset % 3600000) / 60000)
    .toString()
    .padStart(2, '0');
  const offsetStr = `${sign}${hours}:${minutes}`;
  // Fitbit format is sometimes "2023-10-27 10:00:00" or "2023-10-27T10:00:00"
  const normalizedStr = localTimeStr.replace(' ', 'T');
  return new Date(`${normalizedStr}${offsetStr}`).toISOString();
}
/**
 * Process Fitbit profile data (for height)
 */
async function processFitbitProfile(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any,
  date = null,
  timezone = 'UTC'
) {
  if (!data || !data.user) return;
  const height = data.user.height;
  // Fitbit Profile API height is typically returned in Centimeters by default.
  // We will treat it as CM to avoid double-conversion issues.
  const syncDate = date || todayInZone(timezone);
  await measurementRepository.upsertCheckInMeasurements(
    userId,
    createdByUserId,
    syncDate,
    { height },
    'Fitbit'
  );
  log(
    'info',
    `Upserted Fitbit height for user ${userId}: ${height} cm on ${syncDate}.`
  );
}
/**
 * Process Fitbit heart rate data
 */

async function processFitbitHeartRate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
) {
  if (
    !data ||
    !data['activities-heart'] ||
    data['activities-heart'].length === 0
  ) {
    log('info', `No Fitbit heart rate data to process for user ${userId}.`);
    return;
  }
  for (const entry of data['activities-heart']) {
    const entryDate = entry.dateTime;
    const restingHeartRate = entry.value.restingHeartRate;
    if (restingHeartRate) {
      await upsertCustomMeasurementLogic(userId, createdByUserId, {
        categoryName: 'Resting Heart Rate',
        value: restingHeartRate,
        unit: 'bpm',
        entryDate: entryDate,
        entryHour: 0,
        entryTimestamp: new Date(entryDate).toISOString(),
        frequency: 'Daily',
      });
      log(
        'info',
        `Upserted Fitbit resting heart rate for user ${userId} on ${entryDate}.`
      );
    }
  }
}
/**
 * Process Fitbit steps data
 */

async function processFitbitSteps(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
) {
  if (
    !data ||
    !data['activities-steps'] ||
    data['activities-steps'].length === 0
  ) {
    log('info', `No Fitbit steps data to process for user ${userId}.`);
    return;
  }
  for (const entry of data['activities-steps']) {
    const entryDate = entry.dateTime;
    const steps = parseInt(entry.value, 10);
    if (!isNaN(steps)) {
      await measurementRepository.upsertStepData(
        userId,
        createdByUserId,
        steps,
        entryDate,
        'Fitbit'
      );
      log('info', `Upserted Fitbit steps for user ${userId} on ${entryDate}.`);
    }
  }
}
/**
 * Process Fitbit weight data
 */

async function processFitbitWeight(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
) {
  if (!data || !data.weight || data.weight.length === 0) {
    log('info', `No Fitbit weight data to process for user ${userId}.`);
    return;
  }
  for (const entry of data.weight) {
    const entryDate = entry.date;
    const weight = entry.weight;
    await measurementRepository.upsertCheckInMeasurements(
      userId,
      createdByUserId,
      entryDate,
      { weight },
      'Fitbit'
    );
    log(
      'info',
      `Upserted Fitbit weight for user ${userId} on ${entryDate}: ${weight} kg.`
    );
  }
}
/**
 * Process Fitbit body fat data
 */

async function processFitbitBodyFat(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
) {
  if (!data || !data.fat || data.fat.length === 0) return;
  for (const entry of data.fat) {
    const entryDate = entry.date;
    const fat = entry.fat;
    if (fat) {
      await measurementRepository.upsertCheckInMeasurements(
        userId,
        createdByUserId,
        entryDate,
        { body_fat_percentage: fat },
        'Fitbit'
      );
      log(
        'info',
        `Upserted Fitbit body fat for user ${userId} on ${entryDate}: ${fat}%.`
      );
    }
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function processFitbitSpO2(userId: any, createdByUserId: any, data: any) {
  if (!data) return;
  // Range responses return data in "spo2" array
  const entries = data.spo2 || (Array.isArray(data) ? data : [data]);
  for (const entry of entries) {
    if (!entry || !entry.value) continue;
    const entryDate = entry.dateTime;
    const spo2 = entry.value.avg;
    if (spo2) {
      await upsertCustomMeasurementLogic(userId, createdByUserId, {
        categoryName: 'SpO2',
        value: spo2,
        unit: '%',
        entryDate: entryDate,
        entryHour: 0,
        entryTimestamp: new Date(entryDate).toISOString(),
        frequency: 'Daily',
      });
      log('info', `Upserted Fitbit SpO2 for user ${userId} on ${entryDate}.`);
    }
  }
}
/**
 * Process Fitbit skin temperature data
 */

async function processFitbitTemperature(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
) {
  if (!data || !data.tempSkin || data.tempSkin.length === 0) {
    log('info', `No Fitbit temperature data to process for user ${userId}.`);
    return;
  }
  for (const entry of data.tempSkin) {
    const entryDate = entry.dateTime;
    const tempVariation = entry.value.nightlyRelative;
    if (tempVariation !== undefined) {
      await upsertCustomMeasurementLogic(userId, createdByUserId, {
        categoryName: 'Skin Temperature Variation',
        value: tempVariation,
        unit: 'C',
        entryDate: entryDate,
        entryHour: 0,
        entryTimestamp: new Date(entryDate).toISOString(),
        frequency: 'Daily',
      });
      log(
        'info',
        `Upserted Fitbit skin temperature variation for user ${userId} on ${entryDate}: ${tempVariation} C.`
      );
    }
  }
}
/**
 * Process Fitbit HRV data
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function processFitbitHRV(userId: any, createdByUserId: any, data: any) {
  if (!data) return;
  // Range responses return data in "hrv" array
  const entries = data.hrv || (Array.isArray(data) ? data : []);
  if (entries.length === 0) return;
  for (const entry of entries) {
    if (!entry || !entry.value) continue;
    const entryDate = entry.dateTime;
    const dailyRmssd = entry.value.dailyRmssd;
    if (dailyRmssd) {
      await upsertCustomMeasurementLogic(userId, createdByUserId, {
        categoryName: 'HRV',
        value: dailyRmssd,
        unit: 'ms',
        entryDate: entryDate,
        entryHour: 0,
        entryTimestamp: new Date(entryDate).toISOString(),
        frequency: 'Daily',
      });
      log('info', `Upserted Fitbit HRV for user ${userId} on ${entryDate}.`);
    }
  }
}
/**
 * Process Fitbit Respiratory Rate data
 */

async function processFitbitRespiratoryRate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
) {
  if (!data) return;
  // Range responses return data in "br" array
  const entries = data.br || (Array.isArray(data) ? data : []);
  if (entries.length === 0) return;
  for (const entry of entries) {
    if (!entry || !entry.value) continue;
    const entryDate = entry.dateTime;
    // Check both common locations for breathingRate in Fitbit JSON responses
    const br =
      entry.value?.breathingRate ||
      entry.value?.fullSleepSummary?.breathingRate;
    if (br) {
      await upsertCustomMeasurementLogic(userId, createdByUserId, {
        categoryName: 'Respiratory Rate',
        value: br,
        unit: 'brpm',
        entryDate: entryDate,
        entryHour: 0,
        entryTimestamp: new Date(entryDate).toISOString(),
        frequency: 'Daily',
      });
      log(
        'info',
        `Upserted Fitbit Respiratory Rate for user ${userId} on ${entryDate}.`
      );
    }
  }
}
/**
 * Process Fitbit Active Zone Minutes data
 */

async function processFitbitActiveZoneMinutes(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
) {
  if (!data) return;
  // Range responses return data in "activities-active-zone-minutes" array
  const entries = data['activities-active-zone-minutes'] || [];
  if (entries.length === 0) return;
  for (const entry of entries) {
    if (!entry || !entry.value) continue;
    const entryDate = entry.dateTime;
    const azm = entry.value.activeZoneMinutes;
    if (azm) {
      await upsertCustomMeasurementLogic(userId, createdByUserId, {
        categoryName: 'Active Zone Minutes',
        value: azm,
        unit: 'min',
        entryDate: entryDate,
        entryHour: 0,
        entryTimestamp: new Date(entryDate).toISOString(),
        frequency: 'Daily',
      });
      log(
        'info',
        `Upserted Fitbit Active Zone Minutes for user ${userId} on ${entryDate}.`
      );
    }
  }
}
/**
 * Process Fitbit Cardio Fitness Scor (VO2 Max) data
 */

async function processFitbitCardioFitness(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
) {
  if (!data) return;
  // Range responses return data in "cardioFitnessScore" array
  const entries = data['cardioFitnessScore'] || [];
  if (entries.length === 0) return;
  for (const entry of entries) {
    if (!entry || !entry.value) continue;
    const entryDate = entry.dateTime;
    const score = entry.value.vo2Max;
    if (score) {
      await upsertCustomMeasurementLogic(userId, createdByUserId, {
        categoryName: 'VO2 Max',
        value: score,
        unit: 'ml/kg/min',
        entryDate: entryDate,
        entryHour: 0,
        entryTimestamp: new Date(entryDate).toISOString(),
        frequency: 'Daily',
      });
      await saveDailyVo2Max(
        userId,
        createdByUserId,
        entryDate,
        score,
        'fitbit'
      );
    }
  }
}
/**
 * Process Fitbit Core Temperature data
 */

async function processFitbitCoreTemperature(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
) {
  if (!data || !data.tempCore || data.tempCore.length === 0) return;
  for (const entry of data.tempCore) {
    const entryDate = entry.dateTime;
    const temp = entry.value;
    if (temp !== undefined) {
      await upsertCustomMeasurementLogic(userId, createdByUserId, {
        categoryName: 'Core Temperature',
        value: temp,
        unit: 'C',
        entryDate: entryDate,
        entryHour: 0,
        entryTimestamp: new Date(entryDate).toISOString(),
        frequency: 'Daily',
      });
    }
  }
}
/**
 * Process Fitbit Activity Minutes data
 */

async function processFitbitActivityMinutes(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
) {
  if (!data) return;
  for (const metric in data) {
    const entries = data[metric];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const entryDate = entry.dateTime;
      const value = parseInt(entry.value, 10);
      if (!isNaN(value)) {
        await upsertCustomMeasurementLogic(userId, createdByUserId, {
          categoryName: metric
            .replace(/([A-Z])/g, ' $1')
            .replace(/^./, (str) => str.toUpperCase()),
          value: value,
          unit: 'minutes',
          entryDate: entryDate,
          entryHour: 0,
          entryTimestamp: new Date(entryDate).toISOString(),
          frequency: 'Daily',
        });
      }
    }
  }
}
/**
 * Process Fitbit Sleep data
 */
async function processFitbitSleep(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any,
  timezoneOffset = 0,
  // Offset-only zone stamp (Fitbit exposes no per-record IANA zone): the
  // exact offset the parser applied, so display round-trips the wall clock
  // Fitbit reported. null when the profile carried no offset — a missing
  // profile must not become a false UTC claim.
  recordUtcOffsetMinutes: number | null = null
) {
  if (!data || !data.sleep || data.sleep.length === 0) return;
  for (const entry of data.sleep) {
    const sleepEntryData = {
      entry_date: entry.dateOfSleep,
      bedtime: parseFitbitTime(entry.startTime, timezoneOffset),
      wake_time: parseFitbitTime(entry.endTime, timezoneOffset),
      record_utc_offset_minutes: recordUtcOffsetMinutes,
      duration_in_seconds: Math.round(entry.duration / 1000),
      // Fitbit's minutesAsleep is often the most accurate representation of "Time Asleep"
      time_asleep_in_seconds: entry.minutesAsleep * 60,
      source: 'Fitbit',
      deep_sleep_seconds: entry.levels.summary?.deep?.minutes * 60 || 0,
      light_sleep_seconds:
        (entry.levels.summary?.light?.minutes ||
          entry.levels.summary?.asleep?.minutes ||
          0) * 60,
      rem_sleep_seconds: entry.levels.summary?.rem?.minutes * 60 || 0,
      // Total awake time = summary wake + summary restless + summary awake (classic)
      awake_sleep_seconds:
        ((entry.levels.summary?.wake?.minutes || 0) +
          (entry.levels.summary?.restless?.minutes || 0) +
          (entry.levels.summary?.awake?.minutes || 0)) *
        60,
    };
    const result = await sleepRepository.upsertSleepEntry(
      userId,
      createdByUserId,
      sleepEntryData
    );
    if (result && result.id && entry.levels) {
      // First, delete existing sleep stages for this entry to prevent duplication
      await sleepRepository.deleteSleepStageEventsByEntryId(userId, result.id);
      // Map Fitbit levels to SparkyFitness supported stages
      // Note: 'awake' is required by SparkyFitness analytics to correctly exclude from 'time asleep'
      for (const stage of entry.levels.data || []) {
        const startIso = parseFitbitTime(stage.dateTime, timezoneOffset);
        // @ts-expect-error TS(2769): No overload matches this call.
        const startTime = new Date(startIso);
        const endTime = new Date(startTime.getTime() + stage.seconds * 1000);
        let stageType = stage.level;
        if (stageType === 'wake' || stageType === 'restless')
          stageType = 'awake';
        if (stageType === 'asleep') stageType = 'light';
        await sleepRepository.upsertSleepStageEvent(
          userId,
          result.id,
          {
            stage_type: stageType,
            start_time: startIso,
            end_time: endTime.toISOString(),
            duration_in_seconds: stage.seconds,
          },
          createdByUserId
        );
      }
    }
  }
}
/**
 * Process Fitbit Water data
 */
async function processFitbitWater(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any,
  timezone = 'UTC'
) {
  if (!data) return;
  // Range responses return data in "foods-log-water" array
  const entries = data['foods-log-water'] || [];
  // Fallback to single day summary if range array is empty but summary exists
  if (
    entries.length === 0 &&
    data.summary &&
    data.summary.water !== undefined
  ) {
    const entryDate =
      data.water && data.water.length > 0
        ? data.water[0].date
        : todayInZone(timezone);
    entries.push({
      dateTime: entryDate,
      value: data.summary.water,
    });
  }
  for (const entry of entries) {
    const water = parseFloat(entry.value || 0);
    const entryDate = entry.dateTime;
    await measurementRepository.upsertWaterData(
      userId,
      createdByUserId,
      Math.round(water),
      entryDate,
      'fitbit'
    );
    log(
      'info',
      `Upserted Fitbit water for user ${userId} on ${entryDate}: ${water} ml.`
    );
  }
}
/**
 * Process Fitbit Activity/Exercise data
 */
async function processFitbitActivities(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any,
  startDate = null
) {
  if (!data || !data.activities || data.activities.length === 0) return;
  const stepsPerDay = {};
  for (const activity of data.activities) {
    const entryDate = activity.startTime.substring(0, 10);
    // Safety filter to prevent processing very old data
    if (startDate && entryDate < startDate) {
      log(
        'debug',
        `[fitbitDataProcessor] Skipping activity ${activity.activityName} from ${entryDate} (before sync range ${startDate})`
      );
      continue;
    }
    // Accumulate steps for fallback logic
    const activitySteps = activity.steps || 0;
    if (activitySteps > 0) {
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      stepsPerDay[entryDate] = (stepsPerDay[entryDate] || 0) + activitySteps;
    }
    const exerciseName = activity.activityName || 'Fitbit Activity';
    let exercise = await exerciseRepository.findExerciseByNameAndUserId(
      exerciseName,
      userId
    );
    if (!exercise) {
      exercise = await exerciseRepository.createExercise({
        user_id: userId,
        name: exerciseName,
        category: activity.activityParentName || 'Other',
        source: 'Fitbit',
        is_custom: true,
        shared_with_public: false,
      });
    }
    const distanceKm = activity.distance;
    const entryData = {
      exercise_id: exercise.id,
      entry_date: entryDate,
      duration_minutes: Math.round(activity.duration / 60000),
      calories_burned: activity.calories || 0,
      distance: distanceKm,
      avg_heart_rate: activity.averageHeartRate || null,
      notes: `Synced from Fitbit. Steps: ${activitySteps}${activity.duration ? `. Original duration: ${activity.duration}ms` : ''}`,
      entry_source: 'Fitbit',
      // This source skips the manual duplicate check, so without a source_id
      // createExerciseEntry finds no existing entry and every re-sync would
      // save the activity again.
      source_id: activity.logId
        ? activity.logId.toString()
        : `fitbit-activity-${activity.startTime}`,
      sets: [
        {
          set_number: 1,
          set_type: 'Working Set',
          duration: Math.round(activity.duration / 1000),
          notes: 'Automatically created from Fitbit sync summary',
        },
      ],
    };
    // Written with the entry so a re-sync replaces the detail instead of
    // adding another copy.
    await exerciseEntryRepository.createExerciseEntry(
      userId,
      entryData,
      createdByUserId,
      'Fitbit',
      null,
      {
        activityDetail: {
          provider_name: 'Fitbit',
          detail_type: 'full_activity_data',
          detail_data: activity,
          created_by_user_id: String(createdByUserId),
          updated_by_user_id: String(createdByUserId),
        },
      }
    );
  }
  // Step Fallback Optimization: Fetch all measurements in one range query to avoid queries-in-a-loop
  const dates = Object.keys(stepsPerDay).sort();
  if (dates.length === 0) return;
  const startDateRange = dates[0];
  const endDateRange = dates[dates.length - 1];
  try {
    const existingMeasurements =
      await measurementRepository.getCheckInMeasurementsByDateRange(
        userId,
        startDateRange,
        endDateRange
      );
    // Map existing measurements by date for O(1) lookups
    const measurementsByDate = {};
    if (existingMeasurements && Array.isArray(existingMeasurements)) {
      existingMeasurements.forEach((m) => {
        let dateKey = m.entry_date;
        // Handle different possible types for entry_date (Date object or string)
        if (dateKey instanceof Date) {
          dateKey = localDateToDay(dateKey);
        } else if (typeof dateKey === 'string' && dateKey.includes('T')) {
          dateKey = dateKey.split('T')[0];
        }
        // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
        measurementsByDate[dateKey] = m;
      });
    }
    for (const [date, totalActivitySteps] of Object.entries(stepsPerDay)) {
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      const existing = measurementsByDate[date];
      const currentSteps =
        existing && existing.steps ? parseInt(existing.steps, 10) : 0;
      log(
        'debug',
        `[fitbitDataProcessor] Date: ${date}, Activity Steps: ${totalActivitySteps}, Current Steps: ${currentSteps}`
      );
      // Only upsert if our activity total is higher
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (totalActivitySteps > currentSteps) {
        log(
          'info',
          `[fitbitDataProcessor] Fallback: Activity log sum (${totalActivitySteps}) > recorded daily total (${currentSteps}) for ${date}. Prioritizing granular activity data.`
        );
        await measurementRepository.upsertStepData(
          userId,
          createdByUserId,
          totalActivitySteps,
          date,
          'Fitbit'
        );
      }
    }
  } catch (err) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `[fitbitDataProcessor] Error in optimized step fallback: ${err.message}`
    );
  }
}
/**
 * Helper logic for upserting custom measurements
 */
async function upsertCustomMeasurementLogic(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createdByUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  customMeasurement: any
) {
  const {
    categoryName,
    value,
    unit,
    entryDate,
    entryHour,
    entryTimestamp,
    frequency,
  } = customMeasurement;
  const categories = await measurementRepository.getCustomCategories(userId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const category = categories.find((cat: any) => cat.name === categoryName);
  let categoryId;
  if (!category) {
    const newCategoryData = {
      user_id: userId,
      name: categoryName,
      display_name: categoryName,
      frequency: frequency,
      measurement_type: 'health',
      data_type: typeof value === 'number' ? 'numeric' : 'text',
      created_by_user_id: createdByUserId,
    };
    const newCategory =
      await measurementRepository.createCustomCategory(newCategoryData);
    categoryId = newCategory.id;
  } else {
    categoryId = category.id;
  }
  const written = await measurementRepository.upsertCustomMeasurement(
    userId,
    createdByUserId,
    categoryId,
    value,
    entryDate,
    entryHour,
    entryTimestamp,
    `Synced from Fitbit. Unit: ${unit}`,
    frequency,
    'Fitbit',
    undefined,
    unit || undefined
  );
  if (written === null) {
    log(
      'warn',
      `Skipped Fitbit measurement for '${categoryName}' (user ${userId}): incompatible unit '${unit}'.`
    );
  }
}
export { processFitbitProfile };
export { processFitbitHeartRate };
export { processFitbitSteps };
export { processFitbitWeight };
export { processFitbitBodyFat };
export { processFitbitSpO2 };
export { processFitbitTemperature };
export { processFitbitHRV };
export { processFitbitRespiratoryRate };
export { processFitbitActiveZoneMinutes };
export { processFitbitActivityMinutes };
export { processFitbitSleep };
export { processFitbitActivities };
export { processFitbitWater };
export { processFitbitCardioFitness };
export { processFitbitCoreTemperature };
export default {
  processFitbitProfile,
  processFitbitHeartRate,
  processFitbitSteps,
  processFitbitWeight,
  processFitbitBodyFat,
  processFitbitSpO2,
  processFitbitTemperature,
  processFitbitHRV,
  processFitbitRespiratoryRate,
  processFitbitActiveZoneMinutes,
  processFitbitActivityMinutes,
  processFitbitSleep,
  processFitbitActivities,
  processFitbitWater,
  processFitbitCardioFitness,
  processFitbitCoreTemperature,
};
