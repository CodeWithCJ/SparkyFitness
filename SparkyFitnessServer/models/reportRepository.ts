import {
  FOOD_VARIANT_NUTRIENT_FIELDS,
  addDays,
  baselineStats,
  classifyActivitySport,
  calorieLinkSideOf,
  muscularLoad,
  runningPartOfLaps,
  skinTemperatureReadings,
} from '@workspace/shared';
import type {
  RunningPart,
  SkinTemperatureReading,
  SkinTemperatureSample,
  StrengthSetInput,
  TypedLap,
} from '@workspace/shared';
import { CalendarEntryLimitError } from '../utils/errors.js';
import type { FoodVariantNutrientField } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import {
  plannedEntryEditedSql,
  plannedSessionJsonSql,
} from '../utils/plannedEntrySql.js';
import { CHECK_IN_SOURCES_SQL } from './measurementSourceRepository.js';
import { MAIN_SLEEP_ORDER_SQL } from './sleepRepository.js';
import { splitClockLegPredicateSql } from '../utils/splitClockLegs.js';
import { SPORT_DETAIL_LATERAL_SQL } from './activityDetailsRepository.js';
import {
  effectiveLinkSql,
  supersededSetsSql,
  isLinkLoggedEntry,
} from '../utils/exerciseLoadSql.js';
import {
  doseScale,
  supplementCountable,
  supplementFixedSubquery,
} from './supplementSql.js';
import { standaloneCaffeineSql } from '../utils/standaloneCaffeineSql.js';
async function getNutritionData(
  userId: string,
  startDate: string,
  endDate: string,
  customNutrients: Array<{ name: string }> = []
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const params: (string | number)[] = [userId, startDate, endDate];
    const customNutrientParamIndexes: number[] = [];
    customNutrients.forEach((cn) => {
      params.push(cn.name);
      customNutrientParamIndexes.push(params.length);
    });

    const standardNutrientsSelectOuter = FOOD_VARIANT_NUTRIENT_FIELDS.map(
      (nutrient) =>
        `SUM(${nutrient}) AS ${nutrient},\n         COALESCE(SUM(${nutrient}) FILTER (WHERE nutrient_source = 'food'), 0) AS food_${nutrient},\n         COALESCE(SUM(${nutrient}) FILTER (WHERE nutrient_source = 'supplement'), 0) AS supplement_${nutrient}`
    ).join(',\n         ');
    // Generate dynamic SQL parts for custom nutrients
    const customNutrientsSelectOuter = customNutrients
      .map((cn) => {
        const ident = cn.name.replace(/"/g, '""');
        return `SUM("${ident}") AS "${ident}",\n         COALESCE(SUM("${ident}") FILTER (WHERE nutrient_source = 'food'), 0) AS "food_${ident}",\n         COALESCE(SUM("${ident}") FILTER (WHERE nutrient_source = 'supplement'), 0) AS "supplement_${ident}"`;
      })
      .join(',\n         ');
    const standardNutrientsSelectInner1 = FOOD_VARIANT_NUTRIENT_FIELDS.map(
      (nutrient) =>
        `(COALESCE(fe.${nutrient}, 0) * fe.quantity / fe.serving_size) AS ${nutrient}`
    ).join(',\n           ');
    const customNutrientsSelectInner1 = customNutrients
      .map((cn, idx) => {
        const ident = cn.name.replace(/"/g, '""');
        const paramIdx = customNutrientParamIndexes[idx];
        return `(COALESCE(NULLIF(fe.custom_nutrients->>$${paramIdx}, '')::numeric, 0) * fe.quantity / fe.serving_size) AS "${ident}"`;
      })
      .join(',\n           ');
    // Note: fe_meal.quantity is already scaled, so do NOT multiply by fem.quantity
    const standardNutrientsSelectInner2 = FOOD_VARIANT_NUTRIENT_FIELDS.map(
      (nutrient) =>
        `SUM(COALESCE(fe_meal.${nutrient}, 0) * fe_meal.quantity / fe_meal.serving_size) AS ${nutrient}`
    ).join(',\n           ');
    const customNutrientsSelectInner2 = customNutrients
      .map((cn, idx) => {
        const ident = cn.name.replace(/"/g, '""');
        const paramIdx = customNutrientParamIndexes[idx];
        return `SUM(COALESCE(NULLIF(fe_meal.custom_nutrients->>$${paramIdx}, '')::numeric, 0) * fe_meal.quantity / fe_meal.serving_size) AS "${ident}"`;
      })
      .join(',\n           ');
    // Each snapshot holds ONE dose's payload; multiply by the dose count taken in this
    // entry. For a supplement `dose_amount` is a count (its strength is forced to 1), so
    // `dose_amount_snapshot` — which createEntry derives from the schedule's dose override
    // (COALESCE(ms.dose_amount, m.dose_amount)) — is the number of units this entry logged.
    // Manual/unscheduled entries snapshot 1, so this is a no-op there. NULL-safe to 1, and
    // GREATEST(..., 0) so a non-positive legacy value neutralises instead of subtracting.
    // (This is NOT the previously-rejected scaling by a medication's mg strength.)
    // Values are read from the immutable per-entry snapshot and parsed defensively so one
    // malformed JSONB value can't error the whole query.
    const standardNutrientsSelectSupplement = FOOD_VARIANT_NUTRIENT_FIELDS.map(
      (nutrient) =>
        `(COALESCE(public.sf_try_numeric(me.nutrients_snapshot->>'${nutrient}'), 0) * ${doseScale('me')}) AS ${nutrient}`
    ).join(',\n           ');
    const customNutrientsSelectSupplement = customNutrients
      .map((cn, idx) => {
        const ident = cn.name.replace(/"/g, '""');
        const paramIdx = customNutrientParamIndexes[idx];
        return `(COALESCE(public.sf_try_numeric(me.nutrients_snapshot->'custom_nutrients'->>$${paramIdx}), 0) * ${doseScale('me')}) AS "${ident}"`;
      })
      .join(',\n           ');
    const result = await client.query(
      `SELECT
         TO_CHAR(entry_date, 'YYYY-MM-DD') AS date,
         ${standardNutrientsSelectOuter}${
           customNutrientsSelectOuter
             ? ',\n         ' + customNutrientsSelectOuter
             : ''
         }
       FROM (
         SELECT
           fe.entry_date,
           'food'::text AS nutrient_source,
           ${standardNutrientsSelectInner1}${
             customNutrientsSelectInner1
               ? ',\n           ' + customNutrientsSelectInner1
               : ''
           }
         FROM food_entries fe
         WHERE fe.user_id = $1 AND fe.entry_date BETWEEN $2 AND $3 AND fe.food_entry_meal_id IS NULL
         UNION ALL
         SELECT
           fem.entry_date,
           'food'::text AS nutrient_source,
           -- Note: fe_meal.quantity is already scaled by the meal quantity when created,
           -- so we should NOT multiply by fem.quantity again
           ${standardNutrientsSelectInner2}${
             customNutrientsSelectInner2
               ? ',\n           ' + customNutrientsSelectInner2
               : ''
           }
         FROM food_entry_meals fem
         JOIN food_entries fe_meal ON fem.id = fe_meal.food_entry_meal_id
         WHERE fem.user_id = $1 AND fem.entry_date BETWEEN $2 AND $3
         GROUP BY fem.entry_date
         UNION ALL
         SELECT
           me.entry_date,
           'supplement'::text AS nutrient_source,
           ${standardNutrientsSelectSupplement}${
             customNutrientsSelectSupplement
               ? ',\n           ' + customNutrientsSelectSupplement
               : ''
           }
         FROM medication_entries me
         WHERE me.user_id = $1
           AND me.entry_date BETWEEN $2 AND $3
           AND ${supplementCountable('me')}
       ) AS combined_nutrition
       GROUP BY entry_date
       ORDER BY entry_date`,
      params
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getTabularFoodData(
  userId: string,
  startDate: string,
  endDate: string,
  customNutrients: Array<{ name: string }> = []
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const params: (string | number)[] = [userId, startDate, endDate];
    // Generate dynamic SQL parts for custom nutrients
    const customNutrientsSelectCTE = customNutrients
      .map((cn) => {
        const ident = cn.name.replace(/"/g, '""');
        params.push(cn.name);
        const paramIdx = params.length;
        return `(COALESCE(NULLIF(fe.custom_nutrients->>$${paramIdx}, '')::numeric, 0) * fe.quantity / fe.serving_size) AS "${ident}"`;
      })
      .join(',\n          ');
    const customNutrientsSelectOuter = customNutrients
      .map((cn) => {
        const ident = cn.name.replace(/"/g, '""');
        return `cfe."${ident}"`;
      })
      .join(',\n        ');
    // Note: cfe_meal values already include scaled quantity, so do NOT multiply by fem.quantity
    const customNutrientsSelectMealAgg = customNutrients
      .map((cn) => {
        const ident = cn.name.replace(/"/g, '""');
        return `SUM(cfe_meal."${ident}") AS "${ident}"`;
      })
      .join(',\n        ');
    const result = await client.query(
      `WITH CalculatedFoodEntries AS (
        SELECT
          fe.id,
          TO_CHAR(fe.entry_date, 'YYYY-MM-DD') AS entry_date,
          mt.name AS meal_type,
          mt.sort_order AS sort_order,
          fe.quantity,
          fe.unit,
          fe.food_id,
          fe.variant_id,
          fe.user_id,
          fe.food_name,
          fe.brand_name,
          (fe.calories * fe.quantity / fe.serving_size) AS calories,
          (fe.protein * fe.quantity / fe.serving_size) AS protein,
          (fe.carbs * fe.quantity / fe.serving_size) AS carbs,
          (fe.fat * fe.quantity / fe.serving_size) AS fat,
          (COALESCE(fe.saturated_fat, 0) * fe.quantity / fe.serving_size) AS saturated_fat,
          (COALESCE(fe.polyunsaturated_fat, 0) * fe.quantity / fe.serving_size) AS polyunsaturated_fat,
          (COALESCE(fe.monounsaturated_fat, 0) * fe.quantity / fe.serving_size) AS monounsaturated_fat,
          (COALESCE(fe.trans_fat, 0) * fe.quantity / fe.serving_size) AS trans_fat,
          (COALESCE(fe.cholesterol, 0) * fe.quantity / fe.serving_size) AS cholesterol,
          (COALESCE(fe.sodium, 0) * fe.quantity / fe.serving_size) AS sodium,
          (COALESCE(fe.potassium, 0) * fe.quantity / fe.serving_size) AS potassium,
          (COALESCE(fe.dietary_fiber, 0) * fe.quantity / fe.serving_size) AS dietary_fiber,
          (COALESCE(fe.sugars, 0) * fe.quantity / fe.serving_size) AS sugars,
          fe.glycemic_index,
          (COALESCE(fe.vitamin_a, 0) * fe.quantity / fe.serving_size) AS vitamin_a,
          (COALESCE(fe.vitamin_c, 0) * fe.quantity / fe.serving_size) AS vitamin_c,
          (COALESCE(fe.calcium, 0) * fe.quantity / fe.serving_size) AS calcium,
          (COALESCE(fe.iron, 0) * fe.quantity / fe.serving_size) AS iron,
          (COALESCE(fe.caffeine_mg, 0) * fe.quantity / fe.serving_size) AS caffeine_mg,
          (COALESCE(fe.water_ml, 0) * fe.quantity / fe.serving_size) AS water_ml,
          (COALESCE(fe.alcohol_g, 0) * fe.quantity / fe.serving_size) AS alcohol_g,
          (fe.added_sugars * fe.quantity / fe.serving_size) AS added_sugars,
          fe.serving_size,
          fe.serving_unit,
          fe.food_entry_meal_id,
          ${standaloneCaffeineSql('fe')} AS is_standalone_caffeine${
            customNutrientsSelectCTE
              ? ',\n          ' + customNutrientsSelectCTE
              : ''
          }
        FROM food_entries fe
        LEFT JOIN meal_types mt ON fe.meal_type_id = mt.id 
        WHERE fe.user_id = $1 AND fe.entry_date BETWEEN $2 AND $3
      )
      SELECT
        cfe.entry_date,
        cfe.meal_type,
        cfe.sort_order,
        cfe.quantity,
        cfe.unit,
        cfe.food_id,
        cfe.variant_id,
        cfe.user_id,
        cfe.food_name,
        cfe.brand_name,
        cfe.calories,
        cfe.protein,
        cfe.carbs,
        cfe.fat,
        cfe.saturated_fat,
        cfe.polyunsaturated_fat,
        cfe.monounsaturated_fat,
        cfe.trans_fat,
        cfe.cholesterol,
        cfe.sodium,
        cfe.potassium,
        cfe.dietary_fiber,
        cfe.sugars,
        cfe.glycemic_index,
        cfe.vitamin_a,
        cfe.vitamin_c,
        cfe.calcium,
        cfe.iron,
        cfe.caffeine_mg,
        cfe.water_ml,
        cfe.alcohol_g,
        cfe.added_sugars,
        cfe.added_sugars AS known_added_sugars,
        cfe.serving_size,
        cfe.serving_unit,
        cfe.food_entry_meal_id,
        cfe.is_standalone_caffeine${
          customNutrientsSelectOuter
            ? ',\n        ' + customNutrientsSelectOuter
            : ''
        }
      FROM CalculatedFoodEntries cfe
      WHERE cfe.food_entry_meal_id IS NULL -- Standalone food entries
      UNION ALL
      SELECT
        TO_CHAR(fem.entry_date, 'YYYY-MM-DD') AS entry_date,
        mt.name AS meal_type, 
        mt.sort_order,
        fem.quantity AS quantity, -- Use meal quantity
        'meal' AS unit, -- Indicate it's a meal
        NULL AS food_id,
        NULL AS variant_id,
        fem.user_id,
        fem.name AS food_name, -- Meal name as food_name
        fem.description AS brand_name, -- Meal description as brand_name
        -- Note: cfe_meal values already include scaled quantity (fe.quantity is pre-scaled),
        -- so we should NOT multiply by fem.quantity again
        SUM(cfe_meal.calories) AS calories,
        SUM(cfe_meal.protein) AS protein,
        SUM(cfe_meal.carbs) AS carbs,
        SUM(cfe_meal.fat) AS fat,
        SUM(cfe_meal.saturated_fat) AS saturated_fat,
        SUM(cfe_meal.polyunsaturated_fat) AS polyunsaturated_fat,
        SUM(cfe_meal.monounsaturated_fat) AS monounsaturated_fat,
        SUM(cfe_meal.trans_fat) AS trans_fat,
        SUM(cfe_meal.cholesterol) AS cholesterol,
        SUM(cfe_meal.sodium) AS sodium,
        SUM(cfe_meal.potassium) AS potassium,
        SUM(cfe_meal.dietary_fiber) AS dietary_fiber,
        SUM(cfe_meal.sugars) AS sugars,
        (CASE
            WHEN SUM(cfe_meal.carbs) = 0 THEN 'None'
            ELSE
                (CASE
                    WHEN (SUM(
                        (CASE cfe_meal.glycemic_index
                            WHEN 'Very Low' THEN 10
                            WHEN 'Low' THEN 30
                            WHEN 'Medium' THEN 50
                            WHEN 'High' THEN 70
                            WHEN 'Very High' THEN 90
                            ELSE 0
                        END) * cfe_meal.carbs
                    ) / NULLIF(SUM(cfe_meal.carbs), 0)) <= 20 THEN 'Very Low'
                    WHEN (SUM(
                        (CASE cfe_meal.glycemic_index
                            WHEN 'Very Low' THEN 10
                            WHEN 'Low' THEN 30
                            WHEN 'Medium' THEN 50
                            WHEN 'High' THEN 70
                            WHEN 'Very High' THEN 90
                            ELSE 0
                        END) * cfe_meal.carbs
                    ) / NULLIF(SUM(cfe_meal.carbs), 0)) <= 40 THEN 'Low'
                    WHEN (SUM(
                        (CASE cfe_meal.glycemic_index
                            WHEN 'Very Low' THEN 10
                            WHEN 'Low' THEN 30
                            WHEN 'Medium' THEN 50
                            WHEN 'High' THEN 70
                            WHEN 'Very High' THEN 90
                            ELSE 0
                        END) * cfe_meal.carbs
                    ) / NULLIF(SUM(cfe_meal.carbs), 0)) <= 60 THEN 'Medium'
                    WHEN (SUM(
                        (CASE cfe_meal.glycemic_index
                            WHEN 'Very Low' THEN 10
                            WHEN 'Low' THEN 30
                            WHEN 'Medium' THEN 50
                            WHEN 'High' THEN 70
                            WHEN 'Very High' THEN 90
                            ELSE 0
                        END) * cfe_meal.carbs
                    ) / NULLIF(SUM(cfe_meal.carbs), 0)) <= 80 THEN 'High'
                    ELSE 'Very High'
                END)
        END) AS glycemic_index,
        SUM(cfe_meal.vitamin_a) AS vitamin_a,
        SUM(cfe_meal.vitamin_c) AS vitamin_c,
        SUM(cfe_meal.calcium) AS calcium,
        SUM(cfe_meal.iron) AS iron,
        SUM(cfe_meal.caffeine_mg) AS caffeine_mg,
        SUM(cfe_meal.water_ml) AS water_ml,
        SUM(cfe_meal.alcohol_g) AS alcohol_g,
        CASE WHEN COUNT(cfe_meal.added_sugars) = COUNT(*) THEN SUM(cfe_meal.added_sugars) END AS added_sugars,
        -- The known part, for daily totals, which count unknown as zero.
        SUM(cfe_meal.added_sugars) AS known_added_sugars,
        1 AS serving_size, -- Treat meal as single serving unit for calculations
        'serving' AS serving_unit,
        fem.id AS food_entry_meal_id,
        FALSE AS is_standalone_caffeine${
          customNutrientsSelectMealAgg
            ? ',\n        ' + customNutrientsSelectMealAgg
            : ''
        }
      FROM food_entry_meals fem
      JOIN CalculatedFoodEntries cfe_meal ON fem.id = cfe_meal.food_entry_meal_id
      LEFT JOIN meal_types mt ON fem.meal_type_id = mt.id
      WHERE fem.user_id = $1 AND fem.entry_date BETWEEN $2 AND $3
      GROUP BY 
        fem.id, 
        fem.entry_date, 
        mt.name,
        mt.sort_order,
        fem.name, 
        fem.description, 
        fem.user_id, 
        fem.quantity
      ORDER BY entry_date, sort_order ASC, food_name ASC`,
      params
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getMeasurementData(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS entry_date, weight, neck, waist, hips, steps, height, body_fat_percentage, muscle_mass_kg, bone_mass_kg, body_water_percentage, bmr, resting_heart_rate, ${CHECK_IN_SOURCES_SQL} FROM check_in_measurements WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3 ORDER BY entry_date`,
      [userId, startDate, endDate]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getCustomMeasurementsData(
  userId: string,
  categoryId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId); // User-specific operation
  try {
    // Cap the points returned per category so large datasets (e.g. years of
    // intraday heart-rate samples) do not blow up the call stack or payload.
    // When the range exceeds maxPoints rows, return an evenly-spaced sample
    // (always including the first row) so charts keep the overall trend.
    const maxPoints = 3000;
    const result = await client.query(
      `WITH ranked AS (
           SELECT category_id,
                  TO_CHAR(entry_date, 'YYYY-MM-DD') AS entry_date,
                  entry_hour, value, notes, entry_timestamp, source,
                  row_number() OVER (ORDER BY entry_date, entry_timestamp) AS rn,
                  count(*) OVER () AS total
           FROM custom_measurements
           WHERE user_id = $1 AND category_id = $2 AND entry_date BETWEEN $3 AND $4
             AND EXISTS (SELECT 1 FROM custom_categories cc WHERE cc.id = custom_measurements.category_id AND cc.user_id = $1)
         )
         SELECT category_id, entry_date, entry_hour, value, notes, entry_timestamp,
                source
         FROM ranked
         WHERE total <= $5 OR (rn - 1) % GREATEST(1, CEIL(total::float / $5)::bigint) = 0
         ORDER BY entry_date, entry_timestamp`,
      [userId, categoryId, startDate, endDate, maxPoints]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getMiniNutritionTrends(
  userId: string,
  startDate: string,
  endDate: string,
  customNutrients: Array<{ name: string }> = []
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const params: (string | number)[] = [userId, startDate, endDate];
    const customNutrientParamIndexes: number[] = [];
    customNutrients.forEach((cn) => {
      params.push(cn.name);
      customNutrientParamIndexes.push(params.length);
    });

    // Generate dynamic SQL parts for custom nutrients
    // Note: Standard nutrients use "total_" prefix in the outer select of the existing query.
    // For custom nutrients, I will use their name directly to match the service mapping.
    const customNutrientsSelectOuter = customNutrients
      .map((cn) => {
        const ident = cn.name.replace(/"/g, '""');
        return `SUM("${ident}") AS "${ident}"`;
      })
      .join(',\n         ');
    const customNutrientsSelectInner1 = customNutrients
      .map((cn, idx) => {
        const ident = cn.name.replace(/"/g, '""');
        const paramIdx = customNutrientParamIndexes[idx];
        return `(COALESCE(NULLIF(fe.custom_nutrients->>$${paramIdx}, '')::numeric, 0) * fe.quantity / fe.serving_size) AS "${ident}"`;
      })
      .join(',\n           ');
    // Note: fe_meal.quantity is already scaled, so do NOT multiply by fem.quantity
    const customNutrientsSelectInner2 = customNutrients
      .map((cn, idx) => {
        const ident = cn.name.replace(/"/g, '""');
        const paramIdx = customNutrientParamIndexes[idx];
        return `SUM(COALESCE(NULLIF(fe_meal.custom_nutrients->>$${paramIdx}, '')::numeric, 0) * fe_meal.quantity / fe_meal.serving_size) AS "${ident}"`;
      })
      .join(',\n           ');
    const standardNutrientsSelectSupplement = FOOD_VARIANT_NUTRIENT_FIELDS.map(
      (nutrient) =>
        `(COALESCE(public.sf_try_numeric(me.nutrients_snapshot->>'${nutrient}'), 0) * ${doseScale('me')}) AS ${nutrient}`
    ).join(',\n           ');
    const customNutrientsSelectSupplement = customNutrients
      .map((cn, idx) => {
        const ident = cn.name.replace(/"/g, '""');
        const paramIdx = customNutrientParamIndexes[idx];
        return `(COALESCE(public.sf_try_numeric(me.nutrients_snapshot->'custom_nutrients'->>$${paramIdx}), 0) * ${doseScale('me')}) AS "${ident}"`;
      })
      .join(',\n           ');
    const result = await client.query(
      `SELECT
         TO_CHAR(entry_date, 'YYYY-MM-DD') AS entry_date,
         SUM(calories) AS total_calories,
         SUM(protein) AS total_protein,
         SUM(carbs) AS total_carbs,
         SUM(fat) AS total_fat,
         SUM(saturated_fat) AS total_saturated_fat,
         SUM(polyunsaturated_fat) AS total_polyunsaturated_fat,
         SUM(monounsaturated_fat) AS total_monounsaturated_fat,
         SUM(trans_fat) AS total_trans_fat,
         SUM(cholesterol) AS total_cholesterol,
         SUM(sodium) AS total_sodium,
         SUM(potassium) AS total_potassium,
         SUM(dietary_fiber) AS total_dietary_fiber,
         SUM(sugars) AS total_sugars,
         SUM(vitamin_a) AS total_vitamin_a,
         SUM(vitamin_c) AS total_vitamin_c,
         SUM(calcium) AS total_calcium,
         SUM(iron) AS total_iron,
         SUM(caffeine_mg) AS total_caffeine_mg,
         SUM(alcohol_g) AS total_alcohol_g,
         SUM(added_sugars) AS total_added_sugars${
           customNutrientsSelectOuter
             ? ',\n         ' + customNutrientsSelectOuter
             : ''
         }
       FROM (
         SELECT
           fe.entry_date,
           (fe.calories * fe.quantity / fe.serving_size) AS calories,
           (fe.protein * fe.quantity / fe.serving_size) AS protein,
           (fe.carbs * fe.quantity / fe.serving_size) AS carbs,
           (fe.fat * fe.quantity / fe.serving_size) AS fat,
           (COALESCE(fe.saturated_fat, 0) * fe.quantity / fe.serving_size) AS saturated_fat,
           (COALESCE(fe.polyunsaturated_fat, 0) * fe.quantity / fe.serving_size) AS polyunsaturated_fat,
           (COALESCE(fe.monounsaturated_fat, 0) * fe.quantity / fe.serving_size) AS monounsaturated_fat,
           (COALESCE(fe.trans_fat, 0) * fe.quantity / fe.serving_size) AS trans_fat,
           (COALESCE(fe.cholesterol, 0) * fe.quantity / fe.serving_size) AS cholesterol,
           (COALESCE(fe.sodium, 0) * fe.quantity / fe.serving_size) AS sodium,
           (COALESCE(fe.potassium, 0) * fe.quantity / fe.serving_size) AS potassium,
           (COALESCE(fe.dietary_fiber, 0) * fe.quantity / fe.serving_size) AS dietary_fiber,
           (COALESCE(fe.sugars, 0) * fe.quantity / fe.serving_size) AS sugars,
           (COALESCE(fe.vitamin_a, 0) * fe.quantity / fe.serving_size) AS vitamin_a,
           (COALESCE(fe.vitamin_c, 0) * fe.quantity / fe.serving_size) AS vitamin_c,
           (COALESCE(fe.calcium, 0) * fe.quantity / fe.serving_size) AS calcium,
           (COALESCE(fe.iron, 0) * fe.quantity / fe.serving_size) AS iron,
           (COALESCE(fe.caffeine_mg, 0) * fe.quantity / fe.serving_size) AS caffeine_mg,
           (COALESCE(fe.alcohol_g, 0) * fe.quantity / fe.serving_size) AS alcohol_g,
           (COALESCE(fe.added_sugars, 0) * fe.quantity / fe.serving_size) AS added_sugars${
             customNutrientsSelectInner1
               ? ',\n           ' + customNutrientsSelectInner1
               : ''
           }
         FROM food_entries fe
         WHERE fe.user_id = $1 AND fe.entry_date BETWEEN $2 AND $3 AND fe.food_entry_meal_id IS NULL
         UNION ALL
         SELECT
           fem.entry_date,
           -- Note: fe_meal.quantity is already scaled by the meal quantity when created,
           -- so we should NOT multiply by fem.quantity again
           SUM(fe_meal.calories * fe_meal.quantity / fe_meal.serving_size) AS calories,
           SUM(fe_meal.protein * fe_meal.quantity / fe_meal.serving_size) AS protein,
           SUM(fe_meal.carbs * fe_meal.quantity / fe_meal.serving_size) AS carbs,
           SUM(fe_meal.fat * fe_meal.quantity / fe_meal.serving_size) AS fat,
           SUM(COALESCE(fe_meal.saturated_fat, 0) * fe_meal.quantity / fe_meal.serving_size) AS saturated_fat,
           SUM(COALESCE(fe_meal.polyunsaturated_fat, 0) * fe_meal.quantity / fe_meal.serving_size) AS polyunsaturated_fat,
           SUM(COALESCE(fe_meal.monounsaturated_fat, 0) * fe_meal.quantity / fe_meal.serving_size) AS monounsaturated_fat,
           SUM(COALESCE(fe_meal.trans_fat, 0) * fe_meal.quantity / fe_meal.serving_size) AS trans_fat,
           SUM(COALESCE(fe_meal.cholesterol, 0) * fe_meal.quantity / fe_meal.serving_size) AS cholesterol,
           SUM(COALESCE(fe_meal.sodium, 0) * fe_meal.quantity / fe_meal.serving_size) AS sodium,
           SUM(COALESCE(fe_meal.potassium, 0) * fe_meal.quantity / fe_meal.serving_size) AS potassium,
           SUM(COALESCE(fe_meal.dietary_fiber, 0) * fe_meal.quantity / fe_meal.serving_size) AS dietary_fiber,
           SUM(COALESCE(fe_meal.sugars, 0) * fe_meal.quantity / fe_meal.serving_size) AS sugars,
           SUM(COALESCE(fe_meal.vitamin_a, 0) * fe_meal.quantity / fe_meal.serving_size) AS vitamin_a,
           SUM(COALESCE(fe_meal.vitamin_c, 0) * fe_meal.quantity / fe_meal.serving_size) AS vitamin_c,
           SUM(COALESCE(fe_meal.calcium, 0) * fe_meal.quantity / fe_meal.serving_size) AS calcium,
           SUM(COALESCE(fe_meal.iron, 0) * fe_meal.quantity / fe_meal.serving_size) AS iron,
           SUM(COALESCE(fe_meal.caffeine_mg, 0) * fe_meal.quantity / fe_meal.serving_size) AS caffeine_mg,
           SUM(COALESCE(fe_meal.alcohol_g, 0) * fe_meal.quantity / fe_meal.serving_size) AS alcohol_g,
           SUM(COALESCE(fe_meal.added_sugars, 0) * fe_meal.quantity / fe_meal.serving_size) AS added_sugars${
             customNutrientsSelectInner2
               ? ',\n           ' + customNutrientsSelectInner2
               : ''
           }
         FROM food_entry_meals fem
         JOIN food_entries fe_meal ON fem.id = fe_meal.food_entry_meal_id
         WHERE fem.user_id = $1 AND fem.entry_date BETWEEN $2 AND $3
         GROUP BY fem.entry_date
         UNION ALL
         SELECT
           me.entry_date,
           ${standardNutrientsSelectSupplement}${
             customNutrientsSelectSupplement
               ? ',\n           ' + customNutrientsSelectSupplement
               : ''
           }
         FROM medication_entries me
         WHERE me.user_id = $1
           AND me.entry_date BETWEEN $2 AND $3
           AND ${supplementCountable('me')}
       ) AS combined_nutrition
       GROUP BY entry_date
       ORDER BY entry_date`,
      params
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getExerciseEntries(
  userId: string,
  startDate: string,
  endDate: string,
  equipment?: string | null,
  muscle?: string | null,
  exercise?: string | null
) {
  const client = await getClient(userId); // User-specific operation
  try {
    let query = `SELECT
         ee.id,
         TO_CHAR(ee.entry_date, 'YYYY-MM-DD') AS entry_date,
         ee.created_at,
         ee.entry_time,
         ee.duration_minutes,
         ee.calories_burned,
         ee.calories_applied,
         ee.distance,
         ee.avg_heart_rate,
         ee.max_heart_rate,
         ee.heart_rate_recovery_1min,
         ee.avg_speed_mps,
         ee.max_speed_mps,
         ee.avg_cadence,
         ee.max_cadence,
         ee.avg_power_watts,
         ee.elevation_gain_meters,
         ee.notes,
         ee.exercise_id,
         ee.exercise_name,
         ee.exercise_preset_entry_id,
         epe.name AS exercise_preset_entry_name,
         ee.category AS exercise_category,
         ee.calories_per_hour AS exercise_calories_per_hour,
         ee.equipment AS exercise_equipment,
         ee.primary_muscles AS exercise_primary_muscles,
         ee.secondary_muscles AS exercise_secondary_muscles,
         ee.instructions AS exercise_instructions,
         ee.images AS exercise_images,
         ee.source AS exercise_source,
         ee.source_id AS exercise_source_id,
         ee.user_id AS exercise_user_id,
         ee.level AS exercise_level,
         ee.force AS exercise_force,
         ee.mechanic AS exercise_mechanic,
         ee.modality AS exercise_modality,
         ee.load_convention AS exercise_load_convention,
         ee.bodyweight_percentage::float8 AS exercise_bodyweight_percentage,
         COALESCE(epe.workout_format, 'standard') AS workout_format,
         COALESCE(
           (SELECT json_agg(set_data ORDER BY set_data.set_number)
            FROM (
              SELECT ees.id, ees.set_number, ees.set_type, ees.reps, ees.weight, ees.duration, ees.rest_time, ees.notes, ees.distance, ees.rpe, ees.rir, ees.side, to_char(ees.completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS completed_at, to_char(ees.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started_at
              FROM exercise_entry_sets ees
              WHERE ees.exercise_entry_id = ee.id
                -- Sets the other side of a calorie link already provides.
                AND NOT ${supersededSetsSql('ee')}
            ) AS set_data
           ), '[]'::json
         ) AS sets,
         -- What the shared isPlannedEntryRow reads, so a prefilled plan row
         -- nobody started is not counted as work done.
         ${plannedEntryEditedSql('ee')} AS edited,
         CASE WHEN epe.id IS NULL THEN NULL ELSE ${plannedSessionJsonSql('epe', 'ee')} END AS session
       FROM exercise_entries ee
       LEFT JOIN exercise_preset_entries epe ON ee.exercise_preset_entry_id = epe.id
       WHERE ee.user_id = $1 AND ee.entry_date BETWEEN $2 AND $3`;
    const params: (string | number)[] = [userId, startDate, endDate];
    let paramIndex = 4;
    if (equipment) {
      query += ` AND ee.equipment ILIKE $${paramIndex}`;
      params.push(`%${equipment}%`);
      paramIndex++;
    }
    if (muscle) {
      query += ` AND ee.primary_muscles ILIKE $${paramIndex}`;
      params.push(`%${muscle}%`);
      paramIndex++;
    }
    if (exercise) {
      query += ` AND ee.exercise_name = $${paramIndex}`;
      params.push(exercise);
      paramIndex++;
    }
    query += ' ORDER BY ee.entry_date DESC, ee.created_at DESC';
    const result = await client.query(query, params);
    return result.rows;
  } finally {
    client.release();
  }
}
/**
 * Check-in body weights for bodyweight-exercise volume (`bodyWeightOnDay` in
 * @workspace/shared): every reading in the range, plus the last one before it
 * and the first one after it, so a day with no reading of its own still
 * resolves. Under RLS a delegate without check-in access gets none back, and
 * bodyweight sets then count their added weight only.
 */
async function getBodyWeightReadings(
  userId: string,
  startDate: string,
  endDate: string
): Promise<{ date: string; weightKg: number }[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `(SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS date, weight
          FROM check_in_measurements
         WHERE user_id = $1 AND weight > 0 AND entry_date BETWEEN $2 AND $3)
       UNION ALL
       (SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS date, weight
          FROM check_in_measurements
         WHERE user_id = $1 AND weight > 0 AND entry_date < $2
         ORDER BY entry_date DESC LIMIT 1)
       UNION ALL
       (SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS date, weight
          FROM check_in_measurements
         WHERE user_id = $1 AND weight > 0 AND entry_date > $3
         ORDER BY entry_date ASC LIMIT 1)`,
      [userId, startDate, endDate]
    );
    return result.rows.map(
      (row: { date: string; weight: string | number }) => ({
        date: row.date,
        weightKg: Number(row.weight),
      })
    );
  } finally {
    client.release();
  }
}
/**
 * Daily readiness score (device training readiness) and overnight HRV for the
 * deload suggestion. Days with neither are left out; a person with no device
 * data gets an empty list.
 *
 * One HRV per day: the HRV of that day's main sleep (the longest, the earlier
 * bedtime on a tie: `MAIN_SLEEP_ORDER_SQL`, as the server's other per-day
 * sleep values), so a nap or a second session never stands in for the night
 * and a low night is never hidden by a higher reading from another row. A main
 * sleep with no HRV gives no HRV for that day. This differs from
 * `getSleepVital`, which wants the newest reading of one source for a
 * like-for-like baseline; a deload reads each day's own night.
 */
async function getRecoveryReadings(
  userId: string,
  startDate: string,
  endDate: string
): Promise<
  { day: string; readinessScore: number | null; overnightHrv: number | null }[]
> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT day,
              MAX(readiness) AS readiness,
              MAX(hrv) AS hrv
         FROM (
           SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
                  training_readiness_score AS readiness,
                  NULL::numeric AS hrv
             FROM daily_health_metrics
            WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
           UNION ALL
           SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
                  NULL::numeric AS readiness,
                  avg_overnight_hrv AS hrv
             FROM (
               SELECT DISTINCT ON (entry_date) entry_date, avg_overnight_hrv
                 FROM sleep_entries
                WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
                ORDER BY ${MAIN_SLEEP_ORDER_SQL}
             ) main_sleep
         ) readings
        GROUP BY day
       HAVING MAX(readiness) IS NOT NULL OR MAX(hrv) IS NOT NULL
        ORDER BY day`,
      [userId, startDate, endDate]
    );
    return result.rows.map(
      (row: {
        day: string;
        readiness: string | number | null;
        hrv: string | number | null;
      }) => ({
        day: row.day,
        readinessScore: row.readiness === null ? null : Number(row.readiness),
        overnightHrv: row.hrv === null ? null : Number(row.hrv),
      })
    );
  } finally {
    client.release();
  }
}
async function getExerciseNames(
  userId: string,
  muscle?: string | null,
  equipment?: string | null
) {
  const client = await getClient(userId); // User-specific operation
  try {
    // Exclude synced device calorie summaries (e.g. Apple Health "Active
    // Calories") — they show up as exercise entries but aren't true workouts,
    // and the Exercise Reports dashboard filters them out of its aggregates.
    let query =
      "SELECT DISTINCT exercise_id as id, exercise_name as name FROM exercise_entries WHERE user_id = $1 AND exercise_name <> 'Active Calories'";
    const params: string[] = [userId];
    let paramIndex = 2;
    if (muscle) {
      query += ` AND primary_muscles ILIKE $${paramIndex}`;
      params.push(`%${muscle}%`);
      paramIndex++;
    }
    if (equipment) {
      query += ` AND equipment ILIKE $${paramIndex}`;
      params.push(`%${equipment}%`);
      paramIndex++;
    }
    query += ' ORDER BY name';
    const result = await client.query(query, params);
    return result.rows;
  } finally {
    client.release();
  }
}
// The range query's output names differ from the column names for exactly two fields, and
// its consumers read the aliases (foodTools reads row.fiber and row.sugar). Anything without
// an entry here is aliased to itself.
const RANGE_COL_ALIASES: Partial<Record<FoodVariantNutrientField, string>> = {
  dietary_fiber: 'fiber',
  sugars: 'sugar',
};
// Derived rather than hand-listed: this was a second copy of the seventeen fields with
// nothing enforcing that it stayed in step, so a field added to the shared list would have
// silently dropped out of trends and the chatbot's nutrition rows.
const RANGE_COLS: [FoodVariantNutrientField, string][] =
  FOOD_VARIANT_NUTRIENT_FIELDS.map((col) => [
    col,
    RANGE_COL_ALIASES[col] ?? col,
  ]);

// Per-day nutrition totals (macros + micros) over a date range, scaled by
// quantity / serving_size since food_entries snapshots store unscaled
// per-serving values. Backs the chatbot sparky_get_nutrition_summary and
// report tools.
async function getDailyNutritionTotalsRange(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId);
  try {
    // Each food SUM gets its dose-scaled supplement contribution for that date added, so
    // trends include supplements too. The date set is the UNION of food and taken-supplement
    // dates, so a day with only supplements logged still yields a row rather than
    // disappearing from the range.
    let rangeSelects = RANGE_COLS.map(
      ([col, alias]) =>
        `COALESCE(SUM(fe.${col} * fe.quantity / NULLIF(fe.serving_size, 0)), 0) + ${supplementFixedSubquery(col, '$1', 'd.entry_date')} as ${alias}`
    ).join(',\n              ');
    const legacyAmbiguousEntryCount = String.raw`COUNT(fe.id) FILTER (WHERE fe.unit ~ '^\s*[0-9]+(?:\.[0-9]+)?\s+\S') AS legacy_ambiguous_entry_count`;
    rangeSelects += `,\n              ${legacyAmbiguousEntryCount}`;
    // Days with only supplements come back too (see the UNION below); this
    // lets a caller tell them from days with food logged.
    // Standalone synced caffeine is in the sums above but is not food logged.
    rangeSelects += `,\n              COUNT(fe.id) FILTER (WHERE NOT ${standaloneCaffeineSql('fe')})::int AS food_entry_count`;
    // A day here only for that caffeine: neither food nor a supplement logged.
    rangeSelects += `,\n              (COUNT(fe.id) FILTER (WHERE NOT ${standaloneCaffeineSql('fe')}) = 0
                AND NOT EXISTS (
                  SELECT 1 FROM medication_entries me
                   WHERE me.user_id = $1 AND me.entry_date = d.entry_date
                     AND ${supplementCountable('me')}
                )) AS is_standalone_caffeine_only`;
    const result = await client.query(
      `SELECT d.entry_date,
              ${rangeSelects}
       FROM (
         SELECT DISTINCT entry_date
           FROM food_entries
          WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
         UNION
         SELECT DISTINCT me.entry_date
           FROM medication_entries me
          WHERE me.user_id = $1 AND me.entry_date BETWEEN $2 AND $3
            AND ${supplementCountable('me')}
       ) d
       LEFT JOIN food_entries fe
              ON fe.user_id = $1 AND fe.entry_date = d.entry_date
       GROUP BY d.entry_date
       ORDER BY d.entry_date ASC`,
      [userId, startDate, endDate]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

/**
 * Calories, macros and fiber per meal for one day, scaled like the daily totals.
 * Supplements are not part of a meal, so they are only in the day totals.
 */
async function getMealNutritionTotals(userId: string, date: string) {
  const client = await getClient(userId);
  try {
    const sums = [
      ['calories', 'calories'],
      ['protein', 'protein'],
      ['carbs', 'carbs'],
      ['fat', 'fat'],
      ['dietary_fiber', 'fiber'],
    ]
      .map(
        ([col, alias]) =>
          `COALESCE(SUM(fe.${col} * fe.quantity / NULLIF(fe.serving_size, 0)), 0) AS ${alias}`
      )
      .join(',\n              ');
    const result = await client.query(
      `SELECT mt.name AS meal_type,
              COUNT(fe.id)::int AS entries,
              ${sums}
       FROM food_entries fe
       LEFT JOIN meal_types mt ON mt.id = fe.meal_type_id
       WHERE fe.user_id = $1 AND fe.entry_date = $2
         AND NOT ${standaloneCaffeineSql('fe')}
       GROUP BY mt.id, mt.name, mt.sort_order
       ORDER BY mt.sort_order NULLS LAST, mt.name NULLS LAST, mt.id`,
      [userId, date]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

/**
 * Minutes of an entry for load: its own duration, or the timing of its sets
 * (seconds, per set) when it has none. One definition for the load report and
 * the training calendar.
 */
export const ENTRY_DURATION_SQL = `COALESCE(
  NULLIF(ee.duration_minutes, 0),
  (SELECT SUM(COALESCE(s.duration, 0)) / 60.0
   FROM exercise_entry_sets s
   WHERE s.exercise_entry_id = ee.id),
  0
)`;

/**
 * Every logged workout in the range with just what training load needs: its
 * day, length and average heart rate. Synced calorie summaries are not
 * workouts.
 */
const LIFTING_CATEGORIES = new Set([
  'strength',
  'powerlifting',
  'olympic weightlifting',
  'strongman',
]);

interface TrainingLoadSessionRow {
  day: string;
  durationMinutes: number;
  avgHeartRate: number | null;
  zoneSeconds?: { zoneIndex: number; seconds: number }[] | null;
  /** Entries the zones leave uncovered, each with its minutes and average heart rate. */
  uncoveredHeartRate?: { minutes: number; bpm: number }[] | null;
  /** Load of the logged sets (session RPE x minutes x 0.5); null without working sets. */
  muscularLoad?: number | null;
  /** True when that load assumed an effort for sets with no RPE or RIR. */
  effortAssumed?: boolean;
}

interface LinkableLoadSession extends TrainingLoadSessionRow {
  source: string | null;
  calorieLinkId: string | null;
  /** `calorie_link_role`, stored when the source alone cannot tell the sides apart. */
  calorieLinkRole?: string | null;
  linkSupplies?: string[] | null;
}

/**
 * A watch's whole-workout summary and what the user logged of the same
 * workout (same calorie_link_id, same day) are one session, with or without
 * sets. They become one entry: the synced side's minutes and heart rate,
 * counted once, plus a muscular part, so the load picks whichever says more.
 * A synced session can be several entries (Garmin stores a strength workout
 * as one per exercise, all linked), so the synced side is added up first:
 * minutes and time in zone summed, average heart rate weighted by minutes,
 * sets summed. The muscular part is the larger of that synced set total and
 * the logged lifts' total, never both added. The two sides are told apart the
 * way calorie linking does (shared `calorieLinkSideOf`: the stored role, else
 * app-logged and Hevy entries are the logged side). Only logged entries that
 * survived the query's own filters (a positive length) are folded in; without
 * one, the synced entries count on their own. Logged entries merge only with
 * synced entries of their own day, so a day's load never depends on the range
 * asked for, and the result does not depend on the order of the rows.
 */
function mergeLinkedWatchSessions(
  allSessions: LinkableLoadSession[]
): TrainingLoadSessionRow[] {
  // Two copies of one workout from two sources are one session: the primary
  // side is dropped when its secondary is there, unless it carries the lifts,
  // which are folded into the secondary below.
  const carriesLifts = (s: LinkableLoadSession) =>
    typeof s.muscularLoad === 'number' && s.muscularLoad > 0;
  const secondaryKeys = new Set(
    allSessions
      .filter(
        (s) => s.calorieLinkId !== null && s.calorieLinkRole === 'secondary'
      )
      .map((s) => `${s.calorieLinkId}|${s.day}`)
  );
  const linkedSides = new Map<
    string,
    { primary: LinkableLoadSession[]; secondary: LinkableLoadSession[] }
  >();
  for (const s of allSessions) {
    const role = s.calorieLinkRole;
    if (s.calorieLinkId === null) continue;
    if (role !== 'primary' && role !== 'secondary') continue;
    const key = `${s.calorieLinkId}|${s.day}`;
    const sides = linkedSides.get(key) ?? { primary: [], secondary: [] };
    sides[role].push(s);
    linkedSides.set(key, sides);
  }
  // The kept side takes the dropped side's time and heart rate when the link
  // says that side supplies them, or heart rate when it has none. Each side is
  // added up first, so a side of several entries is counted once.
  const overridden = new Map<string, LinkableLoadSession>();
  for (const [key, { primary, secondary }] of linkedSides) {
    if (primary.length === 0 || secondary.length === 0) continue;
    const takesTime = suppliesGroup(primary, 'route');
    const takesHeartRate =
      primary.some(hasLoadHeartRate) &&
      (suppliesGroup(primary, 'heart_rate') ||
        !secondary.some(hasLoadHeartRate));
    if (!takesTime && !takesHeartRate) continue;
    const kept = combineLinkedSession(secondary, []);
    const durationMinutes = takesTime
      ? totalMinutes(primary)
      : kept.durationMinutes;
    overridden.set(key, {
      ...secondary[0]!,
      ...kept,
      durationMinutes,
      ...(takesHeartRate
        ? {
            uncoveredHeartRate: null,
            ...combinedHeartRate(primary, durationMinutes),
          }
        : {}),
    });
  }
  const replaced = new Set<string>();
  const sessions = allSessions.flatMap((s) => {
    const key = `${s.calorieLinkId}|${s.day}`;
    if (
      s.calorieLinkRole === 'primary' &&
      !carriesLifts(s) &&
      s.calorieLinkId !== null &&
      secondaryKeys.has(key)
    ) {
      return [];
    }
    const combined =
      s.calorieLinkRole === 'secondary' ? overridden.get(key) : undefined;
    if (combined === undefined) return [s];
    if (replaced.has(key)) return [];
    replaced.add(key);
    return [combined];
  });
  const groupKey = (s: LinkableLoadSession) =>
    s.calorieLinkId === null ? null : `${s.calorieLinkId}|${s.day}`;
  const isLoggedSide = (s: LinkableLoadSession) =>
    calorieLinkSideOf({
      source: s.source,
      calorie_link_role: s.calorieLinkRole,
    }) === 'manual';

  const groups = new Map<
    string,
    { logged: LinkableLoadSession[]; synced: LinkableLoadSession[] }
  >();
  for (const s of sessions) {
    const key = groupKey(s);
    if (key === null) continue;
    const group = groups.get(key) ?? { logged: [], synced: [] };
    if (isLoggedSide(s)) group.logged.push(s);
    else group.synced.push(s);
    groups.set(key, group);
  }
  const mergedKeys = new Set(
    [...groups]
      .filter(([, g]) => g.logged.length > 0 && g.synced.length > 0)
      .map(([key]) => key)
  );

  const out: TrainingLoadSessionRow[] = [];
  const emitted = new Set<string>();
  for (const s of sessions) {
    const key = groupKey(s);
    const group = key === null ? undefined : groups.get(key);
    if (key === null || group === undefined || !mergedKeys.has(key)) {
      out.push(toLoadSessionRow(s));
      continue;
    }
    if (emitted.has(key)) continue;
    emitted.add(key);
    out.push(combineLinkedSession(group.synced, group.logged));
  }
  return out;
}

const hasLoadHeartRate = (s: LinkableLoadSession) =>
  (s.zoneSeconds?.length ?? 0) > 0 ||
  (s.avgHeartRate !== null && s.avgHeartRate > 0);

const suppliesGroup = (entries: LinkableLoadSession[], group: string) =>
  entries.some((s) => s.linkSupplies?.includes(group) === true);

const totalMinutes = (entries: LinkableLoadSession[]) =>
  entries.reduce((sum, s) => sum + s.durationMinutes, 0);

function toLoadSessionRow(s: LinkableLoadSession): TrainingLoadSessionRow {
  return {
    day: s.day,
    durationMinutes: s.durationMinutes,
    avgHeartRate: s.avgHeartRate,
    zoneSeconds: s.zoneSeconds,
    ...(s.uncoveredHeartRate
      ? { uncoveredHeartRate: s.uncoveredHeartRate }
      : {}),
    muscularLoad: s.muscularLoad,
    effortAssumed: s.effortAssumed,
  };
}

/** Time in zone at least this share of a session's minutes covers all of it. */
const ZONES_COVER_SESSION_SHARE = 0.9;

/**
 * The heart rate of several entries that make up one session of
 * `durationMinutes`.
 */
function combinedHeartRate(
  entries: LinkableLoadSession[],
  durationMinutes: number
): Pick<
  TrainingLoadSessionRow,
  'zoneSeconds' | 'avgHeartRate' | 'uncoveredHeartRate'
> {
  // Time in zone of every entry that has it, added up. Garmin puts a
  // whole strength workout's zones on its first entry only (`attachHrZones`),
  // and entries that each carry their own interval add up the same way. When
  // the zones cover the session's minutes, or no entry is left with only an
  // average heart rate, they speak for it. Otherwise the recorded zones are
  // kept and the entries that have only an average heart rate are counted on
  // top, for their own minutes, so neither observation is dropped.
  const recordedZones = entries.flatMap((s) =>
    (s.zoneSeconds ?? []).filter((z) => z.seconds > 0)
  );
  const zoneMinutes = recordedZones.reduce((sum, z) => sum + z.seconds / 60, 0);
  const uncoveredEntries = entries.filter(
    (s) =>
      !(s.zoneSeconds ?? []).some((z) => z.seconds > 0) &&
      s.avgHeartRate !== null &&
      s.avgHeartRate > 0 &&
      s.durationMinutes > 0
  );
  const zonesCoverSession =
    zoneMinutes >= durationMinutes * ZONES_COVER_SESSION_SHARE;
  const zoneSeconds = recordedZones.length > 0 ? recordedZones : null;
  // An entry that was itself combined keeps what its zones left uncovered.
  const uncovered = [
    ...entries.flatMap((s) => s.uncoveredHeartRate ?? []),
    ...(zonesCoverSession
      ? []
      : uncoveredEntries.map((s) => ({
          minutes: s.durationMinutes,
          bpm: s.avgHeartRate ?? 0,
        }))),
  ];
  const uncoveredHeartRate =
    zoneSeconds !== null && uncovered.length > 0 ? uncovered : null;
  const withHr = entries.filter(
    (s) => s.avgHeartRate !== null && s.avgHeartRate > 0
  );
  const hrMinutes = withHr.reduce((sum, s) => sum + s.durationMinutes, 0);
  const avgHeartRate =
    withHr.length === 0
      ? null
      : hrMinutes > 0
        ? withHr.reduce(
            (sum, s) => sum + (s.avgHeartRate ?? 0) * s.durationMinutes,
            0
          ) / hrMinutes
        : withHr.reduce((sum, s) => sum + (s.avgHeartRate ?? 0), 0) /
          withHr.length;
  return { zoneSeconds, avgHeartRate, uncoveredHeartRate };
}

/** One session from a link's synced entries and the entries logged in the app. */
function combineLinkedSession(
  synced: LinkableLoadSession[],
  logged: LinkableLoadSession[]
): TrainingLoadSessionRow {
  // Links without stored roles keep their choice on the logged entries. A
  // link with roles was already settled before this, side against side.
  const chosen = logged.filter((s) => !s.calorieLinkRole);
  const durationMinutes = totalMinutes(
    suppliesGroup(chosen, 'route') ? chosen : synced
  );
  // Heart rate comes from the synced side unless the link gives it to the
  // logged one. When that side recorded none (a Garmin strength upload
  // without a strap), the other's is used. One side only, so it counts once.
  const loggedSupplies = suppliesGroup(chosen, 'heart_rate');
  const preferred = combinedHeartRate(
    loggedSupplies ? logged : synced,
    durationMinutes
  );
  const { zoneSeconds, avgHeartRate, uncoveredHeartRate } =
    preferred.zoneSeconds !== null || preferred.avgHeartRate !== null
      ? preferred
      : combinedHeartRate(loggedSupplies ? synced : logged, durationMinutes);
  const syncedSets = synced.reduce((sum, s) => sum + (s.muscularLoad ?? 0), 0);
  const loggedSets = logged.reduce((sum, s) => sum + (s.muscularLoad ?? 0), 0);
  const loggedWins = loggedSets > syncedSets;
  return {
    day: synced[0]!.day,
    durationMinutes,
    avgHeartRate,
    zoneSeconds,
    ...(uncoveredHeartRate ? { uncoveredHeartRate } : {}),
    muscularLoad: loggedWins ? loggedSets : syncedSets > 0 ? syncedSets : null,
    effortAssumed: loggedWins
      ? logged.some((s) => s.effortAssumed)
      : synced.some((s) => s.effortAssumed),
  };
}

async function getTrainingLoadSessions(
  userId: string,
  startDate: string,
  endDate: string
): Promise<TrainingLoadSessionRow[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      // A workout logged without a duration still has its sets: their timing
      // (seconds, per set) stands in for the length before the positive filter.
      `SELECT day, duration_minutes, avg_heart_rate, zone_seconds, sets, category,
              source, calorie_link_id, calorie_link_role, link_supplies
       FROM (
         SELECT ee.entry_date,
                ee.source,
                ee.calorie_link_id,
                ee.calorie_link_role,
                ee.link_supplies,
                TO_CHAR(ee.entry_date, 'YYYY-MM-DD') AS day,
                ${ENTRY_DURATION_SQL} AS duration_minutes,
                ee.avg_heart_rate,
                LOWER(COALESCE(ee.category, x.category)) AS category,
                (SELECT json_agg(json_build_object('zoneIndex', z.zone_index, 'seconds', z.seconds_in_zone))
                 FROM exercise_entry_hr_zones z
                 WHERE z.exercise_entry_id = ee.id AND z.seconds_in_zone > 0) AS zone_seconds,
                (SELECT json_agg(json_build_object(
                          'set_type', s.set_type, 'reps', s.reps, 'duration', s.duration,
                          'rpe', s.rpe, 'rir', s.rir))
                 FROM exercise_entry_sets s
                 WHERE s.exercise_entry_id = ee.id) AS sets
         FROM exercise_entries ee
         LEFT JOIN exercises x ON x.id = ee.exercise_id
         WHERE ee.user_id = $1
           AND ee.entry_date BETWEEN $2 AND $3
           AND ee.exercise_name != 'Active Calories'
       ) sessions
       WHERE duration_minutes > 0
       ORDER BY entry_date ASC`,
      [userId, startDate, endDate]
    );
    const sessions = result.rows.map(
      (row: {
        day: string;
        duration_minutes: string | number;
        avg_heart_rate: string | number | null;
        zone_seconds: { zoneIndex: number; seconds: number }[] | null;
        sets?: StrengthSetInput[] | null;
        category?: string | null;
        source?: string | null;
        calorie_link_id?: string | null;
        calorie_link_role?: string | null;
        link_supplies?: string[] | null;
      }): LinkableLoadSession => {
        const durationMinutes = Number(row.duration_minutes);
        const muscular =
          row.category && LIFTING_CATEGORIES.has(row.category)
            ? muscularLoad(row.sets, durationMinutes)
            : null;
        return {
          day: row.day,
          durationMinutes,
          avgHeartRate:
            row.avg_heart_rate === null ? null : Number(row.avg_heart_rate),
          zoneSeconds: row.zone_seconds,
          muscularLoad: muscular?.load ?? null,
          effortAssumed: muscular?.effortSource === 'assumed',
          source: row.source ?? null,
          calorieLinkId: row.calorie_link_id ?? null,
          calorieLinkRole: row.calorie_link_role ?? null,
          linkSupplies: row.link_supplies ?? null,
        };
      }
    );
    return mergeLinkedWatchSessions(sessions);
  } finally {
    client.release();
  }
}

/**
 * When a workout started and how long it ran, for leaving the heart rate and
 * steps recorded during it out of all-day load (the workout already counts
 * them). Same entries and length as the training-load report.
 */
interface WorkoutClockRow {
  entry_date: string;
  entry_time: string | null;
  record_timezone: string | null;
  duration_minutes: number;
}

/**
 * Start time, zone and length of every timed workout between two local days
 * (Active Calories rows left out), for leaving workout windows out of all-day
 * heart rate and walking.
 */
async function getWorkoutClocks(
  userId: string,
  startDate: string,
  endDate: string
): Promise<WorkoutClockRow[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT TO_CHAR(ee.entry_date, 'YYYY-MM-DD') AS entry_date,
              ee.entry_time,
              ee.record_timezone,
              ${ENTRY_DURATION_SQL} AS duration_minutes
       FROM exercise_entries ee
       WHERE ee.user_id = $1
         AND ee.entry_date BETWEEN $2 AND $3
         AND ee.exercise_name != 'Active Calories'
         AND ee.entry_time IS NOT NULL`,
      [userId, startDate, endDate]
    );
    return result.rows.map(
      (row: {
        entry_date: string;
        entry_time: string | null;
        record_timezone: string | null;
        duration_minutes: string | number;
      }) => ({
        entry_date: row.entry_date,
        entry_time: row.entry_time,
        record_timezone: row.record_timezone,
        duration_minutes: Number(row.duration_minutes),
      })
    );
  } finally {
    client.release();
  }
}

/**
 * The workouts whose window can reach into `day`: that day's and the previous
 * day's, so workouts that cross midnight into `day` still exclude their
 * post-midnight samples from all-day load.
 */
async function getDayWorkoutClocks(
  userId: string,
  day: string
): Promise<WorkoutClockRow[]> {
  return getWorkoutClocks(userId, addDays(day, -1), day);
}

/** A finished diary entry with what the training calendar needs of it. */
interface CalendarEntryRow {
  id: string;
  day: string;
  exerciseName: string | null;
  category: string | null;
  notes: string | null;
  providerName: string | null;
  detailData: unknown;
  exerciseSourceId: string | null;
  durationMinutes: number;
  distanceKm: number | null;
  avgHeartRate: number | null;
  workoutPlanAssignmentId: number | null;
  /** The logged workout preset the exercise belongs to, when it does. */
  presetEntryId: string | null;
  presetName: string | null;
  /** Written from a plan, never edited, with no set started or checked off. */
  untouched: boolean;
}

/** Most diary rows one calendar request reads; the diary is user-controlled. */
const MAX_CALENDAR_ENTRIES = 5000;

/**
 * The plan assignments a workout was logged from on one local day, whatever
 * its length: a session written from a plan before it is timed counts as
 * started for a rotation, though the calendar leaves it out until it has a
 * length.
 */
async function getPlanAssignmentsLoggedOn(
  userId: string,
  day: string
): Promise<number[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT DISTINCT workout_plan_assignment_id AS id
       FROM exercise_entries
       WHERE user_id = $1 AND entry_date = $2
         AND workout_plan_assignment_id IS NOT NULL
         AND exercise_name != 'Active Calories'`,
      [userId, day]
    );
    return result.rows.map((row: { id: string | number }) => Number(row.id));
  } finally {
    client.release();
  }
}

/**
 * Every workout with a length logged between two local days (the same entries
 * and length as the training-load report), with the names the shared sport
 * detection reads and the plan assignment it was logged from.
 */
async function getCalendarEntries(
  userId: string,
  startDate: string,
  endDate: string
): Promise<CalendarEntryRow[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT * FROM (
         SELECT ee.id, TO_CHAR(ee.entry_date, 'YYYY-MM-DD') AS day,
                ee.entry_date, ee.created_at,
                ee.exercise_name, ee.category, ee.notes,
                ${ENTRY_DURATION_SQL} AS duration_minutes,
                ee.distance, ee.avg_heart_rate, ee.workout_plan_assignment_id,
                ee.exercise_preset_entry_id AS preset_entry_id,
                epe.name AS preset_name,
                d.provider_name, d.detail_data,
                x.source_id AS exercise_source_id,
                (ee.workout_plan_assignment_id IS NOT NULL
                  AND ee.updated_at <= ee.created_at
                  AND (epe.id IS NULL OR epe.updated_at <= epe.created_at)
                  AND NOT EXISTS (
                    SELECT 1 FROM exercise_entries edited
                    WHERE edited.exercise_preset_entry_id = ee.exercise_preset_entry_id
                      AND edited.updated_at > edited.created_at
                  )
                  AND NOT EXISTS (
                    SELECT 1 FROM exercise_entry_sets ts
                    WHERE ts.exercise_entry_id = ee.id
                      AND (ts.started_at IS NOT NULL OR ts.completed_at IS NOT NULL)
                  )) AS untouched
         FROM exercise_entries ee
         LEFT JOIN exercises x ON x.id = ee.exercise_id
         LEFT JOIN exercise_preset_entries epe
           ON epe.id = ee.exercise_preset_entry_id
         LEFT JOIN LATERAL (
           SELECT provider_name, detail_data
           FROM exercise_entry_activity_details
           WHERE exercise_entry_id = ee.id
           ORDER BY CASE WHEN detail_type LIKE '%activity_data%' THEN 0 ELSE 1 END
           LIMIT 1
         ) d ON TRUE
         WHERE ee.user_id = $1
           AND ee.entry_date BETWEEN $2 AND $3
           AND ee.exercise_name != 'Active Calories'
       ) entries
       WHERE duration_minutes > 0
       ORDER BY entry_date ASC, created_at ASC, id ASC
       LIMIT ${MAX_CALENDAR_ENTRIES + 1}`,
      [userId, startDate, endDate]
    );
    if (result.rows.length > MAX_CALENDAR_ENTRIES) {
      throw new CalendarEntryLimitError(MAX_CALENDAR_ENTRIES);
    }
    return result.rows.map(
      (row: {
        id: string;
        day: string;
        exercise_name: string | null;
        category: string | null;
        notes: string | null;
        provider_name: string | null;
        detail_data: unknown;
        exercise_source_id: string | null;
        duration_minutes: string | number;
        distance: string | number | null;
        avg_heart_rate: string | number | null;
        workout_plan_assignment_id: number | null;
        preset_entry_id: string | null;
        preset_name: string | null;
        untouched: boolean;
      }) => ({
        id: row.id,
        day: row.day,
        exerciseName: row.exercise_name,
        category: row.category,
        notes: row.notes,
        providerName: row.provider_name,
        detailData: row.detail_data,
        exerciseSourceId: row.exercise_source_id,
        durationMinutes: Number(row.duration_minutes),
        distanceKm: toNumberOrNull(row.distance),
        avgHeartRate: toNumberOrNull(row.avg_heart_rate),
        workoutPlanAssignmentId: row.workout_plan_assignment_id,
        presetEntryId: row.preset_entry_id,
        presetName: row.preset_name,
        untouched: row.untouched === true,
      })
    );
  } finally {
    client.release();
  }
}

/** The local day of each of the given diary entries, by id. */
async function getEntryDays(
  userId: string,
  entryIds: string[]
): Promise<Map<string, string>> {
  if (entryIds.length === 0) return new Map();
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, TO_CHAR(entry_date, 'YYYY-MM-DD') AS day
       FROM exercise_entries
       WHERE user_id = $1 AND id = ANY($2::uuid[])`,
      [userId, entryIds]
    );
    return new Map(
      result.rows.map((row: { id: string; day: string }) => [row.id, row.day])
    );
  } finally {
    client.release();
  }
}

/** Last night's value of a warning measurement against the earlier nights. */
interface WarningVitalReading {
  current: number;
  baseline: number;
  spread: number | null;
  nights: number;
  /** The night before, from the same source (skin temperature). */
  previous?: number | null;
}

/** One watch measure: the recent nights and the baseline before them. */
interface RecentVitalReading {
  /** Mean of the recent nights (geometric for HRV). */
  current: number;
  /** The newest night on its own, when it ended yesterday or today. */
  lastNight: number | null;
  recentNights: number;
  baseline: number;
  /** Standard deviation of the baseline nights (of ln for HRV). */
  spread: number | null;
  nights: number;
}

/** What the readiness score reads besides training: recent nights and a baseline. */
interface ReadinessVitals {
  /** Average hours of each recent day's main sleep; null with none. */
  sleepHours: number | null;
  restingHeartRate: RecentVitalReading | null;
  hrv: RecentVitalReading | null;
  /** Breaths per minute asleep last night, against the usual. */
  respiration: WarningVitalReading | null;
  /** Skin temperature (°C, or the source's own deviation), against the usual. */
  skinTemperature: WarningVitalReading | null;
}

const toNumberOrNull = (value: string | number | null | undefined) =>
  value === null || value === undefined ? null : Number(value);

/** The sleep_entries columns the readiness vitals read. */
type SleepVitalColumn =
  'resting_heart_rate' | 'avg_overnight_hrv' | 'average_respiration_value';

/**
 * One sleep vital from one source: each recent night's value (nights ending
 * `recentStart` to `today`) and the median, spread and count of the nights
 * from `baselineStart` up to `recentStart`, which is the person's usual.
 *
 * Only the source that recorded the newest reading is read: integrations
 * measure HRV differently (SDNN against RMSSD) and over different windows, so a
 * baseline mixed across sources would be compared with a number it cannot be
 * compared with. With `logScale` (HRV) the recent mean and the spread are taken
 * on ln(value), the scale HRV is judged on. The baseline stops before the recent
 * nights, so a bad week never drags its own yardstick down.
 */
async function getSleepVital(
  client: Awaited<ReturnType<typeof getClient>>,
  column: SleepVitalColumn,
  userId: string,
  today: string,
  recentStart: string,
  baselineStart: string,
  logScale = false
): Promise<RecentVitalReading | null> {
  const recent = await client.query(
    `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, source, AVG(${column}) AS value
     FROM sleep_entries
     WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3 AND ${column} > 0
     GROUP BY entry_date, source
     ORDER BY entry_date DESC, MAX(wake_time) DESC`,
    [userId, recentStart, today]
  );
  const rows = recent.rows as Array<{
    day: string;
    source: string;
    value: string | number;
  }>;
  const newest = rows[0];
  if (!newest) return null;
  const source = newest.source;
  const nights = rows
    .filter((row) => row.source === source)
    .map((row) => Number(row.value))
    .filter((value) => Number.isFinite(value) && value > 0);
  const current = logScale
    ? Math.exp(nights.reduce((sum, v) => sum + Math.log(v), 0) / nights.length)
    : nights.reduce((sum, v) => sum + v, 0) / nights.length;

  // The median keeps one noisy night from moving the baseline.
  const spreadSql = logScale
    ? `STDDEV_SAMP(LN(${column}::float8))`
    : `STDDEV_SAMP(${column}::float8)`;
  const baseline = await client.query(
    `SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ${column}) AS baseline,
            ${spreadSql} AS spread,
            COUNT(*) AS nights
     FROM sleep_entries
     WHERE user_id = $1 AND entry_date >= $2 AND entry_date < $3
       AND source = $4 AND ${column} > 0`,
    [userId, baselineStart, recentStart, source]
  );
  const median = toNumberOrNull(baseline.rows[0]?.baseline);
  // A device with recent nights but none before them (a new watch) still
  // returns its reading with no baseline nights, so readiness reports it as
  // learning instead of missing. The baseline then stands at the recent value
  // and is never shown or scored (`MIN_BASELINE_NIGHTS`).
  return {
    current,
    lastNight: newest.day >= addDays(today, -1) ? Number(newest.value) : null,
    recentNights: nights.length,
    baseline: median ?? current,
    spread: median === null ? null : toNumberOrNull(baseline.rows[0]?.spread),
    nights: median === null ? 0 : Number(baseline.rows[0]?.nights ?? 0),
  };
}

/** A recent sleep vital as a warning reading: last night against the usual. */
function warningReading(
  vital: RecentVitalReading | null
): WarningVitalReading | null {
  if (!vital || vital.lastNight === null) return null;
  return {
    current: vital.lastNight,
    baseline: vital.baseline,
    spread: vital.spread,
    nights: vital.nights,
  };
}

/** Oura's nightly deviation, kept as a custom measurement under this name. */
const OURA_SKIN_TEMPERATURE_CATEGORY = 'Skin Temperature Variation';

/**
 * Last night's skin temperature, the night before it and the same source's
 * nights from `baselineStart` up to `recentStart`.
 *
 * Readings come from `health_metric_samples` (Apple's sleeping wrist
 * temperature, an overnight body temperature mean, Polar) and from Oura's
 * nightly deviation custom measurement. A source and site are never mixed: the
 * newest night picks one, and its baseline uses only that one. When that night
 * carries a deviation (Polar, Oura), deviations are compared; otherwise the
 * temperatures are.
 */
async function getSkinTemperatureVital(
  client: Awaited<ReturnType<typeof getClient>>,
  userId: string,
  today: string,
  recentStart: string,
  baselineStart: string
): Promise<WarningVitalReading | null> {
  const [samples, oura] = await Promise.all([
    client.query(
      `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day, source_provider, samples
       FROM health_metric_samples
       WHERE user_id = $1 AND metric = 'skin_temperature'
         AND entry_date >= $2 AND entry_date <= $3`,
      [userId, baselineStart, today]
    ),
    client.query(
      `SELECT TO_CHAR(cm.entry_date, 'YYYY-MM-DD') AS day, cm.value
       FROM custom_measurements cm
       JOIN custom_categories cc ON cc.id = cm.category_id
       WHERE cm.user_id = $1 AND cc.name = $4
         AND cm.entry_date >= $2 AND cm.entry_date <= $3
       ORDER BY cm.entry_timestamp`,
      [userId, baselineStart, today, OURA_SKIN_TEMPERATURE_CATEGORY]
    ),
  ]);

  // day -> source -> reading (the latest wins).
  const nights = new Map<string, Map<string, SkinTemperatureReading>>();
  const put = (day: string, reading: SkinTemperatureReading) => {
    const forDay = nights.get(day) ?? new Map<string, SkinTemperatureReading>();
    forDay.set(reading.source, reading);
    nights.set(day, forDay);
  };
  for (const row of samples.rows as Array<{
    day: string;
    source_provider: string;
    samples: SkinTemperatureSample[] | null;
  }>) {
    for (const reading of skinTemperatureReadings({
      source_provider: row.source_provider,
      samples: Array.isArray(row.samples) ? row.samples : [],
    })) {
      put(row.day, reading);
    }
  }
  for (const row of oura.rows as Array<{ day: string; value: string }>) {
    const deviation = Number(row.value);
    if (!Number.isFinite(deviation)) continue;
    put(row.day, { celsius: null, deviation, source: 'Oura' });
  }

  const yesterday = addDays(today, -1);
  const newestDay = [today, yesterday].find((day) => nights.has(day));
  if (!newestDay) return null;
  const tonight = [...nights.get(newestDay)!.values()];
  // Prefer a source that gives the most: a deviation, then a temperature.
  const best =
    tonight.find((reading) => reading.deviation !== null) ?? tonight[0]!;
  const useDeviation = best.deviation !== null;
  const valueOf = (reading: SkinTemperatureReading | undefined) =>
    reading ? (useDeviation ? reading.deviation : reading.celsius) : null;
  const current = valueOf(best);
  if (current === null) return null;

  const earlier: number[] = [];
  for (const [day, bySource] of nights) {
    if (day >= recentStart) continue;
    const v = valueOf(bySource.get(best.source));
    if (v !== null) earlier.push(v);
  }
  const stats = baselineStats(earlier);
  if (!stats) return null;
  return {
    current,
    baseline: stats.median,
    spread: stats.spread,
    nights: stats.nights,
    previous: valueOf(nights.get(addDays(newestDay, -1))?.get(best.source)),
  };
}

/**
 * Recent nights (wake days `recentStart` to `today`) of sleep, resting heart
 * rate and HRV, last night's respiration and skin temperature, and the usual
 * of each from the nights between `baselineStart` and `recentStart`, which the
 * readiness score compares them with. Any of them can be null.
 */
async function getReadinessVitals(
  userId: string,
  today: string,
  recentStart: string,
  baselineStart: string
): Promise<ReadinessVitals> {
  const client = await getClient(userId);
  try {
    // Each wake day's main sleep, not a nap, averaged over the recent days.
    const sleep = await client.query(
      `SELECT AVG(sleep_hours) AS sleep_hours FROM (
         SELECT DISTINCT ON (entry_date) entry_date,
                COALESCE(time_asleep_in_seconds, duration_in_seconds) / 3600.0 AS sleep_hours
         FROM sleep_entries
         WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
         ORDER BY ${MAIN_SLEEP_ORDER_SQL}
       ) main_sleep`,
      [userId, recentStart, today]
    );
    const rhr = await getSleepVital(
      client,
      'resting_heart_rate',
      userId,
      today,
      recentStart,
      baselineStart
    );
    const hrv = await getSleepVital(
      client,
      'avg_overnight_hrv',
      userId,
      today,
      recentStart,
      baselineStart,
      true
    );
    const respiration = await getSleepVital(
      client,
      'average_respiration_value',
      userId,
      today,
      recentStart,
      baselineStart
    );
    const skinTemperature = await getSkinTemperatureVital(
      client,
      userId,
      today,
      recentStart,
      baselineStart
    );
    return {
      sleepHours: toNumberOrNull(sleep.rows[0]?.sleep_hours),
      restingHeartRate: rhr,
      hrv,
      respiration: warningReading(respiration),
      skinTemperature,
    };
  } finally {
    client.release();
  }
}

/** A logged cardio entry that might be a run, with what sport detection reads. */
interface RunCandidateRow {
  day: string;
  distanceKm: number;
  durationMinutes: number;
  avgHeartRate: number | null;
  elevationGainMeters: number | null;
  exerciseName: string | null;
  category: string | null;
  notes: string | null;
  providerName: string | null;
  detailData: unknown;
  exerciseSourceId: string | null;
  excludeFromVo2: boolean;
  /** The run without its warm-up, recovery and cool-down laps; null when its laps have no kind. */
  runningPart: RunningPart | null;
}

/** A run candidate with the calorie link it belongs to, before de-duplication. */
type LinkedRunCandidate = RunCandidateRow & {
  linkKey: string | null;
  logged: boolean;
  /** The link between two synced workouts stores its sides as roles. */
  roleBased?: boolean;
};

/**
 * A run logged by hand and linked (calorie link, same day) to the same run
 * synced from a watch is one run (#4062). The logged one is dropped only when
 * a synced candidate of the same link is the same sport, so the run is never
 * lost; each such synced run takes the logged one's VO2 exclusion, and
 * its average heart rate when the synced run has none or 0 (the running
 * estimates need one). Its notes are not copied, since sport detection
 * reads notes. Anything else stays as it is.
 */
/** A usable average heart rate: the running estimates skip null and 0. */
const hasHeartRate = (c: RunCandidateRow) =>
  c.avgHeartRate !== null && c.avgHeartRate > 0;

function dropLinkedLoggedRuns(
  candidates: LinkedRunCandidate[]
): RunCandidateRow[] {
  const sportOf = (c: RunCandidateRow) =>
    classifyActivitySport({
      exerciseName: c.exerciseName,
      category: c.category,
      notes: c.notes,
      providerName: c.providerName,
      detailData: c.detailData,
      exerciseSourceId: c.exerciseSourceId,
    }).sport;
  // Sport does not split a link between two synced workouts: both rows are
  // one workout, so one candidate stays, preferring the one read as running
  // (the consumers keep only runs), then the synced side. It takes the other
  // row's VO2 exclusion and, when it has none, its heart rate and running
  // part.
  const isRun = (c: LinkedRunCandidate) => sportOf(c) === 'running';
  const roleGroups = new Map<string, LinkedRunCandidate[]>();
  for (const c of candidates) {
    if (c.roleBased && c.linkKey !== null) {
      roleGroups.set(c.linkKey, [...(roleGroups.get(c.linkKey) ?? []), c]);
    }
  }
  const roleDropped = new Set<LinkedRunCandidate>();
  const roleKeeper = new Map<LinkedRunCandidate, LinkedRunCandidate[]>();
  for (const rows of roleGroups.values()) {
    if (rows.length < 2) continue;
    const keeper = [...rows].sort(
      (a, b) =>
        Number(isRun(b)) - Number(isRun(a)) ||
        Number(a.logged) - Number(b.logged)
    )[0]!;
    // Only the other side repeats it; a logged session's own entries all stay,
    // while synced copies on one side collapse into one.
    const bothSides = rows.some((c) => c.logged !== keeper.logged);
    const others = rows.filter(
      (c) =>
        c !== keeper &&
        (bothSides ? c.logged !== keeper.logged : !keeper.logged)
    );
    for (const c of others) roleDropped.add(c);
    roleKeeper.set(keeper, others);
  }
  const groupOf = (c: LinkedRunCandidate) =>
    c.linkKey === null || c.roleBased ? null : `${c.linkKey}|${sportOf(c)}`;
  const syncedGroups = new Set<string>();
  const loggedByGroup = new Map<string, LinkedRunCandidate[]>();
  for (const c of candidates) {
    const group = groupOf(c);
    if (group === null) continue;
    if (c.logged) {
      loggedByGroup.set(group, [...(loggedByGroup.get(group) ?? []), c]);
    } else {
      syncedGroups.add(group);
    }
  }
  const out: RunCandidateRow[] = [];
  for (const candidate of candidates) {
    const {
      linkKey: _linkKey,
      logged,
      roleBased: _roleBased,
      ...row
    } = candidate;
    if (roleDropped.has(candidate)) continue;
    const roleOthers = roleKeeper.get(candidate);
    if (roleOthers !== undefined) {
      // Only a run lends its running part: a linked walk's laps are not it.
      const partnerRun = roleOthers.find(
        (p) => p.runningPart !== null && isRun(p)
      );
      out.push({
        ...row,
        excludeFromVo2:
          row.excludeFromVo2 || roleOthers.some((p) => p.excludeFromVo2),
        avgHeartRate: hasHeartRate(row)
          ? row.avgHeartRate
          : (roleOthers.find(hasHeartRate)?.avgHeartRate ?? row.avgHeartRate),
        runningPart: row.runningPart ?? partnerRun?.runningPart ?? null,
      });
      continue;
    }
    const group = groupOf(candidate);
    if (group !== null && logged && syncedGroups.has(group)) continue;
    const partners =
      group === null || logged ? [] : (loggedByGroup.get(group) ?? []);
    if (partners.length === 0) {
      out.push(row);
      continue;
    }
    out.push({
      ...row,
      excludeFromVo2:
        row.excludeFromVo2 || partners.some((p) => p.excludeFromVo2),
      avgHeartRate: hasHeartRate(row)
        ? row.avgHeartRate
        : (partners.find(hasHeartRate)?.avgHeartRate ?? row.avgHeartRate),
      runningPart:
        row.runningPart ??
        partners.find((p) => p.runningPart !== null)?.runningPart ??
        null,
    });
  }
  return out;
}

/**
 * Cardio entries with a distance and a duration between two local days, with the
 * provider blob and names the shared sport detection reads, so the caller can
 * keep only the runs. Sport is not a column.
 */
async function getRunCandidates(
  userId: string,
  startDate: string,
  endDate: string
): Promise<RunCandidateRow[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT TO_CHAR(ee.entry_date, 'YYYY-MM-DD') AS day,
              ee.distance, ee.duration_minutes, ee.avg_heart_rate,
              ee.elevation_gain_meters, ee.exclude_from_vo2_estimate,
              ee.exercise_name, ee.category, ee.notes,
              d.provider_name, d.detail_data,
              x.source_id AS exercise_source_id,
              ${effectiveLinkSql('ee')} AS calorie_link_id, ee.source,
              ee.calorie_link_id IS NOT NULL AS has_own_link,
              ee.calorie_link_role,
              (SELECT jsonb_agg(jsonb_build_object(
                        'lap_type', l.lap_type,
                        'distance_meters', l.distance_meters,
                        'duration_seconds', l.duration_seconds))
                 FROM exercise_entry_laps l
                WHERE l.exercise_entry_id = ee.id) AS laps
       FROM exercise_entries ee
       LEFT JOIN exercises x ON x.id = ee.exercise_id
       LEFT JOIN LATERAL (${SPORT_DETAIL_LATERAL_SQL}) d ON TRUE
       WHERE ee.user_id = $1
         AND ee.entry_date BETWEEN $2 AND $3
         AND ee.distance > 0
         AND ee.duration_minutes > 0
         AND ee.exercise_name != 'Active Calories'
         AND NOT ${splitClockLegPredicateSql('ee')}
       ORDER BY ee.entry_date ASC`,
      [userId, startDate, endDate]
    );
    const candidates = result.rows.map(
      (row: {
        day: string;
        calorie_link_id: string | null;
        has_own_link: boolean;
        calorie_link_role: string | null;
        source: string | null;
        distance: string | number;
        duration_minutes: string | number;
        avg_heart_rate: string | number | null;
        elevation_gain_meters: string | number | null;
        exercise_name: string | null;
        category: string | null;
        notes: string | null;
        provider_name: string | null;
        detail_data: unknown;
        exercise_source_id: string | null;
        exclude_from_vo2_estimate: boolean | null;
        laps?: TypedLap[] | null;
      }) => ({
        day: row.day,
        distanceKm: Number(row.distance),
        durationMinutes: Number(row.duration_minutes),
        avgHeartRate: toNumberOrNull(row.avg_heart_rate),
        elevationGainMeters: toNumberOrNull(row.elevation_gain_meters),
        exerciseName: row.exercise_name,
        category: row.category,
        notes: row.notes,
        providerName: row.provider_name,
        detailData: row.detail_data,
        exerciseSourceId: row.exercise_source_id,
        excludeFromVo2: row.exclude_from_vo2_estimate === true,
        runningPart: runningPartOfLaps(row.laps ?? []),
        linkKey: row.calorie_link_id
          ? `${row.calorie_link_id}|${row.day}`
          : null,
        roleBased: row.has_own_link && row.calorie_link_role !== null,
        logged: isLinkLoggedEntry(
          row.source,
          row.has_own_link,
          row.calorie_link_role
        ),
      })
    );
    return dropLinkedLoggedRuns(candidates);
  } finally {
    client.release();
  }
}

export { getNutritionData };
export {
  getTrainingLoadSessions,
  mergeLinkedWatchSessions,
  dropLinkedLoggedRuns,
};
export { getDayWorkoutClocks, getWorkoutClocks };
export type { WorkoutClockRow };
export { getCalendarEntries };
export { getPlanAssignmentsLoggedOn };
export { getEntryDays };
export type { CalendarEntryRow };
export { getReadinessVitals };
export { getRunCandidates };
export type { RunCandidateRow };
export type { ReadinessVitals };
export { getTabularFoodData };
export { getMeasurementData };
export { getCustomMeasurementsData };
export { getMiniNutritionTrends };
export { getExerciseEntries };
export { getBodyWeightReadings };
export { getRecoveryReadings };
export { getExerciseNames };
export { getDailyNutritionTotalsRange };
export { RANGE_COL_ALIASES as NUTRITION_RANGE_COL_ALIASES };
export { getMealNutritionTotals };
export default {
  getNutritionData,
  getTabularFoodData,
  getMeasurementData,
  getCustomMeasurementsData,
  getMiniNutritionTrends,
  getExerciseEntries,
  getTrainingLoadSessions,
  getDayWorkoutClocks,
  getWorkoutClocks,
  getCalendarEntries,
  getPlanAssignmentsLoggedOn,
  getEntryDays,
  getReadinessVitals,
  getRunCandidates,
  getBodyWeightReadings,
  getRecoveryReadings,
  getExerciseNames,
  getDailyNutritionTotalsRange,
  getMealNutritionTotals,
};
