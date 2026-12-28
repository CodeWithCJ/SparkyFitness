import {
  recipeImportNoteNeedsReview,
  type RecipeImportIngredient,
  type RecipeImportStoredSource,
} from '@workspace/shared';
import MealieService, {
  MealieRecipeTooLargeError,
  type MealieIngredientRecipe,
} from '../mealie/mealieService.js';
import TandoorService, {
  TandoorRecipeTooLargeError,
  type TandoorIngredient,
  type TandoorRecipe,
} from '../tandoor/tandoorService.js';
import NorishService, {
  NorishRecipeTooLargeError,
  type NorishRecipe,
} from '../norish/norishService.js';
import type { AiNetworkPolicy } from '../../utils/outboundUrlPolicy.js';
import {
  RecipeImportError,
  recipeFingerprint,
} from '../../services/recipeImportMath.js';

export type RecipeImportProviderType = 'mealie' | 'tandoor' | 'norish';

export interface NormalizedRecipeIngredient extends RecipeImportIngredient {
  legacySourceFoodKeys?: string[];
}

export interface NormalizedRecipeSource {
  id: string | null;
  slug: string;
  name: string;
  imageUrl: string | null;
  recipeServings: number | null;
  ingredients: NormalizedRecipeIngredient[];
  nutrition: Record<string, string | number | null>;
  rawRecipe: unknown;
  sourceFingerprint: string;
  contentFingerprint: string;
}

export interface RecipeImportSourceAdapter {
  providerType: RecipeImportProviderType;
  displayName: string;
  supportsNutritionSync: boolean;
  readRecipe(
    credentials: { baseUrl: string; apiKey: string },
    recipeSlug: string,
    networkPolicy: AiNetworkPolicy
  ): Promise<NormalizedRecipeSource>;
  patchRecipeNutrition?(
    credentials: { baseUrl: string; apiKey: string },
    recipeSlug: string,
    patch: Record<string, string>,
    existing: Record<string, string | number | null>,
    networkPolicy: AiNetworkPolicy
  ): Promise<NormalizedRecipeSource>;
}

const UNIT_ALIASES: Record<string, string> = {
  gram: 'g',
  grams: 'g',
  kilogram: 'kg',
  kilograms: 'kg',
  milligram: 'mg',
  milligrams: 'mg',
  milliliter: 'ml',
  milliliters: 'ml',
  litre: 'l',
  litres: 'l',
  ounce: 'oz',
  ounces: 'oz',
  pound: 'lb',
  pounds: 'lb',
  fluid_ounce: 'fl oz',
  tablespoon: 'tbsp',
  tablespoons: 'tbsp',
  teaspoon: 'tsp',
  teaspoons: 'tsp',
};

export function positiveSource(value: unknown): number | null {
  return (typeof value === 'number' || typeof value === 'string') &&
    Number(value) > 0 &&
    Number.isFinite(Number(value)) &&
    Number(value) <= 1e9
    ? Number(value)
    : null;
}

function normalizedIngredientContext(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function normalizeUnitString(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw.trim().toLowerCase();
  return UNIT_ALIASES[text] || text || null;
}

function mealieUnitName(
  unit: MealieIngredientRecipe['recipeIngredient'][number]['unit']
): string | null {
  if (!unit) return null;
  if (unit.standardUnit && !positiveSource(unit.standardQuantity)) return null;
  return normalizeUnitString(
    unit.standardUnit || unit.abbreviation || unit.name || ''
  );
}

/** Old exact-context choices remain usable, but new choices follow food and unit identity. */
function mealieLegacyFoodKey(
  row: MealieIngredientRecipe['recipeIngredient'][number]
): string {
  const unit =
    row.unit?.standardUnit && Number(row.unit.standardQuantity) !== 1
      ? null
      : mealieUnitName(row.unit);
  return (
    'context-v2:' +
    recipeFingerprint({
      foodId: row.food?.id ?? null,
      foodName: normalizedIngredientContext(row.food?.name),
      unit,
      preparation: normalizedIngredientContext(row.note),
      originalText: normalizedIngredientContext(
        row.originalText || row.display
      ),
    })
  );
}

function mealieIngredientRows(
  recipe: MealieIngredientRecipe
): NormalizedRecipeIngredient[] {
  const referenceCounts = new Map<string, number>();
  for (const row of recipe.recipeIngredient) {
    if (row.referenceId)
      referenceCounts.set(
        row.referenceId,
        (referenceCounts.get(row.referenceId) ?? 0) + 1
      );
  }
  return recipe.recipeIngredient.map((row, index) => {
    const originalQuantity = positiveSource(row.quantity);
    const unit = mealieUnitName(row.unit);
    const quantity =
      originalQuantity !== null && unit && row.unit?.standardUnit
        ? positiveSource(originalQuantity * Number(row.unit.standardQuantity))
        : originalQuantity;
    const name =
      row.food?.name || row.note || row.display || 'Unnamed ingredient';
    const issues: RecipeImportIngredient['issues'] = [];
    if (!quantity) issues.push('missing_quantity');
    if (!unit) issues.push('missing_unit');
    if (!row.food?.name) issues.push('unstructured_food');
    if (row.referencedRecipe) issues.push('linked_recipe');
    return {
      // Reserve our generated namespace so provider IDs cannot collide with it.
      ingredientId:
        row.referenceId &&
        row.referenceId.length <= 300 &&
        !row.referenceId.startsWith('ingredient:') &&
        referenceCounts.get(row.referenceId) === 1
          ? row.referenceId
          : 'ingredient:' + index,
      // A reviewed food/unit conversion can scale across recipes and display wording.
      sourceFoodKey:
        'food-unit-v3:' +
        recipeFingerprint({
          food: row.food?.id || normalizedIngredientContext(row.food?.name),
          unit: row.unit?.id || unit,
          // Ratios are per normalized unit; a source unit can change its basis.
          basis: unit,
        }),
      legacySourceFoodKeys: [mealieLegacyFoodKey(row)],
      name,
      originalText: row.originalText || row.display || row.note || name,
      note: row.note || '',
      noteNeedsReview: recipeImportNoteNeedsReview(row.note || ''),
      originalQuantity,
      quantity,
      unit,
      originalUnit: row.unit?.name || row.unit?.abbreviation || null,
      issues,
      missingNutrients: [],
      mapping: null,
      mappingOrigin: null,
    };
  });
}

/** Ignore only known non-content metadata; retain unrecognized recipe content. */
function mealieContentFingerprint(recipe: MealieIngredientRecipe): string {
  const {
    nutrition: _nutrition,
    comments: _comments,
    updatedAt: _updatedAt,
    dateUpdated: _dateUpdated,
    ...content
  } = recipe;
  const instructions = Array.isArray(recipe.recipeInstructions)
    ? recipe.recipeInstructions.map((step: unknown) => {
        if (!step || typeof step !== 'object') return step;
        const { id: _id, ...instruction } = step as Record<string, unknown>;
        return instruction;
      })
    : (recipe.recipeInstructions ?? []);
  return recipeFingerprint({ ...content, recipeInstructions: instructions });
}

function normalizeMealieRecipe(
  recipe: MealieIngredientRecipe,
  baseUrl?: string
): NormalizedRecipeSource {
  const imageUrl =
    recipe.image && recipe.id && baseUrl
      ? `${baseUrl}/api/media/recipes/${recipe.id}/images/original.webp`
      : null;
  return {
    id: recipe.id ?? null,
    slug: recipe.slug,
    name: recipe.name,
    imageUrl,
    recipeServings: positiveSource(recipe.recipeServings),
    ingredients: mealieIngredientRows(recipe),
    nutrition: recipe.nutrition ?? {},
    rawRecipe: recipe,
    sourceFingerprint: recipeFingerprint(recipe),
    contentFingerprint: mealieContentFingerprint(recipe),
  };
}

function tandoorGramConversion(
  ingredient: TandoorIngredient
): { quantity: number; unit: 'g' } | null {
  if (!Array.isArray(ingredient.conversions)) return null;
  for (const conv of ingredient.conversions) {
    const unit = normalizeUnitString(conv?.unit);
    const amount = positiveSource(conv?.amount);
    if (!amount) continue;
    if (unit === 'g') return { quantity: amount, unit: 'g' };
    if (unit === 'kg') {
      const grams = positiveSource(amount * 1000);
      if (grams !== null) return { quantity: grams, unit: 'g' };
    }
  }
  return null;
}

function tandoorIngredientRows(
  recipe: TandoorRecipe
): NormalizedRecipeIngredient[] {
  const steps = Array.isArray(recipe.steps) ? recipe.steps : [];
  const rawItems: Array<
    | { kind: 'ingredient'; row: TandoorIngredient }
    | { kind: 'linked_recipe'; stepId?: number; name: string }
  > = [];
  for (const step of steps) {
    const ingredients = Array.isArray(step.ingredients) ? step.ingredients : [];
    for (const row of ingredients) {
      if (row?.is_header) continue;
      rawItems.push({ kind: 'ingredient', row });
    }
    if (step.step_recipe || step.step_recipe_data) {
      rawItems.push({
        kind: 'linked_recipe',
        stepId: step.id,
        name: step.step_recipe_data?.name || step.name || 'Linked recipe',
      });
    }
  }
  if (rawItems.length > 100) {
    throw new TandoorRecipeTooLargeError();
  }
  const idCounts = new Map<string, number>();
  for (const item of rawItems) {
    if (
      item.kind === 'ingredient' &&
      item.row.id !== null &&
      item.row.id !== undefined
    ) {
      const id = String(item.row.id);
      idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    }
  }
  return rawItems.map((item, index) => {
    if (item.kind === 'linked_recipe') {
      return {
        ingredientId: 'ingredient:' + index,
        sourceFoodKey:
          'tandoor-linked-v1:' +
          recipeFingerprint({
            stepId: item.stepId ?? null,
            name: normalizedIngredientContext(item.name),
          }),
        name: item.name,
        originalText: item.name,
        note: '',
        noteNeedsReview: false,
        originalQuantity: null,
        quantity: null,
        unit: null,
        originalUnit: null,
        issues: ['linked_recipe', 'missing_quantity', 'missing_unit'],
        missingNutrients: [],
        mapping: null,
        mappingOrigin: null,
      };
    }
    const row = item.row;
    const originalQuantity = row.no_amount ? null : positiveSource(row.amount);
    const originalUnitName = row.unit?.name || row.unit?.plural_name || null;
    const normalizedOriginalUnit = normalizeUnitString(originalUnitName);
    const gramConv =
      originalQuantity !== null ? tandoorGramConversion(row) : null;
    const quantity = gramConv ? gramConv.quantity : originalQuantity;
    const unit = gramConv ? gramConv.unit : normalizedOriginalUnit;
    const name =
      row.food?.name || row.note || row.original_text || 'Unnamed ingredient';
    const issues: RecipeImportIngredient['issues'] = [];
    if (!quantity) issues.push('missing_quantity');
    if (!unit) issues.push('missing_unit');
    if (!row.food?.name) issues.push('unstructured_food');
    const rawId =
      row.id !== null && row.id !== undefined ? String(row.id) : null;
    return {
      ingredientId:
        rawId && rawId.length <= 300 && idCounts.get(rawId) === 1
          ? rawId
          : 'ingredient:' + index,
      sourceFoodKey:
        'tandoor-food-unit-v1:' +
        recipeFingerprint({
          food: row.food?.id || normalizedIngredientContext(row.food?.name),
          unit: gramConv ? 'g' : row.unit?.id || unit,
          basis: unit,
        }),
      name,
      originalText:
        row.original_text ||
        [originalQuantity, originalUnitName, name].filter(Boolean).join(' ') ||
        name,
      note: row.note || '',
      noteNeedsReview: recipeImportNoteNeedsReview(row.note || ''),
      originalQuantity,
      quantity,
      unit,
      originalUnit: originalUnitName,
      issues,
      missingNutrients: [],
      mapping: null,
      mappingOrigin: null,
    };
  });
}

function normalizeTandoorRecipe(
  recipe: TandoorRecipe,
  recipeSlug: string,
  baseUrl?: string
): NormalizedRecipeSource {
  const ingredients = tandoorIngredientRows(recipe);
  const imageUrl = recipe.image
    ? recipe.image.startsWith('http')
      ? recipe.image
      : baseUrl
        ? `${baseUrl}${recipe.image.startsWith('/') ? '' : '/'}${recipe.image}`
        : null
    : null;
  const fingerprintInput = {
    id: recipe.id,
    name: recipe.name,
    servings: recipe.servings ?? null,
    steps: (recipe.steps ?? []).map((step) => ({
      id: step.id ?? null,
      step_recipe: step.step_recipe ?? null,
      ingredients: (step.ingredients ?? []).map((ing) => ({
        id: ing.id ?? null,
        food: ing.food?.id ?? ing.food?.name ?? null,
        unit: {
          id: ing.unit?.id ?? null,
          name: ing.unit?.name ?? null,
        },
        amount: ing.amount ?? null,
        note: ing.note ?? null,
        original_text: ing.original_text ?? null,
        is_header: Boolean(ing.is_header),
        no_amount: Boolean(ing.no_amount),
        conversions: ing.conversions ?? null,
      })),
    })),
  };
  const fingerprint = recipeFingerprint(fingerprintInput);
  return {
    id: String(recipe.id),
    slug: recipeSlug || String(recipe.id),
    name: recipe.name,
    imageUrl,
    recipeServings: positiveSource(recipe.servings),
    ingredients,
    nutrition: {},
    rawRecipe: fingerprintInput,
    sourceFingerprint: fingerprint,
    contentFingerprint: fingerprint,
  };
}

export const mealieRecipeImportAdapter: RecipeImportSourceAdapter = {
  providerType: 'mealie',
  displayName: 'Mealie',
  supportsNutritionSync: true,
  async readRecipe(credentials, recipeSlug, networkPolicy) {
    const client = new MealieService(
      credentials.baseUrl,
      credentials.apiKey,
      networkPolicy
    );
    try {
      const recipe = await client.getRecipeDetails(recipeSlug, {
        requireIngredients: true,
      });
      return normalizeMealieRecipe(recipe, client.baseUrl);
    } catch (error) {
      if (error instanceof MealieRecipeTooLargeError) {
        throw new RecipeImportError(
          422,
          'RECIPE_TOO_LARGE',
          'This Mealie recipe has more than 100 ingredients. Split it into smaller recipes before importing.'
        );
      }
      throw new RecipeImportError(
        502,
        'PROVIDER_UNAVAILABLE',
        'Unable to read the Mealie recipe. Check your provider connection and try again.'
      );
    }
  },
  async patchRecipeNutrition(
    credentials,
    recipeSlug,
    patch,
    existing,
    networkPolicy
  ) {
    const client = new MealieService(
      credentials.baseUrl,
      credentials.apiKey,
      networkPolicy
    );
    const updated = await client.patchRecipeNutrition(
      recipeSlug,
      patch,
      existing
    );
    return normalizeMealieRecipe(updated, client.baseUrl);
  },
};

export const tandoorRecipeImportAdapter: RecipeImportSourceAdapter = {
  providerType: 'tandoor',
  displayName: 'Tandoor',
  supportsNutritionSync: false,
  async readRecipe(credentials, recipeSlug, networkPolicy) {
    const client = new TandoorService(
      credentials.baseUrl,
      credentials.apiKey,
      networkPolicy
    );
    try {
      const recipe = await client.getRecipeDetailsStrict(recipeSlug);
      return normalizeTandoorRecipe(recipe, recipeSlug, client.baseUrl);
    } catch (error) {
      if (error instanceof TandoorRecipeTooLargeError) {
        throw new RecipeImportError(
          422,
          'RECIPE_TOO_LARGE',
          'This Tandoor recipe has more than 100 ingredients. Split it into smaller recipes before importing.'
        );
      }
      throw new RecipeImportError(
        502,
        'PROVIDER_UNAVAILABLE',
        'Unable to read the Tandoor recipe. Check your provider connection and try again.'
      );
    }
  },
};

function selectNorishIngredientSystem<T extends { systemUsed?: string }>(
  rows: T[],
  activeSystem?: string | null
): T[] {
  if (activeSystem) {
    const activeRows = rows.filter((row) => row.systemUsed === activeSystem);
    if (activeRows.length > 0) return activeRows;
  }
  const hasMetric = rows.some((row) => row.systemUsed === 'metric');
  if (hasMetric) return rows.filter((row) => row.systemUsed === 'metric');
  const hasUs = rows.some((row) => row.systemUsed === 'us');
  if (hasUs) return rows.filter((row) => row.systemUsed === 'us');
  return rows;
}

function normalizeNorishRecipe(
  recipe: NorishRecipe,
  recipeSlug: string,
  baseUrl?: string
): NormalizedRecipeSource {
  const rows = selectNorishIngredientSystem(
    Array.isArray(recipe.recipeIngredients) ? recipe.recipeIngredients : [],
    recipe.systemUsed
  );
  if (rows.length > 100) {
    throw new NorishRecipeTooLargeError();
  }
  let imageUrl: string | null = null;
  if (recipe.image) {
    try {
      const normalizedBase = baseUrl
        ? baseUrl.endsWith('/')
          ? baseUrl
          : `${baseUrl}/`
        : undefined;
      imageUrl = normalizedBase
        ? new URL(recipe.image, normalizedBase).toString()
        : recipe.image.startsWith('http')
          ? recipe.image
          : null;
    } catch {
      imageUrl = null;
    }
  }
  const idCounts = new Map<string, number>();
  for (const row of rows) {
    if (row.id) idCounts.set(row.id, (idCounts.get(row.id) ?? 0) + 1);
  }
  const ingredients: NormalizedRecipeIngredient[] = rows.map((row, index) => {
    const quantity = positiveSource(row.amount);
    const unit = normalizeUnitString(row.unit);
    const name = row.ingredientName?.trim() || 'Unnamed ingredient';
    const issues: RecipeImportIngredient['issues'] = [];
    if (!quantity) issues.push('missing_quantity');
    if (!unit) issues.push('missing_unit');
    if (!row.ingredientName?.trim()) issues.push('unstructured_food');
    return {
      ingredientId:
        row.id &&
        row.id.length <= 300 &&
        !row.id.startsWith('ingredient:') &&
        idCounts.get(row.id) === 1
          ? row.id
          : 'ingredient:' + index,
      sourceFoodKey:
        'norish-food-unit-v1:' +
        recipeFingerprint({
          food: row.ingredientId || normalizedIngredientContext(name),
          unit,
          basis: unit,
        }),
      name,
      originalText:
        [quantity, row.unit, name].filter(Boolean).join(' ') || name,
      note: '',
      noteNeedsReview: false,
      originalQuantity: quantity,
      quantity,
      unit,
      originalUnit: row.unit ?? null,
      issues,
      missingNutrients: [],
      mapping: null,
      mappingOrigin: null,
    };
  });
  const fingerprintInput = {
    id: recipe.id,
    name: recipe.name,
    servings: recipe.servings ?? null,
    ingredients: rows.map((row) => ({
      id: row.id,
      ingredientId: row.ingredientId,
      ingredientName: row.ingredientName,
      amount: row.amount,
      unit: row.unit,
    })),
  };
  const fingerprint = recipeFingerprint(fingerprintInput);
  return {
    id: recipe.id,
    slug: recipeSlug || recipe.id,
    name: recipe.name,
    imageUrl,
    recipeServings: positiveSource(recipe.servings),
    ingredients,
    nutrition: {},
    rawRecipe: fingerprintInput,
    sourceFingerprint: fingerprint,
    contentFingerprint: fingerprint,
  };
}

export const norishRecipeImportAdapter: RecipeImportSourceAdapter = {
  providerType: 'norish',
  displayName: 'Norish',
  supportsNutritionSync: false,
  async readRecipe(credentials, recipeSlug, networkPolicy) {
    const client = new NorishService(
      credentials.baseUrl,
      credentials.apiKey,
      networkPolicy
    );
    try {
      const recipe = await client.getRecipeDetailsStrict(recipeSlug, {
        skipCache: true,
      });
      return normalizeNorishRecipe(recipe, recipeSlug, client.baseUrl);
    } catch (error) {
      if (error instanceof NorishRecipeTooLargeError) {
        throw new RecipeImportError(
          422,
          'RECIPE_TOO_LARGE',
          'This Norish recipe has more than 100 ingredients. Split it into smaller recipes before importing.'
        );
      }
      throw new RecipeImportError(
        502,
        'PROVIDER_UNAVAILABLE',
        'Unable to read the Norish recipe. Check your provider connection and try again.'
      );
    }
  },
};

const ADAPTERS: Record<string, RecipeImportSourceAdapter> = {
  mealie: mealieRecipeImportAdapter,
  tandoor: tandoorRecipeImportAdapter,
  norish: norishRecipeImportAdapter,
};

export function getRecipeImportAdapter(
  providerType: string
): RecipeImportSourceAdapter | null {
  return ADAPTERS[providerType] ?? null;
}

export function isSupportedRecipeImportProvider(providerType: string): boolean {
  return providerType in ADAPTERS;
}

export function syncBaselineForSource(
  source: NormalizedRecipeSource
): NonNullable<RecipeImportStoredSource['syncBaseline']> {
  return {
    version: 1,
    contentFingerprint: source.contentFingerprint,
    nutritionFingerprint: recipeFingerprint(source.nutrition),
  };
}
