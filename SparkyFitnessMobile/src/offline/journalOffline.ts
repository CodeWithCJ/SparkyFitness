/**
 * Journal notes with no connection (#4263): what the Journal screen reads, and
 * the saves that can be kept on the phone. Pictures need a connection.
 */
import {
  journalPlainText,
  type CreateJournalEntryRequest,
  type JournalEntriesListResponse,
  type JournalEntriesQuery,
  type JournalEntryResponse,
  type JournalPromptsResponse,
  type JournalStatsResponse,
  type UpdateJournalEntryRequest,
} from '@workspace/shared';
import {
  createJournalEntry,
  deleteJournalEntry,
  fetchJournalEntries,
  fetchJournalPrompts,
  fetchJournalStats,
  updateJournalEntry,
} from '../services/api/journalApi';
import { getCacheRow, listCacheRows, putCacheRows } from './cacheStore';
import { CACHE_COLLECTIONS } from './collections';
import {
  changeOrQueue,
  createOrQueue,
  overlayEntries,
  removeOrQueue,
} from './wellnessEntries';
import {
  JOURNAL_LOG,
  waitingRows,
  type JournalPayload,
  type EntryPayload,
} from './wellnessQueue';
import { keptRead, packCovers } from './wellnessReads';
import { withOfflineFallback } from './withOfflineFallback';

/** The newest notes, drafts included, saved by the offline pack. */
export const JOURNAL_RECENT_KEY = 'recent';

type CreateBody = NonNullable<JournalPayload['create']>;
type PatchBody = NonNullable<JournalPayload['patch']>;

function listKey(filters: JournalEntriesQuery): string {
  return `list:${JSON.stringify([
    filters.startDate,
    filters.endDate,
    filters.status ?? 'published',
    filters.category ?? '',
    filters.tag ?? '',
    filters.search ?? '',
  ])}`;
}

export function matchesJournalFilters(
  entry: JournalEntryResponse,
  filters: JournalEntriesQuery
): boolean {
  if (entry.entry_date < filters.startDate) return false;
  if (entry.entry_date > filters.endDate) return false;
  const status = filters.status ?? 'published';
  if (status === 'published' && entry.is_draft) return false;
  if (status === 'drafts' && !entry.is_draft) return false;
  if (filters.category && entry.category !== filters.category) return false;
  if (filters.tag && !entry.tags.includes(filters.tag)) return false;
  const search = filters.search?.trim().toLowerCase();
  if (!search) return true;
  return [entry.title, journalPlainText(entry.entry_text), ...entry.tags].some(
    (text) => text.toLowerCase().includes(search)
  );
}

/** A note as it will look once uploaded. */
export function localJournalEntry(
  body: CreateJournalEntryRequest,
  id: string,
  createdAt: number = Date.now()
): JournalEntryResponse {
  const now = new Date(createdAt).toISOString();
  return {
    id,
    entry_date: body.entry_date,
    entry_time: body.entry_time,
    category: body.category,
    title: body.title,
    entry_text: body.entry_text,
    tags: body.tags,
    is_draft: body.is_draft,
    photos: body.photos.map((photo) => ({
      id: photo.id,
      width: photo.width ?? null,
      height: photo.height ?? null,
      caption: null,
      created_at: now,
    })),
    created_at: now,
    updated_at: now,
  };
}

const newestFirst = (a: JournalEntryResponse, b: JournalEntryResponse) =>
  `${b.entry_date} ${b.entry_time} ${b.created_at}`.localeCompare(
    `${a.entry_date} ${a.entry_time} ${a.created_at}`
  );

export async function readJournalEntries(
  filters: JournalEntriesQuery
): Promise<JournalEntriesListResponse> {
  const key = listKey(filters);
  const saved = await withOfflineFallback<JournalEntriesListResponse>({
    fetch: () => fetchJournalEntries(filters),
    store: (db, serverConfigId, value) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.journal, [
        { key, payload: value },
      ]),
    read: async (db, serverConfigId) => {
      const exact = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.journal,
        key
      );
      if (exact) return exact.payload as JournalEntriesListResponse;
      const known =
        (await packCovers(db, serverConfigId, CACHE_COLLECTIONS.journal)) ||
        (await waitingRows(JOURNAL_LOG)).length > 0;
      if (!known) return null;
      // Made of every saved list, so a note seen once is not lost to a filter.
      const byId = new Map<string, JournalEntryResponse>();
      for (const row of await listCacheRows(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.journal
      )) {
        if (row.key !== JOURNAL_RECENT_KEY && !row.key.startsWith('list:')) {
          continue;
        }
        for (const entry of (row.payload as JournalEntriesListResponse)
          .entries) {
          byId.set(entry.id, entry);
        }
      }
      return { entries: [...byId.values()], nextCursor: null };
    },
  });
  const waiting = await waitingRows(JOURNAL_LOG);
  const overlaid = overlayEntries<JournalEntryResponse, CreateBody, PatchBody>(
    saved.entries,
    waiting,
    (create, id, _display, row) => localJournalEntry(create, id, row.createdAt)
  );
  // An edit can move a note into this list (its day, category or tags), and it
  // carries every field.
  for (const row of waiting) {
    const { create, patch, deleted } = row.payload as EntryPayload<
      CreateBody,
      CreateBody
    >;
    if (create || deleted || !patch?.entry_date || !patch.category) continue;
    if (overlaid.some((entry) => entry.id === row.entityId)) continue;
    overlaid.push({
      ...localJournalEntry(patch, row.entityId, row.createdAt),
      ...{ waiting_upload: true },
    });
  }
  const entries = overlaid
    .filter((entry) => matchesJournalFilters(entry, filters))
    .sort(newestFirst);
  return { entries, nextCursor: saved.nextCursor };
}

export function readJournalStats(today: string): Promise<JournalStatsResponse> {
  // One key: offline on a new day, the last totals are better than none.
  return keptRead(CACHE_COLLECTIONS.journal, 'stats', () =>
    fetchJournalStats(today)
  );
}

export function readJournalPrompts(): Promise<JournalPromptsResponse> {
  return keptRead(CACHE_COLLECTIONS.journal, 'prompts', fetchJournalPrompts, {
    prompts: null,
  });
}

export function createJournalNote(
  body: CreateJournalEntryRequest
): Promise<JournalEntryResponse> {
  return createOrQueue({
    kind: JOURNAL_LOG,
    entryDate: body.entry_date,
    body,
    send: (clientId) => createJournalEntry({ ...body, client_id: clientId }),
    queued: (id) => localJournalEntry(body, id),
  });
}

export function updateJournalNote(
  id: string,
  /** The editor sends every field, which is what a waiting note shows. */
  patch: UpdateJournalEntryRequest & CreateJournalEntryRequest
): Promise<JournalEntryResponse> {
  return changeOrQueue({
    kind: JOURNAL_LOG,
    id,
    entryDate: patch.entry_date,
    change: { patch },
    send: () => updateJournalEntry(id, patch),
    queued: () => localJournalEntry(patch, id),
  });
}

export function removeJournalNote(id: string): Promise<void> {
  return removeOrQueue({
    kind: JOURNAL_LOG,
    id,
    entryDate: '',
    send: () => deleteJournalEntry(id),
  });
}
