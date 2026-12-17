import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import type { PoolClient } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import { getClient } from '../db/poolManager.js';
import journalRoutes from '../routes/v2/journalRoutes.js';
import {
  createJournalEntry,
  deleteJournalEntry,
  getJournalEntries,
  updateJournalEntry,
} from '../services/journalService.js';
import errorHandler from '../middleware/errorHandler.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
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

const delegation = vi.hoisted(
  () => new Map<string, { diary: boolean; reports: boolean }>()
);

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

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: vi.fn(
    () =>
      (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
      ) => {
        if (req.userId === req.authenticatedUserId) return next();
        const grant = delegation.get(String(req.userId));
        const isWrite = req.method !== 'GET';
        if (
          !grant ||
          (isWrite ? !grant.diary : !grant.diary && !grant.reports)
        ) {
          return res.status(403).json({ error: 'Forbidden' });
        }
        next();
      }
  ),
}));

const app = express();
app.use(express.json());
app.use('/api/v2/journal', journalRoutes);
app.use(errorHandler);

const ENTRY_ID = uuidv4();
const CREATED = '2026-12-15T08:30:00.000Z';
const UPDATED = '2026-12-15T09:00:00.000Z';

function entryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ENTRY_ID,
    user_id: 'test-user-id',
    entry_date: '2026-12-15',
    category: 'general',
    entry_text: 'Felt strong today',
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

const query = vi.fn();
const release = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  delegation.clear();
  query.mockReset();
  release.mockReset();
  vi.mocked(getClient).mockResolvedValue({
    query,
    release,
  } as unknown as PoolClient);
});

describe('journal repository and service', () => {
  it('creates an entry and maps the row to the API shape', async () => {
    query.mockResolvedValueOnce({ rows: [entryRow()] });
    const entry = await createJournalEntry('user-1', 'auth-1', {
      entry_date: '2026-12-15',
      category: 'general',
      entry_text: 'Felt strong today',
    });
    expect(entry).toEqual({
      id: ENTRY_ID,
      entry_date: '2026-12-15',
      category: 'general',
      entry_text: 'Felt strong today',
      created_at: CREATED,
      updated_at: CREATED,
    });
    expect(query.mock.calls[0]?.[1]).toEqual([
      'user-1',
      '2026-12-15',
      'general',
      'Felt strong today',
    ]);
    expect(vi.mocked(getClient)).toHaveBeenCalledWith('user-1', 'auth-1');
    expect(release).toHaveBeenCalled();
  });

  it('filters, escapes search wildcards and orders newest first', async () => {
    query.mockResolvedValueOnce({ rows: [entryRow()] });
    const result = await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-15',
      category: 'diet',
      search: '50%_!',
    });
    expect(result.entries).toHaveLength(1);
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain('entry_date >= $2::date');
    expect(sql).toContain('entry_date <= $3::date');
    expect(sql).toContain('category = $4');
    expect(sql).toContain("entry_text ILIKE $5 ESCAPE '!'");
    expect(sql).toContain('ORDER BY entry_date DESC, created_at DESC, id DESC');
    expect(result.nextCursor).toBeNull();
    expect(query.mock.calls[0]?.[1]).toEqual([
      'user-1',
      '2026-12-01',
      '2026-12-15',
      'diet',
      '%50!%!_!!%',
      201,
    ]);
    expect(sql).toContain('LIMIT $6');
  });

  it('applies a caller-supplied row limit', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-15',
      limit: 50,
    });
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain('LIMIT $4');
    expect(query.mock.calls[0]?.[1]).toEqual([
      'user-1',
      '2026-12-01',
      '2026-12-15',
      51,
    ]);
  });

  it('returns a continuation cursor and pages past it with a keyset condition', async () => {
    const secondId = uuidv4();
    query.mockResolvedValueOnce({
      rows: [
        entryRow(),
        entryRow({
          id: secondId,
          entry_date: '2026-12-14',
          created_at: '2026-12-14T18:00:00.000Z',
        }),
      ],
    });
    const first = await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-15',
      limit: 1,
    });
    expect(first.entries).toHaveLength(1);
    expect(first.nextCursor).toEqual(expect.any(String));

    query.mockResolvedValueOnce({ rows: [] });
    const second = await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-15',
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(second.entries).toEqual([]);
    expect(second.nextCursor).toBeNull();
    const sql = String(query.mock.calls[1]?.[0]);
    expect(sql).toContain(
      '(entry_date, created_at, id) < ($4::date, $5::timestamptz, $6::uuid)'
    );
    expect(query.mock.calls[1]?.[1]).toEqual([
      'user-1',
      '2026-12-01',
      '2026-12-15',
      '2026-12-15',
      CREATED,
      ENTRY_ID,
      2,
    ]);
  });

  it('keeps microsecond precision in continuation cursors', async () => {
    const preciseCreatedAt = '2026-12-15T08:30:00.123456Z';
    query.mockResolvedValueOnce({
      rows: [
        entryRow({ created_at_cursor: preciseCreatedAt }),
        entryRow({ id: uuidv4(), entry_date: '2026-12-14' }),
      ],
    });
    const first = await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-15',
      limit: 1,
    });
    const cursor = JSON.parse(
      Buffer.from(first.nextCursor!, 'base64url').toString('utf8')
    );
    expect(cursor.created_at).toBe(preciseCreatedAt);

    query.mockResolvedValueOnce({ rows: [] });
    await getJournalEntries('user-1', 'user-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-15',
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(query.mock.calls[1]?.[1]).toContain(preciseCreatedAt);
  });

  it('rejects a malformed cursor before querying', async () => {
    const encode = (value: unknown) =>
      Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
    const cursors = [
      encode({ entry_date: 'bad', created_at: 'bad', id: 'bad' }),
      encode({ entry_date: '2026-02-30', created_at: CREATED, id: ENTRY_ID }),
      encode({ entry_date: '2026-12-15', created_at: 'bad', id: ENTRY_ID }),
      encode({ entry_date: '2026-12-15', created_at: CREATED, id: 'bad' }),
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
        startDate: '2025-01-01',
        endDate: '2026-12-31',
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(vi.mocked(getClient)).not.toHaveBeenCalled();
  });

  it('updates only supplied fields and returns null for a missing entry', async () => {
    query.mockResolvedValueOnce({
      rows: [entryRow({ entry_text: 'Edited', updated_at: UPDATED })],
    });
    const updated = await updateJournalEntry('user-1', 'user-1', ENTRY_ID, {
      entry_text: 'Edited',
    });
    expect(updated?.entry_text).toBe('Edited');
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain('entry_text = $3');
    expect(sql).not.toContain('category =');
    expect(query.mock.calls[0]?.[1]).toEqual([ENTRY_ID, 'user-1', 'Edited']);

    query.mockResolvedValueOnce({ rows: [] });
    await expect(
      updateJournalEntry('user-1', 'user-1', ENTRY_ID, { entry_text: 'X' })
    ).resolves.toBeNull();
  });

  it('deletes only the user entry', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: ENTRY_ID }], rowCount: 1 });
    await expect(
      deleteJournalEntry('user-1', 'user-1', ENTRY_ID)
    ).resolves.toBe(true);
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await expect(
      deleteJournalEntry('user-1', 'user-1', ENTRY_ID)
    ).resolves.toBe(false);
  });
});

describe('journal routes', () => {
  it('lists entries with filters and tolerates cache-busting params', async () => {
    query.mockResolvedValueOnce({ rows: [entryRow()] });
    const res = await request(app).get(
      '/api/v2/journal?startDate=2026-12-01&endDate=2026-12-15&category=general&search=strong&_=123'
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.entries).toEqual([
      {
        id: ENTRY_ID,
        entry_date: '2026-12-15',
        category: 'general',
        entry_text: 'Felt strong today',
        created_at: CREATED,
        updated_at: CREATED,
      },
    ]);
  });

  it('rejects an invalid query category, missing dates and reversed dates', async () => {
    expect(
      (await request(app).get('/api/v2/journal?category=unknown')).statusCode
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

  it('creates with a default general category and rejects blank text', async () => {
    query.mockResolvedValueOnce({ rows: [entryRow()] });
    const ok = await request(app)
      .post('/api/v2/journal')
      .send({ entry_date: '2026-12-15', entry_text: 'Felt strong today' });
    expect(ok.statusCode).toBe(201);
    expect(ok.body.id).toBe(ENTRY_ID);
    expect(query.mock.calls[0]?.[1]).toEqual([
      'test-user-id',
      '2026-12-15',
      'general',
      'Felt strong today',
    ]);

    const blank = await request(app)
      .post('/api/v2/journal')
      .send({ entry_date: '2026-12-15', entry_text: '   ' });
    expect(blank.statusCode).toBe(400);
    expect(vi.mocked(getClient)).toHaveBeenCalledTimes(1);
  });

  it('updates and deletes entries, returning 404 when missing', async () => {
    query.mockResolvedValueOnce({
      rows: [entryRow({ category: 'exercise', entry_text: '5k run' })],
    });
    const patched = await request(app)
      .patch(`/api/v2/journal/${ENTRY_ID}`)
      .send({ category: 'exercise', entry_text: '5k run' });
    expect(patched.statusCode).toBe(200);
    expect(patched.body.category).toBe('exercise');

    query.mockResolvedValueOnce({ rows: [] });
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

    query.mockResolvedValueOnce({ rows: [{ id: ENTRY_ID }], rowCount: 1 });
    const deleted = await request(app).delete(`/api/v2/journal/${ENTRY_ID}`);
    expect(deleted.statusCode).toBe(200);
    expect(deleted.body.success).toBe(true);

    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(
      (await request(app).delete(`/api/v2/journal/${ENTRY_ID}`)).statusCode
    ).toBe(404);
  });

  it('allows diary delegates to read/write and blocks reports-only writes', async () => {
    delegation.set('owner-id', { diary: false, reports: true });
    query.mockResolvedValueOnce({ rows: [] });
    expect(
      (
        await request(app)
          .get('/api/v2/journal?startDate=2026-12-01&endDate=2026-12-15')
          .set('x-target-user', 'owner-id')
      ).statusCode
    ).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/v2/journal')
          .set('x-target-user', 'owner-id')
          .send({ entry_date: '2026-12-15', entry_text: 'Note' })
      ).statusCode
    ).toBe(403);

    delegation.set('owner-id', { diary: true, reports: false });
    query.mockResolvedValueOnce({ rows: [entryRow()] });
    const write = await request(app)
      .post('/api/v2/journal')
      .set('x-target-user', 'owner-id')
      .send({ entry_date: '2026-12-15', entry_text: 'Note' });
    expect(write.statusCode).toBe(201);
    expect(vi.mocked(getClient)).toHaveBeenCalledWith(
      'owner-id',
      'test-user-id'
    );
  });
});
