/**
 * log_workout against a real database: the session and its entries are
 * written together, in input order, and a call that cannot resolve every
 * exercise writes nothing. Skips unless a test database is reachable.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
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

// Fresh per run, so two runs against one database don't delete each other's
// fixtures.
const OWNER = randomUUID();
const OTHER = randomUUID();
const ALL_IDS = [OWNER, OTHER];
const DATE = '2026-11-24';

let squatId: string;
let rowId: string;
let privateOtherId: string;

function runExerciseTool(name: string, args: Record<string, unknown>) {
  const tools = buildChatbotTools(
    OWNER,
    'UTC',
    'full',
    true,
    ['exercise'],
    false,
    { actorUserId: OWNER }
  );
  return dbContextStorage.run({ authenticatedUserId: OWNER }, () =>
    tools[name].execute!(args, toolOpts)
  ) as Promise<string>;
}

const manageExercise = (args: Record<string, unknown>) =>
  runExerciseTool('sparky_manage_exercise', args);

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

async function insertExercise(userId: string, name: string, shared = false) {
  const [row] = await query(
    `INSERT INTO public.exercises
       (user_id, name, category, calories_per_hour, is_custom, source,
        shared_with_public)
     VALUES ($1, $2, 'strength', 300, true, 'custom', $3) RETURNING id`,
    [userId, name, shared]
  );
  return row.id as string;
}

// No entry and no session: the grouped service writes the session row first.
async function expectNothingWritten() {
  expect(await ownerEntries()).toEqual([]);
  expect(
    await query(
      'SELECT id FROM public.exercise_preset_entries WHERE user_id = $1',
      [OWNER]
    )
  ).toEqual([]);
}

async function ownerEntries() {
  return query(
    `SELECT ee.id, ee.exercise_id, ee.sort_order, ee.exercise_preset_entry_id,
            ee.entry_time, ee.notes,
            (SELECT count(*)::int FROM public.exercise_entry_sets s
              WHERE s.exercise_entry_id = ee.id) AS sets
       FROM public.exercise_entries ee
      WHERE ee.user_id = $1
      ORDER BY ee.sort_order`,
    [OWNER]
  );
}

describe.runIf(RUN)('log_workout on a real database', () => {
  beforeAll(async () => {
    await query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
      ALL_IDS,
    ]);
    for (const id of ALL_IDS) {
      await query(
        'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
        [id, `log-workout-${id}@example.test`]
      );
    }
    squatId = await insertExercise(OWNER, 'logworkout Back Squat');
    rowId = await insertExercise(OWNER, 'logworkout Row (Plate Loaded)');
    privateOtherId = await insertExercise(OTHER, 'logworkout Secret Press');
    // A public exercise with the same name as the owner's: the owner's wins.
    await insertExercise(OTHER, 'logworkout Row (Plate Loaded)', true);
  });

  afterAll(async () => {
    try {
      await query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
        ALL_IDS,
      ]);
    } finally {
      await endPool();
    }
  });

  // Each test starts with an empty diary, whatever ran before it.
  beforeEach(async () => {
    await query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      OWNER,
    ]);
    await query(
      'DELETE FROM public.exercise_preset_entries WHERE user_id = $1',
      [OWNER]
    );
  });

  it('writes nothing when one exercise cannot be resolved', async () => {
    const result = await manageExercise({
      action: 'log_workout',
      entry_date: DATE,
      exercises: [
        { exercise_id: squatId, sets: [{ reps: 5, weight: 100 }] },
        { exercise_name: 'logworkout Row' },
        { exercise_id: privateOtherId },
      ],
    });

    expect(result).toContain('Nothing was logged.');
    expect(result).toContain(`exercise_id: ${rowId}`);
    expect(result).toContain(
      `3. No exercise has exercise_id ${privateOtherId}.`
    );
    await expectNothingWritten();
  });

  it('rejects a negative weight on an exercise that is not bodyweight and writes nothing', async () => {
    const result = await manageExercise({
      action: 'log_workout',
      entry_date: DATE,
      exercises: [{ exercise_id: squatId, sets: [{ reps: 8, weight: -20 }] }],
    });

    expect(result).toMatch(/^Error \[/);
    expect(result).toContain(
      'Negative weight is only valid on a bodyweight exercise'
    );
    await expectNothingWritten();
  });

  it('points to create_exercise when a created exercise gets an assisted weight', async () => {
    const result = await manageExercise({
      action: 'log_workout',
      entry_date: DATE,
      create_if_missing: true,
      exercises: [
        {
          exercise_name: 'logworkout Assisted Dip',
          sets: [{ reps: 8, weight: -20 }],
        },
      ],
    });

    expect(result).toContain(
      'Negative weight is only valid on a bodyweight exercise'
    );
    expect(result).toContain('modality: bodyweight_reps');
    await expectNothingWritten();
    const left = await query(
      'SELECT id FROM public.exercises WHERE user_id = $1 AND name = $2',
      [OWNER, 'logworkout Assisted Dip']
    );
    expect(left).toEqual([]);
  });

  it('does not blame create_if_missing when an existing exercise has the negative weight', async () => {
    const result = await manageExercise({
      action: 'log_workout',
      entry_date: DATE,
      create_if_missing: true,
      exercises: [
        { exercise_id: squatId, sets: [{ reps: 8, weight: -20 }] },
        { exercise_name: 'logworkout Nordic Curl', sets: [{ reps: 5 }] },
      ],
    });

    expect(result).toContain(
      'Negative weight is only valid on a bodyweight exercise'
    );
    expect(result).not.toContain('create_if_missing');
    await expectNothingWritten();
  });

  it('log_exercise stores an assisted weight on a bodyweight exercise', async () => {
    const dipId = await insertExercise(OWNER, 'logworkout Assisted Pull-up');
    await query(
      "UPDATE public.exercises SET modality = 'bodyweight_reps' WHERE id = $1",
      [dipId]
    );
    const result = await manageExercise({
      action: 'log_exercise',
      exercise_id: dipId,
      entry_date: DATE,
      sets: [{ reps: 8, weight: -20 }],
    });

    expect(result).toContain('Exercise logged');
    const sets = await query(
      `SELECT s.weight::float AS weight FROM public.exercise_entry_sets s
         JOIN public.exercise_entries ee ON ee.id = s.exercise_entry_id
        WHERE ee.user_id = $1`,
      [OWNER]
    );
    expect(sets).toEqual([{ weight: -20 }]);
  });

  it('log_exercise and update_exercise_entry say why a negative weight is refused', async () => {
    const logged = await manageExercise({
      action: 'log_exercise',
      exercise_id: squatId,
      entry_date: DATE,
      sets: [{ reps: 8, weight: -20 }],
    });
    expect(logged).toContain(
      'Nothing was logged. Negative weight is only valid on a bodyweight exercise.'
    );
    await expectNothingWritten();

    const created = await manageExercise({
      action: 'log_exercise',
      exercise_id: squatId,
      entry_date: DATE,
      sets: [{ reps: 5, weight: 100 }],
    });
    const entryId = /entry_id: (\S+)/.exec(String(created))?.[1];
    expect(entryId).toBeDefined();
    const updated = await manageExercise({
      action: 'update_exercise_entry',
      entry_id: entryId,
      sets: [{ reps: 8, weight: -20 }],
    });
    expect(updated).toContain(
      'Nothing was changed. Negative weight is only valid on a bodyweight exercise.'
    );
    const sets = await query(
      `SELECT weight::float AS weight FROM public.exercise_entry_sets
        WHERE exercise_entry_id = $1`,
      [entryId]
    );
    expect(sets).toEqual([{ weight: 100 }]);
  });

  it('log_exercise creates no exercise for an assisted set it cannot log', async () => {
    const result = await manageExercise({
      action: 'log_exercise',
      exercise_name: 'logworkout Zzyzx Assisted Dip',
      entry_date: DATE,
      sets: [{ reps: 8, weight: -20 }],
    });
    expect(result).toContain('modality: bodyweight_reps');
    await expectNothingWritten();
    expect(
      await query(
        'SELECT id FROM public.exercises WHERE user_id = $1 AND name = $2',
        [OWNER, 'logworkout Zzyzx Assisted Dip']
      )
    ).toEqual([]);
  });

  it('logs the session in input order, lists it in the diary and lets it be rated', async () => {
    const result = await manageExercise({
      action: 'log_workout',
      entry_date: DATE,
      entry_time: '07:15',
      name: 'Leg day',
      notes: 'Short on time',
      create_if_missing: true,
      exercises: [
        {
          exercise_name: 'LOGWORKOUT ROW (PLATE LOADED)',
          notes: 'one arm',
          sets: [
            { reps: 10, weight: 45 },
            { reps: 10, weight: 45, rpe: 9 },
          ],
        },
        {
          exercise_id: squatId,
          sets: [
            { reps: 5, weight: 60, set_type: 'Warmup' },
            { reps: 5, weight: 100 },
            { reps: 5, weight: 100 },
          ],
        },
        { exercise_name: 'logworkout Nordic Curl', sets: [{ reps: 6 }] },
      ],
    });

    const [session] = await query(
      `SELECT id, name, notes, entry_date::text AS entry_date, finished_at
         FROM public.exercise_preset_entries WHERE user_id = $1`,
      [OWNER]
    );
    expect(session).toMatchObject({
      name: 'Leg day',
      notes: 'Short on time',
      entry_date: DATE,
    });
    // No live timing for a past log; the status still derives as completed.
    expect(session.finished_at).toBeNull();

    const [created] = await query(
      'SELECT id FROM public.exercises WHERE user_id = $1 AND name = $2',
      [OWNER, 'logworkout Nordic Curl']
    );
    const entries = await ownerEntries();
    expect(
      entries.map((e) => [e.exercise_id, e.sort_order, e.sets, e.notes])
    ).toEqual([
      [rowId, 0, 2, 'one arm'],
      [squatId, 1, 3, null],
      [created.id, 2, 1, null],
    ]);
    for (const entry of entries) {
      expect(entry.exercise_preset_entry_id).toBe(session.id);
      expect(String(entry.entry_time)).toMatch(/^07:15/);
    }

    expect(result).toContain(`session_id: ${session.id}`);
    expect(result).toContain(
      `1. logworkout Row (Plate Loaded) — 2 sets, entry_id: ${entries[0].id}`
    );
    expect(result).toContain(
      `3. logworkout Nordic Curl — 1 set, entry_id: ${entries[2].id}`
    );
    expect(result).toContain(
      `Created as custom exercises: "logworkout Nordic Curl" (exercise_id: ${created.id})`
    );

    const diary = JSON.parse(
      await runExerciseTool('sparky_get_exercise_diary', { date: DATE })
    );
    const names = diary.entries.map(
      (entry: { exercise_name: string }) => entry.exercise_name
    );
    expect(names).toEqual([
      'logworkout Row (Plate Loaded)',
      'logworkout Back Squat',
      'logworkout Nordic Curl',
    ]);
    // Newest first still lists the exercises of one workout in their order.
    const latest = JSON.parse(
      await runExerciseTool('sparky_get_exercise_diary', {
        date: DATE,
        latest: true,
      })
    );
    expect(
      latest.entries.map(
        (entry: { exercise_name: string }) => entry.exercise_name
      )
    ).toEqual(names);
    expect(latest.entries[0]).toHaveProperty('session');

    const [first] = await ownerEntries();
    const rated = await manageExercise({
      action: 'rate_workout',
      entry_id: first.id,
      difficulty: 'just_right',
    });
    expect(rated).not.toMatch(/^Error/);
    const [feedback] = await query(
      `SELECT f.difficulty FROM public.workout_feedback f
         JOIN public.exercise_preset_entries p ON p.id = f.exercise_preset_entry_id
        WHERE p.user_id = $1`,
      [OWNER]
    );
    expect(feedback?.difficulty).toBe('just_right');
  });
});
