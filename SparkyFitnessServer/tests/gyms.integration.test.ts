/**
 * Saved gyms against a real database, as the app role: which gym is the
 * default, which gym takes the existing machines, and that deleting a gym
 * leaves past workouts, their sets and the machines in place.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { endPool } from '../db/poolManager.js';
import {
  createGym,
  deleteGym,
  getGyms,
  updateGym,
} from '../models/gymRepository.js';
import {
  createGymMachine,
  getGymMachines,
} from '../models/gymMachineRepository.js';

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

describe.runIf(RUN)('saved gyms', () => {
  let db: pg.Client;
  const userId = randomUUID();
  const otherId = randomUUID();

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    for (const id of [userId, otherId]) {
      await db.query(
        `INSERT INTO public."user" (id, name, email, email_verified)
         VALUES ($1, 'Gym Test', $2, TRUE)`,
        [id, `gym-${id}@example.test`]
      );
    }
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
      [userId, otherId],
    ]);
    await db.end();
    await endPool();
  });

  it('keeps one default and never loses history on delete', async () => {
    await createGymMachine(userId, { name: 'Leg press' }, userId);
    const home = await createGym(
      userId,
      { name: 'Home', equipment: ['dumbbell'], features: [] },
      userId
    );
    expect(home.is_default).toBe(true);
    expect((await getGymMachines(userId, userId))[0]?.gym_id).toBe(home.id);

    const work = await createGym(
      userId,
      { name: 'Work', equipment: [], features: [] },
      userId
    );
    expect(work.is_default).toBe(false);
    await updateGym(userId, work.id, { is_default: true }, userId);
    const defaults = (await getGyms(userId, userId)).filter(
      (gym) => gym.is_default
    );
    expect(defaults.map((gym) => gym.id)).toEqual([work.id]);

    const session = await db.query(
      `INSERT INTO public.exercise_preset_entries
         (user_id, name, entry_date, source, created_by_user_id, gym_id,
          location)
       VALUES ($1, 'Push', '2026-12-01', 'manual', $1, $2, 'Home')
       RETURNING id`,
      [userId, home.id]
    );

    // Someone else can neither read nor delete it.
    expect(await getGyms(otherId, otherId)).toEqual([]);
    expect(await deleteGym(otherId, home.id, otherId)).toBe(false);

    await updateGym(userId, home.id, { is_default: true }, userId);
    expect(await deleteGym(userId, home.id, userId)).toBe(true);

    const kept = await db.query(
      'SELECT gym_id, location FROM public.exercise_preset_entries WHERE id = $1',
      [session.rows[0].id]
    );
    expect(kept.rows[0]).toEqual({ gym_id: null, location: 'Home' });
    expect((await getGymMachines(userId, userId))[0]?.gym_id).toBeNull();
    expect((await getGyms(userId, userId))[0]).toMatchObject({
      id: work.id,
      is_default: true,
    });
  });
});
