import type { PoolClient } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import {
  addDays,
  computeSleepScore,
  moodValueToTag,
  RAW_STRESS_DATA_CATEGORY_NAME,
} from '@workspace/shared';
import {
  atTime,
  clamp,
  dayOfWeek,
  insertRows,
  intBetween,
  progressForOffset,
  roundTo,
  unit,
  type SeedSqlValue,
} from './seedUtils.js';

// ---------------------------------------------------------------------------
// Daily body trend and Garmin summaries
// ---------------------------------------------------------------------------

export interface DailyVitals {
  day: string;
  progress: number;
  weight: number;
  bodyFat: number;
  steps: number;
  restingHeartRate: number;
  waist: number;
  neck: number;
  hips: number;
  muscleMass: number;
}

export function restingHeartRateForDay(day: string, progress: number): number {
  return Math.round(52 + (1 - progress) * 5 + unit(`${day}:rhr`) * 2);
}

export function buildDailyVitalsSeries(
  today: string,
  days: number
): DailyVitals[] {
  const totalDays = Math.max(1, Math.round(days));
  const vitals: DailyVitals[] = [];
  for (let offset = totalDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const progress = progressForOffset(offset, totalDays);
    const dow = dayOfWeek(day);
    const weight = roundTo(
      80 +
        (1 - progress) * 5.4 +
        Math.sin(offset / 3) * 0.25 +
        (unit(`${day}:weight`) - 0.5) * 0.3,
      1
    );
    const steps =
      7000 +
      Math.round(unit(`${day}:steps`) * 3500) +
      (dow === 0 || dow === 6 ? 900 : 0);
    vitals.push({
      day,
      progress,
      weight,
      bodyFat: roundTo(
        17.6 + (1 - progress) * 2.4 + (unit(`${day}:bodyFat`) - 0.5) * 0.4,
        1
      ),
      steps,
      restingHeartRate: restingHeartRateForDay(day, progress),
      waist: roundTo(
        86.0 + (1 - progress) * 5.5 + (unit(`${day}:waist`) - 0.5) * 0.8,
        1
      ),
      neck: roundTo(
        37.6 + (1 - progress) * 0.8 + (unit(`${day}:neck`) - 0.5) * 0.2,
        1
      ),
      hips: roundTo(
        100.8 + (1 - progress) * 3.0 + (unit(`${day}:hips`) - 0.5) * 0.4,
        1
      ),
      muscleMass: roundTo(
        34.9 - (1 - progress) * 0.5 + (unit(`${day}:muscle`) - 0.5) * 0.2,
        1
      ),
    });
  }
  return vitals;
}

export interface DailyHealthMetricSeed {
  day: string;
  totalSteps: number;
  stepGoal: number;
  totalDistanceMeters: number;
  floorsAscended: number;
  floorsDescended: number;
  activeCalories: number;
  bmrCalories: number;
  totalCalories: number;
  moderateIntensityMinutes: number;
  vigorousIntensityMinutes: number;
  exerciseMinutes: number;
  standHours: number;
  restingHeartRate: number;
  heartRateRecovery1Min: number;
  vo2Max: number;
  fitnessAge: number;
  recoveryTimeHours: number;
  trainingReadinessScore: number;
  enduranceScore: number;
  weeklyTrainingLoad: number;
  acuteTrainingLoad: number;
  chronicTrainingLoad: number;
  acwrRatio: number;
  avgStressLevel: number;
  maxStressLevel: number;
  bodyBatteryCharged: number;
  bodyBatteryDrained: number;
  bodyBatteryHighest: number;
  bodyBatteryLowest: number;
}

export function buildDailyHealthMetrics(
  vitals: readonly DailyVitals[]
): DailyHealthMetricSeed[] {
  return vitals.map((v) => {
    const day = v.day;
    const activeCalories = Math.round(360 + v.steps / 28);
    const bmrCalories = 1589;
    const moderate = intBetween(`${day}:mod`, 20, 55);
    const vigorous = intBetween(`${day}:vig`, 0, 20);
    return {
      day,
      totalSteps: v.steps,
      stepGoal: 10000,
      totalDistanceMeters: roundTo(v.steps * 0.74, 1),
      floorsAscended: intBetween(`${day}:floorsUp`, 4, 16),
      floorsDescended: intBetween(`${day}:floorsDown`, 4, 16),
      activeCalories,
      bmrCalories,
      totalCalories: activeCalories + bmrCalories,
      moderateIntensityMinutes: moderate,
      vigorousIntensityMinutes: vigorous,
      exerciseMinutes: moderate + vigorous * 2,
      standHours: intBetween(`${day}:stand`, 8, 13),
      restingHeartRate: v.restingHeartRate,
      heartRateRecovery1Min: intBetween(`${day}:hrr`, 22, 34),
      vo2Max: roundTo(
        44 + v.progress * 3.2 + (unit(`${day}:vo2`) - 0.5) * 0.4,
        1
      ),
      fitnessAge: roundTo(
        31.5 - v.progress * 2.5 + (unit(`${day}:fage`) - 0.5) * 0.4,
        1
      ),
      recoveryTimeHours: intBetween(`${day}:recovery`, 6, 20),
      trainingReadinessScore: intBetween(`${day}:readiness`, 62, 92),
      enduranceScore: intBetween(`${day}:endurance`, 55, 82),
      weeklyTrainingLoad: intBetween(`${day}:weeklyLoad`, 140, 260),
      acuteTrainingLoad: intBetween(`${day}:acuteLoad`, 150, 290),
      chronicTrainingLoad: intBetween(`${day}:chronicLoad`, 160, 225),
      acwrRatio: roundTo(0.95 + unit(`${day}:acwr`) * 0.3, 2),
      avgStressLevel: intBetween(`${day}:avgStress`, 22, 42),
      maxStressLevel: intBetween(`${day}:maxStress`, 68, 92),
      bodyBatteryCharged: intBetween(`${day}:bbCharged`, 55, 90),
      bodyBatteryDrained: intBetween(`${day}:bbDrained`, 50, 88),
      bodyBatteryHighest: intBetween(`${day}:bbHighest`, 76, 96),
      bodyBatteryLowest: intBetween(`${day}:bbLowest`, 15, 36),
    };
  });
}

// ---------------------------------------------------------------------------
// Intraday series: heart rate, stress, body battery, steps, raw stress
// ---------------------------------------------------------------------------

export interface HeartRateSampleSeed {
  t: string;
  bpm: number;
  context: string;
}

export interface LevelSampleSeed {
  t: string;
  level: number;
}

export interface StepsSampleSeed {
  t: string;
  steps: number;
  seconds: number;
}

function sampleTime(day: string, minutes: number): string {
  return new Date(
    atTime(day, '00:00').getTime() + minutes * 60_000
  ).toISOString();
}

export function heartRateAt(day: string, minutes: number): number {
  const hour = minutes / 60;
  if (hour < 6.5) {
    return 52 + intBetween(`${day}:hr:${minutes}`, 0, 9);
  }
  if (hour >= 7 && hour < 8) {
    return 74 + intBetween(`${day}:hr:${minutes}`, 0, 16);
  }
  const dow = dayOfWeek(day);
  if (dow >= 1 && dow <= 6 && hour >= 17 && hour < 18.5) {
    return 96 + intBetween(`${day}:hr:${minutes}`, 0, 30);
  }
  return 62 + intBetween(`${day}:hr:${minutes}`, 0, 24);
}

export function stressLevelAt(day: string, minutes: number): number {
  const hour = minutes / 60;
  const dow = dayOfWeek(day);
  if (hour < 6.5) {
    return 14 + intBetween(`${day}:stress:${minutes}`, 0, 12);
  }
  if (dow >= 1 && dow <= 5 && hour >= 9 && hour < 17) {
    return 30 + intBetween(`${day}:stress:${minutes}`, 0, 26);
  }
  if (dow >= 1 && dow <= 6 && hour >= 17 && hour < 19) {
    return 58 + intBetween(`${day}:stress:${minutes}`, 0, 22);
  }
  return 22 + intBetween(`${day}:stress:${minutes}`, 0, 24);
}

export function bodyBatteryAt(day: string, minutes: number): number {
  const hour = minutes / 60;
  const start = 34 + intBetween(`${day}:bbStart`, 0, 22);
  const peak = 76 + intBetween(`${day}:bbPeak`, 0, 21);
  const end = 18 + intBetween(`${day}:bbEnd`, 0, 26);
  const base =
    hour < 6.75
      ? start + ((peak - start) * hour) / 6.75
      : peak - ((peak - end) * (hour - 6.75)) / 17.25;
  const jitter = Math.round((unit(`${day}:bb:${minutes}`) - 0.5) * 8);
  return clamp(Math.round(base + jitter), 5, 100);
}

export function buildHeartRateSamples(
  today: string,
  days: number
): Map<string, HeartRateSampleSeed[]> {
  const result = new Map<string, HeartRateSampleSeed[]>();
  const sampleDays = Math.min(Math.max(1, days), 30);
  for (let offset = sampleDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const samples: HeartRateSampleSeed[] = [];
    for (let minutes = 0; minutes < 24 * 60; minutes += 30) {
      const hour = minutes / 60;
      samples.push({
        t: sampleTime(day, minutes),
        bpm: heartRateAt(day, minutes),
        context: hour < 6.5 ? 'resting' : 'active',
      });
    }
    result.set(day, samples);
  }
  return result;
}

export function buildStressSamples(
  today: string,
  days: number
): Map<string, LevelSampleSeed[]> {
  const result = new Map<string, LevelSampleSeed[]>();
  const sampleDays = Math.min(Math.max(1, days), 60);
  for (let offset = sampleDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const samples: LevelSampleSeed[] = [];
    for (let minutes = 0; minutes < 24 * 60; minutes += 30) {
      samples.push({
        t: sampleTime(day, minutes),
        level: stressLevelAt(day, minutes),
      });
    }
    result.set(day, samples);
  }
  return result;
}

export function buildBodyBatterySamples(
  today: string,
  days: number
): Map<string, LevelSampleSeed[]> {
  const result = new Map<string, LevelSampleSeed[]>();
  const sampleDays = Math.min(Math.max(1, days), 60);
  for (let offset = sampleDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const samples: LevelSampleSeed[] = [];
    for (let minutes = 0; minutes < 24 * 60; minutes += 30) {
      samples.push({
        t: sampleTime(day, minutes),
        level: bodyBatteryAt(day, minutes),
      });
    }
    result.set(day, samples);
  }
  return result;
}

const STEP_HOUR_WEIGHTS: readonly (readonly [number, number])[] = [
  [6, 1],
  [7, 2],
  [8, 3],
  [9, 2],
  [10, 2],
  [11, 3],
  [12, 3],
  [13, 2],
  [14, 2],
  [15, 2],
  [16, 3],
  [17, 4],
  [18, 4],
  [19, 3],
  [20, 2],
  [21, 1],
];

/** Hourly step blocks whose sum equals the day's step count. */
export function buildStepsSamplesForDay(
  day: string,
  totalSteps: number
): StepsSampleSeed[] {
  const weights = STEP_HOUR_WEIGHTS.map(
    ([hour, base], index) =>
      base * (0.7 + unit(`${day}:steps:${hour}:${index}`) * 0.6)
  );
  const weightSum = weights.reduce((acc, w) => acc + w, 0);
  let remaining = totalSteps;
  const samples: StepsSampleSeed[] = [];
  STEP_HOUR_WEIGHTS.forEach(([hour], index) => {
    const isLast = index === STEP_HOUR_WEIGHTS.length - 1;
    const share = isLast
      ? remaining
      : Math.round((totalSteps * weights[index]) / weightSum);
    const steps = Math.max(0, Math.min(remaining, share));
    remaining -= steps;
    if (steps > 0) {
      samples.push({
        t: sampleTime(day, hour * 60),
        steps,
        // Walking credit needs at least 40 steps/min (dailyStrain.ts), so
        // spread the block at ~100 steps/min instead of over the full hour.
        seconds: Math.min(3600, Math.max(60, Math.floor(steps * 0.6))),
      });
    }
  });
  return samples;
}

export interface RawStressDaySeed {
  day: string;
  entryTimestamp: Date;
  value: string;
}

/** Raw Stress Data store: one JSON array per day for the Stress report. */
export function buildRawStressDays(
  today: string,
  days: number
): RawStressDaySeed[] {
  const result: RawStressDaySeed[] = [];
  const sampleDays = Math.min(Math.max(1, days), 60);
  for (let offset = sampleDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const readings: { time: string; stress_level: number }[] = [];
    for (let minutes = 0; minutes < 24 * 60; minutes += 30) {
      readings.push({
        time: sampleTime(day, minutes),
        stress_level: stressLevelAt(day, minutes),
      });
    }
    result.push({
      day,
      entryTimestamp: atTime(day, '23:55'),
      value: JSON.stringify(readings),
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Sleep and hypnograms
// ---------------------------------------------------------------------------

export type SleepStageType = 'light' | 'deep' | 'rem' | 'awake';

export interface SleepStageSeed {
  type: SleepStageType;
  startTime: Date;
  endTime: Date;
  durationSeconds: number;
}

export interface SleepEntrySeed {
  id: string;
  day: string;
  bedtime: Date;
  wakeTime: Date;
  durationSeconds: number;
  timeAsleepSeconds: number;
  sleepScore: number;
  sparkySleepScore: number;
  deepSeconds: number;
  lightSeconds: number;
  remSeconds: number;
  awakeSeconds: number;
  averageSpo2: number;
  lowestSpo2: number;
  highestSpo2: number;
  averageRespiration: number;
  lowestRespiration: number;
  highestRespiration: number;
  awakeCount: number;
  avgSleepStress: number;
  restlessMomentsCount: number;
  avgOvernightHrv: number;
  bodyBatteryChange: number;
  restingHeartRate: number;
  stages: SleepStageSeed[];
}

const STAGE_PATTERNS: readonly (readonly SleepStageType[])[] = [
  [
    'light',
    'deep',
    'light',
    'rem',
    'light',
    'deep',
    'light',
    'rem',
    'awake',
    'light',
    'rem',
    'light',
    'rem',
    'light',
    'awake',
    'light',
  ],
  [
    'light',
    'deep',
    'light',
    'rem',
    'light',
    'deep',
    'light',
    'rem',
    'awake',
    'light',
    'rem',
    'light',
    'rem',
    'light',
  ],
  [
    'light',
    'deep',
    'light',
    'rem',
    'light',
    'deep',
    'light',
    'rem',
    'light',
    'deep',
    'light',
    'rem',
    'awake',
    'light',
    'rem',
    'light',
  ],
  [
    'light',
    'deep',
    'light',
    'rem',
    'light',
    'deep',
    'light',
    'rem',
    'awake',
    'light',
    'deep',
    'light',
    'rem',
    'light',
    'rem',
    'awake',
    'light',
  ],
];

function splitStageTotal(key: string, total: number, count: number): number[] {
  const weights = Array.from(
    { length: count },
    (_, index) => 0.7 + unit(`${key}:${index}`) * 0.9
  );
  const weightSum = weights.reduce((acc, w) => acc + w, 0);
  const parts: number[] = [];
  let used = 0;
  for (let index = 0; index < count; index++) {
    const part =
      index === count - 1
        ? total - used
        : Math.max(1, Math.round((total * weights[index]) / weightSum));
    parts.push(part);
    used += part;
  }
  return parts;
}

/**
 * Splits the night's stage totals into an ordered hypnogram whose segment
 * lengths and order vary per night, while the totals add up exactly.
 */
export function buildSleepStageSegments(
  key: string,
  totals: {
    light: number;
    deep: number;
    rem: number;
    awake: number;
  }
): { type: SleepStageType; durationSeconds: number }[] {
  const pattern =
    STAGE_PATTERNS[
      Math.floor(unit(`${key}:pattern`) * STAGE_PATTERNS.length) %
        STAGE_PATTERNS.length
    ];
  const counts: Record<SleepStageType, number> = {
    light: 0,
    deep: 0,
    rem: 0,
    awake: 0,
  };
  for (const type of pattern) counts[type]++;
  const parts: Record<SleepStageType, number[]> = {
    light: splitStageTotal(`${key}:light`, totals.light, counts.light),
    deep: splitStageTotal(`${key}:deep`, totals.deep, counts.deep),
    rem: splitStageTotal(`${key}:rem`, totals.rem, counts.rem),
    awake: splitStageTotal(`${key}:awake`, totals.awake, counts.awake),
  };
  return pattern.map((type) => ({
    type,
    durationSeconds: parts[type].shift() ?? 0,
  }));
}

export function buildSleepEntries(
  today: string,
  days: number
): SleepEntrySeed[] {
  const totalDays = Math.max(1, Math.round(days));
  const hypnogramDays = Math.min(totalDays, 21);
  const entries: SleepEntrySeed[] = [];
  const previousMidSleepMinutes: number[] = [];
  for (let offset = totalDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const progress = progressForOffset(offset, totalDays);
    const dow = dayOfWeek(day);
    const weekend = dow === 0 || dow === 6;
    const durationSeconds =
      7 * 3600 + intBetween(`${day}:sleep:duration`, 0, 5400);
    const bedtimeMs =
      new Date(`${addDays(day, -1)}T22:30:00Z`).getTime() +
      intBetween(`${day}:sleep:bedtime`, 0, 45) * 60_000 +
      (weekend ? 20 * 60_000 : 0);
    const bedtime = new Date(bedtimeMs);
    const wakeTime = new Date(bedtimeMs + durationSeconds * 1000);
    const awakeSeconds = intBetween(`${day}:sleep:awake`, 900, 2400);
    const deepSeconds = intBetween(`${day}:sleep:deep`, 4200, 6600);
    const remSeconds = intBetween(`${day}:sleep:rem`, 5400, 8100);
    const lightSeconds =
      durationSeconds - awakeSeconds - deepSeconds - remSeconds;
    const timeAsleepSeconds = durationSeconds - awakeSeconds;
    const awakeCount = intBetween(`${day}:sleep:awakeCount`, 1, 3);
    // Device-reported Garmin score stays in the 60-90 band the TODO asks for.
    const rawScore =
      58 +
      (timeAsleepSeconds / 3600 - 6) * 8 +
      deepSeconds / 1500 +
      remSeconds / 2700 -
      awakeSeconds / 1800;
    const sleepScore = clamp(Math.round(rawScore), 60, 90);
    const dayStartMs = new Date(`${day}T00:00:00Z`).getTime();
    const midSleepMinutes =
      ((((bedtimeMs + durationSeconds * 500 - dayStartMs) / 60_000) % 1440) +
        1440) %
      1440;
    const scored = computeSleepScore(
      {
        timeAsleepSeconds,
        inBedSeconds: durationSeconds,
        awakeSeconds,
        awakeCount,
        stages: {
          deepSeconds,
          remSeconds,
          lightSeconds,
        },
        midSleepMinutes,
      },
      { previousMidSleepMinutes: previousMidSleepMinutes.slice(-7) }
    );
    const sparkySleepScore = scored.score ?? 0;
    previousMidSleepMinutes.push(midSleepMinutes);
    const averageRespiration = roundTo(
      13.8 + unit(`${day}:sleep:resp`) * 1.6,
      1
    );
    const stages: SleepStageSeed[] = [];
    if (offset < hypnogramDays) {
      const segments = buildSleepStageSegments(`${day}:sleep:stages`, {
        light: lightSeconds,
        deep: deepSeconds,
        rem: remSeconds,
        awake: awakeSeconds,
      });
      let cursorMs = bedtimeMs;
      for (const segment of segments) {
        const startTime = new Date(cursorMs);
        cursorMs += segment.durationSeconds * 1000;
        stages.push({
          type: segment.type,
          startTime,
          endTime: new Date(cursorMs),
          durationSeconds: segment.durationSeconds,
        });
      }
    }
    entries.push({
      id: uuidv4(),
      day,
      bedtime,
      wakeTime,
      durationSeconds,
      timeAsleepSeconds,
      sleepScore,
      sparkySleepScore,
      deepSeconds,
      lightSeconds,
      remSeconds,
      awakeSeconds,
      averageSpo2: intBetween(`${day}:sleep:spo2avg`, 96, 97),
      lowestSpo2: intBetween(`${day}:sleep:spo2low`, 90, 93),
      highestSpo2: intBetween(`${day}:sleep:spo2high`, 98, 99),
      averageRespiration,
      lowestRespiration: roundTo(averageRespiration - 1.2, 1),
      highestRespiration: roundTo(averageRespiration + 1.0, 1),
      awakeCount,
      avgSleepStress: intBetween(`${day}:sleep:stress`, 18, 29),
      restlessMomentsCount: intBetween(`${day}:sleep:restless`, 4, 13),
      avgOvernightHrv: Math.round(
        56 + progress * 12 + unit(`${day}:sleep:hrv`) * 12
      ),
      bodyBatteryChange: intBetween(`${day}:sleep:bbChange`, 46, 79),
      restingHeartRate: restingHeartRateForDay(day, progress),
      stages,
    });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Fasting
// ---------------------------------------------------------------------------

export interface FastingLogSeed {
  startTime: Date;
  targetEndTime: Date;
  endTime: Date | null;
  durationMinutes: number | null;
  fastingType: string;
  status: 'ACTIVE' | 'COMPLETED';
  outcome: string | null;
  endReason: string | null;
  difficulty: number | null;
  notes: string | null;
}

export function buildFastingLogs(
  today: string,
  days: number,
  nowMs: number = Date.now()
): FastingLogSeed[] {
  const fasts: FastingLogSeed[] = [];
  const windowDays = Math.min(Math.max(1, Math.round(days)), 70);
  for (let offset = windowDays; offset >= 2; offset--) {
    const day = addDays(today, -offset);
    // Saturdays are the rest day between Friday's fast and Sunday's brunch.
    if (dayOfWeek(day) === 6) continue;
    if (unit(`${day}:fast:skip`) < 0.03) continue;
    const typeHash = intBetween(`${day}:fast:type`, 0, 999);
    let fastingType = '16:8 Intermittent Fast';
    let targetMinutes = 960;
    let actualMinutes = 960 + intBetween(`${day}:fast:extra`, 0, 240);
    if (typeHash % 17 === 0) {
      fastingType = '24h Fast';
      targetMinutes = 1440;
      actualMinutes = 1440 + intBetween(`${day}:fast:extra`, 0, 90);
    } else if (typeHash % 5 === 0) {
      fastingType = '20:4 Warrior';
      targetMinutes = 1200;
      actualMinutes = 1200 + intBetween(`${day}:fast:extra`, 0, 100);
    }
    const start = new Date(`${addDays(day, -1)}T20:00:00Z`);
    start.setUTCMinutes(intBetween(`${day}:fast:start`, 0, 45));
    // A 24h fast can run into the next evening's fast. End the previous fast
    // at this one's start so generated completed fasts never overlap.
    const previous = fasts[fasts.length - 1];
    if (previous?.endTime && previous.endTime > start) {
      previous.endTime = new Date(start);
      previous.durationMinutes = Math.round(
        (start.getTime() - previous.startTime.getTime()) / 60_000
      );
      if (start < previous.targetEndTime) {
        previous.outcome = 'ended_early';
        previous.endReason = 'chose_to_end';
      }
    }
    const end = new Date(start.getTime() + actualMinutes * 60_000);
    const targetEnd = new Date(start.getTime() + targetMinutes * 60_000);
    fasts.push({
      startTime: start,
      targetEndTime: targetEnd,
      endTime: end,
      durationMinutes: actualMinutes,
      fastingType,
      status: 'COMPLETED',
      outcome: 'completed',
      endReason: 'target_reached',
      difficulty: intBetween(`${day}:fast:difficulty`, 2, 8),
      notes: null,
    });
  }
  const activeStart = new Date(nowMs - 14 * 60 * 60 * 1000);
  fasts.push({
    startTime: activeStart,
    targetEndTime: new Date(activeStart.getTime() + 16 * 60 * 60 * 1000),
    endTime: null,
    durationMinutes: null,
    fastingType: '16:8 Intermittent Fast',
    status: 'ACTIVE',
    outcome: null,
    endReason: null,
    difficulty: null,
    notes: null,
  });
  return fasts;
}

// ---------------------------------------------------------------------------
// Mood and oral care
// ---------------------------------------------------------------------------

const MOOD_DESCRIPTIVE_TAGS: Readonly<Record<number, readonly string[]>> = {
  10: ['tired', 'low'],
  20: ['irritable'],
  30: ['anxious', 'sensitive'],
  40: ['tired'],
  50: ['sensitive'],
  60: ['energetic'],
  70: ['energetic'],
  80: ['energetic'],
  90: ['energetic'],
};

const MOOD_NOTES: Readonly<Record<number, readonly string[]>> = {
  10: ['Rough day, felt drained and down.', 'Low mood today, took it easy.'],
  20: [
    'Frustrated with a slow afternoon.',
    'Short temper today, needed a break.',
  ],
  30: [
    'A bit anxious about the week ahead.',
    'Worried about work, did some breathing.',
  ],
  40: ['Steady, ordinary day.', 'Nothing special today, just okay.'],
  50: [
    'Thinking about my goals and next steps.',
    'Quiet day, spent time reflecting.',
  ],
  60: ['Slept well, good energy.', 'Calm and balanced day.'],
  70: ['Felt strong in my workout today.', 'Confident and focused at work.'],
  80: [
    'Great day with family and friends.',
    'Sunny walk and good food, really happy.',
  ],
  90: [
    'Excited about the weekend plans!',
    'Big win today, buzzing with energy.',
  ],
};

function moodValueFromBucket(bucket: number): number {
  if (bucket < 3) return 20;
  if (bucket < 8) return 30;
  if (bucket < 20) return 40;
  if (bucket < 32) return 50;
  if (bucket < 58) return 60;
  if (bucket < 76) return 70;
  if (bucket < 93) return 80;
  if (bucket < 97) return 10;
  return 90;
}

function moodValueFor(seed: string): number {
  return moodValueFromBucket(intBetween(seed, 0, 99));
}

export interface MoodEntrySeed {
  id: string;
  day: string;
  timestamp: Date;
  moodValue: number;
  energyValue: number;
  focusValue: number;
  tags: string[];
  notes: string | null;
}

function buildMoodEntry(
  day: string,
  timeMinutes: number,
  seedKey: string,
  includeNote: boolean
): MoodEntrySeed {
  const moodValue = moodValueFor(`${seedKey}:value`);
  const banded = moodValueToTag(moodValue);
  const extras = MOOD_DESCRIPTIVE_TAGS[moodValue] ?? [];
  const tags = [banded];
  if (extras.length > 0) {
    const extra = extras[intBetween(`${seedKey}:tag`, 0, extras.length - 1)];
    if (extra && extra !== banded) tags.push(extra);
  }
  const baseScore = clamp(Math.round(moodValue / 20), 1, 5);
  const energyValue = clamp(
    baseScore + intBetween(`${seedKey}:energy`, -1, 1),
    1,
    5
  );
  const focusValue = clamp(
    baseScore + intBetween(`${seedKey}:focus`, -1, 1),
    1,
    5
  );
  const notesOptions = MOOD_NOTES[moodValue] ?? [];
  const notes =
    includeNote && notesOptions.length > 0
      ? notesOptions[intBetween(`${seedKey}:note`, 0, notesOptions.length - 1)]
      : null;
  const timestamp = new Date(
    atTime(day, '00:00').getTime() + timeMinutes * 60_000
  );
  return {
    id: uuidv4(),
    day,
    timestamp,
    moodValue,
    energyValue,
    focusValue,
    tags,
    notes,
  };
}

/** One check-in a day, plus a second on roughly a third of the days. */
export function buildMoodEntries(today: string, days: number): MoodEntrySeed[] {
  const rangeDays = Math.min(Math.max(1, Math.round(days)), 90);
  const entries: MoodEntrySeed[] = [];
  for (let offset = rangeDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const morningMinutes =
      9 * 60 + 15 + intBetween(`${day}:mood:am:time`, 0, 30);
    entries.push(
      buildMoodEntry(
        day,
        morningMinutes,
        `${day}:mood:am`,
        intBetween(`${day}:mood:am:hasNote`, 0, 99) < 55
      )
    );
    if (intBetween(`${day}:mood:pm:present`, 0, 99) < 35) {
      const eveningMinutes =
        20 * 60 + 30 + intBetween(`${day}:mood:pm:time`, 0, 45);
      entries.push(
        buildMoodEntry(
          day,
          eveningMinutes,
          `${day}:mood:pm`,
          intBetween(`${day}:mood:pm:hasNote`, 0, 99) < 45
        )
      );
    }
  }
  return entries;
}

export interface BowelSeed {
  id: string;
  day: string;
  occurredAt: Date;
  bristolType: number;
  amount: 'small' | 'medium' | 'large';
}

/** Mostly one typical movement in the morning, now and then none or two. */
export function buildBowelMovements(today: string, days: number): BowelSeed[] {
  const totalDays = Math.max(1, Math.round(days));
  const movements: BowelSeed[] = [];
  const types = [2, 3, 3, 4, 4, 4, 4, 4, 5, 6] as const;
  const amounts = ['small', 'medium', 'medium', 'large'] as const;
  for (let offset = totalDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const roll = intBetween(`${day}:bowel:count`, 0, 99);
    const count = roll < 10 ? 0 : roll < 85 ? 1 : 2;
    for (let i = 0; i < count; i++) {
      const key = `${day}:bowel:${i}`;
      const minutes = (i === 0 ? 7 * 60 : 17 * 60) + intBetween(key, 0, 110);
      movements.push({
        id: uuidv4(),
        day,
        occurredAt: new Date(atTime(day, '00:00').getTime() + minutes * 60_000),
        bristolType: types[intBetween(`${key}:type`, 0, types.length - 1)]!,
        amount: amounts[intBetween(`${key}:amount`, 0, amounts.length - 1)]!,
      });
    }
  }
  return movements;
}

export interface OralCareSeed {
  id: string;
  day: string;
  startTime: Date;
  endTime: Date;
  durationSeconds: number;
  careType: 'brushing' | 'flossing' | 'mouthwash';
  notes: string | null;
}

export function buildOralCareSessions(
  today: string,
  days: number
): OralCareSeed[] {
  const totalDays = Math.max(1, Math.round(days));
  const sessions: OralCareSeed[] = [];
  for (let offset = totalDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const addSession = (
      key: string,
      timeMinutes: number,
      durationSeconds: number,
      careType: OralCareSeed['careType'],
      notes: string | null
    ) => {
      const startTime = new Date(
        atTime(day, '00:00').getTime() + timeMinutes * 60_000
      );
      const endTime = new Date(startTime.getTime() + durationSeconds * 1000);
      sessions.push({
        id: uuidv4(),
        day,
        startTime,
        endTime,
        durationSeconds,
        careType,
        notes,
      });
    };
    const amMinutes = 7 * 60 + 5 + intBetween(`${day}:oral:amTime`, 0, 20);
    if (unit(`${day}:oral:am`) >= 0.055) {
      addSession(
        `${day}:oral:am`,
        amMinutes,
        intBetween(`${day}:oral:amDur`, 90, 115),
        'brushing',
        null
      );
    }
    const pmMinutes = 21 * 60 + 15 + intBetween(`${day}:oral:pmTime`, 0, 25);
    if (unit(`${day}:oral:pm`) >= 0.06) {
      addSession(
        `${day}:oral:pm`,
        pmMinutes,
        intBetween(`${day}:oral:pmDur`, 90, 115),
        'brushing',
        null
      );
    }
    if (unit(`${day}:oral:floss`) < 0.76) {
      addSession(
        `${day}:oral:floss`,
        21 * 60 + 5 + intBetween(`${day}:oral:flossTime`, 0, 8),
        intBetween(`${day}:oral:flossDur`, 55, 85),
        'flossing',
        null
      );
    }
    if (unit(`${day}:oral:rinse`) < 0.28) {
      addSession(
        `${day}:oral:rinse`,
        21 * 60 + 10 + intBetween(`${day}:oral:rinseTime`, 0, 8),
        intBetween(`${day}:oral:rinseDur`, 30, 45),
        'mouthwash',
        'Evening rinse'
      );
    }
  }
  return sessions;
}

async function ensureCustomCategory(
  client: PoolClient,
  userId: string,
  name: string,
  displayName: string,
  measurementType: string,
  frequency: string,
  dataType: string
): Promise<string> {
  const existing = await client.query(
    'SELECT id FROM custom_categories WHERE user_id = $1 AND name = $2 LIMIT 1',
    [userId, name]
  );
  const existingId: unknown = existing.rows[0]?.id;
  if (typeof existingId === 'string' && existingId.length > 0) {
    return existingId;
  }
  const id = uuidv4();
  await client.query(
    `INSERT INTO custom_categories (id, user_id, name, display_name, measurement_type, frequency, data_type, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())`,
    [id, userId, name, displayName, measurementType, frequency, dataType]
  );
  return id;
}

// ---------------------------------------------------------------------------
// Database inserts
// ---------------------------------------------------------------------------

export async function insertHealthSeedData(
  client: PoolClient,
  userId: string,
  today: string,
  days: number
): Promise<void> {
  const vitals = buildDailyVitalsSeries(today, days);

  await insertRows(
    client,
    'check_in_measurements',
    [
      'id',
      'user_id',
      'entry_date',
      'weight',
      'height',
      'body_fat_percentage',
      'steps',
      'bmr',
      'neck',
      'waist',
      'hips',
      'muscle_mass_kg',
      'bone_mass_kg',
      'body_water_percentage',
      'resting_heart_rate',
      'created_at',
      'updated_at',
    ],
    vitals.map((v): SeedSqlValue[] => [
      uuidv4(),
      userId,
      v.day,
      v.weight,
      180,
      v.bodyFat,
      v.steps,
      1589,
      v.neck,
      v.waist,
      v.hips,
      v.muscleMass,
      3.2,
      roundTo(54.5 + (1 - v.progress) * 1.2, 1),
      v.restingHeartRate,
      new Date(),
      new Date(),
    ]),
    { suffix: 'ON CONFLICT (user_id, entry_date) DO NOTHING' }
  );

  const metrics = buildDailyHealthMetrics(vitals);
  await insertRows(
    client,
    'daily_health_metrics',
    [
      'id',
      'user_id',
      'entry_date',
      'source_provider',
      'device_name',
      'total_steps',
      'step_goal',
      'total_distance_meters',
      'floors_ascended',
      'floors_descended',
      'active_calories',
      'bmr_calories',
      'total_calories',
      'moderate_intensity_minutes',
      'vigorous_intensity_minutes',
      'exercise_minutes',
      'stand_hours',
      'resting_heart_rate',
      'heart_rate_recovery_1min',
      'vo2_max',
      'fitness_age',
      'recovery_time_hours',
      'training_readiness_score',
      'endurance_score',
      'weekly_training_load',
      'acute_training_load',
      'chronic_training_load',
      'acwr_ratio',
      'avg_stress_level',
      'max_stress_level',
      'body_battery_charged',
      'body_battery_drained',
      'body_battery_highest',
      'body_battery_lowest',
      'created_at',
      'updated_at',
    ],
    metrics.map((m): SeedSqlValue[] => [
      uuidv4(),
      userId,
      m.day,
      'Garmin',
      'Forerunner 965',
      m.totalSteps,
      m.stepGoal,
      m.totalDistanceMeters,
      m.floorsAscended,
      m.floorsDescended,
      m.activeCalories,
      m.bmrCalories,
      m.totalCalories,
      m.moderateIntensityMinutes,
      m.vigorousIntensityMinutes,
      m.exerciseMinutes,
      m.standHours,
      m.restingHeartRate,
      m.heartRateRecovery1Min,
      m.vo2Max,
      m.fitnessAge,
      m.recoveryTimeHours,
      m.trainingReadinessScore,
      m.enduranceScore,
      m.weeklyTrainingLoad,
      m.acuteTrainingLoad,
      m.chronicTrainingLoad,
      m.acwrRatio,
      m.avgStressLevel,
      m.maxStressLevel,
      m.bodyBatteryCharged,
      m.bodyBatteryDrained,
      m.bodyBatteryHighest,
      m.bodyBatteryLowest,
      new Date(),
      new Date(),
    ]),
    { suffix: 'ON CONFLICT DO NOTHING' }
  );

  // Heart rate (30 days), stress and body battery (60 days).
  const hrSamples = buildHeartRateSamples(today, days);
  const stressSamples = buildStressSamples(today, days);
  const bodyBatterySamples = buildBodyBatterySamples(today, days);
  const now = new Date();
  const sampleRows: SeedSqlValue[][] = [];
  for (const [day, samples] of hrSamples) {
    sampleRows.push([
      uuidv4(),
      userId,
      'heart_rate',
      day,
      'Garmin',
      'Forerunner 965',
      JSON.stringify(samples),
      now,
      now,
    ]);
  }
  for (const [day, samples] of stressSamples) {
    sampleRows.push([
      uuidv4(),
      userId,
      'stress',
      day,
      'Garmin',
      'Forerunner 965',
      JSON.stringify(samples),
      now,
      now,
    ]);
  }
  for (const [day, samples] of bodyBatterySamples) {
    sampleRows.push([
      uuidv4(),
      userId,
      'body_battery',
      day,
      'Garmin',
      'Forerunner 965',
      JSON.stringify(samples),
      now,
      now,
    ]);
  }
  // Hourly step blocks for the last 30 days (Strain's brisk walking credit).
  const stepsDays = Math.min(Math.max(1, days), 30);
  const vitalsByDay = new Map(vitals.map((v) => [v.day, v]));
  for (let offset = stepsDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const totalSteps = vitalsByDay.get(day)?.steps ?? 8500;
    sampleRows.push([
      uuidv4(),
      userId,
      'steps',
      day,
      'Garmin',
      'Forerunner 965',
      JSON.stringify(buildStepsSamplesForDay(day, totalSteps)),
      now,
      now,
    ]);
  }
  // Today's glucose track.
  sampleRows.push([
    uuidv4(),
    userId,
    'blood_glucose',
    today,
    'manual',
    'Sample meter',
    JSON.stringify([
      { t: atTime(today, '07:30').toISOString(), mmol_l: 5.1 },
      { t: atTime(today, '13:00').toISOString(), mmol_l: 6.4 },
    ]),
    now,
    now,
  ]);
  await insertRows(
    client,
    'health_metric_samples',
    [
      'id',
      'user_id',
      'metric',
      'entry_date',
      'source_provider',
      'device_name',
      'samples',
      'created_at',
      'updated_at',
    ],
    sampleRows,
    {
      casts: [null, null, null, null, null, null, '::jsonb', null, null],
    }
  );

  // Sleep: every night with totals, hypnogram stages for the last 21 nights.
  const sleepEntries = buildSleepEntries(today, days);
  await insertRows(
    client,
    'sleep_entries',
    [
      'id',
      'user_id',
      'entry_date',
      'bedtime',
      'wake_time',
      'duration_in_seconds',
      'time_asleep_in_seconds',
      'sleep_score',
      'sparky_sleep_score',
      'source',
      'deep_sleep_seconds',
      'light_sleep_seconds',
      'rem_sleep_seconds',
      'awake_sleep_seconds',
      'average_spo2_value',
      'lowest_spo2_value',
      'highest_spo2_value',
      'average_respiration_value',
      'lowest_respiration_value',
      'highest_respiration_value',
      'awake_count',
      'avg_sleep_stress',
      'restless_moments_count',
      'avg_overnight_hrv',
      'body_battery_change',
      'resting_heart_rate',
      'record_timezone',
      'created_at',
      'updated_at',
    ],
    sleepEntries.map((s): SeedSqlValue[] => [
      s.id,
      userId,
      s.day,
      s.bedtime,
      s.wakeTime,
      s.durationSeconds,
      s.timeAsleepSeconds,
      s.sleepScore,
      s.sparkySleepScore,
      'Garmin',
      s.deepSeconds,
      s.lightSeconds,
      s.remSeconds,
      s.awakeSeconds,
      s.averageSpo2,
      s.lowestSpo2,
      s.highestSpo2,
      s.averageRespiration,
      s.lowestRespiration,
      s.highestRespiration,
      s.awakeCount,
      s.avgSleepStress,
      s.restlessMomentsCount,
      s.avgOvernightHrv,
      s.bodyBatteryChange,
      s.restingHeartRate,
      'UTC',
      now,
      now,
    ])
  );
  const stageRows: SeedSqlValue[][] = [];
  for (const entry of sleepEntries) {
    for (const stage of entry.stages) {
      stageRows.push([
        uuidv4(),
        entry.id,
        userId,
        stage.type,
        stage.startTime,
        stage.endTime,
        stage.durationSeconds,
        now,
        now,
      ]);
    }
  }
  await insertRows(
    client,
    'sleep_entry_stages',
    [
      'id',
      'entry_id',
      'user_id',
      'stage_type',
      'start_time',
      'end_time',
      'duration_in_seconds',
      'created_at',
      'updated_at',
    ],
    stageRows
  );

  // Fasting: completed history plus today's active fast.
  const fasts = buildFastingLogs(today, days);
  await insertRows(
    client,
    'fasting_logs',
    [
      'id',
      'user_id',
      'start_time',
      'target_end_time',
      'end_time',
      'duration_minutes',
      'fasting_type',
      'status',
      'outcome',
      'end_reason',
      'difficulty',
      'notes',
      'created_at',
      'updated_at',
    ],
    fasts.map((f): SeedSqlValue[] => [
      uuidv4(),
      userId,
      f.startTime,
      f.targetEndTime,
      f.endTime,
      f.durationMinutes,
      f.fastingType,
      f.status,
      f.outcome,
      f.endReason,
      f.difficulty,
      f.notes,
      now,
      now,
    ])
  );

  // Mood: 1-2 check-ins a day for up to 90 days.
  const moods = buildMoodEntries(today, days);
  await insertRows(
    client,
    'mood_entries',
    [
      'id',
      'user_id',
      'mood_value',
      'energy_value',
      'focus_value',
      'mood_tags',
      'notes',
      'entry_date',
      'entry_timestamp',
      'source',
      'created_by_user_id',
      'updated_by_user_id',
      'created_at',
      'updated_at',
    ],
    moods.map((m): SeedSqlValue[] => [
      m.id,
      userId,
      m.moodValue,
      m.energyValue,
      m.focusValue,
      m.tags,
      m.notes,
      m.day,
      m.timestamp,
      'manual',
      userId,
      userId,
      now,
      now,
    ])
  );

  // Oral care: about four minutes a day on average.
  const oralCare = buildOralCareSessions(today, days);
  await insertRows(
    client,
    'oral_care_sessions',
    [
      'id',
      'user_id',
      'entry_date',
      'start_time',
      'end_time',
      'duration_seconds',
      'care_type',
      'provider',
      'notes',
      'created_by_user_id',
      'updated_by_user_id',
      'created_at',
      'updated_at',
    ],
    oralCare.map((o): SeedSqlValue[] => [
      o.id,
      userId,
      o.day,
      o.startTime,
      o.endTime,
      o.durationSeconds,
      o.careType,
      'manual',
      o.notes,
      userId,
      userId,
      now,
      now,
    ])
  );

  const bowel = buildBowelMovements(today, days);
  await insertRows(
    client,
    'bowel_movements',
    [
      'id',
      'user_id',
      'entry_date',
      'occurred_at',
      'bristol_type',
      'amount',
      'created_by_user_id',
      'updated_by_user_id',
      'created_at',
      'updated_at',
    ],
    bowel.map((m): SeedSqlValue[] => [
      m.id,
      userId,
      m.day,
      m.occurredAt,
      m.bristolType,
      m.amount,
      userId,
      userId,
      now,
      now,
    ])
  );

  // Raw Stress Data series: what the Stress report reads.
  const rawStressCategoryId = await ensureCustomCategory(
    client,
    userId,
    RAW_STRESS_DATA_CATEGORY_NAME,
    RAW_STRESS_DATA_CATEGORY_NAME,
    'JSON',
    'Daily',
    'text'
  );
  const rawStressDays = buildRawStressDays(today, days);
  await insertRows(
    client,
    'custom_measurements',
    [
      'id',
      'user_id',
      'category_id',
      'value',
      'entry_date',
      'entry_timestamp',
      'source',
      'notes',
      'created_by_user_id',
      'updated_by_user_id',
      'created_at',
      'updated_at',
    ],
    rawStressDays.map((r): SeedSqlValue[] => [
      uuidv4(),
      userId,
      rawStressCategoryId,
      r.value,
      r.day,
      r.entryTimestamp,
      'garmin',
      'Source: Garmin',
      userId,
      userId,
      now,
      now,
    ])
  );

  // Custom waist measurements, separate from the check-in waist tape value.
  const waistCategoryId = await ensureCustomCategory(
    client,
    userId,
    'waist',
    'Waist',
    'cm',
    'All',
    'numeric'
  );
  const waistRows: SeedSqlValue[][] = [];
  for (
    let offset = Math.min(Math.max(1, days) - 1, 29);
    offset >= 0;
    offset -= 3
  ) {
    const day = addDays(today, -offset);
    const entry = vitalsByDay.get(day);
    if (!entry) continue;
    waistRows.push([
      uuidv4(),
      userId,
      waistCategoryId,
      String(entry.waist),
      day,
      atTime(day, '07:45'),
      'manual',
      null,
      userId,
      userId,
      now,
      now,
    ]);
  }
  await insertRows(
    client,
    'custom_measurements',
    [
      'id',
      'user_id',
      'category_id',
      'value',
      'entry_date',
      'entry_timestamp',
      'source',
      'notes',
      'created_by_user_id',
      'updated_by_user_id',
      'created_at',
      'updated_at',
    ],
    waistRows
  );

  // Mindfulness: short evening sessions over the recent weeks.
  const mindRows: SeedSqlValue[][] = [];
  const mindDays = Math.min(Math.max(1, days), 30);
  const mindNotes = [
    'Evening breathing',
    'Morning body scan',
    'Guided meditation',
  ];
  for (let offset = mindDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    if (offset >= 3 && unit(`${day}:mindfulness`) >= 0.35) continue;
    const durationSeconds = intBetween(
      `${day}:mindfulness:duration`,
      300,
      1200
    );
    const startTime =
      offset % 2 === 0 ? atTime(day, '20:30') : atTime(day, '07:00');
    const endTime = new Date(startTime.getTime() + durationSeconds * 1000);
    mindRows.push([
      uuidv4(),
      userId,
      day,
      startTime,
      endTime,
      durationSeconds,
      'meditation',
      'manual',
      mindNotes[intBetween(`${day}:mindfulness:note`, 0, mindNotes.length - 1)],
      userId,
      userId,
      now,
      now,
    ]);
  }
  await insertRows(
    client,
    'mindfulness_sessions',
    [
      'id',
      'user_id',
      'entry_date',
      'start_time',
      'end_time',
      'duration_seconds',
      'session_type',
      'provider',
      'notes',
      'created_by_user_id',
      'updated_by_user_id',
      'created_at',
      'updated_at',
    ],
    mindRows
  );

  // Blood pressure and fasting glucose for recent days.
  const vitalRows: SeedSqlValue[][] = [];
  const vitalDays = Math.min(Math.max(1, days), 14);
  for (let offset = vitalDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    vitalRows.push([
      uuidv4(),
      userId,
      day,
      new Date(
        atTime(day, '08:00').getTime() +
          intBetween(`${day}:bp:minute`, 0, 25) * 60_000
      ),
      intBetween(`${day}:bp:sys`, 114, 124),
      intBetween(`${day}:bp:dia`, 72, 80),
      intBetween(`${day}:bp:pulse`, 60, 72),
      'left',
      null,
      null,
      'manual',
    ]);
    vitalRows.push([
      uuidv4(),
      userId,
      day,
      new Date(
        atTime(day, '07:30').getTime() +
          intBetween(`${day}:glucose:minute`, 0, 20) * 60_000
      ),
      null,
      null,
      null,
      null,
      intBetween(`${day}:glucose`, 88, 98),
      'fasting',
      'manual',
    ]);
  }
  await insertRows(
    client,
    'vitals_entries',
    [
      'id',
      'user_id',
      'entry_date',
      'timestamp',
      'systolic_mmhg',
      'diastolic_mmhg',
      'pulse_bpm',
      'arm',
      'blood_glucose_mgdl',
      'meal_context',
      'source_provider',
    ],
    vitalRows
  );
}
