/**
 * The weekly zone 2 trend against real tables: heart rate from the track and
 * from the day's samples, walking laps left out, and other people's runs,
 * unlabelled runs and older runs not counted.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { addDays, startOfWeek, todayInZone } from '@workspace/shared';
import { endPool } from '../db/poolManager.js';
import zone2TrendService from '../services/zone2TrendService.js';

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

describe.runIf(RUN)('zone 2 trend', () => {
  const db = ownerClient();
  const userId = randomUUID();
  const otherUserId = randomUUID();
  const linkedUserId = randomUUID();
  // A Monday three weeks back, so no run falls on a later day than today.
  const thisWeek = startOfWeek(todayInZone('UTC'));
  const monday = addDays(thisWeek, -21);

  /** Bpm each minute: a walk, then `running`, the minutes from the run on. */
  const heartRates = (day: string, running: number[]) =>
    [...Array<number>(5).fill(90), ...running].map((bpm, minute) => ({
      at: new Date(
        Date.parse(`${day}T10:00:00Z`) + minute * 60_000
      ).toISOString(),
      bpm,
    }));

  const addRun = async (
    owner: string,
    day: string,
    options: {
      track?: number[];
      labelled?: boolean;
      name?: string;
      link?: string;
    } = {}
  ) => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO exercise_entries
         (id, user_id, duration_minutes, calories_burned, entry_date,
          entry_time, record_timezone, exercise_name, source, distance,
          calorie_link_id)
       VALUES ($1, $2, 15, 200, $3, '10:00', 'UTC', $4, 'garmin', 2, $5)`,
      [id, owner, day, options.name ?? 'Running', options.link ?? null]
    );
    const start = Date.parse(`${day}T10:00:00Z`);
    for (const [index, type, from, to] of [
      [1, 'warmup', 0, 5],
      [2, 'active', 5, 15],
    ] as const) {
      await db.query(
        `INSERT INTO exercise_entry_laps
           (user_id, exercise_entry_id, entry_date, lap_index, start_time,
            end_time, duration_seconds, distance_meters, lap_type)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 1000, $8)`,
        [
          owner,
          id,
          day,
          index,
          new Date(start + from * 60_000),
          new Date(start + to * 60_000),
          (to - from) * 60,
          options.labelled === false ? null : type,
        ]
      );
    }
    if (options.track) {
      await db.query(
        `INSERT INTO exercise_entry_gps_points
           (user_id, exercise_entry_id, entry_date, points)
         VALUES ($1, $2, $3, $4)`,
        [
          owner,
          id,
          day,
          JSON.stringify(
            heartRates(day, options.track).map(({ at, bpm }) => ({
              t: at,
              lat: 0,
              lng: 0,
              hr: bpm,
            }))
          ),
        ]
      );
    }
    return id;
  };

  beforeAll(async () => {
    await db.connect();
    for (const id of [userId, otherUserId, linkedUserId]) {
      await db.query(
        `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
         VALUES ($1, 'Test', $2, true, now(), now())`,
        [id, `${id}@example.test`]
      );
      // Zone 2 of a max heart rate of 190 is 114 to 132 bpm.
      await db.query(
        `INSERT INTO user_preferences (user_id, max_heart_rate, timezone)
         VALUES ($1, 190, 'UTC')
         ON CONFLICT (user_id) DO UPDATE
           SET max_heart_rate = 190, timezone = 'UTC'`,
        [id]
      );
    }
    // Eight minutes in zone 2, two above; the walk does not count as below.
    await addRun(userId, addDays(monday, 1), {
      track: [...Array<number>(8).fill(120), 150, 150, 150],
    });
    // The Sunday of the same week, from the day's samples: all in zone 2.
    const sunday = addDays(monday, 6);
    await addRun(userId, sunday);
    await db.query(
      `INSERT INTO health_metric_samples
         (user_id, metric, entry_date, source_provider, samples)
       VALUES ($1, 'heart_rate', $2, 'garmin', $3)`,
      [
        userId,
        sunday,
        JSON.stringify(
          heartRates(sunday, Array<number>(11).fill(125)).map(
            ({ at, bpm }) => ({ t: at, bpm })
          )
        ),
      ]
    );
    const hard = Array<number>(11).fill(170);
    await addRun(otherUserId, addDays(monday, 1), { track: hard });
    await addRun(userId, addDays(monday, 2), { track: hard, labelled: false });
    await addRun(userId, addDays(monday, 2), { track: hard, name: 'Cycling' });
    await addRun(userId, addDays(monday, -7 * 12), { track: hard });
    // Both entries of one linked workout, and a run of its own.
    const link = randomUUID();
    const easy = Array<number>(11).fill(120);
    await addRun(linkedUserId, addDays(monday, 1), { track: easy, link });
    await addRun(linkedUserId, addDays(monday, 1), { track: easy, link });
    await addRun(linkedUserId, addDays(monday, 3), { track: easy });
  });

  afterAll(async () => {
    await db.query('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [
      [userId, otherUserId, linkedUserId],
    ]);
    await db.end();
    await endPool();
  });

  it('adds up the measured runs of each week', async () => {
    const trend = await zone2TrendService.getZone2Trend(userId, 6, 1);
    expect(trend.range).toEqual({ lowerBpm: 114, upperBpm: 132 });
    expect(trend.weeks.map((week) => week.weekStart)).toEqual(
      [-35, -28, -21, -14, -7, 0].map((days) => addDays(thisWeek, days))
    );
    expect(trend.weeks[2]).toEqual({
      weekStart: monday,
      runs: 2,
      inZonePercent: 90,
      abovePercent: 10,
      belowPercent: 0,
    });
    expect(trend.weeks.filter((week) => week.runs > 0)).toHaveLength(1);
  });

  it('counts the two entries of a linked workout once', async () => {
    const trend = await zone2TrendService.getZone2Trend(linkedUserId, 6, 1);
    expect(trend.weeks[2]?.runs).toBe(2);
  });

  it('puts the Sunday run in the next week when weeks start on Sunday', async () => {
    const trend = await zone2TrendService.getZone2Trend(userId, 6, 0);
    expect(
      trend.weeks.filter((week) => week.runs > 0).map((w) => w.inZonePercent)
    ).toEqual([80, 100]);
  });
});
