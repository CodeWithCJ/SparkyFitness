import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  FOOD_VARIANT_NUTRIENT_FIELDS,
  MEAL_SHARE_MAX_DAYS,
  MEAL_SHARE_MAX_ITEMS_PER_MEAL,
  MEAL_SHARE_MAX_SERVINGS_PER_FOOD,
  MEAL_SHARE_VARIANT_NUMBER_FIELDS,
  mealRecipeFieldsSchema,
  mealShareCodeSchema,
  mealShareSnapshotSchema,
  type MealShareLinkResponse,
  type MealSharePreviewItem,
  type MealSharePreviewResponse,
  type MealShareRedeemResponse,
  type MealShareSnapshot,
  type MealShareSnapshotFood,
  type MealShareSnapshotItem,
  type MealShareSnapshotMeal,
  type MealShareStatusResponse,
} from '@workspace/shared';
import mealRepository from '../models/mealRepository.js';
import mealShareRepository, {
  LinkedFoodUnavailableError,
  type EncryptedShareCode,
  type ShareFoodRow,
} from '../models/mealShareRepository.js';
import rateLimitWindowRepository from '../models/rateLimitWindowRepository.js';
import {
  copySharedMealImages,
  firstReadableSharedUpload,
  removeCopiedMealImages,
  shareableMealImages,
} from './mealShareImages.js';
import { log } from '../config/logging.js';
import { decrypt, encrypt, ENCRYPTION_KEY } from '../security/encryption.js';

/** An error the routes answer with its own status and code. */
export class MealShareError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'MealShareError';
    this.status = status;
    this.code = code;
  }
}

const incomplete = () =>
  new MealShareError(
    422,
    'MEAL_SHARE_INCOMPLETE',
    'This meal uses a food or meal that can no longer be read, so it cannot be shared. Replace or remove that ingredient first.'
  );

const notYours = () =>
  new MealShareError(
    422,
    'MEAL_SHARE_NOT_YOURS',
    'This meal uses meals or foods from another account that are not public, so it cannot be shared'
  );

/**
 * Removes copied photo files the meal does not use. When the meal's photos
 * cannot be read, the files are kept: a stray file is better than a broken
 * photo.
 */
async function removeUnusedCopies(
  userId: string,
  mealId: string,
  images: string[]
): Promise<void> {
  if (images.length === 0) return;
  let used: string[];
  try {
    used = await mealShareRepository.getMealImages(userId, mealId);
  } catch (error) {
    log('warn', `[meal-share] Kept photo copies for meal ${mealId}`, error);
    return;
  }
  const keep = new Set(used);
  await removeCopiedMealImages(images.filter((image) => !keep.has(image)));
}

const foodUnavailable = () =>
  new MealShareError(
    409,
    'MEAL_SHARE_FOOD_UNAVAILABLE',
    'A public food or meal this meal uses is no longer available, so the copy cannot be added. Ask for a new link.'
  );

/** Identifies one link generation, so a stop never ends a newer link. */
const linkIdOf = (codeHash: string) => codeHash.slice(0, 16);

const mealNotFound = () =>
  new MealShareError(404, 'MEAL_NOT_FOUND', 'Meal not found');
const linkInvalid = () =>
  new MealShareError(
    404,
    'MEAL_SHARE_INVALID',
    'This share link is not valid or has expired'
  );

/** Links made per person in a window. */
export const LINKS_PER_WINDOW = 30;
export const LINK_WINDOW_MS = 60 * 60 * 1000;
/** Previews and copies tried per person (a wrong code included) in a window. */
export const OPEN_ATTEMPTS_PER_WINDOW = 20;
export const OPEN_WINDOW_MS = 15 * 60 * 1000;
/** Linked-meal levels followed below the shared meal (the meal builder allows 5). */
const MAX_DEPTH = 6;
/** Keeps a single link's copy bounded. */
export const MAX_SHARED_FOODS = 300;
export const MAX_SHARED_MEALS = 50;

/** Columns of a meal_foods row handed over as the ingredient's saved values. */
const ITEM_VALUE_COLUMNS = [
  'serving_size',
  'serving_unit',
  ...FOOD_VARIANT_NUTRIENT_FIELDS,
  'water_ml',
  'glycemic_index',
  'custom_nutrients',
] as const;

export function hashShareCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

/** A 128-bit random code, base64url (22 characters). */
export function newShareCode(): string {
  return randomBytes(16).toString('base64url');
}

async function rateLimit(
  key: string,
  max: number,
  windowMs: number
): Promise<void> {
  const { count, resetInMs } = await rateLimitWindowRepository.hit(
    key,
    windowMs
  );
  if (count > max) {
    throw new MealShareError(
      429,
      'MEAL_SHARE_RATE_LIMITED',
      `Too many attempts. Try again in ${Math.max(1, Math.ceil(resetInMs / 1000))} seconds.`
    );
  }
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function stringList(value: unknown): string[] | null {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string')
    : null;
}

type MealRow = Record<string, unknown> & {
  id: string;
  user_id: string;
  is_public?: boolean | null;
  foods?: Array<Record<string, unknown>>;
};

/**
 * Builds what a link hands over: the meal, every meal it links (depth first,
 * so each linked meal is listed before the meals that use it) and the foods
 * they use. Everything is read under the owner's own context. Ids are replaced
 * by short references; the one place a meal id remains is the path of a photo
 * uploaded to it, which is served to any signed-in person anyway.
 */
export async function buildSnapshot(
  userId: string,
  mealId: string
): Promise<MealShareSnapshot> {
  const root = (await mealRepository.getMealById(mealId, userId, undefined, {
    snapshotOnly: true,
  })) as MealRow | undefined;
  if (!root || root.user_id !== userId) throw mealNotFound();

  const mealRefs = new Map<string, string>();
  const meals: MealShareSnapshotMeal[] = [];
  const foodIds = new Set<string>();

  const ref = (prefix: string, n: number) => `${prefix}${n}`;
  const foodRefs = new Map<string, string>();
  const variantRefs = new Map<string, string>();
  const foodRef = (id: string) => {
    let r = foodRefs.get(id);
    if (!r) {
      r = ref('f', foodRefs.size + 1);
      foodRefs.set(id, r);
    }
    return r;
  };
  const variantRef = (id: string) => {
    let r = variantRefs.get(id);
    if (!r) {
      r = ref('v', variantRefs.size + 1);
      variantRefs.set(id, r);
    }
    return r;
  };

  const visiting = new Set<string>();
  async function visit(meal: MealRow, depth: number): Promise<string> {
    const known = mealRefs.get(meal.id);
    if (known) return known;
    if (meals.length + visiting.size >= MAX_SHARED_MEALS) {
      throw new MealShareError(
        422,
        'MEAL_SHARE_TOO_LARGE',
        `A shared meal can use at most ${MAX_SHARED_MEALS} meals`
      );
    }
    if ((meal.foods?.length ?? 0) > MEAL_SHARE_MAX_ITEMS_PER_MEAL) {
      throw new MealShareError(
        422,
        'MEAL_SHARE_TOO_LARGE',
        `A shared meal can hold at most ${MEAL_SHARE_MAX_ITEMS_PER_MEAL} ingredients`
      );
    }
    visiting.add(meal.id);
    const items: MealShareSnapshotItem[] = [];
    for (const row of meal.foods ?? []) {
      const values: Record<string, unknown> = {};
      for (const column of ITEM_VALUE_COLUMNS) values[column] = row[column];
      const quantity = num(row.quantity) ?? 0;
      const unit = String(row.unit ?? '');
      if (row.item_type === 'meal') {
        const childId = text(row.child_meal_id);
        // A linked meal that was deleted leaves a row pointing nowhere, which
        // cannot be written into another library: refuse it here, not at the
        // recipient's end.
        if (!childId) throw incomplete();
        if (visiting.has(childId) || depth >= MAX_DEPTH) {
          throw new MealShareError(
            422,
            'MEAL_SHARE_TOO_LARGE',
            'This meal nests other meals too deeply to share'
          );
        }
        // A linked meal used on several rows is read and checked once.
        let mealRefValue = mealRefs.get(childId);
        if (!mealRefValue) {
          const child = (await mealRepository.getMealById(
            childId,
            userId,
            undefined,
            { snapshotOnly: true }
          )) as MealRow | undefined;
          if (!child) throw incomplete();
          // Only the owner's meals and public ones are handed on: a meal the
          // owner can read through family access is not theirs to give.
          if (child.user_id !== userId && !child.is_public) throw notYours();
          mealRefValue = await visit(child, depth + 1);
        }
        items.push({
          kind: 'meal',
          food_ref: null,
          variant_ref: null,
          meal_ref: mealRefValue,
          quantity,
          unit,
          values: { ...values, food_name: row.child_meal_name ?? null },
        });
        continue;
      }
      const foodId = text(row.food_id);
      if (!foodId) continue;
      foodIds.add(foodId);
      const variantId = text(row.variant_id);
      items.push({
        kind: 'food',
        food_ref: foodRef(foodId),
        variant_ref: variantId ? variantRef(variantId) : null,
        meal_ref: null,
        quantity,
        unit,
        values,
      });
    }
    visiting.delete(meal.id);
    const mealRef = ref('m', meals.length + 1);
    mealRefs.set(meal.id, mealRef);
    meals.push({
      ref: mealRef,
      public_meal_id: meal.user_id === userId ? null : meal.id,
      name: String(meal.name),
      description: text(meal.description),
      notes: text(meal.notes),
      serving_size: num(meal.serving_size) ?? 1,
      serving_unit: text(meal.serving_unit) ?? 'serving',
      total_servings: num(meal.total_servings) ?? 1,
      ...recipeFieldsOf(meal),
      images: shareableMealImages(meal.images, meal.id),
      items,
    });
    return mealRef;
  }

  const rootRef = await visit(root, 0);
  if (foodIds.size > MAX_SHARED_FOODS) {
    throw new MealShareError(
      422,
      'MEAL_SHARE_TOO_LARGE',
      `A shared meal can use at most ${MAX_SHARED_FOODS} foods`
    );
  }

  const rows = await mealShareRepository.getFoodsWithVariants(userId, [
    ...foodIds,
  ]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const foods: MealShareSnapshotFood[] = [];
  for (const [id, fRef] of foodRefs) {
    const row = byId.get(id);
    if (!row || row.variants.length === 0) {
      // Cannot be read any more. Leaving it out would hand over a meal with
      // an ingredient missing and totals that no longer add up.
      throw incomplete();
    }
    if (row.variants.length > MEAL_SHARE_MAX_SERVINGS_PER_FOOD) {
      throw new MealShareError(
        422,
        'MEAL_SHARE_TOO_LARGE',
        `A shared food can have at most ${MEAL_SHARE_MAX_SERVINGS_PER_FOOD} servings`
      );
    }
    // The owner's own foods are copied and public ones linked; a food the
    // owner reads through family access is not theirs to give.
    if (row.user_id !== userId && !row.shared_with_public) throw notYours();
    foods.push(snapshotFood(userId, row, fRef, variantRef));
  }
  // Ingredient rows pointing at a serving the food no longer has fall back to its default.
  const knownVariants = new Set(
    foods.flatMap((f) => f.variants.map((v) => v.ref))
  );
  for (const meal of meals) {
    for (const item of meal.items) {
      if (item.variant_ref && !knownVariants.has(item.variant_ref)) {
        item.variant_ref = null;
      }
    }
  }
  return { v: 1, root: rootRef, meals, foods };
}

function snapshotFood(
  userId: string,
  row: ShareFoodRow,
  fRef: string,
  variantRef: (id: string) => string
): MealShareSnapshotFood {
  // Someone else's public food is linked, so the copy keeps pointing at the shared original.
  const linkPublic = !!row.shared_with_public && row.user_id !== userId;
  return {
    ref: fRef,
    public_food_id: linkPublic ? row.id : null,
    name: row.name,
    brand: text(row.brand),
    barcode: text(row.barcode),
    notes: text(row.notes),
    is_custom: row.is_custom ?? true,
    provider_type: text(row.provider_type),
    provider_external_id: text(row.provider_external_id),
    fruit_veg_legume_percent: num(row.fruit_veg_legume_percent),
    provider_nutriscore_grade: text(row.provider_nutriscore_grade),
    nutri_score_category: text(row.nutri_score_category),
    is_quick_food: !!row.is_quick_food,
    variants: row.variants.map((v) => {
      const variant = {
        ref: variantRef(v.id),
        public_variant_id: linkPublic ? v.id : null,
        is_default: !!v.is_default,
        serving_size: num(v.serving_size) ?? 1,
        serving_unit: text(v.serving_unit) ?? 'g',
        glycemic_index: text(v.glycemic_index),
        custom_nutrients:
          v.custom_nutrients && typeof v.custom_nutrients === 'object'
            ? (v.custom_nutrients as Record<string, unknown>)
            : null,
        source: text(v.source),
        ai_confidence: text(v.ai_confidence),
        allergens: stringList(v.allergens),
        traces: stringList(v.traces),
      } as MealShareSnapshotFood['variants'][number];
      for (const column of MEAL_SHARE_VARIANT_NUMBER_FIELDS) {
        variant[column] = num(v[column]);
      }
      return variant;
    }),
  };
}

export async function createLink(
  userId: string,
  mealId: string,
  expiresInDays: number
): Promise<MealShareLinkResponse> {
  await rateLimit(`meal-share:${userId}`, LINKS_PER_WINDOW, LINK_WINDOW_MS);
  const snapshot = await buildSnapshot(userId, mealId);
  const code = newShareCode();
  const codeHash = hashShareCode(code);
  const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
  await mealShareRepository.saveLink(
    userId,
    mealId,
    codeHash,
    await encrypt(code, ENCRYPTION_KEY),
    snapshot,
    expiresAt
  );
  log(
    'info',
    `[meal-share] Link made for meal ${mealId} (${snapshot.meals.length} meals, ${snapshot.foods.length} foods)`
  );
  return {
    code,
    expires_at: expiresAt.toISOString(),
    link_id: linkIdOf(codeHash),
  };
}

/**
 * The live link's code, or null when it cannot be shown again: a link made
 * before codes were kept, a key that changed, or a code that no longer
 * matches its format.
 */
async function readStoredCode(
  stored: EncryptedShareCode
): Promise<string | null> {
  try {
    const code = await decrypt(
      stored.encryptedText,
      stored.iv,
      stored.tag,
      ENCRYPTION_KEY
    );
    return code && mealShareCodeSchema.safeParse(code).success ? code : null;
  } catch (error) {
    log('warn', '[meal-share] A stored link code could not be read', error);
    return null;
  }
}

/**
 * The meal's recipe details for a snapshot, each checked with the same rules a
 * meal save uses; a value that no longer passes is left out, not the link.
 */
function recipeFieldsOf(meal: Record<string, unknown>) {
  const shape = mealRecipeFieldsSchema.shape;
  const field = <T>(schema: z.ZodType<T | undefined>, value: unknown) => {
    const parsed = schema.safeParse(value ?? undefined);
    return parsed.success ? parsed.data : undefined;
  };
  return {
    prep_minutes: field(shape.prep_minutes, meal.prep_minutes) ?? null,
    cook_minutes: field(shape.cook_minutes, meal.cook_minutes) ?? null,
    source_url: field(shape.source_url, meal.source_url) ?? null,
    tags: field(shape.tags, meal.tags) ?? [],
    recipe_steps: field(shape.recipe_steps, meal.recipe_steps) ?? [],
  };
}

async function requireOwnMeal(userId: string, mealId: string): Promise<void> {
  const owner = await mealRepository.getMealOwnerId(mealId, userId);
  if (owner !== userId) throw mealNotFound();
}

export async function getStatus(
  userId: string,
  mealId: string
): Promise<MealShareStatusResponse> {
  await requireOwnMeal(userId, mealId);
  const link = await mealShareRepository.getLiveLink(userId, mealId);
  if (!link) {
    return { active: false, expires_at: null, code: null, link_id: null };
  }
  return {
    active: true,
    expires_at: new Date(link.expires_at).toISOString(),
    code: await readStoredCode(link.code),
    link_id: linkIdOf(link.code_hash),
  };
}

/**
 * Stops the meal's link. Given `linkId`, only that generation is stopped: when
 * another session has made a newer link since, the stop is refused (409)
 * rather than ending a link that may already have been sent.
 */
export async function revokeLink(
  userId: string,
  mealId: string,
  linkId?: string
): Promise<void> {
  await requireOwnMeal(userId, mealId);
  const removed = await mealShareRepository.deleteLink(
    userId,
    mealId,
    linkId ?? null
  );
  if (!removed && linkId) {
    const live = await mealShareRepository.getLiveLink(userId, mealId);
    if (live && linkIdOf(live.code_hash) !== linkId) {
      throw new MealShareError(
        409,
        'MEAL_SHARE_CHANGED',
        'A newer link has been made for this meal'
      );
    }
  }
}

async function openLink(
  userId: string,
  code: string
): Promise<{ snapshot: MealShareSnapshot; expiresAt: Date }> {
  // Counted before the lookup, so wrong codes count too.
  await rateLimit(
    `meal-share-open:${userId}`,
    OPEN_ATTEMPTS_PER_WINDOW,
    OPEN_WINDOW_MS
  );
  const link = await mealShareRepository.findLiveLinkByHash(
    userId,
    hashShareCode(code.trim())
  );
  if (!link) throw linkInvalid();
  const parsed = mealShareSnapshotSchema.safeParse(link.snapshot);
  if (!parsed.success) {
    log('warn', `[meal-share] Stored snapshot for ${link.meal_id} is invalid`);
    throw linkInvalid();
  }
  return { snapshot: parsed.data, expiresAt: new Date(link.expires_at) };
}

function itemCalories(
  item: MealShareSnapshotItem,
  foods: Map<string, MealShareSnapshotFood>
): number | null {
  let calories = num(item.values.calories);
  let servingSize = num(item.values.serving_size);
  let servingUnit = text(item.values.serving_unit);
  if (item.kind === 'food' && (calories === null || servingSize === null)) {
    const food = item.food_ref ? foods.get(item.food_ref) : undefined;
    const variant =
      food?.variants.find((v) => v.ref === item.variant_ref) ??
      food?.variants.find((v) => v.is_default) ??
      food?.variants[0];
    if (variant) {
      calories = calories ?? variant.calories;
      servingSize = servingSize ?? variant.serving_size;
      servingUnit = servingUnit ?? variant.serving_unit;
    }
  }
  // Only when the amount is in the serving's own unit; other units need the
  // app's unit conversion, so they are left out rather than guessed.
  if (
    calories === null ||
    !servingSize ||
    servingSize <= 0 ||
    servingUnit !== item.unit
  ) {
    return null;
  }
  return Math.round((calories * item.quantity) / servingSize);
}

export async function preview(
  userId: string,
  code: string
): Promise<MealSharePreviewResponse> {
  const { snapshot, expiresAt } = await openLink(userId, code);
  // The same check redeem makes: a public food or meal since made private (or
  // a serving the meal uses since removed) is neither linked nor copied.
  if (await mealShareRepository.hasUnavailableLinkedFood(userId, snapshot)) {
    throw foodUnavailable();
  }
  const root = snapshot.meals.find((m) => m.ref === snapshot.root)!;
  const foods = new Map(snapshot.foods.map((f) => [f.ref, f]));
  const mealNames = new Map(snapshot.meals.map((m) => [m.ref, m.name]));
  const items: MealSharePreviewItem[] = root.items.map((item) => {
    const food = item.food_ref ? foods.get(item.food_ref) : undefined;
    const name =
      item.kind === 'meal'
        ? ((item.meal_ref && mealNames.get(item.meal_ref)) ??
          text(item.values.food_name) ??
          '')
        : (food?.name ?? '');
    return {
      kind: item.kind,
      name,
      brand: food?.brand ?? null,
      quantity: item.quantity,
      unit: item.unit,
      calories: itemCalories(item, foods),
    };
  });
  return {
    name: root.name,
    description: root.description,
    notes: root.notes,
    serving_size: root.serving_size,
    serving_unit: root.serving_unit,
    total_servings: root.total_servings,
    // Only this server's own uploads, and only one whose file is still there.
    image: await firstReadableSharedUpload(root.images),
    items,
    foods_to_copy: snapshot.foods.filter((f) => !f.public_food_id).length,
    linked_meals: snapshot.meals.length - 1,
    expires_at: expiresAt.toISOString(),
  };
}

export async function redeem(
  userId: string,
  code: string
): Promise<MealShareRedeemResponse> {
  // Counts the attempt and refuses a dead or malformed link early.
  await openLink(userId, code);
  let created: Awaited<ReturnType<typeof mealShareRepository.importSnapshot>>;
  try {
    // Reads the link again inside the copy's transaction and holds it, so a
    // stop or a new link waits for this copy and is final once it answers.
    created = await mealShareRepository.importSnapshot(
      userId,
      hashShareCode(code.trim())
    );
  } catch (error) {
    if (error instanceof LinkedFoodUnavailableError) throw foodUnavailable();
    throw error;
  }
  if (!created) throw linkInvalid();
  const { snapshot } = created;
  if (created.already) {
    log('info', `[meal-share] Link already used: meal ${created.id} returned`);
    return { meal_id: created.id, name: created.name, already_added: true };
  }
  // Photos are copied after the copy is saved: files are not part of the
  // transaction, and a photo that fails leaves the meal without it.
  for (const meal of created.meals) {
    if (meal.images.length === 0) continue;
    let images: string[] = [];
    try {
      images = await copySharedMealImages(meal.images, meal.id);
      if (
        images.length > 0 &&
        !(await mealShareRepository.setMealImages(userId, meal.id, images))
      ) {
        // The recipient already changed or removed the meal: keep their
        // choice and leave no unreferenced files behind.
        await removeCopiedMealImages(images);
      }
    } catch (error) {
      log('warn', `[meal-share] Photos not added to meal ${meal.id}`, error);
      // The photos may have been set even though the answer was lost: remove
      // only copies the meal is known not to use, and keep them if unsure.
      await removeUnusedCopies(userId, meal.id, images);
    }
  }
  log(
    'info',
    `[meal-share] Copy added as meal ${created.id} (${snapshot.meals.length} meals, ${snapshot.foods.length} foods)`
  );
  return { meal_id: created.id, name: created.name, already_added: false };
}

export default {
  buildSnapshot,
  createLink,
  getStatus,
  revokeLink,
  preview,
  redeem,
};

/** Daily housekeeping: expired links and copy records no link can match. */
export async function cleanupExpired(): Promise<void> {
  const removed = await mealShareRepository.deleteExpired(MEAL_SHARE_MAX_DAYS);
  if (removed.links > 0 || removed.redemptions > 0) {
    log(
      'info',
      `[meal-share] Removed ${removed.links} expired link(s) and ${removed.redemptions} old copy record(s)`
    );
  }
}
