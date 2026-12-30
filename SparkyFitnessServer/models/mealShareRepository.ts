import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  mealShareSnapshotSchema,
  type MealShareSnapshot,
  type MealShareSnapshotFood,
  type MealShareSnapshotVariant,
} from '@workspace/shared';
import { createFoodWithClient } from './food.js';
import mealRepository from './mealRepository.js';
import type { MealFoodInput } from '../types/nutrition.js';

/** A food row and its servings, as read for a share snapshot. */
export interface ShareFoodRow {
  id: string;
  user_id: string | null;
  name: string;
  brand: string | null;
  barcode: string | null;
  notes: string | null;
  is_custom: boolean | null;
  shared_with_public: boolean | null;
  provider_type: string | null;
  provider_external_id: string | null;
  fruit_veg_legume_percent: string | number | null;
  variants: Array<Record<string, unknown> & { id: string }>;
}

export interface LiveShareLink {
  meal_id: string;
  user_id: string;
  snapshot: unknown;
  expires_at: Date;
}

async function asUser<T>(
  userId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getClient(userId, userId);
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

/**
 * Foods (with every serving) the owner can read, for building a snapshot.
 * Read under the owner's own context, so only what they may see comes back.
 */
async function getFoodsWithVariants(
  userId: string,
  foodIds: string[]
): Promise<ShareFoodRow[]> {
  if (foodIds.length === 0) return [];
  return asUser(userId, async (client) => {
    const foods = await client.query(
      `SELECT id, user_id, name, brand, barcode, notes, is_custom, shared_with_public,
              provider_type, provider_external_id, fruit_veg_legume_percent
         FROM foods WHERE id = ANY($1::uuid[])`,
      [foodIds]
    );
    const variants = await client.query(
      `SELECT * FROM food_variants WHERE food_id = ANY($1::uuid[])
        ORDER BY is_default DESC, created_at ASC`,
      [foodIds]
    );
    const byFood = new Map<string, ShareFoodRow['variants']>();
    for (const v of variants.rows as ShareFoodRow['variants']) {
      const foodId = v.food_id as string;
      const list = byFood.get(foodId) ?? [];
      list.push(v);
      byFood.set(foodId, list);
    }
    return (foods.rows as Omit<ShareFoodRow, 'variants'>[]).map((f) => ({
      ...f,
      variants: byFood.get(f.id) ?? [],
    }));
  });
}

/** Saves the meal's link, replacing any earlier one (one live link per meal). */
/** The code as stored: AES-256-GCM with the server's API encryption key. */
export interface EncryptedShareCode {
  encryptedText: string | null;
  iv: string | null;
  tag: string | null;
}

async function saveLink(
  userId: string,
  mealId: string,
  codeHash: string,
  code: EncryptedShareCode,
  snapshot: MealShareSnapshot,
  expiresAt: Date
): Promise<void> {
  await asUser(userId, (client) =>
    client.query(
      `INSERT INTO meal_share_links
         (meal_id, user_id, code_hash, encrypted_code, code_iv, code_tag, snapshot, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
       ON CONFLICT (meal_id) DO UPDATE
         SET code_hash = EXCLUDED.code_hash,
             encrypted_code = EXCLUDED.encrypted_code,
             code_iv = EXCLUDED.code_iv, code_tag = EXCLUDED.code_tag,
             snapshot = EXCLUDED.snapshot,
             expires_at = EXCLUDED.expires_at, created_at = NOW()`,
      [
        mealId,
        userId,
        codeHash,
        code.encryptedText,
        code.iv,
        code.tag,
        JSON.stringify(snapshot),
        expiresAt,
      ]
    )
  );
}

/** The meal's live link, read as its owner (RLS), or null. */
async function getLiveLink(
  userId: string,
  mealId: string
): Promise<{
  expires_at: Date;
  code_hash: string;
  code: EncryptedShareCode;
} | null> {
  return asUser(userId, async (client) => {
    const { rows } = await client.query(
      `SELECT expires_at, code_hash, encrypted_code, code_iv, code_tag
         FROM meal_share_links
        WHERE meal_id = $1 AND expires_at > NOW()`,
      [mealId]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      expires_at: row.expires_at as Date,
      code_hash: row.code_hash as string,
      code: {
        encryptedText: row.encrypted_code,
        iv: row.code_iv,
        tag: row.code_tag,
      },
    };
  });
}

/**
 * Removes the meal's link; with `linkId`, only while that generation is the
 * live one (its code hash starts with it). Returns whether a row went.
 */
async function deleteLink(
  userId: string,
  mealId: string,
  linkId: string | null
): Promise<boolean> {
  return asUser(userId, async (client) => {
    const result = await client.query(
      `DELETE FROM meal_share_links
        WHERE meal_id = $1 AND ($2::text IS NULL OR left(code_hash, 16) = $2)`,
      [mealId, linkId]
    );
    return (result.rowCount ?? 0) > 0;
  });
}

/**
 * The live link whose code hashes to `codeHash`. Read by the server, not the
 * person opening it (they cannot read the owner's rows); only this one row is
 * read, and only its frozen snapshot is handed on.
 */
async function findLiveLinkByHash(
  userId: string,
  codeHash: string
): Promise<LiveShareLink | null> {
  // The link row is its owner's; the person opening it reads only the one live
  // row their code hashes to, through a narrow definer function (RLS policies).
  return asUser(userId, async (client) => {
    const { rows } = await client.query(
      'SELECT meal_id, user_id, snapshot, expires_at FROM public.meal_share_link_by_hash($1)',
      [codeHash]
    );
    return (rows[0] as LiveShareLink | undefined) ?? null;
  });
}

const VARIANT_COLUMNS = [
  'serving_size',
  'serving_unit',
  'calories',
  'protein',
  'carbs',
  'fat',
  'saturated_fat',
  'polyunsaturated_fat',
  'monounsaturated_fat',
  'trans_fat',
  'cholesterol',
  'sodium',
  'potassium',
  'dietary_fiber',
  'sugars',
  'vitamin_a',
  'vitamin_c',
  'calcium',
  'iron',
  'caffeine_mg',
  'water_ml',
  'alcohol_g',
  'abv_percent',
  'added_sugars',
  'glycemic_index',
  'custom_nutrients',
  'source',
  'ai_confidence',
  'allergens',
  'traces',
] as const;

async function insertExtraVariant(
  client: PoolClient,
  foodId: string,
  variant: MealShareSnapshotVariant
): Promise<string> {
  const values = VARIANT_COLUMNS.map((column) => {
    const value = variant[column];
    if (column === 'custom_nutrients') return value ?? {};
    if (column === 'source') return value ?? 'manual';
    return value ?? null;
  });
  const placeholders = VARIANT_COLUMNS.map((_, i) => `$${i + 2}`).join(', ');
  const { rows } = await client.query(
    `INSERT INTO food_variants (food_id, ${VARIANT_COLUMNS.join(', ')}, is_default, created_at, updated_at)
     VALUES ($1, ${placeholders}, FALSE, now(), now()) RETURNING id`,
    [foodId, ...values]
  );
  return rows[0].id as string;
}

/** A linked public food, if the person can still read it and its servings. */
async function reusablePublicFood(
  client: PoolClient,
  food: MealShareSnapshotFood
): Promise<Map<string, string> | null> {
  if (!food.public_food_id) return null;
  const variantIds = food.variants
    .map((v) => v.public_variant_id)
    .filter((id): id is string => !!id);
  if (variantIds.length !== food.variants.length) return null;
  const { rows } = await client.query(
    `SELECT fv.id FROM food_variants fv JOIN foods f ON f.id = fv.food_id
      WHERE f.id = $1 AND f.shared_with_public = TRUE AND fv.id = ANY($2::uuid[])`,
    [food.public_food_id, variantIds]
  );
  if (rows.length !== variantIds.length) return null;
  return new Map(food.variants.map((v) => [v.ref, v.public_variant_id!]));
}

/** A public food the link links to can no longer be linked as it stands. */
export class LinkedFoodUnavailableError extends Error {
  constructor() {
    super('A linked public food is no longer available');
    this.name = 'LinkedFoodUnavailableError';
  }
}

/**
 * Whether a public food the snapshot links to (someone else's) has since been
 * made private or lost a serving it uses. Such a food is never copied instead:
 * withdrawing it from public use must stop new copies through old links.
 */
async function hasUnavailableLinkedFood(
  userId: string,
  snapshot: MealShareSnapshot
): Promise<boolean> {
  return asUser(userId, async (client) => {
    for (const food of snapshot.foods) {
      if (food.public_food_id && !(await reusablePublicFood(client, food))) {
        return true;
      }
    }
    return false;
  });
}

/**
 * Writes the person's own copy of the link whose code hashes to `codeHash`, in
 * one transaction under their own context: copies of the owner's foods (public
 * foods of others stay linked), then the linked meals (each before the meals
 * that use it), then the shared meal. The link is read inside the transaction
 * and held (FOR SHARE) until it commits, so the owner's stop or a new link
 * waits for this copy, and once that answers no further copy can start.
 * Returns null when the link is no longer live.
 */
async function importSnapshot(
  userId: string,
  codeHash: string
): Promise<{
  id: string;
  name: string;
  snapshot: MealShareSnapshot;
  /** Every meal written, with the photos its snapshot carried. */
  meals: Array<{ id: string; images: string[] }>;
} | null> {
  const client = await getClient(userId, userId);
  try {
    await client.query('BEGIN');
    const { rows: links } = await client.query(
      'SELECT snapshot FROM public.meal_share_link_by_hash($1)',
      [codeHash]
    );
    const parsed = links[0]
      ? mealShareSnapshotSchema.safeParse(links[0].snapshot)
      : null;
    if (!parsed?.success) {
      await client.query('ROLLBACK');
      return null;
    }
    const snapshot = parsed.data;
    const foodIds = new Map<string, string>();
    const variantIds = new Map<string, string>();
    for (const food of snapshot.foods) {
      if (food.public_food_id) {
        const linked = await reusablePublicFood(client, food);
        if (!linked) throw new LinkedFoodUnavailableError();
        foodIds.set(food.ref, food.public_food_id);
        for (const [ref, id] of linked) variantIds.set(ref, id);
        continue;
      }
      const main = food.variants.find((v) => v.is_default) ?? food.variants[0];
      const created = await createFoodWithClient(client, {
        user_id: userId,
        name: food.name,
        brand: food.brand,
        barcode: food.barcode,
        notes: food.notes,
        is_custom: food.is_custom,
        provider_type: food.provider_type,
        provider_external_id: food.provider_external_id,
        fruit_veg_legume_percent: food.fruit_veg_legume_percent,
        shared_with_public: false,
        images: [],
        ...main,
        glycemic_index: main.glycemic_index ?? undefined,
        custom_nutrients: (main.custom_nutrients ?? {}) as Record<
          string,
          number
        >,
      });
      foodIds.set(food.ref, created.id as string);
      variantIds.set(main.ref, created.default_variant.id as string);
      for (const variant of food.variants) {
        if (variant === main) continue;
        variantIds.set(
          variant.ref,
          await insertExtraVariant(client, created.id as string, variant)
        );
      }
    }

    const mealIds = new Map<string, string>();
    const meals: Array<{ id: string; images: string[] }> = [];
    let root: { id: string; name: string } | null = null;
    for (const meal of snapshot.meals) {
      const foods: MealFoodInput[] = meal.items.map((item) => {
        const values = item.values as Partial<MealFoodInput>;
        if (item.kind === 'meal') {
          return {
            ...values,
            item_type: 'meal',
            child_meal_id: item.meal_ref
              ? (mealIds.get(item.meal_ref) ?? null)
              : null,
            food_id: null,
            variant_id: null,
            quantity: item.quantity,
            unit: item.unit,
          } as MealFoodInput;
        }
        return {
          ...values,
          item_type: 'food',
          food_id: foodIds.get(item.food_ref!)!,
          variant_id: item.variant_ref
            ? (variantIds.get(item.variant_ref) ?? null)
            : null,
          quantity: item.quantity,
          unit: item.unit,
        } as MealFoodInput;
      });
      const created = await mealRepository.createMeal(
        {
          user_id: userId,
          name: meal.name,
          description: meal.description,
          notes: meal.notes,
          is_public: false,
          serving_size: meal.serving_size,
          serving_unit: meal.serving_unit,
          total_servings: meal.total_servings,
          prep_minutes: meal.prep_minutes,
          cook_minutes: meal.cook_minutes,
          source_url: meal.source_url,
          tags: meal.tags,
          recipe_steps: meal.recipe_steps.map((step) => ({
            text: step.text,
            section: step.section ?? null,
            timer_seconds: step.timer_seconds ?? null,
          })),
          images: [],
          foods,
        },
        client
      );
      mealIds.set(meal.ref, created.id as string);
      meals.push({ id: created.id as string, images: meal.images });
      if (meal.ref === snapshot.root) {
        root = { id: created.id as string, name: created.name as string };
      }
    }
    if (!root) throw new Error('Share snapshot has no root meal');
    await client.query('COMMIT');
    return { ...root, snapshot, meals };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Sets a copied meal's photos once they are in its own folder, but only while
 * the meal still has none: a change the recipient made in the meantime wins.
 * Returns whether the photos were set.
 */
async function setMealImages(
  userId: string,
  mealId: string,
  images: string[]
): Promise<boolean> {
  return asUser(userId, async (client) => {
    const result = await client.query(
      `UPDATE meals SET images = $1::jsonb, updated_at = now()
        WHERE id = $2 AND user_id = $3
          AND (images IS NULL OR images = '[]'::jsonb)`,
      [JSON.stringify(images), mealId, userId]
    );
    return (result.rowCount ?? 0) > 0;
  });
}

export default {
  hasUnavailableLinkedFood,
  getFoodsWithVariants,
  setMealImages,
  saveLink,
  getLiveLink,
  deleteLink,
  findLiveLinkByHash,
  importSnapshot,
};
