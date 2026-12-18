import { z } from 'zod/v4';
import { NormalizedFoodSchema } from './FoodLookup.api.zod.ts';

/**
 * Instance-wide custom HTTP/JSON food source (#2455), configured by an admin.
 *
 * A source maps its own JSON response to SparkyFitness food items with dot-path
 * extraction. `searchUrlTemplate` and `bodyTemplate` use `{{query}}`, which the
 * server replaces with the URL-encoded search text.
 */

export const CUSTOM_FOOD_SOURCE_MASKED_SECRET = '********';
export const CUSTOM_FOOD_SOURCE_METHODS = ['GET', 'POST'] as const;
export const CUSTOM_FOOD_SOURCE_NUTRITION_BASES = [
  'perServing',
  'per100g',
] as const;

export type CustomFoodSourceMethod =
  (typeof CUSTOM_FOOD_SOURCE_METHODS)[number];
export type CustomFoodSourceNutritionBasis =
  (typeof CUSTOM_FOOD_SOURCE_NUTRITION_BASES)[number];

export const CUSTOM_FOOD_SOURCE_FIELD_MAP_KEYS = [
  'id',
  'name',
  'brand',
  'calories',
  'protein',
  'carbs',
  'fat',
  'fiber',
  'sugar',
  'servingSize',
  'servingUnit',
] as const;

export type CustomFoodSourceFieldMapKey =
  (typeof CUSTOM_FOOD_SOURCE_FIELD_MAP_KEYS)[number];

export const CustomFoodSourceFieldMapSchema = z
  .object({
    id: z.string().trim().max(256).optional(),
    name: z.string().trim().max(256).optional(),
    brand: z.string().trim().max(256).optional(),
    calories: z.string().trim().max(256).optional(),
    protein: z.string().trim().max(256).optional(),
    carbs: z.string().trim().max(256).optional(),
    fat: z.string().trim().max(256).optional(),
    fiber: z.string().trim().max(256).optional(),
    sugar: z.string().trim().max(256).optional(),
    servingSize: z.string().trim().max(256).optional(),
    servingUnit: z.string().trim().max(256).optional(),
  })
  .strict();

export const CustomFoodSourceConfigSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    searchUrlTemplate: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .refine(
        (value) => value.includes('{{query}}'),
        'searchUrlTemplate must include {{query}}.'
      ),
    method: z.enum(CUSTOM_FOOD_SOURCE_METHODS).default('GET'),
    // Header values may contain tokens. GET responses mask every value; a PUT
    // with the mask keeps the stored value for that header name.
    headers: z
      .record(z.string().trim().min(1).max(256), z.string().max(4096))
      .optional(),
    bodyTemplate: z.string().max(10000).nullable().optional(),
    // Empty means the response is a root array or has a top-level `items` array.
    resultsPath: z.string().trim().max(256).optional(),
    fieldMap: CustomFoodSourceFieldMapSchema.optional(),
    nutritionBasis: z
      .enum(CUSTOM_FOOD_SOURCE_NUTRITION_BASES)
      .default('perServing'),
    /** Version the admin loaded; required to overwrite an existing config. */
    baseUpdatedAt: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export type CustomFoodSourceConfig = z.infer<
  typeof CustomFoodSourceConfigSchema
>;

export const CustomFoodSourceConfigResponseSchema = z.object({
  configured: z.boolean(),
  config: CustomFoodSourceConfigSchema.nullable(),
  updatedAt: z.string().nullable(),
});

export type CustomFoodSourceConfigResponse = z.infer<
  typeof CustomFoodSourceConfigResponseSchema
>;

export const CustomFoodSourceTestRequestSchema = z
  .object({
    sampleQuery: z.string().trim().min(1).max(200).default('apple'),
    // A draft configuration can be tested before it is saved. Without it the
    // saved configuration is used.
    config: CustomFoodSourceConfigSchema.optional(),
  })
  .strict();

export type CustomFoodSourceTestRequest = z.infer<
  typeof CustomFoodSourceTestRequestSchema
>;

export const CustomFoodSourceTestResponseSchema = z.object({
  query: z.string(),
  results: z.array(NormalizedFoodSchema),
  rawItemCount: z.number().int().nonnegative(),
  mappedCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
  warnings: z.array(z.string()).default([]),
});

export type CustomFoodSourceTestResponse = z.infer<
  typeof CustomFoodSourceTestResponseSchema
>;
