import {
  RECIPE_LIMITS,
  mealRecipeFieldsSchema,
  parseRecipeDurationMinutes,
} from '@workspace/shared';
import type { MealRecipeFields } from '@workspace/shared';
import type { MealieRecipe } from './mealieService.js';

/** A Mealie list entry such as a tag or category: `{ name }` or a bare string. */
function namesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') names.push(item);
    else if (item && typeof item === 'object') {
      const name = (item as { name?: unknown }).name;
      if (typeof name === 'string') names.push(name);
    }
  }
  return names;
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * The cooking detail of a Mealie recipe as SparkyFitness recipe fields: its
 * instructions (a Mealie step title becomes the step's section), prep and cook
 * time, tags plus categories, and the page it came from. Anything Mealie sent
 * that does not fit is left out rather than failing the import.
 */
export function mealieRecipeDetails(recipe: MealieRecipe): MealRecipeFields {
  const raw = recipe as Record<string, unknown>;
  const steps: Array<{ text: string; section: string | null }> = [];
  if (Array.isArray(raw.recipeInstructions)) {
    for (const item of raw.recipeInstructions) {
      if (!item || typeof item !== 'object') continue;
      const step = item as Record<string, unknown>;
      const text = stringOf(step.text) ?? stringOf(step.summary);
      if (!text) continue;
      steps.push({
        text: text.slice(0, RECIPE_LIMITS.stepTextMaxLength),
        section:
          stringOf(step.title)?.slice(0, RECIPE_LIMITS.sectionMaxLength) ??
          null,
      });
      if (steps.length >= RECIPE_LIMITS.maxSteps) break;
    }
  }

  const prep = parseRecipeDurationMinutes(raw.prepTime);
  let cook =
    parseRecipeDurationMinutes(raw.performTime) ??
    parseRecipeDurationMinutes(raw.cookTime);
  const total = parseRecipeDurationMinutes(raw.totalTime);
  if (cook === null && total !== null) {
    cook =
      prep !== null && total >= prep
        ? total - prep
        : prep === null
          ? total
          : null;
  }

  const candidate = {
    recipe_steps: steps,
    prep_minutes: prep,
    cook_minutes: cook,
    tags: [...namesOf(raw.tags), ...namesOf(raw.recipeCategory)],
    source_url: stringOf(recipe.orgURL),
  };
  const result: MealRecipeFields = {};
  // Parse each field on its own, so one unusable value (a non-web source
  // address, say) drops only that field.
  for (const [key, value] of Object.entries(candidate)) {
    const parsed = mealRecipeFieldsSchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }
  return result;
}
