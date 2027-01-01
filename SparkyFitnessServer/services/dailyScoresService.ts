import {
  addDays,
  allDayActivityLoad,
  dayToUtcRange,
  dayWalkingLoad,
  instantToDay,
  computeDayStrain,
  daysInRange,
  mainSleepEntry,
  keepMostDetailedSleepEntries,
  sessionLoadParts,
  STRAIN_HISTORY_DAYS,
  stepsOutsideWindows,
  MAX_STEP_INTERVAL_SECONDS,
  todayInZone,
  workoutClockWindow,
  type DailyScoresDayPoint,
  type DailyScoresRangeResponse,
  type DailyScoresResponse,
  type HrSample,
  type Readiness,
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
import { cachedWalkingLoads } from './walkingLoadCache.js';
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

/** Whether a readiness result is a score, still learning, or has nothing to go on. */
function recoveryStatus(
  readiness: Pick<Readiness, 'score' | 'learning'>
): DailyScoresResponse['recovery']['status'] {
  if (readiness.score !== null) return 'ok';
  return readiness.learning && readiness.learning.length > 0
    ? 'learning'
    : 'noData';
}

async function getRecovery(
  userId: string,
  day: string
): Promise<DailyScoresResponse['recovery']> {
  const readiness = await reportService.buildReadiness(userId, day);
  return {
    score: readiness.score,
    status: recoveryStatus(readiness),
    readiness,
  };
}

/**
 * All-day heart rate of each day from `startDay` to `endDay`: per day, the
 * provider with the most readings, with workout and sleep samples left out.
 */
async function getAllDayHeartRateByDay(
  userId: string,
  startDay: string,
  endDay: string
): Promise<Map<string, HrSample[]>> {
  const buckets = await getHealthMetricSamples(
    userId,
    userId,
    'heart_rate',
    startDay,
    endDay
  );
  const best = new Map<string, HrSample[]>();
  for (const bucket of buckets) {
    const day = String(bucket.entry_date).slice(0, 10);
    const samples: HrSample[] = [];
    for (const sample of bucket.samples) {
      if (!('bpm' in sample) || typeof sample.bpm !== 'number') continue;
      if (sample.ex || sample.sl) continue;
      samples.push({ t: sample.t, bpm: sample.bpm });
    }
    if (samples.length > (best.get(day)?.length ?? 0)) best.set(day, samples);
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
      if (sample.seconds > MAX_STEP_INTERVAL_SECONDS) continue;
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
  // By provider name, so a tie on steps picks the same provider whatever range
  // was read or which provider synced last.
  const providers = [...perProvider.keys()].sort();
  for (const provider of providers) {
    const days = perProvider.get(provider) ?? new Map();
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

/**
 * The local day holding `ms` and when it ends; `ranges` is one read's own
 * cache, most recently used first, since a day's samples come together.
 */
function localDayOf(
  ms: number,
  timezone: string,
  ranges: LocalDayRange[]
): LocalDayRange {
  const index = ranges.findIndex((r) => ms >= r.startMs && ms < r.endMs);
  const hit = ranges[index];
  if (hit) {
    if (index > 0) {
      ranges.splice(index, 1);
      ranges.unshift(hit);
    }
    return hit;
  }
  const day = instantToDay(ms, timezone);
  const range = dayToUtcRange(day, timezone);
  const entry = {
    day,
    startMs: range.start.getTime(),
    endMs: range.end.getTime(),
  };
  // Bounded: a read spans about 95 days.
  if (ranges.length >= 400) ranges.pop();
  ranges.unshift(entry);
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
  // Nearly every interval lies within one day and needs no new sample.
  const first = localDayOf(startMs, timezone, ranges);
  if (endMs <= first.endMs) return [{ day: first.day, sample }];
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

/** The workouts that touch each of `days`, so a day is checked against a few windows. */
function windowsTouching(
  days: Iterable<string>,
  windows: readonly TimeWindow[],
  timezone: string
): Map<string, TimeWindow[]> {
  const byDay = new Map<string, TimeWindow[]>();
  for (const day of days) {
    const range = dayToUtcRange(day, timezone);
    byDay.set(
      day,
      windows.filter(
        (w) =>
          w.endMs > range.start.getTime() && w.startMs < range.end.getTime()
      )
    );
  }
  return byDay;
}

/**
 * One provider a day: the one with the most steps outside workouts, so a
 * phone's workout minutes cannot win and then be clipped away.
 */
function pickStepsByDay(
  candidatesByDay: ReadonlyMap<string, StepsIntervalSample[][]>,
  windowsByDay: ReadonlyMap<string, readonly TimeWindow[]>
): Map<string, StepsIntervalSample[]> {
  const bestByDay = new Map<string, StepsIntervalSample[]>();
  for (const [day, candidates] of candidatesByDay) {
    let best: StepsIntervalSample[] = [];
    let bestTotal = 0;
    for (const samples of candidates) {
      const total = stepsOutsideWindows(samples, windowsByDay.get(day) ?? []);
      if (total > bestTotal) {
        best = samples;
        bestTotal = total;
      }
    }
    bestByDay.set(day, best);
  }
  return bestByDay;
}

/**
 * The walking load of each past day behind Strain's 90-day reference. Saved
 * per day (`walkingLoadCache`), so only days whose steps or workouts changed
 * read their samples again.
 */
function getWalkingHistory(
  userId: string,
  start: string,
  end: string,
  timezone: string,
  windows: readonly TimeWindow[]
): Promise<Map<string, number>> {
  const windowsByDay = windowsTouching(
    daysInRange(start, end),
    windows,
    timezone
  );
  const compute = async (from: string, to: string) => {
    const steps = pickStepsByDay(
      await getAllDayStepsByDay(userId, from, to, timezone),
      windowsByDay
    );
    return new Map(
      [...steps].map(([day, samples]) => [
        day,
        dayWalkingLoad(samples, windowsByDay.get(day) ?? []),
      ])
    );
  };
  return cachedWalkingLoads({
    userId,
    kind: 'strain',
    start,
    end,
    // `getAllDayStepsByDay` reads the rows of the day before and after too.
    reachDays: 1,
    timezone,
    windowsByDay,
    compute,
  }).catch((error) => {
    // The saved loads could not be checked, but the samples may still be read.
    log('warn', `Could not use saved walking loads for ${userId}:`, error);
    return compute(start, end).then(
      (loads) => new Map([...loads].filter(([, load]) => load > 0))
    );
  });
}

/**
 * Strain for each day from `start` to `end`. Reads the range once, plus the
 * load of the 90 days before it, then scores every day against its own 90-day
 * history, so a month of days costs the same few queries as one.
 */
async function getStrainRange(
  userId: string,
  start: string,
  end: string,
  timezone: string
): Promise<Map<string, DailyScoresResponse['strain']>> {
  const historyStart = addDays(start, -STRAIN_HISTORY_DAYS);
  // The day before the history too, for workouts that cross midnight.
  const readWalkingHistory = async () => {
    const clocks = await reportRepository.getWorkoutClocks(
      userId,
      addDays(historyStart, -1),
      addDays(end, 1)
    );
    const windows: TimeWindow[] = [];
    for (const clock of clocks) {
      const window = workoutClockWindow(clock, timezone);
      if (window) windows.push(window);
    }
    const walkingHistory = await getWalkingHistory(
      userId,
      historyStart,
      addDays(start, -1),
      timezone,
      windows
    ).catch((error) => {
      log('warn', `Could not read the walking history for ${userId}:`, error);
      return new Map<string, number>();
    });
    return { windows, walkingHistory };
  };
  const [
    sessions,
    zones,
    { windows, walkingHistory },
    heartRateByDay,
    stepsByDay,
  ] = await Promise.all([
    reportRepository.getTrainingLoadSessions(userId, historyStart, end),
    heartRateZoneService.resolveZonesForUser(userId),
    readWalkingHistory(),
    getAllDayHeartRateByDay(userId, start, end).catch((error) => {
      log('warn', `Could not read all-day heart rate for ${userId}:`, error);
      return new Map<string, HrSample[]>();
    }),
    getAllDayStepsByDay(userId, start, end, timezone).catch((error) => {
      log('warn', `Could not read all-day steps for ${userId}:`, error);
      return new Map<string, StepsIntervalSample[][]>();
    }),
  ]);

  // Each day's workout load, and its muscular part, from its sessions.
  const workoutByDay = new Map<string, number>();
  const muscularByDay = new Map<string, number>();
  const effortAssumedDays = new Set<string>();
  const sessionDays = new Set<string>();
  for (const session of sessions) {
    const parts = sessionLoadParts(session, zones.floors);
    sessionDays.add(session.day);
    workoutByDay.set(
      session.day,
      (workoutByDay.get(session.day) ?? 0) + parts.load
    );
    muscularByDay.set(
      session.day,
      (muscularByDay.get(session.day) ?? 0) + parts.muscular
    );
    if (parts.muscular > 0 && session.effortAssumed)
      effortAssumedDays.add(session.day);
  }

  const windowsByDay = windowsTouching(stepsByDay.keys(), windows, timezone);
  const bestStepsByDay = pickStepsByDay(stepsByDay, windowsByDay);

  // A past day's load for the history: its workouts plus its walking outside
  // them. Walking only: 90 days of all-day heart rate is too much to read for
  // a reference, so a big walking day is judged against the person's own
  // walking, not only their workouts.
  const historyLoadByDay = new Map(workoutByDay);
  const addWalking = (day: string, walking: number) => {
    if (walking > 0)
      historyLoadByDay.set(day, (historyLoadByDay.get(day) ?? 0) + walking);
  };
  for (const [day, walking] of walkingHistory) addWalking(day, walking);
  for (const [day, samples] of bestStepsByDay)
    addWalking(day, dayWalkingLoad(samples, windowsByDay.get(day) ?? []));

  const result = new Map<string, DailyScoresResponse['strain']>();
  for (const day of daysInRange(start, end)) {
    const from = addDays(day, -STRAIN_HISTORY_DAYS);
    const history: number[] = [];
    for (const [historyDay, load] of historyLoadByDay) {
      if (historyDay >= from && historyDay < day) history.push(load);
    }
    const heartRate = heartRateByDay.get(day) ?? [];
    const steps = bestStepsByDay.get(day) ?? [];
    const allDay = allDayActivityLoad(heartRate, steps, zones.floors, windows);
    const strain = computeDayStrain({
      workoutLoad: workoutByDay.get(day) ?? 0,
      muscularLoad: muscularByDay.get(day) ?? 0,
      allDayLoad: allDay.heartRateLoad,
      walkingLoad: allDay.walkingLoad,
      history,
      hasData:
        sessionDays.has(day) || heartRate.length >= 2 || steps.length > 0,
      effortAssumed: effortAssumedDays.has(day),
      briskWalkingMinutes: allDay.briskWalkingMinutes,
      lightWalkingMinutes: allDay.lightWalkingMinutes,
    });
    result.set(day, {
      score: strain.score,
      status: strain.status,
      level: strain.level,
      raw: strain.raw,
      anchor: strain.anchor,
      components: strain.components,
      effortAssumed: strain.effortAssumed,
      briskWalkingMinutes: strain.briskWalkingMinutes,
      lightWalkingMinutes: strain.lightWalkingMinutes,
    });
  }
  return result;
}

async function getStrain(
  userId: string,
  day: string,
  timezone: string
): Promise<DailyScoresResponse['strain']> {
  const strain = (await getStrainRange(userId, day, day, timezone)).get(day);
  if (!strain) throw new Error(`No strain worked out for ${day}`);
  return strain;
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
  const main = mainSleepOf(rows);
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

/** The day's main sleep among its rows, a night two sources recorded counted once. */
function mainSleepOf(rows: SleepRowLike[]): SleepRowLike | null {
  return mainSleepEntry(
    keepMostDetailedSleepEntries(
      rows as unknown as Parameters<typeof keepMostDetailedSleepEntries>[0]
    ) as unknown as Parameters<typeof mainSleepEntry>[0]
  ) as unknown as SleepRowLike | null;
}

/** The headline sleep score of a night: the device's own, else Sparky's stored one. */
function headlineSleepScore(main: SleepRowLike): DailyScoresDayPoint['sleep'] {
  const device = toNumber(main.sleep_score);
  if (device !== null && device > 0)
    return { score: device, scoreSource: 'device' };
  const sparky = toNumber(main.sparky_sleep_score);
  return sparky !== null
    ? { score: sparky, scoreSource: 'sparky' }
    : { score: null, scoreSource: null };
}

/** Each day's headline sleep score from `start` to `end`, from one read of the stored nights. */
async function getSleepRange(
  userId: string,
  start: string,
  end: string
): Promise<Map<string, DailyScoresDayPoint['sleep']>> {
  const rows = (await sleepRepository.getSleepEntriesByUserIdAndDateRange(
    userId,
    start,
    end
  )) as SleepRowLike[];
  const byDay = new Map<string, SleepRowLike[]>();
  for (const row of rows) {
    const day = String(row.entry_date).slice(0, 10);
    byDay.set(day, [...(byDay.get(day) ?? []), row]);
  }
  const result = new Map<string, DailyScoresDayPoint['sleep']>();
  for (const [day, dayRows] of byDay) {
    const main = mainSleepOf(dayRows);
    if (main) result.set(day, headlineSleepScore(main));
  }
  return result;
}

/** How many days of Recovery are worked out at once for a range. */
const RECOVERY_RANGE_CONCURRENCY = 4;

/**
 * Recovery for each day. Readiness is worked out for one day at a time (its
 * own week of nights against the 60 before it), so this runs that per day, a
 * few at a time. Only the headline is worked out: the training curve reads 174
 * days of steps and never changes the score, so it must stay out of this loop.
 */
async function getRecoveryRange(
  userId: string,
  days: string[]
): Promise<Map<string, DailyScoresDayPoint['recovery']>> {
  const result = new Map<string, DailyScoresDayPoint['recovery']>();
  const queue = [...days];
  const worker = async () => {
    for (let day = queue.shift(); day; day = queue.shift()) {
      const recovery = await settle(
        `recovery ${day}`,
        userId,
        () => reportService.getReadinessHeadline(userId, day),
        null
      );
      if (recovery)
        result.set(day, {
          score: recovery.score,
          status: recoveryStatus(recovery),
        });
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(RECOVERY_RANGE_CONCURRENCY, days.length) },
      worker
    )
  );
  return result;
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

/**
 * The headline Recovery, Strain and Sleep scores for each day from `start` to
 * `end` (at most `DAILY_SCORES_RANGE_MAX_DAYS`), for the trend charts. A part
 * that fails leaves its scores empty, as for one day.
 */
async function getDailyScoresRange(
  userId: string,
  start: string,
  end: string
): Promise<DailyScoresRangeResponse> {
  const timezone = await loadUserTimezone(userId);
  const days = daysInRange(start, end);
  const [recovery, strain, sleep] = await Promise.all([
    getRecoveryRange(userId, days),
    settle(
      'strain range',
      userId,
      () => getStrainRange(userId, start, end, timezone),
      new Map<string, DailyScoresResponse['strain']>()
    ),
    settle(
      'sleep range',
      userId,
      () => getSleepRange(userId, start, end),
      new Map<string, DailyScoresDayPoint['sleep']>()
    ),
  ]);
  return {
    start,
    end,
    days: days.map((date) => {
      const dayStrain = strain.get(date);
      return {
        date,
        recovery: recovery.get(date) ?? { score: null, status: 'noData' },
        strain: dayStrain
          ? { score: dayStrain.score, status: dayStrain.status }
          : { score: null, status: 'noData' },
        sleep: sleep.get(date) ?? { score: null, scoreSource: null },
      };
    }),
  };
}

export { getDailyScores, getDailyScoresRange };
export default { getDailyScores, getDailyScoresRange };
