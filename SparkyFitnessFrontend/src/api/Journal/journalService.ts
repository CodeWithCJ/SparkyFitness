import { apiCall } from '@/api/api';
import type {
  CreateJournalEntryRequest,
  JournalEntriesListResponse,
  JournalEntryResponse,
  JournalEntriesQuery,
  UpdateJournalEntryRequest,
} from '@workspace/shared';

export const getJournalEntries = (
  filters: JournalEntriesQuery
): Promise<JournalEntriesListResponse> =>
  apiCall('/v2/journal', {
    params: {
      startDate: filters.startDate,
      endDate: filters.endDate,
      category: filters.category,
      search: filters.search,
      limit: filters.limit,
      cursor: filters.cursor,
    },
  });

export const createJournalEntry = (
  input: CreateJournalEntryRequest,
  ownerUserId?: string | null
): Promise<JournalEntryResponse> =>
  apiCall('/v2/journal', {
    method: 'POST',
    body: input,
    headers: ownerUserId
      ? { 'x-on-behalf-of-user-id': ownerUserId }
      : undefined,
  });

export const updateJournalEntry = (
  id: string,
  patch: UpdateJournalEntryRequest
): Promise<JournalEntryResponse> =>
  apiCall(`/v2/journal/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
  });

export const deleteJournalEntry = (
  id: string
): Promise<{ success?: boolean; message?: string }> =>
  apiCall(`/v2/journal/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
