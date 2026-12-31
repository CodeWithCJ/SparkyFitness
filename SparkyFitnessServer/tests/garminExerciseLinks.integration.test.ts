/**
 * Exercises sent to Garmin and what comes back, against real rows as the app
 * user under row-level security (#4720).
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { endPool } from '../db/poolManager.js';
import { mergeExercises } from '../models/exerciseMerge.js';
import {
  findLinkedExerciseId,
  saveLinks,
} from '../models/garminExerciseLinkRepository.js';
import { getOrCreateGarminExercise } from '../services/garmin/garminExerciseMapper.js';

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
  // CI provisions the database for this file: a missing or unsafe setting,
  // or a failed probe, is a failure there, not a reason to skip.
  const required = process.env.REQUIRE_TEST_DB === '1';
  if (process.env.SKIP_RLS_MATRIX === '1' && !required) return false;
  const configured =
    !!process.env.SPARKY_FITNESS_DB_HOST &&
    /(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? '');
  if (!configured) {
    if (required) {
      throw new Error(
        'REQUIRE_TEST_DB=1 needs SPARKY_FITNESS_DB_HOST and a SPARKY_FITNESS_DB_NAME containing "test".'
      );
    }
    return false;
  }
  const probe = ownerClient();
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch (error) {
    if (required) throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await isDbReachable();

describe.runIf(RUN)('Garmin exercise round trip', () => {
  const db = ownerClient();
  const userId = randomUUID();
  const otherId = randomUUID();
  const rope = { category: 'TRICEPS_EXTENSION', exercise: 'ROPE_PRESSDOWN' };

  const addExercise = async (
    owner: string,
    name: string,
    extra: { source?: string; hidden?: boolean; isPublic?: boolean } = {}
  ) =>
    (
      await db.query(
        `INSERT INTO public.exercises
           (user_id, name, source, category, is_custom, shared_with_public,
            is_quick_exercise, modality)
         VALUES ($1, $2, $3, 'strength', true, $4, $5, 'weight_reps')
         RETURNING id`,
        [
          owner,
          name,
          extra.source ?? 'manual',
          extra.isPublic ?? false,
          extra.hidden ?? false,
        ]
      )
    ).rows[0].id as string;
  const names = async () =>
    (
      await db.query(
        'SELECT name FROM public.exercises WHERE user_id = $1 ORDER BY name',
        [userId]
      )
    ).rows.map((row: { name: string }) => row.name);

  beforeAll(async () => {
    await db.connect();
    for (const id of [userId, otherId]) {
      await db.query(
        'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
        [id, `garmin-links-${id}@example.test`]
      );
    }
  });
  beforeEach(async () => {
    await db.query('DELETE FROM public.exercises WHERE user_id = ANY($1)', [
      [userId, otherId],
    ]);
  });
  afterAll(async () => {
    await db.query('DELETE FROM public.exercises WHERE user_id = ANY($1)', [
      [userId, otherId],
    ]);
    await db.query('DELETE FROM public."user" WHERE id = ANY($1)', [
      [userId, otherId],
    ]);
    await db.end();
    await endPool();
  });

  it('brings a sent exercise back as itself, over an earlier duplicate', async () => {
    const mine = await addExercise(userId, 'Rope Press-down');
    await addExercise(userId, 'Rope Pressdown', { source: 'garmin' });
    await saveLinks(userId, [{ ...rope, exerciseId: mine }]);
    const back = await getOrCreateGarminExercise(
      userId,
      rope.exercise,
      rope.category
    );
    expect(back.id).toBe(mine);
    expect(await names()).toEqual(['Rope Press-down', 'Rope Pressdown']);
    // Muscles the exercise did not have are filled in, as for a name match.
    expect(back.primary_muscles).toEqual(['triceps']);
  });

  it('brings back an exercise Garmin only has a category for, as sets and as a FIT file name it', async () => {
    const mine = await addExercise(userId, 'Pec Deck');
    await saveLinks(userId, [
      { category: 'FLYE', exercise: '', exerciseId: mine },
    ]);
    for (const name of ['FLYE', 'Flye']) {
      const back = await getOrCreateGarminExercise(userId, name, 'flye');
      expect(back.id).toBe(mine);
    }
    // A named fly is another exercise.
    const other = await getOrCreateGarminExercise(
      userId,
      'CABLE_CROSSOVER',
      'FLYE'
    );
    expect(other.id).not.toBe(mine);
  });

  it('follows a rename, and keeps the last exercise sent under a code', async () => {
    const first = await addExercise(userId, 'Rope Press-down');
    const second = await addExercise(userId, 'Rope Pushdown');
    await saveLinks(userId, [{ ...rope, exerciseId: first }]);
    await db.query('UPDATE public.exercises SET name = $2 WHERE id = $1', [
      first,
      'Tuesday triceps',
    ]);
    expect(
      (await getOrCreateGarminExercise(userId, rope.exercise, rope.category)).id
    ).toBe(first);
    await saveLinks(userId, [{ ...rope, exerciseId: second }]);
    expect(await findLinkedExerciseId(userId, rope)).toBe(second);
    await saveLinks(userId, [], [rope]);
    expect(await findLinkedExerciseId(userId, rope)).toBeNull();
  });

  it('finds an exercise never sent before by its name written another way', async () => {
    const mine = await addExercise(userId, 'Band-assisted Pull-up');
    const back = await getOrCreateGarminExercise(
      userId,
      'BAND_ASSISTED_PULL_UP',
      'PULL_UP'
    );
    expect(back.id).toBe(mine);
    expect(await names()).toEqual(['Band-assisted Pull-up']);
  });

  it('does not match a hidden, private or partly similar name', async () => {
    await addExercise(userId, 'Rope Press-down', { hidden: true });
    await addExercise(otherId, 'Rope Press-down');
    await addExercise(userId, 'ロープ Rope Press-down');
    const back = await getOrCreateGarminExercise(
      userId,
      rope.exercise,
      rope.category
    );
    expect(back.name).toBe('Rope Pressdown');
  });

  it('is private to its owner', async () => {
    const mine = await addExercise(userId, 'Rope Press-down');
    await saveLinks(userId, [{ ...rope, exerciseId: mine }]);
    expect(await findLinkedExerciseId(otherId, rope)).toBeNull();
  });

  it('moves with a merge and goes with a deleted exercise', async () => {
    const mine = await addExercise(userId, 'Rope Press-down');
    const duplicate = await addExercise(userId, 'Rope Pressdown');
    await saveLinks(userId, [{ ...rope, exerciseId: duplicate }]);
    await mergeExercises(userId, mine, [duplicate]);
    expect(await findLinkedExerciseId(userId, rope)).toBe(mine);
    await db.query('DELETE FROM public.exercises WHERE id = $1', [mine]);
    expect(await findLinkedExerciseId(userId, rope)).toBeNull();
  });
});
