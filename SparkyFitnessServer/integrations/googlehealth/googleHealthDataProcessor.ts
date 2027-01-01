import measurementRepository from '../../models/measurementRepository.js';
import exerciseEntryRepository from '../../models/exerciseEntry.js';
import exerciseRepository from '../../models/exercise.js';
import sleepRepository from '../../models/sleepRepository.js';
import { log } from '../../config/logging.js';
import { saveDailyVo2Max } from '../../utils/vo2MaxDailySummary.js';
import {
  mergeSleepDeviceDetails,
  saveSleepRestlessness,
} from '../../models/sleepNightRepository.js';
import {
  upsertSamplesByDay,
  type FlatHealthSample,
} from '../../services/healthMetricSampleWriter.js';
import { GOOGLE_HEALTH_SAMPLE_SOURCE } from './googleHealthAllDayHeartRate.js';
import {
  dayToUtcRange,
  todayInZone,
  instantToDay,
  utcOffsetMinutesFromIsoString,
} from '@workspace/shared';
import {
  parseDurationToSeconds,
  googleTimeToIso,
} from './googleHealthService.js';

// ──────────────────────────────────────────────────────────────────────────────
// Shared types
// ──────────────────────────────────────────────────────────────────────────────

type UserId = string;

interface GoogleDataResult {
  dataPoints: Record<string, unknown>[];
}

interface GoogleRollupResult {
  rollupDataPoints: Record<string, unknown>[];
}

interface CustomMeasurementInput {
  categoryName: string;
  value: number | string;
  unit: string;
  entryDate: string;
  entryHour: number;
  entryTimestamp: string;
  frequency: string;
}

type DateObj = { year?: number; month?: number; day?: number };
type CivilStartTimePoint = { date?: DateObj };

// ──────────────────────────────────────────────────────────────────────────────
// Shared helper
// ──────────────────────────────────────────────────────────────────────────────

// Auto-creates a custom measurement category if missing, then upserts the value.
// Mirrors the Fitbit version but uses 'Google Health' as source label.
async function upsertCustomMeasurementLogic(
  userId: UserId,
  createdByUserId: UserId,
  customMeasurement: CustomMeasurementInput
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
  const category = categories.find(
    (cat: { name: string; id: string }) => cat.name === categoryName
  );
  let categoryId;
  if (!category) {
    const newCategory = await measurementRepository.createCustomCategory({
      user_id: userId,
      name: categoryName,
      display_name: categoryName,
      frequency,
      measurement_type: 'health',
      data_type: typeof value === 'number' ? 'numeric' : 'text',
      created_by_user_id: createdByUserId,
    });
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
    `Synced from Google Health. Unit: ${unit}`,
    frequency,
    'Google Health',
    undefined,
    unit || undefined
  );
  if (written === null) {
    log(
      'warn',
      `Skipped Google Health measurement for '${categoryName}' (user ${userId}): incompatible unit '${unit}'.`
    );
  }
}

// Extracts YYYY-MM-DD from the Google Health startTime field of a data point.
// Tries structured date object first, falls back to ISO string parsing.
// Google Health data point date extraction.
// The date/time lives INSIDE the payload key (camelCase of data type), not at point.startTime.
//   - Daily types: payload.date = { year, month, day }
//   - Sample types: payload.sampleTime.physicalTime = ISO string
//   - Interval/session types: top-level startTime or payload.interval.civilStartTime.date
function extractDate(
  dataPoint: Record<string, unknown>,
  tz: string
): string | null {
  // Interval/session types (exercise, some custom types) carry top-level startTime
  const st = dataPoint.startTime;
  if (st) {
    if (
      typeof st === 'object' &&
      st !== null &&
      (st as Record<string, unknown>).date
    ) {
      const d = (st as Record<string, unknown>).date as Record<string, unknown>;
      if (d?.year) {
        return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
      }
    }
    if (typeof st === 'string') return instantToDay(new Date(st), tz);
  }

  // For daily and sample types: look inside every non-timestamp top-level key
  const SKIP = new Set([
    'startTime',
    'endTime',
    'sampleTime',
    'createTime',
    'updateTime',
    'dataSource',
  ]);
  for (const key of Object.keys(dataPoint)) {
    if (SKIP.has(key)) continue;
    const payload = dataPoint[key];
    if (!payload || typeof payload !== 'object') continue;

    const p = payload as Record<string, unknown>;

    // Daily aggregate: payload.date = { year, month, day }
    if (
      p.date &&
      typeof p.date === 'object' &&
      (p.date as Record<string, unknown>).year
    ) {
      const d = p.date as Record<string, unknown>;
      return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    }

    // Sample types: payload.sampleTime.physicalTime = "2026-06-07T..."
    const sampleTime = p.sampleTime as Record<string, unknown> | undefined;
    const physTime = sampleTime?.physicalTime ?? sampleTime?.physical_time;
    if (typeof physTime === 'string')
      return instantToDay(new Date(physTime), tz);

    // Session types inside payload: payload.interval.civilStartTime.date
    const interval = p.interval as Record<string, unknown> | undefined;
    const civilStart = interval?.civilStartTime ?? interval?.civil_start_time;
    const csd =
      civilStart && typeof civilStart === 'object'
        ? ((civilStart as Record<string, unknown>).date as
            Record<string, unknown> | undefined)
        : undefined;
    if (csd?.year) {
      return `${csd.year}-${String(csd.month).padStart(2, '0')}-${String(csd.day).padStart(2, '0')}`;
    }
    // payload.interval.startTime as string
    const ist = interval?.startTime ?? interval?.start_time;
    if (typeof ist === 'string') return instantToDay(new Date(ist), tz);
  }

  return null;
}

// ──────────────────────────────────────────────────────────────────────────────
// Resting Heart Rate
// Google data type: daily-resting-heart-rate
// Response: dataPoints[].dailyRestingHeartRate.beatsPerMinute
// ──────────────────────────────────────────────────────────────────────────────
function readDailyRestingHeartRate(
  point: Record<string, unknown>
): number | null {
  const bpm = (
    point.dailyRestingHeartRate as { beatsPerMinute?: unknown } | undefined
  )?.beatsPerMinute;
  if (bpm === null || bpm === undefined) return null;
  return bpm as number;
}

// Daily resting heart rate keyed by the same date processGoogleHeartRate stores it under.
function dailyRestingHeartRateByDate(
  data: GoogleDataResult | null | undefined,
  tz: string
): Map<string, number> {
  const byDate = new Map<string, number>();
  for (const point of data?.dataPoints ?? []) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    const bpm = readDailyRestingHeartRate(point as Record<string, unknown>);
    if (entryDate && bpm !== null) byDate.set(entryDate, bpm);
  }
  return byDate;
}

async function processGoogleHeartRate(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult,
  tz = 'UTC'
) {
  const points = data?.dataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health resting heart rate data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    if (!entryDate) continue;
    const bpm = readDailyRestingHeartRate(point as Record<string, unknown>);
    if (bpm === null) continue;
    await upsertCustomMeasurementLogic(userId, createdByUserId, {
      categoryName: 'Resting Heart Rate',
      value: bpm,
      unit: 'bpm',
      entryDate,
      entryHour: 0,
      entryTimestamp: new Date(entryDate).toISOString(),
      frequency: 'Daily',
    });
    log(
      'info',
      `Upserted Google Health resting HR for user ${userId} on ${entryDate}: ${bpm} bpm.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Steps — daily rollup
// Response: rollupDataPoints[].steps.countSum
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleSteps(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleRollupResult,
  _tz = 'UTC'
) {
  const points = data?.rollupDataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health steps data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const stepsPayload = point.steps as { countSum?: unknown } | undefined;
    const countSum = stepsPayload?.countSum;
    if (countSum === null || countSum === undefined) continue;
    const steps = parseInt(countSum as string, 10);
    if (isNaN(steps)) continue;

    // Timestamp from civilStartTime
    const cs = point.civilStartTime as CivilStartTimePoint | undefined;
    let entryDate: string | null = null;
    if (cs?.date) {
      const d = cs.date;
      entryDate = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    }
    if (!entryDate) continue;

    await measurementRepository.upsertStepData(
      userId,
      createdByUserId,
      steps,
      entryDate,
      'Google Health'
    );
    log(
      'info',
      `Upserted Google Health steps for user ${userId} on ${entryDate}: ${steps}.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Weight
// Google data type: weight
// Response: dataPoints[].weight.weightGrams (convert to kg)
// BMI not available from Google Health — skipped (Withings covers this separately)
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleWeight(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult,
  tz = 'UTC'
) {
  const points = data?.dataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health weight data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    if (!entryDate) continue;
    const grams = (point.weight as { weightGrams?: unknown } | undefined)
      ?.weightGrams;
    const weight = parseFloat(grams as string);
    if (isNaN(weight)) continue;
    const weightKg = weight / 1000;
    await measurementRepository.upsertCheckInMeasurements(
      userId,
      createdByUserId,
      entryDate,
      { weight: weightKg },
      'Google Health'
    );
    log(
      'info',
      `Upserted Google Health weight for user ${userId} on ${entryDate}: ${weightKg} kg.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// SpO2
// Google data types:
//   - daily-oxygen-saturation (overnight sleep summary: average/lower/upper %)
//   - oxygen-saturation (instantaneous samples: percentage)
// ──────────────────────────────────────────────────────────────────────────────
interface DailySpO2Summary {
  average: number;
  lowest?: number;
  highest?: number;
}

function parseFiniteNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(num) ? num : null;
}

function readSpO2Percentage(raw: unknown): number | null {
  const num = parseFiniteNumber(raw);
  if (num === null || num <= 0 || num > 100) return null;
  return num;
}

interface SpO2Sample {
  ms: number;
  value: number;
}

function readDailySpO2(
  point: Record<string, unknown>
): DailySpO2Summary | null {
  const payload = point.dailyOxygenSaturation as
    | {
        averagePercentage?: unknown;
      }
    | undefined;
  if (!payload) return null;
  const average = readSpO2Percentage(payload.averagePercentage);
  if (average === null) return null;
  // Google Health v4 lowerBoundPercentage / upperBoundPercentage are
  // confidence-interval bounds rather than observed min/max readings, so only
  // the daily average is extracted here.
  return {
    average: Math.round(average * 10) / 10,
  };
}

/**
 * Extracts timestamped instantaneous `oxygen-saturation` samples so sleep
 * enrichment can aggregate strictly within each session's [bedtime, wake_time]
 * interval without midnight-splitting or next-night bleed.
 */
function extractSpO2Samples(
  sampleData: GoogleDataResult | null | undefined
): SpO2Sample[] {
  const out: SpO2Sample[] = [];
  for (const point of sampleData?.dataPoints ?? []) {
    const o2 = point.oxygenSaturation as
      | {
          percentage?: unknown;
          sampleTime?: string | Record<string, unknown>;
          interval?: { startTime?: string | Record<string, unknown> };
        }
      | undefined;
    const pct = readSpO2Percentage(o2?.percentage);
    if (pct === null) continue;
    const rawSampleTime =
      o2?.sampleTime ??
      o2?.interval?.startTime ??
      (point.sampleTime as string | Record<string, unknown> | undefined) ??
      (
        point.interval as
          { startTime?: string | Record<string, unknown> } | undefined
      )?.startTime;
    const physicalTime =
      typeof rawSampleTime === 'object' &&
      rawSampleTime !== null &&
      typeof (rawSampleTime as { physicalTime?: unknown }).physicalTime ===
        'string'
        ? (rawSampleTime as { physicalTime: string }).physicalTime
        : rawSampleTime;
    const iso = googleTimeToIso(physicalTime);
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) {
      out.push({ ms, value: pct });
    }
  }
  return out;
}

/**
 * Daily overnight SpO2 summaries from Google Health's `daily-oxygen-saturation`
 * endpoint only, keyed by their payload date (which Google documents as the
 * UTC date of the sleep session's `endTime`).
 */
function dailySpO2SummariesByDate(
  dailyData: GoogleDataResult | null | undefined,
  tz: string
): Map<string, DailySpO2Summary> {
  const byDate = new Map<string, DailySpO2Summary>();
  for (const point of dailyData?.dataPoints ?? []) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    if (!entryDate) continue;
    const summary = readDailySpO2(point as Record<string, unknown>);
    if (summary) byDate.set(entryDate, summary);
  }
  return byDate;
}

function summarizeSpO2SamplesForInterval(
  samples: readonly SpO2Sample[] | undefined,
  startIso: string | null,
  endIso: string | null
): DailySpO2Summary | undefined {
  if (!samples?.length || !startIso || !endIso) return undefined;
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs
  ) {
    return undefined;
  }
  const values = samples
    .filter((s) => s.ms >= startMs && s.ms <= endMs)
    .map((s) => s.value);
  if (values.length === 0) return undefined;
  const average =
    Math.round((values.reduce((sum, v) => sum + v, 0) / values.length) * 10) /
    10;
  const summary: DailySpO2Summary = { average };
  if (values.length > 1) {
    summary.lowest = Math.round(Math.min(...values) * 10) / 10;
    summary.highest = Math.round(Math.max(...values) * 10) / 10;
  }
  return summary;
}

/**
 * Maps each Google Health sleep session's UTC wake date (the key Google uses
 * for `daily-oxygen-saturation`) to its local wake date in `tz`, so daily SpO2
 * summaries merge onto the same calendar day as local-dated intraday samples.
 */
interface UtcWakeMapping {
  localDate: string;
  minutesAsleep: number;
}

function sleepLocalWakeDateByUtcWakeDate(
  sleepData: GoogleDataResult | null | undefined,
  tz: string
): Map<string, UtcWakeMapping> {
  const best = new Map<string, UtcWakeMapping>();
  for (const point of sleepData?.dataPoints ?? []) {
    const sleep = point.sleep as Record<string, unknown> | undefined;
    if (!sleep) continue;
    const interval = (sleep.interval as Record<string, unknown>) || {};
    const summary = (sleep.summary as Record<string, unknown>) || {};
    const startIso = googleTimeToIso(
      (interval.startTime ?? point.startTime) as
        string | Record<string, unknown> | undefined
    );
    const endIso = googleTimeToIso(
      (interval.endTime ?? point.endTime) as
        string | Record<string, unknown> | undefined
    );
    const wakeIso = endIso ?? startIso;
    if (!wakeIso) continue;
    const wakeMs = Date.parse(wakeIso);
    if (!Number.isFinite(wakeMs)) continue;
    const utcWakeDate = new Date(wakeMs).toISOString().slice(0, 10);
    const localDate = instantToDay(wakeIso, tz);
    const minutesAsleep = parseInt(summary.minutesAsleep as string, 10) || 0;
    const existing = best.get(utcWakeDate);
    if (!existing || minutesAsleep > existing.minutesAsleep) {
      best.set(utcWakeDate, { localDate, minutesAsleep });
    }
  }
  return best;
}

/**
 * Daily calendar-day SpO2 keyed by the same date `processGoogleSpO2` stores.
 * Prefers Google Health's `daily-oxygen-saturation` summary when present
 * (remapped from its UTC wake date to the local wake date when sleep sessions
 * are supplied) and falls back to aggregating instantaneous `oxygen-saturation`
 * samples by local day.
 */
function dailySpO2ByDate(
  dailyData: GoogleDataResult | null | undefined,
  sampleData: GoogleDataResult | null | undefined,
  tz: string,
  utcToLocalWakeDate?: Map<string, UtcWakeMapping>
): Map<string, DailySpO2Summary> {
  const byDate = new Map<string, DailySpO2Summary>();

  const samplesByDate = new Map<string, number[]>();
  for (const point of sampleData?.dataPoints ?? []) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    if (!entryDate) continue;
    const pct = readSpO2Percentage(
      (point.oxygenSaturation as { percentage?: unknown } | undefined)
        ?.percentage
    );
    if (pct === null) continue;
    const list = samplesByDate.get(entryDate);
    if (list) list.push(pct);
    else samplesByDate.set(entryDate, [pct]);
  }
  for (const [entryDate, values] of samplesByDate) {
    const avg =
      Math.round((values.reduce((sum, v) => sum + v, 0) / values.length) * 10) /
      10;
    const summary: DailySpO2Summary = { average: avg };
    if (values.length > 1) {
      summary.lowest = Math.round(Math.min(...values) * 10) / 10;
      summary.highest = Math.round(Math.max(...values) * 10) / 10;
    }
    byDate.set(entryDate, summary);
  }

  const dailyBest = new Map<
    string,
    { summary: DailySpO2Summary; mapped: boolean; minutesAsleep: number }
  >();
  for (const [utcDate, summary] of dailySpO2SummariesByDate(dailyData, tz)) {
    const mapping = utcToLocalWakeDate?.get(utcDate);
    const localDate = mapping?.localDate ?? utcDate;
    const mapped = mapping !== undefined;
    const minutesAsleep = mapping?.minutesAsleep ?? -1;
    const existing = dailyBest.get(localDate);
    if (
      !existing ||
      (mapped && !existing.mapped) ||
      (mapped && existing.mapped && minutesAsleep > existing.minutesAsleep)
    ) {
      dailyBest.set(localDate, { summary, mapped, minutesAsleep });
    }
  }
  for (const [localDate, { summary }] of dailyBest) {
    byDate.set(localDate, summary);
  }

  return byDate;
}

async function processGoogleSpO2(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult | null | undefined,
  tz = 'UTC',
  dailyData: GoogleDataResult | null | undefined = null,
  sleepData: GoogleDataResult | null | undefined = null
) {
  const utcToLocalWakeDate = sleepData
    ? sleepLocalWakeDateByUtcWakeDate(sleepData, tz)
    : undefined;
  const byDate = dailySpO2ByDate(dailyData, data, tz, utcToLocalWakeDate);
  if (byDate.size === 0) {
    log('info', `No Google Health SpO2 data for user ${userId}.`);
    return;
  }
  for (const [entryDate, summary] of byDate) {
    await upsertCustomMeasurementLogic(userId, createdByUserId, {
      categoryName: 'SpO2',
      value: summary.average,
      unit: '%',
      entryDate,
      entryHour: 0,
      entryTimestamp: new Date(entryDate).toISOString(),
      frequency: 'Daily',
    });
    log(
      'info',
      `Upserted Google Health SpO2 for user ${userId} on ${entryDate}: ${summary.average}%.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Skin Temperature Variation
// Google data type: daily-sleep-temperature-derivations
// Response: dataPoints[].dailySleepTemperatureDerivations.{nightlyTemperatureCelsius, baselineTemperatureCelsius}
// Relative value = nightly - baseline (same metric as Fitbit's nightlyRelative)
// ──────────────────────────────────────────────────────────────────────────────
interface DailySkinTempSummary {
  /** Absolute mean skin temperature during sleep (°C), when in a valid range. */
  celsius?: number;
  /** Signed nightly difference from the 30-day baseline (°C). */
  deviation?: number;
}

const SKIN_TEMP_MIN_C = 20;
const SKIN_TEMP_MAX_C = 45;
const SKIN_TEMP_MAX_DEVIATION_C = 10;

function readDailySkinTemperature(
  point: Record<string, unknown>
): DailySkinTempSummary | null {
  const fields = point.dailySleepTemperatureDerivations as
    | {
        nightlyTemperatureCelsius?: unknown;
        baselineTemperatureCelsius?: unknown;
      }
    | undefined;
  if (!fields) return null;
  const nightly = parseFiniteNumber(fields.nightlyTemperatureCelsius);
  const baseline = parseFiniteNumber(fields.baselineTemperatureCelsius);

  const celsius =
    nightly !== null && nightly >= SKIN_TEMP_MIN_C && nightly <= SKIN_TEMP_MAX_C
      ? Math.round(nightly * 100) / 100
      : undefined;

  let deviation: number | undefined;
  if (nightly !== null && baseline !== null) {
    const relative = Math.round((nightly - baseline) * 1000) / 1000;
    if (Math.abs(relative) <= SKIN_TEMP_MAX_DEVIATION_C) {
      deviation = relative;
    }
  }

  if (celsius === undefined && deviation === undefined) return null;
  return {
    ...(celsius !== undefined && { celsius }),
    ...(deviation !== undefined && { deviation }),
  };
}

function dailySkinTemperatureByDate(
  data: GoogleDataResult | null | undefined,
  tz: string
): Map<string, DailySkinTempSummary> {
  const byDate = new Map<string, DailySkinTempSummary>();
  for (const point of data?.dataPoints ?? []) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    if (!entryDate) continue;
    const summary = readDailySkinTemperature(point as Record<string, unknown>);
    if (summary) byDate.set(entryDate, summary);
  }
  return byDate;
}

async function processGoogleTemperature(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult,
  tz = 'UTC'
) {
  const byDate = dailySkinTemperatureByDate(data, tz);
  if (byDate.size === 0) {
    log('info', `No Google Health skin temperature data for user ${userId}.`);
    return;
  }
  const skinSamples: FlatHealthSample[] = [];
  for (const [entryDate, temp] of byDate) {
    if (temp.deviation !== undefined) {
      await upsertCustomMeasurementLogic(userId, createdByUserId, {
        categoryName: 'Skin Temperature Variation',
        value: temp.deviation,
        unit: 'C',
        entryDate,
        entryHour: 0,
        entryTimestamp: new Date(entryDate).toISOString(),
        frequency: 'Daily',
      });
      log(
        'info',
        `Upserted Google Health skin temp variation for user ${userId} on ${entryDate}: ${temp.deviation} C.`
      );
    }
    const { start } = dayToUtcRange(entryDate, tz);
    skinSamples.push({
      entry_date: entryDate,
      timestamp: start,
      ...(temp.celsius !== undefined && {
        celsius: temp.celsius,
        temperature_celsius: temp.celsius,
      }),
      ...(temp.deviation !== undefined && {
        deviation_celsius: Math.round(temp.deviation * 100) / 100,
      }),
      device_name: GOOGLE_HEALTH_SAMPLE_SOURCE,
    });
  }
  if (skinSamples.length > 0) {
    await upsertSamplesByDay(
      userId,
      createdByUserId,
      'skin_temperature',
      GOOGLE_HEALTH_SAMPLE_SOURCE,
      skinSamples
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Height (used as profile proxy)
// Google data type: height
// Response: dataPoints[].height.heightMillimeters (convert to cm)
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleProfile(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult,
  date: string | null = null,
  timezone = 'UTC'
) {
  const points = data?.dataPoints;
  if (!points || points.length === 0) return;
  // Use the most recent height entry
  let latestMm: number | null = null;
  for (const point of points) {
    const mm = (point.height as { heightMillimeters?: unknown } | undefined)
      ?.heightMillimeters;
    if (
      mm !== null &&
      mm !== undefined &&
      (latestMm === null || parseFloat(mm as string) > latestMm)
    ) {
      latestMm = parseFloat(mm as string);
    }
  }
  if (latestMm === null) return;
  const heightCm = latestMm / 10;
  const syncDate = date || todayInZone(timezone);
  await measurementRepository.upsertCheckInMeasurements(
    userId,
    createdByUserId,
    syncDate,
    { height: heightCm },
    'Google Health'
  );
  log(
    'info',
    `Upserted Google Health height for user ${userId}: ${heightCm} cm.`
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// HRV
// Google data type: daily-heart-rate-variability
// Response: dataPoints[].dailyHeartRateVariability.averageHeartRateVariabilityMilliseconds
// ──────────────────────────────────────────────────────────────────────────────
function readDailyHrv(point: Record<string, unknown>): number | null {
  const rmssd = (
    point.dailyHeartRateVariability as
      { averageHeartRateVariabilityMilliseconds?: unknown } | undefined
  )?.averageHeartRateVariabilityMilliseconds;
  if (rmssd === null || rmssd === undefined) return null;
  return parseFloat(rmssd as string);
}

// Daily HRV (RMSSD) keyed by the same date processGoogleHRV stores it under.
function dailyHrvByDate(
  data: GoogleDataResult | null | undefined,
  tz: string
): Map<string, number> {
  const byDate = new Map<string, number>();
  for (const point of data?.dataPoints ?? []) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    const hrv = readDailyHrv(point as Record<string, unknown>);
    if (entryDate && hrv !== null && !Number.isNaN(hrv))
      byDate.set(entryDate, hrv);
  }
  return byDate;
}

async function processGoogleHRV(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult,
  tz = 'UTC'
) {
  const points = data?.dataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health HRV data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    if (!entryDate) continue;
    const rmssd = readDailyHrv(point as Record<string, unknown>);
    if (rmssd === null) continue;
    await upsertCustomMeasurementLogic(userId, createdByUserId, {
      categoryName: 'HRV',
      value: rmssd,
      unit: 'ms',
      entryDate,
      entryHour: 0,
      entryTimestamp: new Date(entryDate).toISOString(),
      frequency: 'Daily',
    });
    log(
      'info',
      `Upserted Google Health HRV for user ${userId} on ${entryDate}: ${rmssd} ms.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Respiratory Rate
// Google data type: daily-respiratory-rate
// Response: dataPoints[].dailyRespiratoryRate.breathsPerMinute
// ──────────────────────────────────────────────────────────────────────────────
function readDailyRespiratoryRate(
  point: Record<string, unknown>
): number | null {
  const br = parseFiniteNumber(
    (point.dailyRespiratoryRate as { breathsPerMinute?: unknown } | undefined)
      ?.breathsPerMinute
  );
  if (br === null || br <= 0) return null;
  return br;
}

// Daily respiratory rate keyed by the same date processGoogleRespiratoryRate stores.
function dailyRespiratoryRateByDate(
  data: GoogleDataResult | null | undefined,
  tz: string
): Map<string, number> {
  const byDate = new Map<string, number>();
  for (const point of data?.dataPoints ?? []) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    const br = readDailyRespiratoryRate(point as Record<string, unknown>);
    if (entryDate && br !== null) byDate.set(entryDate, br);
  }
  return byDate;
}

async function processGoogleRespiratoryRate(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult,
  tz = 'UTC'
) {
  const points = data?.dataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health respiratory rate data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    if (!entryDate) continue;
    const br = readDailyRespiratoryRate(point as Record<string, unknown>);
    if (br === null) continue;
    await upsertCustomMeasurementLogic(userId, createdByUserId, {
      categoryName: 'Respiratory Rate',
      value: br,
      unit: 'brpm',
      entryDate,
      entryHour: 0,
      entryTimestamp: new Date(entryDate).toISOString(),
      frequency: 'Daily',
    });
    log(
      'info',
      `Upserted Google Health respiratory rate for user ${userId} on ${entryDate}: ${br} brpm.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Active Zone Minutes — daily rollup
// Response: rollupDataPoints[].activeZoneMinutes.{sumInFatBurnHeartZone, sumInCardioHeartZone, sumInPeakHeartZone}
// Stored as total AZM = fat_burn + cardio + peak (matches Fitbit's activeZoneMinutes field)
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleActiveZoneMinutes(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleRollupResult,
  _tz = 'UTC'
) {
  const points = data?.rollupDataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health AZM data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const azm = point.activeZoneMinutes as
      | {
          sumInFatBurnHeartZone?: unknown;
          sumInCardioHeartZone?: unknown;
          sumInPeakHeartZone?: unknown;
        }
      | undefined;
    if (!azm) continue;

    const cs = point.civilStartTime as CivilStartTimePoint | undefined;
    let entryDate: string | null = null;
    if (cs?.date) {
      const d = cs.date;
      entryDate = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    }
    if (!entryDate) continue;

    const fatBurn = parseInt(azm.sumInFatBurnHeartZone as string, 10) || 0;
    const cardio = parseInt(azm.sumInCardioHeartZone as string, 10) || 0;
    const peak = parseInt(azm.sumInPeakHeartZone as string, 10) || 0;
    const total = fatBurn + cardio + peak;
    if (total === 0) continue;

    await upsertCustomMeasurementLogic(userId, createdByUserId, {
      categoryName: 'Active Zone Minutes',
      value: total,
      unit: 'min',
      entryDate,
      entryHour: 0,
      entryTimestamp: new Date(entryDate).toISOString(),
      frequency: 'Daily',
    });
    log(
      'info',
      `Upserted Google Health AZM for user ${userId} on ${entryDate}: ${total} min.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Sleep
// Google data type: sleep
// Response: dataPoints[].sleep.{summary, stages[], interval, shortAwakenings[]}
// Stages: AWAKE, LIGHT, DEEP, REM
// shortAwakenings is what the Google Health app shows as Restlessness. They
// overlap the stages (their type is the stage they happened in), so they are
// kept apart from the stages and never added to a sleep total.
// ──────────────────────────────────────────────────────────────────────────────
interface SleepBiometricsByDate {
  hrvByDate?: Map<string, number>;
  restingHrByDate?: Map<string, number>;
  respiratoryRateByDate?: Map<string, number>;
  spo2ByDate?: Map<string, DailySpO2Summary>;
  spo2Samples?: SpO2Sample[];
  skinTempByDate?: Map<string, DailySkinTempSummary>;
}

async function processGoogleSleep(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult,
  tz = 'UTC',
  biometrics: SleepBiometricsByDate = {}
) {
  const points = data?.dataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health sleep data for user ${userId}.`);
    return;
  }
  // Collect the longest session per anchor date (last-writer-wins produces wrong results
  // when a short false-positive doze has a later civil_start_time than the real main sleep).
  type SleepCandidate = {
    entryData: {
      entry_date: string;
      bedtime: string | null;
      wake_time: string | null;
      duration_in_seconds: number;
      time_asleep_in_seconds: number;
      sleep_score?: number | null;
      source: string;
      deep_sleep_seconds: number;
      light_sleep_seconds: number;
      rem_sleep_seconds: number;
      awake_sleep_seconds: number;
    };
    stages: Record<string, unknown>[];
    restless: { t: string; end: string }[];
    minutesAsleep: number;
  };
  const bestPerDate = new Map<string, SleepCandidate>();

  for (const point of points) {
    const sleepPayload = point.sleep as
      | {
          summary?: Record<string, unknown>;
          interval?: Record<string, unknown>;
          stages?: Record<string, unknown>[];
          shortAwakenings?: Record<string, unknown>[];
        }
      | undefined;
    if (!sleepPayload) continue;

    const summary = sleepPayload.summary || {};
    const interval = sleepPayload.interval || {};
    const stages = sleepPayload.stages || [];
    const restless = (sleepPayload.shortAwakenings || []).flatMap((span) => {
      const t = googleTimeToIso(
        span.startTime as string | Record<string, unknown> | undefined
      );
      const end = googleTimeToIso(
        span.endTime as string | Record<string, unknown> | undefined
      );
      return t && end ? [{ t, end }] : [];
    });

    const rawStartTime = (interval.startTime ?? point.startTime) as
      string | Record<string, unknown> | undefined;
    const startIso = googleTimeToIso(rawStartTime);
    const endIso = googleTimeToIso(
      (interval.endTime ?? point.endTime) as
        string | Record<string, unknown> | undefined
    );
    if (!startIso) continue;

    // Only the string form can carry an explicit ±HH:MM recording-zone
    // suffix; the {date,time} object form and Z/naive strings make no zone
    // claim, so those rows fall back to the profile timezone at read time.
    const recordUtcOffsetMinutes =
      typeof rawStartTime === 'string'
        ? utcOffsetMinutesFromIsoString(rawStartTime)
        : null;

    // Anchor to the wake-up day, matching how Google Health / Fitbit file a
    // sleep session (it belongs to the day the session ends, not the day you
    // fell asleep). Fall back to the start day when there is no end time.
    const sleepDate = instantToDay(endIso ?? startIso, tz);

    const minutesAsleep = parseInt(summary.minutesAsleep as string, 10) || 0;
    const minutesInPeriod =
      parseInt(summary.minutesInSleepPeriod as string, 10) || 0;
    const minutesToFall =
      parseInt(summary.minutesToFallAsleep as string, 10) || 0;

    let deepSec = 0,
      lightSec = 0,
      remSec = 0,
      awakeSec = 0;
    for (const stage of stages) {
      const stageStart = googleTimeToIso(
        stage.startTime as string | Record<string, unknown> | undefined
      );
      const stageEnd = googleTimeToIso(
        stage.endTime as string | Record<string, unknown> | undefined
      );
      if (!stageStart || !stageEnd) continue;
      const durationSec = Math.round(
        (new Date(stageEnd).getTime() - new Date(stageStart).getTime()) / 1000
      );
      switch (stage.type) {
        case 'DEEP':
          deepSec += durationSec;
          break;
        case 'LIGHT':
          lightSec += durationSec;
          break;
        case 'REM':
          remSec += durationSec;
          break;
        case 'AWAKE':
          awakeSec += durationSec;
          break;
      }
    }

    const durationSec = endIso
      ? Math.round(
          (new Date(endIso).getTime() - new Date(startIso).getTime()) / 1000
        )
      : minutesInPeriod * 60;

    const entryData = {
      entry_date: sleepDate,
      bedtime: startIso,
      wake_time: endIso,
      ...(recordUtcOffsetMinutes !== null
        ? { record_utc_offset_minutes: recordUtcOffsetMinutes }
        : {}),
      duration_in_seconds: durationSec,
      time_asleep_in_seconds: minutesAsleep * 60,
      source: 'Google Health',
      deep_sleep_seconds: deepSec,
      light_sleep_seconds: lightSec,
      rem_sleep_seconds: remSec,
      awake_sleep_seconds: awakeSec || minutesToFall * 60,
    };

    const existing = bestPerDate.get(sleepDate);
    if (!existing || minutesAsleep > existing.minutesAsleep) {
      bestPerDate.set(sleepDate, {
        entryData,
        stages,
        restless,
        minutesAsleep,
      });
    }
  }

  for (const [sleepDate, { entryData, stages, restless }] of bestPerDate) {
    // Google Health v4 keys `daily-oxygen-saturation` by the UTC date of the
    // sleep session's endTime rather than the local wake date.
    const wakeRaw = entryData.wake_time ?? entryData.bedtime;
    const wakeInstantMs = wakeRaw ? Date.parse(wakeRaw) : Number.NaN;
    const utcWakeDate = Number.isFinite(wakeInstantMs)
      ? new Date(wakeInstantMs).toISOString().slice(0, 10)
      : sleepDate;
    const spo2 =
      biometrics.spo2ByDate?.get(utcWakeDate) ??
      summarizeSpO2SamplesForInterval(
        biometrics.spo2Samples,
        entryData.bedtime,
        entryData.wake_time
      );
    const skinTemp = biometrics.skinTempByDate?.get(sleepDate);
    const result = await sleepRepository.upsertSleepEntry(
      userId,
      createdByUserId,
      {
        ...entryData,
        avg_overnight_hrv: biometrics.hrvByDate?.get(sleepDate),
        resting_heart_rate: biometrics.restingHrByDate?.get(sleepDate),
        average_respiration_value:
          biometrics.respiratoryRateByDate?.get(sleepDate),
        average_spo2_value: spo2?.average,
        lowest_spo2_value: spo2?.lowest,
        highest_spo2_value: spo2?.highest,
      },
      { keepExistingBiometrics: true }
    );

    if (result?.id && skinTemp?.deviation !== undefined) {
      try {
        await mergeSleepDeviceDetails(userId, createdByUserId, result.id, {
          skin_temp_deviation_c: skinTemp.deviation,
        });
      } catch (error: unknown) {
        log(
          'error',
          `Error storing Google Health skin temperature deviation for user ${userId} on ${sleepDate}:`,
          error
        );
      }
    }

    if (result?.id) {
      // Optional extra: the night is saved, so a failure here is only logged
      // and the next sync writes it again.
      try {
        await saveSleepRestlessness(
          userId,
          createdByUserId,
          result.id,
          restless
        );
        if (restless.length > 0) {
          log(
            'info',
            `Upserted ${restless.length} restless moments for entry ${result.id}.`
          );
        }
      } catch (error: unknown) {
        log(
          'error',
          `Error storing Google Health restlessness for user ${userId} on ${sleepDate}:`,
          error
        );
      }
    }

    if (result?.id && stages.length > 0) {
      await sleepRepository.deleteSleepStageEventsByEntryId(userId, result.id);
      for (const stage of stages) {
        const stageStart = googleTimeToIso(
          stage.startTime as string | Record<string, unknown> | undefined
        );
        const stageEnd = googleTimeToIso(
          stage.endTime as string | Record<string, unknown> | undefined
        );
        if (!stageStart || !stageEnd) continue;
        const durationSec = Math.round(
          (new Date(stageEnd).getTime() - new Date(stageStart).getTime()) / 1000
        );
        const stageTypeMap: Record<string, string> = {
          AWAKE: 'awake',
          LIGHT: 'light',
          DEEP: 'deep',
          REM: 'rem',
        };
        // Sleep Google Health did not stage is `asleep`, never light (#4126).
        const stageType = stageTypeMap[stage.type as string] || 'asleep';
        await sleepRepository.upsertSleepStageEvent(
          userId,
          result.id,
          {
            stage_type: stageType,
            start_time: stageStart,
            end_time: stageEnd,
            duration_in_seconds: durationSec,
          },
          createdByUserId
        );
      }
    }
    log(
      'info',
      `Upserted Google Health sleep for user ${userId} on ${sleepDate}.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Exercises / Activities
// Google data type: exercise
// Response: dataPoints[].exercise.{activeDuration, displayName, exerciseType, metricsSummary}
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleActivities(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult,
  startDate: string | null = null,
  tz = 'UTC'
) {
  const points = data?.dataPoints;
  if (!points || points.length === 0) return;
  for (const point of points) {
    const exercise = point.exercise as
      | {
          displayName?: string;
          activeDuration?: string;
          exerciseType?: string;
          metricsSummary?: Record<string, unknown>;
        }
      | undefined;
    if (!exercise) continue;

    const entryDate = extractDate(point as Record<string, unknown>, tz);
    if (!entryDate) continue;
    if (startDate && entryDate < startDate) continue;

    const durationSeconds = parseDurationToSeconds(exercise.activeDuration);
    if (!durationSeconds) continue;

    const metrics = exercise.metricsSummary || {};
    const exerciseName =
      exercise.displayName || exercise.exerciseType || 'Google Health Activity';

    let exerciseRecord = await exerciseRepository.findExerciseByNameAndUserId(
      exerciseName,
      userId
    );
    if (!exerciseRecord) {
      exerciseRecord = await exerciseRepository.createExercise({
        user_id: userId,
        name: exerciseName,
        category: 'Other',
        source: 'Google Health',
        is_custom: true,
        shared_with_public: false,
      });
    }
    if (!exerciseRecord) {
      log(
        'error',
        `Failed to find or create exercise record for ${exerciseName}`
      );
      continue;
    }

    const avgHR = metrics.averageHeartRateBeatsPerMinute
      ? parseInt(metrics.averageHeartRateBeatsPerMinute as string, 10)
      : null;
    const calories = metrics.caloriesKcal
      ? Math.round(parseFloat(metrics.caloriesKcal as string))
      : 0;
    // API returns distanceMillimeters; fall back to distanceMeters for forward-compat
    const distanceKm = metrics.distanceMillimeters
      ? parseFloat(metrics.distanceMillimeters as string) / 1_000_000
      : metrics.distanceMeters
        ? parseFloat(metrics.distanceMeters as string) / 1000
        : undefined;
    const steps = metrics.steps ? parseInt(metrics.steps as string, 10) : 0;

    // Extract the numeric ID from the data point name ("users/.../dataPoints/<id>")
    const pointName = typeof point.name === 'string' ? point.name : null;
    const nameId = pointName?.split('/').pop() ?? null;
    const sourceId =
      (point.dataPointId as string | undefined) ?? nameId ?? null;

    const entryData = {
      exercise_id: exerciseRecord.id,
      entry_date: entryDate,
      duration_minutes: Math.round(durationSeconds / 60),
      calories_burned: calories,
      distance: distanceKm,
      avg_heart_rate: avgHR,
      steps: steps || undefined,
      notes: 'Synced from Google Health.',
      entry_source: 'Google Health',
      source_id: sourceId,
      sets: [
        {
          set_number: 1,
          set_type: 'Working Set',
          duration: Math.round(durationSeconds),
          notes: 'Automatically created from Google Health sync',
        },
      ],
    };

    // Written with the entry so a re-sync replaces the detail instead of
    // adding another copy.
    await exerciseEntryRepository.createExerciseEntry(
      userId,
      entryData,
      createdByUserId,
      'Google Health',
      null,
      {
        activityDetail: {
          provider_name: 'Google Health',
          detail_type: 'full_activity_data',
          detail_data: point,
          created_by_user_id: String(createdByUserId),
          updated_by_user_id: String(createdByUserId),
        },
      }
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Body Fat
// Google data type: body-fat
// Response: dataPoints[].bodyFat.percentage (0-100)
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleBodyFat(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult,
  tz = 'UTC'
) {
  const points = data?.dataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health body fat data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    if (!entryDate) continue;
    const pct = (point.bodyFat as { percentage?: unknown } | undefined)
      ?.percentage;
    const bodyFatPct = parseFloat(pct as string);
    if (isNaN(bodyFatPct)) continue;
    await measurementRepository.upsertCheckInMeasurements(
      userId,
      createdByUserId,
      entryDate,
      { body_fat_percentage: bodyFatPct },
      'Google Health'
    );
    log(
      'info',
      `Upserted Google Health body fat for user ${userId} on ${entryDate}: ${pct}%.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Hydration / Water
// Google data type: hydration-log (dailyRollUp)
// Response: rollupDataPoints[].amountConsumed.millilitersSum
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleWater(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleRollupResult,
  _tz = 'UTC'
) {
  const points = data?.rollupDataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health hydration data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const ml = (
      point.amountConsumed as { millilitersSum?: unknown } | undefined
    )?.millilitersSum;
    if (ml === null || ml === undefined) continue;
    const water = Math.round(parseFloat(ml as string));
    if (water <= 0) continue;

    const cs = point.civilStartTime as CivilStartTimePoint | undefined;
    let entryDate: string | null = null;
    if (cs?.date) {
      const d = cs.date;
      entryDate = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    }
    if (!entryDate) continue;

    await measurementRepository.upsertWaterData(
      userId,
      createdByUserId,
      water,
      entryDate,
      'googlehealth'
    );
    log(
      'info',
      `Upserted Google Health water for user ${userId} on ${entryDate}: ${water} ml.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Core Body Temperature
// Google data type: core-body-temperature
// Response: dataPoints[].coreBodyTemperature.temperatureCelsius
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleCoreTemperature(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult,
  tz = 'UTC'
) {
  const points = data?.dataPoints;
  if (!points || points.length === 0) {
    log(
      'info',
      `No Google Health core body temperature data for user ${userId}.`
    );
    return;
  }
  for (const point of points) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    if (!entryDate) continue;
    const temp = (
      point.coreBodyTemperature as
        { temperatureCelsius?: number | string } | undefined
    )?.temperatureCelsius;
    if (temp === null || temp === undefined) continue;
    const celsius = Number(temp);
    if (!Number.isFinite(celsius)) continue;
    await upsertCustomMeasurementLogic(userId, createdByUserId, {
      categoryName: 'Core Temperature',
      value: celsius,
      unit: 'C',
      entryDate,
      entryHour: 0,
      entryTimestamp: new Date(entryDate).toISOString(),
      frequency: 'Daily',
    });
    log(
      'info',
      `Upserted Google Health core temp for user ${userId} on ${entryDate}: ${temp} C.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// VO2 Max — matches Fitbit's cardioFitnessScore
// Google data type: daily-vo2-max
// Response: dataPoints[].dailyVo2Max.vo2MaxMillilitersPerKilogramPerMinute
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleVO2Max(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleDataResult,
  tz = 'UTC'
) {
  const points = data?.dataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health VO2 Max data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const entryDate = extractDate(point as Record<string, unknown>, tz);
    if (!entryDate) continue;
    const payload = point.dailyVo2Max as
      | { vo2MaxMillilitersPerKilogramPerMinute?: unknown; vo2Max?: unknown }
      | undefined;
    if (!payload) continue;
    // Field name varies; try the documented long form then a short alias
    const vo2 =
      payload.vo2MaxMillilitersPerKilogramPerMinute ?? payload.vo2Max ?? null;
    if (vo2 === null || vo2 === undefined) continue;
    await upsertCustomMeasurementLogic(userId, createdByUserId, {
      categoryName: 'VO2 Max',
      value: parseFloat(vo2 as string),
      unit: 'ml/kg/min',
      entryDate,
      entryHour: 0,
      entryTimestamp: new Date(entryDate).toISOString(),
      frequency: 'Daily',
    });
    await saveDailyVo2Max(
      userId,
      createdByUserId,
      entryDate,
      parseFloat(vo2 as string),
      'googlehealth'
    );
    log(
      'info',
      `Upserted Google Health VO2 Max for user ${userId} on ${entryDate}: ${vo2} ml/kg/min.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Activity Minutes breakdown — matches Fitbit's minutesSedentary/LightlyActive/FairlyActive/VeryActive
// Google data types: active-minutes and sedentary-period (dailyRollup)
// Response: rollupDataPoints[].activeMinutes.activeMinutesRollupByActivityLevel[].{activityLevel, activeMinutesSum}
//           rollupDataPoints[].sedentaryPeriod.durationSum (e.g. "31740s")
// Levels: LIGHT, MODERATE, VIGOROUS. A level missing from a day's rollup had 0 minutes.
// These are Google's own daily totals, already merged across devices. The per-minute
// activity-level stream is not: a tracker and the phone each report the same minute,
// so summing it counts those minutes twice.
// ──────────────────────────────────────────────────────────────────────────────
type ActiveMinutesRollup = {
  activeMinutesRollupByActivityLevel?: Array<{
    activityLevel?: string;
    activeMinutesSum?: string | number;
  }>;
};
type SedentaryPeriodRollup = { durationSum?: string };

const ACTIVE_MINUTES_CATEGORIES: Array<[string, string]> = [
  ['LIGHT', 'Minutes Lightly Active'],
  ['MODERATE', 'Minutes Fairly Active'],
  ['VIGOROUS', 'Minutes Very Active'],
];

async function processGoogleActivityMinutes(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleRollupResult,
  _tz = 'UTC'
) {
  const points = data?.rollupDataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health activity minutes data for user ${userId}.`);
    return;
  }

  for (const point of points) {
    const d = (point.civilStartTime as CivilStartTimePoint | undefined)?.date;
    if (!d?.year) continue;
    const entryDate = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;

    const values: Array<[string, number]> = [];
    const byLevel = (point.activeMinutes as ActiveMinutesRollup | undefined)
      ?.activeMinutesRollupByActivityLevel;
    if (byLevel && byLevel.length > 0) {
      for (const [level, categoryName] of ACTIVE_MINUTES_CATEGORIES) {
        const sum = byLevel.find(
          (r) => r.activityLevel === level
        )?.activeMinutesSum;
        const minutes = sum === undefined ? 0 : Number(sum);
        if (Number.isFinite(minutes)) values.push([categoryName, minutes]);
      }
    }
    const sedentarySeconds = parseDurationToSeconds(
      (point.sedentaryPeriod as SedentaryPeriodRollup | undefined)?.durationSum
    );
    if (sedentarySeconds !== null) {
      values.push(['Minutes Sedentary', Math.round(sedentarySeconds / 60)]);
    }
    if (values.length === 0) continue;

    for (const [categoryName, value] of values) {
      await upsertCustomMeasurementLogic(userId, createdByUserId, {
        categoryName,
        value,
        unit: 'min',
        entryDate,
        entryHour: 0,
        entryTimestamp: new Date(entryDate).toISOString(),
        frequency: 'Daily',
      });
    }
    log(
      'info',
      `Upserted Google Health activity minutes for user ${userId} on ${entryDate}.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Distance — new metric (no Fitbit equivalent in existing integration)
// Google data type: distance (dailyRollup)
// Response: rollupDataPoints[].distance.distanceMeters (sum in metres → stored as km)
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleDistance(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleRollupResult,
  _tz = 'UTC'
) {
  const points = data?.rollupDataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health distance data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const payload = point.distance as
      { millimetersSum?: unknown; distanceMillimeters?: unknown } | undefined;
    if (!payload) continue;
    // Confirmed field name from Fitbit_Fetch.py: millimetersSum (mm → km = /1,000,000)
    const mm = payload.millimetersSum ?? payload.distanceMillimeters ?? null;
    if (mm === null) continue;
    const distanceKm =
      Math.round((parseFloat(mm as string) / 1_000_000) * 100) / 100;
    if (distanceKm <= 0) continue;

    const cs = point.civilStartTime as CivilStartTimePoint | undefined;
    let entryDate: string | null = null;
    if (cs?.date) {
      const d = cs.date;
      entryDate = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    }
    if (!entryDate) continue;

    await upsertCustomMeasurementLogic(userId, createdByUserId, {
      categoryName: 'Distance',
      value: distanceKm,
      unit: 'km',
      entryDate,
      entryHour: 0,
      entryTimestamp: new Date(entryDate).toISOString(),
      frequency: 'Daily',
    });
    log(
      'info',
      `Upserted Google Health distance for user ${userId} on ${entryDate}: ${distanceKm} km.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Floors — new metric (no Fitbit equivalent in existing integration)
// Google data type: floors (dailyRollup)
// Response: rollupDataPoints[].floors.countSum (confirmed via diagnostic 2026-06-08)
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleFloors(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleRollupResult,
  _tz = 'UTC'
) {
  const points = data?.rollupDataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health floors data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const payload = point.floors as
      | { countSum?: unknown; floorCountSum?: unknown; floorsSum?: unknown }
      | undefined;
    if (!payload) {
      log(
        'warn',
        `[floors] point has no 'floors' key — keys: ${Object.keys(point).join(', ')}`
      );
      continue;
    }
    // Confirmed field name from diagnostic: countSum (not floorCountSum)
    const raw =
      payload.countSum ?? payload.floorCountSum ?? payload.floorsSum ?? null;
    if (raw === null) {
      log(
        'warn',
        `[floors] no known sum field — payload keys: ${Object.keys(payload).join(', ')}`
      );
      continue;
    }
    const floors = Math.round(parseFloat(raw as string));
    if (floors <= 0) continue;

    const cs = point.civilStartTime as CivilStartTimePoint | undefined;
    let entryDate: string | null = null;
    if (cs?.date) {
      const d = cs.date;
      entryDate = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    }
    if (!entryDate) continue;

    await upsertCustomMeasurementLogic(userId, createdByUserId, {
      categoryName: 'Floors',
      value: floors,
      unit: 'floors',
      entryDate,
      entryHour: 0,
      entryTimestamp: new Date(entryDate).toISOString(),
      frequency: 'Daily',
    });
    log(
      'info',
      `Upserted Google Health floors for user ${userId} on ${entryDate}: ${floors}.`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Daily Calories — new metric (no Fitbit equivalent in existing integration)
// Google data type: total-calories (dailyRollup)
// Response: rollupDataPoints[].totalCalories.kilocaloriesSum
// ──────────────────────────────────────────────────────────────────────────────
async function processGoogleCalories(
  userId: UserId,
  createdByUserId: UserId,
  data: GoogleRollupResult,
  _tz = 'UTC'
) {
  const points = data?.rollupDataPoints;
  if (!points || points.length === 0) {
    log('info', `No Google Health daily calories data for user ${userId}.`);
    return;
  }
  for (const point of points) {
    const payload = point.totalCalories as
      | {
          kcalSum?: unknown;
          kilocaloriesSum?: unknown;
          energyKilocaloriesSum?: unknown;
        }
      | undefined;
    if (!payload) continue;
    // Confirmed field name from Fitbit_Fetch.py: kcalSum
    const raw =
      payload.kcalSum ??
      payload.kilocaloriesSum ??
      payload.energyKilocaloriesSum ??
      null;
    if (raw === null) continue;
    const kcal = Math.round(parseFloat(raw as string));
    if (kcal <= 0) continue;

    const cs = point.civilStartTime as CivilStartTimePoint | undefined;
    let entryDate: string | null = null;
    if (cs?.date) {
      const d = cs.date;
      entryDate = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    }
    if (!entryDate) continue;

    await upsertCustomMeasurementLogic(userId, createdByUserId, {
      categoryName: 'Daily Calories',
      value: kcal,
      unit: 'kcal',
      entryDate,
      entryHour: 0,
      entryTimestamp: new Date(entryDate).toISOString(),
      frequency: 'Daily',
    });
    log(
      'info',
      `Upserted Google Health daily calories for user ${userId} on ${entryDate}: ${kcal} kcal.`
    );
  }
}

export { processGoogleHeartRate };
export { processGoogleSteps };
export { processGoogleWeight };
export { processGoogleSpO2 };
export { processGoogleTemperature };
export { processGoogleProfile };
export { processGoogleHRV };
export { processGoogleRespiratoryRate };
export { processGoogleActiveZoneMinutes };
export { processGoogleSleep };
export {
  dailyHrvByDate,
  dailyRestingHeartRateByDate,
  dailyRespiratoryRateByDate,
  dailySpO2ByDate,
  dailySpO2SummariesByDate,
  extractSpO2Samples,
  dailySkinTemperatureByDate,
};
export type {
  DailySpO2Summary,
  DailySkinTempSummary,
  SleepBiometricsByDate,
  SpO2Sample,
};
export { processGoogleActivities };
export { processGoogleBodyFat };
export { processGoogleWater };
export { processGoogleCoreTemperature };
export { processGoogleVO2Max };
export { processGoogleActivityMinutes };
export { processGoogleDistance };
export { processGoogleFloors };
export { processGoogleCalories };
export default {
  dailyHrvByDate,
  dailyRestingHeartRateByDate,
  dailyRespiratoryRateByDate,
  dailySpO2ByDate,
  dailySpO2SummariesByDate,
  extractSpO2Samples,
  dailySkinTemperatureByDate,
  processGoogleHeartRate,
  processGoogleSteps,
  processGoogleWeight,
  processGoogleSpO2,
  processGoogleTemperature,
  processGoogleProfile,
  processGoogleHRV,
  processGoogleRespiratoryRate,
  processGoogleActiveZoneMinutes,
  processGoogleSleep,
  processGoogleActivities,
  processGoogleBodyFat,
  processGoogleWater,
  processGoogleCoreTemperature,
  processGoogleVO2Max,
  processGoogleActivityMinutes,
  processGoogleDistance,
  processGoogleFloors,
  processGoogleCalories,
};
