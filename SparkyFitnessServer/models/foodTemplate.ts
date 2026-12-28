import { withTransaction, type TransactionClient } from '../db/clientScope.js';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'pg-f... Remove this comment to see the full error message
import format from 'pg-format';
import foodEntryMealRepository from './foodEntryMealRepository.js';
import {
  type FoodVariants,
  addDays,
  compareDays,
  dayOfWeek,
  localDateToDay,
} from '@workspace/shared';

// One year, the span an open-ended plan has always filled. A longer plan fills a
// year from its first written day; saving it again moves that year forward.
export const TEMPLATE_HORIZON_DAYS = 365;
// About 137 entries a day for a full year; a heavy real plan writes a few dozen.
export const MAX_TEMPLATE_FOOD_ENTRIES = 50_000;
// Day strings compare as text, so a five-digit year would sort before 9999.
const LAST_DAY = '9999-12-31';
const withinLastDay = (day: string) =>
  day.length > LAST_DAY.length ? LAST_DAY : day;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteFoodEntriesByMealPlanId(mealPlanId: any, userId: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'DELETE FROM food_entries WHERE meal_plan_template_id = $1 AND user_id = $2 RETURNING id',
      [mealPlanId, userId]
    );
    return result.rowCount;
  } catch (error) {
    log(
      'error',
      `Error deleting food entries for meal plan ${mealPlanId}:`,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}

async function deleteFoodEntriesByTemplateIdWithClient(
  client: PoolClient,
  templateId: string,
  userId: string,
  today: string
) {
  const params = [templateId, userId, today];
  // Only delete from today onwards
  const query =
    'DELETE FROM food_entries WHERE meal_plan_template_id = $1 AND user_id = $2 AND entry_date >= $3';
  // 1. Identify food_entry_meals to delete (orphaned by this operation)
  const entryMealsQuery = `
      SELECT DISTINCT food_entry_meal_id
      FROM food_entries
      WHERE meal_plan_template_id = $1 AND user_id = $2 AND entry_date >= $3 AND food_entry_meal_id IS NOT NULL
    `;
  const entryMealsResult = await client.query<{ food_entry_meal_id: string }>(
    entryMealsQuery,
    params
  );
  const entryMealIds = entryMealsResult.rows.map((r) => r.food_entry_meal_id);
  // 2. Delete the food entries
  const result = await client.query(query, params);
  // 3. Delete the orphaned food_entry_meals. What is left in them was moved to a
  // past day or added by hand, so it is detached first and stays in the diary.
  if (entryMealIds.length > 0) {
    await client.query(
      `UPDATE food_entries SET food_entry_meal_id = NULL
        WHERE food_entry_meal_id = ANY($1::uuid[])`,
      [entryMealIds]
    );
    await client.query(
      'DELETE FROM food_entry_meals WHERE id = ANY($1::uuid[])',
      [entryMealIds]
    );
    log(
      'info',
      `Deleted ${entryMealIds.length} orphaned food_entry_meals for template ${templateId}`
    );
  }
  return result.rowCount;
}

type TemplateAssignment = {
  day_of_week: number;
  meal_type_id: string;
  quantity: number | null;
  unit: string | null;
} & (
  | { item_type: 'food'; food_id: string; variant_id: string | null }
  | { item_type: 'meal'; meal_id: string }
);

interface MealComponent {
  meal_id: string;
  food_id: string;
  variant_id: string;
  quantity: number;
  unit: string;
  food_name: string;
  brand_name: string | null;
}

async function createFoodEntriesFromTemplate(
  templateId: string,
  userId: string,
  today: string
) {
  const writeTemplateEntries = async (client: TransactionClient) => {
    log(
      'info',
      `Creating food entries from template ${templateId} for user ${userId}`
    );
    const templateQuery = `
            SELECT
                t.start_date,
                t.end_date,
                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'day_of_week', a.day_of_week,
                                'meal_type_id', a.meal_type_id,
                                'item_type', a.item_type,
                                'meal_id', a.meal_id,
                                'food_id', a.food_id,
                                'variant_id', a.variant_id,
                                'quantity', a.quantity,
                                'unit', a.unit
                            )
                        )
                        FROM meal_plan_template_assignments a
                        WHERE a.template_id = t.id
                    ),
                    '[]'::json
                ) as assignments
            FROM meal_plan_templates t
            WHERE t.id = $1 AND t.user_id = $2
        `;
    const templateResult = await client.query<{
      start_date: string | Date;
      end_date: string | Date | null;
      assignments: TemplateAssignment[];
    }>(templateQuery, [templateId, userId]);
    if (templateResult.rows.length === 0) {
      throw new Error('Meal plan template not found or access denied.');
    }
    const { start_date, end_date, assignments } = templateResult.rows[0];
    if (!assignments || assignments.length === 0) {
      log(
        'info',
        `No assignments for template ${templateId}, skipping food entry creation.`
      );
      return;
    }
    // start_date/end_date come from pg as Date objects; extract the YYYY-MM-DD string
    const startDay =
      typeof start_date === 'string'
        ? start_date.slice(0, 10)
        : localDateToDay(start_date);
    // Start from today if template start_date is in the past
    let currentDay = compareDays(startDay, today) < 0 ? today : startDay;
    const planEndDay = end_date
      ? typeof end_date === 'string'
        ? end_date.slice(0, 10)
        : localDateToDay(end_date)
      : withinLastDay(addDays(startDay, TEMPLATE_HORIZON_DAYS));
    const horizonEndDay = withinLastDay(
      addDays(currentDay, TEMPLATE_HORIZON_DAYS - 1)
    );
    const endDay =
      compareDays(planEndDay, horizonEndDay) > 0 ? horizonEndDay : planEndDay;
    const foodEntriesToInsert = [];
    const mealIds = new Set<string>();
    const foodIds = new Set<string>();
    const variantIds = new Set<string>();
    assignments.forEach((assignment) => {
      if (assignment.item_type === 'meal') {
        mealIds.add(assignment.meal_id);
      } else if (assignment.item_type === 'food') {
        foodIds.add(assignment.food_id);
        if (assignment.variant_id) {
          variantIds.add(assignment.variant_id);
        }
      }
    });
    const mealFoodsMap = new Map<string, MealComponent[]>();
    if (mealIds.size > 0) {
      const mealFoodsResult = await client.query<MealComponent>(
        `SELECT mf.meal_id, mf.food_id, mf.variant_id, mf.quantity, mf.unit, f.name as food_name, f.brand as brand_name
             FROM meal_foods mf
             JOIN foods f ON mf.food_id = f.id
             JOIN food_variants fv ON mf.variant_id = fv.id
             WHERE mf.meal_id = ANY($1::uuid[])`,
        [Array.from(mealIds)]
      );
      mealFoodsResult.rows.forEach((row) => {
        const components = mealFoodsMap.get(row.meal_id) ?? [];
        components.push(row);
        mealFoodsMap.set(row.meal_id, components);
        variantIds.add(row.variant_id);
      });
    }
    const foodsMap = new Map<string, { name: string; brand: string | null }>();
    if (foodIds.size > 0) {
      const foodsResult = await client.query<{
        id: string;
        name: string;
        brand: string | null;
      }>('SELECT id, name, brand FROM foods WHERE id = ANY($1::uuid[])', [
        Array.from(foodIds),
      ]);
      foodsResult.rows.forEach((row) => foodsMap.set(row.id, row));
    }
    type Meal = {
      id: string;
      name: string;
      description: string | null;
      serving_size: number;
      total_servings: number;
    };
    const mealsMap = new Map<string, Meal>();
    if (mealIds.size > 0) {
      const mealsResult = await client.query<Meal>(
        'SELECT id, name, description, serving_size, total_servings FROM meals WHERE id = ANY($1::uuid[])',
        [Array.from(mealIds)]
      );
      mealsResult.rows.forEach((row) => mealsMap.set(row.id, row));
    }
    const variantsMap = new Map<string, FoodVariants>();
    if (variantIds.size > 0) {
      const variantsResult = await client.query<FoodVariants>(
        'SELECT * FROM food_variants WHERE id = ANY($1::uuid[])',
        [Array.from(variantIds)]
      );
      variantsResult.rows.forEach((row) => variantsMap.set(row.id, row));
    }
    const existingFoodEntries = new Set<string>();
    const existingEntriesQuery = `
        SELECT food_id, meal_id, meal_type_id, entry_date, variant_id
        FROM food_entries
        WHERE user_id = $1
          AND meal_plan_template_id = $2
          AND entry_date >= $3
          AND entry_date <= $4
    `;
    const existingEntriesResult = await client.query<{
      food_id: string | null;
      meal_id: string | null;
      meal_type_id: string;
      entry_date: string | Date;
      variant_id: string | null;
    }>(existingEntriesQuery, [userId, templateId, currentDay, endDay]);
    existingEntriesResult.rows.forEach((entry) => {
      const dateStr =
        typeof entry.entry_date === 'string'
          ? entry.entry_date.slice(0, 10)
          : localDateToDay(entry.entry_date);
      const key = `${entry.food_id || entry.meal_id}-${entry.meal_type_id}-${dateStr}-${entry.variant_id}`;
      existingFoodEntries.add(key);
    });
    let mealOverBudget = false;
    const rowCapReached = () =>
      mealOverBudget || foodEntriesToInsert.length >= MAX_TEMPLATE_FOOD_ENTRIES;
    while (compareDays(currentDay, endDay) <= 0 && !rowCapReached()) {
      const dow = dayOfWeek(currentDay);
      const assignmentsForDay = assignments.filter(
        (a) => a.day_of_week === dow
      );
      // The diary breaks ties on created_at, but CURRENT_TIMESTAMP is fixed
      // for the transaction. Pass the previous meal to preserve generation
      // order for this run. Template assignments have no guaranteed order.
      // Saving and reading them by sort_order would let drag-and-drop edits
      // survive saving the plan and regenerating the diary.
      let previousMealId: string | null = null;
      for (const assignment of assignmentsForDay) {
        if (rowCapReached()) break;
        if (assignment.item_type === 'meal') {
          const mealFoods = mealFoodsMap.get(assignment.meal_id) || [];
          if (mealFoods.length === 0) continue;
          const entryKey = `${assignment.meal_id}-${assignment.meal_type_id}-${currentDay}-null`;
          if (existingFoodEntries.has(entryKey)) continue;
          const meal = mealsMap.get(assignment.meal_id);
          if (!meal) continue;
          const mealRows = mealFoods.filter((foodItem) =>
            variantsMap.has(foodItem.variant_id)
          ).length;
          if (mealRows === 0) continue;
          if (
            foodEntriesToInsert.length + mealRows >
            MAX_TEMPLATE_FOOD_ENTRIES
          ) {
            mealOverBudget = true;
            break;
          }
          const mealQuantity = assignment.quantity || 1.0;
          const mealUnit = assignment.unit || 'serving';
          log(
            'info',
            `Creating food_entry_meal for meal ${meal.name} with quantity ${mealQuantity} ${mealUnit}`
          );
          // Create food_entry_meals record. Plan-to-diary creates new entries
          // under the uniform math model, so legacy_serving_unit_math = false.
          const foodEntryMealData = {
            user_id: userId,
            meal_template_id: assignment.meal_id,
            meal_type_id: assignment.meal_type_id,
            entry_date: currentDay,
            name: meal.name,
            description: meal.description || '',
            quantity: mealQuantity,
            unit: mealUnit,
            legacy_serving_unit_math: false,
            created_by_user_id: userId,
            updated_by_user_id: userId,
          };
          const newFoodEntryMeal =
            await foodEntryMealRepository.createFoodEntryMealWithClient(
              client,
              foodEntryMealData,
              userId,
              previousMealId
            );
          previousMealId = newFoodEntryMeal.id;
          log(
            'info',
            `Created food_entry_meal ${newFoodEntryMeal.id} for meal ${meal.name}`
          );
          // Uniform multiplier: quantity / (serving_size × total_servings).
          // For freshly-migrated non-serving meals total_servings = 1, so this
          // collapses to quantity/serving_size — matches today's behavior.
          const mealServingSize = meal.serving_size || 1.0;
          const mealTotalServings = meal.total_servings || 1.0;
          const denominator = mealServingSize * mealTotalServings;
          const multiplier = denominator > 0 ? mealQuantity / denominator : 1.0;
          log(
            'info',
            `Multiplier for meal scaling: ${multiplier} (quantity: ${mealQuantity}, serving_size: ${mealServingSize}, total_servings: ${mealTotalServings})`
          );
          for (const foodItem of mealFoods) {
            const variant = variantsMap.get(foodItem.variant_id);
            if (!variant) {
              log(
                'warn',
                `Variant ${foodItem.variant_id} not found for food ${foodItem.food_id}`
              );
              continue;
            }
            const scaledQuantity = foodItem.quantity * multiplier;
            foodEntriesToInsert.push([
              userId,
              foodItem.food_id,
              assignment.meal_type_id,
              scaledQuantity,
              foodItem.unit,
              currentDay,
              foodItem.variant_id,
              templateId,
              foodItem.food_name,
              foodItem.brand_name,
              variant.serving_size,
              variant.serving_unit,
              variant.calories,
              variant.protein,
              variant.carbs,
              variant.fat,
              variant.saturated_fat,
              variant.polyunsaturated_fat,
              variant.monounsaturated_fat,
              variant.trans_fat,
              variant.cholesterol,
              variant.sodium,
              variant.potassium,
              variant.dietary_fiber,
              variant.sugars,
              variant.vitamin_a,
              variant.vitamin_c,
              variant.calcium,
              variant.iron,
              null,
              userId,
              newFoodEntryMeal.id,
              variant.custom_nutrients || {},
              variant.caffeine_mg,
              variant.water_ml,
              variant.alcohol_g,
              variant.added_sugars,
            ]);
          }
          log(
            'info',
            `Created ${mealFoods.length} component food entries for food_entry_meal ${newFoodEntryMeal.id}`
          );
          existingFoodEntries.add(entryKey);
        } else if (assignment.item_type === 'food') {
          const food = foodsMap.get(assignment.food_id);
          const variant =
            assignment.variant_id && variantsMap.get(assignment.variant_id);
          if (!food || !variant) continue;
          const entryKey = `${assignment.food_id}-${assignment.meal_type_id}-${currentDay}-${assignment.variant_id}`;
          if (existingFoodEntries.has(entryKey)) continue;
          foodEntriesToInsert.push([
            userId,
            assignment.food_id,
            assignment.meal_type_id,
            assignment.quantity,
            assignment.unit,
            currentDay,
            assignment.variant_id,
            templateId,
            food.name,
            food.brand,
            variant.serving_size,
            variant.serving_unit,
            variant.calories,
            variant.protein,
            variant.carbs,
            variant.fat,
            variant.saturated_fat,
            variant.polyunsaturated_fat,
            variant.monounsaturated_fat,
            variant.trans_fat,
            variant.cholesterol,
            variant.sodium,
            variant.potassium,
            variant.dietary_fiber,
            variant.sugars,
            variant.vitamin_a,
            variant.vitamin_c,
            variant.calcium,
            variant.iron,
            null,
            userId,
            null,
            variant.custom_nutrients || {},
            variant.caffeine_mg,
            variant.water_ml,
            variant.alcohol_g,
            variant.added_sugars,
          ]);
          existingFoodEntries.add(entryKey);
        }
      }
      currentDay = addDays(currentDay, 1);
    }
    if (rowCapReached()) {
      log(
        'warn',
        `Template ${templateId} stopped at the ${MAX_TEMPLATE_FOOD_ENTRIES} food entry cap`
      );
    }
    if (foodEntriesToInsert.length > 0) {
      const insertQuery = format(
        `INSERT INTO food_entries (
                user_id, food_id, meal_type_id, quantity, unit, entry_date, variant_id, meal_plan_template_id,
                food_name, brand_name, serving_size, serving_unit,
                calories, protein, carbs, fat,
                saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
                cholesterol, sodium, potassium, dietary_fiber, sugars,
                vitamin_a, vitamin_c, calcium, iron, meal_id, created_by_user_id, food_entry_meal_id, custom_nutrients, caffeine_mg, water_ml, alcohol_g, added_sugars
            ) VALUES %L`,
        foodEntriesToInsert
      );
      await client.query(insertQuery);
      log(
        'info',
        `Inserted ${foodEntriesToInsert.length} food entries for template ${templateId}`
      );
    } else {
      log('info', `No new food entries to insert for template ${templateId}`);
    }
  };
  try {
    await withTransaction({ targetUserId: userId }, writeTemplateEntries);
    log(
      'info',
      `Successfully created food entries from template ${templateId}`
    );
  } catch (error) {
    log(
      'error',
      `Error creating food entries from template ${templateId}`,
      error
    );
    throw error;
  }
}

export { deleteFoodEntriesByMealPlanId };
export { deleteFoodEntriesByTemplateIdWithClient };
export { createFoodEntriesFromTemplate };
export default {
  deleteFoodEntriesByMealPlanId,
  createFoodEntriesFromTemplate,
};
