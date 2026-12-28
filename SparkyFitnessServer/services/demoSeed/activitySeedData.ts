import type { PoolClient } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import { addDays } from '@workspace/shared';
import { freeExerciseDbImage } from './providerImages.js';
import {
  dayOfWeek,
  formatMinutes,
  insertRows,
  intBetween,
  progressForOffset,
  roundTo,
  unit,
  type SeedSqlValue,
} from './seedUtils.js';

export interface DemoExerciseDefinition {
  key: string;
  name: string;
  category: string;
  source: string;
  isCustom: boolean;
  modality: string;
  /** Free Exercise DB photo for the matching provider exercise. */
  providerImageUrl: string;
}

export const DEMO_EXERCISES: readonly DemoExerciseDefinition[] = [
  {
    key: 'bench',
    name: 'Barbell Bench Press',
    category: 'Strength',
    source: 'custom',
    isCustom: true,
    modality: 'weight_reps',
    providerImageUrl: freeExerciseDbImage('Barbell_Bench_Press_-_Medium_Grip'),
  },
  {
    key: 'ohp',
    name: 'Overhead Press',
    category: 'Strength',
    source: 'custom',
    isCustom: true,
    modality: 'weight_reps',
    providerImageUrl: freeExerciseDbImage('Standing_Military_Press'),
  },
  {
    key: 'incline',
    name: 'Incline Dumbbell Press',
    category: 'Strength',
    source: 'custom',
    isCustom: true,
    modality: 'weight_reps',
    providerImageUrl: freeExerciseDbImage('Incline_Dumbbell_Press'),
  },
  {
    key: 'row',
    name: 'Bent-Over Barbell Row',
    category: 'Strength',
    source: 'custom',
    isCustom: true,
    modality: 'weight_reps',
    providerImageUrl: freeExerciseDbImage('Bent_Over_Barbell_Row'),
  },
  {
    key: 'latPulldown',
    name: 'Lat Pulldown',
    category: 'Strength',
    source: 'custom',
    isCustom: true,
    modality: 'weight_reps',
    providerImageUrl: freeExerciseDbImage('Wide-Grip_Lat_Pulldown'),
  },
  {
    key: 'deadlift',
    name: 'Conventional Deadlift',
    category: 'Strength',
    source: 'custom',
    isCustom: true,
    modality: 'weight_reps',
    providerImageUrl: freeExerciseDbImage('Barbell_Deadlift'),
  },
  {
    key: 'squat',
    name: 'Back Squat',
    category: 'Strength',
    source: 'custom',
    isCustom: true,
    modality: 'weight_reps',
    providerImageUrl: freeExerciseDbImage('Barbell_Squat'),
  },
  {
    key: 'rdl',
    name: 'Romanian Deadlift',
    category: 'Strength',
    source: 'custom',
    isCustom: true,
    modality: 'weight_reps',
    providerImageUrl: freeExerciseDbImage('Romanian_Deadlift'),
  },
  {
    key: 'legPress',
    name: 'Leg Press',
    category: 'Strength',
    source: 'custom',
    isCustom: true,
    modality: 'weight_reps',
    providerImageUrl: freeExerciseDbImage('Leg_Press'),
  },
  {
    key: 'easyRun',
    name: 'Easy Run',
    category: 'Running',
    source: 'custom',
    isCustom: true,
    modality: 'duration_distance',
    providerImageUrl: freeExerciseDbImage('Trail_Running_Walking'),
  },
  {
    key: 'tempoRun',
    name: 'Tempo Run',
    category: 'Running',
    source: 'custom',
    isCustom: true,
    modality: 'duration_distance',
    providerImageUrl: freeExerciseDbImage('Trail_Running_Walking'),
  },
  {
    key: 'longRun',
    name: 'Long Run',
    category: 'Running',
    source: 'custom',
    isCustom: true,
    modality: 'duration_distance',
    providerImageUrl: freeExerciseDbImage('Trail_Running_Walking'),
  },
  {
    key: 'yoga',
    name: 'Sunrise Vinyasa Yoga',
    category: 'Yoga',
    source: 'custom',
    isCustom: true,
    modality: 'duration',
    providerImageUrl: freeExerciseDbImage('Childs_Pose'),
  },
  {
    key: 'gpsRunToday',
    name: 'Morning 5K Central Park Run',
    category: 'Running',
    source: 'garmin',
    isCustom: false,
    modality: 'duration_distance',
    providerImageUrl: freeExerciseDbImage('Trail_Running_Walking'),
  },
  {
    key: 'gpsRunYesterday',
    name: 'Outdoor Evening 5K Run',
    category: 'Running',
    source: 'garmin',
    isCustom: false,
    modality: 'duration_distance',
    providerImageUrl: freeExerciseDbImage('Trail_Running_Walking'),
  },
];

function exerciseByKey(key: string): DemoExerciseDefinition {
  const exercise = DEMO_EXERCISES.find((e) => e.key === key);
  if (!exercise) throw new Error(`Unknown demo exercise: ${key}`);
  return exercise;
}

interface LiftDefinition {
  key: string;
  weekday: number;
  baseWeight: number;
  increment: number;
}

/** Monday (1) push, Wednesday (3) pull, Friday (5) legs. */
export const LIFT_DEFINITIONS: readonly LiftDefinition[] = [
  { key: 'bench', weekday: 1, baseWeight: 80, increment: 1 },
  { key: 'ohp', weekday: 1, baseWeight: 45, increment: 0.5 },
  { key: 'incline', weekday: 1, baseWeight: 30, increment: 0.5 },
  { key: 'row', weekday: 3, baseWeight: 70, increment: 1 },
  { key: 'latPulldown', weekday: 3, baseWeight: 60, increment: 1 },
  { key: 'deadlift', weekday: 3, baseWeight: 105, increment: 2 },
  { key: 'squat', weekday: 5, baseWeight: 90, increment: 1.5 },
  { key: 'rdl', weekday: 5, baseWeight: 75, increment: 1 },
  { key: 'legPress', weekday: 5, baseWeight: 150, increment: 3 },
];

interface RunDefinition {
  key: string;
  weekday: number;
  baseDistance: number;
  distanceJitter: number;
  basePaceSecPerKm: number;
  paceGainSecPerKm: number;
  baseHeartRate: number;
  baseMaxHeartRate: number;
  baseTimeMinutes: number;
  notes: string;
}

const RUN_DEFINITIONS: readonly RunDefinition[] = [
  {
    key: 'easyRun',
    weekday: 2,
    baseDistance: 5.2,
    distanceJitter: 1.0,
    basePaceSecPerKm: 335,
    paceGainSecPerKm: 30,
    baseHeartRate: 138,
    baseMaxHeartRate: 158,
    baseTimeMinutes: 7 * 60 + 10,
    notes: 'Easy aerobic run, kept the pace conversational.',
  },
  {
    key: 'tempoRun',
    weekday: 4,
    baseDistance: 6.8,
    distanceJitter: 1.4,
    basePaceSecPerKm: 290,
    paceGainSecPerKm: 25,
    baseHeartRate: 151,
    baseMaxHeartRate: 172,
    baseTimeMinutes: 7 * 60 + 15,
    notes: 'Tempo effort with a steady hard middle block.',
  },
  {
    key: 'longRun',
    weekday: 6,
    baseDistance: 9.8,
    distanceJitter: 2.8,
    basePaceSecPerKm: 365,
    paceGainSecPerKm: 30,
    baseHeartRate: 142,
    baseMaxHeartRate: 162,
    baseTimeMinutes: 8 * 60,
    notes: 'Long steady run around the park loop.',
  },
];

export interface WorkoutSetSeed {
  setNumber: number;
  setType: 'warmup' | 'normal';
  reps: number | null;
  weight: number | null;
  durationSeconds: number | null;
  distanceKm: number | null;
  restTime: number | null;
  rpe: number | null;
  isPr: boolean;
}

export interface WorkoutEntrySeed {
  id: string;
  exerciseKey: string;
  name: string;
  day: string;
  entryTime: string;
  durationMinutes: number;
  caloriesBurned: number;
  modality: 'weight_reps' | 'duration_distance' | 'duration';
  distanceKm: number | null;
  avgHeartRate: number;
  maxHeartRate: number;
  avgSpeedMps: number | null;
  avgCadence: number | null;
  elevationGainMeters: number | null;
  elevationLossMeters: number | null;
  trainingLoad: number | null;
  aerobicTrainingEffect: number | null;
  anaerobicTrainingEffect: number | null;
  movingTimeSeconds: number | null;
  elapsedTimeSeconds: number | null;
  source: string;
  notes: string;
  sets: WorkoutSetSeed[];
}

const LIFT_NOTES = [
  'Felt strong, clean reps.',
  'Good mind-muscle connection today.',
  'Steady session, kept rest short.',
  'Added a little weight and still felt solid.',
] as const;

/**
 * Builds the weekly schedule: per-lift strength entries Mon/Wed/Fri (each
 * with 4 sets and progressive weight, marking PRs every fourth week), runs
 * Tue/Thu/Sat with improving pace, and yoga on Sundays. Today's and
 * yesterday's runs are left out because the GPS runs cover those days.
 */
export function buildScheduledWorkouts(
  today: string,
  days: number
): WorkoutEntrySeed[] {
  const totalDays = Math.max(1, Math.round(days));
  const entries: WorkoutEntrySeed[] = [];
  for (let offset = totalDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const dow = dayOfWeek(day);
    const progress = progressForOffset(offset, totalDays);
    const progressWeeks = Math.floor((totalDays - 1 - offset) / 7);

    for (const lift of LIFT_DEFINITIONS) {
      if (lift.weekday !== dow) continue;
      if (unit(`${day}:${lift.key}:skip`) < 0.07) continue;
      const def = exerciseByKey(lift.key);
      const topWeight = roundTo(
        lift.baseWeight + progressWeeks * lift.increment,
        1
      );
      const isPr = progressWeeks > 0 && progressWeeks % 4 === 0;
      const durationMinutes = intBetween(`${day}:${lift.key}:duration`, 20, 30);
      const avgHeartRate = intBetween(`${day}:${lift.key}:avgHr`, 112, 128);
      entries.push({
        id: uuidv4(),
        exerciseKey: lift.key,
        name: def.name,
        day,
        entryTime: formatMinutes(
          7 * 60 + 10 + intBetween(`${day}:${lift.key}:time`, 0, 25)
        ),
        durationMinutes,
        caloriesBurned: Math.round(
          durationMinutes * 5.6 + intBetween(`${day}:${lift.key}:cal`, 10, 40)
        ),
        modality: 'weight_reps',
        distanceKm: null,
        avgHeartRate,
        maxHeartRate:
          avgHeartRate + intBetween(`${day}:${lift.key}:maxHrDelta`, 26, 40),
        avgSpeedMps: null,
        avgCadence: null,
        elevationGainMeters: null,
        elevationLossMeters: null,
        trainingLoad: null,
        aerobicTrainingEffect: null,
        anaerobicTrainingEffect: null,
        movingTimeSeconds: null,
        elapsedTimeSeconds: null,
        source: 'manual',
        notes: LIFT_NOTES[intBetween(`${day}:${lift.key}:note`, 0, 3)],
        sets: [
          {
            setNumber: 1,
            setType: 'warmup',
            reps: 10,
            weight: roundTo(topWeight * 0.6, 1),
            durationSeconds: null,
            distanceKm: null,
            restTime: 60,
            rpe: 6,
            isPr: false,
          },
          {
            setNumber: 2,
            setType: 'normal',
            reps: 10,
            weight: roundTo(topWeight * 0.85, 1),
            durationSeconds: null,
            distanceKm: null,
            restTime: 90,
            rpe: 7.5,
            isPr: false,
          },
          {
            setNumber: 3,
            setType: 'normal',
            reps: 8,
            weight: roundTo(topWeight * 0.93, 1),
            durationSeconds: null,
            distanceKm: null,
            restTime: 120,
            rpe: 8.5,
            isPr: false,
          },
          {
            setNumber: 4,
            setType: 'normal',
            reps: 6,
            weight: topWeight,
            durationSeconds: null,
            distanceKm: null,
            restTime: 150,
            rpe: 9,
            isPr,
          },
        ],
      });
    }

    for (const run of RUN_DEFINITIONS) {
      if (run.weekday !== dow) continue;
      // Keep the two GPS runs (today and yesterday) as those days' only runs.
      if (offset <= 1) continue;
      if (unit(`${day}:${run.key}:skip`) < 0.08) continue;
      const def = exerciseByKey(run.key);
      const pace = Math.round(
        run.basePaceSecPerKm - progress * run.paceGainSecPerKm
      );
      const distanceKm = roundTo(
        run.baseDistance +
          unit(`${day}:${run.key}:distance`) * run.distanceJitter,
        2
      );
      const durationSeconds = Math.round(distanceKm * pace);
      const durationMinutes = Math.round(durationSeconds / 60);
      const avgHeartRate =
        run.baseHeartRate + intBetween(`${day}:${run.key}:hr`, -4, 4);
      const maxHeartRate =
        run.baseMaxHeartRate + intBetween(`${day}:${run.key}:maxHr`, -3, 3);
      const elevationGain = intBetween(
        `${day}:${run.key}:elev`,
        run.key === 'longRun' ? 55 : 20,
        run.key === 'longRun' ? 120 : 70
      );
      entries.push({
        id: uuidv4(),
        exerciseKey: run.key,
        name: def.name,
        day,
        entryTime: formatMinutes(
          run.baseTimeMinutes + intBetween(`${day}:${run.key}:time`, 0, 18)
        ),
        durationMinutes,
        caloriesBurned: Math.round(
          distanceKm * (run.key === 'tempoRun' ? 66 : 62)
        ),
        modality: 'duration_distance',
        distanceKm,
        avgHeartRate,
        maxHeartRate,
        avgSpeedMps: roundTo(1000 / pace, 2),
        avgCadence: intBetween(`${day}:${run.key}:cadence`, 164, 172),
        elevationGainMeters: elevationGain,
        elevationLossMeters:
          elevationGain - intBetween(`${day}:${run.key}:elevLoss`, 0, 8),
        trainingLoad: roundTo(
          distanceKm * 8 + intBetween(`${day}:${run.key}:load`, 0, 14),
          1
        ),
        aerobicTrainingEffect: roundTo(
          (run.key === 'longRun' ? 3.9 : 3.3) +
            unit(`${day}:${run.key}:aerobicTe`) * 0.3,
          1
        ),
        anaerobicTrainingEffect: roundTo(
          (run.key === 'tempoRun' ? 1.8 : 0.6) +
            unit(`${day}:${run.key}:anaerobicTe`) * 0.4,
          1
        ),
        movingTimeSeconds: durationSeconds,
        elapsedTimeSeconds:
          durationSeconds + intBetween(`${day}:${run.key}:elapsed`, 15, 45),
        source: 'manual',
        notes: run.notes,
        sets: [
          {
            setNumber: 1,
            setType: 'normal',
            reps: null,
            weight: null,
            durationSeconds,
            distanceKm,
            restTime: null,
            rpe: null,
            isPr: false,
          },
        ],
      });
    }

    if (dow === 0 && unit(`${day}:yoga:skip`) >= 0.3) {
      const def = exerciseByKey('yoga');
      const durationMinutes = intBetween(`${day}:yoga:duration`, 40, 60);
      entries.push({
        id: uuidv4(),
        exerciseKey: 'yoga',
        name: def.name,
        day,
        entryTime: formatMinutes(
          8 * 60 + intBetween(`${day}:yoga:time`, 0, 20)
        ),
        durationMinutes,
        caloriesBurned: Math.round(
          durationMinutes * 3.4 + intBetween(`${day}:yoga:cal`, 0, 15)
        ),
        modality: 'duration',
        distanceKm: null,
        avgHeartRate: intBetween(`${day}:yoga:hr`, 82, 94),
        maxHeartRate: intBetween(`${day}:yoga:maxHr`, 106, 118),
        avgSpeedMps: null,
        avgCadence: null,
        elevationGainMeters: null,
        elevationLossMeters: null,
        trainingLoad: null,
        aerobicTrainingEffect: null,
        anaerobicTrainingEffect: null,
        movingTimeSeconds: durationMinutes * 60,
        elapsedTimeSeconds: durationMinutes * 60,
        source: 'manual',
        notes: 'Morning flow and stretching to start the day.',
        sets: [
          {
            setNumber: 1,
            setType: 'normal',
            reps: null,
            weight: null,
            durationSeconds: durationMinutes * 60,
            distanceKm: null,
            restTime: null,
            rpe: null,
            isPr: false,
          },
        ],
      });
    }
  }
  return entries;
}

// ---------------------------------------------------------------------------
// GPS runs (today's morning 5K and yesterday's evening 5K)
// ---------------------------------------------------------------------------

interface GpsPoint {
  t: string;
  lat: number;
  lon: number;
  alt: number;
  speed: number;
  hr: number;
  dist: number;
}

function generateSampleGpsPoints(startTimeStr: string): GpsPoint[] {
  const points: GpsPoint[] = [];
  const start = new Date(startTimeStr).getTime();
  const seed = `${startTimeStr}:gps`;
  const baseLat = 40.785091;
  const baseLon = -73.968285;
  const numPoints = 35;
  const totalSeconds = 1920;
  const stepSeconds = Math.floor(totalSeconds / (numPoints - 1));
  for (let i = 0; i < numPoints; i++) {
    const fraction = i / (numPoints - 1);
    const t = new Date(start + i * stepSeconds * 1000).toISOString();
    const angle = fraction * 2 * Math.PI;
    const lat = Number(
      (
        baseLat +
        Math.sin(angle) * 0.008 +
        (unit(`${seed}:lat:${i}`) - 0.5) * 0.0002
      ).toFixed(6)
    );
    const lon = Number(
      (
        baseLon +
        Math.cos(angle) * 0.008 +
        (unit(`${seed}:lon:${i}`) - 0.5) * 0.0002
      ).toFixed(6)
    );
    const dist = Math.round(fraction * 5120);
    const speed = Number(
      (
        2.6 +
        Math.sin(angle) * 0.3 +
        (unit(`${seed}:speed:${i}`) - 0.5) * 0.2
      ).toFixed(2)
    );
    const hr = Math.round(
      138 + fraction * 22 + (unit(`${seed}:hr:${i}`) - 0.5) * 4
    );
    const alt = Math.round(24 + Math.sin(angle * 2) * 6);
    points.push({ t, lat, lon, alt, speed, hr, dist });
  }
  return points;
}

interface GpsLap {
  dur: number;
  dist: number;
  cal: number;
  hr: number;
  maxHr: number;
  spd: number;
  elev: number;
}

interface GpsZone {
  zone: number;
  lower: number;
  upper: number;
  secs: number;
}

interface GpsRunSeed {
  key: 'gpsRunToday' | 'gpsRunYesterday';
  id: string;
  name: string;
  day: string;
  entryTime: string;
  durationMinutes: number;
  caloriesBurned: number;
  distanceKm: number;
  avgHeartRate: number;
  maxHeartRate: number;
  avgSpeedMps: number;
  maxSpeedMps: number;
  avgCadence: number;
  elevationGain: number;
  elevationLoss: number;
  avgRespiration: number;
  maxRespiration: number;
  trainingLoad: number;
  aerobicEffect: number;
  anaerobicEffect: number;
  movingTimeSeconds: number;
  elapsedTimeSeconds: number;
  sourceId: string;
  notes: string;
  setDuration: number;
  setDistance: number;
  laps: readonly GpsLap[];
  zones: readonly GpsZone[];
  details: Record<string, unknown>;
}

const GPS_RUN_TEMPLATES: readonly {
  key: 'gpsRunToday' | 'gpsRunYesterday';
  dayOffset: number;
  name: string;
  entryTime: string;
  durationMinutes: number;
  caloriesBurned: number;
  distanceKm: number;
  avgHeartRate: number;
  maxHeartRate: number;
  avgSpeedMps: number;
  maxSpeedMps: number;
  avgCadence: number;
  elevationGain: number;
  elevationLoss: number;
  avgRespiration: number;
  maxRespiration: number;
  trainingLoad: number;
  aerobicEffect: number;
  anaerobicEffect: number;
  movingTimeSeconds: number;
  elapsedTimeSeconds: number;
  sourceId: string;
  notes: string;
  setDuration: number;
  setDistance: number;
  laps: readonly GpsLap[];
  zones: readonly GpsZone[];
  details: Record<string, unknown>;
}[] = [
  {
    key: 'gpsRunToday',
    dayOffset: 0,
    name: 'Morning 5K Central Park Run',
    entryTime: '07:15',
    durationMinutes: 30,
    caloriesBurned: 325,
    distanceKm: 5.25,
    avgHeartRate: 152,
    maxHeartRate: 172,
    avgSpeedMps: 2.92,
    maxSpeedMps: 3.65,
    avgCadence: 164,
    elevationGain: 42.0,
    elevationLoss: 40.0,
    avgRespiration: 30.0,
    maxRespiration: 38.0,
    trainingLoad: 82.0,
    aerobicEffect: 3.6,
    anaerobicEffect: 1.4,
    movingTimeSeconds: 1800,
    elapsedTimeSeconds: 1830,
    sourceId: 'garmin-demo-run-today',
    notes: 'Energizing morning run around the loop. Felt light on my feet.',
    setDuration: 1800,
    setDistance: 5.25,
    laps: [
      {
        dur: 360,
        dist: 1000,
        cal: 65,
        hr: 145,
        maxHr: 154,
        spd: 2.78,
        elev: 10,
      },
      {
        dur: 355,
        dist: 1000,
        cal: 64,
        hr: 150,
        maxHr: 158,
        spd: 2.82,
        elev: 12,
      },
      {
        dur: 365,
        dist: 1000,
        cal: 66,
        hr: 153,
        maxHr: 162,
        spd: 2.74,
        elev: 8,
      },
      {
        dur: 360,
        dist: 1000,
        cal: 65,
        hr: 156,
        maxHr: 166,
        spd: 2.78,
        elev: 7,
      },
      {
        dur: 360,
        dist: 1250,
        cal: 65,
        hr: 160,
        maxHr: 172,
        spd: 3.47,
        elev: 5,
      },
    ],
    zones: [
      { zone: 1, lower: 100, upper: 120, secs: 120 },
      { zone: 2, lower: 120, upper: 140, secs: 360 },
      { zone: 3, lower: 140, upper: 155, secs: 780 },
      { zone: 4, lower: 155, upper: 168, secs: 420 },
      { zone: 5, lower: 168, upper: 185, secs: 120 },
    ],
    details: {
      activityName: 'Morning 5K Central Park Run',
      activityType: 'RUNNING',
      distance: 5250,
      duration: 1800,
      elapsedDuration: 1830,
      movingDuration: 1800,
      calories: 325,
      averageHR: 152,
      maxHR: 172,
      averageSpeed: 2.92,
      maxSpeed: 3.65,
      elevationGain: 42.0,
      elevationLoss: 40.0,
      avgCadence: 164,
      steps: 5320,
      aerobicTrainingEffect: 3.6,
      anaerobicTrainingEffect: 1.4,
    },
  },
  {
    key: 'gpsRunYesterday',
    dayOffset: -1,
    name: 'Outdoor Evening 5K Run',
    entryTime: '19:15',
    durationMinutes: 32,
    caloriesBurned: 310,
    distanceKm: 5.12,
    avgHeartRate: 148,
    maxHeartRate: 168,
    avgSpeedMps: 2.67,
    maxSpeedMps: 3.45,
    avgCadence: 162,
    elevationGain: 38.0,
    elevationLoss: 36.0,
    avgRespiration: 28.0,
    maxRespiration: 36.0,
    trainingLoad: 78.0,
    aerobicEffect: 3.4,
    anaerobicEffect: 1.2,
    movingTimeSeconds: 1920,
    elapsedTimeSeconds: 1950,
    sourceId: 'garmin-demo-run-yesterday',
    notes: 'Great pace around the park loop with brisk weather.',
    setDuration: 1920,
    setDistance: 5.12,
    laps: [
      {
        dur: 390,
        dist: 1000,
        cal: 62,
        hr: 142,
        maxHr: 150,
        spd: 2.56,
        elev: 8,
      },
      {
        dur: 380,
        dist: 1000,
        cal: 61,
        hr: 146,
        maxHr: 154,
        spd: 2.63,
        elev: 10,
      },
      { dur: 385, dist: 1000, cal: 63, hr: 149, maxHr: 158, spd: 2.6, elev: 6 },
      {
        dur: 382,
        dist: 1000,
        cal: 62,
        hr: 152,
        maxHr: 162,
        spd: 2.62,
        elev: 9,
      },
      {
        dur: 383,
        dist: 1120,
        cal: 62,
        hr: 156,
        maxHr: 168,
        spd: 2.92,
        elev: 5,
      },
    ],
    zones: [
      { zone: 1, lower: 100, upper: 120, secs: 180 },
      { zone: 2, lower: 120, upper: 140, secs: 480 },
      { zone: 3, lower: 140, upper: 155, secs: 840 },
      { zone: 4, lower: 155, upper: 168, secs: 360 },
      { zone: 5, lower: 168, upper: 185, secs: 60 },
    ],
    details: {
      activityName: 'Outdoor Evening 5K Run',
      activityType: 'RUNNING',
      distance: 5120,
      duration: 1920,
      elapsedDuration: 1950,
      movingDuration: 1920,
      calories: 310,
      averageHR: 148,
      maxHR: 168,
      averageSpeed: 2.67,
      maxSpeed: 3.45,
      elevationGain: 38.0,
      elevationLoss: 36.0,
      avgCadence: 162,
      steps: 5184,
      aerobicTrainingEffect: 3.4,
      anaerobicTrainingEffect: 1.2,
    },
  },
];

export function buildGpsRuns(today: string): GpsRunSeed[] {
  return GPS_RUN_TEMPLATES.map((template) => {
    const day = addDays(today, template.dayOffset);
    return {
      ...template,
      id: uuidv4(),
      day,
      details: {
        ...template.details,
        startTimeLocal: `${day} ${template.entryTime}:00`,
      },
    };
  });
}

// ---------------------------------------------------------------------------
// Database inserts
// ---------------------------------------------------------------------------

export async function insertActivitySeedData(
  client: PoolClient,
  userId: string,
  today: string,
  days: number
): Promise<void> {
  const now = new Date();
  const exerciseIds = new Map<string, string>();
  const exerciseRows: SeedSqlValue[][] = [];
  for (const exercise of DEMO_EXERCISES) {
    const id = uuidv4();
    exerciseIds.set(exercise.key, id);
    exerciseRows.push([
      id,
      userId,
      exercise.name,
      exercise.category,
      exercise.source,
      exercise.isCustom,
      exercise.modality,
      now,
      now,
      JSON.stringify([exercise.providerImageUrl]),
    ]);
  }
  await insertRows(
    client,
    'exercises',
    [
      'id',
      'user_id',
      'name',
      'category',
      'source',
      'is_custom',
      'modality',
      'created_at',
      'updated_at',
      'images',
    ],
    exerciseRows
  );

  const scheduled = buildScheduledWorkouts(today, days);
  const entryRows: SeedSqlValue[][] = [];
  const setRows: SeedSqlValue[][] = [];
  for (const entry of scheduled) {
    entryRows.push([
      entry.id,
      userId,
      exerciseIds.get(entry.exerciseKey) ?? null,
      entry.name,
      entry.durationMinutes,
      entry.caloriesBurned,
      entry.day,
      entry.entryTime,
      entry.distanceKm,
      entry.avgHeartRate,
      entry.maxHeartRate,
      entry.avgSpeedMps,
      entry.avgCadence,
      entry.elevationGainMeters,
      entry.elevationLossMeters,
      entry.trainingLoad,
      entry.aerobicTrainingEffect,
      entry.anaerobicTrainingEffect,
      entry.movingTimeSeconds,
      entry.elapsedTimeSeconds,
      entry.source,
      entry.modality,
      entry.notes,
      now,
      JSON.stringify([exerciseByKey(entry.exerciseKey).providerImageUrl]),
    ]);
    for (const set of entry.sets) {
      setRows.push([
        entry.id,
        set.setNumber,
        set.setType,
        set.reps,
        set.weight,
        set.durationSeconds,
        set.distanceKm,
        set.restTime,
        set.rpe,
        set.isPr,
        now,
        now,
      ]);
    }
  }
  await insertRows(
    client,
    'exercise_entries',
    [
      'id',
      'user_id',
      'exercise_id',
      'exercise_name',
      'duration_minutes',
      'calories_burned',
      'entry_date',
      'entry_time',
      'distance',
      'avg_heart_rate',
      'max_heart_rate',
      'avg_speed_mps',
      'avg_cadence',
      'elevation_gain_meters',
      'elevation_loss_meters',
      'training_load',
      'aerobic_training_effect',
      'anaerobic_training_effect',
      'moving_time_seconds',
      'elapsed_time_seconds',
      'source',
      'modality',
      'notes',
      'updated_at',
      'images',
    ],
    entryRows
  );
  await insertRows(
    client,
    'exercise_entry_sets',
    [
      'exercise_entry_id',
      'set_number',
      'set_type',
      'reps',
      'weight',
      'duration',
      'distance',
      'rest_time',
      'rpe',
      'is_pr',
      'created_at',
      'updated_at',
    ],
    setRows
  );

  // GPS runs: entries, sets, track points, laps, HR zones and details.
  const gpsEntries: SeedSqlValue[][] = [];
  const gpsSetRows: SeedSqlValue[][] = [];
  const gpsPointRows: SeedSqlValue[][] = [];
  const gpsLapRows: SeedSqlValue[][] = [];
  const gpsZoneRows: SeedSqlValue[][] = [];
  const gpsDetailRows: SeedSqlValue[][] = [];
  for (const run of buildGpsRuns(today)) {
    const exerciseId = exerciseIds.get(run.key) ?? null;
    gpsEntries.push([
      run.id,
      userId,
      exerciseId,
      run.name,
      run.durationMinutes,
      run.caloriesBurned,
      run.day,
      run.entryTime,
      run.distanceKm,
      run.avgHeartRate,
      run.maxHeartRate,
      run.avgSpeedMps,
      run.maxSpeedMps,
      run.avgCadence,
      run.elevationGain,
      run.elevationLoss,
      run.avgRespiration,
      run.maxRespiration,
      run.trainingLoad,
      run.aerobicEffect,
      run.anaerobicEffect,
      run.movingTimeSeconds,
      run.elapsedTimeSeconds,
      'garmin',
      run.sourceId,
      'duration_distance',
      run.notes,
      now,
      JSON.stringify([exerciseByKey(run.key).providerImageUrl]),
    ]);
    gpsSetRows.push([
      run.id,
      1,
      'normal',
      run.setDuration,
      run.setDistance,
      now,
      now,
    ]);
    gpsPointRows.push([
      uuidv4(),
      userId,
      run.id,
      run.day,
      JSON.stringify(
        generateSampleGpsPoints(`${run.day}T${run.entryTime}:00Z`)
      ),
      now,
      now,
    ]);
    let lapStart = new Date(`${run.day}T${run.entryTime}:00Z`);
    run.laps.forEach((lap, index) => {
      const lapEnd = new Date(lapStart.getTime() + lap.dur * 1000);
      gpsLapRows.push([
        uuidv4(),
        userId,
        run.id,
        run.day,
        index + 1,
        lapStart,
        lapEnd,
        lap.dur,
        lap.dist,
        lap.cal,
        lap.hr,
        lap.maxHr,
        lap.spd,
        lap.elev,
        now,
        now,
      ]);
      lapStart = lapEnd;
    });
    for (const zone of run.zones) {
      gpsZoneRows.push([
        uuidv4(),
        userId,
        run.id,
        run.day,
        zone.zone,
        zone.lower,
        zone.upper,
        zone.secs,
        now,
        now,
      ]);
    }
    gpsDetailRows.push([
      uuidv4(),
      run.id,
      'garmin',
      'full_activity_data',
      JSON.stringify(run.details),
      now,
      now,
    ]);
  }
  await insertRows(
    client,
    'exercise_entries',
    [
      'id',
      'user_id',
      'exercise_id',
      'exercise_name',
      'duration_minutes',
      'calories_burned',
      'entry_date',
      'entry_time',
      'distance',
      'avg_heart_rate',
      'max_heart_rate',
      'avg_speed_mps',
      'max_speed_mps',
      'avg_cadence',
      'elevation_gain_meters',
      'elevation_loss_meters',
      'avg_respiration_brpm',
      'max_respiration_brpm',
      'training_load',
      'aerobic_training_effect',
      'anaerobic_training_effect',
      'moving_time_seconds',
      'elapsed_time_seconds',
      'source',
      'source_id',
      'modality',
      'notes',
      'updated_at',
      'images',
    ],
    gpsEntries
  );
  await insertRows(
    client,
    'exercise_entry_sets',
    [
      'exercise_entry_id',
      'set_number',
      'set_type',
      'duration',
      'distance',
      'created_at',
      'updated_at',
    ],
    gpsSetRows
  );
  await insertRows(
    client,
    'exercise_entry_gps_points',
    [
      'id',
      'user_id',
      'exercise_entry_id',
      'entry_date',
      'points',
      'created_at',
      'updated_at',
    ],
    gpsPointRows,
    {
      casts: [null, null, null, null, '::jsonb', null, null],
    }
  );
  await insertRows(
    client,
    'exercise_entry_laps',
    [
      'id',
      'user_id',
      'exercise_entry_id',
      'entry_date',
      'lap_index',
      'start_time',
      'end_time',
      'duration_seconds',
      'distance_meters',
      'calories',
      'avg_heart_rate',
      'max_heart_rate',
      'avg_speed_mps',
      'elevation_gain_meters',
      'created_at',
      'updated_at',
    ],
    gpsLapRows
  );
  await insertRows(
    client,
    'exercise_entry_hr_zones',
    [
      'id',
      'user_id',
      'exercise_entry_id',
      'entry_date',
      'zone_index',
      'zone_lower_bpm',
      'zone_upper_bpm',
      'seconds_in_zone',
      'created_at',
      'updated_at',
    ],
    gpsZoneRows
  );
  await insertRows(
    client,
    'exercise_entry_activity_details',
    [
      'id',
      'exercise_entry_id',
      'provider_name',
      'detail_type',
      'detail_data',
      'created_at',
      'updated_at',
    ],
    gpsDetailRows,
    {
      casts: [null, null, null, null, '::jsonb', null, null],
    }
  );

  // Workout presets, each with its own set of lifts and three working sets.
  // Link exercises by the IDs seeded above, not by name: cleanup can keep an
  // exercise owned by another account, and matching by name would attach both.
  const presets: ReadonlyArray<{
    name: string;
    exerciseKeys: readonly string[];
  }> = [
    { name: 'Push day', exerciseKeys: ['bench', 'ohp', 'incline'] },
    { name: 'Full body', exerciseKeys: ['squat', 'row', 'deadlift'] },
  ];
  await client.query(
    `INSERT INTO workout_presets (user_id, name, description, is_public)
     VALUES
     ($1, 'Push day', 'Bench, overhead press and incline press', false),
     ($1, 'Full body', 'Squat, row and deadlift', false)`,
    [userId]
  );
  const presetExerciseParams: string[] = [userId];
  const presetExerciseValues: string[] = [];
  for (const preset of presets) {
    for (const key of preset.exerciseKeys) {
      const exerciseId = exerciseIds.get(key);
      if (!exerciseId) continue;
      presetExerciseParams.push(preset.name, exerciseId);
      presetExerciseValues.push(
        `($${presetExerciseParams.length - 1}::text, $${presetExerciseParams.length}::uuid)`
      );
    }
  }
  await client.query(
    `WITH chosen(preset_name, exercise_id) AS (
       VALUES ${presetExerciseValues.join(', ')}
     ),
     inserted AS (
       INSERT INTO workout_preset_exercises (workout_preset_id, exercise_id)
       SELECT p.id, c.exercise_id
         FROM chosen c
         JOIN workout_presets p
           ON p.user_id = $1
          AND p.name = c.preset_name
         JOIN exercises e
           ON e.user_id = $1
          AND e.id = c.exercise_id
       RETURNING id
     )
     INSERT INTO workout_preset_exercise_sets (
       workout_preset_exercise_id, set_number, set_type, reps
     )
     SELECT id, s, 'Working Set', 10 FROM inserted, generate_series(1, 3) AS s`,
    presetExerciseParams
  );
}
