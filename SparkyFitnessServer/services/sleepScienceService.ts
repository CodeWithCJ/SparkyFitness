import sleepScienceRepository from '../models/sleepScienceRepository.js';
import { log } from '../config/logging.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  dayOfWeek,
  instantHourMinuteInZone,
  localDateToDay,
  mainSleepEntry,
  resolveRecordZone,
  sessionLoad,
  userHourMinute,
  median,
  daysBetween,
  todayInZone,
  circularMedian,
  computeBedtimeGuidance,
  BEDTIME_MIN_NIGHTS,
  BEDTIME_WAKE_HISTORY_DAYS,
} from '@workspace/shared';
import type { BedtimeGuidanceData } from '@workspace/shared';
import preferenceRepository from '../models/preferenceRepository.js';
import reportRepository from '../models/reportRepository.js';
import heartRateZoneService from './heartRateZoneService.js';
import {
  STRAIN_LOAD_FOR_MAX_ADDITION,
  STRAIN_MAX_ADDITION_HOURS,
  MAX_TRAINING_LOAD_SCORE,
  DECAY_LAMBDA,
  DEFAULT_SLEEP_NEED_HOURS,
  DEBT_WINDOW_DAYS,
  DEBT_THRESHOLDS,
  MCTQ_CONFIG,
  CHRONOTYPE_BOUNDARIES,
} from '../constants/sleepScienceConstants.js';
import { getRecoveryScore } from './reportService.js';
// ==========================================
// UTILITY FUNCTIONS
// ==========================================
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getDebtCategory(debtHours: any) {
  if (debtHours <= DEBT_THRESHOLDS.low.max) return 'low';
  if (debtHours <= DEBT_THRESHOLDS.moderate.max) return 'moderate';
  if (debtHours <= DEBT_THRESHOLDS.high.max) return 'high';
  return 'critical';
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function calculateDayWeight(dayIndex: any) {
  return Math.exp(-DECAY_LAMBDA * dayIndex);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function calculatePaybackNights(debtHours: any) {
  if (debtHours <= 0) return 0;
  return Math.ceil(debtHours);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mean(values: any) {
  if (values.length === 0) return 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return values.reduce((sum: any, v: any) => sum + v, 0) / values.length;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function standardDeviation(values: any) {
  if (values.length < 2) return 0;
  const avg = mean(values);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const squaredDiffs = values.map((v: any) => Math.pow(v - avg, 2));
  return Math.sqrt(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    squaredDiffs.reduce((a: any, b: any) => a + b, 0) / (values.length - 1)
  );
}
// The fields the wall-clock helpers read from a sleep-history row: epoch-ms
// GMT instants (pg returns the EXTRACT(EPOCH ...) numerics as strings) plus
// the optional recording-zone metadata columns.
type SleepZoneEntry = {
  sleepStartTimestampGMT?: number | string | null;
  sleepEndTimestampGMT?: number | string | null;
  record_timezone?: string | null;
  record_utc_offset_minutes?: number | null;
};
// Wall-clock hours derive from the zone the entry was recorded in when the
// row carries one; zone-less rows fall back to the profile timezone.
function getWakeHour(entry: SleepZoneEntry, timezone = 'UTC') {
  if (!entry.sleepEndTimestampGMT) return null;
  const ts = Number(entry.sleepEndTimestampGMT);
  if (isNaN(ts)) return null;
  const zone = resolveRecordZone(
    entry.record_timezone,
    entry.record_utc_offset_minutes
  ) ?? { kind: 'tz', tz: timezone };
  const { hour, minute } = instantHourMinuteInZone(ts, zone);
  return hour + minute / 60;
}
function getSleepHour(entry: SleepZoneEntry, timezone = 'UTC') {
  if (!entry.sleepStartTimestampGMT) return null;
  const ts = Number(entry.sleepStartTimestampGMT);
  if (isNaN(ts)) return null;
  const zone = resolveRecordZone(
    entry.record_timezone,
    entry.record_utc_offset_minutes
  ) ?? { kind: 'tz', tz: timezone };
  const { hour, minute } = instantHourMinuteInZone(ts, zone);
  return hour + minute / 60;
}
type SleepAmounts = {
  timeAsleepHours?: number | string | null;
  deepSleepMinutes?: number | string | null;
  remSleepMinutes?: number | string | null;
  lightSleepMinutes?: number | string | null;
  sleepDurationHours?: number | string | null;
};

function getTST(entry: SleepAmounts) {
  if (entry.timeAsleepHours) return Number(entry.timeAsleepHours);
  const deep = Number(entry.deepSleepMinutes) || 0;
  const rem = Number(entry.remSleepMinutes) || 0;
  const light = Number(entry.lightSleepMinutes) || 0;
  if (deep + rem + light > 0) return (deep + rem + light) / 60;
  if (entry.sleepDurationHours) return Number(entry.sleepDurationHours);
  return null;
}

type SleepHistoryEntry = SleepZoneEntry &
  SleepAmounts & {
    date: string | Date;
    duration_in_seconds?: number | string | null;
    bedtime?: string | Date | null;
  };

/**
 * One row per day from the sleep history, which holds a row per sleep: since
 * #3240 a nap is its own entry on the night's `entry_date`. Each day keeps its
 * main sleep (`mainSleepEntry`), so wake and bed times are the night's, plus
 * `dayAsleepHours`, the time asleep of all its sleeps, which sleep debt counts.
 * Days keep their order.
 */
function sleepDays<T extends SleepHistoryEntry>(
  history: readonly T[]
): (T & { dayAsleepHours: number | null })[] {
  const byDay = new Map<string, T[]>();
  for (const entry of history) {
    const day =
      typeof entry.date === 'string' ? entry.date : localDateToDay(entry.date);
    const sessions = byDay.get(day);
    if (sessions) sessions.push(entry);
    else byDay.set(day, [entry]);
  }
  return [...byDay.values()].map((sessions) => {
    const asleep = sessions
      .map((session) => getTST(session))
      .filter((hours): hours is number => hours !== null);
    return {
      ...(mainSleepEntry(sessions) ?? sessions[0]),
      dayAsleepHours:
        asleep.length > 0 ? asleep.reduce((sum, h) => sum + h, 0) : null,
    };
  });
}

async function getSleepDays(userId: string, days: number, timezone: string) {
  return sleepDays(
    await sleepScienceRepository.getSleepHistory(userId, days, timezone)
  );
}
// ==========================================
// SLEEP DEBT CALCULATION
// ==========================================
async function calculateSleepDebt(userId: string) {
  log('info', `Calculating sleep debt for user ${userId}`);
  const tz = await loadUserTimezone(userId);
  const profile = await sleepScienceRepository.getSleepProfile(userId);
  const sleepNeed = profile?.baseline_sleep_need
    ? Number(profile.baseline_sleep_need)
    : DEFAULT_SLEEP_NEED_HOURS;
  const history = await getSleepDays(userId, DEBT_WINDOW_DAYS, tz);
  if (history.length === 0) {
    return {
      currentDebt: 0,
      debtCategory: 'low',
      sleepNeed,
      last14Days: [],
      trend: { direction: 'stable', change7d: 0 },
      paybackTime: 0,
    };
  }
  let totalWeightedDebt = 0;
  let totalWeight = 0;
  const dailyBreakdown = [];
  for (let i = 0; i < history.length; i++) {
    const entry = history[i];
    const tst = entry.dayAsleepHours;
    if (tst === null) continue;
    const weight = calculateDayWeight(i);
    const deviation = sleepNeed - tst;
    // Allow negative deviation (surplus) to reduce weighted debt
    const weightedDebt = deviation * weight;
    totalWeightedDebt += weightedDebt;
    totalWeight += weight;
    dailyBreakdown.push({
      date: entry.date,
      tst: Math.round(tst * 100) / 100,
      deviation: Math.round(deviation * 100) / 100,
      weight: Math.round(weight * 1000) / 1000,
      weightedDebt: Math.round(weightedDebt * 100) / 100,
    });
  }
  // currentDebt can now be negative if user has a surplus
  const currentDebt =
    totalWeight > 0
      ? Math.round((totalWeightedDebt / totalWeight) * 100) / 100
      : 0;
  // Calculate 7-day trend
  const recent7 = dailyBreakdown.slice(0, 7);
  const older7 = dailyBreakdown.slice(7, 14);
  const recentAvgDebt =
    recent7.length > 0
      ? recent7.reduce((s, d) => s + d.deviation, 0) / recent7.length
      : 0;
  const olderAvgDebt =
    older7.length > 0
      ? older7.reduce((s, d) => s + d.deviation, 0) / older7.length
      : 0;
  const change7d = Math.round((recentAvgDebt - olderAvgDebt) * 100) / 100;
  const direction =
    change7d < -0.25 ? 'improving' : change7d > 0.25 ? 'worsening' : 'stable';
  return {
    currentDebt,
    debtCategory: getDebtCategory(currentDebt),
    sleepNeed,
    last14Days: dailyBreakdown,
    trend: { direction, change7d },
    paybackTime: calculatePaybackNights(currentDebt),
  };
}
// ==========================================
// MCTQ BASELINE CALCULATION
// ==========================================
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function classifyDaysAutomatically(history: any, timezone = 'UTC') {
  const dayBuckets = new Map();
  for (const entry of history) {
    const wakeHour = getWakeHour(entry, timezone);
    if (wakeHour === null) continue;
    const dateStr =
      typeof entry.date === 'string' ? entry.date : localDateToDay(entry.date);
    const dow = dayOfWeek(dateStr);
    if (!dayBuckets.has(dow)) dayBuckets.set(dow, []);
    dayBuckets.get(dow).push(wakeHour);
  }
  const classification = new Map();
  for (const [dow, wakeHours] of dayBuckets) {
    if (wakeHours.length < 3) {
      // Default: Mon-Fri = workday, Sat-Sun = freeday
      classification.set(dow, dow === 0 || dow === 6 ? 'freeday' : 'workday');
      continue;
    }
    const variance = standardDeviation(wakeHours) * 60; // to minutes
    classification.set(
      dow,
      variance > MCTQ_CONFIG.freedayWakeVarianceThreshold
        ? 'freeday'
        : 'workday'
    );
  }
  // Fill missing days with defaults
  for (let i = 0; i < 7; i++) {
    if (!classification.has(i)) {
      classification.set(i, i === 0 || i === 6 ? 'freeday' : 'workday');
    }
  }
  return classification;
}

async function calculateBaseline(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  windowDays = 90,
  timezone = 'UTC'
) {
  log(
    'info',
    `Calculating MCTQ baseline for user ${userId}, window=${windowDays} days`
  );
  const history = await getSleepDays(userId, windowDays, timezone);
  if (history.length < 14) {
    return {
      success: false,
      error: 'Insufficient data',
      message: `Only ${history.length} days available, need at least 14`,
    };
  }
  // Classify days
  const dayClassification = classifyDaysAutomatically(history, timezone);
  // Split history by day type
  const workdayEntries = [];
  const freedayEntries = [];
  for (const entry of history) {
    const tst = getTST(entry);
    if (tst === null || tst < 3 || tst > 14) continue;
    const dateStr =
      typeof entry.date === 'string' ? entry.date : localDateToDay(entry.date);
    const dow = dayOfWeek(dateStr);
    const dayType = dayClassification.get(dow) || 'workday';
    if (dayType === 'workday') {
      workdayEntries.push({ ...entry, tst });
    } else {
      freedayEntries.push({ ...entry, tst });
    }
  }
  // Confidence calculation
  let confidence = 'low';
  if (workdayEntries.length >= 40 && freedayEntries.length >= 16) {
    confidence = 'high';
  } else if (workdayEntries.length >= 20 && freedayEntries.length >= 8) {
    confidence = 'medium';
  }
  if (
    workdayEntries.length < MCTQ_CONFIG.minWorkdaysForCalculation / 2 ||
    freedayEntries.length < MCTQ_CONFIG.minFreedaysForCalculation / 2
  ) {
    const allTSTs = history
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((e: any) => getTST(e))
      .filter((t): t is number => t !== null && t >= 3 && t <= 14);
    let fallbackNeed = median(allTSTs);
    // Weighted pull toward default 8.25 if data is sparse
    const weight = Math.min(1, allTSTs.length / 30);
    fallbackNeed =
      fallbackNeed * weight + DEFAULT_SLEEP_NEED_HOURS * (1 - weight);
    fallbackNeed = Math.max(
      MCTQ_CONFIG.minSleepNeed,
      Math.min(MCTQ_CONFIG.maxSleepNeed - 1, fallbackNeed) // Cap at 9h for low confidence
    );
    await sleepScienceRepository.updateBaselineSleepNeed(userId, {
      baselineNeed: Math.round(fallbackNeed * 100) / 100,
      confidence: 'low',
      basedOnDays: allTSTs.length,
      sdWorkday: null,
      sdFreeday: null,
      socialJetlag: null,
    });
    return {
      success: true,
      sleepNeedIdeal: Math.round(fallbackNeed * 100) / 100,
      confidence: 'low',
      method: 'median_fallback',
      basedOnDays: allTSTs.length,
    };
  }
  // Calculate MCTQ
  const sdWorkday = mean(workdayEntries.map((e) => e.tst));
  const sdFreeday = mean(freedayEntries.map((e) => e.tst));
  const sdWeek = (5 * sdWorkday + 2 * sdFreeday) / 7;
  let sleepNeedIdeal;
  if (sdFreeday > sdWorkday) {
    // Standard MCTQ Correction
    sleepNeedIdeal = sdFreeday - (sdFreeday - sdWeek) / 2;
  } else {
    sleepNeedIdeal = sdWeek;
  }
  // If low/medium confidence, pull toward 8.25 to avoid outliers
  if (confidence !== 'high') {
    const targetWeight = confidence === 'medium' ? 0.7 : 0.4;
    sleepNeedIdeal =
      sleepNeedIdeal * targetWeight +
      DEFAULT_SLEEP_NEED_HOURS * (1 - targetWeight);
  }
  sleepNeedIdeal = Math.max(
    MCTQ_CONFIG.minSleepNeed,
    Math.min(MCTQ_CONFIG.maxSleepNeed, sleepNeedIdeal)
  );
  // Mid-sleep point calculation - uses actual TST to find the true middle
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const getMidSleep = (entry: any) => {
    const start = getSleepHour(entry, timezone);
    if (start === null) return null;
    const tst = getTST(entry);
    if (tst === null) return null;
    let mid = start + tst / 2;
    if (mid >= 24) mid -= 24;
    return mid;
  };
  const workdayMidSleeps = workdayEntries
    .map(getMidSleep)
    .filter((m) => m !== null);
  const freedayMidSleeps = freedayEntries
    .map(getMidSleep)
    .filter((m) => m !== null);
  const mswHour = workdayMidSleeps.length > 0 ? mean(workdayMidSleeps) : null;
  const msfHour = freedayMidSleeps.length > 0 ? mean(freedayMidSleeps) : null;
  const socialJetlag =
    mswHour !== null && msfHour !== null ? Math.abs(msfHour - mswHour) : null;
  // Determine data range
  const dates = history
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((e: any) =>
      typeof e.date === 'string' ? e.date : localDateToDay(e.date)
    )
    .sort();
  const dataStartDate = dates[0] || null;
  const dataEndDate = dates[dates.length - 1] || null;
  // Save to profile
  await sleepScienceRepository.updateBaselineSleepNeed(userId, {
    baselineNeed: Math.round(sleepNeedIdeal * 100) / 100,
    confidence,
    basedOnDays: history.length,
    sdWorkday: Math.round(sdWorkday * 100) / 100,
    sdFreeday: Math.round(sdFreeday * 100) / 100,
    socialJetlag:
      socialJetlag !== null ? Math.round(socialJetlag * 100) / 100 : null,
  });
  // Save calculation record
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const formatTimeFromHour = (h: any) => {
    if (h === null) return null;
    const hours = Math.floor(h);
    const minutes = Math.round((h - hours) * 60);
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`;
  };
  await sleepScienceRepository.saveCalculation(userId, {
    method: 'mctq_corrected',
    calculatedNeed: Math.round(sleepNeedIdeal * 100) / 100,
    confidence,
    basedOnDays: history.length,
    sdWorkday: Math.round(sdWorkday * 100) / 100,
    sdFreeday: Math.round(sdFreeday * 100) / 100,
    sdWeek: Math.round(sdWeek * 100) / 100,
    socialJetlag:
      socialJetlag !== null ? Math.round(socialJetlag * 100) / 100 : null,
    midSleepWorkday: formatTimeFromHour(mswHour),
    midSleepFreeday: formatTimeFromHour(msfHour),
    midSleepCorrected: null,
    workdaysCount: workdayEntries.length,
    freedaysCount: freedayEntries.length,
    dataStartDate,
    dataEndDate,
  });
  // Save day classifications
  const dayStats = getDayOfWeekStats(history, dayClassification, timezone);
  for (const stat of dayStats) {
    await sleepScienceRepository.upsertDayClassification(
      userId,
      stat.dayOfWeek,
      {
        classifiedAs: stat.dayType,
        meanWakeHour: stat.meanWakeHour,
        varianceMinutes: stat.varianceMinutes,
        sampleCount: stat.sampleCount,
      }
    );
  }
  return {
    success: true,
    sleepNeedIdeal: Math.round(sleepNeedIdeal * 100) / 100,
    sdWorkday: Math.round(sdWorkday * 100) / 100,
    sdFreeday: Math.round(sdFreeday * 100) / 100,
    sdWeek: Math.round(sdWeek * 100) / 100,
    socialJetlag:
      socialJetlag !== null ? Math.round(socialJetlag * 100) / 100 : null,
    confidence,
    basedOnDays: history.length,
    workdaysCount: workdayEntries.length,
    freedaysCount: freedayEntries.length,
    method: 'mctq_corrected',
    dataStartDate,
    dataEndDate,
  };
}

function getDayOfWeekStats(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  history: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  classification: any,
  timezone = 'UTC'
) {
  const buckets = new Map();
  for (const entry of history) {
    const wakeHour = getWakeHour(entry, timezone);
    if (wakeHour === null) continue;
    const dateStr =
      typeof entry.date === 'string' ? entry.date : localDateToDay(entry.date);
    const dow = dayOfWeek(dateStr);
    if (!buckets.has(dow)) buckets.set(dow, []);
    buckets.get(dow).push(wakeHour);
  }
  const stats = [];
  for (let dow = 0; dow < 7; dow++) {
    const wakeHours = buckets.get(dow) || [];
    const dayType = classification
      ? classification.get(dow)
      : dow === 0 || dow === 6
        ? 'freeday'
        : 'workday';
    stats.push({
      dayOfWeek: dow,
      meanWakeHour:
        wakeHours.length > 0 ? Math.round(mean(wakeHours) * 100) / 100 : null,
      varianceMinutes:
        wakeHours.length >= 2
          ? Math.round(standardDeviation(wakeHours) * 60 * 100) / 100
          : null,
      sampleCount: wakeHours.length,
      dayType,
    });
  }
  return stats;
}
// ==========================================
// MCTQ STATS
// ==========================================
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getMCTQStats(userId: any) {
  log('info', `Getting MCTQ stats for user ${userId}`);
  const profile = await sleepScienceRepository.getSleepProfile(userId);
  const latestCalc = await sleepScienceRepository.getLatestCalculation(userId);
  const dayClassifications =
    await sleepScienceRepository.getDayClassifications(userId);
  return {
    profile: profile
      ? {
          baselineSleepNeed:
            Number(profile.baseline_sleep_need) || DEFAULT_SLEEP_NEED_HOURS,
          method: profile.sleep_need_method || 'default',
          confidence: profile.sleep_need_confidence || 'low',
          basedOnDays: profile.sleep_need_based_on_days || 0,
          lastCalculated: profile.sleep_need_last_calculated,
          sdWorkday: profile.sd_workday_hours
            ? Number(profile.sd_workday_hours)
            : null,
          sdFreeday: profile.sd_freeday_hours
            ? Number(profile.sd_freeday_hours)
            : null,
          socialJetlag: profile.social_jetlag_hours
            ? Number(profile.social_jetlag_hours)
            : null,
        }
      : null,
    latestCalculation: latestCalc,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    dayClassifications: dayClassifications.map((d: any) => ({
      dayOfWeek: d.day_of_week,
      classifiedAs: d.classified_as,
      meanWakeHour: d.mean_wake_hour ? Number(d.mean_wake_hour) : null,
      varianceMinutes: d.variance_minutes ? Number(d.variance_minutes) : null,
      sampleCount: d.sample_count,
    })),
  };
}
// ==========================================
// DAILY NEED (WHOOP-style decomposition)
// ==========================================
/**
 * Strain for one day from its logged workouts (Apple Health, Health Connect,
 * manual): minutes weighted by heart rate zone, the same measure as the
 * training load report, so a workout with no granular zones still counts. Null
 * when nothing was logged, so the breakdown can tell "no training data" from
 * "rest day".
 */
async function getDayStrain(
  userId: string,
  day: string
): Promise<{ loadScore: number; addition: number } | null> {
  try {
    const [sessions, zones] = await Promise.all([
      reportRepository.getTrainingLoadSessions(userId, day, day),
      heartRateZoneService.resolveZonesForUser(userId),
    ]);
    if (sessions.length === 0) return null;
    const load = sessions.reduce(
      (sum, session) => sum + sessionLoad(session, zones.floors),
      0
    );
    const loadScore = Math.min(
      MAX_TRAINING_LOAD_SCORE,
      Math.round(load * 100) / 100
    );
    const addition =
      STRAIN_MAX_ADDITION_HOURS *
      Math.min(1, loadScore / STRAIN_LOAD_FOR_MAX_ADDITION);
    return { loadScore, addition };
  } catch (err) {
    log('warn', `Failed to compute training strain for user ${userId}:`, err);
    return null;
  }
}
/**
 * How recovered the person is on the morning of `day`: the readiness score
 * from the night before's sleep against tonight's need and, when a watch
 * recorded them, resting heart rate and HRV against their own 14-night
 * baseline (Apple Health and Health Connect attach both to sleep entries),
 * blended with training form. Null when there is no data for it or the lookup
 * fails, so a missing figure never blocks the sleep need.
 */
async function getMorningRecovery(
  userId: string,
  day: string,
  sleepNeedHours: number
): Promise<number | null> {
  try {
    return await getRecoveryScore(userId, day, sleepNeedHours);
  } catch (err) {
    log('warn', `Failed to compute recovery score for user ${userId}:`, err);
    return null;
  }
}
/**
 * Tonight's sleep need for `targetDate`: the baseline, plus the day's training
 * strain and a share of the sleep debt. Reads only.
 */
async function computeDailyNeed(userId: string, targetDate: string) {
  const profile = await sleepScienceRepository.getSleepProfile(userId);
  const baselineNeed = profile?.baseline_sleep_need
    ? Number(profile.baseline_sleep_need)
    : DEFAULT_SLEEP_NEED_HOURS;
  // Calculate sleep debt for strain/debt components
  const debtData = await calculateSleepDebt(userId);
  // Simple decomposition
  const strain = await getDayStrain(userId, targetDate);
  const strainAddition = strain?.addition ?? 0;
  const debtAddition = Math.min(debtData.currentDebt * 0.25, 2.0);
  const napSubtraction = 0; // Would need nap detection
  const totalNeed = Math.max(
    MCTQ_CONFIG.minSleepNeed,
    Math.min(
      MCTQ_CONFIG.maxSleepNeed + 2,
      baselineNeed + strainAddition + debtAddition - napSubtraction
    )
  );
  return {
    profile,
    baselineNeed,
    debtData,
    strain,
    strainAddition,
    debtAddition,
    napSubtraction,
    totalNeed,
  };
}

async function getDailyNeed(userId: string, targetDate: string) {
  log(
    'info',
    `Getting daily sleep need for user ${userId}, date=${targetDate}`
  );
  const {
    profile,
    baselineNeed,
    debtData,
    strain,
    strainAddition,
    debtAddition,
    napSubtraction,
    totalNeed,
  } = await computeDailyNeed(userId, targetDate);
  const recoveryScore = await getMorningRecovery(userId, targetDate, totalNeed);
  const breakdown = {
    date: targetDate,
    baseline_need: baselineNeed,
    strain_addition: Math.round(strainAddition * 100) / 100,
    debt_addition: Math.round(debtAddition * 100) / 100,
    nap_subtraction: Math.round(napSubtraction * 100) / 100,
    total_need: Math.round(totalNeed * 100) / 100,
    method: profile?.sleep_need_method || 'default',
    confidence: profile?.sleep_need_confidence || 'low',
    training_load_score: strain?.loadScore ?? null,
    current_debt_hours: debtData.currentDebt,
    nap_minutes: 0,
    recovery_score_yesterday: recoveryScore,
  };
  // Cache it
  try {
    await sleepScienceRepository.upsertDailyNeed(userId, targetDate, breakdown);
  } catch (err) {
    log(
      'warn',
      `Failed to cache daily sleep need for user ${userId} (possibly due to RLS write restrictions on delegates):`,
      err
    );
  }
  return breakdown;
}
// ==========================================
// BEDTIME GUIDANCE
// ==========================================
async function getBedtime(
  userId: string,
  date: string
): Promise<BedtimeGuidanceData> {
  const timezone = await loadUserTimezone(userId);
  const today = todayInZone(timezone);
  // Far enough back for the weekday wake times of `date`, which may be before
  // today (the phone asks about last night's bedtime after midnight).
  const historyDays =
    BEDTIME_WAKE_HISTORY_DAYS +
    (date < today ? Math.abs(daysBetween(date, today)) : 0);
  const [days, need, preferences] = await Promise.all([
    getSleepDays(userId, historyDays, timezone),
    computeDailyNeed(userId, date),
    preferenceRepository.getUserPreferences(userId),
  ]);
  const guidance = computeBedtimeGuidance({
    date,
    today,
    needHours: need.totalNeed,
    nights: days.map((entry) => {
      const inBed = Number(entry.sleepDurationHours) || null;
      // Time asleep from a figure that leaves out the awake time; the in-bed
      // length alone says nothing about how long falling asleep took.
      const hasAsleep =
        Boolean(entry.timeAsleepHours) ||
        Number(entry.deepSleepMinutes) +
          Number(entry.remSleepMinutes) +
          Number(entry.lightSleepMinutes) >
          0;
      return {
        day:
          typeof entry.date === 'string'
            ? entry.date
            : localDateToDay(entry.date),
        bedHour: getSleepHour(entry, timezone),
        wakeHour: getWakeHour(entry, timezone),
        inBedHours: inBed,
        asleepHours: hasAsleep ? getTST(entry) : null,
      };
    }),
  });
  return {
    date,
    ...guidance,
    sleepNeedHours: Math.round(need.totalNeed * 100) / 100,
    nightsNeeded: BEDTIME_MIN_NIGHTS,
    targetBedtime: preferences?.target_bedtime
      ? String(preferences.target_bedtime).slice(0, 5)
      : null,
  };
}
// ==========================================
// ENERGY CURVE (Two-Process Model)
// ==========================================
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getEnergyCurve(userId: any) {
  log('info', `Generating energy curve for user ${userId}`);
  const tz = await loadUserTimezone(userId);
  const history = await getSleepDays(userId, 14, tz);
  if (history.length < 3) {
    return {
      success: false,
      error: 'Insufficient data',
      message: 'Need at least 3 days of sleep data for energy curve',
    };
  }
  // Extract wake/sleep times for chronotype
  const wakeTimes = [];
  const sleepTimes = [];
  for (const entry of history) {
    const wh = getWakeHour(entry, tz);
    const sh = getSleepHour(entry, tz);
    if (wh !== null) wakeTimes.push(wh);
    if (sh !== null) sleepTimes.push(sh);
  }
  if (wakeTimes.length < 3) {
    return {
      success: false,
      error: 'Insufficient timestamp data',
      message: 'Need at least 3 days with wake/sleep timestamps',
    };
  }
  const medianWakeHour = median(wakeTimes);
  const medianSleepHour =
    sleepTimes.length > 0
      ? circularMedian(sleepTimes)
      : (medianWakeHour - 8 + 24) % 24; // Circadian parameters
  const nadirHour = medianWakeHour - 2;
  // Sleep debt
  const debtData = await calculateSleepDebt(userId);
  const debtPenaltyPercent = Math.min(debtData.currentDebt * 3, 30);
  // Generate 96 points (every 15 min)
  const now = new Date();
  const points = [];
  const startHour = 0;
  for (let i = 0; i < 96; i++) {
    const hour = startHour + i * 0.25;
    const time = new Date(now);
    time.setHours(Math.floor(hour), (hour % 1) * 60, 0, 0);
    // Hours since wake
    let hoursAwake = hour - medianWakeHour;
    if (hoursAwake < 0) hoursAwake += 24;
    // Process S (homeostatic)
    const tauRise = 18.2;
    let processS;
    if (hour >= medianSleepHour || hour < medianWakeHour) {
      // During sleep - decay
      const tauDecay = 4.2;
      let hoursSleeping;
      if (hour >= medianSleepHour) {
        hoursSleeping = hour - medianSleepHour;
      } else {
        hoursSleeping = 24 - medianSleepHour + hour;
      }
      processS = 0.8 * Math.exp(-hoursSleeping / tauDecay);
    } else {
      // During wake - rise
      processS = 1 - (1 - 0.1) * Math.exp(-hoursAwake / tauRise);
    }
    // Process C (circadian) - multi-harmonic
    const harmonics = [0.97, 0.22, 0.07, 0.03, 0.001];
    const phaseHours = hour - nadirHour;
    let processC = 0;
    for (let k = 0; k < harmonics.length; k++) {
      processC +=
        harmonics[k] * Math.sin((2 * Math.PI * (k + 1) * phaseHours) / 24);
    }
    // Normalize to 0-1
    const maxC = harmonics.reduce((s, h) => s + Math.abs(h), 0);
    processC = (processC + maxC) / (2 * maxC);
    // Energy calculation
    let energy = Math.round(processC * 100 - processS * 40);
    energy = Math.max(15, Math.min(100, energy));
    // Apply debt penalty
    energy = Math.round(energy * (1 - debtPenaltyPercent / 100));
    // Determine zone
    const sleepH = (medianSleepHour + 24) % 24;
    const wakeH = (medianWakeHour + 24) % 24;
    const melatoninStart = (sleepH - 2 + 24) % 24;
    let inSleepWindow;
    if (sleepH < wakeH) {
      inSleepWindow = hour >= sleepH && hour < wakeH;
    } else {
      inSleepWindow = hour >= sleepH || hour < wakeH;
    }
    // @ts-expect-error TS(7022): 'prevEnergy' implicitly has type 'any' because it ... Remove this comment to see the full error message
    const prevEnergy = i > 0 ? points[i - 1].energy : energy;
    // @ts-expect-error TS(7022): 'isIncreasing' implicitly has type 'any' because i... Remove this comment to see the full error message
    const isIncreasing = energy > prevEnergy;
    let zone;
    // Don't mark as sleep if already energy is climbing significantly (>30) or near wake time
    if (inSleepWindow && energy < 30 && !isIncreasing) {
      zone = 'sleep';
    } else if (hour >= melatoninStart && hour < sleepH) {
      zone = 'wind-down';
    } else if (energy >= 70) {
      zone = 'peak';
    } else if (energy <= 45) {
      zone = 'dip';
    } else {
      // Intermediate energy: rising or falling?
      zone = isIncreasing ? 'rising' : 'dip';
    }
    points.push({
      hour: Math.round(hour * 100) / 100,
      time: time.toISOString(),
      energy,
      zone,
      processS: Math.round(processS * 1000) / 1000,
      processC: Math.round(processC * 1000) / 1000,
    });
  }
  // Find current energy
  const { hour: nowHour, minute: nowMin } = userHourMinute(tz);
  const currentHour = nowHour + nowMin / 60;
  const currentIdx = Math.min(95, Math.round(currentHour * 4));
  const currentPoint = points[currentIdx];
  // Find next peak and dip
  let nextPeak = null;
  let nextDip = null;
  for (let i = currentIdx + 1; i < points.length; i++) {
    if (
      !nextPeak &&
      points[i].energy >= 70 &&
      (i === 0 || points[i].energy > points[i - 1].energy)
    ) {
      nextPeak = { hour: points[i].hour, energy: points[i].energy };
    }
    if (
      !nextDip &&
      points[i].energy <= 40 &&
      (i === 0 || points[i].energy < points[i - 1].energy)
    ) {
      nextDip = { hour: points[i].hour, energy: points[i].energy };
    }
    if (nextPeak && nextDip) break;
  }
  return {
    success: true,
    points,
    currentEnergy: currentPoint?.energy || 0,
    currentZone: currentPoint?.zone || 'rising',
    nextPeak,
    nextDip,
    melatoninWindow: {
      start: medianSleepHour - 2,
      end: medianSleepHour,
    },
    wakeTime: medianWakeHour,
    sleepDebtPenalty: debtPenaltyPercent,
  };
}
// ==========================================
// CHRONOTYPE
// ==========================================
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getChronotype(userId: any) {
  log('info', `Getting chronotype for user ${userId}`);
  const tz = await loadUserTimezone(userId);
  const history = await getSleepDays(userId, 30, tz);
  if (history.length < 7) {
    return {
      success: false,
      error: 'Insufficient data',
      message: `Only ${history.length} days available, need at least 7`,
    };
  }
  const wakeTimes = [];
  const sleepTimes = [];
  for (const entry of history) {
    const wh = getWakeHour(entry, tz);
    const sh = getSleepHour(entry, tz);
    if (wh !== null) wakeTimes.push(wh);
    if (sh !== null) sleepTimes.push(sh);
  }
  if (wakeTimes.length < 7) {
    return {
      success: false,
      error: 'Insufficient timestamp data',
      message: 'Need at least 7 days with wake timestamps',
    };
  }
  const medianWakeHour = median(wakeTimes);
  const medianSleepHour =
    sleepTimes.length > 0 ? circularMedian(sleepTimes) : null;
  // Classify
  let chronotype;
  if (medianWakeHour < CHRONOTYPE_BOUNDARIES.EARLY_BEFORE) {
    chronotype = 'early';
  } else if (medianWakeHour > CHRONOTYPE_BOUNDARIES.LATE_AFTER) {
    chronotype = 'late';
  } else {
    chronotype = 'intermediate';
  }
  // Circadian markers
  const nadirHour = medianWakeHour - 2;
  const acrophaseHour = nadirHour + 12;
  const melatoninStart = medianSleepHour !== null ? medianSleepHour - 2 : null;
  // Confidence
  let confidence;
  if (wakeTimes.length >= 14) {
    confidence = 'high';
  } else if (wakeTimes.length >= 10) {
    confidence = 'medium';
  } else {
    confidence = 'low';
  }
  // Format helpers
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const formatHour = (h: any) => {
    if (h === null) return null;
    const normalizedH = ((h % 24) + 24) % 24;
    const hours = Math.floor(normalizedH);
    const minutes = Math.round((normalizedH - hours) * 60);
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  };
  return {
    success: true,
    chronotype,
    averageWakeTime: formatHour(medianWakeHour),
    averageSleepTime: formatHour(medianSleepHour),
    circadianNadir: formatHour(nadirHour),
    circadianAcrophase: formatHour(acrophaseHour),
    melatoninWindowStart: formatHour(melatoninStart),
    melatoninWindowEnd: formatHour(medianSleepHour),
    basedOnDays: wakeTimes.length,
    confidence,
  };
}
// ==========================================
// DATA SUFFICIENCY CHECK
// ==========================================
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function checkDataSufficiency(userId: any) {
  log('info', `Checking data sufficiency for user ${userId}`);
  const tz = await loadUserTimezone(userId);
  const history = await getSleepDays(userId, 90, tz);
  const entriesWithTimestamps = history.filter(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (e: any) => e.sleepStartTimestampGMT && e.sleepEndTimestampGMT
  );
  // Classify to count workdays/freedays
  let workdayCount = 0;
  let freedayCount = 0;
  for (const entry of entriesWithTimestamps) {
    const dateStr =
      typeof entry.date === 'string' ? entry.date : localDateToDay(entry.date);
    const dow = dayOfWeek(dateStr);
    if (dow === 0 || dow === 6) {
      freedayCount++;
    } else {
      workdayCount++;
    }
  }
  const sufficient =
    workdayCount >= MCTQ_CONFIG.minWorkdaysForCalculation &&
    freedayCount >= MCTQ_CONFIG.minFreedaysForCalculation;
  let projectedConfidence = 'low';
  if (workdayCount >= 40 && freedayCount >= 16) {
    projectedConfidence = 'high';
  } else if (workdayCount >= 20 && freedayCount >= 8) {
    projectedConfidence = 'medium';
  }
  let recommendation;
  if (sufficient) {
    recommendation = 'Sufficient data available for MCTQ calculation.';
  } else {
    const workdaysNeeded = Math.max(
      0,
      MCTQ_CONFIG.minWorkdaysForCalculation - workdayCount
    );
    const freedaysNeeded = Math.max(
      0,
      MCTQ_CONFIG.minFreedaysForCalculation - freedayCount
    );
    recommendation = `Need ${workdaysNeeded} more workdays and ${freedaysNeeded} more free days of data.`;
  }
  return {
    sufficient,
    totalDays: history.length,
    daysWithTimestamps: entriesWithTimestamps.length,
    workdaysAvailable: workdayCount,
    freedaysAvailable: freedayCount,
    workdaysNeeded: MCTQ_CONFIG.minWorkdaysForCalculation,
    freedaysNeeded: MCTQ_CONFIG.minFreedaysForCalculation,
    projectedConfidence,
    recommendation,
  };
}
export { calculateSleepDebt };
export { calculateBaseline };
export { getMCTQStats };
export { getDailyNeed };
export { getBedtime };
export { getEnergyCurve };
export { getChronotype };
export { checkDataSufficiency };
export default {
  calculateSleepDebt,
  calculateBaseline,
  getMCTQStats,
  getDailyNeed,
  getBedtime,
  getEnergyCurve,
  getChronotype,
  checkDataSufficiency,
};
