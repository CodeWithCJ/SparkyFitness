import {
  addDays,
  calculateNativeRecoveryV4,
  todayInZone,
  type NativeRecoveryPoint,
} from '@workspace/shared';
import {
  getRecoveryV4Nights,
  type RecoveryV4NightObservation,
} from '../models/recoveryV4Repository.js';
import {
  getRecoveryV4Mornings,
  getRecoveryV4SleepRevision,
  saveRecoveryV4Morning,
  type FixedRecoveryV4Point,
} from '../models/recoveryV4MorningRepository.js';
import { withClient } from '../db/clientScope.js';
import {
  loadUserTimezone,
  loadUserTimezoneWithClient,
} from '../utils/timezoneLoader.js';

const minutes = 60_000;
const ownReportDefaults = { ownerView: false, mayFinalize: false };
type Morning =
  | { state: 'historical'; score: null; fixedAt: null; readyAt: null }
  | {
      state: 'provisional';
      score: number | null;
      fixedAt: null;
      readyAt: string | null;
    }
  | {
      state: 'fixed';
      score: number;
      fixedAt: string;
      readyAt: null;
      point: FixedRecoveryV4Point;
    };

function readyAt(
  point: NativeRecoveryPoint | undefined,
  night: RecoveryV4NightObservation | undefined
) {
  if (!point || point.score === null || point.status !== 'ok' || !night) {
    return null;
  }
  const wakeAt = night.wakeAt.getTime();
  const lastChange = night.sleepChangedAt?.getTime() ?? wakeAt;
  return new Date(Math.max(wakeAt + 90 * minutes, lastChange + 30 * minutes));
}

function selectedNight(
  nights: RecoveryV4NightObservation[],
  point: NativeRecoveryPoint | undefined
) {
  if (!point) return undefined;
  return nights.find(
    (night) => night.date === point.date && night.source === point.source
  );
}

function nightInputs(
  night: RecoveryV4NightObservation | undefined,
  measurements: NativeRecoveryPoint['measurements']
): FixedRecoveryV4Point['nightInputs'] {
  if (!night || !measurements) return undefined;
  return {
    wakeAt: night.wakeAt.toISOString(),
    ...measurements,
  };
}

async function calculateReport(userId: string, days: 7 | 30 | 90, end: string) {
  // Keep the 60-night reference behind the 7-night trend buffer, plus
  // enough lead-in for prior-vital comparisons and personal sleep goals.
  const start = addDays(end, 1 - days - 74);
  const nights = await getRecoveryV4Nights(userId, start, end);
  return { nights, points: calculateNativeRecoveryV4(end, days, nights) };
}

export async function getNativeRecoveryV4(
  userId: string,
  days: 7 | 30 | 90,
  requestedEnd?: string,
  { ownerView, mayFinalize } = ownReportDefaults
) {
  const today = todayInZone(await loadUserTimezone(userId));
  if (requestedEnd && requestedEnd > today) return null;
  const end = requestedEnd ?? today;
  const [calculation, snapshots] = await Promise.all([
    calculateReport(userId, days, end),
    ownerView ? getRecoveryV4Mornings(userId, addDays(end, 1 - days), end) : [],
  ]);
  const fixedByDay = new Map(snapshots.map((row) => [row.wake_date, row]));
  const rows = calculation.points.map(
    ({ measurements, appleHealthNight, ...point }) => {
      const fixed = fixedByDay.get(point.date);
      const night = selectedNight(calculation.nights, point);
      let morning: Morning;
      if (fixed) {
        morning = {
          state: 'fixed',
          score: fixed.snapshot.score,
          fixedAt: fixed.finalized_at.toISOString(),
          readyAt: null,
          point: fixed.snapshot,
        };
      } else if (point.date === today) {
        morning = {
          state: 'provisional',
          score: point.score,
          fixedAt: null,
          readyAt: readyAt(point, night)?.toISOString() ?? null,
        };
      } else {
        morning = {
          state: 'historical',
          score: null,
          fixedAt: null,
          readyAt: null,
        };
      }
      return {
        ...point,
        appleHealthNight: ownerView ? appleHealthNight : undefined,
        morning,
        nightInputs: ownerView ? nightInputs(night, measurements) : undefined,
      };
    }
  );
  return {
    end,
    days,
    rows,
    canFinalize: ownerView && mayFinalize && end === today,
  };
}

export async function finalizeNativeRecoveryV4(userId: string, date: string) {
  const timeZone = await withClient({ targetUserId: userId }, (client) =>
    loadUserTimezoneWithClient(client, userId)
  );
  if (date !== todayInZone(timeZone)) return null;

  const fixed = await getRecoveryV4Mornings(userId, date, date);
  if (fixed.length) return { state: 'fixed' as const, readyAt: null };

  const revision = await getRecoveryV4SleepRevision(userId, date);
  const { points, nights } = await calculateReport(userId, 7, date);
  const point = points.at(-1);
  const night = selectedNight(nights, point);
  const eligibleAt = readyAt(point, night);
  if (!point || point.score === null || point.status !== 'ok' || !eligibleAt) {
    return { state: 'provisional' as const, readyAt: null };
  }
  if (eligibleAt.getTime() > Date.now()) {
    return { state: 'provisional' as const, readyAt: eligibleAt.toISOString() };
  }

  const {
    appleHealthNight: _appleHealthNight,
    measurements,
    ...components
  } = point;
  const snapshot: FixedRecoveryV4Point = {
    ...components,
    score: point.score,
    status: point.status,
    nightInputs: nightInputs(night, measurements),
  };
  if (
    (await saveRecoveryV4Morning(
      userId,
      snapshot,
      revision,
      timeZone,
      night?.sleepProvenance
    )) ||
    (await getRecoveryV4Mornings(userId, date, date)).length
  ) {
    return { state: 'fixed' as const, readyAt: null };
  }
  // Another sync changed sleep inputs. Let the next read determine readiness.
  return { state: 'provisional' as const, readyAt: null };
}
