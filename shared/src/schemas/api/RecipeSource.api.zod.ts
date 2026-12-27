import { z } from 'zod';
import type { RecipeStep } from './Recipe.api.zod.ts';

/**
 * Reading a recipe from a web page, pasted text or a photo
 * (`POST /api/v2/recipe-imports/source`). Nothing is saved: the answer
 * pre-fills the meal editor, where each ingredient is matched to a food.
 */
export const RECIPE_SOURCE_LIMITS = {
  urlMaxLength: 2048,
  textMaxLength: 20000,
  /** Base64 characters of a photo (about 10 MB of image). */
  imageMaxLength: 14_000_000,
  maxIngredients: 100,
  ingredientMaxLength: 300,
} as const;

export const RECIPE_SOURCE_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
] as const;

export const recipeSourceRequestSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('url'),
      url: z.string().trim().min(1).max(RECIPE_SOURCE_LIMITS.urlMaxLength),
    })
    .strict(),
  z
    .object({
      kind: z.literal('text'),
      text: z.string().trim().min(1).max(RECIPE_SOURCE_LIMITS.textMaxLength),
    })
    .strict(),
  z
    .object({
      kind: z.literal('image'),
      image: z.string().min(1).max(RECIPE_SOURCE_LIMITS.imageMaxLength),
      mimeType: z.enum(RECIPE_SOURCE_IMAGE_TYPES),
    })
    .strict(),
]);
export type RecipeSourceRequest = z.infer<typeof recipeSourceRequestSchema>;

/** One ingredient line as written, with what could be read from it. */
export interface ImportedRecipeIngredient {
  text: string;
  quantity: number | null;
  unit: string | null;
  name: string;
}

/** A recipe read from a source, ready to pre-fill the meal editor. */
export interface ImportedRecipe {
  /** `structured`: the page's own schema.org Recipe data; `ai`: read by the AI service. */
  method: 'structured' | 'ai';
  name: string;
  description: string | null;
  servings: number | null;
  prepMinutes: number | null;
  cookMinutes: number | null;
  sourceUrl: string | null;
  imageUrl: string | null;
  tags: string[];
  steps: RecipeStep[];
  ingredients: ImportedRecipeIngredient[];
}

/** Error codes the endpoint answers with; each app words them. */
export const RECIPE_SOURCE_ERROR_CODES = [
  'INVALID_URL',
  'URL_BLOCKED',
  'FETCH_FAILED',
  'NOT_HTML',
  'TOO_LARGE',
  'NO_RECIPE_FOUND',
  'AI_UNAVAILABLE',
  'AI_FAILED',
  'IMAGE_UNREADABLE',
] as const;
export type RecipeSourceErrorCode = (typeof RECIPE_SOURCE_ERROR_CODES)[number];

export function isRecipeSourceErrorCode(
  value: unknown
): value is RecipeSourceErrorCode {
  return (
    typeof value === 'string' &&
    (RECIPE_SOURCE_ERROR_CODES as readonly string[]).includes(value)
  );
}
