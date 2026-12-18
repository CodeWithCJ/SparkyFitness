import {
  addDays,
  compareDays,
  isDayString,
  COMPLETENESS_CATEGORIES,
  type CompletenessStatus,
  type DailyCompletenessCategoryState,
  type DailyCompletenessDay,
  type DailyCompletenessResponse,
  type DailyCompletenessUpsert,
  type DailyCompletenessClearQuery,
} from '@workspace/shared';
import dailyCompletenessRepository from '../models/dailyCompletenessRepository.js';
import type { DerivedEntryPresence } from '../models/dailyCompletenessRepository.js';

/** Inclusive span cap for one completeness query. */
export const DAILY_COMPLETENESS_MAX_RANGE_DAYS = 367;

function badRequest(message: string): Error {
  return Object.assign(new Error(message), { status: 400 });
}

function assertValidDate(value: string, field: string): void {
  if (!isDayString(value)) {
    throw badRequest(`${field} must be a YYYY-MM-DD calendar date.`);
  }
}

function assertValidRange(startDate: string, endDate: string): void {
  assertValidDate(startDate, 'startDate');
  assertValidDate(endDate, 'endDate');
  if (compareDays(startDate, endDate) > 0) {
    throw badRequest('startDate must be on or before endDate.');
  }
  const lastAllowedDay = addDays(
    startDate,
    DAILY_COMPLETENESS_MAX_RANGE_DAYS - 1
  );
  if (compareDays(lastAllowedDay, endDate) < 0) {
    throw badRequest(
      `Date range cannot exceed ${DAILY_COMPLETENESS_MAX_RANGE_DAYS} days.`
    );
  }
}

function buildDayState(
  date: string,
  explicitByKey: Map<string, CompletenessStatus>,
  derived: DerivedEntryPresence
): DailyCompletenessDay {
  return {
    date,
    categories: COMPLETENESS_CATEGORIES.map((category) => ({
      category,
      explicitStatus: explicitByKey.get(`${date}|${category}`) ?? null,
      derivedHasEntries: derived[category].has(date),
    })),
  };
}

async function getCompletenessForRange(
  userId: string,
  authenticatedUserId: string | undefined,
  startDate: string,
  endDate: string
): Promise<DailyCompletenessResponse> {
  assertValidRange(startDate, endDate);
  const [explicitRows, derived] = await Promise.all([
    dailyCompletenessRepository.getExplicitStatuses(
      userId,
      authenticatedUserId,
      startDate,
      endDate
    ),
    dailyCompletenessRepository.getDerivedEntryPresence(
      userId,
      authenticatedUserId,
      startDate,
      endDate
    ),
  ]);

  const explicitByKey = new Map<string, CompletenessStatus>();
  for (const row of explicitRows) {
    explicitByKey.set(`${row.entry_date}|${row.category}`, row.status);
  }

  const days: DailyCompletenessDay[] = [];
  for (
    let date = startDate;
    compareDays(date, endDate) <= 0;
    date = addDays(date, 1)
  ) {
    days.push(buildDayState(date, explicitByKey, derived));
  }
  return { startDate, endDate, days };
}

async function getDayDerivedPresence(
  userId: string,
  authenticatedUserId: string | undefined,
  entryDate: string
): Promise<DerivedEntryPresence> {
  return dailyCompletenessRepository.getDerivedEntryPresence(
    userId,
    authenticatedUserId,
    entryDate,
    entryDate
  );
}

async function upsertCompletenessStatus(
  userId: string,
  authenticatedUserId: string | undefined,
  input: DailyCompletenessUpsert
): Promise<DailyCompletenessCategoryState> {
  assertValidDate(input.entryDate, 'entryDate');
  await dailyCompletenessRepository.upsertExplicitStatus(
    userId,
    authenticatedUserId,
    input.entryDate,
    input.category,
    input.status
  );
  const derived = await getDayDerivedPresence(
    userId,
    authenticatedUserId,
    input.entryDate
  );
  return {
    category: input.category,
    explicitStatus: input.status,
    derivedHasEntries: derived[input.category].has(input.entryDate),
  };
}

async function clearCompletenessStatus(
  userId: string,
  authenticatedUserId: string | undefined,
  input: DailyCompletenessClearQuery
): Promise<{ cleared: boolean }> {
  assertValidDate(input.entryDate, 'entryDate');
  const cleared = await dailyCompletenessRepository.clearExplicitStatus(
    userId,
    authenticatedUserId,
    input.entryDate,
    input.category
  );
  return { cleared };
}

export {
  getCompletenessForRange,
  upsertCompletenessStatus,
  clearCompletenessStatus,
};

export default {
  getCompletenessForRange,
  upsertCompletenessStatus,
  clearCompletenessStatus,
};
