/**
 * Cycle import (#1819) against a migrated PostgreSQL: what a Flo file holds is
 * saved, nothing already logged is overwritten, and importing the same file
 * again adds nothing.
 *
 * Skipped when no database is reachable, like the other integration tests.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseFloExport } from '@workspace/shared';
import { endPool } from '../db/poolManager.js';
import cycleImportRepository from '../models/cycleImportRepository.js';

// A new person for each test, so none depends on what another saved.
let userId = randomUUID();
const userIds: string[] = [];

function client() {
  return new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
}

async function isDbReachable(): Promise<boolean> {
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  const probe = client();
  try {
    try {
      await probe.connect();
    } catch {
      return false;
    }
    try {
      await probe.query('SELECT 1 FROM public.cycle_test_entries LIMIT 0');
      return true;
    } catch (error) {
      if (process.env.CI === 'true') throw error;
      return false;
    }
  } finally {
    await probe.end().catch(() => {});
  }
}

const reachable = await isDbReachable();

const flo = parseFloExport(
  JSON.parse(
    readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        'fixtures/cycleImport/flo-nested.json'
      ),
      'utf8'
    )
  )
)!;

describe.skipIf(!reachable)('cycle import (PostgreSQL)', () => {
  let db: pg.Client;

  beforeAll(async () => {
    db = client();
    await db.connect();
  });

  beforeEach(async () => {
    userId = randomUUID();
    userIds.push(userId);
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `cycle-import-${userId}@example.test`]
    );
    // Logged by hand before the import: a flow level, a note and a mood.
    await db.query(
      `INSERT INTO cycle_daily_entries (user_id, entry_date, flow_level, notes)
       VALUES ($1, '2024-01-03', 'light', 'My own note')`,
      [userId]
    );
    await db.query(
      `INSERT INTO mood_entries (user_id, mood_tags, entry_date, source)
       VALUES ($1, ARRAY['calm'], '2024-01-04', 'manual')`,
      [userId]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
      userIds,
    ]);
    await db.end();
    await endPool();
  });

  it('saves the file and keeps what was already logged', async () => {
    const counts = await cycleImportRepository.importCycleDays(
      userId,
      'America/New_York',
      { format: 'flo', keepUnmatchedAsNotes: true, days: flo.days }
    );

    // 11 flow days in the file, one of which already had flow.
    expect(counts.flowDays).toBe(10);
    expect(counts.symptoms).toBe(4);
    // Mood on 2024-01-04 kept the check-in logged by hand.
    expect(counts.moods).toBe(0);
    expect(counts.tests).toBe(2);
    expect(counts.intercourse).toBe(1);

    const logs = await db.query(
      `SELECT entry_date::text AS d, flow_level, notes, intercourse, intercourse_protected
         FROM cycle_daily_entries WHERE user_id = $1 ORDER BY entry_date`,
      [userId]
    );
    const byDay = new Map(logs.rows.map((row) => [row.d, row]));
    expect(byDay.get('2024-01-03')).toEqual(
      expect.objectContaining({ flow_level: 'light', notes: 'My own note' })
    );
    expect(byDay.get('2024-01-04')).toEqual(
      expect.objectContaining({
        flow_level: 'heavy',
        notes: 'Flo: Symptom: Abdominal pain',
      })
    );
    expect(byDay.get('2024-01-16')).toEqual(
      expect.objectContaining({
        intercourse: true,
        intercourse_protected: false,
      })
    );

    const symptoms = await db.query(
      `SELECT entry_date::text AS d, symptom_name_snapshot AS s, severity, source
         FROM symptom_entries WHERE user_id = $1 ORDER BY entry_date, s`,
      [userId]
    );
    expect(symptoms.rows).toEqual([
      { d: '2024-01-03', s: 'Cramps', severity: null, source: 'cycle' },
      { d: '2024-01-03', s: 'Tender breasts', severity: null, source: 'cycle' },
      { d: '2024-01-04', s: 'Acne', severity: null, source: 'cycle' },
      { d: '2024-01-05', s: 'Mood swings', severity: null, source: 'cycle' },
    ]);

    const tests = await db.query(
      `SELECT entry_date::text AS d, test_type, result,
              to_char(tested_at AT TIME ZONE 'America/New_York', 'HH24:MI') AS at
         FROM cycle_test_entries WHERE user_id = $1 ORDER BY entry_date`,
      [userId]
    );
    expect(tests.rows).toEqual([
      { d: '2024-01-17', test_type: 'opk', result: 'peak', at: '12:00' },
      { d: '2024-02-20', test_type: 'hpt', result: 'negative', at: '12:00' },
    ]);
  });

  it('adds nothing when the same file is imported again', async () => {
    // Imported here too, so the test also holds when run on its own.
    await cycleImportRepository.importCycleDays(userId, 'America/New_York', {
      format: 'flo',
      keepUnmatchedAsNotes: true,
      days: flo.days,
    });
    const counts = await cycleImportRepository.importCycleDays(
      userId,
      'America/New_York',
      { format: 'flo', keepUnmatchedAsNotes: true, days: flo.days }
    );
    expect(counts).toEqual(
      expect.objectContaining({
        flowDays: 0,
        symptoms: 0,
        moods: 0,
        tests: 0,
        intercourse: 0,
        notes: 0,
      })
    );
    const symptoms = await db.query(
      'SELECT count(*)::int AS n FROM symptom_entries WHERE user_id = $1',
      [userId]
    );
    expect(symptoms.rows[0].n).toBe(4);
  });

  it('keeps, and does not count, a day saved by hand while it runs', async () => {
    const other = client();
    await other.connect();
    try {
      await other.query('BEGIN');
      await other.query(
        `INSERT INTO cycle_daily_entries (user_id, entry_date, notes)
         VALUES ($1, '2025-09-01', 'Saved meanwhile')`,
        [userId]
      );
      const running = cycleImportRepository.importCycleDays(userId, 'UTC', {
        format: 'csv',
        keepUnmatchedAsNotes: true,
        days: [
          {
            date: '2025-09-01',
            symptoms: [],
            moods: [],
            flow: 'heavy',
            note: 'From the file',
            unmatched: [],
          },
        ],
      });
      // The import waits on the unsaved row until it is committed.
      await new Promise((resolve) => setTimeout(resolve, 500));
      await other.query('COMMIT');
      const counts = await running;
      expect(counts).toEqual(
        expect.objectContaining({ flowDays: 1, notes: 0, keptExisting: 1 })
      );
    } finally {
      await other.end();
    }
    const saved = await db.query(
      `SELECT flow_level, notes FROM cycle_daily_entries
        WHERE user_id = $1 AND entry_date = '2025-09-01'`,
      [userId]
    );
    expect(saved.rows).toEqual([
      { flow_level: 'heavy', notes: 'Saved meanwhile' },
    ]);
  });

  it('saves discharge and sex drive only where the day has none', async () => {
    await db.query(
      `INSERT INTO cycle_daily_entries (user_id, entry_date, libido, unusual_discharge)
       VALUES ($1, '2025-07-02', 2, ARRAY['odor'])`,
      [userId]
    );
    const days = ['2025-07-01', '2025-07-02'].map((date) => ({
      date,
      symptoms: [],
      moods: [],
      cervicalMucus: 'egg-white',
      discharge: ['clumpy', 'itch'] as ('clumpy' | 'itch')[],
      libido: 4,
      unmatched: [],
    }));
    const counts = await cycleImportRepository.importCycleDays(userId, 'UTC', {
      format: 'flo',
      keepUnmatchedAsNotes: true,
      days,
    });
    expect(counts.bodySigns).toBe(4);
    expect(counts.keptExisting).toBe(2);
    const logs = await db.query(
      `SELECT entry_date::text AS d, cervical_mucus, unusual_discharge, libido
         FROM cycle_daily_entries
        WHERE user_id = $1 AND entry_date BETWEEN '2025-07-01' AND '2025-07-02'
        ORDER BY entry_date`,
      [userId]
    );
    expect(logs.rows).toEqual([
      {
        d: '2025-07-01',
        cervical_mucus: 'egg-white',
        unusual_discharge: ['clumpy', 'itch'],
        libido: 4,
      },
      {
        d: '2025-07-02',
        cervical_mucus: 'egg-white',
        unusual_discharge: ['odor'],
        libido: 2,
      },
    ]);
  });

  it('does not add a symptom already logged by hand that day', async () => {
    await db.query(
      `INSERT INTO symptom_entries (user_id, symptom_name_snapshot, entry_date, source)
       VALUES ($1, 'Headache', '2025-08-01', 'manual')`,
      [userId]
    );
    const counts = await cycleImportRepository.importCycleDays(userId, 'UTC', {
      format: 'csv',
      keepUnmatchedAsNotes: true,
      days: [
        {
          date: '2025-08-01',
          symptoms: ['headache'],
          moods: [],
          unmatched: [],
        },
      ],
    });
    expect(counts.symptoms).toBe(0);
    expect(counts.keptExisting).toBe(1);
  });

  it('takes ten years of daily history in one go', async () => {
    const days = Array.from({ length: 3650 }, (_, i) => ({
      date: new Date(Date.UTC(2010, 0, 1 + i)).toISOString().slice(0, 10),
      flow: 'light' as const,
      symptoms: ['cramps'],
      moods: ['calm'],
      unmatched: [],
    }));
    const counts = await cycleImportRepository.importCycleDays(userId, 'UTC', {
      format: 'csv',
      keepUnmatchedAsNotes: true,
      days,
    });
    expect(counts).toEqual(
      expect.objectContaining({ flowDays: 3650, symptoms: 3650, moods: 3650 })
    );
  }, 60_000);

  it('saves a mood check-in on a day without one', async () => {
    const counts = await cycleImportRepository.importCycleDays(userId, 'UTC', {
      format: 'csv',
      keepUnmatchedAsNotes: false,
      days: [
        {
          date: '2025-06-01',
          symptoms: [],
          moods: ['happy', 'calm'],
          unmatched: [],
        },
      ],
    });
    expect(counts.moods).toBe(1);
    const moods = await db.query(
      `SELECT mood_tags, source FROM mood_entries
        WHERE user_id = $1 AND entry_date = '2025-06-01'`,
      [userId]
    );
    expect(moods.rows).toEqual([
      { mood_tags: ['happy', 'calm'], source: 'import' },
    ]);
  });
});
