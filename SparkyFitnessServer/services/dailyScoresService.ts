import {
  addDays,
  allDayActivityLoad,
  dayToUtcRange,
  instantToDay,
  computeDayStrain,
  mainSleepEntry,
  keepMostDetailedSleepEntries,
  sessionLoadParts,
  STRAIN_HISTORY_DAYS,
  stepsOutsideWindows,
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
 * otherwise both count it. An interval that crosses local midnight is split
 * there, its steps shared by time, and the day before `startDay` is read too
 * for an interval that carries into the range.
 */
const MAX_STEP_SAMPLES_PER_DAY = 5000;
const MAX_STEP_SAMPLE_SECONDS = 3600;

async function getAllDayStepsByDay(
  userId: string,
  startDay: string,
  endDay: string,
  timezone: string
): Promise<Map<string, StepsIntervalSample[][]>> {
  const buckets = await getHealthMetricSamples(
    userId,
    userId,
    'steps',
    addDays(startDay, -1),
    // A row stored under another timezone's day can hold local-day samples.
    addDays(endDay, 1)
  );
  // Samples outside the days read cannot belong to them; skip them cheaply.
  const lowerMs = dayToUtcRange(
    addDays(startDay, -2),
    timezone
  ).start.getTime();
  const upperMs = dayToUtcRange(addDays(endDay, 3), timezone).start.getTime();
  const dayRanges: LocalDayRange[] = [];
  // A sample resent under another stored day exists twice; count it once.
  const seen = new Map<string, Set<string>>();
  // provider -> local day -> samples
  const perProvider = new Map<
    string,
    Map<string, { samples: StepsIntervalSample[]; total: number }>
  >();
  // Freshest rows first, so a resent copy of a sample wins over a stale one
  // stored under another day.
  const freshestFirst = [...buckets].sort(
    (a, b) =>
      new Date(b.updated_at ?? 0).getTime() -
      new Date(a.updated_at ?? 0).getTime()
  );
  for (const bucket of freshestFirst) {
    let days = perProvider.get(bucket.source_provider);
    if (!days) {
      days = new Map();
      perProvider.set(bucket.source_provider, days);
    }
    // Bounded work per read: a real day holds a few hundred blocks of a minute
    // to a quarter hour, so more, or longer ones, are not walking data.
    for (const sample of bucket.samples.slice(0, MAX_STEP_SAMPLES_PER_DAY)) {
      if (!('steps' in sample) || typeof sample.steps !== 'number') continue;
      if (!('seconds' in sample) || typeof sample.seconds !== 'number')
        continue;
      // The `ex` tag is not read: it was set when the sample was stored, and a
      // workout moved since then would keep (or lose) the wrong steps. The
      // current workout windows decide, in `allDayActivityLoad`.
      if (sample.seconds > MAX_STEP_SAMPLE_SECONDS) continue;
      const seenKey = `${sample.t}|${sample.seconds}`;
      const providerSeen =
        seen.get(bucket.source_provider) ?? new Set<string>();
      seen.set(bucket.source_provider, providerSeen);
      if (providerSeen.has(seenKey)) continue;
      providerSeen.add(seenKey);
      const sampleMs = Date.parse(sample.t);
      if (!(sampleMs >= lowerMs && sampleMs < upperMs)) continue;
      for (const part of splitAtLocalMidnight(
        { t: sample.t, steps: sample.steps, seconds: sample.seconds },
        timezone,
        dayRanges
      )) {
        const entry = days.get(part.day) ?? { samples: [], total: 0 };
        entry.samples.push(part.sample);
        entry.total += part.sample.steps;
        days.set(part.day, entry);
      }
    }
  }
  // Every provider's samples of each day; the one that counts is chosen once
  // the workout windows are known, by the steps outside them.
  const candidates = new Map<string, StepsIntervalSample[][]>();
  for (const days of perProvider.values()) {
    for (const [day, entry] of days) {
      if (day < startDay || day > endDay) continue;
      candidates.set(day, [...(candidates.get(day) ?? []), entry.samples]);
    }
  }
  return candidates;
}

interface LocalDayRange {
  day: string;
  startMs: number;
  endMs: number;
}

/** The local day holding `ms` and when it ends; `ranges` is one read's own cache. */
function localDayOf(
  ms: number,
  timezone: string,
  ranges: LocalDayRange[]
): LocalDayRange {
  const hit = ranges.find((r) => ms >= r.startMs && ms < r.endMs);
  if (hit) return hit;
  const day = instantToDay(ms, timezone);
  const range = dayToUtcRange(day, timezone);
  const entry = {
    day,
    startMs: range.start.getTime(),
    endMs: range.end.getTime(),
  };
  // Bounded: a read spans about 95 days.
  if (ranges.length >= 400) ranges.shift();
  ranges.push(entry);
  return entry;
}

/** Splits an interval at each local midnight, sharing its steps by time. */
function splitAtLocalMidnight(
  sample: StepsIntervalSample,
  timezone: string,
  ranges: LocalDayRange[]
): Array<{ day: string; sample: StepsIntervalSample }> {
  const startMs = Date.parse(sample.t);
  if (!Number.isFinite(startMs) || !(sample.seconds > 0)) return [];
  const endMs = startMs + sample.seconds * 1000;
  const parts: Array<{ day: string; sample: StepsIntervalSample }> = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const { day, endMs: dayEnd } = localDayOf(cursor, timezone, ranges);
    const to = dayEnd > cursor ? Math.min(endMs, dayEnd) : endMs;
    const share = (to - cursor) / (endMs - startMs);
    parts.push({
      day,
      sample: {
        t: new Date(cursor).toISOString(),
        steps: sample.steps * share,
        seconds: (to - cursor) / 1000,
      },
    });
    cursor = to;
  }
  return parts;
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
    reportRepository.getWorkoutClocks(
      userId,
      addDays(historyStart, -1),
      addDays(day, 1)
    ),
    getAllDayHeartRate(userId, day).catch((error) => {
      log('warn', `Could not read all-day heart rate for ${userId}:`, error);
      return [] as HrSample[];
    }),
    getAllDayStepsByDay(userId, historyStart, day, timezone).catch((error) => {
      log('warn', `Could not read all-day steps for ${userId}:`, error);
      return new Map<string, StepsIntervalSample[][]>();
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
  // One provider a day: the one with the most steps outside workouts, so a
  // phone's workout minutes cannot win and then be clipped away.
  const bestSteps = (day: string): StepsIntervalSample[] => {
    let best: StepsIntervalSample[] = [];
    let bestTotal = 0;
    for (const samples of stepsByDay.get(day) ?? []) {
      const total = stepsOutsideWindows(samples, windows);
      if (total > bestTotal) {
        best = samples;
        bestTotal = total;
      }
    }
    return best;
  };
  for (const stepsDay of stepsByDay.keys()) {
    const samples = bestSteps(stepsDay);
    if (stepsDay === day) continue;
    // Only the workouts that touch this day, so each day scans a few windows.
    const range = dayToUtcRange(stepsDay, timezone);
    const dayWindows = windows.filter(
      (w) => w.endMs > range.start.getTime() && w.startMs < range.end.getTime()
    );
    const walking = allDayActivityLoad(
      [],
      samples,
      zones.floors,
      dayWindows
    ).walkingLoad;
    if (walking > 0)
      loadByDay.set(stepsDay, (loadByDay.get(stepsDay) ?? 0) + walking);
  }
  const steps = bestSteps(day);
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
