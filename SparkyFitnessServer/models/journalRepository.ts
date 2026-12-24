import { getClient } from '../db/poolManager.js';
import { lockSampleDataAccount } from '../utils/sampleDataLock.js';
import { isUniqueViolationOn } from '../utils/uniqueViolation.js';
import {
  JOURNAL_LIST_MAX_LIMIT,
  isDayString,
  journalLast30Days,
  journalStreakDays,
  journalWeekRange,
  journalWordCount,
  type CreateJournalEntryRequest,
  type JournalEntriesQuery,
  type JournalEntryResponse,
  type JournalPhotoInput,
  type JournalPhotoResponse,
  type JournalStatsResponse,
  type UpdateJournalEntryRequest,
} from '@workspace/shared';

const CLIENT_ID_INDEX = 'idx_journal_entries_user_client_id';

type DbClient = Awaited<ReturnType<typeof getClient>>;

const JOURNAL_ENTRY_COLUMNS = `id, user_id, entry_date::text AS entry_date,
  to_char(entry_time, 'HH24:MI') AS entry_time, category, title, entry_text,
  tags, is_draft, created_at, updated_at, client_id,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor`;

const JOURNAL_PHOTO_COLUMNS = 'id, width, height, caption, created_at';

interface JournalEntryRow {
  id: string;
  user_id?: string;
  entry_date: string | Date;
  entry_time: string;
  category: string;
  title: string | null;
  entry_text: string | null;
  tags: string[] | null;
  is_draft: boolean | null;
  created_at: string | Date;
  created_at_cursor?: string;
  updated_at: string | Date;
  client_id?: string | null;
}

interface JournalPhotoRow {
  id: string;
  user_id?: string;
  journal_entry_id?: string | null;
  file_path?: string;
  width: number | null;
  height: number | null;
  caption: string | null;
  created_at: string | Date;
}

function toIsoString(value: string | Date): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toDayString(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function toTimeString(value: string): string {
  return String(value).slice(0, 5);
}

function mapPhotoRow(row: JournalPhotoRow): JournalPhotoResponse {
  return {
    id: row.id,
    width: row.width === null ? null : Number(row.width),
    height: row.height === null ? null : Number(row.height),
    caption: row.caption,
    created_at: toIsoString(row.created_at),
  };
}

function mapRow(
  row: JournalEntryRow,
  photos: JournalPhotoResponse[] = []
): JournalEntryResponse {
  return {
    id: row.id,
    entry_date: toDayString(row.entry_date),
    entry_time: toTimeString(row.entry_time),
    category: row.category,
    title: row.title ?? '',
    entry_text: row.entry_text ?? '',
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    is_draft: Boolean(row.is_draft),
    photos,
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
    client_id: row.client_id ?? null,
  };
}

/** Escapes LIKE wildcards for use with `ESCAPE '!'`. */
export function escapeLikePattern(value: string): string {
  return value.replace(/!/g, '!!').replace(/%/g, '!%').replace(/_/g, '!_');
}

interface JournalCursor {
  entry_date: string;
  entry_time: string;
  created_at: string;
  id: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})$/;
const CURSOR_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function isValidCursorTimestamp(value: string): boolean {
  if (!CURSOR_TIMESTAMP_REGEX.test(value) || !isDayString(value.slice(0, 10))) {
    return false;
  }
  return Number.isFinite(Date.parse(value.replace(' ', 'T')));
}

function encodeCursor(row: JournalEntryRow): string {
  const cursor: JournalCursor = {
    entry_date: toDayString(row.entry_date),
    entry_time: toTimeString(row.entry_time),
    created_at: row.created_at_cursor ?? toIsoString(row.created_at),
    id: row.id,
  };
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): JournalCursor {
  try {
    const decoded = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8')
    ) as Partial<JournalCursor> | null;
    const { entry_date, entry_time, created_at, id } = decoded ?? {};
    if (
      typeof entry_date !== 'string' ||
      typeof entry_time !== 'string' ||
      typeof created_at !== 'string' ||
      typeof id !== 'string' ||
      !isDayString(entry_date) ||
      !CURSOR_TIME_REGEX.test(entry_time) ||
      !isValidCursorTimestamp(created_at) ||
      !UUID_REGEX.test(id)
    ) {
      throw new Error('shape');
    }
    return { entry_date, entry_time, created_at, id };
  } catch {
    throw Object.assign(new Error('Invalid pagination cursor.'), {
      status: 400,
    });
  }
}

async function loadPhotosForEntries(
  client: DbClient,
  entryIds: string[]
): Promise<Map<string, JournalPhotoResponse[]>> {
  const photosByEntry = new Map<string, JournalPhotoResponse[]>();
  if (entryIds.length === 0) return photosByEntry;
  const result = await client.query(
    `SELECT id, journal_entry_id, ${JOURNAL_PHOTO_COLUMNS}
       FROM journal_entry_photos
      WHERE journal_entry_id = ANY($1::uuid[])
      ORDER BY created_at ASC, id ASC`,
    [entryIds]
  );
  for (const row of result.rows as (JournalPhotoRow & {
    journal_entry_id: string;
  })[]) {
    const list = photosByEntry.get(row.journal_entry_id) ?? [];
    list.push(mapPhotoRow(row));
    photosByEntry.set(row.journal_entry_id, list);
  }
  return photosByEntry;
}

async function listJournalEntries(
  userId: string,
  authenticatedUserId: string | undefined,
  filters: JournalEntriesQuery
): Promise<{ entries: JournalEntryResponse[]; nextCursor: string | null }> {
  const cursor = filters.cursor ? decodeCursor(filters.cursor) : null;
  const client = await getClient(userId, authenticatedUserId);
  try {
    const conditions: string[] = ['user_id = $1'];
    const params: unknown[] = [userId];
    if (filters.startDate) {
      params.push(filters.startDate);
      conditions.push(`entry_date >= $${params.length}::date`);
    }
    if (filters.endDate) {
      params.push(filters.endDate);
      conditions.push(`entry_date <= $${params.length}::date`);
    }
    if (filters.category) {
      params.push(filters.category);
      conditions.push(`category = $${params.length}`);
    }
    if (filters.tag) {
      params.push(filters.tag);
      conditions.push(`$${params.length} = ANY(tags)`);
    }
    const status = filters.status ?? 'published';
    if (status === 'published') conditions.push('is_draft = FALSE');
    if (status === 'drafts') conditions.push('is_draft = TRUE');
    const search = filters.search?.trim();
    if (search) {
      params.push(`%${escapeLikePattern(search)}%`);
      const searchParam = `$${params.length}`;
      conditions.push(
        `(title ILIKE ${searchParam} ESCAPE '!' OR entry_text ILIKE ${searchParam} ESCAPE '!' OR EXISTS (SELECT 1 FROM unnest(tags) AS journal_tag WHERE journal_tag ILIKE ${searchParam} ESCAPE '!'))`
      );
    }
    if (cursor) {
      const dateParam = `$${params.length + 1}::date`;
      const timeParam = `$${params.length + 2}::time`;
      const createdParam = `$${params.length + 3}::timestamptz`;
      const idParam = `$${params.length + 4}::uuid`;
      params.push(
        cursor.entry_date,
        cursor.entry_time,
        cursor.created_at,
        cursor.id
      );
      conditions.push(
        `(entry_date, entry_time, created_at, id) < (${dateParam}, ${timeParam}, ${createdParam}, ${idParam})`
      );
    }
    const limit = filters.limit ?? JOURNAL_LIST_MAX_LIMIT;
    params.push(limit + 1);
    const result = await client.query(
      `SELECT ${JOURNAL_ENTRY_COLUMNS}
         FROM journal_entries
        WHERE ${conditions.join(' AND ')}
        ORDER BY entry_date DESC, entry_time DESC, created_at DESC, id DESC
        LIMIT $${params.length}`,
      params
    );
    const rows = result.rows as JournalEntryRow[];
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const photosByEntry = await loadPhotosForEntries(
      client,
      pageRows.map((row) => row.id)
    );
    return {
      entries: pageRows.map((row) =>
        mapRow(row, photosByEntry.get(row.id) ?? [])
      ),
      nextCursor:
        hasMore && pageRows.length > 0
          ? encodeCursor(pageRows[pageRows.length - 1]!)
          : null,
    };
  } finally {
    client.release();
  }
}

async function getJournalEntryById(
  userId: string,
  authenticatedUserId: string | undefined,
  id: string
): Promise<JournalEntryResponse | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT ${JOURNAL_ENTRY_COLUMNS}
         FROM journal_entries
        WHERE id = $1 AND user_id = $2`,
      [id, userId]
    );
    const row = result.rows[0] as JournalEntryRow | undefined;
    if (!row) return null;
    const photos = await loadPhotosForEntries(client, [row.id]);
    return mapRow(row, photos.get(row.id) ?? []);
  } finally {
    client.release();
  }
}

/** The note an earlier request with the same client id created, if any. */
async function findJournalEntryByClientId(
  userId: string,
  authenticatedUserId: string | undefined,
  clientId: string,
  held?: DbClient
): Promise<JournalEntryResponse | null> {
  const client = held ?? (await getClient(userId, authenticatedUserId));
  try {
    const result = await client.query(
      `SELECT ${JOURNAL_ENTRY_COLUMNS}
         FROM journal_entries
        WHERE user_id = $1 AND client_id = $2`,
      [userId, clientId]
    );
    const row = result.rows[0] as JournalEntryRow | undefined;
    if (!row) return null;
    const photos = await loadPhotosForEntries(client, [row.id]);
    return mapRow(row, photos.get(row.id) ?? []);
  } finally {
    if (!held) client.release();
  }
}

/**
 * Attaches the listed pictures to an entry, drops pictures no longer listed,
 * and returns the entry's current pictures plus the file paths to remove.
 */
async function syncEntryPhotos(
  client: DbClient,
  userId: string,
  entryId: string,
  photos: JournalPhotoInput[]
): Promise<{ photos: JournalPhotoResponse[]; removedFilePaths: string[] }> {
  const wantedIds = photos.map((photo) => photo.id);
  const existing = await client.query(
    `SELECT id, file_path FROM journal_entry_photos
      WHERE journal_entry_id = $1 AND user_id = $2`,
    [entryId, userId]
  );
  const removedRows = (
    existing.rows as { id: string; file_path: string }[]
  ).filter((row) => !wantedIds.includes(row.id));

  if (removedRows.length > 0) {
    await client.query(
      `DELETE FROM journal_entry_photos
        WHERE user_id = $1 AND id = ANY($2::uuid[])`,
      [userId, removedRows.map((row) => row.id)]
    );
  }

  if (photos.length > 0) {
    const updated = await client.query(
      `UPDATE journal_entry_photos p
          SET journal_entry_id = $1,
              width = COALESCE(u.width, p.width),
              height = COALESCE(u.height, p.height),
              updated_at = NOW()
         FROM unnest($3::uuid[], $4::integer[], $5::integer[]) AS u(id, width, height)
        WHERE p.id = u.id
          AND p.user_id = $2
          AND (p.journal_entry_id IS NULL OR p.journal_entry_id = $1)
        RETURNING p.id`,
      [
        entryId,
        userId,
        wantedIds,
        photos.map((photo) => photo.width ?? null),
        photos.map((photo) => photo.height ?? null),
      ]
    );
    if (updated.rows.length !== photos.length) {
      throw Object.assign(new Error('One or more pictures were not found.'), {
        status: 400,
      });
    }
  }

  const current = await client.query(
    `SELECT ${JOURNAL_PHOTO_COLUMNS}
       FROM journal_entry_photos
      WHERE journal_entry_id = $1 AND user_id = $2
      ORDER BY created_at ASC, id ASC`,
    [entryId, userId]
  );
  return {
    photos: (current.rows as JournalPhotoRow[]).map(mapPhotoRow),
    removedFilePaths: removedRows.map((row) => row.file_path),
  };
}

async function createJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  input: CreateJournalEntryRequest
): Promise<JournalEntryResponse> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    await lockSampleDataAccount(client, userId);
    const result = await client.query(
      `INSERT INTO journal_entries
         (user_id, entry_date, entry_time, category, title, entry_text, tags, is_draft, client_id)
       VALUES ($1, $2::date, $3::time, $4, $5, $6, $7::text[], $8, $9)
       RETURNING ${JOURNAL_ENTRY_COLUMNS}`,
      [
        userId,
        input.entry_date,
        input.entry_time,
        input.category,
        input.title,
        input.entry_text,
        input.tags,
        input.is_draft,
        input.client_id ?? null,
      ]
    );
    const entry = mapRow(result.rows[0] as JournalEntryRow);
    const { photos } = await syncEntryPhotos(
      client,
      userId,
      entry.id,
      input.photos
    );
    await client.query('COMMIT');
    return { ...entry, photos };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (input.client_id && isUniqueViolationOn(error, CLIENT_ID_INDEX)) {
      const winner = await findJournalEntryByClientId(
        userId,
        authenticatedUserId,
        input.client_id,
        client
      );
      if (winner) return winner;
    }
    throw error;
  } finally {
    client.release();
  }
}

async function updateJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  id: string,
  patch: UpdateJournalEntryRequest
): Promise<{
  entry: JournalEntryResponse | null;
  removedFilePaths: string[];
}> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    await lockSampleDataAccount(client, userId);
    const assignments: string[] = [];
    const params: unknown[] = [id, userId];
    if (patch.entry_date !== undefined) {
      params.push(patch.entry_date);
      assignments.push(`entry_date = $${params.length}::date`);
    }
    if (patch.entry_time !== undefined) {
      params.push(patch.entry_time);
      assignments.push(`entry_time = $${params.length}::time`);
    }
    if (patch.category !== undefined) {
      params.push(patch.category);
      assignments.push(`category = $${params.length}`);
    }
    if (patch.title !== undefined) {
      params.push(patch.title);
      assignments.push(`title = $${params.length}`);
    }
    if (patch.entry_text !== undefined) {
      params.push(patch.entry_text);
      assignments.push(`entry_text = $${params.length}`);
    }
    if (patch.tags !== undefined) {
      params.push(patch.tags);
      assignments.push(`tags = $${params.length}::text[]`);
    }
    if (patch.is_draft !== undefined) {
      params.push(patch.is_draft);
      assignments.push(`is_draft = $${params.length}`);
    }
    assignments.push('updated_at = NOW()');
    const result = await client.query(
      `UPDATE journal_entries
          SET ${assignments.join(', ')}
        WHERE id = $1 AND user_id = $2
        RETURNING ${JOURNAL_ENTRY_COLUMNS}`,
      params
    );
    const row = result.rows[0] as JournalEntryRow | undefined;
    if (!row) {
      await client.query('ROLLBACK');
      return { entry: null, removedFilePaths: [] };
    }
    let photos: JournalPhotoResponse[];
    let removedFilePaths: string[] = [];
    if (patch.photos !== undefined) {
      const synced = await syncEntryPhotos(
        client,
        userId,
        row.id,
        patch.photos
      );
      photos = synced.photos;
      removedFilePaths = synced.removedFilePaths;
    } else {
      const current = await loadPhotosForEntries(client, [row.id]);
      photos = current.get(row.id) ?? [];
    }
    await client.query('COMMIT');
    return {
      entry: mapRow(row, photos),
      removedFilePaths,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function deleteJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  id: string
): Promise<{ deleted: boolean; filePaths: string[] }> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    await lockSampleDataAccount(client, userId);
    const photos = await client.query(
      `SELECT file_path FROM journal_entry_photos
        WHERE journal_entry_id = $1 AND user_id = $2`,
      [id, userId]
    );
    const result = await client.query(
      `DELETE FROM journal_entries
        WHERE id = $1 AND user_id = $2
        RETURNING id`,
      [id, userId]
    );
    await client.query('COMMIT');
    return {
      deleted: (result.rowCount ?? 0) > 0,
      filePaths: (photos.rows as { file_path: string }[]).map(
        (row) => row.file_path
      ),
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function createJournalPhoto(
  userId: string,
  authenticatedUserId: string | undefined,
  filePath: string,
  width: number | null,
  height: number | null,
  caption: string | null
): Promise<JournalPhotoResponse> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    await lockSampleDataAccount(client, userId);
    const result = await client.query(
      `INSERT INTO journal_entry_photos
         (user_id, file_path, width, height, caption)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${JOURNAL_PHOTO_COLUMNS}`,
      [userId, filePath, width, height, caption]
    );
    await client.query('COMMIT');
    return mapPhotoRow(result.rows[0] as JournalPhotoRow);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function getJournalPhoto(
  userId: string,
  authenticatedUserId: string | undefined,
  photoId: string
): Promise<{ user_id: string; file_path: string } | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      'SELECT user_id, file_path FROM journal_entry_photos WHERE id = $1',
      [photoId]
    );
    const row = result.rows[0] as
      { user_id: string; file_path: string } | undefined;
    return row ?? null;
  } finally {
    client.release();
  }
}

async function deleteJournalPhoto(
  userId: string,
  authenticatedUserId: string | undefined,
  photoId: string
): Promise<string | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    await lockSampleDataAccount(client, userId);
    const result = await client.query(
      `DELETE FROM journal_entry_photos
        WHERE id = $1 AND user_id = $2
        RETURNING file_path`,
      [photoId, userId]
    );
    await client.query('COMMIT');
    return (
      (result.rows[0] as { file_path: string } | undefined)?.file_path ?? null
    );
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function getJournalPrompts(userId: string): Promise<string[] | null> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'SELECT journal_prompts FROM journal_user_settings WHERE user_id = $1',
      [userId]
    );
    const row = result.rows[0] as
      { journal_prompts?: string[] | null } | undefined;
    return row?.journal_prompts ?? null;
  } finally {
    client.release();
  }
}

/** Owner-only write; someone acting for the owner never reaches this path. */
async function setJournalPrompts(
  userId: string,
  prompts: string[] | null
): Promise<string[] | null> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `INSERT INTO journal_user_settings (user_id, journal_prompts)
       VALUES ($1, $2::text[])
       ON CONFLICT (user_id) DO UPDATE SET
         journal_prompts = EXCLUDED.journal_prompts,
         updated_at = now()
       RETURNING journal_prompts`,
      [userId, prompts]
    );
    const row = result.rows[0] as
      { journal_prompts?: string[] | null } | undefined;
    return row?.journal_prompts ?? null;
  } finally {
    client.release();
  }
}

async function getJournalStats(
  userId: string,
  authenticatedUserId: string | undefined,
  today: string
): Promise<JournalStatsResponse> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const entryResult = await client.query(
      `SELECT entry_date::text AS entry_date, category, entry_text, tags, is_draft
         FROM journal_entries
        WHERE user_id = $1`,
      [userId]
    );
    const photoResult = await client.query(
      `SELECT COUNT(*)::int AS count
         FROM journal_entry_photos p
         JOIN journal_entries e ON e.id = p.journal_entry_id
        WHERE p.user_id = $1 AND e.is_draft = FALSE`,
      [userId]
    );
    const rows = entryResult.rows as {
      entry_date: string;
      category: string;
      entry_text: string;
      tags: string[] | null;
      is_draft: boolean;
    }[];
    const published = rows.filter((row) => !row.is_draft);
    const draftCount = rows.length - published.length;
    const week = journalWeekRange(today);
    const categoryCounts = new Map<string, number>();
    const tagCounts = new Map<string, number>();
    let wordsWritten = 0;
    let weekEntries = 0;
    const savedDays = new Set<string>();

    for (const row of published) {
      savedDays.add(row.entry_date);
      wordsWritten += journalWordCount(row.entry_text ?? '');
      categoryCounts.set(
        row.category,
        (categoryCounts.get(row.category) ?? 0) + 1
      );
      for (const tag of row.tags ?? []) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
      if (row.entry_date >= week.start && row.entry_date <= today) {
        weekEntries += 1;
      }
    }

    const last30Days = journalLast30Days(today).map((date) => ({
      date,
      count: 0,
    }));
    const byDay = new Map(last30Days.map((day) => [day.date, day]));
    for (const row of published) {
      const day = byDay.get(row.entry_date);
      if (day) day.count += 1;
    }

    return {
      totalEntries: published.length,
      draftCount,
      weekEntries,
      streakDays: journalStreakDays(savedDays, today),
      wordsWritten,
      photoCount: Number(
        (photoResult.rows[0] as { count?: number } | undefined)?.count ?? 0
      ),
      categories: [...categoryCounts.entries()]
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count),
      tags: [...tagCounts.entries()]
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
      last30Days,
    };
  } finally {
    client.release();
  }
}

export default {
  findJournalEntryByClientId,
  listJournalEntries,
  getJournalEntryById,
  createJournalEntry,
  updateJournalEntry,
  deleteJournalEntry,
  createJournalPhoto,
  getJournalPhoto,
  deleteJournalPhoto,
  getJournalPrompts,
  setJournalPrompts,
  getJournalStats,
};

export {
  listJournalEntries,
  getJournalEntryById,
  createJournalEntry,
  updateJournalEntry,
  deleteJournalEntry,
  createJournalPhoto,
  getJournalPhoto,
  deleteJournalPhoto,
  getJournalPrompts,
  setJournalPrompts,
  getJournalStats,
};
