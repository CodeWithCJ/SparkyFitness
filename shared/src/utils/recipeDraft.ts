import {
  RECIPE_LIMITS,
  mealRecipeFieldsSchema,
  type MealRecipeDetails,
  type MealRecipeFields,
} from '../schemas/api/Recipe.api.zod.ts';

/*
 * The recipe part of the saved-meal editor on web and mobile: what the inputs
 * hold (strings as typed) and how they become the fields of a meal save.
 */

export interface RecipeStepDraft {
  /** Stable React key; never sent to the server. */
  key: string;
  text: string;
  section: string;
  /** Timer in minutes as typed, empty for none. */
  timerMinutes: string;
}

/** The recipe fields of the meal editor, as the inputs hold them. */
export interface RecipeDraft {
  prepMinutes: string;
  cookMinutes: string;
  sourceUrl: string;
  tags: string[];
  steps: RecipeStepDraft[];
}

let nextKey = 0;
function newStepKey(): string {
  nextKey += 1;
  return `step-${nextKey}`;
}

export function emptyRecipeDraft(): RecipeDraft {
  return {
    prepMinutes: '',
    cookMinutes: '',
    sourceUrl: '',
    tags: [],
    steps: [],
  };
}

export function emptyStepDraft(section = ''): RecipeStepDraft {
  return { key: newStepKey(), text: '', section, timerMinutes: '' };
}

function minutesText(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

function timerText(seconds: number | null): string {
  if (seconds === null) return '';
  return String(Math.round((seconds / 60) * 100) / 100);
}

export function recipeDraftFromMeal(
  meal: Partial<MealRecipeDetails>
): RecipeDraft {
  return {
    prepMinutes: minutesText(meal.prep_minutes),
    cookMinutes: minutesText(meal.cook_minutes),
    sourceUrl: meal.source_url ?? '',
    tags: meal.tags ?? [],
    steps: (meal.recipe_steps ?? []).map((step) => ({
      key: newStepKey(),
      text: step.text,
      section: step.section ?? '',
      timerMinutes: timerText(step.timer_seconds),
    })),
  };
}

/** Why the draft cannot be saved (an error id each app words), or the fields to send. */
export type RecipeDraftError = Extract<
  RecipeDraftResult,
  { ok: false }
>['error'];

export type RecipeDraftResult =
  | { ok: true; fields: Required<MealRecipeFields> }
  | {
      ok: false;
      error: 'prepMinutes' | 'cookMinutes' | 'sourceUrl' | 'timer' | 'steps';
    };

function parseTimerSeconds(text: string): number | null | 'invalid' {
  const trimmed = text.trim().replace(',', '.');
  if (!trimmed) return null;
  const minutes = Number(trimmed);
  if (!Number.isFinite(minutes) || minutes <= 0) return 'invalid';
  const seconds = Math.round(minutes * 60);
  if (seconds < 1 || seconds > RECIPE_LIMITS.maxTimerSeconds) return 'invalid';
  return seconds;
}

/**
 * Turns the editor's inputs into the recipe fields of a meal save. Empty steps
 * are dropped, so an unused "Add step" row never blocks saving. Every field is
 * always sent, so clearing one clears it on the server.
 */
export function recipeDraftToFields(draft: RecipeDraft): RecipeDraftResult {
  const steps = [];
  for (const step of draft.steps) {
    if (!step.text.trim()) continue;
    const timer = parseTimerSeconds(step.timerMinutes);
    if (timer === 'invalid') return { ok: false, error: 'timer' };
    steps.push({
      text: step.text,
      section: step.section,
      timer_seconds: timer,
    });
  }
  const candidate = {
    prep_minutes: draft.prepMinutes,
    cook_minutes: draft.cookMinutes,
    source_url: draft.sourceUrl,
    tags: draft.tags,
    recipe_steps: steps,
  };
  const parsed = mealRecipeFieldsSchema.safeParse(candidate);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === 'prep_minutes') return { ok: false, error: 'prepMinutes' };
    if (field === 'cook_minutes') return { ok: false, error: 'cookMinutes' };
    if (field === 'source_url') return { ok: false, error: 'sourceUrl' };
    return { ok: false, error: 'steps' };
  }
  const data = parsed.data;
  return {
    ok: true,
    fields: {
      prep_minutes: data.prep_minutes ?? null,
      cook_minutes: data.cook_minutes ?? null,
      source_url: data.source_url ?? null,
      tags: data.tags ?? [],
      recipe_steps: data.recipe_steps ?? [],
    },
  };
}
