import { apiCall } from '@/api/api';
import type {
  CreateJournalEntryRequest,
  JournalEntriesListResponse,
  JournalEntryResponse,
  JournalEntriesQuery,
  JournalPhotoResponse,
  JournalPromptsResponse,
  JournalStatsResponse,
  UpdateJournalEntryRequest,
} from '@workspace/shared';

function ownerHeader(ownerUserId?: string | null) {
  return ownerUserId ? { 'x-on-behalf-of-user-id': ownerUserId } : undefined;
}

export const getJournalEntries = (
  filters: JournalEntriesQuery
): Promise<JournalEntriesListResponse> =>
  apiCall('/v2/journal', {
    params: {
      startDate: filters.startDate,
      endDate: filters.endDate,
      category: filters.category,
      tag: filters.tag,
      status: filters.status,
      search: filters.search,
      limit: filters.limit,
      cursor: filters.cursor,
    },
  });

export const getJournalStats = (today: string): Promise<JournalStatsResponse> =>
  apiCall('/v2/journal/stats', {
    method: 'GET',
    params: { today },
  });

export const getJournalPrompts = (): Promise<JournalPromptsResponse> =>
  apiCall('/v2/journal/prompts', { method: 'GET' });

export const updateJournalPrompts = (
  prompts: string[] | null
): Promise<JournalPromptsResponse> =>
  apiCall('/v2/journal/prompts', {
    method: 'PUT',
    body: { prompts },
  });

export const createJournalEntry = (
  input: CreateJournalEntryRequest,
  ownerUserId?: string | null
): Promise<JournalEntryResponse> =>
  apiCall('/v2/journal', {
    method: 'POST',
    body: input,
    headers: ownerHeader(ownerUserId),
  });

export const updateJournalEntry = (
  id: string,
  patch: UpdateJournalEntryRequest,
  ownerUserId?: string | null
): Promise<JournalEntryResponse> =>
  apiCall(`/v2/journal/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
    headers: ownerHeader(ownerUserId),
  });

export const deleteJournalEntry = (
  id: string,
  ownerUserId?: string | null
): Promise<{ success?: boolean; message?: string }> =>
  apiCall(`/v2/journal/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: ownerHeader(ownerUserId),
  });

export const uploadJournalPhoto = (
  file: File,
  options: {
    width?: number | null;
    height?: number | null;
    caption?: string | null;
  } = {},
  ownerUserId?: string | null
): Promise<JournalPhotoResponse> => {
  const formData = new FormData();
  formData.append('photo', file);
  if (options.width) formData.append('width', String(options.width));
  if (options.height) formData.append('height', String(options.height));
  if (options.caption) formData.append('caption', options.caption);
  // isFormData keeps apiCall from forcing a JSON content type, so the browser
  // sets the multipart boundary itself.
  return apiCall('/v2/journal/photos', {
    method: 'POST',
    body: formData,
    isFormData: true,
    headers: ownerHeader(ownerUserId),
  });
};

export const deleteJournalPhoto = (
  id: string,
  ownerUserId?: string | null
): Promise<void> =>
  apiCall(`/v2/journal/photos/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: ownerHeader(ownerUserId),
  });
