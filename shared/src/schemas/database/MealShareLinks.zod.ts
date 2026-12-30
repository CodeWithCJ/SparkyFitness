import { z } from 'zod';
import { recipeStepSchema } from '../api/Recipe.api.zod.ts';
import { FOOD_VARIANT_NUTRIENT_FIELDS } from '../../constants/foodVariantNutrients.ts';

const nullableNumber = z.number().finite().nullable();

/** Servings one shared food may carry, so a copy stays bounded. */
export const MEAL_SHARE_MAX_SERVINGS_PER_FOOD = 100;
/** Ingredient rows one shared meal may hold. */
export const MEAL_SHARE_MAX_ITEMS_PER_MEAL = 500;

/**
 * The numeric columns of a serving that a share copies: the shared nutrient
 * list plus the two serving facts it leaves out.
 */
export const MEAL_SHARE_VARIANT_NUMBER_FIELDS = [
  ...FOOD_VARIANT_NUTRIENT_FIELDS,
  'water_ml',
  'abv_percent',
] as const;

const variantNumbers = Object.fromEntries(
  MEAL_SHARE_VARIANT_NUMBER_FIELDS.map((field) => [field, nullableNumber])
) as Record<
  (typeof MEAL_SHARE_VARIANT_NUMBER_FIELDS)[number],
  typeof nullableNumber
>;

/** One serving of a copied food, as stored in a share snapshot. */
export const mealShareSnapshotVariantSchema = z.object({
  ref: z.string(),
  /** Set when the food is linked (public), so the copy reuses this variant. */
  public_variant_id: z.string().nullable(),
  is_default: z.boolean(),
  serving_size: z.number().positive(),
  serving_unit: z.string(),
  ...variantNumbers,
  glycemic_index: z.string().nullable(),
  custom_nutrients: z.record(z.string(), z.unknown()).nullable(),
  source: z.string().nullable(),
  ai_confidence: z.string().nullable(),
  allergens: z.array(z.string()).nullable(),
  traces: z.array(z.string()).nullable(),
});

export const mealShareSnapshotFoodSchema = z.object({
  ref: z.string(),
  /** A public food someone else owns: linked, not copied, while still public. */
  public_food_id: z.string().nullable(),
  name: z.string().min(1),
  brand: z.string().nullable(),
  barcode: z.string().nullable(),
  notes: z.string().nullable(),
  is_custom: z.boolean(),
  provider_type: z.string().nullable(),
  provider_external_id: z.string().nullable(),
  fruit_veg_legume_percent: nullableNumber,
  /** Health score inputs; links made before they were shared have none. */
  provider_nutriscore_grade: z.string().nullable().default(null),
  nutri_score_category: z.string().nullable().default(null),
  is_quick_food: z.boolean().default(false),
  variants: z
    .array(mealShareSnapshotVariantSchema)
    .min(1)
    .max(MEAL_SHARE_MAX_SERVINGS_PER_FOOD),
});

/** One ingredient row (a food or a linked meal) with its saved nutrition. */
export const mealShareSnapshotItemSchema = z.object({
  kind: z.enum(['food', 'meal']),
  food_ref: z.string().nullable(),
  variant_ref: z.string().nullable(),
  /** Null for a linked meal the owner could no longer read: kept as a static row. */
  meal_ref: z.string().nullable(),
  quantity: z.number().finite(),
  unit: z.string(),
  values: z.record(z.string(), z.unknown()),
});

export const mealShareSnapshotMealSchema = z.object({
  ref: z.string(),
  /**
   * Set for a public meal another account owns: the copy is only made while
   * that meal is still public. Null for the sender's own meals.
   */
  public_meal_id: z.string().nullable().default(null),
  name: z.string().min(1),
  description: z.string().nullable(),
  notes: z.string().nullable(),
  serving_size: z.number().positive(),
  serving_unit: z.string(),
  total_servings: z.number().positive(),
  /** Recipe details; links made before they were shared have none. */
  prep_minutes: z.number().int().nullable().default(null),
  cook_minutes: z.number().int().nullable().default(null),
  source_url: z.string().nullable().default(null),
  tags: z.array(z.string()).default([]),
  recipe_steps: z.array(recipeStepSchema).default([]),
  /**
   * The meal's photos: only its own uploads (`/uploads/meals/<meal id>/<file>`),
   * copied into the new meal's folder on redeem. Remote URLs are never handed
   * over, so opening a link never fetches a host the sender chose.
   */
  images: z.array(z.string()).max(10).default([]),
  items: z
    .array(mealShareSnapshotItemSchema)
    .max(MEAL_SHARE_MAX_ITEMS_PER_MEAL),
});

/**
 * What a link hands over, frozen when the link is made. Meals are listed so
 * that every linked meal comes before the meals that use it; the shared meal
 * is `root`.
 */
export const mealShareSnapshotSchema = z.object({
  v: z.literal(1),
  root: z.string(),
  meals: z.array(mealShareSnapshotMealSchema).min(1),
  foods: z.array(mealShareSnapshotFoodSchema),
});
export type MealShareSnapshot = z.infer<typeof mealShareSnapshotSchema>;
export type MealShareSnapshotFood = z.infer<typeof mealShareSnapshotFoodSchema>;
export type MealShareSnapshotVariant = z.infer<
  typeof mealShareSnapshotVariantSchema
>;
export type MealShareSnapshotMeal = z.infer<typeof mealShareSnapshotMealSchema>;
export type MealShareSnapshotItem = z.infer<typeof mealShareSnapshotItemSchema>;

/** `meal_share_links`: one live link per meal, owner-only. */
export const mealShareLinksSchema = z.object({
  meal_id: z.string(),
  user_id: z.string(),
  code_hash: z.string(),
  /** The code, AES-256-GCM with the server's API encryption key; null before codes were kept. */
  encrypted_code: z.string().nullable(),
  code_iv: z.string().nullable(),
  code_tag: z.string().nullable(),
  snapshot: mealShareSnapshotSchema,
  expires_at: z.coerce.date(),
  created_at: z.coerce.date(),
});
export type MealShareLinks = z.infer<typeof mealShareLinksSchema>;

/** `meal_share_redemptions`: the copy a person got from a link, owner-only. */
export const mealShareRedemptionsSchema = z.object({
  user_id: z.string(),
  code_hash: z.string(),
  meal_id: z.string(),
  created_at: z.coerce.date(),
});
export type MealShareRedemptions = z.infer<typeof mealShareRedemptionsSchema>;
