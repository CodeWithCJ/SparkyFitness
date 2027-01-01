import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, todayInZone } from '@workspace/shared';
import { endPool, getSystemClient } from '../db/poolManager.js';
import { getRunGoals, upsertRunGoals } from '../models/runGoalRepository.js';
import { deleteRace } from '../models/raceRepository.js';
import { createRace, getRaceLog, updateRace } from '../services/raceService.js';

/**
 * The race log and the running goals' countdown share one row per race.
 * Runs only against a database named *_test, like the other integration tests.
 */
async function dbReachable(): Promise<boolean> {
  if (process.env.SKIP_RLS_MATRIX === '1') return false;
  if (
    !process.env.SPARKY_FITNESS_DB_HOST ||
    !process.env.SPARKY_FITNESS_APP_DB_USER
  )
    return false;
  if (!/(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? ''))
    return false;
  const probe = new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_APP_DB_USER,
    password: process.env.SPARKY_FITNESS_APP_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
  try {
    await probe.connect();
    await probe.query('SELECT id FROM public.races LIMIT 0');
    return true;
  } catch (error) {
    // CI needs the suite to run, so a database that cannot be used fails it.
    if (process.env.REQUIRE_TEST_DB === '1') throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await dbReachable();
const OWNER = '00000000-0000-4000-b510-000000000001';
const TODAY = todayInZone('UTC');
const SOON = addDays(TODAY, 30);
const LATER = addDays(TODAY, 90);
const PAST = addDays(TODAY, -3);

describe.runIf(RUN)('race log', () => {
  let sys: pg.PoolClient;
  const clear = () =>
    sys.query('DELETE FROM public."user" WHERE id = $1', [OWNER]);
  const races = async () => (await getRaceLog(OWNER)).races;
  const setRace = (day: string | null, name: string | null = 'City 10K') =>
    upsertRunGoals(
      OWNER,
      {
        race_date: day,
        race_name: day ? name : null,
        race_distance_km: day ? 10 : null,
      },
      TODAY
    );

  beforeAll(async () => {
    sys = await getSystemClient();
  });
  beforeEach(async () => {
    await clear();
    await sys.query(
      `INSERT INTO public."user" (id, name, email, email_verified)
       VALUES ($1, 'Race Log', 'race-log@example.test', TRUE)`,
      [OWNER]
    );
  });
  afterAll(async () => {
    await clear();
    sys.release();
    await endPool();
  });

  it('logs the race set as a running goal, and edits it in place', async () => {
    await setRace(SOON);
    await setRace(LATER);
    expect(await races()).toMatchObject([
      { name: 'City 10K', race_date: LATER, is_countdown: true },
    ]);
    expect((await getRunGoals(OWNER))?.race_date).toBe(LATER);
  });

  it('keeps a race that has passed when the next one is set', async () => {
    await createRace(OWNER, {
      name: 'Old 10K',
      race_date: PAST,
      distance_km: 10,
    });
    // A past race never takes the countdown by itself; this one was set before
    // it passed.
    await sys.query(
      `INSERT INTO run_goals (user_id, race_id)
       SELECT user_id, id FROM races WHERE user_id = $1`,
      [OWNER]
    );
    await setRace(SOON, 'Next 10K');
    expect(
      (await races()).map((race) => [race.name, race.is_countdown])
    ).toEqual([
      ['Next 10K', true],
      ['Old 10K', false],
    ]);
  });

  it('keeps every race when the countdown is removed', async () => {
    await setRace(SOON);
    await setRace(null);
    expect(await races()).toMatchObject([{ is_countdown: false }]);
    expect((await getRunGoals(OWNER))?.race_date).toBeNull();

    await createRace(OWNER, { race_date: LATER, goal_seconds: 2700 });
    await setRace(null);
    expect(await races()).toHaveLength(2);
  });

  it('points the countdown at a race already logged on the new day', async () => {
    await setRace(SOON, 'June 10K');
    await createRace(OWNER, { name: 'September 10K', race_date: LATER });
    await setRace(LATER, 'September 10K');
    expect(
      (await races()).map((race) => [race.name, race.is_countdown])
    ).toEqual([
      ['September 10K', true],
      ['June 10K', false],
    ]);
  });

  it('keeps the picked race its own name and distance', async () => {
    await upsertRunGoals(
      OWNER,
      { race_date: SOON, race_name: 'City 10K', race_distance_km: 10 },
      TODAY
    );
    await createRace(OWNER, {
      name: 'Harbour Half',
      race_date: LATER,
      distance_km: 21.0975,
    });
    // A form that changes only the day still sends the old name and distance.
    await upsertRunGoals(
      OWNER,
      { race_date: LATER, race_name: 'City 10K', race_distance_km: 10 },
      TODAY
    );
    expect(
      (await races()).map((race) => [race.name, race.is_countdown])
    ).toEqual([
      ['Harbour Half', true],
      ['City 10K', false],
    ]);
  });

  it('keeps the official distance when a miles app saves it rounded', async () => {
    await createRace(OWNER, { race_date: SOON, distance_km: 21.0975 });
    await upsertRunGoals(OWNER, { race_distance_km: 21.08 }, TODAY);
    expect((await races())[0]!.distance_km).toBeCloseTo(21.098, 2);
  });

  it('asks once about a race just run, and keeps it without its run', async () => {
    const entry = await sys.query(
      `INSERT INTO exercise_entries
         (user_id, exercise_name, entry_date, distance, duration_minutes, calories_burned)
       VALUES ($1, 'Running', $2, 10.14, 46, 500) RETURNING id`,
      [OWNER, PAST]
    );
    const made = await createRace(OWNER, { race_date: PAST, distance_km: 10 });
    expect((await getRaceLog(OWNER)).result_prompt).toMatchObject({
      race_id: made.id,
      run: { id: entry.rows[0].id, distance_km: 10.14 },
    });

    await updateRace(OWNER, made.id, {
      official_seconds: 2750,
      exercise_entry_id: entry.rows[0].id,
    });
    expect((await getRaceLog(OWNER)).result_prompt).toBeNull();

    await sys.query('DELETE FROM exercise_entries WHERE id = $1', [
      entry.rows[0].id,
    ]);
    expect(await races()).toMatchObject([
      { official_seconds: 2750, exercise_entry_id: null, run: null },
    ]);
    await deleteRace(OWNER, made.id);
    expect(await races()).toEqual([]);
  });

  it('keeps the pacing choices, takes only an own route, and survives its deletion', async () => {
    const addRoute = async (id: string, userId: string) =>
      sys.query(
        `INSERT INTO routes (id, user_id, name, activity, source, distance_m, points)
         VALUES ($1, $2, 'Course', 'run', 'gpx', 10000, '[]')`,
        [id, userId]
      );
    const mine = '00000000-0000-4000-b510-0000000000a1';
    const theirs = '00000000-0000-4000-b510-0000000000a2';
    const other = '00000000-0000-4000-b510-000000000002';
    await sys.query(
      `INSERT INTO public."user" (id, name, email, email_verified)
       VALUES ($1, 'Other', 'race-other@example.test', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [other]
    );
    try {
      await addRoute(mine, OWNER);
      await addRoute(theirs, other);
      const made = await createRace(OWNER, {
        race_date: SOON,
        distance_km: 10,
        goal_seconds: 3000,
      });
      expect(made).toMatchObject({
        pacing_strategy: null,
        pacing_route_id: null,
      });
      await expect(
        updateRace(OWNER, made.id, { pacing_route_id: theirs })
      ).rejects.toThrow('not one of yours');
      expect(
        await updateRace(OWNER, made.id, {
          pacing_strategy: 'faster_finish',
          pacing_route_id: mine,
        })
      ).toMatchObject({
        pacing_strategy: 'faster_finish',
        pacing_route_id: mine,
        goal_seconds: 3000,
      });
      await sys.query('DELETE FROM routes WHERE id = $1', [mine]);
      expect(await races()).toMatchObject([
        { pacing_strategy: 'faster_finish', pacing_route_id: null },
      ]);
    } finally {
      await sys.query('DELETE FROM public."user" WHERE id = $1', [other]);
    }
  });

  it('refuses a result for a race still to come', async () => {
    await expect(
      createRace(OWNER, { race_date: SOON, official_seconds: 2700 })
    ).rejects.toThrow('no result');
  });
});
