import {
  addDays,
  linesFromRepeatingPlan,
  copiedPlannerLines,
  type CreateMealPlannerEntryBody,
  type MealPlannerEntry,
  type NewShoppingListItem,
  type PlannedNutrition,
  type ShoppingListItem,
  type UpdateMealPlannerEntryBody,
} from '@workspace/shared';
import foodRepository from '../models/foodRepository.js';
import { getMealById } from '../models/mealRepository.js';
import {
  deletePlannerRow,
  getPlannerRow,
  getActivePlanCoverage,
  getRepeatingPlanLines,
  insertPlannerRows,
  listPlannerRows,
  markPlannerRowLogged,
  plannerLineLoggedOn,
  updatePlannerRow,
  type PlannerRow,
} from '../models/mealPlannerRepository.js';
import {
  addShoppingItems,
  listShoppingItems,
} from '../models/shoppingListRepository.js';
import { buildFoodEntrySnapshot } from '../utils/foodEntrySnapshot.js';
import foodEntryService from './foodEntryService.js';
import { shoppingItemsForMeal } from './shoppingListService.js';

/** A planner request that cannot be done, with the code the API answers. */
export class MealPlannerError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

const notFound = () =>
  new MealPlannerError(404, 'ENTRY_NOT_FOUND', 'Planned line not found.');
const targetNotFound = () =>
  new MealPlannerError(
    404,
    'TARGET_NOT_FOUND',
    'That meal or food is not available.'
  );

interface MealRow {
  id: string;
  name?: string | null;
  serving_size?: number | string | null;
  serving_unit?: string | null;
  total_servings?: number | string | null;
  foods?: {
    quantity?: number | string | null;
    serving_size?: number | string | null;
    calories?: number | string | null;
    protein?: number | string | null;
    carbs?: number | string | null;
    fat?: number | string | null;
  }[];
}

const num = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** A meal's whole-recipe energy and macros, from its ingredient rows. */
function mealTotals(meal: MealRow): PlannedNutrition {
  const totals = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  for (const row of meal.foods ?? []) {
    const size = num(row.serving_size);
    const scale = size > 0 ? num(row.quantity) / size : 0;
    totals.calories += num(row.calories) * scale;
    totals.protein += num(row.protein) * scale;
    totals.carbs += num(row.carbs) * scale;
    totals.fat += num(row.fat) * scale;
  }
  return totals;
}

/**
 * The share of the whole meal a planned amount is (one serving when none). An
 * amount in "serving" is that many of the meal's servings, as the diary
 * records it; any other unit is an amount in the meal's own serving size.
 */
function mealShare(
  meal: MealRow,
  quantity: number | null,
  unit?: string | null
): number {
  const servingSize = num(meal.serving_size) > 0 ? num(meal.serving_size) : 1;
  const servings = num(meal.total_servings) > 0 ? num(meal.total_servings) : 1;
  const mealUnit = String(meal.serving_unit ?? '').toLowerCase();
  if (
    quantity !== null &&
    String(unit ?? '').toLowerCase() === 'serving' &&
    mealUnit !== 'serving'
  ) {
    return quantity / servings;
  }
  const amount = quantity ?? servingSize;
  return amount / (servingSize * servings);
}

const scaleNutrition = (n: PlannedNutrition, by: number): PlannedNutrition => ({
  calories: n.calories * by,
  protein: n.protein * by,
  carbs: n.carbs * by,
  fat: n.fat * by,
});

/** Meals read once per request (RLS decides what the person can see). */
function mealLoader(userId: string) {
  const cache = new Map<string, Promise<MealRow | null>>();
  return (mealId: string) => {
    let pending = cache.get(mealId);
    if (!pending) {
      pending = getMealById(mealId, userId).then(
        (meal: MealRow | undefined) => meal ?? null
      );
      cache.set(mealId, pending);
    }
    return pending;
  };
}

async function toEntry(
  row: PlannerRow,
  userId: string,
  loadMeal: ReturnType<typeof mealLoader>
): Promise<MealPlannerEntry> {
  let nutrition: PlannedNutrition | null = null;
  if (row.kind === 'meal' && row.meal_id) {
    const meal = await loadMeal(row.meal_id);
    if (meal) {
      nutrition = scaleNutrition(
        mealTotals(meal),
        mealShare(meal, row.quantity, row.unit)
      );
    }
  } else if (row.kind === 'food' && row.variant_id && row.quantity !== null) {
    const variant = await foodRepository.getFoodVariantById(
      row.variant_id,
      userId
    );
    const size = num(variant?.serving_size);
    if (variant && size > 0) {
      nutrition = scaleNutrition(
        {
          calories: num(variant.calories),
          protein: num(variant.protein),
          carbs: num(variant.carbs),
          fat: num(variant.fat),
        },
        row.quantity / size
      );
    }
  }
  return {
    ...row,
    nutrition,
    logged: !!(row.logged_food_entry_id || row.logged_food_entry_meal_id),
  };
}

export async function listPlanner(
  userId: string,
  start: string,
  end: string,
  actorId?: string
): Promise<MealPlannerEntry[]> {
  const rows = await listPlannerRows(userId, start, end, actorId);
  const loadMeal = mealLoader(userId);
  return Promise.all(rows.map((row) => toEntry(row, userId, loadMeal)));
}

async function entryById(
  userId: string,
  id: string,
  actorId?: string
): Promise<MealPlannerEntry> {
  const row = await getPlannerRow(userId, id, actorId);
  if (!row) throw notFound();
  return toEntry(row, userId, mealLoader(userId));
}

/** Checks each line's meal or food is visible before anything is saved. */
async function checkTargets(
  userId: string,
  lines: readonly CreateMealPlannerEntryBody[]
): Promise<void> {
  const loadMeal = mealLoader(userId);
  const seen = new Set<string>();
  for (const line of lines) {
    if (line.kind === 'meal') {
      if (seen.has(`m:${line.meal_id}`)) continue;
      if (!(await loadMeal(line.meal_id))) throw targetNotFound();
      seen.add(`m:${line.meal_id}`);
    } else if (line.kind === 'food') {
      const key = `f:${line.food_id}:${line.variant_id}`;
      if (seen.has(key)) continue;
      const variant = await foodRepository.getFoodVariantById(
        line.variant_id,
        userId
      );
      if (!variant || String(variant.food_id) !== line.food_id) {
        throw targetNotFound();
      }
      seen.add(key);
    }
  }
}

/**
 * A planned meal's amount and unit are stored together: an amount sent
 * without a unit is in the meal's own unit, and a unit without an amount is
 * dropped (one serving).
 */
async function withMealUnits(
  userId: string,
  lines: readonly CreateMealPlannerEntryBody[]
): Promise<CreateMealPlannerEntryBody[]> {
  const loadMeal = mealLoader(userId);
  return Promise.all(
    lines.map(async (line) => {
      if (line.kind !== 'meal') return line;
      if (line.quantity === undefined) {
        return {
          kind: 'meal' as const,
          plan_date: line.plan_date,
          meal_type_id: line.meal_type_id,
          meal_id: line.meal_id,
        };
      }
      if (line.unit) return line;
      const meal = await loadMeal(line.meal_id);
      return { ...line, unit: meal?.serving_unit || 'serving' };
    })
  );
}

/** The most lines one request may write (a copy or fill can expand a lot). */
const MAX_LINES_PER_REQUEST = 300;
/** How many written lines are read back at once. */
const READ_BACK_BATCH = 10;

export async function addPlannerLines(
  userId: string,
  lines: readonly CreateMealPlannerEntryBody[],
  actorId?: string
): Promise<MealPlannerEntry[]> {
  if (lines.length === 0) return [];
  if (lines.length > MAX_LINES_PER_REQUEST) {
    throw new MealPlannerError(
      400,
      'TOO_MANY_LINES',
      `That would add more than ${MAX_LINES_PER_REQUEST} lines at once.`
    );
  }
  await checkTargets(userId, lines);
  const ids = await insertPlannerRows(
    userId,
    await withMealUnits(userId, lines),
    actorId
  );
  // Read back a few at a time so one request cannot fill the database pool.
  const entries: MealPlannerEntry[] = [];
  for (let i = 0; i < ids.length; i += READ_BACK_BATCH) {
    const batch = ids.slice(i, i + READ_BACK_BATCH);
    entries.push(
      ...(await Promise.all(batch.map((id) => entryById(userId, id, actorId))))
    );
  }
  return entries;
}

export async function updatePlannerLine(
  userId: string,
  id: string,
  body: UpdateMealPlannerEntryBody,
  actorId?: string
): Promise<MealPlannerEntry> {
  const row = await getPlannerRow(userId, id, actorId);
  if (!row) throw notFound();
  let unit: string | undefined;
  if (body.quantity !== undefined && row.kind === 'meal' && !row.unit) {
    const meal = row.meal_id ? await getMealById(row.meal_id, userId) : null;
    unit = (meal as MealRow | null)?.serving_unit || 'serving';
  }
  if (!(await updatePlannerRow(userId, id, { ...body, unit }, actorId))) {
    throw notFound();
  }
  return entryById(userId, id, actorId);
}

export async function deletePlannerLine(
  userId: string,
  id: string,
  actorId?: string
): Promise<void> {
  if (!(await deletePlannerRow(userId, id, actorId))) throw notFound();
}

/** The plan the diary entry was written from; the link only sticks to it. */
function loggedVersion(row: {
  plan_date: string;
  meal_type_id: string;
  quantity: number | null;
  unit: string | null;
}) {
  return {
    planDate: row.plan_date,
    mealTypeId: row.meal_type_id,
    quantity: row.quantity,
    unit: row.unit,
  };
}

/**
 * Logs a planned meal or food to the diary on its planned date. The line is
 * marked after the diary entry is made, only while still unlogged; if another
 * request logged it first, the new diary entry is removed again.
 */
export async function logPlannerLine(
  userId: string,
  actorId: string,
  id: string,
  expectedDate?: string
): Promise<MealPlannerEntry> {
  const row = await getPlannerRow(userId, id, actorId);
  if (!row) throw notFound();
  // A day batch only logs lines that are still on the day it selected.
  if (expectedDate && row.plan_date !== expectedDate) {
    throw new MealPlannerError(
      409,
      'PLAN_CHANGED',
      'The line moved to another day.'
    );
  }
  if (row.kind === 'note') {
    throw new MealPlannerError(
      400,
      'NOTE_NOT_LOGGABLE',
      'A note has nothing to log.'
    );
  }
  if (
    row.logged_food_entry_id ||
    row.logged_food_entry_meal_id ||
    (await plannerLineLoggedOn(userId, id, row.plan_date, actorId))
  ) {
    throw new MealPlannerError(409, 'ALREADY_LOGGED', 'Already logged.');
  }

  if (row.kind === 'meal' && row.meal_id) {
    const meal = (await getMealById(row.meal_id, userId)) as MealRow | null;
    if (!meal) throw targetNotFound();
    const logged = await foodEntryService.createFoodEntryMeal(userId, actorId, {
      user_id: userId,
      meal_template_id: meal.id,
      meal_type_id: row.meal_type_id,
      entry_date: row.plan_date,
      quantity: row.quantity ?? (num(meal.serving_size) || 1),
      unit: row.unit ?? meal.serving_unit ?? 'serving',
      _clientMealModelVersion: 2,
    });
    const loggedId = logged?.id ? String(logged.id) : null;
    if (!loggedId) throw new Error('The meal was not logged.');
    let marked: boolean;
    try {
      marked = await markPlannerRowLogged(
        userId,
        id,
        { foodEntryMealId: loggedId },
        actorId,
        loggedVersion(row)
      );
    } catch (error) {
      // The diary entry is not left without its planner link.
      await foodEntryService.deleteFoodEntryMeal(userId, loggedId);
      throw error;
    }
    if (!marked) {
      await foodEntryService.deleteFoodEntryMeal(userId, loggedId);
      throw new MealPlannerError(409, 'ALREADY_LOGGED', 'Already logged.');
    }
  } else if (row.kind === 'food' && row.food_id && row.variant_id) {
    const food = await foodRepository.getFoodById(row.food_id, userId);
    const variant = await foodRepository.getFoodVariantById(
      row.variant_id,
      userId
    );
    if (!food || !variant) throw targetNotFound();
    const entry = await foodRepository.createFoodEntry(
      {
        user_id: userId,
        food_id: food.id,
        variant_id: variant.id,
        meal_type_id: row.meal_type_id,
        quantity: row.quantity,
        unit: row.unit,
        entry_date: row.plan_date,
        food_entry_meal_id: null,
        meal_plan_template_id: null,
        ...buildFoodEntrySnapshot(food, variant),
      },
      actorId
    );
    const loggedId = entry?.id ? String(entry.id) : null;
    if (!loggedId) throw new Error('The food was not logged.');
    let marked: boolean;
    try {
      marked = await markPlannerRowLogged(
        userId,
        id,
        { foodEntryId: loggedId },
        actorId,
        loggedVersion(row)
      );
    } catch (error) {
      await foodEntryService.deleteFoodEntry(userId, loggedId);
      throw error;
    }
    if (!marked) {
      await foodEntryService.deleteFoodEntry(userId, loggedId);
      throw new MealPlannerError(409, 'ALREADY_LOGGED', 'Already logged.');
    }
  }
  return entryById(userId, id, actorId);
}

/** Logs every planned meal and food of a date not yet logged. */
export async function logPlannerDay(
  userId: string,
  actorId: string,
  date: string
): Promise<{ logged: number; skipped: number }> {
  const rows = await listPlannerRows(userId, date, date, actorId);
  let logged = 0;
  let skipped = 0;
  for (const row of rows) {
    if (
      row.kind === 'note' ||
      row.logged_food_entry_id ||
      row.logged_food_entry_meal_id
    ) {
      continue;
    }
    try {
      await logPlannerLine(userId, actorId, row.id, date);
      logged += 1;
    } catch (error) {
      if (error instanceof MealPlannerError) skipped += 1;
      else throw error;
    }
  }
  return { logged, skipped };
}

export async function copyPlannerDays(
  userId: string,
  fromStart: string,
  toStart: string,
  days: number,
  actorId?: string
): Promise<MealPlannerEntry[]> {
  const rows = await listPlannerRows(
    userId,
    fromStart,
    addDays(fromStart, days - 1),
    actorId
  );
  const entries = rows.map((row) => ({
    ...row,
    nutrition: null,
    logged: false,
  }));
  return addPlannerLines(
    userId,
    copiedPlannerLines(entries, fromStart, toStart),
    actorId
  );
}

export async function fillFromRepeatingPlan(
  userId: string,
  templateId: string,
  start: string,
  end: string,
  actorId?: string
): Promise<MealPlannerEntry[]> {
  const lines = await getRepeatingPlanLines(userId, templateId, actorId);
  if (!lines) {
    throw new MealPlannerError(
      404,
      'TEMPLATE_NOT_FOUND',
      'Repeating plan not found.'
    );
  }
  // An active plan already writes its own diary entries for its dates, so
  // planning those dates again would make Log day count the meals twice.
  const covered = await getActivePlanCoverage(userId, templateId, actorId);
  const planned = linesFromRepeatingPlan(lines, start, end).filter(
    (line) =>
      !covered ||
      line.plan_date < covered.start ||
      (covered.end !== null && line.plan_date > covered.end)
  );
  return addPlannerLines(userId, planned, actorId);
}

/**
 * Puts the planned meals and foods of a date range on the person's shopping
 * list: a meal's ingredients scaled to the planned share, a food at its
 * amount. Notes are skipped. Owner-only, like the list.
 */
export async function shopForPlannerRange(
  userId: string,
  start: string,
  end: string
): Promise<ShoppingListItem[]> {
  const rows = await listPlannerRows(userId, start, end, userId);
  const loadMeal = mealLoader(userId);
  const items: NewShoppingListItem[] = [];
  for (const row of rows) {
    if (row.kind === 'meal' && row.meal_id) {
      const meal = await loadMeal(row.meal_id);
      if (!meal) continue;
      const servings =
        num(meal.total_servings) > 0 ? num(meal.total_servings) : 1;
      items.push(
        ...shoppingItemsForMeal(
          meal,
          mealShare(meal, row.quantity, row.unit) * servings
        )
      );
    } else if (row.kind === 'food' && row.name) {
      items.push({
        name: row.name.slice(0, 200),
        quantity: row.quantity,
        unit: row.unit,
        food_id: row.food_id,
      });
    }
  }
  // The answer is always the whole list, so a range with nothing to add
  // does not leave the apps showing an empty one.
  if (items.length === 0) return listShoppingItems(userId, userId);
  return addShoppingItems(userId, items, userId);
}
