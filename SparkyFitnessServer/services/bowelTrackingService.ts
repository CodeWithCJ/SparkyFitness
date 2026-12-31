import {
  addDays,
  bowelDays,
  daysSinceLastMovement,
  instantHourMinute,
  summarizeBowelRange,
  todayInZone,
  usualTimeWindow,
  type BowelContext,
  type BowelDaySummaryResponse,
  type BowelHistoryResponse,
  type BowelMovementResponse,
  type CreateBowelMovementBody,
  type UpdateBowelMovementBody,
} from '@workspace/shared';
import bowelTrackingRepository from '../models/bowelTrackingRepository.js';
import symptomContextRepository from '../models/symptomContextRepository.js';
import { loadDiaryDays } from './diaryDayContext.js';
import { doseLabel } from './symptomContextService.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

/** Longest history range one request may ask for. */
export const MAX_HISTORY_DAYS = 366;
const WEEK_DAYS = 7;
const DOSE_WINDOW_MS = 24 * 60 * 60 * 1000;

async function getDaySummary(
  userId: string,
  actingUserId: string,
  date: string
): Promise<BowelDaySummaryResponse> {
  const weekStart = addDays(date, 1 - WEEK_DAYS);
  const [movements, marks, last] = await Promise.all([
    bowelTrackingRepository.getMovementsRange(
      userId,
      actingUserId,
      weekStart,
      date
    ),
    bowelTrackingRepository.getNoMovementDays(
      userId,
      actingUserId,
      weekStart,
      date
    ),
    bowelTrackingRepository.getLastMovement(userId, actingUserId, date),
  ]);
  const week = bowelDays(movements, marks, weekStart, date);
  const today = week[week.length - 1]!;
  return {
    entry_date: date,
    count: today.count,
    no_movement: today.no_movement,
    last,
    days_since_last: daysSinceLastMovement(last?.entry_date ?? null, date),
    last_7_days_count: movements.length,
    week,
    entries: movements.filter((m) => m.entry_date === date),
  };
}

async function getHistory(
  userId: string,
  actingUserId: string,
  startDate: string,
  endDate: string
): Promise<BowelHistoryResponse> {
  const timezone = await loadUserTimezone(userId);
  const today = todayInZone(timezone);
  const [entries, marks, last] = await Promise.all([
    bowelTrackingRepository.getMovementsRange(
      userId,
      actingUserId,
      startDate,
      endDate
    ),
    bowelTrackingRepository.getNoMovementDays(
      userId,
      actingUserId,
      startDate,
      endDate
    ),
    bowelTrackingRepository.getLastMovement(userId, actingUserId, today),
  ]);
  const days = bowelDays(entries, marks, startDate, endDate);
  return {
    days,
    entries,
    summary: summarizeBowelRange(days, entries),
    usual_time: usualTimeWindow(
      entries.map((m) => instantHourMinute(m.occurred_at, timezone).hour)
    ),
    days_since_last: daysSinceLastMovement(last?.entry_date ?? null, today),
  };
}

/**
 * What else was logged around each movement: the day before and the day of, the
 * sleep before it and doses in the 24 hours before.
 */
async function getContext(
  userId: string,
  actingUserId: string,
  ids: string[]
): Promise<BowelContext[]> {
  const movements = await bowelTrackingRepository.getMovementsByIds(
    userId,
    actingUserId,
    ids
  );
  if (movements.length === 0) return [];
  const dates = [
    ...new Set(
      movements.flatMap((m) => [addDays(m.entry_date, -1), m.entry_date])
    ),
  ];
  const anchors = movements.map((m) => ({
    id: m.id,
    at: new Date(m.occurred_at),
  }));
  const [buildDay, sleep, doses] = await Promise.all([
    loadDiaryDays(userId, dates),
    symptomContextRepository.getPreviousSleep(userId, anchors),
    symptomContextRepository.getDoses(
      userId,
      anchors.map((a) => ({
        id: a.id,
        from: new Date(a.at.getTime() - DOSE_WINDOW_MS),
        to: a.at,
      }))
    ),
  ]);
  const sleepByEntry = new Map(sleep.map((r) => [r.entry_id, r]));

  return movements.map((m) => {
    const slept = sleepByEntry.get(m.id);
    const before = addDays(m.entry_date, -1);
    return {
      entry_id: m.id,
      sleep_minutes: slept
        ? Math.round(Number(slept.asleep_seconds) / 60)
        : null,
      days: [
        { date: before, label: 'day_before' as const, ...buildDay(before) },
        {
          date: m.entry_date,
          label: 'day_of' as const,
          ...buildDay(m.entry_date),
        },
      ],
      medications: doses
        .filter((d) => d.entry_id === m.id && d.med_name_snapshot)
        .map((d) => ({
          name: d.med_name_snapshot as string,
          dose: doseLabel(d.dose_amount_snapshot, d.dose_unit_snapshot),
          taken_at: d.taken_at.toISOString(),
        })),
    };
  });
}

function createMovement(
  userId: string,
  actingUserId: string,
  body: CreateBowelMovementBody
): Promise<{ row: BowelMovementResponse; created: boolean }> {
  return bowelTrackingRepository.createMovement(userId, actingUserId, {
    ...body,
    occurred_at: body.occurred_at ?? new Date().toISOString(),
  });
}

function updateMovement(
  userId: string,
  actingUserId: string,
  id: string,
  body: UpdateBowelMovementBody
): Promise<BowelMovementResponse | null> {
  return bowelTrackingRepository.updateMovement(userId, actingUserId, id, body);
}

export default {
  getDaySummary,
  getHistory,
  getContext,
  createMovement,
  updateMovement,
  deleteMovement: bowelTrackingRepository.deleteMovement,
  getMovements: bowelTrackingRepository.getMovementsRange,
  markNoMovement: bowelTrackingRepository.markNoMovement,
  unmarkNoMovement: bowelTrackingRepository.unmarkNoMovement,
  countImportable: bowelTrackingRepository.countImportable,
  importFromSymptoms: bowelTrackingRepository.importFromSymptoms,
};
