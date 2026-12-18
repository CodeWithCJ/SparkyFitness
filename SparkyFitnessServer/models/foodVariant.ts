import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'pg-f... Remove this comment to see the full error message
import format from 'pg-format';
import { sanitizeGlycemicIndex, sanitizeNutrientFields } from './food.js';
import {
  clearProviderGrade,
  GRADED_NUTRIENTS_CHANGED_SQL,
  gradedBeforeFromSql,
} from './providerGradeInvalidation.js';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function createFoodVariant(variantData: any, userId: any) {
  sanitizeNutrientFields(variantData);
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `INSERT INTO food_variants (
        food_id, serving_size, serving_unit, calories, protein, carbs, fat,
        saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
        cholesterol, sodium, potassium, dietary_fiber, sugars,
        vitamin_a, vitamin_c, calcium, iron, is_default, glycemic_index, custom_nutrients,
        source, ai_confidence, allergens, traces, caffeine_mg, water_ml, alcohol_g, abv_percent, added_sugars, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, now(), now()) RETURNING *`,
      [
        variantData.food_id,
        variantData.serving_size,
        variantData.serving_unit,
        variantData.calories,
        variantData.protein,
        variantData.carbs,
        variantData.fat,
        variantData.saturated_fat,
        variantData.polyunsaturated_fat,
        variantData.monounsaturated_fat,
        variantData.trans_fat,
        variantData.cholesterol,
        variantData.sodium,
        variantData.potassium,
        variantData.dietary_fiber,
        variantData.sugars,
        variantData.vitamin_a,
        variantData.vitamin_c,
        variantData.calcium,
        variantData.iron,
        variantData.is_default || false,
        sanitizeGlycemicIndex(variantData.glycemic_index),
        variantData.custom_nutrients ?? {},
        variantData.source ?? 'manual',
        variantData.ai_confidence ?? null,
        variantData.allergens ?? null,
        variantData.traces ?? null,
        variantData.caffeine_mg,
        variantData.water_ml,
        variantData.alcohol_g,
        variantData.abv_percent,
        variantData.added_sugars,
      ]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getFoodVariantById(id: any, userId: any) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'SELECT *, glycemic_index, custom_nutrients FROM food_variants WHERE id = $1',
      [id]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getFoodVariantOwnerId(variantId: any, userId: any) {
  const client = await getClient(userId); // User-specific operation (RLS will handle access)
  try {
    const result = await client.query(
      `SELECT f.user_id
       FROM food_variants fv
       JOIN foods f ON fv.food_id = f.id
       WHERE fv.id = $1`,
      [variantId]
    );
    const ownerId = result.rows[0]?.user_id;
    log(
      'info',
      `getFoodVariantOwnerId: Variant ID ${variantId} owner: ${ownerId}`
    );
    return ownerId;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getFoodVariantsByFoodId(foodId: any, userId: any) {
  const client = await getClient(userId); // User-specific operation (RLS will handle access)
  try {
    const result = await client.query(
      'SELECT * FROM food_variants WHERE food_id = $1',
      [foodId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function updateFoodVariant(id: any, variantData: any, userId: any) {
  sanitizeNutrientFields(variantData);
  // For update operations, we need the user_id of the food owner to ensure RLS is applied correctly.
  const client = await getClient(userId); // User-specific operation
  try {
    // The nutrient update, the default demotion and the grade clear commit
    // together, so a failed clear cannot leave a retry with nothing to compare.
    await client.query('BEGIN');
    if (variantData.is_default) {
      // A default switch also writes the siblings: lock this serving and the
      // target food's servings in id order first, as lockServingsThenFood
      // does, so the two cannot deadlock.
      await client.query(
        'SELECT 1 FROM food_variants WHERE id = $1 OR food_id = $2 ORDER BY id FOR UPDATE',
        [id, variantData.food_id]
      );
    }
    const hasAiConfidence = variantData.ai_confidence !== undefined;
    const result = await client.query(
      `UPDATE food_variants SET
        food_id = COALESCE($1, food_id),
        serving_size = COALESCE($2, serving_size),
        serving_unit = COALESCE($3, serving_unit),
        calories = COALESCE($4, calories),
        protein = COALESCE($5, protein),
        carbs = COALESCE($6, carbs),
        fat = COALESCE($7, fat),
        saturated_fat = COALESCE($8, saturated_fat),
        polyunsaturated_fat = COALESCE($9, polyunsaturated_fat),
        monounsaturated_fat = COALESCE($10, monounsaturated_fat),
        trans_fat = COALESCE($11, trans_fat),
        cholesterol = COALESCE($12, cholesterol),
        sodium = COALESCE($13, sodium),
        potassium = COALESCE($14, potassium),
        dietary_fiber = COALESCE($15, dietary_fiber),
        sugars = COALESCE($16, sugars),
        vitamin_a = COALESCE($17, vitamin_a),
        vitamin_c = COALESCE($18, vitamin_c),
        calcium = COALESCE($19, calcium),
        iron = COALESCE($20, iron),
        is_default = COALESCE($21, is_default),
        glycemic_index = COALESCE($22, glycemic_index),
        custom_nutrients = COALESCE($23, custom_nutrients),
        source = COALESCE($24, source),
        ai_confidence = CASE WHEN $25 THEN $26 ELSE ai_confidence END,
        allergens = COALESCE($28, allergens),
        traces = COALESCE($29, traces),
        caffeine_mg = COALESCE($30, caffeine_mg),
        water_ml = COALESCE($31, water_ml),
        alcohol_g = COALESCE($32, alcohol_g),
        abv_percent = COALESCE($33, abv_percent),
        added_sugars = CASE WHEN $35::boolean THEN $34::numeric ELSE added_sugars END,
        updated_at = now()
      FROM ${gradedBeforeFromSql('$27')}
      WHERE food_variants.id = $27
      RETURNING food_variants.*, graded_before.before_food_id,
        graded_before.before_is_default, ${GRADED_NUTRIENTS_CHANGED_SQL}`,
      [
        variantData.food_id,
        variantData.serving_size,
        variantData.serving_unit,
        variantData.calories,
        variantData.protein,
        variantData.carbs,
        variantData.fat,
        variantData.saturated_fat,
        variantData.polyunsaturated_fat,
        variantData.monounsaturated_fat,
        variantData.trans_fat,
        variantData.cholesterol,
        variantData.sodium,
        variantData.potassium,
        variantData.dietary_fiber,
        variantData.sugars,
        variantData.vitamin_a,
        variantData.vitamin_c,
        variantData.calcium,
        variantData.iron,
        variantData.is_default,
        sanitizeGlycemicIndex(variantData.glycemic_index),
        variantData.custom_nutrients === undefined
          ? undefined
          : (variantData.custom_nutrients ?? {}),
        variantData.source,
        hasAiConfidence,
        variantData.ai_confidence ?? null,
        id,
        variantData.allergens ?? null,
        variantData.traces ?? null,
        variantData.caffeine_mg,
        variantData.water_ml,
        variantData.alcohol_g,
        variantData.abv_percent,
        variantData.added_sugars,
        // An explicit null clears the value; an omitted or undefined key keeps it.
        variantData.added_sugars !== undefined,
      ]
    );
    // If this variant is being set as default, ensure all other variants for this food_id are not default
    if (variantData.is_default) {
      await client.query(
        'UPDATE food_variants SET is_default = FALSE WHERE food_id = $1 AND id != $2',
        [variantData.food_id, id]
      );
    }
    if (!result.rows[0]) {
      await client.query('COMMIT');
      return undefined;
    }
    const {
      graded_nutrients_changed: gradedChanged,
      before_food_id: beforeFoodId,
      before_is_default: wasDefault,
      ...variant
    } = result.rows[0];
    // A default serving moved to another food changes both foods' defaults,
    // though its own nutrients may be untouched.
    const movedDefault =
      beforeFoodId !== variant.food_id && (variant.is_default || wasDefault);
    if (gradedChanged || movedDefault) {
      await clearProviderGrade(client, variant.food_id);
    }
    if (movedDefault) await clearProviderGrade(client, beforeFoodId);
    await client.query('COMMIT');
    return variant;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteFoodVariant(id: any, userId: any) {
  // For delete operations, we need the user_id of the food owner to ensure RLS is applied correctly.
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'DELETE FROM food_variants WHERE id = $1 AND is_default IS NOT TRUE RETURNING id',
      [id]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function bulkCreateFoodVariants(variantsData: any, userId: any) {
  variantsData.forEach(sanitizeNutrientFields);
  // For bulk create, we need the user_id of the food owner. Assuming all variants belong to the same food.
  const client = await getClient(userId); // User-specific operation
  try {
    const query = `
      INSERT INTO food_variants (
        food_id, serving_size, serving_unit, calories, protein, carbs, fat,
        saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
        cholesterol, sodium, potassium, dietary_fiber, sugars,
        vitamin_a, vitamin_c, calcium, iron, is_default, glycemic_index, custom_nutrients,
        source, ai_confidence, caffeine_mg, water_ml, alcohol_g, abv_percent, added_sugars, created_at, updated_at
      ) VALUES %L RETURNING id`;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const values = variantsData.map((variant: any) => [
      variant.food_id,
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
      variant.is_default || false,
      sanitizeGlycemicIndex(variant.glycemic_index),
      JSON.stringify(variant.custom_nutrients ?? {}),
      variant.source ?? 'manual',
      variant.ai_confidence ?? null,
      variant.caffeine_mg,
      variant.water_ml,
      variant.alcohol_g,
      variant.abv_percent,
      variant.added_sugars,
      'now()',
      'now()',
    ]);
    const formattedQuery = format(query, values);
    const result = await client.query(formattedQuery);
    return result.rows;
  } finally {
    client.release();
  }
}
export { createFoodVariant };
export { getFoodVariantById };
export { getFoodVariantOwnerId };
export { getFoodVariantsByFoodId };
export { updateFoodVariant };
export { deleteFoodVariant };
export { bulkCreateFoodVariants };
export default {
  createFoodVariant,
  getFoodVariantById,
  getFoodVariantOwnerId,
  getFoodVariantsByFoodId,
  updateFoodVariant,
  deleteFoodVariant,
  bulkCreateFoodVariants,
};
