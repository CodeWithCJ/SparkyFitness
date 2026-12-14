import {
  addDays,
  allDayActivityLoad,
  computeDayStrain,
  mainSleepEntry,
  keepMostDetailedSleepEntries,
  sessionLoadParts,
  STRAIN_HISTORY_DAYS,
  todayInZone,
  workoutClockWindow,
  type DailyScoresResponse,
  type HrSample,
  type SleepScorePart,
  type StepsIntervalSample,
  type TimeWindow,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import reportService from './reportService.js';
import reportRepository from '../models/reportRepository.js';
import sleepRepository from '../models/sleepRepository.js';
import { explainSleepScore } from '../models/sleepScoreRepository.js';
import { getHealthMetricSamples } from '../models/genericHealthRepository.js';
import heartRateZoneService from './heartRateZoneService.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

/**
 * Daily scores (#3776): Recovery, Strain and Sleep for one day, each 0 to 100
 * against the person's own history. Recovery is the readiness score, Sleep is
 * the stored Sparky sleep score of the day's main sleep, and Strain is worked
 * out here from the day's workouts and all-day heart rate. One part failing
 * leaves that score empty instead of failing the others.
 */

type SleepRowLike = {
  id: string;
  entry_date: string;
  bedtime: string | Date | null;
  duration_in_seconds: number | null;
  time_asleep_in_seconds?: number | null;
  sleep_score?: number | string | null;
  sparky_sleep_score?: number | string | null;
  source?: string | null;
};

const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

async function getRecovery(
  userId: string,
  day: string
): Promise<DailyScoresResponse['recovery']> {
  const { readiness } = await reportService.buildFitnessFatigue(userId, day);
  const status =
    readiness.score !== null
      ? 'ok'
      : readiness.learning && readiness.learning.length > 0
        ? 'learning'
        : 'noData';
  return { score: readiness.score, status, readiness };
}

/** All-day heart rate of one day: the provider with the most readings, with workout and sleep samples left out. */
async function getAllDayHeartRate(
  userId: string,
  day: string
): Promise<HrSample[]> {
  const buckets = await getHealthMetricSamples(
    userId,
    userId,
    'heart_rate',
    day,
    day
  );
  let best: HrSample[] = [];
  for (const bucket of buckets) {
    const samples: HrSample[] = [];
    for (const sample of bucket.samples) {
      if (!('bpm' in sample) || typeof sample.bpm !== 'number') continue;
      if (sample.ex || sample.sl) continue;
      samples.push({ t: sample.t, bpm: sample.bpm });
    }
    if (samples.length > best.length) best = samples;
  }
  return best;
}

/**
 * Per-interval steps of each day from `startDay` to `endDay`, from the provider
 * that counted the most steps that day, with workout samples left out. One
 * provider a day: a phone and a Garmin watch syncing the same walk would
 * otherwise both count it.
 */
async function getAllDayStepsByDay(
  userId: string,
  startDay: string,
  endDay: string
): Promise<Map<string, StepsIntervalSample[]>> {
  const buckets = await getHealthMetricSamples(
    userId,
    userId,
    'steps',
    startDay,
    endDay
  );
  const best = new Map<
    string,
    { samples: StepsIntervalSample[]; total: number }
  >();
  for (const bucket of buckets) {
    const day = String(bucket.entry_date).slice(0, 10);
    const samples: StepsIntervalSample[] = [];
    let total = 0;
    for (const sample of bucket.samples) {
      if (!('steps' in sample) || typeof sample.steps !== 'number') continue;
      if (!('seconds' in sample) || typeof sample.seconds !== 'number')
        continue;
      if (sample.ex) continue;
      samples.push({
        t: sample.t,
        steps: sample.steps,
        seconds: sample.seconds,
      });
      total += sample.steps;
    }
    if (total > (best.get(day)?.total ?? 0)) best.set(day, { samples, total });
  }
  return new Map([...best].map(([day, { samples }]) => [day, samples]));
}

async function getStrain(
  userId: string,
  day: string,
  timezone: string
): Promise<DailyScoresResponse['strain']> {
  const historyStart = addDays(day, -STRAIN_HISTORY_DAYS);
  const [sessions, zones, clocks, heartRate, stepsByDay] = await Promise.all([
    reportRepository.getTrainingLoadSessions(userId, historyStart, day),
    heartRateZoneService.resolveZonesForUser(userId),
    // The day before the history too, for workouts that cross midnight.
    reportRepository.getWorkoutClocks(userId, addDays(historyStart, -1), day),
    getAllDayHeartRate(userId, day).catch((error) => {
      log('warn', `Could not read all-day heart rate for ${userId}:`, error);
      return [] as HrSample[];
    }),
    getAllDayStepsByDay(userId, historyStart, day).catch((error) => {
      log('warn', `Could not read all-day steps for ${userId}:`, error);
      return new Map<string, StepsIntervalSample[]>();
    }),
  ]);

  const loadByDay = new Map<string, number>();
  let muscular = 0;
  let effortAssumed = false;
  for (const session of sessions) {
    const parts = sessionLoadParts(session, zones.floors);
    loadByDay.set(session.day, (loadByDay.get(session.day) ?? 0) + parts.load);
    if (session.day === day) {
      muscular += parts.muscular;
      if (parts.muscular > 0 && session.effortAssumed) effortAssumed = true;
    }
  }
  const workoutLoad = loadByDay.get(day) ?? 0;
  loadByDay.delete(day);

  const windows: TimeWindow[] = [];
  for (const clock of clocks) {
    const window = workoutClockWindow(clock, timezone);
    if (window) windows.push(window);
  }
  // Past walking days join the history, so a big walking day is judged against
  // the person's own walking, not only their workouts. Walking only: 90 days
  // of all-day heart rate is too much to read for a reference.
  for (const [stepsDay, samples] of stepsByDay) {
    if (stepsDay === day) continue;
    const walking = allDayActivityLoad(
      [],
      samples,
      zones.floors,
      windows
    ).walkingLoad;
    if (walking > 0)
      loadByDay.set(stepsDay, (loadByDay.get(stepsDay) ?? 0) + walking);
  }
  const steps = stepsByDay.get(day) ?? [];
  const allDay = allDayActivityLoad(heartRate, steps, zones.floors, windows);
  const strain = computeDayStrain({
    workoutLoad,
    muscularLoad: muscular,
    allDayLoad: allDay.heartRateLoad,
    walkingLoad: allDay.walkingLoad,
    history: [...loadByDay.values()],
    hasData:
      sessions.some((s) => s.day === day) ||
      heartRate.length >= 2 ||
      steps.length > 0,
    effortAssumed,
    briskWalkingMinutes: allDay.briskWalkingMinutes,
    lightWalkingMinutes: allDay.lightWalkingMinutes,
  });
  return {
    score: strain.score,
    status: strain.status,
    level: strain.level,
    raw: strain.raw,
    anchor: strain.anchor,
    components: strain.components,
    effortAssumed: strain.effortAssumed,
    briskWalkingMinutes: strain.briskWalkingMinutes,
    lightWalkingMinutes: strain.lightWalkingMinutes,
  };
}

async function getSleep(
  userId: string,
  day: string
): Promise<DailyScoresResponse['sleep']> {
  const rows = (await sleepRepository.getSleepEntriesByUserIdAndDateRange(
    userId,
    day,
    day
  )) as SleepRowLike[];
  const main = mainSleepEntry(
    keepMostDetailedSleepEntries(
      rows as unknown as Parameters<typeof keepMostDetailedSleepEntries>[0]
    ) as unknown as Parameters<typeof mainSleepEntry>[0]
  ) as unknown as SleepRowLike | null;
  if (!main) {
    return {
      score: null,
      status: 'noData',
      scoreSource: null,
      sparkyScore: null,
      parts: [],
      needHours: null,
      deviceScore: null,
      source: null,
    };
  }
  const explained = await explainSleepScore(userId, main.id).catch(() => null);
  // Headline the stored `sparky_sleep_score` so the ring agrees with the Sleep
  // report, Compare and coaches; `explained` only supplies the breakdown parts.
  const sparky = toNumber(main.sparky_sleep_score) ?? explained?.score ?? null;
  const device = toNumber(main.sleep_score);
  const deviceScore = device !== null && device > 0 ? device : null;
  // The device's own score is the headline when it gave one.
  const score = deviceScore ?? sparky;
  const parts: SleepScorePart[] = explained?.parts ?? [];
  return {
    score,
    status: score === null ? 'noData' : 'ok',
    parts,
    needHours: explained?.needHours ?? null,
    scoreSource:
      deviceScore !== null ? 'device' : sparky !== null ? 'sparky' : null,
    sparkyScore: sparky,
    deviceScore,
    source: main.source ?? null,
  };
}

async function settle<T>(
  label: string,
  userId: string,
  work: () => Promise<T>,
  fallback: T
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    log('warn', `Daily scores: ${label} failed for user ${userId}:`, error);
    return fallback;
  }
}

async function getDailyScores(
  userId: string,
  date?: string
): Promise<DailyScoresResponse> {
  const timezone = await loadUserTimezone(userId);
  const day = date ?? todayInZone(timezone);
  const [recovery, strain, sleep] = await Promise.all([
    settle('recovery', userId, () => getRecovery(userId, day), {
      score: null,
      status: 'noData' as const,
      readiness: {
        score: null,
        level: 'noData' as const,
        factors: {},
        weakest: null,
      },
    }),
    settle('strain', userId, () => getStrain(userId, day, timezone), {
      score: null,
      status: 'noData' as const,
      level: 'noData' as const,
      raw: 0,
      anchor: 0,
      components: { cardio: 0, muscular: 0, allDay: 0 },
      effortAssumed: false,
    }),
    settle('sleep', userId, () => getSleep(userId, day), {
      score: null,
      status: 'noData' as const,
      scoreSource: null,
      sparkyScore: null,
      parts: [],
      needHours: null,
      deviceScore: null,
      source: null,
    }),
  ]);
  return { date: day, recovery, strain, sleep };
}

export { getDailyScores };
export default { getDailyScores };
