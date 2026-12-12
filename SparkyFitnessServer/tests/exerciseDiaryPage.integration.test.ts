/**
 * sparky_get_exercise_diary against a real database: paging, and which rows
 * the default page leaves out. Skips unless a test database is reachable.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  dbContextStorage,
  endPool,
  getSystemClient,
} from '../db/poolManager.js';
import { buildChatbotTools } from '../ai/tools/index.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

async function dbReachable(): Promise<boolean> {
  if (
    !process.env.SPARKY_FITNESS_APP_DB_USER ||
    !process.env.SPARKY_FITNESS_DB_HOST
  ) {
    return false;
  }
  // It seeds and deletes users, so only ever against a test database.
  if (!/(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? ''))
    return false;
  const probe = new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_APP_DB_USER,
    password: process.env.SPARKY_FITNESS_APP_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
    query_timeout: 2000,
  });
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch (error) {
    // CI always provides the database, so an unreachable one there is a failure, not a skip.
    if (process.env.CI === 'true') throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await dbReachable();

const OWNER = randomUUID();
const DAY1 = '2026-11-24';
const DAY2 = '2026-11-25';

interface DiaryPage {
  total_count: number;
  has_more: boolean;
  next_offset: number | null;
  entries: { id: string; exercise_name?: string }[];
  sets: { exercise_entry_id: string; reps?: number }[];
}

async function query(
  sql: string,
  params: unknown[]
): Promise<Record<string, unknown>[]> {
  const sys = await getSystemClient();
  try {
    return (await sys.query(sql, params)).rows;
  } finally {
    sys.release();
  }
}

async function diary(args: Record<string, unknown>): Promise<DiaryPage> {
  const tools = buildChatbotTools(
    OWNER,
    'UTC',
    'full',
    true,
    ['exercise'],
    false,
    { actorUserId: OWNER }
  );
  const text = (await dbContextStorage.run({ authenticatedUserId: OWNER }, () =>
    tools.sparky_get_exercise_diary.execute!(args, toolOpts)
  )) as string;
  return JSON.parse(text);
}

// created_at sets the order within a day.
async function addEntry(
  date: string,
  name: string | null,
  minute: number,
  presetEntryId: string | null = null
) {
  const [row] = await query(
    `INSERT INTO public.exercise_entries
       (user_id, exercise_name, entry_date, duration_minutes, calories_burned,
        exercise_preset_entry_id, created_at)
     VALUES ($1, $2, $3, 30, 200, $4,
             $3::date + make_interval(mins => $5::int))
     RETURNING id`,
    [OWNER, name, date, presetEntryId, minute]
  );
  return row.id as string;
}

let summaryId: string;
let squatId: string;
let presetChildId: string;
let unnamedId: string;
let runId: string;

describe.runIf(RUN)('sparky_get_exercise_diary on a real database', () => {
  beforeAll(async () => {
    await query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [OWNER, `exercise-diary-${OWNER}@example.test`]
    );
    // The device's daily summary: left out by default.
    summaryId = await addEntry(DAY1, 'Active Calories', 1);
    squatId = await addEntry(DAY1, 'diary Squat', 2);
    await query(
      `INSERT INTO public.exercise_entry_sets
         (exercise_entry_id, set_number, set_type, reps, weight)
       VALUES ($1, 1, 'Working Set', 5, 100)`,
      [squatId]
    );
    // An exercise of a logged workout that happens to have that name: kept.
    const [session] = await query(
      `INSERT INTO public.exercise_preset_entries (user_id, name, entry_date)
       VALUES ($1, 'Circuit', $2) RETURNING id`,
      [OWNER, DAY1]
    );
    presetChildId = await addEntry(
      DAY1,
      'Active Calories',
      3,
      session.id as string
    );
    // No name at all: still a workout.
    unnamedId = await addEntry(DAY1, null, 4);
    runId = await addEntry(DAY2, 'diary Run', 1);
  });

  afterAll(async () => {
    try {
      await query('DELETE FROM public."user" WHERE id = $1', [OWNER]);
    } finally {
      await endPool();
    }
  });

  it('leaves out only the daily summary, with its sets beside each entry', async () => {
    const page = await diary({ start_date: DAY1, end_date: DAY2 });

    expect(page.total_count).toBe(4);
    expect(page.has_more).toBe(false);
    expect(page.next_offset).toBeNull();
    expect(page.entries.map((e) => e.id)).toEqual([
      squatId,
      presetChildId,
      unnamedId,
      runId,
    ]);
    expect(page.sets).toEqual([
      expect.objectContaining({ exercise_entry_id: squatId, reps: 5 }),
    ]);
  });

  it('lists the daily summary when asked', async () => {
    const page = await diary({
      start_date: DAY1,
      end_date: DAY2,
      include_daily_energy: 'true',
    });

    expect(page.total_count).toBe(5);
    expect(page.entries[0].id).toBe(summaryId);
  });

  it('pages without gaps or repeats', async () => {
    const first = await diary({ start_date: DAY1, end_date: DAY2, limit: 3 });
    expect(first.total_count).toBe(4);
    expect(first.has_more).toBe(true);
    expect(first.next_offset).toBe(3);

    const second = await diary({
      start_date: DAY1,
      end_date: DAY2,
      limit: '3',
      offset: first.next_offset,
    });
    expect(second.has_more).toBe(false);
    expect([...first.entries, ...second.entries].map((e) => e.id)).toEqual([
      squatId,
      presetChildId,
      unnamedId,
      runId,
    ]);
  });
});
