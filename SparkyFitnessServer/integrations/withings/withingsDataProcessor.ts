import measurementRepository from '../../models/measurementRepository.js';
import { log } from '../../config/logging.js';
import { saveDailyVo2Max } from '../../utils/vo2MaxDailySummary.js';
import exerciseRepository from '../../models/exercise.js';
import exerciseEntryRepository from '../../models/exerciseEntry.js';
import sleepRepository from '../../models/sleepRepository.js';
import {
  BLOOD_PRESSURE_CATEGORIES,
  instantToDay,
  isValidTimeZone,
} from '@workspace/shared';
import { HEALTH_TYPE_DISPLAY_NAMES } from '../../utils/healthCategoryDisplayNames.js';
import activityDetailsRepository from '../../models/activityDetailsRepository.js';
import { recordSyncedBloodPressure } from '../../services/bloodPressureSyncService.js';
import type {
  WithingsCustomMeasurement,
  WithingsMeasureGroup,
} from '../../types/withings.js';
// Define a mapping for Withings metric types to SparkyFitness measurement types
// A category holds one value per day and source, so every daily metric needs a
// category of its own: two in one category overwrite each other (#4699).
// This can be extended as more Withings metrics are integrated
const WITHINGS_METRIC_MAPPING = {
  // Measures (Weight, Blood Pressure, etc.)
  1: {
    name: 'Weight',
    unit: 'kg',
    sparky_unit: 'kg',
    type: 'check_in_measurement',
    column: 'weight',
    frequency: 'Daily',
  },
  4: {
    name: 'Height',
    unit: 'm',
    sparky_unit: 'cm',
    type: 'check_in_measurement',
    column: 'height',
    frequency: 'Daily',
  },
  5: {
    name: 'Fat Free Mass',
    unit: 'kg',
    type: 'custom_measurement',
    categoryName: 'Fat Free Mass',
    frequency: 'Daily',
  },
  6: {
    name: 'Fat Ratio',
    unit: '%',
    sparky_unit: '%',
    type: 'check_in_measurement',
    column: 'body_fat_percentage',
    frequency: 'Daily',
  },
  8: {
    name: 'Fat Mass Weight',
    unit: 'kg',
    type: 'custom_measurement',
    categoryName: 'Fat Mass Weight',
    frequency: 'Daily',
  },
  // Systolic and diastolic arrive in the same measure group with the same
  // timestamp, so each needs its own category or one overwrites the other
  // (#3844). They use the categories the phone and CSV import already fill.
  9: {
    name: 'Diastolic Blood Pressure',
    unit: 'mmHg',
    type: 'custom_measurement',
    categoryName: BLOOD_PRESSURE_CATEGORIES.diastolic,
    frequency: 'Hourly',
  },
  10: {
    name: 'Systolic Blood Pressure',
    unit: 'mmHg',
    type: 'custom_measurement',
    categoryName: BLOOD_PRESSURE_CATEGORIES.systolic,
    frequency: 'Hourly',
  },
  11: {
    name: 'Heart Pulse',
    unit: 'bpm',
    type: 'custom_measurement',
    categoryName: 'Heart Rate',
    frequency: 'Hourly',
  },
  12: {
    name: 'Body Temperature',
    unit: 'celsius',
    type: 'custom_measurement',
    categoryName: 'Body Temperature',
    frequency: 'Daily',
  },
  54: {
    name: 'SpO2',
    unit: '%',
    type: 'custom_measurement',
    categoryName: 'Blood Oxygen (SpO2)',
    frequency: 'Daily',
  },
  71: {
    name: 'Body Temperature',
    unit: 'celsius',
    type: 'custom_measurement',
    categoryName: 'Body Temperature',
    frequency: 'Daily',
  },
  73: {
    name: 'Skin Temperature',
    unit: 'celsius',
    type: 'custom_measurement',
    categoryName: 'Skin Temperature',
    frequency: 'Daily',
  },
  76: {
    name: 'Muscle Mass',
    unit: 'kg',
    sparky_unit: 'kg',
    type: 'check_in_measurement',
    column: 'muscle_mass_kg',
    frequency: 'Daily',
  },
  // Withings type 77 is water MASS in kg, not the body-water percentage that
  // check_in_measurements.body_water_percentage stores. Deriving a percentage
  // would need a same-day weight and would go stale when weight changes, so
  // this deliberately stays a custom measurement.
  77: {
    name: 'Hydration',
    unit: 'kg',
    type: 'custom_measurement',
    categoryName: 'Hydration',
    frequency: 'Daily',
  },
  88: {
    name: 'Bone Mass',
    unit: 'kg',
    sparky_unit: 'kg',
    type: 'check_in_measurement',
    column: 'bone_mass_kg',
    frequency: 'Daily',
  },
  91: {
    name: 'Pulse Wave Velocity',
    unit: 'm/s',
    type: 'custom_measurement',
    categoryName: 'Pulse Wave Velocity',
    frequency: 'Daily',
  },
  123: {
    name: 'VO2 Max',
    unit: 'ml/kg/min',
    type: 'custom_measurement',
    categoryName: 'VO2 Max',
    frequency: 'Daily',
  },
  130: {
    name: 'Atrial Fibrillation Result',
    unit: 'boolean',
    type: 'custom_measurement',
    categoryName: 'Atrial Fibrillation Result',
    frequency: 'Daily',
  },
  135: {
    name: 'QRS Interval Duration',
    unit: 'ms',
    type: 'custom_measurement',
    categoryName: 'QRS Interval Duration',
    frequency: 'Daily',
  },
  136: {
    name: 'PR Interval Duration',
    unit: 'ms',
    type: 'custom_measurement',
    categoryName: 'PR Interval Duration',
    frequency: 'Daily',
  },
  137: {
    name: 'QT Interval Duration',
    unit: 'ms',
    type: 'custom_measurement',
    categoryName: 'QT Interval Duration',
    frequency: 'Daily',
  },
  138: {
    name: 'Corrected QT Interval Duration',
    unit: 'ms',
    type: 'custom_measurement',
    categoryName: 'Corrected QT Interval Duration',
    frequency: 'Daily',
  },
  139: {
    name: 'Atrial Fibrillation PPG',
    unit: 'boolean',
    type: 'custom_measurement',
    categoryName: 'Atrial Fibrillation PPG',
    frequency: 'Daily',
  },
  155: {
    name: 'Vascular Age',
    unit: 'years',
    type: 'custom_measurement',
    categoryName: 'Vascular Age',
    frequency: 'Daily',
  },
  167: {
    name: 'Nerve Health Score',
    unit: 'µS',
    type: 'custom_measurement',
    categoryName: 'Nerve Health Score',
    frequency: 'Daily',
  },
  168: {
    name: 'Extracellular Water',
    unit: 'kg',
    type: 'custom_measurement',
    categoryName: 'Extracellular Water',
    frequency: 'Daily',
  },
  169: {
    name: 'Intracellular Water',
    unit: 'kg',
    type: 'custom_measurement',
    categoryName: 'Intracellular Water',
    frequency: 'Daily',
  },
  170: {
    name: 'Visceral Fat',
    unit: 'index',
    type: 'custom_measurement',
    categoryName: 'Visceral Fat',
    frequency: 'Daily',
  },
  173: {
    name: 'Fat Free Mass Segments',
    unit: 'kg',
    type: 'custom_measurement',
    categoryName: 'Fat Free Mass Segments',
    frequency: 'Daily',
  },
  174: {
    name: 'Fat Mass Segments',
    unit: 'kg',
    type: 'custom_measurement',
    categoryName: 'Fat Mass Segments',
    frequency: 'Daily',
  },
  175: {
    name: 'Muscle Mass Segments',
    unit: 'kg',
    type: 'custom_measurement',
    categoryName: 'Muscle Mass Segments',
    frequency: 'Daily',
  },
  196: {
    name: 'Electrodermal Activity',
    unit: 'µS',
    type: 'custom_measurement',
    categoryName: 'Stress Metrics',
    frequency: 'Daily',
  },
  226: {
    name: 'Basal Metabolic Rate',
    unit: 'kcal',
    type: 'custom_measurement',
    categoryName: 'Basal Metabolic Rate',
    frequency: 'Daily',
  },
  227: {
    name: 'Metabolic Age',
    unit: 'years',
    type: 'custom_measurement',
    categoryName: 'Metabolic Age',
    frequency: 'Daily',
  },
  229: {
    name: 'Electrochemical Skin Conductance',
    unit: 'µS',
    type: 'custom_measurement',
    categoryName: 'Electrochemical Skin Conductance',
    frequency: 'Daily',
  },
  // Heart data (from /v2/heart API)
  heart_rate: {
    name: 'Resting Heart Rate',
    unit: 'bpm',
    type: 'custom_measurement',
    categoryName: 'Heart Rate',
    frequency: 'Hourly',
  },
  // Sleep data (from /v2/sleep API)
  total_sleep_duration: {
    name: 'Total Sleep Duration',
    unit: 'seconds',
    type: 'custom_measurement',
    categoryName: 'Sleep Metrics',
    frequency: 'Daily',
  },
  wake_up_count: {
    name: 'Wake Up Count',
    unit: 'count',
    type: 'custom_measurement',
    categoryName: 'Sleep Metrics',
    frequency: 'Daily',
  },
  sleep_score: {
    name: 'Sleep Score',
    unit: 'score',
    type: 'custom_measurement',
    categoryName: 'Sleep Metrics',
    frequency: 'Daily',
  },
  // ECG / Afib (from heart series)
  afib: {
    name: 'Atrial Fibrillation Result',
    unit: 'boolean',
    type: 'custom_measurement',
    categoryName: 'Atrial Fibrillation Result',
    frequency: 'Daily',
  },
  // Activity data (from /v2/measure getactivity)
  total_calories: {
    name: 'Total Calories',
    unit: 'kcal',
    type: 'custom_measurement',
    categoryName: 'Daily Calories',
    frequency: 'Daily',
  },
};

// The unit of each category when every metric stored in it uses the same one.
// Categories that mix units (Sleep Metrics lists a count, a score and seconds)
// are left out, so a new one is labelled 'health'
// instead of the unit of whichever metric happened to create it.
const CATEGORY_UNITS: ReadonlyMap<string, string> = (() => {
  const units = new Map<string, Set<string>>();
  for (const info of Object.values(WITHINGS_METRIC_MAPPING) as {
    categoryName?: string;
    unit?: string;
  }[]) {
    if (!info.categoryName || !info.unit) continue;
    const seen = units.get(info.categoryName) ?? new Set<string>();
    seen.add(info.unit);
    units.set(info.categoryName, seen);
  }
  return new Map(
    [...units]
      .filter(([, seen]) => seen.size === 1)
      .map(([name, seen]) => [name, [...seen][0]])
  );
})();
async function processWithingsMeasures(
  userId: string,
  createdByUserId: string,
  measuregrps: WithingsMeasureGroup[],
  timezone = 'UTC'
) {
  if (!Array.isArray(measuregrps) || measuregrps.length === 0) {
    log('info', `No Withings measures data to process for user ${userId}.`);
    return;
  }
  for (const group of measuregrps) {
    // Only process actual measurements (category 1), skip user objectives (category 2)
    if (group.category !== 1) continue;
    const timestamp = group.date || group.timestamp;
    if (!timestamp || isNaN(timestamp)) {
      log(
        'warn',
        `Invalid date/timestamp in Withings measure group: ${JSON.stringify(group)}`
      );
      continue;
    }
    if (!Array.isArray(group.measures)) {
      log(
        'warn',
        `Missing or malformed measures in Withings measure group: ${JSON.stringify(group)}`
      );
      continue;
    }
    const entryDate = instantToDay(timestamp * 1000, timezone); // Convert Unix timestamp to YYYY-MM-DD
    const measurementsToUpsert = {};
    const customMeasurementsToUpsert = [];
    // Withings measure types 10 (systolic), 9 (diastolic) and 11 (pulse) of one
    // group are one blood pressure reading.
    const bloodPressure: {
      systolic?: number;
      diastolic?: number;
      pulse?: number;
    } = {};
    for (const measure of group.measures) {
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      const metricInfo = WITHINGS_METRIC_MAPPING[measure.type];
      if (metricInfo) {
        // Withings measures often come with a 'unit' field which is a power of 10.
        // E.g., weight in kg with unit 0 means actual kg, unit -1 means 0.1 kg.
        let value = measure.value * Math.pow(10, measure.unit); // Use measure.unit from Withings API for scaling
        if (measure.type === 10) bloodPressure.systolic = value;
        if (measure.type === 9) bloodPressure.diastolic = value;
        if (measure.type === 11) bloodPressure.pulse = value;
        // Apply unit conversions for check_in_measurement types if needed
        if (
          metricInfo.type === 'check_in_measurement' &&
          metricInfo.sparky_unit
        ) {
          if (metricInfo.unit === 'm' && metricInfo.sparky_unit === 'cm') {
            value *= 100; // Convert meters to centimeters
          }
          // Add other conversions here if necessary (e.g., kg to lbs, but assuming kg is standard for now)
        }
        if (metricInfo.type === 'check_in_measurement' && metricInfo.column) {
          // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
          measurementsToUpsert[metricInfo.column] = value;
        } else if (
          metricInfo.type === 'custom_measurement' &&
          metricInfo.categoryName
        ) {
          customMeasurementsToUpsert.push({
            categoryName: metricInfo.categoryName,
            value: value,
            unit: metricInfo.unit, // Store Withings unit for custom measurements
            entryDate: entryDate,
            entryHour: new Date(timestamp * 1000).getUTCHours(), // Use UTC hour
            entryTimestamp: new Date(timestamp * 1000).toISOString(),
            frequency: metricInfo.frequency, // Use frequency from mapping
          });
        }
      } else {
        log(
          'warn',
          `Unknown Withings measure type: ${measure.type}. Skipping.`
        );
      }
    }
    // Upsert into check_in_measurements if there are any standard measurements
    if (Object.keys(measurementsToUpsert).length > 0) {
      await measurementRepository.upsertCheckInMeasurements(
        userId,
        createdByUserId,
        entryDate,
        measurementsToUpsert,
        'Withings'
      );
      log(
        'info',
        `Upserted standard Withings measures for user ${userId} on ${entryDate}.`
      );
    }
    // Upsert into custom_measurements
    for (const customMeasurement of customMeasurementsToUpsert) {
      await upsertCustomMeasurementLogic(
        userId,
        createdByUserId,
        customMeasurement,
        'Withings'
      );
      if (customMeasurement.categoryName === 'VO2 Max') {
        await saveDailyVo2Max(
          userId,
          createdByUserId,
          customMeasurement.entryDate,
          customMeasurement.value,
          'withings'
        );
      }
    }
    // Blood pressure also goes to vitals_entries, the single home of readings.
    if (
      bloodPressure.systolic !== undefined ||
      bloodPressure.diastolic !== undefined
    ) {
      await recordSyncedBloodPressure(userId, createdByUserId, [
        {
          entryDate,
          timestamp: new Date(timestamp * 1000).toISOString(),
          sourceProvider: 'withings',
          ...bloodPressure,
        },
      ]);
    }
  }
}
async function processWithingsHeartData(
  userId: string,
  createdByUserId: string,
  heartSeries: unknown[] = [],
  timezone = 'UTC'
) {
  if (!Array.isArray(heartSeries) || heartSeries.length === 0) {
    log('info', `No Withings heart data to process for user ${userId}.`);
    return;
  }
  for (const series of heartSeries) {
    // @ts-expect-error TS(2339): Property 'date' does not exist on type 'never'.
    const timestamp = series.date || series.timestamp;
    if (!timestamp || isNaN(timestamp)) {
      log(
        'warn',
        `Invalid date/timestamp in Withings heart series: ${JSON.stringify(series)}`
      );
      continue;
    }
    const entryDate = instantToDay(timestamp * 1000, timezone);
    const entryHour = new Date(timestamp * 1000).getUTCHours();
    const entryTimestamp = new Date(timestamp * 1000).toISOString();
    // Process Heart Rate
    // @ts-expect-error TS(2339): Property 'heart_rate' does not exist on type 'neve... Remove this comment to see the full error message
    if (series.heart_rate) {
      const metricInfo = WITHINGS_METRIC_MAPPING.heart_rate;
      const customMeasurement = {
        categoryName: metricInfo.categoryName,
        // @ts-expect-error TS(2339): Property 'heart_rate' does not exist on type 'neve... Remove this comment to see the full error message
        value: series.heart_rate,
        unit: metricInfo.unit,
        entryDate: entryDate,
        entryHour: entryHour,
        entryTimestamp: entryTimestamp,
        frequency: metricInfo.frequency,
      };
      await upsertCustomMeasurementLogic(
        userId,
        createdByUserId,
        customMeasurement,
        'Withings'
      );
      log(
        'info',
        `Upserted Withings heart rate for user ${userId} on ${entryDate}.`
      );
    }
    // Process Afib from ECG
    // @ts-expect-error TS(2339): Property 'ecg' does not exist on type 'never'.
    if (series.ecg && series.ecg.afib !== undefined) {
      const metricInfo = WITHINGS_METRIC_MAPPING.afib;
      const customMeasurement = {
        categoryName: metricInfo.categoryName,
        // @ts-expect-error TS(2339): Property 'ecg' does not exist on type 'never'.
        value: series.ecg.afib,
        unit: metricInfo.unit,
        entryDate: entryDate,
        entryHour: entryHour,
        entryTimestamp: entryTimestamp,
        frequency: metricInfo.frequency,
      };
      await upsertCustomMeasurementLogic(
        userId,
        createdByUserId,
        customMeasurement,
        'Withings'
      );
      log(
        'info',
        `Upserted Withings afib result for user ${userId} on ${entryDate}.`
      );
    }
    // Process Blood Pressure from Heart API (BPM Core)
    // @ts-expect-error TS(2339): Property 'bloodpressure' does not exist on type 'n... Remove this comment to see the full error message
    if (series.bloodpressure) {
      // @ts-expect-error TS(2339): Property 'bloodpressure' does not exist on type 'n... Remove this comment to see the full error message
      if (series.bloodpressure.systole) {
        const systolicInfo = WITHINGS_METRIC_MAPPING[10];
        await upsertCustomMeasurementLogic(
          userId,
          createdByUserId,
          {
            categoryName: systolicInfo.categoryName,
            // @ts-expect-error TS(2339): Property 'bloodpressure' does not exist on type 'n... Remove this comment to see the full error message
            value: series.bloodpressure.systole,
            unit: systolicInfo.unit,
            entryDate: entryDate,
            entryHour: entryHour,
            entryTimestamp: entryTimestamp,
            frequency: systolicInfo.frequency,
          },
          'Withings'
        );
      }
      // @ts-expect-error TS(2339): Property 'bloodpressure' does not exist on type 'n... Remove this comment to see the full error message
      if (series.bloodpressure.diastole) {
        const diastolicInfo = WITHINGS_METRIC_MAPPING[9];
        await upsertCustomMeasurementLogic(
          userId,
          createdByUserId,
          {
            categoryName: diastolicInfo.categoryName,
            // @ts-expect-error TS(2339): Property 'bloodpressure' does not exist on type 'n... Remove this comment to see the full error message
            value: series.bloodpressure.diastole,
            unit: diastolicInfo.unit,
            entryDate: entryDate,
            entryHour: entryHour,
            entryTimestamp: entryTimestamp,
            frequency: diastolicInfo.frequency,
          },
          'Withings'
        );
      }
      await recordSyncedBloodPressure(userId, createdByUserId, [
        {
          entryDate,
          timestamp: entryTimestamp,
          // @ts-expect-error TS(2339): Property 'bloodpressure' does not exist on type 'n... Remove this comment to see the full error message
          systolic: Number(series.bloodpressure.systole),
          // @ts-expect-error TS(2339): Property 'bloodpressure' does not exist on type 'n... Remove this comment to see the full error message
          diastolic: Number(series.bloodpressure.diastole),
          sourceProvider: 'withings',
        },
      ]);
      log(
        'info',
        `Upserted Withings heart-rate-sync blood pressure for user ${userId} on ${entryDate}.`
      );
    }
  }
}
async function processWithingsSleepData(
  userId: string,
  createdByUserId: string,
  sleepSeries: unknown[] = [],
  sleepSummary: unknown[] = [],
  timezone = 'UTC'
) {
  // Normalize inputs to always be arrays (Withings sometimes returns a single object)
  const seriesArr = Array.isArray(sleepSeries)
    ? sleepSeries
    : sleepSeries
      ? [sleepSeries]
      : [];
  const summaryArr = Array.isArray(sleepSummary)
    ? sleepSummary
    : sleepSummary
      ? [sleepSummary]
      : [];
  if (seriesArr.length === 0 && summaryArr.length === 0) {
    log('info', `No Withings sleep data to process for user ${userId}.`);
    return;
  }
  // Map Withings sleep states to SparkyFitness stage types
  const SLEEP_STAGE_MAPPING = {
    0: 'awake',
    1: 'light',
    2: 'deep',
    3: 'rem',
  };
  // Identify the date range for deletion
  let minDate = null;
  let maxDate = null;
  const allRelevantEntries = [...seriesArr, ...summaryArr];
  for (const item of allRelevantEntries) {
    // @ts-expect-error TS(2339): Property 'date' does not exist on type 'never'.
    const timestamp = item.date || item.startdate || item.timestamp;
    if (timestamp) {
      // If date is "YYYY-MM-DD" string, use it directly, otherwise convert from unix
      const entryDate =
        typeof timestamp === 'string' && timestamp.includes('-')
          ? timestamp
          : instantToDay(timestamp * 1000, timezone);
      if (!minDate || entryDate < minDate) minDate = entryDate;
      if (!maxDate || entryDate > maxDate) maxDate = entryDate;
    }
  }
  if (minDate && maxDate) {
    await sleepRepository.deleteSleepEntriesByEntrySourceAndDate(
      userId,
      'Withings',
      minDate,
      maxDate
    );
    log(
      'info',
      `Deleted existing Withings sleep entries between ${minDate} and ${maxDate} for user ${userId}.`
    );
  }
  // Each summary's entry, in summary order, so a nap and a night on the same
  // date keep their own stages. Stages outside every summary go to the date's
  // summary entry, as before.
  const summaryEntryIds: string[] = [];
  const summaryEntryByDate = new Map<string, string>();
  // 1. Process Summaries (The most reliable source for high-level metrics)
  for (const [summaryIndex, summary] of summaryArr.entries()) {
    const entryDate =
      // @ts-expect-error TS(2339): Property 'date' does not exist on type 'never'.
      typeof summary.date === 'string'
        ? // @ts-expect-error TS(2339): Property 'date' does not exist on type 'never'.
          summary.date
        : // @ts-expect-error TS(2339): Property 'date' does not exist on type 'never'.
          instantToDay(summary.date * 1000, timezone);
    // Default to start/end dates
    // @ts-expect-error TS(2339): Property 'startdate' does not exist on type 'never... Remove this comment to see the full error message
    let bedtimeTs = summary.startdate;
    // @ts-expect-error TS(2339): Property 'enddate' does not exist on type 'never'.
    let wakeTimeTs = summary.enddate;
    // Refine with night_events if available (1=got in bed, 4=got out of bed)
    // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
    if (summary.data.night_events) {
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      const events = summary.data.night_events;
      // Withings says keys are strings of the event type, value is array of offsets
      if (events['1'] && events['1'].length > 0) {
        // @ts-expect-error TS(2339): Property 'startdate' does not exist on type 'never... Remove this comment to see the full error message
        bedtimeTs = summary.startdate + events['1'][0];
      }
      if (events['4'] && events['4'].length > 0) {
        // @ts-expect-error TS(2339): Property 'startdate' does not exist on type 'never... Remove this comment to see the full error message
        wakeTimeTs = summary.startdate + events['4'][events['4'].length - 1];
      }
    }
    const bedtime = new Date(bedtimeTs * 1000).toISOString();
    const wakeTime = new Date(wakeTimeTs * 1000).toISOString();
    // Sleep v2 getsummary items carry their own IANA `timezone` (sibling of
    // date/startdate/data) — the device's zone at recording time. The
    // caller-level `timezone` param is the profile zone and must NOT be
    // stamped: it is redundant with the read-side fallback and one caller
    // defaults it to 'UTC'. Only a validating value is stamped, so an
    // absent or malformed field just falls back.
    // @ts-expect-error TS(2339): Property 'timezone' does not exist on type 'never'.
    const summaryTimezone: unknown = summary.timezone;
    const recordTimezone =
      typeof summaryTimezone === 'string' &&
      summaryTimezone.trim() !== '' &&
      isValidTimeZone(summaryTimezone)
        ? summaryTimezone
        : null;
    const sleepEntryData = {
      entry_date: entryDate,
      bedtime: bedtime,
      wake_time: wakeTime,
      ...(recordTimezone ? { record_timezone: recordTimezone } : {}),
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      duration_in_seconds: summary.data.total_timeinbed || 0,
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      time_asleep_in_seconds: summary.data.total_sleep_time || 0,
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      sleep_score: summary.data.sleep_score || null,
      source: 'Withings',
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      awake_count: summary.data.wakeupcount || 0,
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      deep_sleep_seconds: summary.data.deepsleepduration || 0,
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      light_sleep_seconds: summary.data.lightsleepduration || 0,
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      rem_sleep_seconds: summary.data.remsleepduration || 0,
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      awake_sleep_seconds: summary.data.wakeupduration || 0,
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      resting_heart_rate: summary.data.hr_average || null,
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      average_respiration_value: summary.data.rr_average || null,
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      lowest_respiration_value: summary.data.rr_min || null,
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      highest_respiration_value: summary.data.rr_max || null,
    };
    const createdEntry = await sleepRepository.upsertSleepEntry(
      userId,
      createdByUserId,
      sleepEntryData
    );
    summaryEntryIds[summaryIndex] = createdEntry.id;
    summaryEntryByDate.set(entryDate, createdEntry.id);
    log('info', `Processed sleep summary for ${entryDate} for user ${userId}.`);
  }
  // 2. Process Detailed Series (Sleep Stages)
  // Match each stage to its parent summary so overnight sessions that cross
  // local midnight stay grouped under one sleep entry, and a nap's stages stay
  // on the nap.
  const summaryRanges = summaryArr.map((s) => ({
    // @ts-expect-error TS(2339): Property 'startdate' does not exist on type 'never... Remove this comment to see the full error message
    start: s.startdate,
    // @ts-expect-error TS(2339): Property 'enddate' does not exist on type 'never'.
    end: s.enddate,
    entryDate:
      // @ts-expect-error TS(2339): Property 'date' does not exist on type 'never'.
      typeof s.date === 'string'
        ? // @ts-expect-error TS(2339): Property 'date' does not exist on type 'never'.
          s.date
        : // @ts-expect-error TS(2339): Property 'date' does not exist on type 'never'.
          instantToDay(s.date * 1000, timezone),
  }));
  const stagesByEntry = new Map();
  for (const segment of seriesArr) {
    // @ts-expect-error TS(2339): Property 'startdate' does not exist on type 'never... Remove this comment to see the full error message
    if (segment.startdate && segment.state !== undefined) {
      const parentIndex = summaryRanges.findIndex(
        // @ts-expect-error TS(2339): Property 'startdate' does not exist on type 'never... Remove this comment to see the full error message
        (s) => segment.startdate >= s.start && segment.startdate <= s.end
      );
      const entryDate =
        parentIndex >= 0
          ? summaryRanges[parentIndex].entryDate
          : // @ts-expect-error TS(2339): Property 'startdate' does not exist on type 'never... Remove this comment to see the full error message
            instantToDay(segment.startdate * 1000, timezone);
      // Summaries a sync merged into one entry share one group, so the
      // stage totals written below cover all of them.
      const entryId =
        parentIndex >= 0
          ? summaryEntryIds[parentIndex]
          : summaryEntryByDate.get(entryDate);
      const groupKey = entryId ?? `date:${entryDate}`;
      if (!stagesByEntry.has(groupKey)) {
        stagesByEntry.set(groupKey, { entryId, entryDate, segments: [] });
      }
      stagesByEntry.get(groupKey).segments.push(segment);
    }
  }
  for (const {
    entryId: summaryEntryId,
    entryDate,
    segments,
  } of stagesByEntry.values()) {
    let entryId = summaryEntryId;
    // If no summary was found for this date, we create a basic entry from the series
    if (!entryId) {
      const firstSegment = segments[0];
      const lastSegment = segments[segments.length - 1];
      const bedtime = new Date(firstSegment.startdate * 1000).toISOString();
      const wakeTime = new Date(lastSegment.enddate * 1000).toISOString();
      const basicEntry = await sleepRepository.upsertSleepEntry(
        userId,
        createdByUserId,
        {
          entry_date: entryDate,
          bedtime: bedtime,
          wake_time: wakeTime,
          source: 'Withings',
          duration_in_seconds: lastSegment.enddate - firstSegment.startdate,
          time_asleep_in_seconds: 0,
        }
      );
      entryId = basicEntry.id;
    }
    const stageAggregates = { deep: 0, light: 0, rem: 0, awake: 0 };
    for (const segment of segments) {
      const duration = segment.enddate - segment.startdate;
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      const stageType = SLEEP_STAGE_MAPPING[segment.state] || 'awake';
      const stageKey = stageType; // Already lowercase from SLEEP_STAGE_MAPPING
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      if (stageAggregates[stageKey] !== undefined) {
        // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
        stageAggregates[stageKey] += duration;
      }
      await sleepRepository.upsertSleepStageEvent(
        userId,
        entryId,
        {
          stage_type: stageType,
          start_time: new Date(segment.startdate * 1000).toISOString(),
          end_time: new Date(segment.enddate * 1000).toISOString(),
          duration_in_seconds: duration,
        },
        createdByUserId
      );
    }
    await sleepRepository.updateSleepEntry(userId, entryId, createdByUserId, {
      deep_sleep_seconds: stageAggregates.deep,
      light_sleep_seconds: stageAggregates.light,
      rem_sleep_seconds: stageAggregates.rem,
      awake_sleep_seconds: stageAggregates.awake,
      time_asleep_in_seconds:
        stageAggregates.deep + stageAggregates.light + stageAggregates.rem,
    });
    log(
      'info',
      `Processed ${segments.length} sleep stages for ${entryDate} for user ${userId}.`
    );
  }
}
async function upsertCustomMeasurementLogic(
  userId: string,
  createdByUserId: string,
  customMeasurement: WithingsCustomMeasurement,
  source = 'manual'
) {
  const {
    categoryName,
    value,
    entryDate,
    entryHour,
    entryTimestamp,
    frequency,
  } = customMeasurement;
  const displayName = HEALTH_TYPE_DISPLAY_NAMES[categoryName];
  let category = await measurementRepository.getCustomCategories(userId);
  category = category.find(
    (cat: { name: string }) => cat.name === categoryName
  );
  let categoryId;
  if (!category) {
    // Create new custom category if it doesn't exist
    const newCategoryData = {
      user_id: userId,
      name: categoryName,
      display_name: displayName ?? null,
      frequency: frequency, // 'Daily', 'Hourly', 'All', 'Unlimited'
      // The UI shows measurement_type as the unit (mmHg, bpm, kg, ...).
      measurement_type: CATEGORY_UNITS.get(categoryName) ?? 'health',
      data_type: typeof value === 'number' ? 'numeric' : 'text',
      created_by_user_id: createdByUserId,
    };
    const newCategory =
      await measurementRepository.createCustomCategory(newCategoryData);
    categoryId = newCategory.id;
    log(
      'info',
      `Created new custom category '${categoryName}' for user ${userId}.`
    );
  } else {
    categoryId = category.id;
    // Name a category the phone created before display names existed.
    if (displayName && !category.display_name) {
      await measurementRepository.updateCustomCategory(
        categoryId,
        userId,
        createdByUserId,
        { display_name: displayName }
      );
    }
  }
  // Upsert the custom measurement entry
  await measurementRepository.upsertCustomMeasurement(
    userId,
    createdByUserId,
    categoryId,
    value,
    entryDate,
    entryHour,
    entryTimestamp,
    null, // notes
    frequency,
    source
  );
}
async function processWithingsActivity(
  userId: string,
  createdByUserId: string,
  activities: unknown[] = []
) {
  if (!Array.isArray(activities) || activities.length === 0) {
    log('info', `No Withings activity data to process for user ${userId}.`);
    return;
  }
  for (const activity of activities) {
    // @ts-expect-error TS(2339): Property 'date' does not exist on type 'never'.
    const entryDate = activity.date; // "YYYY-MM-DD"
    // 1. Process Steps
    // @ts-expect-error TS(2339): Property 'steps' does not exist on type 'never'.
    if (activity.steps !== undefined) {
      await measurementRepository.upsertStepData(
        userId,
        createdByUserId,
        // @ts-expect-error TS(2339): Property 'steps' does not exist on type 'never'.
        activity.steps,
        entryDate,
        'Withings'
      );
      log(
        'info',
        // @ts-expect-error TS(2339): Property 'steps' does not exist on type 'never'.
        `Upserted Withings daily steps for user ${userId} on ${entryDate}: ${activity.steps}.`
      );
    }
    // 2. Process Total Calories (Active + Passive)
    // @ts-expect-error TS(2339): Property 'totalcalories' does not exist on type 'n... Remove this comment to see the full error message
    if (activity.totalcalories !== undefined) {
      const metricInfo = WITHINGS_METRIC_MAPPING.total_calories;
      await upsertCustomMeasurementLogic(
        userId,
        createdByUserId,
        {
          categoryName: metricInfo.categoryName,
          // @ts-expect-error TS(2339): Property 'totalcalories' does not exist on type 'n... Remove this comment to see the full error message
          value: activity.totalcalories,
          unit: metricInfo.unit,
          entryDate: entryDate,
          entryHour: 0,
          entryTimestamp: new Date(entryDate).toISOString(),
          frequency: metricInfo.frequency,
        },
        'Withings'
      );
    }
    // 3. Process Elevation (Floors)
    // @ts-expect-error TS(2339): Property 'elevation' does not exist on type 'never... Remove this comment to see the full error message
    if (activity.elevation !== undefined) {
      await upsertCustomMeasurementLogic(
        userId,
        createdByUserId,
        {
          categoryName: 'Floors Climbed',
          // @ts-expect-error TS(2339): Property 'elevation' does not exist on type 'never... Remove this comment to see the full error message
          value: activity.elevation,
          unit: 'count',
          entryDate: entryDate,
          entryHour: 0,
          entryTimestamp: new Date(entryDate).toISOString(),
          frequency: 'Daily',
        },
        'Withings'
      );
    }
  }
}

/**
 * The source_id a Withings workout's entry is stored under: the workout id,
 * else its start time. Without a per-workout source_id the entry would fall
 * back to the manual one-per-exercise-per-day rule, so a second workout of the
 * same category on one day would overwrite the first instead of being stored.
 */
export function withingsWorkoutSourceId(workout: unknown): string {
  const fields =
    typeof workout === 'object' && workout !== null
      ? (workout as { id?: unknown; startdate?: unknown })
      : {};
  return fields.id !== undefined && fields.id !== null
    ? String(fields.id)
    : `withings-workout-${String(fields.startdate)}`;
}

async function processWithingsWorkouts(
  userId: string,
  createdByUserId: string,
  workouts: unknown[] = []
) {
  if (!Array.isArray(workouts) || workouts.length === 0) {
    log('info', `No Withings workout data to process for user ${userId}.`);
    return;
  }
  // Define a mapping for Withings workout categories to SparkyFitness exercise names
  // This list can be expanded as more categories are identified or requested.
  const WITHINGS_WORKOUT_CATEGORY_MAPPING = {
    1: 'Walk',
    2: 'Run',
    3: 'Hiking',
    4: 'Skating',
    5: 'BMX',
    6: 'Cycling',
    7: 'Swimming',
    8: 'Surfing',
    9: 'Kitesurfing',
    10: 'Windsurfing',
    11: 'Bodyboard',
    12: 'Tennis',
    13: 'Table Tennis',
    14: 'Squash',
    15: 'Badminton',
    16: 'Lift Weights',
    17: 'Calisthenics',
    18: 'Elliptical',
    19: 'Pilates',
    20: 'Basketball',
    21: 'Soccer',
    22: 'Football',
    23: 'Rugby',
    24: 'Volleyball',
    25: 'Waterpolo',
    26: 'Horse Riding',
    27: 'Golf',
    28: 'Yoga',
    29: 'Dancing',
    30: 'Boxing',
    31: 'Fencing',
    32: 'Wrestling',
    33: 'Martial Arts',
    34: 'Skiing',
    35: 'Snowboarding',
    36: 'Other',
    128: 'No Activity',
    187: 'Rowing',
    188: 'Zumba',
    191: 'Baseball',
    192: 'Handball',
    193: 'Hockey',
    194: 'Ice Hockey',
    195: 'Climbing',
    196: 'Ice Skating',
    272: 'MultiSport',
    306: 'Indoor Walking',
    307: 'Indoor Running',
    308: 'Indoor Cycling',
  };
  // First, clear the Withings entries of the dates covered that this sync
  // will not write again (workouts removed in Withings). Workouts sent again
  // are kept and updated in place by their source_id, so what the person
  // edited on them (manual_fields, such as their own note) survives (#3467).
  const keepSourceIds = workouts.map(withingsWorkoutSourceId);
  const processedDates = new Set();
  for (const workout of workouts) {
    // @ts-expect-error TS(2339): Property 'startdate' does not exist on type 'never... Remove this comment to see the full error message
    if (!workout.startdate || isNaN(workout.startdate)) {
      log(
        'warn',
        `Invalid startdate in Withings workout: ${JSON.stringify(workout)}`
      );
      continue;
    }
    // @ts-expect-error TS(2339): Property 'startdate' does not exist on type 'never... Remove this comment to see the full error message
    const entryDate = new Date(workout.startdate * 1000)
      .toISOString()
      .split('T')[0];
    if (!processedDates.has(entryDate)) {
      await exerciseEntryRepository.deleteExerciseEntriesByEntrySourceAndDate(
        userId,
        entryDate,
        entryDate,
        'Withings',
        undefined,
        keepSourceIds
      );
      processedDates.add(entryDate);
    }
  }
  for (const workout of workouts) {
    try {
      // @ts-expect-error TS(2339): Property 'category' does not exist on type 'never'... Remove this comment to see the full error message
      const workoutCategory = workout.category;
      const exerciseName =
        // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
        WITHINGS_WORKOUT_CATEGORY_MAPPING[workoutCategory] ||
        `Withings Workout - Category ${workoutCategory}`;
      // The sourceId for the exercise definition remains the same, as it identifies the type of exercise.
      const exerciseSourceId = `withings-workout-${workoutCategory}`;
      let exercise = await exerciseRepository.getExerciseBySourceAndSourceId(
        'Withings',
        exerciseSourceId,
        userId
      ); // Corrected variable name
      if (!exercise) {
        // If not found by source and sourceId, try to find by name (for user-created exercises)
        // @ts-expect-error TS(2554): Expected 4 arguments, but got 2.
        const searchResults = await exerciseRepository.searchExercises(
          exerciseName,
          userId
        );
        if (searchResults && searchResults.length > 0) {
          exercise = searchResults[0]; // Use the first matching exercise
          log(
            'info',
            `Found existing exercise by name for Withings workout category ${workoutCategory}: ${exerciseName}`
          );
        }
      }
      if (!exercise) {
        // @ts-expect-error TS(2339): Property 'enddate' does not exist on type 'never'.
        const durationSeconds = workout.enddate - workout.startdate;
        // Create a new exercise if it doesn't exist
        const newExerciseData = {
          user_id: userId,
          name: exerciseName,
          category: 'Cardio', // Default category, can be refined
          calories_per_hour:
            // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
            workout.data.calories && durationSeconds > 0
              ? // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
                Math.round(workout.data.calories / (durationSeconds / 3600))
              : 300, // Estimate if possible, round to nearest integer
          description: `Automatically created from Withings workout category ${workoutCategory}.`,
          is_custom: true,
          shared_with_public: false,
          source: 'Withings',
          source_id: exerciseSourceId, // Corrected variable name
        };
        log(
          'debug',
          // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
          `Withings workout.data.calories: ${workout.data.calories}, durationSeconds: ${durationSeconds}`
        );
        log(
          'debug',
          // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
          `Withings workout raw data: ${JSON.stringify(workout.data)}`
        );
        log(
          'debug',
          `New exercise data before creation: ${JSON.stringify(newExerciseData)}`
        );
        exercise = await exerciseRepository.createExercise(newExerciseData);
        log(
          'info',
          `Created new exercise for Withings workout category ${workoutCategory}: ${exercise.name}`
        );
      }
      // Calculate duration in minutes
      // @ts-expect-error TS(2339): Property 'enddate' does not exist on type 'never'.
      const durationSeconds = workout.enddate - workout.startdate;
      const durationMinutes = Math.round(durationSeconds / 60);
      // Prepare exercise entry data
      // @ts-expect-error TS(2339): Property 'startdate' does not exist on type 'never... Remove this comment to see the full error message
      const entryDate = new Date(workout.startdate * 1000)
        .toISOString()
        .split('T')[0];
      // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
      const caloriesBurned = workout.data.calories || 0;
      const sourceId = withingsWorkoutSourceId(workout);
      const exerciseEntryData = {
        exercise_id: exercise.id,
        source_id: sourceId,
        duration_minutes: durationMinutes,
        calories_burned: caloriesBurned,
        entry_date: entryDate,
        // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
        notes: `Logged from Withings workout: ${exercise.name}. Distance: ${workout.data.distance || 0}m, Steps: ${workout.data.steps || 0}. Intensity: ${workout.data.intensity || 0}/100.`,
        // Withings reports metres; the column is kilometres.
        // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
        distance: workout.data.distance
          ? // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
            parseFloat((workout.data.distance / 1000).toFixed(2))
          : null,
        // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
        avg_heart_rate: workout.data.hr_average || null,
        sets: [
          {
            set_number: 1,
            set_type: 'Working Set',
            reps: 1,
            weight: 0,
            duration: durationSeconds,
            rest_time: 0,
            notes: '',
          },
        ],
      };
      const newEntry = await exerciseEntryRepository.createExerciseEntry(
        userId,
        exerciseEntryData,
        createdByUserId,
        'Withings'
      );
      log(
        'info',
        `Logged Withings workout entry for user ${userId}: ${exercise.name} on ${entryDate}.`
      );
      // Add activity details (HR Zones, etc.)
      if (newEntry && newEntry.id) {
        // Replaced, not added: a re-sent workout keeps its entry.
        await activityDetailsRepository.replaceActivityDetail(userId, {
          exercise_entry_id: newEntry.id,
          provider_name: 'Withings',
          detail_type: 'workout_summary',
          detail_data: {
            // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
            ...workout.data,
            hr_zones: {
              // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
              light: workout.data.hr_zone_0,
              // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
              moderate: workout.data.hr_zone_1,
              // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
              intense: workout.data.hr_zone_2,
              // @ts-expect-error TS(2339): Property 'data' does not exist on type 'never'.
              peak: workout.data.hr_zone_3,
            },
          },
          created_by_user_id: createdByUserId,
        });
      }
    } catch (error) {
      log(
        'error',
        // @ts-expect-error TS(2339): Property 'category' does not exist on type 'never'... Remove this comment to see the full error message
        `Error processing Withings workout for user ${userId}, workout category ${workout.category}: ${error.name}: ${error.message}`
      );
    }
  }
}
export { processWithingsMeasures };
export { processWithingsHeartData };
export { processWithingsSleepData };
export { processWithingsActivity };
export { processWithingsWorkouts };
export default {
  processWithingsMeasures,
  processWithingsHeartData,
  processWithingsSleepData,
  processWithingsActivity,
  processWithingsWorkouts,
};
