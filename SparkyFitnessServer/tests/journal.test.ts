import { vi, beforeEach, afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import fs from 'fs';
import type { PoolClient } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import { getClient } from '../db/poolManager.js';
import journalRoutes from '../routes/v2/journalRoutes.js';
import journalService, {
  createJournalEntry,
  deleteJournalEntry,
  deleteJournalPhoto,
  getJournalEntries,
  getJournalPhotoFile,
  getJournalPrompts,
  getJournalStats,
  updateJournalEntry,
  updateJournalPrompts,
  uploadJournalPhoto,
} from '../services/journalService.js';
import errorHandler from '../middleware/errorHandler.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../utils/uploadsPath.js', () => ({
  resolveUploadPath: vi.fn((relative: string) => `/tmp/uploads/${relative}`),
  resolveUploadPathWithinRoot: vi.fn((stored: string) =>
    stored.startsWith('uploads/') ? `/tmp/${stored}` : null
  ),
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'test-user-id';
    req.authenticatedUserId = 'test-user-id';
    next();
  },
}));

vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    const target = req.header('x-target-user');
    if (target) req.userId = target;
    next();
  },
}));

const app = express();
app.use(express.json());
app.use('/api/v2/journal', journalRoutes);
app.use(errorHandler);

const ENTRY_ID = uuidv4();
const PHOTO_ID = uuidv4();
const CREATED = '2026-12-15T08:30:00.000Z';
const UPDATED = '2026-12-15T09:00:00.000Z';

function entryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ENTRY_ID,
    user_id: 'test-user-id',
    entry_date: '2026-12-15',
    entry_time: '08:30',
    category: 'general',
    title: 'Morning note',
    entry_text: 'Felt strong today',
    tags: ['Calm'],
    is_draft: false,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

function photoRow(overrides: Record<string, unknown> = {}) {
  return {
    id: PHOTO_ID,
    user_id: 'test-user-id',
    journal_entry_id: null,
    file_path: `uploads/journal/user-1/${PHOTO_ID}.png`,
    width: 400,
    height: 300,
    caption: null,
    created_at: CREATED,
    ...overrides,
  };
}

const query = vi.fn();
const release = vi.fn();
let listEntryRows: Record<string, unknown>[] = [];
let entryPhotoRows: Record<string, unknown>[] = [];
let existingPhotoRows: Record<string, unknown>[] = [];
let updatedPhotoIds: string[] = [PHOTO_ID];
let updateEntryRows: Record<string, unknown>[] = [];
let deletePhotoFileRows: Record<string, unknown>[] = [];
let deleteEntryRows: Record<string, unknown>[] = [];
let statsEntryRows: Record<string, unknown>[] = [];
let statsPhotoCount = 0;
let promptRows: Record<string, unknown>[] = [];
let photoByIdRow: Record<string, unknown> | undefined;
let photoDeleteRow: Record<string, unknown> | undefined;
let insertEntryError: unknown = null;
let insertPhotoError: unknown = null;

function installQueryHandler() {
  query.mockImplementation(async (sql: string) => {
    const text = String(sql);
    if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (text.includes('pg_advisory_xact_lock')) {
      return { rows: [], rowCount: 0 };
    }
    if (text.includes('INSERT INTO journal_entries')) {
      if (insertEntryError) throw insertEntryError;
      const p = (query.mock.calls.at(-1)?.[1] ?? []) as unknown[];
      return {
        rows: [
          entryRow({
            entry_date: p[1],
            entry_time: p[2],
            category: p[3],
            title: p[4],
            entry_text: p[5],
            tags: p[6],
            is_draft: p[7],
          }),
        ],
        rowCount: 1,
      };
    }
    if (text.includes('INSERT INTO journal_entry_photos')) {
      if (insertPhotoError) throw insertPhotoError;
      return { rows: [photoRow()], rowCount: 1 };
    }
    if (text.includes('UPDATE journal_entry_photos p')) {
      return {
        rows: updatedPhotoIds.map((id) => ({ id })),
        rowCount: updatedPhotoIds.length,
      };
    }
    if (text.includes('SELECT id, file_path FROM journal_entry_photos')) {
      return { rows: existingPhotoRows, rowCount: existingPhotoRows.length };
    }
    if (text.includes('SELECT file_path FROM journal_entry_photos')) {
      return {
        rows: deletePhotoFileRows,
        rowCount: deletePhotoFileRows.length,
      };
    }
    if (text.includes('DELETE FROM journal_entry_photos')) {
      return {
        rows: photoDeleteRow ? [photoDeleteRow] : [],
        rowCount: photoDeleteRow ? 1 : 0,
      };
    }
    if (text.includes('SELECT journal_prompts FROM journal_user_settings')) {
      return { rows: promptRows, rowCount: promptRows.length };
    }
    if (
      text.includes(
        'INSERT INTO journal_user_settings (user_id, journal_prompts)'
      )
    ) {
      const p = (query.mock.calls.at(-1)?.[1] ?? []) as unknown[];
      return {
        rows: [{ journal_prompts: p[1] ?? null }],
        rowCount: 1,
      };
    }
    if (text.includes('SELECT COUNT(*)::int AS count')) {
      return { rows: [{ count: statsPhotoCount }], rowCount: 1 };
    }
    if (text.includes('SELECT entry_date::text AS entry_date, category')) {
      return { rows: statsEntryRows, rowCount: statsEntryRows.length };
    }
    if (text.includes('SELECT user_id, file_path FROM journal_entry_photos')) {
      return {
        rows: photoByIdRow ? [photoByIdRow] : [],
        rowCount: photoByIdRow ? 1 : 0,
      };
    }
    if (text.includes('UPDATE journal_entries')) {
      return { rows: updateEntryRows, rowCount: updateEntryRows.length };
    }
    if (text.includes('DELETE FROM journal_entries')) {
      return { rows: deleteEntryRows, rowCount: deleteEntryRows.length };
    }
    if (text.includes('FROM journal_entry_photos')) {
      return { rows: entryPhotoRows, rowCount: entryPhotoRows.length };
    }
    if (text.includes('FROM journal_entries')) {
      return { rows: listEntryRows, rowCount: listEntryRows.length };
    }
    throw new Error(`Unexpected SQL in journal test: ${text}`);
  });
}

const sqlCalls = () => query.mock.calls.map((call) => String(call[0]));

beforeEach(() => {
  vi.clearAllMocks();
  query.mockReset();
  release.mockReset();
  vi.mocked(getClient).mockResolvedValue({
    query,
    release,
  } as unknown as PoolClient);
  vi.spyOn(fs.promises, 'mkdir').mockResolvedValue(undefined);
  vi.spyOn(fs.promises, 'writeFile').mockResolvedValue(undefined);
  vi.spyOn(fs.promises, 'unlink').mockResolvedValue(undefined);
  vi.spyOn(fs.promises, 'access').mockResolvedValue(undefined);
  listEntryRows = [];
  entryPhotoRows = [];
  existingPhotoRows = [];
  updatedPhotoIds = [PHOTO_ID];
  updateEntryRows = [];
  deletePhotoFileRows = [];
  deleteEntryRows = [];
  statsEntryRows = [];
  statsPhotoCount = 0;
  promptRows = [];
  photoByIdRow = undefined;
  photoDeleteRow = undefined;
  insertEntryError = null;
  insertPhotoError = null;
  installQueryHandler();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('journal repository and service', () => {
  it('serializes journal photo uploads with sample-data cleanup', async () => {
    await uploadJournalPhoto(
      'user-1',
      'user-1',
      'png',
      Buffer.from('photo'),
      1,
      1,
      null
    );
    const lockCall = query.mock.calls.find(([sql]) =>
      String(sql).includes('pg_advisory_xact_lock')
    );
    expect(lockCall?.[0]).toBe('SELECT pg_advisory_xact_lock(hashtext($1))');
    expect(lockCall?.[1]).toEqual(['sparkyfitness:sample:user-1']);
    expect(sqlCalls()).toContain('BEGIN');
    expect(sqlCalls()).toContain('COMMIT');
  });

  it('creates an entry with all fields and maps the row to the API shape', async () => {
    const entry = await createJournalEntry('user-1', 'auth-1', {
      entry_date: '2026-12-15',
      entry_time: '08:30',
      category: 'general',
      title: 'Morning note',
      entry_text: 'Felt strong today',
      tags: ['Calm'],
      is_draft: true,
      photos: [],
    });
    expect(entry).toEqual({
      id: ENTRY_ID,
      client_id: null,
      entry_date: '2026-12-15',
      entry_time: '08:30',
      category: 'general',
      title: 'Morning note',
      entry_text: 'Felt strong today',
      tags: ['Calm'],
      is_draft: true,
      photos: [],
      created_at: CREATED,
      updated_at: CREATED,
    });
    const insert = query.mock.calls.find((call) =>
      String(call[0]).includes('INSERT INTO journal_entries')
    );
    expect(insert?.[1]).toEqual([
      'user-1',
      '2026-12-15',
      '08:30',
      'general',
      'Morning note',
      'Felt strong today',
      ['Calm'],
      true,
      null,
    ]);
    expect(sqlCalls()).toContain('COMMIT');
    expect(vi.mocked(getClient)).toHaveBeenCalledWith('user-1', 'auth-1');
    expect(release).toHaveBeenCalled();
  });

  it('attaches uploaded pictures to a new entry and returns their saved sizes', async () => {
    existingPhotoRows = [];
    updatedPhotoIds = [PHOTO_ID];
    entryPhotoRows = [
      {
        id: PHOTO_ID,
        width: 400,
        height: 300,
        caption: null,
        created_at: CREATED,
      },
    ];
    const entry = await createJournalEntry('user-1', 'user-1', {
      entry_date: '2026-12-15',
      entry_time: '08:30',
      category: 'reflection',
      title: 'Morning note',
      entry_text: `![Picture](/api/v2/journal/photos/file/${PHOTO_ID})`,
      tags: [],
      is_draft: false,
      photos: [{ id: PHOTO_ID, width: 400, height: 300 }],
    });
    expect(entry.photos).toEqual([
      {
        id: PHOTO_ID,
        width: 400,
        height: 300,
        caption: null,
        created_at: CREATED,
      },
    ]);
    const attachSql = query.mock.calls
      .map((call) => String(call[0]))
      .find((sql) => sql.includes('UPDATE journal_entry_photos p'));
    expect(attachSql).toContain(
      'unnest($3::uuid[], $4::integer[], $5::integer[])'
    );
    expect(attachSql).toContain(
      '(p.journal_entry_id IS NULL OR p.journal_entry_id = $1)'
    );
  });

  it('stores a custom free-text entry type and groups it in stats', async () => {
    const entry = await createJournalEntry('user-1', 'user-1', {
      entry_date: '2026-12-15',
      entry_time: '10:00',
      category: 'Travel',
      title: 'Road trip',
      entry_text: 'Long drive today',
      tags: [],
      is_draft: false,
      photos: [],
    });
    expect(entry.category).toBe('Travel');
    const insert = query.mock.calls.find((call) =>
      String(call[0]).includes('INSERT INTO journal_entries')
    );
    expect(insert?.[1]?.[3]).toBe('Travel');

    statsEntryRows = [
      {
        entry_date: '2026-12-15',
        category: 'Travel',
        entry_text: 'Long drive today',
        tags: [],
        is_draft: false,
      },
    ];
    const stats = await getJournalStats('user-1', 'user-1', '2026-12-15');
    expect(stats.categories).toEqual([{ category: 'Travel', count: 1 }]);
  });

  it('rejects a picture that is missing or belongs to another entry', async () => {
    updatedPhotoIds = [];
    await expect(
      createJournalEntry('user-1', 'user-1', {
        entry_date: '2026-12-15',
        entry_time: '12:00',
        category: 'reflection',
        title: '',
        entry_text: 'Text',
        tags: [],
        is_draft: false,
        photos: [{ id: PHOTO_ID, width: null, height: null }],
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(sqlCalls()).toContain('ROLLBACK');
  });

  it('maps a database content check violation to a 400 error', async () => {
    insertEntryError = Object.assign(new Error('check violation'), {
      code: '23514',
    });
    await expect(
      createJournalEntry('user-1', 'user-1', {
        entry_date: '2026-12-15',
        entry_time: '12:00',
        category: 'reflection',
        title: 'Only title',
        entry_text: '',
        tags: [],
        is_draft: false,
        photos: [],
      })
    ).rejects.toMatchObject({
      status: 400,
      message: 'Add a title or some text.',
    });
    expect(sqlCalls()).toContain('ROLLBACK');
  });

  it('lists published entries by default with newest date and time first', async () => {
    listEntryRows = [entryRow()];
    const result = await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      category: 'fitness',
      tag: 'Calm',
      search: '50%_!',
    });
    expect(result.entries).toHaveLength(1);
    const [sql, params] = query.mock.calls[0]!;
    const text = String(sql);
    expect(text).toContain('entry_date >= $2::date');
    expect(text).toContain('entry_date <= $3::date');
    expect(text).toContain('category = $4');
    expect(text).toContain('$5 = ANY(tags)');
    expect(text).toContain("title ILIKE $6 ESCAPE '!'");
    expect(text).toContain("entry_text ILIKE $6 ESCAPE '!'");
    expect(text).toContain('unnest(tags) AS journal_tag');
    expect(text).toContain('is_draft = FALSE');
    expect(text).toContain(
      'ORDER BY entry_date DESC, entry_time DESC, created_at DESC, id DESC'
    );
    expect(text).toContain('LIMIT $7');
    expect(params).toEqual([
      'user-1',
      '2026-12-01',
      '2026-12-31',
      'fitness',
      'Calm',
      '%50!%!_!!%',
      201,
    ]);
    expect(result.nextCursor).toBeNull();
  });

  it('supports all and drafts status filters and a caller row limit', async () => {
    await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      status: 'all',
      limit: 50,
    });
    expect(String(query.mock.calls[0]?.[0])).not.toContain('is_draft =');
    expect(query.mock.calls[0]?.[1]).toEqual([
      'user-1',
      '2026-12-01',
      '2026-12-31',
      51,
    ]);
    await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      status: 'drafts',
    });
    expect(String(query.mock.calls[1]?.[0])).toContain('is_draft = TRUE');
  });

  it('returns a cursor that includes entry_time and pages past it', async () => {
    const secondId = uuidv4();
    listEntryRows = [
      entryRow(),
      entryRow({
        id: secondId,
        entry_date: '2026-12-14',
        entry_time: '21:15',
        created_at: '2026-12-14T18:00:00.000Z',
      }),
    ];
    const first = await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-15',
      limit: 1,
    });
    expect(first.entries).toHaveLength(1);
    const cursor = JSON.parse(
      Buffer.from(first.nextCursor!, 'base64url').toString('utf8')
    );
    expect(cursor).toMatchObject({
      entry_date: '2026-12-15',
      entry_time: '08:30',
      created_at: CREATED,
      id: ENTRY_ID,
    });

    listEntryRows = [];
    const second = await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-15',
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(second.entries).toEqual([]);
    expect(second.nextCursor).toBeNull();
    const cursorCall = query.mock.calls.find((call) =>
      String(call[0]).includes('(entry_date, entry_time, created_at, id) <')
    );
    const [, params] = cursorCall!;
    expect(params).toEqual([
      'user-1',
      '2026-12-01',
      '2026-12-15',
      '2026-12-15',
      '08:30',
      CREATED,
      ENTRY_ID,
      2,
    ]);
  });

  it('keeps microsecond precision in continuation cursors', async () => {
    const preciseCreatedAt = '2026-12-15T08:30:00.123456Z';
    listEntryRows = [
      entryRow({ created_at_cursor: preciseCreatedAt }),
      entryRow({ id: uuidv4(), entry_date: '2026-12-14' }),
    ];
    const first = await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-15',
      limit: 1,
    });
    const cursor = JSON.parse(
      Buffer.from(first.nextCursor!, 'base64url').toString('utf8')
    );
    expect(cursor.created_at).toBe(preciseCreatedAt);
    listEntryRows = [];
    await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-15',
      limit: 1,
      cursor: first.nextCursor!,
    });
    const cursorCall = query.mock.calls.find((call) =>
      String(call[0]).includes('(entry_date, entry_time, created_at, id) <')
    );
    expect(cursorCall?.[1]).toContain(preciseCreatedAt);
  });

  it('rejects malformed, legacy and time-invalid cursors before querying', async () => {
    const encode = (value: unknown) =>
      Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
    const cursors = [
      encode({ entry_date: 'bad', created_at: 'bad', id: 'bad' }),
      encode({
        entry_date: '2026-02-30',
        entry_time: '08:30',
        created_at: CREATED,
        id: ENTRY_ID,
      }),
      encode({ entry_date: '2026-12-15', created_at: CREATED, id: ENTRY_ID }),
      encode({
        entry_date: '2026-12-15',
        entry_time: '25:00',
        created_at: CREATED,
        id: ENTRY_ID,
      }),
      encode({
        entry_date: '2026-12-15',
        entry_time: '08:30',
        created_at: 'bad',
        id: ENTRY_ID,
      }),
      encode({
        entry_date: '2026-12-15',
        entry_time: '08:30',
        created_at: CREATED,
        id: 'bad',
      }),
    ];
    for (const cursor of cursors) {
      const res = await request(app).get(
        `/api/v2/journal?startDate=2026-12-01&endDate=2026-12-15&cursor=${cursor}`
      );
      expect(res.statusCode).toBe(400);
    }
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects missing, reversed and overly wide date ranges', async () => {
    await expect(
      getJournalEntries('user-1', 'user-1', {})
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      getJournalEntries('user-1', 'user-1', {
        startDate: '2026-12-16',
        endDate: '2026-12-15',
      })
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      getJournalEntries('user-1', 'user-1', {
        startDate: '2022-01-01',
        endDate: '2026-12-31',
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(vi.mocked(getClient)).not.toHaveBeenCalled();
  });

  it('updates only supplied fields and maps the updated entry', async () => {
    updateEntryRows = [
      entryRow({
        entry_text: 'Edited',
        entry_time: '19:45',
        title: 'New title',
        tags: ['Calm', 'Evening'],
        updated_at: UPDATED,
      }),
    ];
    const updated = await updateJournalEntry('user-1', 'user-1', ENTRY_ID, {
      entry_time: '19:45',
      title: 'New title',
      entry_text: 'Edited',
      tags: ['Calm', 'Evening'],
    });
    expect(updated).toMatchObject({
      id: ENTRY_ID,
      entry_time: '19:45',
      title: 'New title',
      entry_text: 'Edited',
      tags: ['Calm', 'Evening'],
      updated_at: UPDATED,
      photos: [],
    });
    const updateCall = query.mock.calls.find((call) =>
      String(call[0]).includes('UPDATE journal_entries')
    );
    const sql = String(updateCall?.[0]);
    expect(sql).toContain('entry_time = $3::time');
    expect(sql).toContain('title = $4');
    expect(sql).toContain('entry_text = $5');
    expect(sql).toContain('tags = $6::text[]');
    expect(sql).not.toContain('category =');
    expect(updateCall?.[1]).toEqual([
      ENTRY_ID,
      'user-1',
      '19:45',
      'New title',
      'Edited',
      ['Calm', 'Evening'],
    ]);
    expect(sqlCalls()).toContain('COMMIT');
  });

  it('rejects blank updates and returns null for a missing entry', async () => {
    await expect(
      updateJournalEntry('user-1', 'user-1', ENTRY_ID, {
        title: '',
        entry_text: '',
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(query).not.toHaveBeenCalled();

    updateEntryRows = [];
    await expect(
      updateJournalEntry('user-1', 'user-1', ENTRY_ID, { entry_text: 'X' })
    ).resolves.toBeNull();
    expect(sqlCalls()).toContain('ROLLBACK');
  });

  it('removes dropped pictures on update and returns their file paths', async () => {
    const keptId = uuidv4();
    const droppedId = uuidv4();
    updateEntryRows = [entryRow()];
    existingPhotoRows = [
      { id: keptId, file_path: `uploads/journal/user-1/${keptId}.png` },
      { id: droppedId, file_path: `uploads/journal/user-1/${droppedId}.png` },
    ];
    updatedPhotoIds = [keptId];
    entryPhotoRows = [
      {
        id: keptId,
        width: 200,
        height: 100,
        caption: null,
        created_at: CREATED,
      },
    ];
    const updated = await updateJournalEntry('user-1', 'user-1', ENTRY_ID, {
      entry_text: `![Picture](/api/v2/journal/photos/file/${keptId})`,
      photos: [{ id: keptId, width: 200, height: 100 }],
    });
    expect(updated?.photos.map((photo) => photo.id)).toEqual([keptId]);
    const deleteCall = query.mock.calls.find((call) =>
      String(call[0]).includes('DELETE FROM journal_entry_photos')
    );
    expect(deleteCall?.[1]).toEqual(['user-1', [droppedId]]);
    expect(fs.promises.unlink).toHaveBeenCalledWith(
      `/tmp/uploads/journal/user-1/${droppedId}.png`
    );
  });

  it('deletes only the user entry and removes its picture files', async () => {
    deleteEntryRows = [{ id: ENTRY_ID }];
    deletePhotoFileRows = [
      { file_path: 'uploads/journal/user-1/a.png' },
      { file_path: 'uploads/journal/user-1/b.png' },
    ];
    await expect(
      deleteJournalEntry('user-1', 'user-1', ENTRY_ID)
    ).resolves.toBe(true);
    expect(fs.promises.unlink).toHaveBeenCalledTimes(2);
    const deleteCall = query.mock.calls.find((call) =>
      String(call[0]).includes('DELETE FROM journal_entries')
    );
    expect(deleteCall?.[1]).toEqual([ENTRY_ID, 'user-1']);

    deleteEntryRows = [];
    deletePhotoFileRows = [];
    await expect(
      deleteJournalEntry('user-1', 'user-1', ENTRY_ID)
    ).resolves.toBe(false);
  });

  it('computes totals, streak, week count, words, types, tags and last 30 days', async () => {
    statsEntryRows = [
      {
        entry_date: '2026-12-15',
        category: 'reflection',
        entry_text: 'Hello world',
        tags: ['Calm', 'Morning'],
        is_draft: false,
      },
      {
        entry_date: '2026-12-14',
        category: 'fitness',
        entry_text: '**Bold** text here',
        tags: ['Calm'],
        is_draft: false,
      },
      {
        entry_date: '2026-12-10',
        category: 'reflection',
        entry_text: 'Another day',
        tags: [],
        is_draft: false,
      },
      {
        entry_date: '2026-12-15',
        category: 'general',
        entry_text: 'Draft words are not counted',
        tags: ['Draft tag'],
        is_draft: true,
      },
    ];
    statsPhotoCount = 2;
    const stats = await getJournalStats('user-1', 'user-1', '2026-12-15');
    expect(stats).toMatchObject({
      totalEntries: 3,
      draftCount: 1,
      weekEntries: 2,
      streakDays: 2,
      wordsWritten: 7,
      photoCount: 2,
      categories: [
        { category: 'reflection', count: 2 },
        { category: 'fitness', count: 1 },
      ],
      tags: [
        { tag: 'Calm', count: 2 },
        { tag: 'Morning', count: 1 },
      ],
    });
    expect(stats.last30Days).toHaveLength(30);
    expect(stats.last30Days[0]?.date).toBe('2026-11-16');
    expect(stats.last30Days[29]).toEqual({ date: '2026-12-15', count: 1 });
  });

  it('reads and stores custom reflection prompts, with null for built-in defaults', async () => {
    await expect(getJournalPrompts('user-1', 'user-1')).resolves.toBeNull();
    promptRows = [{ journal_prompts: ['What went right?', 'One goal?'] }];
    await expect(getJournalPrompts('user-1', 'user-1')).resolves.toEqual([
      'What went right?',
      'One goal?',
    ]);
    await expect(getJournalPrompts('user-1', 'auth-1')).resolves.toBeNull();

    await expect(
      updateJournalPrompts('user-1', ['What went right?'])
    ).resolves.toEqual(['What went right?']);
    const upsert = query.mock.calls.find((call) =>
      String(call[0]).includes(
        'INSERT INTO journal_user_settings (user_id, journal_prompts)'
      )
    );
    expect(upsert?.[1]).toEqual(['user-1', ['What went right?']]);

    await expect(updateJournalPrompts('user-1', null)).resolves.toBeNull();
  });

  it('stores an uploaded picture under uploads/journal and removes it when the row insert fails', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const photo = await uploadJournalPhoto(
      'user-1',
      'user-1',
      'png',
      png,
      400,
      300,
      'Day one'
    );
    expect(photo.id).toBe(PHOTO_ID);
    const insert = query.mock.calls.find((call) =>
      String(call[0]).includes('INSERT INTO journal_entry_photos')
    );
    expect(String(insert?.[1][1])).toMatch(
      /^uploads\/journal\/user-1\/[0-9a-f-]+\.png$/
    );
    expect(insert?.[1]).toEqual([
      'user-1',
      expect.stringMatching(/^uploads\/journal\/user-1\//),
      400,
      300,
      'Day one',
    ]);
    expect(fs.promises.mkdir).toHaveBeenCalled();

    insertPhotoError = new Error('insert failed');
    await expect(
      uploadJournalPhoto('user-1', 'user-1', 'png', png, null, null, null)
    ).rejects.toThrow('insert failed');
    expect(fs.promises.unlink).toHaveBeenCalled();
  });

  it('serves a picture only to its owner', async () => {
    photoByIdRow = {
      user_id: 'owner-1',
      file_path: 'uploads/journal/owner-1/a.png',
    };
    await expect(
      getJournalPhotoFile('owner-1', PHOTO_ID, 'owner-1')
    ).resolves.toBe('/tmp/uploads/journal/owner-1/a.png');
    await expect(
      getJournalPhotoFile('viewer-1', PHOTO_ID, 'delegate-1')
    ).resolves.toBeNull();
    await expect(
      getJournalPhotoFile('viewer-1', PHOTO_ID, 'stranger-1')
    ).resolves.toBeNull();

    photoByIdRow = {
      user_id: 'owner-1',
      file_path: '../outside.png',
    };
    await expect(
      getJournalPhotoFile('owner-1', PHOTO_ID, 'owner-1')
    ).resolves.toBeNull();

    photoByIdRow = undefined;
    await expect(
      getJournalPhotoFile('owner-1', PHOTO_ID, 'owner-1')
    ).resolves.toBeNull();
  });

  it('deletes a picture row and its stored file only when owned', async () => {
    photoDeleteRow = { file_path: 'uploads/journal/user-1/a.png' };
    await expect(
      deleteJournalPhoto('user-1', 'user-1', PHOTO_ID)
    ).resolves.toBe(true);
    expect(fs.promises.unlink).toHaveBeenCalledWith(
      '/tmp/uploads/journal/user-1/a.png'
    );
    photoDeleteRow = undefined;
    await expect(
      deleteJournalPhoto('user-1', 'user-1', PHOTO_ID)
    ).resolves.toBe(false);
  });
});

describe('journal routes', () => {
  it('lists entries with filters and tolerates cache-busting params', async () => {
    listEntryRows = [entryRow()];
    const res = await request(app).get(
      '/api/v2/journal?startDate=2026-12-01&endDate=2026-12-31&category=general&status=published&search=strong&_=123'
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.entries).toEqual([
      {
        id: ENTRY_ID,
        client_id: null,
        entry_date: '2026-12-15',
        entry_time: '08:30',
        category: 'general',
        title: 'Morning note',
        entry_text: 'Felt strong today',
        tags: ['Calm'],
        is_draft: false,
        photos: [],
        created_at: CREATED,
        updated_at: CREATED,
      },
    ]);
  });

  it('rejects invalid query status, category and dates', async () => {
    expect(
      (
        await request(app).get(
          `/api/v2/journal?startDate=2026-12-01&endDate=2026-12-15&category=${'x'.repeat(41)}`
        )
      ).statusCode
    ).toBe(400);
    expect(
      (
        await request(app).get(
          '/api/v2/journal?startDate=2026-12-01&endDate=2026-12-15&status=unknown'
        )
      ).statusCode
    ).toBe(400);
    expect((await request(app).get('/api/v2/journal')).statusCode).toBe(400);
    expect(
      (
        await request(app).get(
          '/api/v2/journal?startDate=2026-12-16&endDate=2026-12-15'
        )
      ).statusCode
    ).toBe(400);
  });

  it('accepts a custom free-text entry type in create and list filters', async () => {
    const created = await request(app)
      .post('/api/v2/journal')
      .send({ entry_date: '2026-12-15', title: 'Trip', category: 'Travel' });
    expect(created.statusCode).toBe(201);
    expect(created.body.category).toBe('Travel');

    listEntryRows = [entryRow({ category: 'Travel' })];
    const listed = await request(app).get(
      '/api/v2/journal?startDate=2026-12-01&endDate=2026-12-31&category=Travel'
    );
    expect(listed.statusCode).toBe(200);
    expect(listed.body.entries[0].category).toBe('Travel');
    const listedParams = query.mock.calls
      .filter(([sql]) => String(sql).includes('FROM journal_entries'))
      .map((call) => call[1] as unknown[])
      .find((values) => Array.isArray(values) && values.includes('Travel'));
    expect(listedParams).toBeDefined();
  });

  it('reads and updates reflection prompts for the owner', async () => {
    promptRows = [{ journal_prompts: null }];
    const initial = await request(app).get('/api/v2/journal/prompts');
    expect(initial.statusCode).toBe(200);
    expect(initial.body).toEqual({ prompts: null });

    const saved = await request(app)
      .put('/api/v2/journal/prompts')
      .send({
        prompts: [
          ' What went right? ',
          'What went right?',
          'One goal for tomorrow?',
        ],
      });
    expect(saved.statusCode).toBe(200);
    expect(saved.body).toEqual({
      prompts: ['What went right?', 'One goal for tomorrow?'],
    });

    const reset = await request(app)
      .put('/api/v2/journal/prompts')
      .send({ prompts: null });
    expect(reset.statusCode).toBe(200);
    expect(reset.body).toEqual({ prompts: null });

    expect(
      (
        await request(app)
          .put('/api/v2/journal/prompts')
          .send({ prompts: [''] })
      ).statusCode
    ).toBe(400);
    expect(
      (
        await request(app)
          .put('/api/v2/journal/prompts')
          .send({
            prompts: Array.from({ length: 21 }, (_, i) => `Prompt ${i}`),
          })
      ).statusCode
    ).toBe(400);
    expect(
      (
        await request(app)
          .put('/api/v2/journal/prompts')
          .send({ prompts: ['x'.repeat(201)] })
      ).statusCode
    ).toBe(400);
  });

  it('refuses a delegated context on every journal route', async () => {
    promptRows = [{ journal_prompts: ['Owner prompt'] }];
    listEntryRows = [entryRow()];
    const readPrompts = await request(app)
      .get('/api/v2/journal/prompts')
      .set('x-target-user', 'owner-id');
    expect(readPrompts.statusCode).toBe(403);
    expect(readPrompts.body.error).toContain('own account');

    const writePrompts = await request(app)
      .put('/api/v2/journal/prompts')
      .set('x-target-user', 'owner-id')
      .send({ prompts: ['Nope'] });
    expect(writePrompts.statusCode).toBe(403);

    const list = await request(app)
      .get('/api/v2/journal?startDate=2026-12-01&endDate=2026-12-15')
      .set('x-target-user', 'owner-id');
    expect(list.statusCode).toBe(403);

    const create = await request(app)
      .post('/api/v2/journal')
      .set('x-target-user', 'owner-id')
      .send({ entry_date: '2026-12-15', title: 'Note' });
    expect(create.statusCode).toBe(403);

    const stats = await request(app)
      .get('/api/v2/journal/stats?today=2026-12-15')
      .set('x-target-user', 'owner-id');
    expect(stats.statusCode).toBe(403);

    const patch = await request(app)
      .patch(`/api/v2/journal/${ENTRY_ID}`)
      .set('x-target-user', 'owner-id')
      .send({ entry_text: 'Nope' });
    expect(patch.statusCode).toBe(403);

    const remove = await request(app)
      .delete(`/api/v2/journal/${ENTRY_ID}`)
      .set('x-target-user', 'owner-id');
    expect(remove.statusCode).toBe(403);

    const upload = await request(app)
      .post('/api/v2/journal/photos')
      .set('x-target-user', 'owner-id');
    expect(upload.statusCode).toBe(403);

    const photo = await request(app)
      .get(`/api/v2/journal/photos/file/${PHOTO_ID}`)
      .set('x-target-user', 'owner-id');
    expect(photo.statusCode).toBe(403);

    const deletePhoto = await request(app)
      .delete(`/api/v2/journal/photos/${PHOTO_ID}`)
      .set('x-target-user', 'owner-id');
    expect(deletePhoto.statusCode).toBe(403);

    expect(getClient).not.toHaveBeenCalled();
  });

  it('returns journal stats with cache-busting params', async () => {
    statsEntryRows = [
      {
        entry_date: '2026-12-15',
        category: 'reflection',
        entry_text: 'Hello',
        tags: [],
        is_draft: false,
      },
    ];
    const res = await request(app).get(
      '/api/v2/journal/stats?today=2026-12-15&_=1'
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      totalEntries: 1,
      draftCount: 0,
      weekEntries: 1,
      streakDays: 1,
      wordsWritten: 1,
      photoCount: 0,
    });
    expect((await request(app).get('/api/v2/journal/stats')).statusCode).toBe(
      400
    );
  });

  it('creates with default time, category and empty optional fields', async () => {
    const ok = await request(app)
      .post('/api/v2/journal')
      .send({ entry_date: '2026-12-15', title: 'Morning note' });
    expect(ok.statusCode).toBe(201);
    expect(ok.body.id).toBe(ENTRY_ID);
    const insert = query.mock.calls.find((call) =>
      String(call[0]).includes('INSERT INTO journal_entries')
    );
    expect(insert?.[1]).toEqual([
      'test-user-id',
      '2026-12-15',
      '12:00',
      'reflection',
      'Morning note',
      '',
      [],
      false,
      null,
    ]);

    const blank = await request(app)
      .post('/api/v2/journal')
      .send({ entry_date: '2026-12-15', entry_text: '   ' });
    expect(blank.statusCode).toBe(400);
    expect(
      (
        await request(app).post('/api/v2/journal').send({
          entry_date: '2026-12-15',
          entry_text: 'Note',
          unexpected: true,
        })
      ).statusCode
    ).toBe(400);
    expect(
      (
        await request(app).post('/api/v2/journal').send({
          entry_date: '2026-12-15',
          entry_text: 'Note',
          entry_time: '25:00',
        })
      ).statusCode
    ).toBe(400);
  });

  it('updates and deletes entries, returning 404 when missing', async () => {
    updateEntryRows = [
      entryRow({
        category: 'fitness',
        title: '5k run',
        entry_text: '5k run',
        is_draft: true,
      }),
    ];
    const patched = await request(app)
      .patch(`/api/v2/journal/${ENTRY_ID}`)
      .send({
        category: 'fitness',
        title: '5k run',
        entry_text: '5k run',
        is_draft: true,
      });
    expect(patched.statusCode).toBe(200);
    expect(patched.body).toMatchObject({
      category: 'fitness',
      is_draft: true,
    });

    updateEntryRows = [];
    const missingPatch = await request(app)
      .patch(`/api/v2/journal/${ENTRY_ID}`)
      .send({ entry_text: 'Nothing' });
    expect(missingPatch.statusCode).toBe(404);

    expect(
      (
        await request(app)
          .patch('/api/v2/journal/not-a-uuid')
          .send({ entry_text: 'Nothing' })
      ).statusCode
    ).toBe(400);
    expect(
      (await request(app).patch(`/api/v2/journal/${ENTRY_ID}`).send({}))
        .statusCode
    ).toBe(400);

    deleteEntryRows = [{ id: ENTRY_ID }];
    const deleted = await request(app).delete(`/api/v2/journal/${ENTRY_ID}`);
    expect(deleted.statusCode).toBe(200);
    expect(deleted.body.success).toBe(true);

    deleteEntryRows = [];
    expect(
      (await request(app).delete(`/api/v2/journal/${ENTRY_ID}`)).statusCode
    ).toBe(404);
  });

  describe('photos', () => {
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
    ]);

    it('POST /photos validates image bytes and passes dimensions and caption', async () => {
      const upload = vi
        .spyOn(journalService, 'uploadJournalPhoto')
        .mockResolvedValue({
          id: PHOTO_ID,
          width: 400,
          height: 300,
          caption: 'Day one',
          created_at: CREATED,
        });
      const res = await request(app)
        .post('/api/v2/journal/photos')
        .field('width', '400')
        .field('height', '300')
        .field('caption', ' Day one ')
        .attach('photo', png, {
          filename: 'day.png',
          contentType: 'image/png',
        });
      expect(res.statusCode).toBe(201);
      expect(res.body.id).toBe(PHOTO_ID);
      expect(upload).toHaveBeenCalledWith(
        'test-user-id',
        'test-user-id',
        'png',
        expect.any(Buffer),
        400,
        300,
        'Day one'
      );
    });

    it('POST /photos rejects missing files, non-images and bad dimensions', async () => {
      const upload = vi.spyOn(journalService, 'uploadJournalPhoto');
      expect(
        (await request(app).post('/api/v2/journal/photos')).statusCode
      ).toBe(400);
      expect(
        (
          await request(app)
            .post('/api/v2/journal/photos')
            .attach('photo', Buffer.from('<script>alert(1)</script>'), {
              filename: 'bad.png',
              contentType: 'image/png',
            })
        ).statusCode
      ).toBe(400);
      expect(
        (
          await request(app)
            .post('/api/v2/journal/photos')
            .field('width', '0')
            .attach('photo', png, {
              filename: 'day.png',
              contentType: 'image/png',
            })
        ).statusCode
      ).toBe(400);
      expect(upload).not.toHaveBeenCalled();
    });

    it('GET /photos/file/:id 404s when unavailable and rejects a bad id', async () => {
      vi.spyOn(journalService, 'getJournalPhotoFile').mockResolvedValue(null);
      expect(
        (await request(app).get(`/api/v2/journal/photos/file/${PHOTO_ID}`))
          .statusCode
      ).toBe(404);
      expect(
        (await request(app).get('/api/v2/journal/photos/file/not-a-uuid'))
          .statusCode
      ).toBe(400);
    });

    it('DELETE /photos/:id deletes and 404s when missing', async () => {
      vi.spyOn(journalService, 'deleteJournalPhoto')
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
      expect(
        (await request(app).delete(`/api/v2/journal/photos/${PHOTO_ID}`))
          .statusCode
      ).toBe(204);
      expect(
        (await request(app).delete(`/api/v2/journal/photos/${PHOTO_ID}`))
          .statusCode
      ).toBe(404);
      expect(
        (await request(app).delete('/api/v2/journal/photos/not-a-uuid'))
          .statusCode
      ).toBe(400);
    });
  });
});
