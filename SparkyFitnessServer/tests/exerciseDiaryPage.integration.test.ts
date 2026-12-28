/**
 * sparky_get_exercise_diary against a real database: paging, and which rows
 * the default page leaves out. Skips unless a test database is reachable.
 */
import { randomUUID } from 'node:crypto';
import {
  exerciseSessionResponseSchema,
  workoutClockWindow,
} from '@workspace/shared';
import { getExerciseEntriesByDateV2 } from '../services/exerciseEntryHistoryService.js';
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
  entries: {
    id: string;
    exercise_name?: string;
    session_id?: string;
    session?: Record<string, unknown>;
    score?: string;
  }[];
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
let sessionId: string;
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
      `INSERT INTO public.exercise_preset_entries
         (user_id, name, entry_date, location, notes)
       VALUES ($1, 'Circuit', $2, 'Home Gym', 'Felt good') RETURNING id`,
      [OWNER, DAY1]
    );
    sessionId = session.id as string;
    await query(
      `INSERT INTO public.exercise_entry_activity_details
         (exercise_preset_entry_id, provider_name, detail_type, detail_data)
       VALUES ($1, 'manual', 'wod_score', $2)`,
      [
        sessionId,
        {
          workout_format: 'amrap',
          score_type: 'rounds_reps',
          rounds_completed: 5,
          reps_completed: 3,
          status: 'rx',
        },
      ]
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
    await query(
      `INSERT INTO public.exercise_entry_activity_details
         (exercise_entry_id, provider_name, detail_type, detail_data)
       VALUES ($1, 'manual', 'wod_score', $2)`,
      [
        runId,
        {
          workout_format: 'amrap',
          score_type: 'rounds_reps',
          rounds_completed: 2,
          reps_completed: 1,
          status: 'rx',
        },
      ]
    );
  });

  afterAll(async () => {
    try {
      await query('DELETE FROM public."user" WHERE id = $1', [OWNER]);
    } finally {
      await endPool();
    }
  });

  async function readDaySessions() {
    const day = await dbContextStorage.run({ authenticatedUserId: OWNER }, () =>
      getExerciseEntriesByDateV2(OWNER, DAY1)
    );
    return exerciseSessionResponseSchema.array().parse(day);
  }

  it('returns both individual and grouped entries from the v2 day read even with a missing snapshot name', async () => {
    const sessions = await readDaySessions();
    expect(sessions).toHaveLength(4);
    expect(sessions.find((item) => item.id === unnamedId)).toMatchObject({
      type: 'individual',
      exercise_snapshot: null,
    });
    expect(sessions.find((item) => item.id === squatId)).toMatchObject({
      type: 'individual',
      exercise_snapshot: { name: 'diary Squat' },
      sets: [{ reps: 5, weight: 100 }],
    });
    expect(sessions.find((item) => item.id === sessionId)).toMatchObject({
      type: 'preset',
      total_duration_minutes: 30,
      exercises: [
        { id: presetChildId, exercise_snapshot: { name: 'Active Calories' } },
      ],
    });
  });

  it.each([
    { zone: 'America/New_York', startUtc: '12:00:00Z' },
    { zone: null, startUtc: '15:00:00Z' },
  ])(
    'preserves record_timezone=$zone on standalone and grouped v2 entries',
    async ({ zone, startUtc }) => {
      const ids = [squatId, presetChildId];
      try {
        await query(
          `UPDATE public.exercise_entries SET entry_time = '07:00', record_timezone = $1
           WHERE id = ANY($2::uuid[])`,
          [zone, ids]
        );
        const sessions = await readDaySessions();
        const entries = sessions.flatMap((session) =>
          session.type === 'preset' ? session.exercises : [session]
        );
        for (const id of ids) {
          const entry = entries.find((item) => item.id === id);
          expect(entry).toMatchObject({
            entry_time: '07:00:00',
            record_timezone: zone,
          });
          expect(
            workoutClockWindow(entry, 'America/Los_Angeles')?.startMs
          ).toBe(Date.parse(`${DAY1}T${startUtc}`));
        }
      } finally {
        await query(
          'UPDATE public.exercise_entries SET entry_time = NULL, record_timezone = NULL WHERE id = ANY($1::uuid[])',
          [ids]
        );
      }
    }
  );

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

  it('shows the session with its location and score', async () => {
    const page = await diary({ date: DAY1 });

    expect(page.entries.find((e) => e.id === presetChildId)).toMatchObject({
      session_id: sessionId,
      session: {
        name: 'Circuit',
        location: 'Home Gym',
        notes: 'Felt good',
        score: 'AMRAP — 5 rounds + 3 reps (Rx)',
      },
    });
    expect(page.entries.find((e) => e.id === squatId)).not.toHaveProperty(
      'session'
    );
  });

  it('shows the score of a single exercise on its entry', async () => {
    const page = await diary({ date: DAY2 });
    expect(page.entries).toEqual([
      expect.objectContaining({
        id: runId,
        score: 'AMRAP — 2 rounds + 1 rep (Rx)',
      }),
    ]);
  });

  it('lists the newest entries of any date first with latest', async () => {
    const first = await diary({ latest: true, limit: 2 });
    expect(first.total_count).toBe(4);
    expect(first.entries.map((e) => e.id)).toEqual([runId, unnamedId]);

    const second = await diary({
      latest: true,
      limit: 2,
      offset: first.next_offset,
    });
    expect(second.entries.map((e) => e.id)).toEqual([presetChildId, squatId]);

    const upToDay1 = await diary({ latest: true, end_date: DAY1, limit: 1 });
    expect(upToDay1.entries.map((e) => e.id)).toEqual([unnamedId]);
  });

  it('puts an entry without a date last, not first, with latest', async () => {
    const [undated] = await query(
      `INSERT INTO public.exercise_entries
         (user_id, exercise_name, entry_date, duration_minutes, calories_burned)
       VALUES ($1, 'diary Undated', NULL, 30, 200) RETURNING id`,
      [OWNER]
    );
    try {
      const page = await diary({ latest: true });
      expect(page.entries[0].id).toBe(runId);
      expect(page.entries.at(-1)?.id).toBe(undated.id);
    } finally {
      await query('DELETE FROM public.exercise_entries WHERE id = $1', [
        undated.id,
      ]);
    }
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
