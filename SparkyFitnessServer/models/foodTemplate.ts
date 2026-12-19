import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'pg-f... Remove this comment to see the full error message
import format from 'pg-format';
import foodEntryMealRepository from './foodEntryMealRepository.js';
import {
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

async function deleteFoodEntriesByTemplateId(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  templateId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  today: any
) {
  const client = await getClient(userId); // User-specific operation
  try {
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
    const entryMealsResult = await client.query(entryMealsQuery, params);

    const entryMealIds = entryMealsResult.rows.map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (r: any) => r.food_entry_meal_id
    );
    // 2. Delete the food entries
    const result = await client.query(query, params);
    // 3. Delete the orphaned food_entry_meals
    if (entryMealIds.length > 0) {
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
  } catch (error) {
    log(
      'error',
      `Error deleting food entries for template ${templateId}:`,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}

async function createFoodEntriesFromTemplate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  templateId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  today: any
) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query('BEGIN');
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
    const templateResult = await client.query(templateQuery, [
      templateId,
      userId,
    ]);
    if (templateResult.rows.length === 0) {
      throw new Error('Meal plan template not found or access denied.');
    }
    const { start_date, end_date, assignments } = templateResult.rows[0];
    if (!assignments || assignments.length === 0) {
      log(
        'info',
        `No assignments for template ${templateId}, skipping food entry creation.`
      );
      await client.query('COMMIT');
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
    const mealIds = new Set();
    const foodIds = new Set();
    const variantIds = new Set();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    assignments.forEach((assignment: any) => {
      if (assignment.item_type === 'meal') {
        mealIds.add(assignment.meal_id);
        foodIds.add(assignment.meal_id);
      } else if (assignment.item_type === 'food') {
        foodIds.add(assignment.food_id);
        if (assignment.variant_id) {
          variantIds.add(assignment.variant_id);
        }
      }
    });
    const mealFoodsMap = new Map();
    if (mealIds.size > 0) {
      const mealFoodsResult = await client.query(
        `SELECT mf.meal_id, mf.food_id, mf.variant_id, mf.quantity, mf.unit, f.name as food_name, f.brand as brand_name, fv.*
             FROM meal_foods mf
             JOIN foods f ON mf.food_id = f.id
             JOIN food_variants fv ON mf.variant_id = fv.id
             WHERE mf.meal_id = ANY($1::uuid[])`,
        [Array.from(mealIds)]
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mealFoodsResult.rows.forEach((row: any) => {
        if (!mealFoodsMap.has(row.meal_id)) {
          mealFoodsMap.set(row.meal_id, []);
        }
        mealFoodsMap.get(row.meal_id).push(row);
        foodIds.add(row.food_id);
        if (row.variant_id) {
          variantIds.add(row.variant_id);
        }
      });
    }
    const foodsMap = new Map();
    if (foodIds.size > 0) {
      const foodsResult = await client.query(
        'SELECT * FROM foods WHERE id = ANY($1::uuid[])',
        [Array.from(foodIds)]
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      foodsResult.rows.forEach((row: any) => foodsMap.set(row.id, row));
    }
    const mealsMap = new Map();
    if (mealIds.size > 0) {
      const mealsResult = await client.query(
        'SELECT * FROM meals WHERE id = ANY($1::uuid[])',
        [Array.from(mealIds)]
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mealsResult.rows.forEach((row: any) => mealsMap.set(row.id, row));
    }
    const variantsMap = new Map();
    if (variantIds.size > 0) {
      const variantsResult = await client.query(
        'SELECT * FROM food_variants WHERE id = ANY($1::uuid[])',
        [Array.from(variantIds)]
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      variantsResult.rows.forEach((row: any) => variantsMap.set(row.id, row));
    }
    const existingFoodEntries = new Set();
    const existingEntriesQuery = `
        SELECT food_id, meal_id, meal_type_id, entry_date, variant_id
        FROM food_entries
        WHERE user_id = $1
          AND meal_plan_template_id = $2
          AND entry_date >= $3
          AND entry_date <= $4
    `;
    const existingEntriesResult = await client.query(existingEntriesQuery, [
      userId,
      templateId,
      currentDay,
      endDay,
    ]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    existingEntriesResult.rows.forEach((entry: any) => {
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
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (a: any) => a.day_of_week === dow
      );
      for (const assignment of assignmentsForDay) {
        if (rowCapReached()) break;
        if (assignment.item_type === 'meal') {
          const mealFoods = mealFoodsMap.get(assignment.meal_id) || [];
          if (mealFoods.length === 0) continue;
          const entryKey = `${assignment.meal_id}-${assignment.meal_type_id}-${currentDay}-null`;
          if (existingFoodEntries.has(entryKey)) continue;
          const meal = mealsMap.get(assignment.meal_id);
          if (!meal) continue;
          const mealRows = mealFoods.filter(
            (foodItem: { variant_id: string }) =>
              variantsMap.has(foodItem.variant_id)
          ).length;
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
            await foodEntryMealRepository.createFoodEntryMeal(
              foodEntryMealData,
              userId
            );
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
          const variant = variantsMap.get(assignment.variant_id);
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
    await client.query('COMMIT');
    log(
      'info',
      `Successfully created food entries from template ${templateId}`
    );
  } catch (error) {
    await client.query('ROLLBACK');
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error creating food entries from template ${templateId}: ${error.message}`,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
export { deleteFoodEntriesByMealPlanId };
export { deleteFoodEntriesByTemplateId };
export { createFoodEntriesFromTemplate };
export default {
  deleteFoodEntriesByMealPlanId,
  deleteFoodEntriesByTemplateId,
  createFoodEntriesFromTemplate,
};
