/**
 * Saved walking loads against a real database: each change that can alter a
 * day's walking (a later sync, a workout, a deleted source, a timezone) is
 * seen on the next read, unchanged days are not worked out again, and the
 * table is the owner's alone.
 *
 * Skipped unless a test database is reachable.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays } from '@workspace/shared';
import { endPool, withFixedActor } from '../db/poolManager.js';
import { getDailyScores } from '../services/dailyScoresService.js';
import { clearWalkingLoadMemory } from '../services/walkingLoadCache.js';
import { getDailyWalkingLoads } from '../services/walkingLoadService.js';

function ownerClient() {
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
  if (process.env.SKIP_RLS_MATRIX === '1') return false;
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  if (!/(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? ''))
    return false;
  const probe = ownerClient();
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await isDbReachable();

describe.runIf(RUN)('saved walking loads', () => {
  const db = ownerClient();
  const userId = randomUUID();
  const otherId = randomUUID();
  const START = '2026-10-01';
  const END = '2026-10-05';

  /** `minutes` of brisk walking from `hour`:00 UTC. */
  const walk = async (
    day: string,
    minutes: number,
    { hour = 9, source = 'garmin' } = {}
  ) => {
    const samples = Array.from({ length: minutes }, (_, i) => ({
      t: new Date(Date.parse(`${day}T00:00:00Z`) + (hour * 60 + i) * 60_000),
      steps: 110,
      seconds: 60,
    }));
    await db.query(
      `INSERT INTO health_metric_samples
         (user_id, metric, entry_date, source_provider, samples)
       VALUES ($1, 'steps', $2, $3, $4)
       ON CONFLICT ON CONSTRAINT uq_health_metric_samples
       DO UPDATE SET samples = EXCLUDED.samples`,
      [userId, day, source, JSON.stringify(samples)]
    );
  };
  const loads = async () =>
    Object.fromEntries(
      (await getDailyWalkingLoads(userId, START, END, 'UTC')).map((d) => [
        d.day,
        Math.round(d.load),
      ])
    );
  const saved = async () =>
    (
      await db.query<{ kind: string; day: string; load: number; at: string }>(
        `SELECT kind, TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
                walking_load AS load, updated_at::text AS at
         FROM daily_walking_loads WHERE user_id = $1
         ORDER BY kind, entry_date`,
        [userId]
      )
    ).rows;

  beforeAll(async () => {
    await db.connect();
    for (const id of [userId, otherId]) {
      await db.query(
        'INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)',
        [id, 'Walking load', `${id}@example.test`]
      );
    }
  });
  beforeEach(async () => {
    clearWalkingLoadMemory();
    for (const table of [
      'daily_walking_loads',
      'health_metric_samples',
      'exercise_entries',
    ]) {
      await db.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
    }
    await walk('2026-10-01', 10);
    await walk('2026-10-03', 20);
  });
  afterAll(async () => {
    await db.query('DELETE FROM "user" WHERE id = ANY($1)', [
      [userId, otherId],
    ]);
    await db.end();
    await endPool();
  });

  // Without the memory the table answers, as after a restart.
  it.each([
    ['memory', () => {}],
    ['the table', clearWalkingLoadMemory],
  ])(
    'uses saved days from %s and works out only a changed one',
    async (_layer, between) => {
      expect(await loads()).toEqual({ '2026-10-01': 20, '2026-10-03': 40 });
      const first = await saved();
      expect(first.map((row) => row.day)).toEqual(['2026-10-01', '2026-10-03']);

      between();
      await walk('2026-10-03', 30);
      expect(await loads()).toEqual({ '2026-10-01': 20, '2026-10-03': 60 });
      const second = await saved();
      expect(second[0]).toEqual(first[0]);
      expect(second[1]!.at).not.toBe(first[1]!.at);
    }
  );

  it('sees a second source, a new day and a deleted source', async () => {
    await loads();
    await walk('2026-10-03', 45, { source: 'phone' });
    await walk('2026-10-04', 5);
    expect(await loads()).toEqual({
      '2026-10-01': 20,
      '2026-10-03': 90,
      '2026-10-04': 10,
    });
    await db.query(
      `DELETE FROM health_metric_samples
       WHERE user_id = $1 AND source_provider = 'garmin'`,
      [userId]
    );
    expect(await loads()).toEqual({ '2026-10-03': 90 });
    // Nothing worked out from deleted steps is kept.
    expect((await saved()).map((row) => row.day)).toEqual(['2026-10-03']);
  });

  it('follows a workout that is added, moved and deleted', async () => {
    await loads();
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO exercise_entries
         (user_id, exercise_name, entry_date, entry_time, record_timezone,
          duration_minutes, calories_burned)
       VALUES ($1, 'Walk', '2026-10-03', '09:00:00', 'UTC', 10, 50)
       RETURNING id`,
      [userId]
    );
    expect((await loads())['2026-10-03']).toBe(20);
    await db.query(
      'UPDATE exercise_entries SET entry_time = $2 WHERE id = $1',
      [rows[0]!.id, '15:00:00']
    );
    expect((await loads())['2026-10-03']).toBe(40);
    await db.query(
      'UPDATE exercise_entries SET entry_time = $2 WHERE id = $1',
      [rows[0]!.id, '09:00:00']
    );
    expect((await loads())['2026-10-03']).toBe(20);
    await db.query('DELETE FROM exercise_entries WHERE id = $1', [rows[0]!.id]);
    expect((await loads())['2026-10-03']).toBe(40);
  });

  it('gives Strain the same answer from saved history as from none', async () => {
    for (let i = 1; i <= 20; i++) await walk(addDays(END, -i), 60 + i);
    // Late enough to fall on the next day once the timezone changes.
    await walk(END, 30, { hour: 23 });
    const strainOf = async () => (await getDailyScores(userId, END)).strain;
    const fresh = async () => {
      clearWalkingLoadMemory();
      await db.query('DELETE FROM daily_walking_loads WHERE user_id = $1', [
        userId,
      ]);
      return strainOf();
    };

    const first = await strainOf();
    expect(first.status).toBe('ok');
    expect(await strainOf()).toEqual(first);
    // Steps stored under the next day's row can belong to this one.
    await walk(addDays(END, -3), 400);
    const changed = await strainOf();
    expect(changed.anchor).not.toBe(first.anchor);
    expect(changed).toEqual(await fresh());

    await db.query(
      `INSERT INTO user_preferences (user_id, timezone) VALUES ($1, 'Asia/Tokyo')
       ON CONFLICT (user_id) DO UPDATE SET timezone = EXCLUDED.timezone`,
      [userId]
    );
    const moved = await strainOf();
    expect(moved.raw).not.toBe(changed.raw);
    expect(moved).toEqual(await fresh());
    await db.query(
      'UPDATE user_preferences SET timezone = $2 WHERE user_id = $1',
      [userId, 'UTC']
    );
  });

  it('can be read twice at once', async () => {
    const [a, b] = await Promise.all([loads(), loads()]);
    expect(a).toEqual(b);
    expect(await saved()).toHaveLength(2);
  });

  it('keeps nothing when someone else is acting', async () => {
    await withFixedActor(otherId, () => loads());
    expect(await saved()).toEqual([]);
  });
});
