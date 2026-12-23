import { z } from 'zod/v4';
import {
  FRONT_OF_PACK_WARNINGS,
  NUTRI_SCORE_CATEGORIES,
  NUTRI_SCORE_GRADES,
} from '../../nutrients/foodHealthScore.ts';

export const FoodVariantSchema = z.object({
  id: z.string().optional(),
  user_id: z.string().optional(),
  serving_size: z.number(),
  serving_unit: z.string(),
  serving_description: z.preprocess(
    (value) => (value === null ? undefined : value),
    z.string().optional()
  ),
  calories: z.number(),
  protein: z.number(),
  carbs: z.number(),
  fat: z.number(),
  saturated_fat: z.number().optional(),
  polyunsaturated_fat: z.number().optional(),
  monounsaturated_fat: z.number().optional(),
  trans_fat: z.number().optional(),
  cholesterol: z.number().optional(),
  sodium: z.number().optional(),
  potassium: z.number().optional(),
  dietary_fiber: z.number().optional(),
  sugars: z.number().optional(),
  vitamin_a: z.number().optional(),
  vitamin_c: z.number().optional(),
  calcium: z.number().optional(),
  iron: z.number().optional(),
  caffeine_mg: z.number().optional(),
  water_ml: z.number().optional(),
  alcohol_g: z.number().optional(),
  added_sugars: z.number().nullable().optional(),
  abv_percent: z.number().optional(),
  is_default: z.boolean(),
  glycemic_index: z.string().optional(),
  custom_nutrients: z
    .record(z.string(), z.union([z.string(), z.number()]))
    .optional(),
  // Every nutrient field the provider reported for this food, keyed by the
  // provider's EXACT label (e.g. "Magnesium, Mg"). Surfaced to the client so
  // users can see what a provider calls each nutrient and add it as a custom
  // nutrient alias. Transient/import-only; never persisted.
  provider_nutrients: z.record(z.string(), z.number()).optional(),
  // Unit per provider field (same label keys as provider_nutrients), for
  // providers that report units (USDA, OFF). Used to prefill a custom
  // nutrient's unit. Import-only; never persisted.
  provider_nutrient_units: z.record(z.string(), z.string()).optional(),
  // Standard nutrient id per provider field (same label keys as
  // provider_nutrients), for providers that map fields by nutrient code.
  // Labels can come back in the user's language, so this lets the client flag
  // a field as already captured by a standard column without matching its
  // text. Import-only; never persisted.
  provider_nutrient_standard: z.record(z.string(), z.string()).optional(),
  source: z.enum(['manual', 'ai_estimate', 'imported']).optional(),
  ai_confidence: z.enum(['high', 'medium', 'low']).nullable().optional(),
  allergens: z.array(z.string()).nullable().optional(),
  traces: z.array(z.string()).nullable().optional(),
});

export type FoodVariant = z.infer<typeof FoodVariantSchema>;

const FrontOfPackWarningsSchema = z.array(z.enum(FRONT_OF_PACK_WARNINGS));

export const FoodHealthScoreSchema = z.object({
  nutri_score: z
    .object({
      grade: z.enum(NUTRI_SCORE_GRADES),
      score: z.number().nullable(),
      source: z.enum(['provider', 'computed']),
    })
    .nullable(),
  warnings: z.object({
    brazil: FrontOfPackWarningsSchema,
    chile: FrontOfPackWarningsSchema,
    mexico: FrontOfPackWarningsSchema,
  }),
});

export const NormalizedFoodSchema = z.object({
  id: z.string().optional(),
  name: z.string(),
  brand: z.string().nullable(),
  barcode: z.string().optional(),
  provider_external_id: z.string().optional(),
  provider_type: z.string().optional(),
  provider_verified: z.boolean().optional(),
  has_core_nutrition: z.boolean().optional(),
  has_calories: z.boolean().optional(),
  // Transient Mealie recipe context, never persisted on a library food.
  recipe_has_nutrition: z.boolean().optional(),
  recipe_servings: z.number().finite().positive().nullable().optional(),
  is_custom: z.boolean(),
  // Upstream provider photo on a not-yet-imported result. Hotlinked by the
  // search UI; localized into `images` on import (see models/food.ts). Without
  // these keys the surrounding z.object() silently strips them, which leaves
  // provider results image-less and starves the localization pipeline. For a
  // self-hosted recipe provider (mealie, tandoor, norish) a picture on the
  // provider's own host is a server-relative path to the authenticated
  // provider image route instead (FoodProviderImage.api.zod.ts).
  image_url: z.string().nullable().optional(),
  // Full-size counterpart when a provider serves two sizes (mealie).
  image_source_url: z.string().nullable().optional(),
  // Local foods returned through this shape carry their stored array.
  images: z.array(z.string()).optional(),
  // Owner-authored markdown note. Only local foods have one; provider results
  // arrive without the key, hence optional as well as nullable.
  notes: z.string().nullable().optional(),
  fruit_veg_legume_percent: z.number().nullable().optional(),
  provider_nutriscore_grade: z.string().nullable().optional(),
  nutri_score_category: z.enum(NUTRI_SCORE_CATEGORIES).nullable().optional(),
  health_score: FoodHealthScoreSchema.optional(),
  default_variant: FoodVariantSchema,
  variants: z.array(FoodVariantSchema).optional(),
});

export type NormalizedFood = z.infer<typeof NormalizedFoodSchema>;
