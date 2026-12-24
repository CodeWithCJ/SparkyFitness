/**
 * The daily water total is rebuilt from the drinks ledger under a lock on its
 * user, day and source. Two things must hold against a real database:
 *
 * - two spellings of one day ('2026-09-05' and '2026-09-05 00:00:00', the same
 *   DATE to PostgreSQL) share one lock, so a rebuild waits for the other;
 * - transactions that rebuild several days take their locks in one fixed
 *   order, so batches touching the same days in opposite order never deadlock.
 *
 * A separate suite below exercises hydration with one app connection after
 * the concurrent lock tests have closed their pool.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach,
  beforeEach,
  vi,
} from 'vitest';
import { endPool, getClient, withFixedActor } from '../db/poolManager.js';
import measurementRepository from '../models/measurementRepository.js';
import {
  type DatabaseClient,
  withClient,
  withTransaction,
} from '../db/clientScope.js';
import * as preferences from '../models/preferenceRepository.js';
import {
  logWaterIntakeAmount,
  updateWaterIntakeLogTime,
  upsertWaterIntake,
} from '../services/measurementService.js';
import { resetRestoreCheckForTests } from '../services/restoreLock.js';
import { runWithAbortSignal } from '../utils/abortScope.js';
import * as webhooks from '../services/webhookService.js';
import {
  hasTestDatabase,
  ownerClient,
  useSingleClientPool,
} from './helpers/singleClientPool.js';

async function isDbReachable(): Promise<boolean> {
  if (!hasTestDatabase()) return false;
  const probe = ownerClient();
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch (error) {
    if (process.env.REQUIRE_TEST_DB === '1') throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await isDbReachable();

async function waitForBlockedAdvisoryLock(db: pg.Client) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const waiting = await db.query(
      "SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted"
    );
    if (waiting.rows.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('The rebuild never waited for the lock.');
}

describe.runIf(RUN)('the water total lock', () => {
  let db: pg.Client;
  const userId = randomUUID();

  const waterTotal = async (day: string, source: string) =>
    Number(
      (
        await db.query(
          `SELECT water_ml FROM public.water_intake
           WHERE user_id = $1 AND entry_date = $2 AND source = $3`,
          [userId, day, source]
        )
      ).rows[0]?.water_ml ?? 0
    );

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `water-lock-${userId}@example.test`]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  it('makes a rebuild wait for another that names the same day another way', async () => {
    const holder = ownerClient();
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await measurementRepository.lockWaterAggregates(
        holder as unknown as pg.PoolClient,
        userId,
        [{ entryDate: '2026-09-05', source: 'manual' }]
      );
      // A drink the holder has written but not committed: the waiting rebuild
      // must count it, so it may not read the ledger before the holder ends.
      await holder.query(
        `INSERT INTO public.water_intake_entries
           (user_id, entry_date, water_ml, source, created_by_user_id)
         VALUES ($1, '2026-09-05', 300, 'manual', $1)`,
        [userId]
      );

      let finished = false;
      const rebuild = measurementRepository
        .recomputeWaterAggregateForUser(
          userId,
          userId,
          '2026-09-05 00:00:00',
          'manual'
        )
        .then((total) => {
          finished = true;
          return total;
        });
      await waitForBlockedAdvisoryLock(db);
      expect(finished).toBe(false);

      await holder.query('COMMIT');
      expect(await rebuild).toBe(300);
      expect(await waterTotal('2026-09-05', 'manual')).toBe(300);
    } finally {
      await holder.end().catch(() => {});
    }
  });

  it('lets batches that touch the same days in opposite order finish', async () => {
    const batch = (round: number, days: string[]) =>
      measurementRepository.upsertWaterIntakeSamples(
        userId,
        userId,
        days.map((entryDate, index) => ({
          entryDate,
          waterMl: 100,
          containerName: 'Glass',
          source: 'HealthKit',
          sourceId: `round-${round}-${days.join('+')}-${index}`,
        }))
      );
    const days = ['2026-09-10', '2026-09-11', '2026-09-12'];
    for (let round = 0; round < 15; round++) {
      const results = await Promise.allSettled([
        batch(round, days),
        batch(round, [...days].reverse()),
        batch(round, [days[1], days[2], days[0]]),
        batch(round, [days[2], days[0], days[1]]),
      ]);
      expect(results.filter((result) => result.status === 'rejected')).toEqual(
        []
      );
    }
    // Every drink is counted in its day's total.
    const ledger = await db.query(
      `SELECT entry_date::text AS day, SUM(water_ml)::float AS ml
       FROM public.water_intake_entries
       WHERE user_id = $1 AND source = 'HealthKit' GROUP BY entry_date`,
      [userId]
    );
    for (const row of ledger.rows as Array<{ day: string; ml: number }>) {
      expect(await waterTotal(row.day, 'HealthKit')).toBe(row.ml);
    }
  });

  it('lets a delete and a batch over the same days in opposite order finish', async () => {
    const days = ['2026-09-20', '2026-09-21'];
    const seed = (tag: string) =>
      measurementRepository.upsertWaterIntakeSamples(
        userId,
        userId,
        days.map((entryDate, index) => ({
          entryDate,
          waterMl: 50,
          containerName: 'Cup',
          source: 'Fitbit',
          sourceId: `${tag}-${index}`,
        }))
      );
    for (let round = 0; round < 15; round++) {
      await seed(`seed-${round}`);
      const results = await Promise.allSettled([
        measurementRepository.deleteWaterIntakeSamplesBySourceIds(
          userId,
          userId,
          'Fitbit',
          [`seed-${round}-0`, `seed-${round}-1`]
        ),
        measurementRepository.upsertWaterIntakeSamples(
          userId,
          userId,
          [...days].reverse().map((entryDate, index) => ({
            entryDate,
            waterMl: 25,
            containerName: 'Cup',
            source: 'Fitbit',
            sourceId: `late-${round}-${index}`,
          }))
        ),
      ]);
      expect(results.filter((result) => result.status === 'rejected')).toEqual(
        []
      );
    }
  });

  it('lets two moves of a linked drink in opposite directions, each locking both days before writing, finish', async () => {
    const [d1, d2] = ['2026-09-30', '2026-10-01'];
    const move = async (from: string, to: string, rowId: string) => {
      const client = ownerClient();
      await client.connect();
      try {
        await client.query('BEGIN');
        // The same order of work as the linked-food update: both days first,
        // then the ledger row, then the rebuilds.
        await measurementRepository.lockWaterAggregates(
          client as unknown as pg.PoolClient,
          userId,
          [
            { entryDate: from, source: 'manual' },
            { entryDate: to, source: 'manual' },
          ]
        );
        await client.query(
          'UPDATE public.water_intake_entries SET entry_date = $1 WHERE id = $2',
          [to, rowId]
        );
        for (const day of [to, from]) {
          await measurementRepository.recomputeWaterAggregate(
            client as unknown as pg.PoolClient,
            userId,
            userId,
            day,
            'manual'
          );
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        await client.end().catch(() => {});
      }
    };
    const insertRow = async (day: string) =>
      (
        await db.query(
          `INSERT INTO public.water_intake_entries
             (user_id, entry_date, water_ml, source, created_by_user_id)
           VALUES ($1, $2, 200, 'manual', $1) RETURNING id`,
          [userId, day]
        )
      ).rows[0].id as string;
    for (let round = 0; round < 15; round++) {
      const a = await insertRow(d1);
      const b = await insertRow(d2);
      const results = await Promise.allSettled([
        move(d1, d2, a),
        move(d2, d1, b),
      ]);
      expect(results.filter((result) => result.status === 'rejected')).toEqual(
        []
      );
    }
  });
});

describe.runIf(RUN)('hydration with one app connection', () => {
  const db = useSingleClientPool();
  const user = randomUUID();
  const delegate = randomUUID();
  const day = '2026-12-23';
  const instant = '2026-12-23T15:10:00Z';

  beforeEach(async () => {
    for (const id of [user, delegate]) {
      await db.query(
        'INSERT INTO public."user" (id,email,email_verified) VALUES ($1,$2,true)',
        [id, id + '@example.test']
      );
    }
    vi.spyOn(webhooks, 'emitWebhookEvent').mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.query('DELETE FROM public."user" WHERE id IN ($1,$2)', [
      user,
      delegate,
    ]);
  });

  async function food(date: string) {
    const result = await db.query(
      `INSERT INTO food_entries (user_id, meal_type_id, entry_date, entry_time, quantity, unit)
      VALUES ($1,(SELECT id FROM meal_types WHERE name = 'breakfast' LIMIT 1),$2,'06:00',50,'ml') RETURNING id`,
      [user, date]
    );
    return result.rows[0].id as string;
  }

  async function drink(foodId: string | null = null) {
    const result = await db.query(
      `INSERT INTO water_intake_entries (user_id, entry_date, water_ml, logged_at, food_entry_id)
       VALUES ($1,$2,200,'2026-12-23T14:00:00Z',$3) RETURNING id`,
      [user, day, foodId]
    );
    return result.rows[0].id as string;
  }

  it('releases after a lost insert race before fetching totals, and emits once', async () => {
    const key = randomUUID();
    const log = () => logWaterIntakeAmount(user, user, day, 175, 'manual', key);
    // Let the winning request finish after the other read missed the row.
    // Both INSERTs and the unique violation are real.
    const lookup = measurementRepository.findWaterIntakeLogByClientId;
    vi.spyOn(
      measurementRepository,
      'findWaterIntakeLogByClientId'
    ).mockImplementationOnce(async (...args) => {
      const missed = await lookup(...args);
      expect(missed).toBeNull();
      expect(await log()).toMatchObject({ water_ml: 175 });
      return missed;
    });
    expect(await log()).toMatchObject({ water_ml: 175 });
    expect(await log()).toMatchObject({ water_ml: 175 });
    expect(webhooks.emitWebhookEvent).toHaveBeenCalledTimes(1);
    expect(
      (
        await db.query('SELECT water_ml FROM water_intake WHERE user_id=$1', [
          user,
        ])
      ).rows
    ).toEqual([{ water_ml: 175 }]);
  });

  it('rolls back the ledger for an unrelated unique violation', async () => {
    const error = Object.assign(new Error('other constraint'), {
      code: '23505',
      constraint: 'other_index',
    });
    vi.spyOn(
      measurementRepository,
      'recomputeWaterAggregate'
    ).mockRejectedValueOnce(error);
    await expect(
      logWaterIntakeAmount(user, user, day, 175, 'manual', randomUUID())
    ).rejects.toBe(error);
    expect(
      (
        await db.query('SELECT id FROM water_intake_entries WHERE user_id=$1', [
          user,
        ])
      ).rows
    ).toEqual([]);
    expect(webhooks.emitWebhookEvent).not.toHaveBeenCalled();
  });

  it('rolls back the drink edit on a failed timezone query', async () => {
    const foodId = await food(day);
    const id = await drink(foodId);
    vi.spyOn(preferences, 'getUserTimezoneWithClient').mockImplementationOnce(
      async (client) => {
        await client.query('SELECT 1/0');
        return null;
      }
    );
    await expect(
      updateWaterIntakeLogTime(id, instant, user)
    ).rejects.toMatchObject({ code: '22012' });
    const { rows } = await db.query(
      'SELECT w.logged_at, f.entry_time FROM water_intake_entries w JOIN food_entries f ON f.id=w.food_entry_id WHERE w.id=$1',
      [id]
    );
    expect(rows[0]).toEqual({
      logged_at: new Date('2026-12-23T14:00:00Z'),
      entry_time: '06:00:00',
    });
  });

  it('skips timezone lookup for a drink without linked food', async () => {
    const lookup = vi.spyOn(preferences, 'getUserTimezoneWithClient');
    const updated = await updateWaterIntakeLogTime(
      await drink(),
      instant,
      user
    );
    expect(updated.logged_at).toEqual(new Date(instant));
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    ['America/Los_Angeles', '07:10:00'],
    [null, '15:10:00'],
    ['Invalid/Timezone', '15:10:00'],
  ])('edits both times with timezone %s', async (timezone, expected) => {
    if (timezone)
      await db.query(
        'INSERT INTO user_preferences (user_id,timezone) VALUES ($1,$2)',
        [user, timezone]
      );
    const foodId = await food(day);
    const id = await drink(foodId);
    await updateWaterIntakeLogTime(id, instant, user);
    expect(
      (
        await db.query('SELECT entry_time FROM food_entries WHERE id=$1', [
          foodId,
        ])
      ).rows[0].entry_time
    ).toBe(expected);
    expect(
      (
        await db.query(
          'SELECT logged_at FROM water_intake_entries WHERE id=$1',
          [id]
        )
      ).rows[0].logged_at
    ).toEqual(new Date(instant));
  });

  it('reads food water only for opted-in bounded history, including food-only days', async () => {
    const next = '2026-12-24';
    await drink();
    await food(day);
    await food(next);
    const history = () =>
      measurementRepository.getWaterTotalsByDateRange(user, day, next);
    expect(await history()).toEqual([{ entry_date: day, total_ml: 200 }]);
    await db.query(
      'INSERT INTO user_preferences (user_id,add_food_water_to_intake) VALUES ($1,true)',
      [user]
    );
    expect(await history()).toEqual([
      { entry_date: day, total_ml: 250 },
      { entry_date: next, total_ml: 50 },
    ]);
    expect(
      await measurementRepository.getWaterTotalsByDateRange(user, next)
    ).toEqual([]);
    expect(
      await measurementRepository.getWaterTotalsByDateRange(
        user,
        undefined,
        day
      )
    ).toEqual([{ entry_date: day, total_ml: 200 }]);
    expect(await measurementRepository.getWaterTotalsByDateRange(user)).toEqual(
      [{ entry_date: day, total_ml: 200 }]
    );
  });

  it('rejects aggregate locks in autocommit mode', async () => {
    await expect(
      measurementRepository.lockWaterAggregates(db, user, [
        { entryDate: day, source: 'manual' },
      ])
    ).rejects.toThrow('active transaction');
  });

  it('discards a connection left in a transaction instead of lending it to the next actor', async () => {
    let abandonedPid: number | undefined;
    await expect(
      withClient({ targetUserId: user }, async (client) => {
        await client.query('BEGIN');
        const { rows } = await client.query('SELECT pg_backend_pid() AS pid');
        abandonedPid = rows[0].pid;
      })
    ).rejects.toThrow('idle');
    expect(abandonedPid).toBeTypeOf('number');
    const { rows } = await withClient({ targetUserId: delegate }, (client) =>
      client.query('SELECT pg_backend_pid() AS pid')
    );
    expect(rows[0].pid).not.toBe(abandonedPid);
  });

  async function abandonDrinkEdit(id: string): Promise<number> {
    const legacy: pg.PoolClient = await getClient(user);
    try {
      await legacy.query('BEGIN');
      const { rows } = await legacy.query<{ pid: number }>(
        'UPDATE water_intake_entries SET water_ml=999 WHERE id=$1 RETURNING pg_backend_pid() AS pid',
        [id]
      );
      return rows[0].pid;
    } finally {
      // Simulate a legacy caller accidentally returning an open transaction.
      legacy.release();
    }
  }

  async function storedAmount(id: string) {
    const { rows } = await db.query<{ water_ml: number }>(
      'SELECT water_ml FROM water_intake_entries WHERE id=$1',
      [id]
    );
    return rows[0].water_ml;
  }

  it('prevents a container replay from committing an abandoned edit by another user', async () => {
    const key = randomUUID();
    const replay = () =>
      upsertWaterIntake(delegate, delegate, day, 1, null, key);
    const original = await replay();
    expect(original).toMatchObject({ water_ml: 250 });
    const id = await drink();
    await abandonDrinkEdit(id);

    await expect(replay()).rejects.toThrow('idle');
    expect(await storedAmount(id)).toBe(200);
    expect(await replay()).toEqual(original);
  });

  it('stops an autocommit write cancelled during the restore check', async () => {
    const id = await drink();
    const stop = new AbortController();
    const reason = new Error('cancelled during restore check');
    const work = runWithAbortSignal(stop.signal, () =>
      withClient({ targetUserId: user }, async (client) => {
        const { rows } = await client.query<{ water_ml: number }>(
          'SELECT water_ml FROM water_intake_entries WHERE id=$1',
          [id]
        );
        expect(rows).toEqual([{ water_ml: 200 }]);
        // Force the held connection to query pg_locks before sending the UPDATE.
        resetRestoreCheckForTests();
        const pending = client.query(
          'UPDATE water_intake_entries SET water_ml=999 WHERE id=$1',
          [id]
        );
        stop.abort(reason);
        return pending;
      })
    );
    await expect(work).rejects.toBe(reason);
    expect(await storedAmount(id)).toBe(200);
  });

  for (const scope of [withClient, withTransaction]) {
    it(`${scope.name} refuses a legacy checkout with an open transaction`, async () => {
      const id = await drink();
      const pid = await abandonDrinkEdit(id);
      const work = vi.fn();
      await expect(scope({ targetUserId: delegate }, work)).rejects.toThrow(
        'idle'
      );
      expect(work).not.toHaveBeenCalled();
      const { rows } = await withClient({ targetUserId: user }, (client) =>
        client.query(
          'SELECT water_ml, pg_backend_pid() AS pid FROM water_intake_entries WHERE id=$1',
          [id]
        )
      );
      expect(rows[0].pid).not.toBe(pid);
      expect(rows[0].water_ml).toBe(200);
    });
  }

  it('resets actor and target on reuse and respects a fixed read-only delegate', async () => {
    const id = await drink();
    await db.query(
      `INSERT INTO family_access (owner_user_id, family_user_id, family_email, access_permissions,is_active,status)
      VALUES ($1,$2,$3,'{"can_view_reports":true}',true,'active')`,
      [user, delegate, delegate + '@example.test']
    );
    const context = { targetUserId: user, actorUserId: delegate };
    const read = await withClient(context, (client) =>
      client.query(
        'SELECT id, pg_backend_pid() AS pid FROM water_intake_entries WHERE id=$1',
        [id]
      )
    );
    expect(read.rowCount).toBe(1);
    const pid = read.rows[0].pid;
    expect(pid).toBeTypeOf('number');
    // A direct insert that owns its checkout must preserve the delegate too.
    const insert = () =>
      measurementRepository.insertWaterIntakeLog(
        user,
        delegate,
        day,
        50,
        null,
        null
      );
    await expect(insert()).rejects.toMatchObject({ code: '42501' });
    const update = () =>
      withTransaction({ targetUserId: user, actorUserId: user }, (client) =>
        client.query(
          'UPDATE water_intake_entries SET water_ml=225 WHERE id=$1',
          [id]
        )
      );
    expect((await withFixedActor(delegate, update)).rowCount).toBe(0);
    expect((await update()).rowCount).toBe(1);
    await db.query(
      'UPDATE family_access SET access_permissions=$3 WHERE owner_user_id=$1 AND family_user_id=$2',
      [user, delegate, { can_manage_diary: true }]
    );
    expect(await insert()).toMatchObject({
      user_id: user,
      created_by_user_id: delegate,
    });
    // A pool of size one can replace its connection. Verify that even
    // after a real SQL error the next actor reuses the same backend.
    const identitySql =
      "SELECT pg_backend_pid() AS pid, current_setting('app.user_id') AS target, current_setting('app.authenticated_user_id') AS actor";
    let staleQuery!: DatabaseClient['query'];
    await expect(
      withTransaction({ targetUserId: user }, async (client) => {
        staleQuery = client.query;
        const { rows } = await client.query(identitySql);
        expect(rows[0]).toEqual({ pid, target: user, actor: user });
        await client.query('SELECT 1/0');
      })
    ).rejects.toMatchObject({ code: '22012' });

    const reset = await withClient(
      { targetUserId: delegate },
      async (client) => {
        await expect(staleQuery('SELECT 1')).rejects.toThrow('closed');
        return client.query(identitySql);
      }
    );
    expect(reset.rows[0]).toEqual({ pid, target: delegate, actor: delegate });
  });
});
