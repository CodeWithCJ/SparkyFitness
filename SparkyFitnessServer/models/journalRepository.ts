import { getClient } from '../db/poolManager.js';
import {
  JOURNAL_LIST_MAX_LIMIT,
  type CreateJournalEntryRequest,
  type JournalCategory,
  type JournalEntriesQuery,
  type JournalEntryResponse,
  type UpdateJournalEntryRequest,
} from '@workspace/shared';

const JOURNAL_ENTRY_COLUMNS = `id, user_id, entry_date::text AS entry_date, category, entry_text,
  created_at, updated_at`;

interface JournalEntryRow {
  id: string;
  user_id?: string;
  entry_date: string | Date;
  category: string;
  entry_text: string;
  created_at: string | Date;
  updated_at: string | Date;
}

function toIsoString(value: string | Date): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toDayString(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function mapRow(row: JournalEntryRow): JournalEntryResponse {
  return {
    id: row.id,
    entry_date: toDayString(row.entry_date),
    category: row.category as JournalCategory,
    entry_text: row.entry_text,
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  };
}

/** Escapes LIKE wildcards for use with `ESCAPE '!'`. */
export function escapeLikePattern(value: string): string {
  return value.replace(/!/g, '!!').replace(/%/g, '!%').replace(/_/g, '!_');
}

interface JournalCursor {
  entry_date: string;
  created_at: string;
  id: string;
}

function encodeCursor(row: JournalEntryRow): string {
  const cursor: JournalCursor = {
    entry_date: toDayString(row.entry_date),
    created_at: toIsoString(row.created_at),
    id: row.id,
  };
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): JournalCursor {
  try {
    const decoded = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8')
    ) as Partial<JournalCursor> | null;
    if (
      !decoded ||
      typeof decoded.entry_date !== 'string' ||
      typeof decoded.created_at !== 'string' ||
      typeof decoded.id !== 'string'
    ) {
      throw new Error('shape');
    }
    return {
      entry_date: decoded.entry_date,
      created_at: decoded.created_at,
      id: decoded.id,
    };
  } catch {
    throw Object.assign(new Error('Invalid pagination cursor.'), {
      status: 400,
    });
  }
}

async function listJournalEntries(
  userId: string,
  authenticatedUserId: string | undefined,
  filters: JournalEntriesQuery
): Promise<{ entries: JournalEntryResponse[]; nextCursor: string | null }> {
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
    const search = filters.search?.trim();
    if (search) {
      params.push(`%${escapeLikePattern(search)}%`);
      conditions.push(`entry_text ILIKE $${params.length} ESCAPE '!'`);
    }
    if (filters.cursor) {
      const cursor = decodeCursor(filters.cursor);
      const dateParam = `$${params.length + 1}::date`;
      const createdParam = `$${params.length + 2}::timestamptz`;
      const idParam = `$${params.length + 3}::uuid`;
      params.push(cursor.entry_date, cursor.created_at, cursor.id);
      conditions.push(
        `(entry_date, created_at, id) < (${dateParam}, ${createdParam}, ${idParam})`
      );
    }
    const limit = filters.limit ?? JOURNAL_LIST_MAX_LIMIT;
    params.push(limit + 1);
    const result = await client.query(
      `SELECT ${JOURNAL_ENTRY_COLUMNS}
         FROM journal_entries
        WHERE ${conditions.join(' AND ')}
        ORDER BY entry_date DESC, created_at DESC, id DESC
        LIMIT $${params.length}`,
      params
    );
    const rows = result.rows as JournalEntryRow[];
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    return {
      entries: pageRows.map(mapRow),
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
    return row ? mapRow(row) : null;
  } finally {
    client.release();
  }
}

async function createJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  input: CreateJournalEntryRequest
): Promise<JournalEntryResponse> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `INSERT INTO journal_entries (user_id, entry_date, category, entry_text)
       VALUES ($1, $2::date, $3, $4)
       RETURNING ${JOURNAL_ENTRY_COLUMNS}`,
      [userId, input.entry_date, input.category, input.entry_text]
    );
    return mapRow(result.rows[0] as JournalEntryRow);
  } finally {
    client.release();
  }
}

async function updateJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  id: string,
  patch: UpdateJournalEntryRequest
): Promise<JournalEntryResponse | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const assignments: string[] = [];
    const params: unknown[] = [id, userId];
    if (patch.entry_date !== undefined) {
      params.push(patch.entry_date);
      assignments.push(`entry_date = $${params.length}::date`);
    }
    if (patch.category !== undefined) {
      params.push(patch.category);
      assignments.push(`category = $${params.length}`);
    }
    if (patch.entry_text !== undefined) {
      params.push(patch.entry_text);
      assignments.push(`entry_text = $${params.length}`);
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
    return row ? mapRow(row) : null;
  } finally {
    client.release();
  }
}

async function deleteJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  id: string
): Promise<boolean> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `DELETE FROM journal_entries
        WHERE id = $1 AND user_id = $2
        RETURNING id`,
      [id, userId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

export default {
  listJournalEntries,
  getJournalEntryById,
  createJournalEntry,
  updateJournalEntry,
  deleteJournalEntry,
};

export {
  listJournalEntries,
  getJournalEntryById,
  createJournalEntry,
  updateJournalEntry,
  deleteJournalEntry,
};
