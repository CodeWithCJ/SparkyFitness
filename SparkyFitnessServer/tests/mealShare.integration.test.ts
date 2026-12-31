/**
 * Sharing a copy of a meal, against a real database and its RLS policies:
 * the link is frozen when it is made, the person opening it gets their own
 * meal, linked meal and food copies (public foods stay linked), the owner's
 * rows are never touched, and the link row itself is owner-only.
 *
 * Skipped when no database is configured; with REQUIRE_TEST_DB=1 (CI) a missing
 * database or table fails the run instead.
 */

import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { MEAL_SHARE_MAX_SERVINGS_PER_FOOD } from '@workspace/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

type Service = typeof import('../services/mealShareService.js');
type Pools = typeof import('../db/poolManager.js');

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
  // CI provisions the database for this file: a missing setting, a failed
  // probe or a missing table is a failure there, not a reason to skip.
  const required = process.env.REQUIRE_TEST_DB === '1';
  if (!process.env.SPARKY_FITNESS_DB_HOST) {
    if (required) {
      throw new Error('REQUIRE_TEST_DB=1 needs SPARKY_FITNESS_DB_HOST.');
    }
    return false;
  }
  const probe = ownerClient();
  try {
    await probe.connect();
    const found = await probe.query(
      "SELECT to_regclass('public.meal_share_links')"
    );
    if (found.rows[0].to_regclass === null) {
      if (required) throw new Error('meal_share_links is missing.');
      return false;
    }
    return true;
  } catch (error) {
    if (required) throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const dbAvailable = await isDbReachable();

describe.skipIf(!dbAvailable)('meal share links', () => {
  let db: pg.Client;
  let service: Service;
  let pools: Pools;
  const owner = randomUUID();
  const recipient = randomUUID();
  const publisher = randomUUID();
  // A second recipient, so the opener rate limit is not used up by one.
  const taster = randomUUID();
  // Opens the link in the column check, with its own opener rate limit.
  const copier = randomUUID();
  // Opens the same link more than once.
  const repeater = randomUUID();
  // Opens the meal whose linked meal was deleted.
  const guest = randomUUID();
  const ids: Record<string, string> = {};
  const uploadsDir = mkdtempSync(path.join(tmpdir(), 'meal-share-uploads-'));
  const previousUploadsDir =
    process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY;

  async function insertFood(
    userId: string,
    name: string,
    isPublic: boolean,
    servings: Array<[number, string, number, boolean]>
  ): Promise<{ food: string; variants: string[] }> {
    const food = (
      await db.query(
        `INSERT INTO foods (user_id, name, brand, is_custom, shared_with_public, notes)
         VALUES ($1, $2, 'Brand', true, $3, 'A note') RETURNING id`,
        [userId, name, isPublic]
      )
    ).rows[0].id as string;
    const variants: string[] = [];
    for (const [size, unit, calories, isDefault] of servings) {
      variants.push(
        (
          await db.query(
            `INSERT INTO food_variants (food_id, serving_size, serving_unit, calories, protein, is_default)
             VALUES ($1, $2, $3, $4, 10, $5) RETURNING id`,
            [food, size, unit, calories, isDefault]
          )
        ).rows[0].id as string
      );
    }
    return { food, variants };
  }

  async function insertMeal(
    userId: string,
    name: string,
    items: Array<{
      food?: string;
      variant?: string;
      child?: string;
      quantity: number;
      unit: string;
      calories?: number;
      serving_size?: number;
      serving_unit?: string;
    }>
  ): Promise<string> {
    const meal = (
      await db.query(
        `INSERT INTO meals (user_id, name, description, serving_size, serving_unit, total_servings, notes)
         VALUES ($1, $2, 'Desc', 1, 'serving', 2, 'Recipe') RETURNING id`,
        [userId, name]
      )
    ).rows[0].id as string;
    for (const item of items) {
      await db.query(
        `INSERT INTO meal_foods (meal_id, food_id, variant_id, child_meal_id, item_type, quantity, unit,
                                 calories, serving_size, serving_unit)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          meal,
          item.food ?? null,
          item.variant ?? null,
          item.child ?? null,
          item.child ? 'meal' : 'food',
          item.quantity,
          item.unit,
          item.calories ?? null,
          item.serving_size ?? null,
          item.serving_unit ?? null,
        ]
      );
    }
    return meal;
  }

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    for (const id of [
      owner,
      recipient,
      publisher,
      taster,
      copier,
      repeater,
      guest,
    ]) {
      await db.query(
        'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
        [id, `meal-share-${id}@example.com`]
      );
    }
    const oats = await insertFood(owner, 'Oats', false, [
      [100, 'g', 380, true],
      [1, 'cup', 300, false],
    ]);
    const milk = await insertFood(publisher, 'Public milk', true, [
      [100, 'ml', 64, true],
    ]);
    ids.oats = oats.food;
    [ids.oatsGram, ids.oatsCup] = oats.variants;
    ids.milk = milk.food;
    ids.milkVariant = milk.variants[0];
    ids.topping = await insertMeal(owner, 'Topping', [
      {
        food: ids.oats,
        variant: ids.oatsGram,
        quantity: 20,
        unit: 'g',
        calories: 380,
        serving_size: 100,
        serving_unit: 'g',
      },
    ]);
    ids.porridge = await insertMeal(owner, 'Porridge', [
      {
        food: ids.oats,
        variant: ids.oatsCup,
        quantity: 1,
        unit: 'cup',
        calories: 300,
        serving_size: 1,
        serving_unit: 'cup',
      },
      { food: ids.milk, variant: ids.milkVariant, quantity: 200, unit: 'ml' },
      { child: ids.topping, quantity: 1, unit: 'serving' },
    ]);
    // Read when the upload helpers load, so set before importing the service.
    process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY = uploadsDir;
    vi.resetModules();
    pools = await import('../db/poolManager.js');
    service = await import('../services/mealShareService.js');
  });

  afterAll(async () => {
    if (previousUploadsDir === undefined) {
      delete process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY;
    } else {
      process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY = previousUploadsDir;
    }
    rmSync(uploadsDir, { recursive: true, force: true });
    await db.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
      [owner, recipient, publisher, taster, copier, repeater, guest],
    ]);
    await db.end();
    await pools?.endPool();
  });

  it('copies the meal, its linked meal and the owner’s foods into the opener’s library', async () => {
    const { code } = await service.createLink(owner, ids.porridge, 14);

    // The link row is the owner's alone.
    const asRecipient = await pools.getClient(recipient, recipient);
    try {
      const seen = await asRecipient.query(
        'SELECT COUNT(*)::int AS n FROM meal_share_links'
      );
      expect(seen.rows[0].n).toBe(0);
    } finally {
      asRecipient.release();
    }

    const preview = await service.preview(recipient, code);
    expect(preview.name).toBe('Porridge');
    expect(preview.items.map((i) => i.name)).toEqual([
      'Oats',
      'Public milk',
      'Topping',
    ]);
    expect(preview.items[0].calories).toBe(300);
    expect(preview.foods_to_copy).toBe(1);
    expect(preview.linked_meals).toBe(1);

    // Edits after the link was made do not reach it.
    await db.query('UPDATE meals SET name = $1 WHERE id = $2', [
      'Changed later',
      ids.porridge,
    ]);

    const result = await service.redeem(recipient, code);
    expect(result.name).toBe('Porridge');

    const meal = (
      await db.query(
        'SELECT user_id, is_public, total_servings, notes FROM meals WHERE id = $1',
        [result.meal_id]
      )
    ).rows[0];
    expect(meal.user_id).toBe(recipient);
    expect(meal.is_public).toBe(false);
    expect(Number(meal.total_servings)).toBe(2);
    expect(meal.notes).toBe('Recipe');

    const rows = (
      await db.query(
        `SELECT mf.item_type, mf.quantity, mf.unit, mf.calories,
                f.user_id AS food_owner, f.name AS food_name, fv.serving_unit,
                cm.user_id AS child_owner, cm.name AS child_name
           FROM meal_foods mf
           LEFT JOIN foods f ON f.id = mf.food_id
           LEFT JOIN food_variants fv ON fv.id = mf.variant_id
           LEFT JOIN meals cm ON cm.id = mf.child_meal_id
          WHERE mf.meal_id = $1 ORDER BY mf.item_type, f.name`,
        [result.meal_id]
      )
    ).rows;
    const oatsRow = rows.find((r) => r.food_name === 'Oats');
    const milkRow = rows.find((r) => r.food_name === 'Public milk');
    const childRow = rows.find((r) => r.item_type === 'meal');
    // The owner's food is copied, with the serving the ingredient used.
    expect(oatsRow.food_owner).toBe(recipient);
    expect(oatsRow.serving_unit).toBe('cup');
    expect(Number(oatsRow.calories)).toBe(300);
    // Someone else's public food stays linked.
    expect(milkRow.food_owner).toBe(publisher);
    // The linked meal is the opener's own copy.
    expect(childRow.child_owner).toBe(recipient);
    expect(childRow.child_name).toBe('Topping');

    // One copy of the food for both meals, with every serving.
    const copies = (
      await db.query(
        `SELECT f.id, f.notes, COUNT(fv.id)::int AS servings FROM foods f
           JOIN food_variants fv ON fv.food_id = f.id
          WHERE f.user_id = $1 GROUP BY f.id`,
        [recipient]
      )
    ).rows;
    expect(copies).toHaveLength(1);
    expect(copies[0].servings).toBe(2);
    expect(copies[0].notes).toBe('A note');

    // The owner's rows are untouched.
    const ownerFoods = await db.query(
      'SELECT COUNT(*)::int AS n FROM foods WHERE user_id = $1',
      [owner]
    );
    expect(ownerFoods.rows[0].n).toBe(1);
  });

  it('refuses a stopped or expired link and someone else’s meal', async () => {
    const { code } = await service.createLink(owner, ids.topping, 14);
    await service.revokeLink(owner, ids.topping);
    await expect(service.preview(recipient, code)).rejects.toMatchObject({
      status: 404,
      code: 'MEAL_SHARE_INVALID',
    });

    const second = await service.createLink(owner, ids.topping, 14);
    await db.query(
      "UPDATE meal_share_links SET expires_at = NOW() - INTERVAL '1 minute' WHERE meal_id = $1",
      [ids.topping]
    );
    await expect(service.redeem(recipient, second.code)).rejects.toMatchObject({
      status: 404,
    });
    expect(await service.getStatus(owner, ids.topping)).toEqual({
      active: false,
      expires_at: null,
      code: null,
      link_id: null,
    });

    await expect(
      service.createLink(recipient, ids.topping, 14)
    ).rejects.toMatchObject({ status: 404, code: 'MEAL_NOT_FOUND' });
  });

  it('shows the owner the live link again, never in clear in the table', async () => {
    const first = await service.createLink(owner, ids.topping, 14);
    const stored = (
      await db.query(
        'SELECT code_hash, encrypted_code FROM meal_share_links WHERE meal_id = $1',
        [ids.topping]
      )
    ).rows[0];
    expect(stored.encrypted_code).toBeTruthy();
    expect(stored.encrypted_code).not.toContain(first.code);
    expect(stored.code_hash).not.toBe(first.code);

    const status = await service.getStatus(owner, ids.topping);
    expect(status).toMatchObject({ active: true, code: first.code });
    // Someone else cannot read it, even knowing the meal.
    await expect(
      service.getStatus(recipient, ids.topping)
    ).rejects.toMatchObject({ status: 404 });

    // A new link replaces the old one, which stops working.
    const second = await service.createLink(owner, ids.topping, 14);
    expect((await service.getStatus(owner, ids.topping)).code).toBe(
      second.code
    );
    await expect(service.preview(recipient, first.code)).rejects.toMatchObject({
      status: 404,
    });

    // A link made before codes were kept is live but cannot be shown.
    await db.query(
      'UPDATE meal_share_links SET encrypted_code = NULL, code_iv = NULL, code_tag = NULL WHERE meal_id = $1',
      [ids.topping]
    );
    expect(await service.getStatus(owner, ids.topping)).toMatchObject({
      active: true,
      code: null,
    });
    await service.revokeLink(owner, ids.topping);
  });

  it('gives the copy its own photos and leaves out other folders', async () => {
    const meal = await insertMeal(owner, 'Pictured', [
      { food: ids.oats, variant: ids.oatsGram, quantity: 50, unit: 'g' },
    ]);
    const someoneElses = randomUUID();
    mkdirSync(path.join(uploadsDir, 'meals', meal), { recursive: true });
    writeFileSync(path.join(uploadsDir, 'meals', meal, 'dish.jpg'), 'jpeg');
    await db.query('UPDATE meals SET images = $1::jsonb WHERE id = $2', [
      JSON.stringify([
        `/uploads/meals/${meal}/dish.jpg`,
        `/uploads/meals/${meal}/gone.jpg`,
        `/uploads/meals/${someoneElses}/other.jpg`,
        `/uploads/meals/${meal}/../../check-in/x.jpg`,
      ]),
      meal,
    ]);

    const { code } = await service.createLink(owner, meal, 14);
    const preview = await service.preview(recipient, code);
    expect(preview.image).toBe(`/uploads/meals/${meal}/dish.jpg`);

    const result = await service.redeem(recipient, code);
    const copy = (
      await db.query('SELECT images FROM meals WHERE id = $1', [result.meal_id])
    ).rows[0];
    // Only the photo that exists in the meal's own folder, now in the copy's.
    expect(copy.images).toEqual([`/uploads/meals/${result.meal_id}/dish.jpg`]);
    expect(
      readFileSync(
        path.join(uploadsDir, 'meals', result.meal_id, 'dish.jpg'),
        'utf8'
      )
    ).toBe('jpeg');

    // The sender deleting their photo leaves the copy's.
    rmSync(path.join(uploadsDir, 'meals', meal), {
      recursive: true,
      force: true,
    });
    expect(
      readFileSync(
        path.join(uploadsDir, 'meals', result.meal_id, 'dish.jpg'),
        'utf8'
      )
    ).toBe('jpeg');
  });

  it('never hands a remote photo to the opener, even from an older snapshot', async () => {
    const meal = await insertMeal(owner, 'Remote photo', [
      { food: ids.oats, variant: ids.oatsGram, quantity: 40, unit: 'g' },
    ]);
    await db.query('UPDATE meals SET images = $1::jsonb WHERE id = $2', [
      JSON.stringify(['https://tracker.example.com/pixel.gif']),
      meal,
    ]);
    const { code } = await service.createLink(owner, meal, 14);
    const snapshot = (
      await db.query(
        'SELECT snapshot FROM meal_share_links WHERE meal_id = $1',
        [meal]
      )
    ).rows[0].snapshot;
    expect(snapshot.meals[0].images).toEqual([]);

    // A snapshot stored before remote photos were dropped still carries one.
    snapshot.meals[0].images = ['https://tracker.example.com/pixel.gif'];
    await db.query(
      'UPDATE meal_share_links SET snapshot = $1::jsonb WHERE meal_id = $2',
      [JSON.stringify(snapshot), meal]
    );
    expect((await service.preview(recipient, code)).image).toBeNull();
    const result = await service.redeem(recipient, code);
    const copy = (
      await db.query('SELECT images FROM meals WHERE id = $1', [result.meal_id])
    ).rows[0];
    expect(copy.images ?? []).toEqual([]);
  });

  it('copies the recipe details', async () => {
    const meal = await insertMeal(owner, 'Recipe', [
      { food: ids.milk, variant: ids.milkVariant, quantity: 100, unit: 'ml' },
    ]);
    await db.query(
      `UPDATE meals SET prep_minutes = 10, cook_minutes = 25,
              source_url = 'https://example.com/recipe', tags = ARRAY['quick','dinner'],
              recipe_steps = $1::jsonb WHERE id = $2`,
      [
        JSON.stringify([
          { text: 'Warm the milk', section: null, timer_seconds: 120 },
          { text: 'Serve', section: 'End', timer_seconds: null },
        ]),
        meal,
      ]
    );
    const { code } = await service.createLink(owner, meal, 14);
    expect((await service.preview(recipient, code)).foods_to_copy).toBe(0);
    const result = await service.redeem(recipient, code);
    const copy = (
      await db.query(
        `SELECT prep_minutes, cook_minutes, source_url, tags, recipe_steps
           FROM meals WHERE id = $1`,
        [result.meal_id]
      )
    ).rows[0];
    expect(copy).toMatchObject({
      prep_minutes: 10,
      cook_minutes: 25,
      source_url: 'https://example.com/recipe',
      tags: ['quick', 'dinner'],
    });
    expect(copy.recipe_steps).toEqual([
      { text: 'Warm the milk', section: null, timer_seconds: 120 },
      { text: 'Serve', section: 'End', timer_seconds: null },
    ]);
  });

  it('never copies a public food its owner has since made private', async () => {
    const meal = await insertMeal(owner, 'Milky', [
      { food: ids.milk, variant: ids.milkVariant, quantity: 100, unit: 'ml' },
    ]);
    const { code } = await service.createLink(owner, meal, 14);
    await db.query(
      'UPDATE foods SET shared_with_public = FALSE WHERE id = $1',
      [ids.milk]
    );
    try {
      const unavailable = {
        status: 409,
        code: 'MEAL_SHARE_FOOD_UNAVAILABLE',
      };
      await expect(service.preview(recipient, code)).rejects.toMatchObject(
        unavailable
      );
      await expect(service.redeem(recipient, code)).rejects.toMatchObject(
        unavailable
      );
      const recipientFoods = await db.query(
        "SELECT COUNT(*)::int AS n FROM foods WHERE user_id = $1 AND name = 'Public milk'",
        [recipient]
      );
      expect(recipientFoods.rows[0].n).toBe(0);
    } finally {
      await db.query(
        'UPDATE foods SET shared_with_public = TRUE WHERE id = $1',
        [ids.milk]
      );
    }
  });

  it('refuses to hand on a food or meal the owner only reads through family access', async () => {
    await db.query(
      `INSERT INTO family_access (owner_user_id, family_user_id, family_email, access_permissions, is_active, status)
       VALUES ($1, $2, $3, $4::jsonb, true, 'active')`,
      [
        publisher,
        owner,
        `meal-share-family-${owner}@example.com`,
        JSON.stringify({ can_view_food_library: true }),
      ]
    );
    try {
      const secret = await insertFood(publisher, 'Family sauce', false, [
        [100, 'g', 200, true],
      ]);
      const withFood = await insertMeal(owner, 'Uses a family food', [
        {
          food: secret.food,
          variant: secret.variants[0],
          quantity: 10,
          unit: 'g',
        },
      ]);
      await expect(
        service.createLink(owner, withFood, 14)
      ).rejects.toMatchObject({ status: 422, code: 'MEAL_SHARE_NOT_YOURS' });

      const familyMeal = await insertMeal(publisher, 'Family meal', [
        { food: ids.milk, variant: ids.milkVariant, quantity: 50, unit: 'ml' },
      ]);
      const withMeal = await insertMeal(owner, 'Uses a family meal', [
        { child: familyMeal, quantity: 1, unit: 'serving' },
      ]);
      await expect(
        service.createLink(owner, withMeal, 14)
      ).rejects.toMatchObject({ status: 422, code: 'MEAL_SHARE_NOT_YOURS' });
    } finally {
      await db.query('DELETE FROM family_access WHERE owner_user_id = $1', [
        publisher,
      ]);
    }
  });

  it('copies every food, serving, meal and ingredient column', async () => {
    // Columns a copy is meant to set itself rather than carry over.
    const differs: Record<string, string[]> = {
      foods: [
        'id',
        'user_id',
        'created_at',
        'updated_at',
        'shared_with_public',
        'provider_verified',
        'images',
        'client_id',
      ],
      food_variants: ['id', 'food_id', 'created_at', 'updated_at'],
      meals: [
        'id',
        'user_id',
        'created_at',
        'updated_at',
        'is_public',
        'shared_with_public',
        'images',
      ],
      meal_foods: [
        'id',
        'meal_id',
        'food_id',
        'variant_id',
        'child_meal_id',
        'item_type',
        'created_at',
        'updated_at',
      ],
    };
    // Values for columns a check constraint limits.
    const fixed: Record<string, unknown> = {
      glycemic_index: 'Low',
      source: 'imported',
      ai_confidence: 'medium',
      barcode: '5701234567892',
      provider_nutriscore_grade: 'b',
      nutri_score_category: 'cheese',
      source_url: 'https://example.com/recipe',
      serving_unit: 'g',
      custom_nutrients: { zinc: 3 },
      recipe_steps: [
        { text: 'Mix everything.', section: 'Sauce', timer_seconds: 90 },
      ],
    };
    const columnsOf = async (table: string) =>
      (
        await db.query(
          `SELECT column_name, data_type FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = $1
            ORDER BY ordinal_position`,
          [table]
        )
      ).rows.filter(
        (c: { column_name: string }) => !differs[table].includes(c.column_name)
      ) as Array<{ column_name: string; data_type: string }>;
    const valueFor = (
      column: { column_name: string; data_type: string },
      n: number
    ): unknown => {
      if (column.column_name in fixed) {
        const v = fixed[column.column_name];
        return typeof v === 'object' && !Array.isArray(v)
          ? JSON.stringify(v)
          : Array.isArray(v)
            ? JSON.stringify(v)
            : v;
      }
      switch (column.data_type) {
        case 'numeric':
        case 'integer':
          return n;
        case 'boolean':
          return true;
        case 'ARRAY':
          return [`v-${column.column_name}`];
        case 'jsonb':
          return JSON.stringify({ [column.column_name]: n });
        default:
          return `v-${column.column_name}`;
      }
    };
    const insert = async (
      table: string,
      columns: Array<{ column_name: string; data_type: string }>,
      extra: Record<string, unknown>,
      seed: number
    ): Promise<string> => {
      const names = [
        ...Object.keys(extra),
        ...columns.map((c) => c.column_name),
      ];
      const values = [
        ...Object.values(extra),
        ...columns.map((c, i) => valueFor(c, seed + i)),
      ];
      const { rows } = await db.query(
        `INSERT INTO ${table} (${names.join(', ')})
         VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
        values
      );
      return rows[0].id as string;
    };
    const tables = {
      foods: await columnsOf('foods'),
      food_variants: await columnsOf('food_variants'),
      meals: await columnsOf('meals'),
      meal_foods: await columnsOf('meal_foods'),
    };
    const food = await insert('foods', tables.foods, { user_id: owner }, 1);
    // Two servings, so both the default and an extra one are checked.
    const variants = [
      await insert('food_variants', tables.food_variants, { food_id: food }, 2),
      await insert('food_variants', tables.food_variants, { food_id: food }, 3),
    ];
    await db.query(
      'UPDATE food_variants SET is_default = (id = $1) WHERE food_id = $2',
      [variants[0], food]
    );
    const meal = await insert('meals', tables.meals, { user_id: owner }, 4);
    await insert(
      'meal_foods',
      tables.meal_foods,
      {
        meal_id: meal,
        food_id: food,
        variant_id: variants[1],
        item_type: 'food',
      },
      5
    );

    const { code } = await service.createLink(owner, meal, 14);
    const result = await service.redeem(copier, code);

    const pick = (row: Record<string, unknown>, table: keyof typeof tables) =>
      Object.fromEntries(
        tables[table].map((c) => [c.column_name, row[c.column_name]])
      );
    const one = async (sql: string, params: unknown[]) =>
      (await db.query(sql, params)).rows;

    const [origMeal] = await one('SELECT * FROM meals WHERE id = $1', [meal]);
    const [copyMeal] = await one('SELECT * FROM meals WHERE id = $1', [
      result.meal_id,
    ]);
    expect(pick(copyMeal, 'meals')).toEqual(pick(origMeal, 'meals'));

    const [origItem] = await one(
      'SELECT * FROM meal_foods WHERE meal_id = $1',
      [meal]
    );
    const [copyItem] = await one(
      'SELECT * FROM meal_foods WHERE meal_id = $1',
      [result.meal_id]
    );
    expect(pick(copyItem, 'meal_foods')).toEqual(pick(origItem, 'meal_foods'));

    const [origFood] = await one('SELECT * FROM foods WHERE id = $1', [food]);
    const [copyFood] = await one('SELECT * FROM foods WHERE id = $1', [
      copyItem.food_id,
    ]);
    expect(copyFood.user_id).toBe(copier);
    expect(pick(copyFood, 'foods')).toEqual(pick(origFood, 'foods'));

    const servings = async (foodId: string) =>
      (
        await one(
          'SELECT * FROM food_variants WHERE food_id = $1 ORDER BY is_default DESC, serving_size',
          [foodId]
        )
      ).map((row) => pick(row, 'food_variants'));
    expect(await servings(copyFood.id)).toEqual(await servings(food));
    // The copied ingredient points at the copy of the serving it used.
    const [usedServing] = await one(
      'SELECT serving_size FROM food_variants WHERE id = $1',
      [copyItem.variant_id]
    );
    const [origServing] = await one(
      'SELECT serving_size FROM food_variants WHERE id = $1',
      [variants[1]]
    );
    expect(usedServing).toEqual(origServing);
  });

  it('refuses a food with more servings than a link may carry', async () => {
    const many = await insertFood(
      owner,
      'Many servings',
      false,
      Array.from(
        { length: MEAL_SHARE_MAX_SERVINGS_PER_FOOD + 1 },
        (_, i): [number, string, number, boolean] => [i + 1, 'g', 10, i === 0]
      )
    );
    const meal = await insertMeal(owner, 'Too many servings', [
      { food: many.food, variant: many.variants[0], quantity: 1, unit: 'g' },
    ]);
    await expect(service.createLink(owner, meal, 14)).rejects.toMatchObject({
      status: 422,
      code: 'MEAL_SHARE_TOO_LARGE',
    });
  });

  it('still links a public food when a serving the meal does not use is removed', async () => {
    const yogurt = await insertFood(publisher, 'Public yogurt', true, [
      [100, 'g', 60, true],
      [1, 'cup', 150, false],
    ]);
    const meal = await insertMeal(owner, 'Yogurt bowl', [
      {
        food: yogurt.food,
        variant: yogurt.variants[0],
        quantity: 150,
        unit: 'g',
      },
    ]);
    const { code } = await service.createLink(owner, meal, 14);
    await db.query('DELETE FROM food_variants WHERE id = $1', [
      yogurt.variants[1],
    ]);
    expect((await service.preview(taster, code)).foods_to_copy).toBe(0);
    const result = await service.redeem(taster, code);
    const row = (
      await db.query(
        'SELECT food_id, variant_id FROM meal_foods WHERE meal_id = $1',
        [result.meal_id]
      )
    ).rows[0];
    expect(row).toEqual({
      food_id: yogurt.food,
      variant_id: yogurt.variants[0],
    });
  });

  it('never copies a public meal its owner has since made private', async () => {
    const shared = await insertMeal(publisher, 'Public dressing', [
      { food: ids.milk, variant: ids.milkVariant, quantity: 30, unit: 'ml' },
    ]);
    await db.query('UPDATE meals SET is_public = TRUE WHERE id = $1', [shared]);
    const meal = await insertMeal(owner, 'Salad', [
      { child: shared, quantity: 1, unit: 'serving' },
    ]);
    const { code } = await service.createLink(owner, meal, 14);
    expect((await service.preview(taster, code)).name).toBe('Salad');
    await db.query('UPDATE meals SET is_public = FALSE WHERE id = $1', [
      shared,
    ]);
    const unavailable = { status: 409, code: 'MEAL_SHARE_FOOD_UNAVAILABLE' };
    await expect(service.preview(taster, code)).rejects.toMatchObject(
      unavailable
    );
    await expect(service.redeem(taster, code)).rejects.toMatchObject(
      unavailable
    );
    const copies = await db.query(
      "SELECT COUNT(*)::int AS n FROM meals WHERE user_id = $1 AND name = 'Public dressing'",
      [taster]
    );
    expect(copies.rows[0].n).toBe(0);
  });

  it('stops only the link generation the owner saw', async () => {
    const first = await service.createLink(owner, ids.topping, 14);
    const second = await service.createLink(owner, ids.topping, 14);
    await expect(
      service.revokeLink(owner, ids.topping, first.link_id)
    ).rejects.toMatchObject({ status: 409, code: 'MEAL_SHARE_CHANGED' });
    expect((await service.preview(recipient, second.code)).name).toBe(
      'Topping'
    );
    await service.revokeLink(owner, ids.topping, second.link_id);
    expect((await service.getStatus(owner, ids.topping)).active).toBe(false);
    // Stopping a link that is already gone is not an error.
    await service.revokeLink(owner, ids.topping, second.link_id);
  });

  it('makes a stop wait for a copy that has already read the link', async () => {
    const { code } = await service.createLink(owner, ids.topping, 14);
    const codeHash = createHash('sha256').update(code).digest('hex');
    const reader = ownerClient();
    await reader.connect();
    try {
      await reader.query('BEGIN');
      const held = await reader.query(
        'SELECT meal_id FROM public.meal_share_link_by_hash($1)',
        [codeHash]
      );
      expect(held.rows).toHaveLength(1);
      let stopped = false;
      const stop = service
        .revokeLink(owner, ids.topping)
        .then(() => (stopped = true));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(stopped).toBe(false);
      await reader.query('COMMIT');
      await stop;
      expect(stopped).toBe(true);
    } finally {
      await reader.end();
    }
    await expect(service.preview(recipient, code)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('leaves a recipient’s own photo choice alone and skips a removed file', async () => {
    const repository = (await import('../models/mealShareRepository.js'))
      .default;
    const images = await import('../services/mealShareImages.js');
    const mine = await insertMeal(recipient, 'Already pictured', [
      { food: ids.milk, variant: ids.milkVariant, quantity: 10, unit: 'ml' },
    ]);
    await db.query('UPDATE meals SET images = $1::jsonb WHERE id = $2', [
      JSON.stringify(['/uploads/meals/x/mine.jpg']),
      mine,
    ]);
    expect(
      await repository.setMealImages(recipient, mine, [
        `/uploads/meals/${mine}/copied.jpg`,
      ])
    ).toBe(false);
    const after = await db.query('SELECT images FROM meals WHERE id = $1', [
      mine,
    ]);
    expect(after.rows[0].images).toEqual(['/uploads/meals/x/mine.jpg']);

    const dir = path.join(uploadsDir, 'meals', mine);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'copied.jpg'), 'jpeg');
    await images.removeCopiedMealImages([`/uploads/meals/${mine}/copied.jpg`]);
    expect(existsSync(path.join(dir, 'copied.jpg'))).toBe(false);
    expect(
      await images.firstReadableSharedUpload([
        `/uploads/meals/${mine}/copied.jpg`,
      ])
    ).toBeNull();
  });

  it('refuses a meal with a food that can no longer be read', async () => {
    const gone = await insertFood(publisher, 'Withdrawn spread', true, [
      [10, 'g', 60, true],
    ]);
    const meal = await insertMeal(owner, 'Toast', [
      { food: ids.oats, variant: ids.oatsGram, quantity: 50, unit: 'g' },
      { food: gone.food, variant: gone.variants[0], quantity: 10, unit: 'g' },
    ]);
    // Made private after the meal was built: the owner cannot read it now.
    await db.query(
      'UPDATE foods SET shared_with_public = FALSE WHERE id = $1',
      [gone.food]
    );
    await expect(service.createLink(owner, meal, 14)).rejects.toMatchObject({
      status: 422,
      code: 'MEAL_SHARE_INCOMPLETE',
    });
    expect((await service.getStatus(owner, meal)).active).toBe(false);
  });

  it('refuses a meal whose linked meal was deleted, also from an older link', async () => {
    const side = await insertMeal(owner, 'Guacamole', [
      { food: ids.oats, variant: ids.oatsGram, quantity: 20, unit: 'g' },
    ]);
    const meal = await insertMeal(owner, 'Burrito bowl', [
      { food: ids.oats, variant: ids.oatsGram, quantity: 50, unit: 'g' },
      { child: side, quantity: 1, unit: 'serving', calories: 150 },
    ]);
    const { code } = await service.createLink(owner, meal, 14);
    await db.query('DELETE FROM meals WHERE id = $1', [side]);
    await expect(service.createLink(owner, meal, 14)).rejects.toMatchObject({
      status: 422,
      code: 'MEAL_SHARE_INCOMPLETE',
    });
    // A link stored before such rows were refused: the row has no linked meal.
    await db.query(
      `UPDATE meal_share_links
          SET snapshot = jsonb_set(snapshot, '{meals}', (
            SELECT jsonb_agg(
              jsonb_set(m, '{items}', (
                SELECT jsonb_agg(
                  CASE WHEN i->>'kind' = 'meal'
                       THEN jsonb_set(i, '{meal_ref}', 'null'::jsonb) ELSE i END)
                  FROM jsonb_array_elements(m->'items') i)))
              FROM jsonb_array_elements(snapshot->'meals') m))
        WHERE meal_id = $1`,
      [meal]
    );
    await expect(service.redeem(guest, code)).rejects.toMatchObject({
      status: 409,
      code: 'MEAL_SHARE_FOOD_UNAVAILABLE',
    });
    const copies = await db.query(
      'SELECT COUNT(*)::int AS n FROM meals WHERE user_id = $1',
      [guest]
    );
    expect(copies.rows[0].n).toBe(0);
  });

  it('reads a linked meal once however many rows use it', async () => {
    const side = await insertMeal(owner, 'Salsa', [
      { food: ids.oats, variant: ids.oatsGram, quantity: 20, unit: 'g' },
    ]);
    const meal = await insertMeal(
      owner,
      'Salsa five ways',
      Array.from({ length: 5 }, () => ({
        child: side,
        quantity: 1,
        unit: 'serving',
      }))
    );
    const { default: mealRepository } =
      await import('../models/mealRepository.js');
    const read = vi.spyOn(mealRepository, 'getMealById');
    try {
      await service.createLink(owner, meal, 14);
      const sideReads = read.mock.calls.filter(([id]) => id === side);
      expect(sideReads).toHaveLength(1);
    } finally {
      read.mockRestore();
    }
    const row = (
      await db.query(
        'SELECT snapshot FROM meal_share_links WHERE meal_id = $1',
        [meal]
      )
    ).rows[0];
    expect(row.snapshot.meals).toHaveLength(2);
  });

  it('returns the copy a person already has when the link is used again', async () => {
    const meal = await insertMeal(owner, 'Once only', [
      { food: ids.oats, variant: ids.oatsGram, quantity: 50, unit: 'g' },
    ]);
    const { code } = await service.createLink(owner, meal, 14);
    const count = async () =>
      (
        await db.query(
          `SELECT (SELECT COUNT(*)::int FROM meals WHERE user_id = $1) AS meals,
                  (SELECT COUNT(*)::int FROM foods WHERE user_id = $1) AS foods`,
          [repeater]
        )
      ).rows[0];
    // A retry that overlaps the first attempt must not write a second copy.
    const [a, b] = await Promise.all([
      service.redeem(repeater, code),
      service.redeem(repeater, code),
    ]);
    expect(a.meal_id).toBe(b.meal_id);
    expect([a.already_added, b.already_added].sort()).toEqual([false, true]);
    const after = await count();
    expect(after).toEqual({ meals: 1, foods: 1 });
    const again = await service.redeem(repeater, code);
    expect(again).toMatchObject({ meal_id: a.meal_id, already_added: true });
    expect(await count()).toEqual(after);
    // Once the copy is deleted the link can be used for a fresh one.
    await db.query('DELETE FROM meals WHERE id = $1', [a.meal_id]);
    const fresh = await service.redeem(repeater, code);
    expect(fresh.already_added).toBe(false);
    expect(fresh.meal_id).not.toBe(a.meal_id);
  });

  it('removes expired links and old copy records, and keeps live ones', async () => {
    const live = await insertMeal(owner, 'Live link', [
      { food: ids.oats, variant: ids.oatsGram, quantity: 50, unit: 'g' },
    ]);
    const dead = await insertMeal(owner, 'Dead link', [
      { food: ids.oats, variant: ids.oatsGram, quantity: 50, unit: 'g' },
    ]);
    await service.createLink(owner, live, 14);
    await service.createLink(owner, dead, 14);
    await db.query(
      "UPDATE meal_share_links SET expires_at = NOW() - INTERVAL '1 minute' WHERE meal_id = $1",
      [dead]
    );
    await db.query(
      `INSERT INTO meal_share_redemptions (user_id, code_hash, meal_id, created_at)
       VALUES ($1, 'old', $2, NOW() - INTERVAL '400 days'), ($1, 'recent', $2, NOW())`,
      [owner, live]
    );
    await service.cleanupExpired();
    const links = (
      await db.query(
        'SELECT meal_id FROM meal_share_links WHERE meal_id = ANY($1::uuid[])',
        [[live, dead]]
      )
    ).rows.map((r: { meal_id: string }) => r.meal_id);
    expect(links).toEqual([live]);
    const records = (
      await db.query(
        'SELECT code_hash FROM meal_share_redemptions WHERE user_id = $1 ORDER BY code_hash',
        [owner]
      )
    ).rows.map((r: { code_hash: string }) => r.code_hash);
    expect(records).toEqual(['recent']);
  });

  it('removes the link with its meal', async () => {
    const meal = await insertMeal(owner, 'Short lived', [
      { food: ids.oats, variant: ids.oatsGram, quantity: 50, unit: 'g' },
    ]);
    const { code } = await service.createLink(owner, meal, 1);
    await db.query('DELETE FROM meals WHERE id = $1', [meal]);
    await expect(service.preview(recipient, code)).rejects.toMatchObject({
      status: 404,
    });
  });
});
