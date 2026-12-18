import {
  heartRateZoneFor,
  percentMaxFloors,
  FALLBACK_MAX_HR,
} from './heartRateZones.ts';
import { addDays, daysBetween } from './timezone.ts';

/** One finished cardio session, as far as load is concerned. */
export interface LoadSession {
  /** The person's local day, YYYY-MM-DD. */
  day: string;
  durationMinutes: number;
  avgHeartRate: number | null;
  /** Seconds recorded per heart rate zone 1-5, used before the average heart rate. */
  zoneSeconds?: readonly { zoneIndex: number; seconds: number }[] | null;
  /**
   * Parts of the session that `zoneSeconds` does not cover, each with the
   * average heart rate recorded for it (a merged session whose entries carry
   * independent observations). Each is weighted by its own zone, then counted
   * on top of the recorded zones.
   */
  uncoveredHeartRate?: readonly { minutes: number; bpm: number }[] | null;
  /**
   * Load of the logged sets (session RPE x minutes x 0.5, `muscularLoad` in
   * `dailyStrain.ts`). Used when the session has no heart rate, in place of the
   * flat minutes x 2, so a lifting session counts by how hard it was.
   */
  muscularLoad?: number | null;
}

/**
 * Load of one day that is not a logged session: walking outside workouts, from
 * `dayWalkingLoad` in `dailyStrain.ts`. Each day appears at most once.
 */
export interface DayLoad {
  /** The person's local day, YYYY-MM-DD. */
  day: string;
  load: number;
}

/**
 * A day with at least this much walking load is not a rest day: about 30
 * minutes of brisk walking (2 points a minute) or 6,000 steps of slower
 * walking. An app convention, so an ordinary day of moving about the house
 * still counts as rest.
 */
export const ACTIVE_WALKING_DAY_LOAD = 60;

/** Sessions longer than this are treated as this long (a forgotten stop). */
const MAX_SESSION_MINUTES = 600;
/** Load points per minute for a session with no heart rate. */
const UNKNOWN_HEART_RATE_WEIGHT = 2;
/** Days of history before the ratio means anything. */
export const MIN_HISTORY_DAYS = 21;
export const LOAD_WEEKS = 4;

export type LoadStatus =
  'noData' | 'learning' | 'low' | 'steady' | 'high' | 'spike';

export type RecoveryHint = 'ready' | 'ok' | 'takeRest';

/**
 * Load points for one session: minutes weighted by how hard the heart worked
 * (the Edwards zone method: the weight is the person's heart-rate zone, 1 up to
 * 5, with anything below zone 1 counting as 1). Recorded time in each zone is
 * used when present, else the average heart rate. A session without a heart
 * rate counts as moderate, so a run from a phone with no watch still counts.
 */
export function sessionLoadParts(
  session: Pick<
    LoadSession,
    | 'durationMinutes'
    | 'avgHeartRate'
    | 'zoneSeconds'
    | 'uncoveredHeartRate'
    | 'muscularLoad'
  >,
  zoneFloors: readonly number[]
): { load: number; muscular: number } {
  const heart = heartRateLoad(session, zoneFloors);
  const muscular = session.muscularLoad;
  const hasSets = muscular != null && Number.isFinite(muscular) && muscular > 0;
  // Lifting keeps the heart rate quiet (zone 1 between sets), so a watch alone
  // under-counts it. When the logged sets say more than the heart rate does,
  // the sets win; with no heart rate at all they always did.
  if (hasSets && (heart === null || muscular > heart)) {
    return { load: muscular, muscular };
  }
  if (heart !== null) return { load: heart, muscular: 0 };
  const minutes = Math.min(
    MAX_SESSION_MINUTES,
    Math.max(0, session.durationMinutes)
  );
  return { load: minutes * UNKNOWN_HEART_RATE_WEIGHT, muscular: 0 };
}

/** Heart-rate load of a session, or null when it has no usable heart rate. */
function heartRateLoad(
  session: Pick<
    LoadSession,
    'durationMinutes' | 'avgHeartRate' | 'zoneSeconds' | 'uncoveredHeartRate'
  >,
  zoneFloors: readonly number[]
): number | null {
  const recorded = (session.zoneSeconds ?? []).filter(
    (zone) => Number.isFinite(zone.seconds) && zone.seconds > 0
  );
  if (recorded.length > 0) {
    const weighted = recorded.reduce(
      (sum, zone) =>
        sum + (zone.seconds / 60) * Math.min(5, Math.max(1, zone.zoneIndex)),
      0
    );
    const extra = (session.uncoveredHeartRate ?? []).filter(
      (part) =>
        Number.isFinite(part.minutes) &&
        part.minutes > 0 &&
        Number.isFinite(part.bpm) &&
        part.bpm > 0
    );
    const extraMinutes = extra.reduce((sum, part) => sum + part.minutes, 0);
    const extraLoad = extra.reduce(
      (sum, part) =>
        sum +
        part.minutes * Math.max(1, heartRateZoneFor(part.bpm, zoneFloors)),
      0
    );
    const total =
      recorded.reduce((sum, zone) => sum + zone.seconds / 60, 0) + extraMinutes;
    const weightedAll = weighted + extraLoad;
    // Scale a forgotten stop down to the same cap as the other paths.
    return total > MAX_SESSION_MINUTES
      ? weightedAll * (MAX_SESSION_MINUTES / total)
      : weightedAll;
  }
  const bpm = session.avgHeartRate;
  if (bpm == null || !Number.isFinite(bpm) || bpm <= 0) return null;
  const minutes = Math.min(
    MAX_SESSION_MINUTES,
    Math.max(0, session.durationMinutes)
  );
  return minutes * Math.max(1, heartRateZoneFor(bpm, zoneFloors));
}

/** Load points of one session; `sessionLoadParts` also says how much of it came from lifting sets. */
export function sessionLoad(
  session: Pick<
    LoadSession,
    | 'durationMinutes'
    | 'avgHeartRate'
    | 'zoneSeconds'
    | 'uncoveredHeartRate'
    | 'muscularLoad'
  >,
  zoneFloors: readonly number[]
): number {
  return sessionLoadParts(session, zoneFloors).load;
}

export interface TrainingLoad {
  /** Load of each of the last four 7-day windows, oldest first; the last ends today. */
  weeks: { start: string; load: number }[];
  /** The last seven days, walking included. */
  acute: number;
  /** The part of `acute` that came from walking outside workouts; absent from older servers. */
  acuteWalking?: number;
  /** The average week over the last four. */
  chronic: number;
  /** acute / chronic; null while either is missing. */
  ratio: number | null;
  status: LoadStatus;
  /**
   * Whole days since the last session or active walking day
   * (`ACTIVE_WALKING_DAY_LOAD`); null with neither in the window.
   */
  restDays: number | null;
  recovery: RecoveryHint;
}

/**
 * This week's load against the 4-week average, as a ratio. The bands only
 * describe how this week compares with the person's own usual (0.8 to 1.3 is
 * about their usual, above 1.5 is well above it). The acute:chronic ratio is a
 * descriptive number, not an injury predictor: its published injury link is
 * disputed (Lolli 2019, Impellizzeri 2020), so no wording or colour says
 * "danger". Pure; `today` and the days are local YYYY-MM-DD. `walking` is the
 * walking load of each day outside workouts (`dayWalkingLoad`), added to that
 * day's load, so a big walking week shows up even with no workout logged.
 */
export function computeTrainingLoad(
  sessions: readonly LoadSession[],
  today: string,
  zoneFloors: readonly number[] = percentMaxFloors(FALLBACK_MAX_HR),
  walking: readonly DayLoad[] = []
): TrainingLoad {
  const windowDays = LOAD_WEEKS * 7;
  const oldest = addDays(today, -(windowDays - 1));
  const weeks = Array.from({ length: LOAD_WEEKS }, (_, i) => ({
    start: addDays(today, -(7 * (LOAD_WEEKS - i) - 1)),
    load: 0,
  }));
  let earliest: string | null = null;
  let latest: string | null = null;
  for (const session of sessions) {
    if (session.day < oldest || session.day > today) continue;
    const slot = Math.floor(daysBetween(oldest, session.day) / 7);
    const week = weeks[slot];
    if (!week) continue;
    week.load += sessionLoad(session, zoneFloors);
    if (earliest === null || session.day < earliest) earliest = session.day;
    if (latest === null || session.day > latest) latest = session.day;
  }
  let acuteWalking = 0;
  for (const walk of walking) {
    if (walk.day < oldest || walk.day > today) continue;
    if (!Number.isFinite(walk.load) || walk.load <= 0) continue;
    const slot = Math.floor(daysBetween(oldest, walk.day) / 7);
    const week = weeks[slot];
    if (!week) continue;
    week.load += walk.load;
    if (slot === LOAD_WEEKS - 1) acuteWalking += walk.load;
    if (earliest === null || walk.day < earliest) earliest = walk.day;
    if (walk.load >= ACTIVE_WALKING_DAY_LOAD) {
      if (latest === null || walk.day > latest) latest = walk.day;
    }
  }
  for (const week of weeks) week.load = Math.round(week.load);

  const acute = weeks[LOAD_WEEKS - 1]?.load ?? 0;
  const chronic = weeks.reduce((sum, w) => sum + w.load, 0) / LOAD_WEEKS;
  const ratio = chronic > 0 ? acute / chronic : null;
  const restDays = latest === null ? null : daysBetween(latest, today);

  let status: LoadStatus;
  if (earliest === null) status = 'noData';
  else if (daysBetween(earliest, today) < MIN_HISTORY_DAYS) status = 'learning';
  else if (ratio === null || ratio < 0.8) status = 'low';
  else if (ratio <= 1.3) status = 'steady';
  else if (ratio <= 1.5) status = 'high';
  else status = 'spike';

  const recovery: RecoveryHint =
    (status === 'high' || status === 'spike') && (restDays ?? 9) <= 1
      ? 'takeRest'
      : status === 'low' && (restDays ?? 0) >= 2
        ? 'ready'
        : 'ok';

  return {
    weeks,
    acute,
    acuteWalking: Math.round(acuteWalking),
    chronic: Math.round(chronic),
    ratio: ratio === null ? null : Math.round(ratio * 100) / 100,
    status,
    restDays,
    recovery,
  };
}
