import {
  addDays,
  compareDays,
  JOURNAL_MAX_RANGE_DAYS,
  type CreateJournalEntryRequest,
  type JournalEntriesListResponse,
  type JournalEntriesQuery,
  type JournalEntryResponse,
  type UpdateJournalEntryRequest,
} from '@workspace/shared';
import journalRepository from '../models/journalRepository.js';

function badRequest(message: string): Error {
  return Object.assign(new Error(message), { status: 400 });
}

async function getJournalEntries(
  userId: string,
  authenticatedUserId: string | undefined,
  filters: Partial<JournalEntriesQuery> = {}
): Promise<JournalEntriesListResponse> {
  const { startDate, endDate } = filters;
  if (!startDate || !endDate) {
    throw badRequest('startDate and endDate are required.');
  }
  if (compareDays(startDate, endDate) > 0) {
    throw badRequest('startDate must be on or before endDate.');
  }
  if (
    compareDays(addDays(startDate, JOURNAL_MAX_RANGE_DAYS - 1), endDate) < 0
  ) {
    throw badRequest(
      `Date range cannot exceed ${JOURNAL_MAX_RANGE_DAYS} days.`
    );
  }
  const entries = await journalRepository.listJournalEntries(
    userId,
    authenticatedUserId,
    { ...filters, startDate, endDate }
  );
  return { entries };
}

async function createJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  input: CreateJournalEntryRequest
): Promise<JournalEntryResponse> {
  return journalRepository.createJournalEntry(
    userId,
    authenticatedUserId,
    input
  );
}

async function updateJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  id: string,
  patch: UpdateJournalEntryRequest
): Promise<JournalEntryResponse | null> {
  return journalRepository.updateJournalEntry(
    userId,
    authenticatedUserId,
    id,
    patch
  );
}

async function deleteJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  id: string
): Promise<boolean> {
  return journalRepository.deleteJournalEntry(userId, authenticatedUserId, id);
}

export default {
  getJournalEntries,
  createJournalEntry,
  updateJournalEntry,
  deleteJournalEntry,
};

export {
  getJournalEntries,
  createJournalEntry,
  updateJournalEntry,
  deleteJournalEntry,
};
