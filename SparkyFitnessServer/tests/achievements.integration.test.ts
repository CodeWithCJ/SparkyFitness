/**
 * Achievements against a migrated PostgreSQL: the queue triggers, scoring from
 * real diary rows, badges, and who can read the leaderboard.
 *
 * Skipped when no database is reachable, like the other integration tests.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  addDays,
  daysInRange,
  todayInZone,
  type AwardEvent,
} from '@workspace/shared';
import { endPool, getClient, getSystemClient } from '../db/poolManager.js';
import repository from '../models/achievementRepository.js';
import * as achievements from '../services/achievementService.js';
import goalService from '../services/goalService.js';
import { updateFeatureChoices } from '../services/preferenceService.js';
import { buildAttachment } from '../services/social/attachmentService.js';

const connection = {
  host: process.env.SPARKY_FITNESS_DB_HOST,
  port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
  database: process.env.SPARKY_FITNESS_DB_NAME,
  user: process.env.SPARKY_FITNESS_DB_USER,
  password: process.env.SPARKY_FITNESS_DB_PASSWORD,
  connectionTimeoutMillis: 2000,
};

async function isDbReachable(): Promise<boolean> {
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  const probe = new pg.Client(connection);
  const required =
    process.env.CI === 'true' || process.env.REQUIRE_TEST_DB === '1';
  try {
    await probe.connect();
  } catch (error) {
    if (required) throw error;
    return false;
  }
  try {
    await probe.query('SELECT 1 FROM public.xp_daily LIMIT 0');
    return true;
  } catch (error) {
    if (required) throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}
const reachable = await isDbReachable();

async function system<Row extends pg.QueryResultRow = pg.QueryResultRow>(
  sql: string,
  values: unknown[] = []
): Promise<Row[]> {
  const client: pg.PoolClient = await getSystemClient();
  try {
    return (await client.query<Row>(sql, values)).rows;
  } finally {
    client.release();
  }
}

const today = todayInZone('UTC');
const users: string[] = [];

/** An account made `daysAgo` days ago, by default after Achievements began. */
async function newUser(daysAgo = 30): Promise<string> {
  const id = randomUUID();
  users.push(id);
  await system(
    `INSERT INTO public."user" (id, email, email_verified, created_at)
     VALUES ($1, $2, true, now() - make_interval(days => $3))`,
    [id, `xp-${id}@example.test`, daysAgo]
  );
  await system(
    'INSERT INTO profiles (id) SELECT $1::uuid WHERE NOT EXISTS (SELECT 1 FROM profiles WHERE id = $1)',
    [id]
  );
  return id;
}

async function workout(
  userId: string,
  day: string,
  over: Record<string, unknown> = {}
): Promise<string> {
  const row = {
    user_id: userId,
    entry_date: day,
    duration_minutes: 30,
    calories_burned: 200,
    exercise_name: 'Running',
    category: 'Cardio',
    source: 'Manual',
    ...over,
  };
  const keys = Object.keys(row);
  const [created] = await system<{ id: string }>(
    `INSERT INTO exercise_entries (${keys.join(', ')})
     VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    Object.values(row)
  );
  return created!.id;
}

const queued = async (userId: string): Promise<string[]> =>
  (
    await system<{ day: string }>(
      `SELECT DISTINCT TO_CHAR(day, 'YYYY-MM-DD') AS day FROM xp_score_queue
        WHERE user_id = $1 ORDER BY day`,
      [userId]
    )
  ).map((r) => r.day);
const clearQueue = () => system('DELETE FROM xp_score_queue');
const score = () => achievements.processXpQueue(0);
const xpByDay = async (userId: string): Promise<Record<string, number>> =>
  Object.fromEntries(
    (
      await achievements.getHistory(userId, addDays(today, -300), today)
    ).days.map((d) => [d.day, d.xp])
  );
const badgesOf = async (userId: string): Promise<string[]> =>
  (await achievements.getOverview(userId)).badges
    .map((b) => `${b.badge}:${b.tier}`)
    .sort();

const handleFor = (id: string) => `u_${id.replace(/-/g, '').slice(0, 20)}`;

describe.skipIf(!reachable)('achievements', () => {
  beforeAll(async () => {
    await system('UPDATE global_settings SET enable_achievements = TRUE');
  });
  beforeEach(clearQueue);
  afterAll(async () => {
    await system('UPDATE global_settings SET enable_achievements = TRUE');
    await system('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
      users,
    ]);
    await clearQueue();
    await endPool();
  });

  it('scores a workout, and corrects both days when it moves or goes', async () => {
    const user = await newUser();
    const id = await workout(user, today);
    await score();
    expect(await xpByDay(user)).toEqual({ [today]: 30 });
    expect((await achievements.getOverview(user)).total_xp).toBe(30);
    expect(await badgesOf(user)).toEqual(['first_workout:1']);

    const earlier = addDays(today, -2);
    await system('UPDATE exercise_entries SET entry_date = $2 WHERE id = $1', [
      id,
      earlier,
    ]);
    expect(await queued(user)).toEqual([earlier, today]);
    await score();
    expect(await xpByDay(user)).toEqual({ [earlier]: 30 });

    await system('DELETE FROM exercise_entries WHERE id = $1', [id]);
    await score();
    expect(await xpByDay(user)).toEqual({});
    expect((await achievements.getOverview(user)).total_xp).toBe(0);
    // Under 48 hours old, so the badge went with its workout.
    expect(await badgesOf(user)).toEqual([]);
  });

  it('keeps a badge older than 48 hours', async () => {
    const user = await newUser();
    const id = await workout(user, today);
    await score();
    await system(
      "UPDATE user_badges SET awarded_at = now() - interval '49 hours' WHERE user_id = $1",
      [user]
    );
    await system('DELETE FROM exercise_entries WHERE id = $1', [id]);
    await score();
    expect((await achievements.getOverview(user)).total_xp).toBe(0);
    expect(await badgesOf(user)).toEqual(['first_workout:1']);
  });

  it('gives the same XP for the same data, however often it is synced', async () => {
    const user = await newUser();
    const id = await workout(user, today, { source: 'garmin', source_id: 'a' });
    await score();
    await system(
      'UPDATE exercise_entries SET duration_minutes = 30, notes = $2 WHERE id = $1',
      [id, 'again']
    );
    await score();
    // The same run from a second source
    await workout(user, today, { source: 'strava', duration_minutes: 31 });
    await score();
    const xp = (await xpByDay(user))[today];
    expect(xp).toBeGreaterThanOrEqual(30);
    expect(xp).toBeLessThanOrEqual(31);
  });

  it('starts an existing account afresh, with its old best as the mark to beat', async () => {
    const user = await newUser(400);
    await system(
      'INSERT INTO xp_profile (user_id, started_at) VALUES ($1, now())',
      [user]
    );
    const old = [-200, -100].map((n) => addDays(today, n));
    for (const [i, day] of old.entries())
      await system(
        "UPDATE exercise_entries SET created_at = now() - interval '90 days' WHERE id = $1",
        [await workout(user, day, { distance: 5 + i })]
      );
    await workout(user, today, { distance: 5.5, duration_minutes: 60 });
    await score();
    // 6 km came before, so 5.5 km is no record.
    expect(await xpByDay(user)).toEqual({ [today]: 60 });
    const o = await achievements.getOverview(user);
    expect(o.start_day).toBe(today);
    expect(o.badges.find((b) => b.badge === 'early_supporter')).toMatchObject({
      source: 'early_supporter',
      year: new Date(Date.now() - 400 * 86_400_000).getUTCFullYear(),
    });

    await workout(user, today, {
      distance: 9,
      duration_minutes: 90,
      entry_time: '18:00',
    });
    await score();
    expect((await xpByDay(user))[today]).toBe(85);

    // A longer old run arriving later earns nothing, raises the mark, and
    // takes back the record measured against the lower one.
    await workout(user, addDays(today, -50), { distance: 20 });
    await score();
    expect(await xpByDay(user)).toEqual({ [today]: 60 });
    await workout(user, today, { duration_minutes: 1, exercise_name: 'Walk' });
    await score();
    expect((await xpByDay(user))[today]).toBe(60);
  });

  it('gives no Early Supporter badge to a new account', async () => {
    const user = await newUser(3);
    await workout(user, today);
    await score();
    expect(await badgesOf(user)).not.toContain('early_supporter:1');
  });

  it('rescores later records when an old workout is corrected', async () => {
    const user = await newUser();
    await score();
    await system('UPDATE xp_profile SET start_day = $2 WHERE user_id = $1', [
      user,
      addDays(today, -10),
    ]);
    const run = (ago: number, distance: number) =>
      workout(user, addDays(today, -ago), { distance });
    await run(8, 5);
    await run(7, 5);
    const typo = await run(5, 500);
    await run(3, 10);
    await score();
    const later = addDays(today, -3);
    const without = (await xpByDay(user))[later]!;

    await system('UPDATE exercise_entries SET distance = 5 WHERE id = $1', [
      typo,
    ]);
    await score();
    // The longest distance and the best pace.
    expect((await xpByDay(user))[later]).toBe(without + 50);
    expect(await queued(user)).toEqual([]);

    // And back again.
    await system('UPDATE exercise_entries SET distance = 500 WHERE id = $1', [
      typo,
    ]);
    await score();
    expect((await xpByDay(user))[later]).toBe(without);
  });

  it('keeps a day logged ahead queued until it begins', async () => {
    const user = await newUser();
    const tomorrow = addDays(today, 1);
    await workout(user, tomorrow);
    await score();
    expect(await queued(user)).toEqual([tomorrow]);
    expect((await xpByDay(user))[tomorrow]).toBeUndefined();
    // Held until then, so the next run does not take it again.
    const [row] = await system<{ held: boolean }>(
      `SELECT claimed_until = day::timestamp AT TIME ZONE 'UTC' AS held
         FROM xp_score_queue WHERE user_id = $1`,
      [user]
    );
    expect(row?.held).toBe(true);
  });

  it('counts supplement protein toward the protein goal', async () => {
    const user = await newUser();
    await score();
    const take = (status: string) =>
      system(
        `INSERT INTO medication_entries (user_id, entry_date, status, dose_amount_snapshot, nutrients_snapshot)
         VALUES ($1, $2, $3, 2, '{"protein": 100}')`,
        [user, today, status]
      );
    await take('skipped');
    await score();
    expect((await xpByDay(user))[today]).toBeUndefined();
    await take('taken');
    await score();
    // Two doses of 100 g against the default 150 g.
    expect((await xpByDay(user))[today]).toBe(10);
    await system('DELETE FROM medication_entries WHERE user_id = $1', [user]);
    await score();
    expect((await xpByDay(user))[today] ?? 0).toBe(0);
  });

  it('takes a session as one workout and leaves daily totals out', async () => {
    const user = await newUser();
    const [session] = await system<{ id: string }>(
      `INSERT INTO exercise_preset_entries (user_id, name, entry_date, finished_at, source)
       VALUES ($1, 'Push day', $2, now(), 'manual') RETURNING id`,
      [user, today]
    );
    for (let i = 0; i < 6; i++) {
      const id = await workout(user, today, {
        exercise_name: `Lift ${i}`,
        category: 'Strength',
        duration_minutes: 0,
        exercise_preset_entry_id: session!.id,
      });
      await system(
        `INSERT INTO exercise_entry_sets (exercise_entry_id, set_number, reps, weight, completed_at)
         SELECT $1, n, 8, 50, now() FROM generate_series(1, 2) n`,
        [id]
      );
    }
    await workout(user, today, {
      exercise_name: 'Active Calories',
      duration_minutes: 60,
      source: 'garmin',
    });
    await score();
    const { today: day, badge_progress } = await achievements.getOverview(user);
    expect(badge_progress.workouts).toBe(1);
    expect(day.parts).toEqual([
      expect.objectContaining({ rule: 'workout', xp: 36 }),
    ]);
  });

  it('scores food, water, sleep, mood, mindfulness, routines and steps once each', async () => {
    const user = await newUser();
    const [type] = await system<{ id: string }>(
      'SELECT id FROM meal_types ORDER BY user_id NULLS FIRST LIMIT 1'
    );
    await system(
      `INSERT INTO food_entries (user_id, entry_date, food_name, quantity, serving_size, protein, meal_type_id)
       VALUES ($1, $2, 'Test', 400, 100, 40, $3)`,
      [user, today, type!.id]
    );
    await system(
      'INSERT INTO water_intake_entries (user_id, entry_date, water_ml) VALUES ($1, $2, 1000), ($1, $2, 1000)',
      [user, today]
    );
    // One night from two trackers.
    await system(
      `INSERT INTO sleep_entries (user_id, entry_date, bedtime, wake_time, duration_in_seconds, time_asleep_in_seconds, source)
       SELECT $1, $2, $2::date - interval '1 hour', $2::date + interval '7 hours', 28800, 27000, s
         FROM unnest(ARRAY['garmin', 'oura']) s`,
      [user, today]
    );
    await system(
      'INSERT INTO mood_entries (user_id, entry_date, mood_value) VALUES ($1, $2, 70)',
      [user, today]
    );
    await system(
      'INSERT INTO mindfulness_sessions (user_id, entry_date, duration_seconds) VALUES ($1, $2, 300)',
      [user, today]
    );
    const [category] = await system<{ id: string }>(
      `INSERT INTO custom_categories (user_id, name, measurement_type, frequency, data_type, is_routine)
       VALUES ($1, 'Stretch', 'N/A', 'Daily', 'boolean', true) RETURNING id`,
      [user]
    );
    await clearQueue();
    await system(
      "INSERT INTO custom_measurements (user_id, category_id, value, entry_date) VALUES ($1, $2, 'true', $3)",
      [user, category!.id, today]
    );
    expect(await queued(user)).toEqual([today]);
    await system(
      'INSERT INTO check_in_measurements (user_id, entry_date, steps) VALUES ($1, $2, 9000)',
      [user, today]
    );
    await score();
    const { today: day, badge_progress } = await achievements.getOverview(user);
    expect(Object.fromEntries(day.parts.map((p) => [p.rule, p.xp]))).toEqual({
      steps: 10,
      food: 10,
      protein: 10,
      water: 5,
      sleep: 10,
      routine: 5,
      mood: 5,
      mindfulness: 5,
    });
    expect(badge_progress.well_rested).toBe(1);
  });

  it('keeps the goals a past day was scored with', async () => {
    const user = await newUser();
    const yesterday = addDays(today, -1);
    await system(
      'INSERT INTO check_in_measurements (user_id, entry_date, steps) VALUES ($1, $2, 8000)',
      [user, yesterday]
    );
    await score();
    await system(
      'INSERT INTO user_goals (user_id, goal_date, target_steps) VALUES ($1, NULL, 20000)',
      [user]
    );
    await workout(user, yesterday);
    await workout(user, today);
    await system(
      'INSERT INTO check_in_measurements (user_id, entry_date, steps) VALUES ($1, $2, 8000)',
      [user, today]
    );
    await score();
    expect(await xpByDay(user)).toEqual({ [yesterday]: 40, [today]: 30 });
  });

  it('completes weekly quests, and takes their XP back with the data', async () => {
    const user = await newUser(60);
    const monday = addDays(
      today,
      -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) - 7
    );
    const ids: string[] = [];
    for (let i = 0; i < 4; i++)
      ids.push(await workout(user, addDays(monday, i)));
    await score();
    const { days } = await achievements.getHistory(
      user,
      monday,
      addDays(monday, 6)
    );
    expect(days[3]!.quest_xp).toBeGreaterThanOrEqual(50);
    const before = await achievements.getOverview(user);
    expect(before.total_xp).toBe(
      days.reduce((sum, d) => sum + d.xp + d.quest_xp, 0)
    );
    expect(before.streak.weeks).toBe(1);

    await system('DELETE FROM exercise_entries WHERE id = $1', [ids[0]]);
    await score();
    const after = await achievements.getOverview(user);
    expect(after.streak.weeks).toBe(0);
    expect(after.total_xp).toBeLessThanOrEqual(before.total_xp - 80);
  });

  it('never scores a day that has not come', async () => {
    const user = await newUser();
    await workout(user, addDays(today, 3));
    await score();
    expect((await achievements.getOverview(user)).total_xp).toBe(0);
  });

  it('queues only what scoring reads', async () => {
    const user = await newUser();
    const id = await workout(user, today);
    await clearQueue();
    await system(
      'UPDATE exercise_entries SET calories_burned = 999, updated_at = created_at WHERE id = $1',
      [id]
    );
    await system(
      'INSERT INTO check_in_measurements (user_id, entry_date, weight) VALUES ($1, $2, 80)',
      [user, today]
    );
    expect(await queued(user)).toEqual([]);
    await system(
      'UPDATE exercise_entries SET duration_minutes = 45 WHERE id = $1',
      [id]
    );
    expect(await queued(user)).toEqual([today]);
  });

  it('never makes two diary writes wait on each other', async () => {
    const user = await newUser();
    const a = new pg.Client(connection);
    const b = new pg.Client(connection);
    await Promise.all([a.connect(), b.connect()]);
    const insert =
      'INSERT INTO water_intake_entries (user_id, entry_date, water_ml) VALUES ($1, $2, 100)';
    try {
      for (const c of [a, b]) {
        await c.query("SET lock_timeout = '2s'");
        await c.query('BEGIN');
      }
      await a.query(insert, [user, today]);
      await b.query(insert, [user, today]);
      await b.query('COMMIT');
      await a.query('COMMIT');
    } finally {
      await Promise.all([a.end(), b.end()]);
    }
    expect(await queued(user)).toEqual([today]);
  });

  it('queues the ticked days of a routine when it stops being one', async () => {
    const user = await newUser();
    const [category] = await system<{ id: string }>(
      `INSERT INTO custom_categories (user_id, name, measurement_type, frequency, data_type, is_routine)
       VALUES ($1, 'Stretch', 'yes/no', 'Daily', 'boolean', true) RETURNING id`,
      [user]
    );
    const day = addDays(today, -10);
    await system(
      `INSERT INTO custom_measurements (user_id, category_id, value, entry_date, entry_timestamp)
       VALUES ($1, $2, 'true', $3, now())`,
      [user, category!.id, day]
    );
    await clearQueue();
    await system(
      'UPDATE custom_categories SET is_routine = false WHERE id = $1',
      [category!.id]
    );
    expect(await queued(user)).toEqual([day]);
  });

  it('queues the ticked days of a routine when it is deleted', async () => {
    const user = await newUser();
    const [category] = await system<{ id: string }>(
      `INSERT INTO custom_categories (user_id, name, measurement_type, frequency, data_type, is_routine)
       VALUES ($1, 'Stretch', 'yes/no', 'Daily', 'boolean', true) RETURNING id`,
      [user]
    );
    const day = addDays(today, -10);
    await system(
      `INSERT INTO custom_measurements (user_id, category_id, value, entry_date, entry_timestamp)
       VALUES ($1, $2, 'true', $3, now())`,
      [user, category!.id, day]
    );
    await clearQueue();
    await system('DELETE FROM custom_categories WHERE id = $1', [category!.id]);
    expect(await queued(user)).toEqual([day]);
  });

  it('keeps the rescore mark for a run that reads it after the switch went off', async () => {
    const user = await newUser();
    await workout(user, addDays(today, -5));
    await score();
    const mark = async () =>
      (
        await system<{ rescore_from: string | null }>(
          'SELECT rescore_from FROM xp_profile WHERE user_id = $1',
          [user]
        )
      )[0]!.rescore_from;
    await system('UPDATE global_settings SET enable_achievements = FALSE');
    try {
      await achievements.scorePerson(user, []);
      expect(await mark()).not.toBeNull();
    } finally {
      await system('UPDATE global_settings SET enable_achievements = TRUE');
    }
    await achievements.scorePerson(user, []);
    expect(await mark()).toBeNull();
  });

  // The admin switch moves after a run has read the mark, before it saves.
  it.each([
    ['switched off again', [false]],
    ['switched off and on again', [false, true]],
    ['switched back on', [true]],
  ])('keeps the rescore mark when %s during a run', async (name, moves) => {
    const user = await newUser();
    await workout(user, addDays(today, -5));
    await score();
    const turn = (on: boolean) =>
      system('UPDATE global_settings SET enable_achievements = $1', [on]);
    await turn(false);
    // A run can also start while it is still off.
    if (name !== 'switched back on') await turn(true);
    const read = goalService.getUserGoalsForRange;
    const spy = vi
      .spyOn(goalService, 'getUserGoalsForRange')
      .mockImplementationOnce(async (...args) => {
        for (const on of moves) await turn(on);
        return read(...args);
      });
    try {
      await achievements.scorePerson(user, []);
      expect(spy).toHaveBeenCalled();
      // Read before the switch is restored, which would mark it again.
      const [profile] = await system<{ rescore_from: string | null }>(
        'SELECT rescore_from FROM xp_profile WHERE user_id = $1',
        [user]
      );
      expect(profile!.rescore_from).not.toBeNull();
    } finally {
      spy.mockRestore();
      await turn(true);
    }
  });

  it('queues nothing while switched off and catches up once on again', async () => {
    const user = await newUser();
    await workout(user, addDays(today, -5));
    await score();
    await clearQueue();
    await system('UPDATE global_settings SET enable_achievements = FALSE');
    try {
      await workout(user, today);
      expect(await queued(user)).toEqual([]);
      expect(await score()).toBe(0);
    } finally {
      await system('UPDATE global_settings SET enable_achievements = TRUE');
    }
    await score();
    expect(await xpByDay(user)).toEqual({
      [addDays(today, -5)]: 30,
      [today]: 30,
    });
    const [profile] = await system(
      'SELECT rescore_from FROM xp_profile WHERE user_id = $1',
      [user]
    );
    expect(profile!.rescore_from).toBeNull();
  });

  it('lets an account with scored data be deleted, and skips what it leaves queued', async () => {
    const user = await newUser();
    const id = await workout(user, today);
    await system(
      'INSERT INTO exercise_entry_sets (exercise_entry_id, set_number, reps) VALUES ($1, 1, 5)',
      [id]
    );
    await system(
      'INSERT INTO water_intake_entries (user_id, entry_date, water_ml) VALUES ($1, $2, 100)',
      [user, today]
    );
    await system(
      'INSERT INTO daily_health_metrics (user_id, entry_date, source_provider, total_steps) VALUES ($1, $2, $3, 5000)',
      [user, today, 'garmin']
    );
    await achievements.joinLeaderboard(user, handleFor(user));
    await score();
    await system('DELETE FROM public."user" WHERE id = $1', [user]);
    expect(await queued(user)).toEqual([today]);
    await score();
    expect(await queued(user)).toEqual([]);
    for (const table of ['xp_daily', 'xp_profile', 'user_badges', 'xp_bests'])
      expect(
        await system(`SELECT 1 FROM ${table} WHERE user_id = $1`, [user])
      ).toEqual([]);
  });

  it('lets nobody write their own XP', async () => {
    const user = await newUser();
    await workout(user, today);
    await score();
    const client = await getClient(user, user);
    try {
      expect(
        (await client.query('UPDATE xp_daily SET xp = 999')).rowCount
      ).toBe(0);
      await expect(
        client.query(
          "INSERT INTO user_badges (user_id, badge, earned_on) VALUES ($1, 'workouts', now())",
          [user]
        )
      ).rejects.toThrow(/row-level security/);
    } finally {
      client.release();
    }
  });

  it('shows the leaderboard to its members only, and only its members', async () => {
    const [ann, ben, outsider, blocked, hidden] = await Promise.all(
      Array.from({ length: 5 }, () => newUser(0))
    );
    await workout(ann!, today, { duration_minutes: 40 });
    await workout(ben!, today, { duration_minutes: 20 });
    await workout(outsider!, today);
    await score();
    for (const [id, name] of [
      [ann, 'ann_lb'],
      [ben, 'ben_lb'],
      [blocked, 'blocked_lb'],
      [hidden, 'hidden_lb'],
    ] as const)
      await achievements.joinLeaderboard(id!, name);
    await system(
      'UPDATE xp_leaderboard_members SET hidden = TRUE WHERE user_id = $1',
      [hidden]
    );
    await system(
      "INSERT INTO social_blocks (user_id, target_id, kind) VALUES ($1, $2, 'block')",
      [ann, blocked]
    );

    const mine = await achievements.getLeaderboard(ann!, 'month');
    expect(mine.rows.map((r) => [r.rank, r.handle, r.xp, r.is_me])).toEqual([
      [1, 'ann_lb', 40, true],
      [2, 'ben_lb', 20, false],
    ]);
    expect(JSON.stringify(mine)).not.toContain(ben);
    await expect(
      achievements.getLeaderboard(outsider!, 'week')
    ).rejects.toMatchObject({ status: 403, code: 'NOT_ON_LEADERBOARD' });

    const read = async (target: string, actor: string) => {
      const client = await getClient(target, actor);
      try {
        return (
          await client.query('SELECT * FROM xp_leaderboard($1, $2)', [
            today,
            today,
          ])
        ).rows;
      } finally {
        client.release();
      }
    };
    expect(await read(ann!, ann!)).toHaveLength(2);
    // Acting for a member shows nothing, whether or not the delegate joined.
    expect(await read(ann!, outsider!)).toEqual([]);
    expect(await read(ann!, ben!)).toEqual([]);
    expect(await read(hidden!, hidden!)).toEqual([]);

    await achievements.leaveLeaderboard(ben!);
    expect(await read(ann!, ann!)).toHaveLength(1);
  });

  const joinSocial = (id: string, handle: string) =>
    system(
      `INSERT INTO social_profiles (user_id, handle, display_name)
       VALUES ($1, $2, 'Someone')`,
      [id, handle]
    );
  const boardHandle = async (id: string) =>
    (
      await system(
        'SELECT handle FROM xp_leaderboard_members WHERE user_id = $1',
        [id]
      )
    )[0]?.handle;

  it('gives a handle one owner across Social and the leaderboard', async () => {
    const [first, second] = [await newUser(), await newUser()];
    const social = handleFor(first);
    const typed = handleFor(second);
    await joinSocial(first, social);
    await expect(
      achievements.joinLeaderboard(second, social)
    ).rejects.toMatchObject({ status: 409, code: 'HANDLE_TAKEN' });
    await achievements.joinLeaderboard(second, typed);
    // Held on the board only, and still taken in Social.
    await expect(
      system('UPDATE social_profiles SET handle = $2 WHERE user_id = $1', [
        first,
        typed,
      ])
    ).rejects.toMatchObject({
      code: '23505',
      constraint: 'uq_social_profiles_handle',
    });
    await expect(
      achievements.joinLeaderboard(first, typed)
    ).resolves.toBeUndefined();
    expect(await boardHandle(first)).toBe(social);
  });

  it('keeps the board handle in step with Social', async () => {
    const user = await newUser();
    await expect(
      achievements.joinLeaderboard(user, undefined)
    ).rejects.toMatchObject({ code: 'HANDLE_REQUIRED' });
    await achievements.joinLeaderboard(user, handleFor(user));
    const social = `s${handleFor(user)}`;
    await joinSocial(user, social);
    expect(await boardHandle(user)).toBe(social);
    await system('UPDATE social_profiles SET handle = $2 WHERE user_id = $1', [
      user,
      `${social}_2`,
    ]);
    expect(await boardHandle(user)).toBe(`${social}_2`);
    await system('DELETE FROM social_profiles WHERE user_id = $1', [user]);
    expect(await boardHandle(user)).toBe(`${social}_2`);
  });

  it('takes the Social handle even when a join sends another', async () => {
    const user = await newUser();
    const social = handleFor(user);
    await joinSocial(user, social);
    // As a join that read no profile would write it.
    await system(
      'INSERT INTO xp_leaderboard_members (user_id, handle) VALUES ($1, $2)',
      [user, `t${social}`]
    );
    expect(await boardHandle(user)).toBe(social);
  });

  it('queues the day when a workout moves to another exercise or a night gains a score', async () => {
    const user = await newUser();
    const id = await workout(user, today);
    await system(
      "INSERT INTO sleep_entries (user_id, entry_date, bedtime, wake_time, duration_in_seconds, source) VALUES ($1, $2, now() - interval '8 hours', now(), 28800, 'manual')",
      [user, today]
    );
    await score();
    const [other] = await system<{ id: string }>(
      "INSERT INTO exercises (user_id, name, category, source) VALUES ($1, 'Other', 'Cardio', 'manual') RETURNING id",
      [user]
    );
    await clearQueue();
    await system('UPDATE exercise_entries SET exercise_id = $2 WHERE id = $1', [
      id,
      other!.id,
    ]);
    expect(await queued(user)).toEqual([today]);
    await clearQueue();
    await system(
      'UPDATE sleep_entries SET sleep_score = 80 WHERE user_id = $1',
      [user]
    );
    expect(await queued(user)).toEqual([today]);
  });

  it('keeps a child account off the leaderboard', async () => {
    const [parent, child] = [await newUser(), await newUser()];
    const makeChild = async () => {
      await system(
        "INSERT INTO child_accounts (child_user_id, ends_at, dob_editable_until) VALUES ($1, now() + interval '5 years', now())",
        [child]
      );
      await system(
        "INSERT INTO child_account_parents (child_user_id, parent_user_id, parent_email, status) VALUES ($1, $2, 'p@example.test', 'active')",
        [child, parent]
      );
    };
    // Already a member when the account becomes a child's: no longer listed.
    await achievements.joinLeaderboard(child, 'kid_lb');
    await achievements.joinLeaderboard(parent, 'parent_lb');
    const names = async () =>
      (await achievements.getLeaderboard(parent, 'week')).rows.map(
        (r) => r.handle
      );
    expect(await names()).toContain('kid_lb');
    await makeChild();
    expect(await names()).not.toContain('kid_lb');
    await expect(
      achievements.joinLeaderboard(child, 'kid_lb')
    ).rejects.toMatchObject({ code: 'CHILD_ACCOUNT' });
  });

  describe('limited events', () => {
    const ids: string[] = [];
    const event = (over: Partial<AwardEvent> = {}): AwardEvent => {
      const e: AwardEvent = {
        id: `test-${randomUUID()}`,
        active: true,
        title: 'Test event',
        description: 'Move.',
        starts: addDays(today, -3),
        ends: addDays(today, 3),
        goal: 'workouts',
        target: 1,
        icon: 'star',
        color: 'blue',
        ...over,
      };
      ids.push(e.id);
      return e;
    };
    const stored = async (id: string) =>
      (
        await system<{ title: string; active: boolean }>(
          'SELECT title, active FROM award_events WHERE id = $1',
          [id]
        )
      )[0];
    afterAll(() =>
      system('DELETE FROM award_events WHERE id = ANY($1::text[])', [ids])
    );

    it('gives a badge and no XP, and takes it back with its data', async () => {
      const running = event();
      const later = event({
        starts: addDays(today, 5),
        ends: addDays(today, 9),
      });
      const missed = event({
        starts: addDays(today, -20),
        ends: addDays(today, -10),
      });
      const off = event({ active: false });
      await repository.saveEvents([running, later, missed, off], true);
      const user = await newUser();
      const id = await workout(user, today);
      await workout(user, addDays(today, -15));
      await score();

      const overview = await achievements.getOverview(user);
      const badge = overview.badges.find((b) => b.source === 'event');
      expect(badge).toMatchObject({
        badge: `event:${running.id}`,
        earned_on: today,
        year: Number(running.ends.slice(0, 4)),
        event: { title: 'Test event', icon: 'star', color: 'blue' },
      });
      expect(overview.badges.filter((b) => b.source === 'event')).toHaveLength(
        1
      );
      expect(await xpByDay(user)).toEqual({
        [today]: 30,
        [addDays(today, -15)]: 30,
      });

      const mine = (await achievements.getEvents(user)).events.filter((e) =>
        ids.includes(e.id)
      );
      expect(mine.map((e) => [e.id, e.state, e.progress, e.earned_on])).toEqual(
        [
          [running.id, 'running', 1, today],
          [later.id, 'upcoming', 0, null],
          [missed.id, 'ended', 1, null],
        ]
      );

      await system('DELETE FROM exercise_entries WHERE id = $1', [id]);
      await score();
      expect(await badgesOf(user)).not.toContain(`event:${running.id}:1`);
    });

    it('keeps a badge when its event is called off', async () => {
      const running = event();
      await repository.saveEvents([running], true);
      const user = await newUser();
      const id = await workout(user, today);
      await score();
      await repository.saveEvents([{ ...running, active: false }], true);
      await system('DELETE FROM exercise_entries WHERE id = $1', [id]);
      await score();
      expect(await badgesOf(user)).toContain(`event:${running.id}:1`);
    });

    it('stops changing once it has started, and the shipped copy never overrides', async () => {
      const started = event();
      const ahead = event({
        starts: addDays(today, 5),
        ends: addDays(today, 9),
      });
      await repository.saveEvents([started, ahead], true);
      await repository.saveEvents(
        [
          { ...started, title: 'Changed', active: false },
          { ...ahead, title: 'Changed' },
        ],
        true
      );
      expect(await stored(started.id)).toEqual({
        title: 'Test event',
        active: false,
      });
      expect(await stored(ahead.id)).toEqual({
        title: 'Changed',
        active: true,
      });
      await repository.saveEvents([started], false);
      expect(await stored(started.id)).toMatchObject({ active: false });
    });
  });

  it('hides a member who turned Achievements off on every app', async () => {
    const [off, on] = [await newUser(), await newUser()];
    for (const id of [off, on]) {
      await system(
        `INSERT INTO user_preferences (user_id) SELECT $1::uuid
          WHERE NOT EXISTS (SELECT 1 FROM user_preferences WHERE user_id = $1)`,
        [id]
      );
      await achievements.joinLeaderboard(id, handleFor(id));
    }
    const seen = async () =>
      (await achievements.getLeaderboard(on, 'week')).rows.map((r) => r.handle);
    const name = handleFor(off);
    await updateFeatureChoices(off, { web: { achievements: false } });
    expect(await seen()).toContain(name);
    await updateFeatureChoices(off, { mobile: { achievements: false } });
    expect(await seen()).not.toContain(name);
    // Joining again while it is off everywhere stays off the board.
    await achievements.joinLeaderboard(off, name);
    expect(await seen()).not.toContain(name);
    // Back to the default in one app.
    await updateFeatureChoices(off, { web: { achievements: null } });
    expect(await seen()).toContain(name);
  });

  it('attaches only an award the author has to a Social post', async () => {
    const [user, other] = [await newUser(), await newUser()];
    await workout(user, today);
    await score();
    const attach = async (userId: string, badge?: string) => {
      const client = await getClient(userId);
      try {
        return (
          await buildAttachment(client, userId, {
            kind: 'award',
            badge,
            tier: 1,
          })
        ).snapshot;
      } finally {
        client.release();
      }
    };
    expect(await attach(user, 'first_workout')).toMatchObject({
      kind: 'award',
      name: 'First Workout',
      badge: 'first_workout',
      date: today,
      level: 1,
    });
    expect(await attach(user)).toMatchObject({ name: 'Level 1', badge: null });
    await expect(attach(other, 'first_workout')).rejects.toMatchObject({
      status: 404,
    });
    const [check] = await system<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conname = 'social_post_attachments_kind_check'`
    );
    expect(check!.def).toContain('award');
  });

  it('marks a level seen no higher than it is', async () => {
    const user = await newUser();
    for (const day of daysInRange(addDays(today, -3), today))
      await workout(user, day, { duration_minutes: 60 });
    await score();
    await achievements.markSeen(user, {
      level: 50,
      badges: [{ badge: 'first_workout', tier: 1 }],
    });
    const o = await achievements.getOverview(user);
    expect(o.last_seen_level).toBe(o.level.level);
    expect(o.badges.find((b) => b.badge === 'first_workout')?.seen).toBe(true);
  });

  it('can run its migration again without giving anyone a new start', async () => {
    const user = await newUser(10);
    await workout(user, addDays(today, -4));
    await score();
    const sql = await readFile(
      path.resolve(
        __dirname,
        '../db/migrations/20261228220000_create_achievements.sql'
      ),
      'utf8'
    );
    await system(sql);
    expect((await achievements.getOverview(user)).start_day).toBe(
      addDays(today, -10)
    );
  });
});
