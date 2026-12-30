import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getClient, getSystemClient } from '../db/poolManager.js';
import {
  MEAL_SHARE_VARIANT_NUMBER_FIELDS,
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
  provider_nutriscore_grade: string | null;
  nutri_score_category: string | null;
  is_quick_food: boolean | null;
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
              provider_type, provider_external_id, fruit_veg_legume_percent,
              provider_nutriscore_grade, nutri_score_category, is_quick_food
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
  ...MEAL_SHARE_VARIANT_NUMBER_FIELDS,
  'glycemic_index',
  'custom_nutrients',
  'source',
  'ai_confidence',
  'allergens',
  'traces',
] as const;

/**
 * Adds a copied food's other servings in one statement and returns the new id
 * for each snapshot ref. Ids are chosen here so each row is matched to its ref.
 */
async function insertExtraVariants(
  client: PoolClient,
  foodId: string,
  variants: readonly MealShareSnapshotVariant[]
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  if (variants.length === 0) return ids;
  const params: unknown[] = [foodId];
  const tuples = variants.map((variant) => {
    const id = randomUUID();
    ids.set(variant.ref, id);
    const values = VARIANT_COLUMNS.map((column) => {
      const value = variant[column];
      if (column === 'custom_nutrients') return value ?? {};
      if (column === 'source') return value ?? 'manual';
      return value ?? null;
    });
    const start = params.length + 1;
    params.push(id, ...values);
    const slots = [id, ...values].map((_, i) => `$${start + i}`).join(', ');
    return `(${slots}, $1, FALSE, now(), now())`;
  });
  await client.query(
    `INSERT INTO food_variants (id, ${VARIANT_COLUMNS.join(', ')}, food_id, is_default, created_at, updated_at)
     VALUES ${tuples.join(', ')}`,
    params
  );
  return ids;
}

/** The servings each food is used with across the snapshot's meals. */
function usedVariantRefs(
  snapshot: MealShareSnapshot
): Map<string, Set<string>> {
  const used = new Map<string, Set<string>>();
  for (const meal of snapshot.meals) {
    for (const item of meal.items) {
      if (item.kind !== 'food' || !item.food_ref) continue;
      const refs = used.get(item.food_ref) ?? new Set<string>();
      if (item.variant_ref) refs.add(item.variant_ref);
      used.set(item.food_ref, refs);
    }
  }
  return used;
}

/**
 * A linked public food, if the person can still read it and the servings the
 * meal uses: a serving the meal does not use may come and go.
 */
async function reusablePublicFood(
  client: PoolClient,
  food: MealShareSnapshotFood,
  usedRefs: ReadonlySet<string>
): Promise<Map<string, string> | null> {
  if (!food.public_food_id) return null;
  const needed = food.variants.filter((v) => usedRefs.has(v.ref));
  if (needed.some((v) => !v.public_variant_id)) return null;
  const variantIds = needed.map((v) => v.public_variant_id!);
  const { rows } = await client.query(
    `SELECT f.id,
            (SELECT COUNT(*)::int FROM food_variants fv
              WHERE fv.food_id = f.id AND fv.id = ANY($2::uuid[])) AS found
       FROM foods f
      WHERE f.id = $1 AND f.shared_with_public = TRUE`,
    [food.public_food_id, variantIds]
  );
  if (!rows[0] || rows[0].found !== variantIds.length) return null;
  return new Map(needed.map((v) => [v.ref, v.public_variant_id!]));
}

/** Whether every public meal of another account the link holds is still public. */
async function publicMealsStillPublic(
  client: PoolClient,
  snapshot: MealShareSnapshot
): Promise<boolean> {
  const ids = snapshot.meals
    .map((m) => m.public_meal_id)
    .filter((id): id is string => !!id);
  if (ids.length === 0) return true;
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS n FROM meals
      WHERE id = ANY($1::uuid[]) AND is_public = TRUE`,
    [ids]
  );
  return rows[0].n === new Set(ids).size;
}

/** A public food or meal the link holds is no longer available as it stands. */
export class LinkedFoodUnavailableError extends Error {
  constructor() {
    super('A linked public food or meal is no longer available');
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
    if (!(await publicMealsStillPublic(client, snapshot))) return true;
    const used = usedVariantRefs(snapshot);
    for (const food of snapshot.foods) {
      if (
        food.public_food_id &&
        !(await reusablePublicFood(
          client,
          food,
          used.get(food.ref) ?? new Set()
        ))
      ) {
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
  /** True when the person already had a copy from this link. */
  already: boolean;
} | null> {
  const client = await getClient(userId, userId);
  try {
    await client.query('BEGIN');
    // One copy per person and link at a time, so a retry that overlaps the
    // first attempt waits for it and then finds its copy.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`meal-share:${userId}:${codeHash}`]
    );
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
    const { rows: earlier } = await client.query(
      `SELECT m.id, m.name
         FROM meal_share_redemptions r
         JOIN meals m ON m.id = r.meal_id
        WHERE r.user_id = $1 AND r.code_hash = $2`,
      [userId, codeHash]
    );
    if (earlier[0]) {
      await client.query('COMMIT');
      return {
        id: earlier[0].id as string,
        name: String(earlier[0].name),
        snapshot,
        meals: [],
        already: true,
      };
    }
    if (!(await publicMealsStillPublic(client, snapshot))) {
      throw new LinkedFoodUnavailableError();
    }
    const used = usedVariantRefs(snapshot);
    const foodIds = new Map<string, string>();
    const variantIds = new Map<string, string>();
    for (const food of snapshot.foods) {
      if (food.public_food_id) {
        const linked = await reusablePublicFood(
          client,
          food,
          used.get(food.ref) ?? new Set()
        );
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
        provider_nutriscore_grade: food.provider_nutriscore_grade,
        nutri_score_category: food.nutri_score_category,
        is_quick_food: food.is_quick_food,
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
      const extra = await insertExtraVariants(
        client,
        created.id as string,
        food.variants.filter((variant) => variant !== main)
      );
      for (const [ref, id] of extra) variantIds.set(ref, id);
    }

    const mealIds = new Map<string, string>();
    const meals: Array<{ id: string; images: string[] }> = [];
    let root: { id: string; name: string } | null = null;
    for (const meal of snapshot.meals) {
      const foods: MealFoodInput[] = meal.items.map((item) => {
        const values = item.values as Partial<MealFoodInput>;
        if (item.kind === 'meal') {
          // A row with no linked meal (from a link made before these were
          // refused) cannot be written under the ingredient policy.
          if (!item.meal_ref || !mealIds.get(item.meal_ref)) {
            throw new LinkedFoodUnavailableError();
          }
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
    await client.query(
      `INSERT INTO meal_share_redemptions (user_id, code_hash, meal_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, code_hash) DO UPDATE SET
         meal_id = EXCLUDED.meal_id, created_at = NOW()`,
      [userId, codeHash, root.id]
    );
    await client.query('COMMIT');
    return { ...root, snapshot, meals, already: false };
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

/** A meal's current photos as the recipient sees them; [] when it is gone. */
async function getMealImages(
  userId: string,
  mealId: string
): Promise<string[]> {
  return asUser(userId, async (client) => {
    const { rows } = await client.query(
      'SELECT images FROM meals WHERE id = $1 AND user_id = $2',
      [mealId, userId]
    );
    const images = rows[0]?.images;
    return Array.isArray(images) ? images.map(String) : [];
  });
}

/**
 * Removes links that have expired and copy records too old to belong to a
 * live link. Runs without a user context: it is housekeeping across accounts.
 */
async function deleteExpired(maxLinkDays: number): Promise<{
  links: number;
  redemptions: number;
}> {
  const client = await getSystemClient();
  try {
    const links = await client.query(
      'DELETE FROM meal_share_links WHERE expires_at <= NOW()'
    );
    const redemptions = await client.query(
      `DELETE FROM meal_share_redemptions
        WHERE created_at < NOW() - make_interval(days => $1)`,
      [maxLinkDays]
    );
    return {
      links: links.rowCount ?? 0,
      redemptions: redemptions.rowCount ?? 0,
    };
  } finally {
    client.release();
  }
}

export default {
  deleteExpired,
  getMealImages,
  hasUnavailableLinkedFood,
  getFoodsWithVariants,
  setMealImages,
  saveLink,
  getLiveLink,
  deleteLink,
  findLiveLinkByHash,
  importSnapshot,
};
