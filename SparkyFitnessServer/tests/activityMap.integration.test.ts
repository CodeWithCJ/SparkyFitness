/**
 * Activity map — integration test.
 *
 * Drives `getActivityMap` against a real database through the RLS-enforced
 * client, for what a mock cannot prove: the owner-only policy, the cascade from
 * a track to its line, the revision that notices a corrected track, the linked
 * duplicate rule and the paging. It seeds and deletes only its own synthetic
 * `@example.test` users, and SKIPS when no database is reachable.
 */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ACTIVITY_MAP_PAGE_SIZE,
  activityMapResponseSchema,
  addDays,
  decodeMapLine,
} from '@workspace/shared';
import { endPool, getClient, getSystemClient } from '../db/poolManager.js';
import {
  backfillActivityMapLines,
  getActivityMap,
} from '../services/activityMapService.js';

async function dbReachable(): Promise<boolean> {
  if (process.env.SKIP_RLS_MATRIX === '1') return false;
  if (
    !process.env.SPARKY_FITNESS_APP_DB_USER ||
    !process.env.SPARKY_FITNESS_DB_HOST
  ) {
    return false;
  }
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
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await dbReachable();

const OWNER = '00000000-0000-4000-c000-00000000a3a1';
const HELPER = '00000000-0000-4000-c000-00000000a3b2';
const PEOPLE = [OWNER, HELPER];
const entryId = (n: number) =>
  `00000000-0000-4000-d000-${String(n).padStart(12, '0')}`;

const track = (lat: number) =>
  JSON.stringify(
    Array.from({ length: 50 }, (_, i) => ({
      t: new Date(Date.UTC(2026, 0, 1, 7, 0, i * 5)).toISOString(),
      lat,
      lon: -74 + i * 0.0002,
    }))
  );

async function asSystem<T>(
  run: (sys: Awaited<ReturnType<typeof getSystemClient>>) => Promise<T>
): Promise<T> {
  const sys = await getSystemClient();
  try {
    return await run(sys);
  } finally {
    sys.release();
  }
}

const addRun = (
  n: number,
  { day = '2026-05-01', name = 'Morning run', source = 'garmin', lat = 40 } = {}
) =>
  asSystem(async (sys) => {
    await sys.query(
      `INSERT INTO public.exercise_entries
         (id, user_id, exercise_name, entry_date, duration_minutes,
          calories_burned, source)
       VALUES ($1, $2, $3, $4, 30, 300, $5)`,
      [entryId(n), OWNER, name, day, source]
    );
    await sys.query(
      `INSERT INTO public.exercise_entry_gps_points
         (user_id, exercise_entry_id, entry_date, points)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [OWNER, entryId(n), day, track(lat)]
    );
  });

const clearEntries = () =>
  asSystem((sys) =>
    sys.query('DELETE FROM public.exercise_entries WHERE user_id = ANY($1)', [
      PEOPLE,
    ])
  );
const clearPeople = () =>
  asSystem((sys) =>
    sys.query('DELETE FROM public."user" WHERE id = ANY($1)', [PEOPLE])
  );
const storedLines = () =>
  asSystem(async (sys) => {
    const { rows } = await sys.query(
      `SELECT exercise_entry_id FROM public.exercise_entry_map_lines
       WHERE user_id = $1`,
      [OWNER]
    );
    return rows.length;
  });

describe.runIf(RUN)('activity map against Postgres', () => {
  beforeAll(async () => {
    await clearEntries();
    await clearPeople();
    await asSystem(async (sys) => {
      for (const id of PEOPLE) {
        await sys.query(
          'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
          [id, `map-${id}@example.test`]
        );
      }
    });
  });
  beforeEach(clearEntries);
  afterAll(async () => {
    await clearEntries();
    await clearPeople();
    await endPool();
  });

  it('shows a run as soon as it is saved, in the shape the contract promises', async () => {
    await addRun(1);
    const map = await getActivityMap(OWNER, {});
    expect(activityMapResponseSchema.parse(map)).toEqual(map);
    expect(map.pending_count).toBe(0);
    expect(map.activities).toMatchObject([
      {
        exercise_entry_id: entryId(1),
        entry_date: '2026-05-01',
        name: 'Morning run',
        sport: 'running',
        source: 'garmin',
      },
    ]);
    expect(map.activities[0]!.distance_km).toBeCloseTo(0.83, 1);
  });

  it('keeps the lines from everyone else, a helper acting for the owner included', async () => {
    await addRun(1);
    await getActivityMap(OWNER, {});
    expect((await getActivityMap(HELPER, {})).activities).toEqual([]);

    const delegated = await getClient(OWNER, HELPER);
    try {
      const { rows } = await delegated.query(
        'SELECT 1 FROM public.exercise_entry_map_lines'
      );
      expect(rows).toEqual([]);
    } finally {
      delegated.release();
    }
  });

  it('drops the line with its run or its track, and follows a corrected track', async () => {
    await addRun(1);
    await addRun(2);
    await getActivityMap(OWNER, {});
    expect(await storedLines()).toBe(2);

    await asSystem((sys) =>
      sys.query(
        `UPDATE public.exercise_entry_gps_points SET points = $2::jsonb
         WHERE exercise_entry_id = $1`,
        [entryId(1), track(41)]
      )
    );
    const corrected = (await getActivityMap(OWNER, {})).activities.find(
      (activity) => activity.exercise_entry_id === entryId(1)
    );
    expect(decodeMapLine(corrected!.lines[0]!)[0]!.lat).toBe(41);

    await asSystem((sys) =>
      sys.query('DELETE FROM public.exercise_entries WHERE id = $1', [
        entryId(1),
      ])
    );
    expect(await storedLines()).toBe(1);
    await asSystem((sys) =>
      sys.query(
        'DELETE FROM public.exercise_entry_gps_points WHERE exercise_entry_id = $1',
        [entryId(2)]
      )
    );
    expect(await storedLines()).toBe(0);
  });

  it('draws a run from two linked sources once', async () => {
    await addRun(1, { source: 'garmin' });
    await addRun(2, { source: 'manual' });
    expect((await getActivityMap(OWNER, {})).activities).toHaveLength(2);
    await asSystem((sys) =>
      sys.query(
        `UPDATE public.exercise_entries SET calorie_link_id = $2
         WHERE id = ANY($1)`,
        [[entryId(1), entryId(2)], entryId(99)]
      )
    );
    expect(
      (await getActivityMap(OWNER, {})).activities.map(
        (activity) => activity.exercise_entry_id
      )
    ).toEqual([entryId(1)]);
  });

  it('filters by day and sport', async () => {
    await addRun(1, { day: '2025-12-31' });
    await addRun(2, { day: '2026-01-01' });
    await addRun(3, { day: '2026-06-01', name: 'Evening bike ride' });
    const ids = async (query: Parameters<typeof getActivityMap>[1]) =>
      (await getActivityMap(OWNER, query)).activities.map(
        (activity) => activity.exercise_entry_id
      );
    expect(await ids({ from: '2026-01-01' })).toEqual([entryId(3), entryId(2)]);
    expect(await ids({ to: '2025-12-31' })).toEqual([entryId(1)]);
    expect(await ids({ sport: 'cycling' })).toEqual([entryId(3)]);
  });

  it('fills 1,000 runs in batches and reads them in pages', async () => {
    const total = 1000;
    await asSystem(async (sys) => {
      await sys.query(
        `INSERT INTO public.exercise_entries
           (id, user_id, exercise_name, entry_date, duration_minutes,
            calories_burned, source)
         SELECT ('00000000-0000-4000-d000-' || LPAD(n::text, 12, '0'))::uuid,
                $1, 'Morning run', $2::date + n / 3, 30, 300, 'garmin'
         FROM generate_series(1, $3::int) n`,
        [OWNER, '2025-01-01', total]
      );
      await sys.query(
        `INSERT INTO public.exercise_entry_gps_points
           (user_id, exercise_entry_id, entry_date, points)
         SELECT user_id, id, entry_date, $2::jsonb
         FROM public.exercise_entries WHERE user_id = $1`,
        [OWNER, track(40)]
      );
    });

    // The first look adds the newest runs and says how many are left.
    const first = await getActivityMap(OWNER, {});
    expect(first.activities).toHaveLength(100);
    expect(first.pending_count).toBe(900);
    expect(first.activities[0]!.entry_date).toBe(addDays('2025-01-01', 333));

    let filled: number;
    do {
      filled = await backfillActivityMapLines();
    } while (filled > 0);

    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await getActivityMap(OWNER, { cursor });
      expect(page.activities.length).toBeLessThanOrEqual(
        ACTIVITY_MAP_PAGE_SIZE
      );
      page.activities.forEach((a) => seen.add(a.exercise_entry_id));
      cursor = page.next_cursor ?? undefined;
      pages++;
    } while (cursor);
    expect(seen.size).toBe(total);
    expect(pages).toBe(total / ACTIVITY_MAP_PAGE_SIZE);
  }, 120_000);
});
