/**
 * sparky_get_food_diary with `latest` against a real database: foods and
 * meals of every date in one newest-first list, only the user's own, paged
 * without gaps. Skips unless a test database is reachable.
 */
import { randomUUID } from 'node:crypto';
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
const OTHER = randomUUID();
const OLD_DAY = '2025-03-01';
const DAY = '2026-11-24';

interface LatestPage {
  entries: Record<string, unknown>[];
  total_count: number;
  next_offset: number | null;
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

async function latest(args: Record<string, unknown>): Promise<LatestPage> {
  const tools = buildChatbotTools(OWNER, 'UTC', 'full', true, ['food'], false, {
    actorUserId: OWNER,
  });
  const text = (await dbContextStorage.run({ authenticatedUserId: OWNER }, () =>
    tools.sparky_get_food_diary.execute!({ latest: true, ...args }, toolOpts)
  )) as string;
  return JSON.parse(text);
}

const idsOf = (page: LatestPage) => page.entries.map((entry) => entry.id);

describe.runIf(RUN)('latest food diary on a real database', () => {
  let mealTypeId: string;
  let mealTypeName: string;
  let oldId: string;
  let morningId: string;
  let mealId: string;
  let eveningId: string;

  // created_at sets the order within a day.
  const addFood = async (user: string, date: string, minute: number) => {
    const [row] = await query(
      `INSERT INTO public.food_entries
         (user_id, meal_type_id, entry_date, food_name, quantity, unit,
          serving_size, serving_unit, calories, created_at)
       VALUES ($1, $2, $3, 'latest Oats', 50, 'g', 100, 'g', 380,
               $3::date + make_interval(mins => $4::int))
       RETURNING id`,
      [user, mealTypeId, date, minute]
    );
    return row.id as string;
  };

  beforeAll(async () => {
    for (const id of [OWNER, OTHER]) {
      await query(
        'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
        [id, `latest-diary-${id}@example.test`]
      );
    }
    const [mealType] = await query(
      'SELECT id, name FROM public.meal_types WHERE user_id IS NULL ORDER BY sort_order LIMIT 1',
      []
    );
    mealTypeId = mealType.id as string;
    mealTypeName = mealType.name as string;
    // Logged last, but for an old day: the diary day decides first.
    oldId = await addFood(OWNER, OLD_DAY, 1_440_000);
    morningId = await addFood(OWNER, DAY, 480);
    const [meal] = await query(
      `INSERT INTO public.food_entry_meals
         (user_id, created_by_user_id, updated_by_user_id, meal_type_id,
          entry_date, name, quantity, unit, created_at)
       VALUES ($1, $1, $1, $2, $3, 'latest Chili', 1, 'serving',
               $3::date + make_interval(mins => 720))
       RETURNING id`,
      [OWNER, mealTypeId, DAY]
    );
    mealId = meal.id as string;
    eveningId = await addFood(OWNER, DAY, 1_200);
    const [food] = await query(
      `INSERT INTO public.foods (user_id, name, brand, is_custom)
       VALUES ($1, 'latest Oats, rolled', 'Mill', true) RETURNING id`,
      [OWNER]
    );
    await query('UPDATE public.food_entries SET food_id = $1 WHERE id = $2', [
      food.id,
      eveningId,
    ]);
    await addFood(OTHER, DAY, 1_300);
  });

  afterAll(async () => {
    try {
      await query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
        [OWNER, OTHER],
      ]);
    } finally {
      await endPool();
    }
  });

  it('pages foods and meals of every date, newest first', async () => {
    const first = await latest({ limit: 3 });
    expect(idsOf(first)).toEqual([eveningId, mealId, morningId]);
    expect(first).toMatchObject({ total_count: 4, next_offset: 3 });
    expect(first.entries[0]).toMatchObject({
      entry_type: 'food_entry',
      entry_date: DAY,
      calories: 190,
      meal_type: mealTypeName,
      food_name_from_catalog: 'latest Oats, rolled',
      brand_from_catalog: 'Mill',
    });
    expect(first.entries[1]).toMatchObject({
      entry_type: 'food_entry_meal',
      name: 'latest Chili',
      meal_type: mealTypeName,
    });

    const second = await latest({ limit: 3, offset: 3 });
    expect(idsOf(second)).toEqual([oldId]);
    expect(second.next_offset).toBeNull();
  });

  it('stays within the dates given', async () => {
    expect(idsOf(await latest({ end_date: OLD_DAY }))).toEqual([oldId]);
    expect(idsOf(await latest({ date: DAY, limit: 1 }))).toEqual([eveningId]);
  });
});
