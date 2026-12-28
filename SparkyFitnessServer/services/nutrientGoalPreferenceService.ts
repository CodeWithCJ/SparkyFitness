import nutrientGoalPreferenceRepository from '../models/nutrientGoalPreferenceRepository.js';
import customNutrientService from './customNutrientService.js';
import {
  BUILTIN_MAXIMUM_GOAL_NUTRIENTS,
  NON_GOAL_NUTRIENT_KEYS,
  type NutrientGoalType,
} from '@workspace/shared';

// BUILTIN_MAXIMUM_GOAL_NUTRIENTS is the single source of truth (shared/),
// also consumed by CENTRAL_NUTRIENT_CONFIG's `defaultGoalType` entries in
// SparkyFitnessFrontend/src/constants/nutrients.ts.
const BUILTIN_MAXIMUM_DEFAULTS: readonly string[] =
  BUILTIN_MAXIMUM_GOAL_NUTRIENTS;

// Predefined nutrient keys that can have a goal-direction preference, mirrors
// nutrientDisplayPreferenceService's predefinedNutrients list (plus 'calories').
// Note: water_ml is explicitly excluded (see NON_GOAL_NUTRIENT_KEYS).
const PREDEFINED_NUTRIENT_KEYS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'dietary_fiber',
  'sugars',
  'sodium',
  'cholesterol',
  'saturated_fat',
  'monounsaturated_fat',
  'polyunsaturated_fat',
  'trans_fat',
  'potassium',
  'vitamin_a',
  'vitamin_c',
  'iron',
  'calcium',
  'caffeine_mg',
  'alcohol_g',
  'added_sugars',
];

export interface EffectiveGoalPreference {
  goalType: NutrientGoalType;
  targetMin?: number;
  targetMax?: number;
  // Set (with markDefaults) when the user never chose a direction and the
  // built-in default applies. Calories then read as "minimum" although the
  // user only set a number; AI tools must not word that as a floor.
  isDefault?: true;
}

function builtinDefaultFor(nutrientKey: string): NutrientGoalType {
  return BUILTIN_MAXIMUM_DEFAULTS.includes(nutrientKey) ? 'maximum' : 'minimum';
}

async function getEffectiveGoalTypes(
  userId: string,
  { markDefaults = false }: { markDefaults?: boolean } = {}
): Promise<Record<string, EffectiveGoalPreference>> {
  const [overrides, customNutrients] = await Promise.all([
    nutrientGoalPreferenceRepository.getNutrientGoalPreferences(userId),
    customNutrientService.getCustomNutrients(userId),
  ]);

  const overrideMap = new Map(overrides.map((row) => [row.nutrient_key, row]));
  const customNutrientNames = customNutrients
    .filter((cn: { name?: string }) => cn && cn.name)
    .map((cn: { name: string }) => cn.name);

  const allKeys = [...PREDEFINED_NUTRIENT_KEYS, ...customNutrientNames];
  const result: Record<string, EffectiveGoalPreference> = {};

  for (const key of allKeys) {
    const override = overrideMap.get(key);
    if (override) {
      result[key] = {
        goalType: override.goal_type,
        targetMin: override.target_min ?? undefined,
        targetMax: override.target_max ?? undefined,
      };
    } else {
      result[key] = markDefaults
        ? { goalType: builtinDefaultFor(key), isDefault: true }
        : { goalType: builtinDefaultFor(key) };
    }
  }
  return result;
}

async function isKnownNutrientKey(
  userId: string,
  nutrientKey: string
): Promise<boolean> {
  // Gate 4: water_ml is permanently barred from the generic goal system
  if ((NON_GOAL_NUTRIENT_KEYS as readonly string[]).includes(nutrientKey)) {
    return false;
  }
  if (PREDEFINED_NUTRIENT_KEYS.includes(nutrientKey)) return true;
  const customNutrients =
    await customNutrientService.getCustomNutrients(userId);
  return customNutrients.some(
    (cn: { name?: string }) => cn.name === nutrientKey
  );
}

async function upsertGoalPreference(
  userId: string,
  nutrientKey: string,
  goalType: NutrientGoalType,
  targetMin?: number | null,
  targetMax?: number | null
) {
  // Requests are validated at the route boundary
  // (upsertNutrientGoalPreferenceRequestSchema) and again by the DB CHECK
  // constraint. This defensive guard only protects direct/future callers that
  // bypass the route, so it stays intentionally minimal.
  if (
    goalType === 'target' &&
    (targetMin === undefined ||
      targetMin === null ||
      targetMax === undefined ||
      targetMax === null ||
      targetMin > targetMax)
  ) {
    throw new Error(
      'target goal type requires targetMin and targetMax, with targetMin <= targetMax'
    );
  }
  if (!(await isKnownNutrientKey(userId, nutrientKey))) {
    throw new Error(
      `Unknown nutrient key: ${nutrientKey}. Must be a predefined nutrient or one of the user's custom nutrients.`
    );
  }
  return nutrientGoalPreferenceRepository.upsertNutrientGoalPreference(
    userId,
    nutrientKey,
    goalType,
    goalType === 'target' ? (targetMin ?? null) : null,
    goalType === 'target' ? (targetMax ?? null) : null
  );
}

// A change set_goals refused before writing; callers can show its message.
export class GoalPreferenceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoalPreferenceValidationError';
  }
}

export interface GoalPreferenceChange {
  nutrientKey: string;
  // 'default' removes the user's choice, so the built-in default applies.
  goalType: NutrientGoalType | 'default';
  targetMin?: number | null;
  targetMax?: number | null;
}

// Checks a set of direction changes without writing them: a repeated key, a
// target without its band, or a key that is not a goal nutrient of this user.
async function validateGoalPreferenceChanges(
  userId: string,
  changes: GoalPreferenceChange[]
): Promise<void> {
  if (changes.length === 0) return;
  const seen = new Set<string>();
  for (const change of changes) {
    if (seen.has(change.nutrientKey)) {
      throw new GoalPreferenceValidationError(
        `Goal direction for ${change.nutrientKey} given more than once.`
      );
    }
    seen.add(change.nutrientKey);
    if (
      change.goalType === 'target' &&
      (change.targetMin === undefined ||
        change.targetMin === null ||
        change.targetMax === undefined ||
        change.targetMax === null ||
        change.targetMin > change.targetMax)
    ) {
      throw new GoalPreferenceValidationError(
        `${change.nutrientKey}: target goal type requires targetMin and targetMax, with targetMin <= targetMax`
      );
    }
  }
  const customNames = new Set(
    (await customNutrientService.getCustomNutrients(userId))
      .filter((cn: { name?: string }) => cn && cn.name)
      .map((cn: { name: string }) => cn.name)
  );
  const unknown = changes
    .map((change) => change.nutrientKey)
    .filter(
      (key) =>
        (NON_GOAL_NUTRIENT_KEYS as readonly string[]).includes(key) ||
        !(PREDEFINED_NUTRIENT_KEYS.includes(key) || customNames.has(key))
    );
  if (unknown.length > 0) {
    throw new GoalPreferenceValidationError(
      `Unknown nutrient key: ${unknown.join(', ')}. Use ${PREDEFINED_NUTRIENT_KEYS.join(', ')}, or the name of one of the user's custom nutrients.`
    );
  }
}

// Sets or resets several directions at once (the chat tools' set_goals). All
// changes are checked first and written in one transaction, so a bad key or
// band leaves every direction as it was.
async function setGoalPreferences(
  userId: string,
  changes: GoalPreferenceChange[]
): Promise<void> {
  if (changes.length === 0) return;
  await validateGoalPreferenceChanges(userId, changes);
  // Key order, so two calls touching the same rows lock them in one order.
  const ordered = [...changes].sort((a, b) =>
    a.nutrientKey < b.nutrientKey ? -1 : a.nutrientKey > b.nutrientKey ? 1 : 0
  );
  await nutrientGoalPreferenceRepository.setNutrientGoalPreferences(
    userId,
    ordered.map((change) => {
      const isTarget = change.goalType === 'target';
      return {
        nutrientKey: change.nutrientKey,
        goalType: change.goalType === 'default' ? null : change.goalType,
        targetMin: isTarget ? (change.targetMin ?? null) : null,
        targetMax: isTarget ? (change.targetMax ?? null) : null,
      };
    })
  );
}

async function resetGoalPreference(userId: string, nutrientKey: string) {
  await nutrientGoalPreferenceRepository.deleteNutrientGoalPreference(
    userId,
    nutrientKey
  );
  return { nutrientKey, goalType: builtinDefaultFor(nutrientKey) };
}

async function renameGoalPreferenceKey(
  userId: string,
  oldKey: string,
  newKey: string
) {
  if (oldKey === newKey) return;
  await nutrientGoalPreferenceRepository.renameNutrientGoalPreferenceKey(
    userId,
    oldKey,
    newKey
  );
}

export {
  getEffectiveGoalTypes,
  upsertGoalPreference,
  validateGoalPreferenceChanges,
  setGoalPreferences,
  resetGoalPreference,
  renameGoalPreferenceKey,
  builtinDefaultFor,
  isKnownNutrientKey,
  PREDEFINED_NUTRIENT_KEYS,
  BUILTIN_MAXIMUM_DEFAULTS,
};
export default {
  getEffectiveGoalTypes,
  upsertGoalPreference,
  validateGoalPreferenceChanges,
  setGoalPreferences,
  resetGoalPreference,
  renameGoalPreferenceKey,
  builtinDefaultFor,
  isKnownNutrientKey,
  PREDEFINED_NUTRIENT_KEYS,
  BUILTIN_MAXIMUM_DEFAULTS,
};
