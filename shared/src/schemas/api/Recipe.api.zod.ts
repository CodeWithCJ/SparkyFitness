import { z } from 'zod';

/**
 * Recipe fields on a saved meal (the recipe book).
 *
 * A recipe is an ordinary saved meal with optional cooking detail on top:
 * ordered steps, prep and cook times, tags and the page it came from. Its
 * ingredients and nutrition stay the meal's `meal_foods`, so a recipe can be
 * logged, planned and shared exactly like any other meal. Every field here is
 * optional, and a meal without them is unchanged.
 */
export const RECIPE_LIMITS = {
  maxSteps: 200,
  stepTextMaxLength: 4000,
  sectionMaxLength: 100,
  maxTimerSeconds: 86400,
  maxTags: 30,
  tagMaxLength: 40,
  maxMinutes: 10080,
  sourceUrlMaxLength: 2048,
} as const;

function blankToNull(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value === 'string' && value.trim() === '') return null;
  return value;
}

function numericStringToNumber(value: unknown): unknown {
  const blank = blankToNull(value);
  if (typeof blank === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(blank)) {
    return Number(blank);
  }
  return blank;
}

/** One instruction step. `section` groups steps ("Sauce"); `timer_seconds` offers a timer in cook mode. */
export const recipeStepSchema = z.object({
  text: z.string().trim().min(1).max(RECIPE_LIMITS.stepTextMaxLength),
  section: z.preprocess(
    blankToNull,
    z.string().trim().max(RECIPE_LIMITS.sectionMaxLength).nullish()
  ),
  timer_seconds: z.preprocess(
    numericStringToNumber,
    z.number().int().positive().max(RECIPE_LIMITS.maxTimerSeconds).nullish()
  ),
});

export type RecipeStepInput = z.input<typeof recipeStepSchema>;

/** A step as stored and returned: absent optional parts are `null`. */
export interface RecipeStep {
  text: string;
  section: string | null;
  timer_seconds: number | null;
}

const minutesSchema = z.preprocess(
  numericStringToNumber,
  z.number().int().min(0).max(RECIPE_LIMITS.maxMinutes).nullable()
);

function isHttpUrl(value: string): boolean {
  // The database check needs the two slashes too (`^https?://`).
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

const sourceUrlSchema = z.preprocess(
  blankToNull,
  z
    .string()
    .trim()
    .max(RECIPE_LIMITS.sourceUrlMaxLength)
    .refine(isHttpUrl, { message: 'source_url must be an http(s) URL' })
    .nullable()
);

/**
 * Normalizes tags for storage: trims, collapses inner whitespace, drops empty
 * ones, caps each at `tagMaxLength`, removes case-insensitive duplicates
 * (keeping the first spelling) and keeps at most `maxTags`.
 */
export function normalizeRecipeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, RECIPE_LIMITS.tagMaxLength)
      .trim();
    if (!tag) continue;
    const key = tag.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= RECIPE_LIMITS.maxTags) break;
  }
  return out;
}

/**
 * The recipe fields a meal create or update may carry. Each key is optional:
 * an omitted key leaves the stored value as it is, `null` clears a time or the
 * source, and an empty array clears tags or steps.
 */
export const mealRecipeFieldsSchema = z.object({
  prep_minutes: minutesSchema.optional(),
  cook_minutes: minutesSchema.optional(),
  source_url: sourceUrlSchema.optional(),
  tags: z
    .array(z.string())
    .max(RECIPE_LIMITS.maxTags * 4)
    .transform(normalizeRecipeTags)
    .optional(),
  recipe_steps: z
    .array(recipeStepSchema)
    .max(RECIPE_LIMITS.maxSteps)
    .transform((steps): RecipeStep[] =>
      steps.map((step) => ({
        text: step.text,
        section: step.section ?? null,
        timer_seconds: step.timer_seconds ?? null,
      }))
    )
    .optional(),
});

export type MealRecipeFieldsInput = z.input<typeof mealRecipeFieldsSchema>;
export type MealRecipeFields = z.output<typeof mealRecipeFieldsSchema>;

export const MEAL_RECIPE_FIELD_KEYS = [
  'prep_minutes',
  'cook_minutes',
  'source_url',
  'tags',
  'recipe_steps',
] as const;

/** The recipe columns as a meal response carries them. */
export interface MealRecipeDetails {
  prep_minutes: number | null;
  cook_minutes: number | null;
  source_url: string | null;
  tags: string[];
  recipe_steps: RecipeStep[];
}

/** True when a meal carries any recipe detail, so clients show the recipe view. */
export function hasRecipeDetails(
  meal: Partial<MealRecipeDetails> | null | undefined
): boolean {
  if (!meal) return false;
  return (
    (meal.recipe_steps?.length ?? 0) > 0 ||
    (meal.tags?.length ?? 0) > 0 ||
    meal.prep_minutes != null ||
    meal.cook_minutes != null ||
    !!meal.source_url
  );
}

/** Prep plus cook time in minutes, or `null` when neither is set. */
export function recipeTotalMinutes(
  meal: Pick<Partial<MealRecipeDetails>, 'prep_minutes' | 'cook_minutes'>
): number | null {
  const prep = meal.prep_minutes ?? null;
  const cook = meal.cook_minutes ?? null;
  if (prep === null && cook === null) return null;
  return (prep ?? 0) + (cook ?? 0);
}
