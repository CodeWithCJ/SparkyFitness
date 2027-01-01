import type { DatabaseClient } from '../db/clientScope.js';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  MAX_FEATURE_CHOICES,
  type FeatureChoices,
  type FeatureChoicesPatch,
  type UserPreferencesInitializer,
  type UserPreferencesMutator,
} from '@workspace/shared';

export interface OpenFoodFactsContributionPreferences {
  enabled: boolean;
  productLanguage: string;
  backfillPending: boolean;
}

interface OpenFoodFactsPreferenceRow {
  auto_contribute_openfoodfacts: boolean;
  openfoodfacts_product_language: string;
  openfoodfacts_backfill_pending: boolean;
}

function mapOpenFoodFactsPreferences(
  row?: OpenFoodFactsPreferenceRow
): OpenFoodFactsContributionPreferences {
  return {
    enabled: row?.auto_contribute_openfoodfacts ?? false,
    productLanguage: row?.openfoodfacts_product_language ?? 'en',
    backfillPending: row?.openfoodfacts_backfill_pending ?? false,
  };
}

async function getOpenFoodFactsContributionPreferences(
  userId: string
): Promise<OpenFoodFactsContributionPreferences> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT auto_contribute_openfoodfacts,
              openfoodfacts_product_language,
              openfoodfacts_backfill_pending
         FROM user_preferences
        WHERE user_id = $1`,
      [userId]
    );
    return mapOpenFoodFactsPreferences(
      result.rows[0] as OpenFoodFactsPreferenceRow | undefined
    );
  } finally {
    client.release();
  }
}

async function setOpenFoodFactsContributionPreferences(
  userId: string,
  input: {
    enabled: boolean;
    productLanguage: string;
  }
): Promise<OpenFoodFactsContributionPreferences> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `INSERT INTO user_preferences (
         user_id,
         auto_contribute_openfoodfacts,
         openfoodfacts_product_language,
         created_at,
         updated_at
       ) VALUES ($1, $2, $3, now(), now())
       ON CONFLICT (user_id) DO UPDATE SET
         auto_contribute_openfoodfacts = EXCLUDED.auto_contribute_openfoodfacts,
         openfoodfacts_product_language = EXCLUDED.openfoodfacts_product_language,
         updated_at = now()
       RETURNING auto_contribute_openfoodfacts,
                 openfoodfacts_product_language,
                 openfoodfacts_backfill_pending`,
      [userId, input.enabled, input.productLanguage]
    );
    return mapOpenFoodFactsPreferences(
      result.rows[0] as OpenFoodFactsPreferenceRow | undefined
    );
  } finally {
    client.release();
  }
}

/** Applies partial account preferences; omitted units are preserved atomically by COALESCE. */
async function updateUserPreferences(
  userId: string,
  preferenceData: UserPreferencesMutator
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `UPDATE user_preferences SET
        date_format = COALESCE($1, date_format),
        time_format = COALESCE($44, time_format),
        default_weight_unit = COALESCE($2, default_weight_unit),
        default_measurement_unit = COALESCE($3, default_measurement_unit),
        default_distance_unit = COALESCE($4, default_distance_unit),
        auto_clear_history = COALESCE($5, auto_clear_history),
        logging_level = COALESCE($6, logging_level),
        timezone = COALESCE($7, timezone),
        default_food_data_provider_id = COALESCE($8, default_food_data_provider_id),
        item_display_limit = COALESCE($9, item_display_limit),
        water_display_unit = COALESCE($10, water_display_unit),
        bmr_algorithm = COALESCE($11, bmr_algorithm),
        body_fat_algorithm = COALESCE($12, body_fat_algorithm),
        include_bmr_in_net_calories = COALESCE($13, include_bmr_in_net_calories),
        language = COALESCE($14, language),
        calorie_goal_adjustment_mode = COALESCE($15, calorie_goal_adjustment_mode),
        energy_unit = COALESCE($16, energy_unit),
        fat_breakdown_algorithm = COALESCE($17, fat_breakdown_algorithm),
        mineral_calculation_algorithm = COALESCE($18, mineral_calculation_algorithm),
        vitamin_calculation_algorithm = COALESCE($19, vitamin_calculation_algorithm),
        sugar_calculation_algorithm = COALESCE($20, sugar_calculation_algorithm),
        auto_scale_open_food_facts_imports = COALESCE($21, auto_scale_open_food_facts_imports),
        exercise_calorie_percentage = COALESCE($22, exercise_calorie_percentage),
        activity_level = COALESCE($23, activity_level),
        tdee_allow_negative_adjustment = COALESCE($24, tdee_allow_negative_adjustment),
        auto_scale_online_imports = COALESCE($25, auto_scale_online_imports),
        first_day_of_week = COALESCE($29, first_day_of_week),
        barcode_fallback_open_food_facts = COALESCE($30, barcode_fallback_open_food_facts),
        food_search_all_providers_default = COALESCE($47, food_search_all_providers_default),
        add_food_water_to_intake = COALESCE($48, add_food_water_to_intake),
        standard_drink_grams = COALESCE($49, standard_drink_grams),
        weekly_alcohol_limit_g = COALESCE($50, weekly_alcohol_limit_g),
        caffeine_half_life_hours = COALESCE($51, caffeine_half_life_hours),
        target_bedtime = COALESCE($52, target_bedtime),
        show_net_carbs = COALESCE($31, show_net_carbs),
        ai_assisted_conversions = COALESCE($32, ai_assisted_conversions),
        goal_mode = COALESCE($33, goal_mode),
        goal_mode_calculation_method = COALESCE($34, goal_mode_calculation_method),
        goal_mode_custom_percentage = COALESCE($35, goal_mode_custom_percentage),
        goal_mode_weekly_change_kg = COALESCE($58, goal_mode_weekly_change_kg),
        use_external_bmr = COALESCE($36, use_external_bmr),
        add_exercise_water_to_goal = COALESCE($39, add_exercise_water_to_goal),
        default_barcode_provider_id = CASE WHEN $27 THEN $26 ELSE default_barcode_provider_id END,
        active_ai_service_id = CASE WHEN $38 THEN $37 ELSE active_ai_service_id END,
        active_vision_ai_service_id = CASE WHEN $42 THEN $41 ELSE active_vision_ai_service_id END,
        active_voice_ai_service_id = CASE WHEN $55 THEN $54 ELSE active_voice_ai_service_id END,
        voice_input_enabled = COALESCE($56, voice_input_enabled),
        adaptive_activity_separate = COALESCE($57, adaptive_activity_separate),
        use_move_ring_active_calories = COALESCE($59, use_move_ring_active_calories),
        adjust_macros_with_exercise = COALESCE($60, adjust_macros_with_exercise),
        default_temperature_unit = COALESCE($61, default_temperature_unit),
        default_glucose_unit = COALESCE($62, default_glucose_unit),
        calorie_cycling_mode = COALESCE($63, calorie_cycling_mode),
        calorie_cycling_offsets = COALESCE($64::smallint[], calorie_cycling_offsets),
        bac_distribution_formula = COALESCE($65, bac_distribution_formula),
        bac_elimination_rate = COALESCE($66, bac_elimination_rate),
        bac_display_unit = COALESCE($67, bac_display_unit),
        weight_trend_smoothing = COALESCE($68, weight_trend_smoothing),
        weight_trend_ema_alpha = COALESCE($69, weight_trend_ema_alpha),
        measurement_decimal_places = COALESCE($40, measurement_decimal_places),
        added_sugar_algorithm = COALESCE($43, added_sugar_algorithm),
        calorie_safety_floor_mode = COALESCE($45, calorie_safety_floor_mode),
        calorie_safety_floor_value = COALESCE($46, calorie_safety_floor_value),
        chart_scale_mode = COALESCE($53, chart_scale_mode),
        auto_update_macros_with_weigh_in = COALESCE($70, auto_update_macros_with_weigh_in),
        default_food_quantity_mode = COALESCE($71, default_food_quantity_mode),
        nutrient_display_mode = COALESCE($72, nutrient_display_mode),
        default_food_share_public = COALESCE($73, default_food_share_public),
        default_exercise_share_public = COALESCE($74, default_exercise_share_public),
        variation_suggestions_enabled = COALESCE($75, variation_suggestions_enabled),
        carb_display_basis = COALESCE($76, carb_display_basis),
        default_food_serving_unit = COALESCE($77, default_food_serving_unit),
        exercise_macro_split_mode = COALESCE($78, exercise_macro_split_mode),
        exercise_macro_split = COALESCE($79::smallint[], exercise_macro_split),
        breastfeeding_mode = COALESCE($80, breastfeeding_mode),
        breastfeeding_baby_birth_date = CASE WHEN $82 THEN $81::date ELSE breastfeeding_baby_birth_date END,
        breastfeeding_kcal_override = CASE WHEN $84 THEN $83::smallint ELSE breastfeeding_kcal_override END,
        front_of_pack_region = COALESCE($85, front_of_pack_region),
        calorie_burn_dedup_mode = COALESCE($86, calorie_burn_dedup_mode),
        running_critical_power_watts = CASE WHEN $88 THEN $87::integer ELSE running_critical_power_watts END,
        cycling_ftp_watts = CASE WHEN $90 THEN $89::integer ELSE cycling_ftp_watts END,
        workout_refuel_percentage = COALESCE($91, workout_refuel_percentage),
        use_garmin_step_goal = COALESCE($92, use_garmin_step_goal),
        weekly_calorie_budget_enabled = COALESCE($93, weekly_calorie_budget_enabled),
        weekly_calorie_budget_max_shift_percent = COALESCE($94, weekly_calorie_budget_max_shift_percent),
        updated_at = now()
      WHERE user_id = $28
      RETURNING *`,
      [
        preferenceData.date_format,
        preferenceData.default_weight_unit,
        preferenceData.default_measurement_unit,
        preferenceData.default_distance_unit,
        preferenceData.auto_clear_history,
        preferenceData.logging_level,
        preferenceData.timezone,
        preferenceData.default_food_data_provider_id,
        preferenceData.item_display_limit,
        preferenceData.water_display_unit,
        preferenceData.bmr_algorithm,
        preferenceData.body_fat_algorithm,
        preferenceData.include_bmr_in_net_calories,
        preferenceData.language,
        preferenceData.calorie_goal_adjustment_mode,
        preferenceData.energy_unit,
        preferenceData.fat_breakdown_algorithm,
        preferenceData.mineral_calculation_algorithm,
        preferenceData.vitamin_calculation_algorithm,
        preferenceData.sugar_calculation_algorithm,
        preferenceData.auto_scale_open_food_facts_imports,
        preferenceData.exercise_calorie_percentage,
        preferenceData.activity_level,
        preferenceData.tdee_allow_negative_adjustment,
        preferenceData.auto_scale_online_imports,
        preferenceData.default_barcode_provider_id,
        'default_barcode_provider_id' in preferenceData,
        userId,
        preferenceData.first_day_of_week,
        preferenceData.barcode_fallback_open_food_facts,
        preferenceData.show_net_carbs,
        preferenceData.ai_assisted_conversions,
        preferenceData.goal_mode,
        preferenceData.goal_mode_calculation_method,
        preferenceData.goal_mode_custom_percentage,
        preferenceData.use_external_bmr,
        preferenceData.active_ai_service_id,
        'active_ai_service_id' in preferenceData,
        preferenceData.add_exercise_water_to_goal,
        preferenceData.measurement_decimal_places,
        preferenceData.active_vision_ai_service_id,
        'active_vision_ai_service_id' in preferenceData,
        preferenceData.added_sugar_algorithm,
        preferenceData.time_format,
        preferenceData.calorie_safety_floor_mode,
        preferenceData.calorie_safety_floor_value,
        preferenceData.food_search_all_providers_default,
        preferenceData.add_food_water_to_intake,
        preferenceData.standard_drink_grams,
        preferenceData.weekly_alcohol_limit_g,
        preferenceData.caffeine_half_life_hours,
        preferenceData.target_bedtime,
        preferenceData.chart_scale_mode,
        preferenceData.active_voice_ai_service_id,
        'active_voice_ai_service_id' in preferenceData,
        preferenceData.voice_input_enabled,
        preferenceData.adaptive_activity_separate,
        preferenceData.goal_mode_weekly_change_kg,
        preferenceData.use_move_ring_active_calories,
        preferenceData.adjust_macros_with_exercise,
        preferenceData.default_temperature_unit,
        preferenceData.default_glucose_unit,
        preferenceData.calorie_cycling_mode,
        preferenceData.calorie_cycling_offsets,
        preferenceData.bac_distribution_formula,
        preferenceData.bac_elimination_rate,
        preferenceData.bac_display_unit,
        preferenceData.weight_trend_smoothing,
        preferenceData.weight_trend_ema_alpha,
        preferenceData.auto_update_macros_with_weigh_in,
        preferenceData.default_food_quantity_mode,
        preferenceData.nutrient_display_mode,
        preferenceData.default_food_share_public,
        preferenceData.default_exercise_share_public,
        preferenceData.variation_suggestions_enabled,
        preferenceData.carb_display_basis,
        preferenceData.default_food_serving_unit,
        preferenceData.exercise_macro_split_mode,
        preferenceData.exercise_macro_split,
        preferenceData.breastfeeding_mode,
        preferenceData.breastfeeding_baby_birth_date,
        preferenceData.breastfeeding_baby_birth_date !== undefined,
        preferenceData.breastfeeding_kcal_override,
        preferenceData.breastfeeding_kcal_override !== undefined,
        preferenceData.front_of_pack_region,
        preferenceData.calorie_burn_dedup_mode,
        preferenceData.running_critical_power_watts ?? null,
        'running_critical_power_watts' in preferenceData,
        preferenceData.cycling_ftp_watts ?? null,
        'cycling_ftp_watts' in preferenceData,
        preferenceData.workout_refuel_percentage,
        preferenceData.use_garmin_step_goal,
        preferenceData.weekly_calorie_budget_enabled,
        preferenceData.weekly_calorie_budget_max_shift_percent,
      ]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteUserPreferences(userId: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'DELETE FROM user_preferences WHERE user_id = $1 RETURNING user_id',
      [userId]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
export async function getUserTimezoneWithClient(
  client: DatabaseClient,
  userId: string
) {
  const { rows } = await client.query<{ timezone: string | null }>(
    'SELECT timezone FROM user_preferences WHERE user_id = $1',
    [userId]
  );
  return rows[0]?.timezone;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getUserPreferences(userId: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'SELECT * FROM user_preferences WHERE user_id = $1',
      [userId]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function bootstrapUserTimezoneIfUnset(userId: any, timezone: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `WITH bootstrapped AS (
         INSERT INTO user_preferences (user_id, timezone)
         VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET
           timezone = EXCLUDED.timezone,
           updated_at = now()
         WHERE user_preferences.timezone IS NULL
         RETURNING *
       )
       SELECT * FROM bootstrapped
       UNION ALL
       SELECT * FROM user_preferences
       WHERE user_id = $1
         AND NOT EXISTS (SELECT 1 FROM bootstrapped)
       LIMIT 1`,
      [userId, timezone]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
/** Creates defaults for new accounts and preserves omitted preference fields on conflict. */
async function upsertUserPreferences(
  preferenceData: UserPreferencesInitializer
) {
  const client = await getClient(preferenceData.user_id); // User-specific operation
  try {
    const result = await client.query(
      `INSERT INTO user_preferences (
       user_id, date_format, time_format, default_weight_unit, default_measurement_unit, default_distance_unit,
       auto_clear_history, logging_level, timezone,
       default_food_data_provider_id, item_display_limit, water_display_unit,
       bmr_algorithm, body_fat_algorithm, include_bmr_in_net_calories,
       language, calorie_goal_adjustment_mode, energy_unit,
       fat_breakdown_algorithm, mineral_calculation_algorithm, vitamin_calculation_algorithm, sugar_calculation_algorithm,
       auto_scale_open_food_facts_imports, exercise_calorie_percentage, activity_level,
       tdee_allow_negative_adjustment, auto_scale_online_imports, default_barcode_provider_id,
       first_day_of_week, barcode_fallback_open_food_facts,
       food_search_all_providers_default,
       show_net_carbs,
       ai_assisted_conversions,
       goal_mode,
       goal_mode_calculation_method,
       goal_mode_custom_percentage,
       goal_mode_weekly_change_kg,
       use_external_bmr,
       add_exercise_water_to_goal,
       active_ai_service_id,
       measurement_decimal_places,
       active_vision_ai_service_id,
       active_voice_ai_service_id,
       voice_input_enabled,
       added_sugar_algorithm,
       calorie_safety_floor_mode,
       calorie_safety_floor_value,
       add_food_water_to_intake,
       standard_drink_grams,
       weekly_alcohol_limit_g,
       caffeine_half_life_hours,
       target_bedtime,
       chart_scale_mode,
       adaptive_activity_separate,
       use_move_ring_active_calories,
       adjust_macros_with_exercise,
       default_temperature_unit,
       default_glucose_unit,
       calorie_cycling_mode,
       calorie_cycling_offsets,
       bac_distribution_formula,
       bac_elimination_rate,
       bac_display_unit,
       weight_trend_smoothing,
       weight_trend_ema_alpha,
       auto_update_macros_with_weigh_in,
       default_food_quantity_mode,
       nutrient_display_mode,
       default_food_share_public,
       default_exercise_share_public,
       variation_suggestions_enabled,
       carb_display_basis,
       default_food_serving_unit,
       exercise_macro_split_mode,
       exercise_macro_split,
       breastfeeding_mode,
       breastfeeding_baby_birth_date,
       breastfeeding_kcal_override,
       front_of_pack_region,
       calorie_burn_dedup_mode,
        running_critical_power_watts,
       cycling_ftp_watts,
       workout_refuel_percentage,
       use_garmin_step_goal,
        weekly_calorie_budget_enabled,
        weekly_calorie_budget_max_shift_percent,
       created_at, updated_at
     ) VALUES (
       $1, COALESCE($2, 'yyyy-MM-dd'), COALESCE($44, 'HH:mm'), COALESCE($3, 'lbs'), COALESCE($4, 'in'), COALESCE($5, 'km'),
       COALESCE($6, 'never'), COALESCE($7, 'INFO'), $8,
       $9, COALESCE($10, 10), COALESCE($11, 'ml'),
       COALESCE($12, 'Mifflin-St Jeor'), COALESCE($13, 'U.S. Navy'), COALESCE($14, false),
       COALESCE($15, 'en'), COALESCE($16, 'dynamic'), COALESCE($17, 'kcal'),
       COALESCE($18, 'AHA Guidelines'), COALESCE($19, 'RDA Standard'), COALESCE($20, 'RDA Standard'), COALESCE($21, 'WHO Guidelines'),
       COALESCE($22, false), COALESCE($23, 100), COALESCE($24, 'not_much'),
       COALESCE($25, false),
       COALESCE($26, true),
       $27,
       COALESCE($29, 0),
       COALESCE($30, true),
       COALESCE($47, false),
       COALESCE($31, false),
       COALESCE($32, true),
       COALESCE($33, 'maintain'),
       COALESCE($34, 'manual'),
       COALESCE($35, 0),
       COALESCE($58::double precision, 0),
       COALESCE($36, false),
       COALESCE($39, false),
       $37,
       COALESCE($40, 0),
       $41,
       $54,
       COALESCE($56, TRUE),
       COALESCE($43, 'WHO_IDEAL'),
       COALESCE($45, 'standard'),
       COALESCE($46, 1200),
       COALESCE($48, false),
       COALESCE($49, 14.00),
       $50,
       COALESCE($51, 5.0),
       -- Both the parameter and the literal are untyped here, so Postgres infers
       -- text and refuses to assign it to a time-typed column. The
       -- UPDATE arms above take their type from the column being assigned, which
       -- is why only this INSERT arm failed.
       COALESCE($52::time without time zone, '22:30'),
       COALESCE($53, 'time'),
       COALESCE($57, FALSE),
       COALESCE($59, FALSE),
       COALESCE($60, FALSE),
       COALESCE($61, 'celsius'),
       COALESCE($62, 'mmol/L'),
       COALESCE($63, 'off'),
       COALESCE($64::smallint[], '{0,0,0,0,0,0,0}'),
       COALESCE($65, 'watson'),
       COALESCE($66, 0.150),
       COALESCE($67, 'permille'),
       COALESCE($68, 'sma'),
       COALESCE($69, 0.25),
       COALESCE($70, FALSE),
       COALESCE($71, 'current'),
       COALESCE($72, 'consumed'),
       COALESCE($73, FALSE),
       COALESCE($74, FALSE),
       COALESCE($75, TRUE),
       COALESCE($76, 'total'),
       COALESCE($77, 'metric'),
       COALESCE($78, 'goal'),
       COALESCE($79::smallint[], '{0,100,0}'),
       COALESCE($80, 'off'),
       $81::date,
       $83::smallint,
       COALESCE($85, 'none'),
       COALESCE($86, 'off'),
        $87::integer,
        $89::integer,
       COALESCE($91, 0),
       COALESCE($92, false),
        COALESCE($93, FALSE),
        COALESCE($94::smallint, 20),
       now(), now()
     )
     ON CONFLICT (user_id) DO UPDATE SET
       date_format = COALESCE(EXCLUDED.date_format, user_preferences.date_format),
       default_weight_unit = COALESCE(EXCLUDED.default_weight_unit, user_preferences.default_weight_unit),
       default_measurement_unit = COALESCE(EXCLUDED.default_measurement_unit, user_preferences.default_measurement_unit),
       default_distance_unit = COALESCE(EXCLUDED.default_distance_unit, user_preferences.default_distance_unit),
       auto_clear_history = COALESCE(EXCLUDED.auto_clear_history, user_preferences.auto_clear_history),
       logging_level = COALESCE(EXCLUDED.logging_level, user_preferences.logging_level),
       timezone = COALESCE(EXCLUDED.timezone, user_preferences.timezone),
       default_food_data_provider_id = COALESCE(EXCLUDED.default_food_data_provider_id, user_preferences.default_food_data_provider_id),
       item_display_limit = COALESCE(EXCLUDED.item_display_limit, user_preferences.item_display_limit),
       water_display_unit = COALESCE(EXCLUDED.water_display_unit, user_preferences.water_display_unit),
       bmr_algorithm = COALESCE(EXCLUDED.bmr_algorithm, user_preferences.bmr_algorithm),
       body_fat_algorithm = COALESCE(EXCLUDED.body_fat_algorithm, user_preferences.body_fat_algorithm),
       include_bmr_in_net_calories = COALESCE(EXCLUDED.include_bmr_in_net_calories, user_preferences.include_bmr_in_net_calories),
       language = COALESCE(EXCLUDED.language, user_preferences.language),
       calorie_goal_adjustment_mode = COALESCE(EXCLUDED.calorie_goal_adjustment_mode, user_preferences.calorie_goal_adjustment_mode),
       energy_unit = COALESCE(EXCLUDED.energy_unit, user_preferences.energy_unit),
       fat_breakdown_algorithm = COALESCE(EXCLUDED.fat_breakdown_algorithm, user_preferences.fat_breakdown_algorithm),
       mineral_calculation_algorithm = COALESCE(EXCLUDED.mineral_calculation_algorithm, user_preferences.mineral_calculation_algorithm),
       vitamin_calculation_algorithm = COALESCE(EXCLUDED.vitamin_calculation_algorithm, user_preferences.vitamin_calculation_algorithm),
       sugar_calculation_algorithm = COALESCE(EXCLUDED.sugar_calculation_algorithm, user_preferences.sugar_calculation_algorithm),
       auto_scale_open_food_facts_imports = COALESCE(EXCLUDED.auto_scale_open_food_facts_imports, user_preferences.auto_scale_open_food_facts_imports),
       exercise_calorie_percentage = COALESCE(EXCLUDED.exercise_calorie_percentage, user_preferences.exercise_calorie_percentage),
       activity_level = COALESCE(EXCLUDED.activity_level, user_preferences.activity_level),
       tdee_allow_negative_adjustment = COALESCE(EXCLUDED.tdee_allow_negative_adjustment, user_preferences.tdee_allow_negative_adjustment),
       auto_scale_online_imports = COALESCE(EXCLUDED.auto_scale_online_imports, user_preferences.auto_scale_online_imports),
       first_day_of_week = COALESCE(EXCLUDED.first_day_of_week, user_preferences.first_day_of_week),
       barcode_fallback_open_food_facts = COALESCE(EXCLUDED.barcode_fallback_open_food_facts, user_preferences.barcode_fallback_open_food_facts),
       show_net_carbs = COALESCE(EXCLUDED.show_net_carbs, user_preferences.show_net_carbs),
       ai_assisted_conversions = COALESCE(EXCLUDED.ai_assisted_conversions, user_preferences.ai_assisted_conversions),
       goal_mode = COALESCE($33, user_preferences.goal_mode),
       goal_mode_calculation_method = COALESCE($34, user_preferences.goal_mode_calculation_method),
       goal_mode_custom_percentage = COALESCE($35, user_preferences.goal_mode_custom_percentage),
       goal_mode_weekly_change_kg = COALESCE($58, user_preferences.goal_mode_weekly_change_kg),
       use_external_bmr = COALESCE(EXCLUDED.use_external_bmr, user_preferences.use_external_bmr),
       add_exercise_water_to_goal = COALESCE(EXCLUDED.add_exercise_water_to_goal, user_preferences.add_exercise_water_to_goal),
       default_barcode_provider_id = CASE WHEN $28 THEN EXCLUDED.default_barcode_provider_id ELSE user_preferences.default_barcode_provider_id END,
       active_ai_service_id = CASE WHEN $38 THEN EXCLUDED.active_ai_service_id ELSE user_preferences.active_ai_service_id END,
       active_vision_ai_service_id = CASE WHEN $42 THEN EXCLUDED.active_vision_ai_service_id ELSE user_preferences.active_vision_ai_service_id END,
       active_voice_ai_service_id = CASE WHEN $55 THEN EXCLUDED.active_voice_ai_service_id ELSE user_preferences.active_voice_ai_service_id END,
       voice_input_enabled = COALESCE($56, user_preferences.voice_input_enabled),
       adaptive_activity_separate = COALESCE($57, user_preferences.adaptive_activity_separate),
       use_move_ring_active_calories = COALESCE($59, user_preferences.use_move_ring_active_calories),
       adjust_macros_with_exercise = COALESCE($60, user_preferences.adjust_macros_with_exercise),
       -- Read $61 directly rather than EXCLUDED, for the same reason as $47.
       default_temperature_unit = COALESCE($61, user_preferences.default_temperature_unit),
       default_glucose_unit = COALESCE($62, user_preferences.default_glucose_unit),
       calorie_cycling_mode = COALESCE($63, user_preferences.calorie_cycling_mode),
       calorie_cycling_offsets = COALESCE($64::smallint[], user_preferences.calorie_cycling_offsets),
       -- Read $65-$67 directly rather than EXCLUDED, for the same reason as $47.
       bac_distribution_formula = COALESCE($65, user_preferences.bac_distribution_formula),
       bac_elimination_rate = COALESCE($66, user_preferences.bac_elimination_rate),
       bac_display_unit = COALESCE($67, user_preferences.bac_display_unit),
       weight_trend_smoothing = COALESCE($68, user_preferences.weight_trend_smoothing),
       weight_trend_ema_alpha = COALESCE($69, user_preferences.weight_trend_ema_alpha),
       measurement_decimal_places = COALESCE(EXCLUDED.measurement_decimal_places, user_preferences.measurement_decimal_places),
       added_sugar_algorithm = COALESCE(EXCLUDED.added_sugar_algorithm, user_preferences.added_sugar_algorithm),
       calorie_safety_floor_mode = COALESCE($45, user_preferences.calorie_safety_floor_mode),
       calorie_safety_floor_value = COALESCE($46, user_preferences.calorie_safety_floor_value),
       -- Read $47 directly rather than EXCLUDED: the VALUES clause defaults it to
       -- false for a fresh insert, so EXCLUDED is never NULL and an upsert that
       -- omits the field would clobber a stored true back to false. Same shape
       -- as time_format below.
       food_search_all_providers_default = COALESCE($47, user_preferences.food_search_all_providers_default),
       add_food_water_to_intake = COALESCE($48, user_preferences.add_food_water_to_intake),
       standard_drink_grams = COALESCE($49, user_preferences.standard_drink_grams),
       weekly_alcohol_limit_g = COALESCE(EXCLUDED.weekly_alcohol_limit_g, user_preferences.weekly_alcohol_limit_g),
       caffeine_half_life_hours = COALESCE($51, user_preferences.caffeine_half_life_hours),
       target_bedtime = COALESCE($52, user_preferences.target_bedtime),
       time_format = COALESCE($44, user_preferences.time_format),
       -- Read $53 directly rather than EXCLUDED, for the same reason as $47.
       chart_scale_mode = COALESCE($53, user_preferences.chart_scale_mode),
       auto_update_macros_with_weigh_in = COALESCE($70, user_preferences.auto_update_macros_with_weigh_in),
       default_food_quantity_mode = COALESCE($71, user_preferences.default_food_quantity_mode),
       nutrient_display_mode = COALESCE($72, user_preferences.nutrient_display_mode),
       default_food_share_public = COALESCE($73, user_preferences.default_food_share_public),
       default_exercise_share_public = COALESCE($74, user_preferences.default_exercise_share_public),
       -- Read $75 directly rather than EXCLUDED, for the same reason as $53.
       variation_suggestions_enabled = COALESCE($75, user_preferences.variation_suggestions_enabled),
       carb_display_basis = COALESCE($76, user_preferences.carb_display_basis),
       default_food_serving_unit = COALESCE($77, user_preferences.default_food_serving_unit),
       exercise_macro_split_mode = COALESCE($78, user_preferences.exercise_macro_split_mode),
       exercise_macro_split = COALESCE($79::smallint[], user_preferences.exercise_macro_split),
       breastfeeding_mode = COALESCE($80, user_preferences.breastfeeding_mode),
       breastfeeding_baby_birth_date = CASE WHEN $82 THEN EXCLUDED.breastfeeding_baby_birth_date ELSE user_preferences.breastfeeding_baby_birth_date END,
       breastfeeding_kcal_override = CASE WHEN $84 THEN EXCLUDED.breastfeeding_kcal_override ELSE user_preferences.breastfeeding_kcal_override END,
       front_of_pack_region = COALESCE($85, user_preferences.front_of_pack_region),
       calorie_burn_dedup_mode = COALESCE($86, user_preferences.calorie_burn_dedup_mode),
        running_critical_power_watts = CASE WHEN $88 THEN $87::integer ELSE user_preferences.running_critical_power_watts END,
        cycling_ftp_watts = CASE WHEN $90 THEN $89::integer ELSE user_preferences.cycling_ftp_watts END,
       workout_refuel_percentage = COALESCE($91, user_preferences.workout_refuel_percentage),
       use_garmin_step_goal = COALESCE($92, user_preferences.use_garmin_step_goal),
        weekly_calorie_budget_enabled = COALESCE($93, user_preferences.weekly_calorie_budget_enabled),
        weekly_calorie_budget_max_shift_percent = COALESCE($94, user_preferences.weekly_calorie_budget_max_shift_percent),
       updated_at = now()
     RETURNING *`,
      [
        preferenceData.user_id,
        preferenceData.date_format,
        preferenceData.default_weight_unit,
        preferenceData.default_measurement_unit,
        preferenceData.default_distance_unit,
        preferenceData.auto_clear_history,
        preferenceData.logging_level,
        preferenceData.timezone,
        preferenceData.default_food_data_provider_id,
        preferenceData.item_display_limit,
        preferenceData.water_display_unit,
        preferenceData.bmr_algorithm,
        preferenceData.body_fat_algorithm,
        preferenceData.include_bmr_in_net_calories,
        preferenceData.language,
        preferenceData.calorie_goal_adjustment_mode,
        preferenceData.energy_unit,
        preferenceData.fat_breakdown_algorithm,
        preferenceData.mineral_calculation_algorithm,
        preferenceData.vitamin_calculation_algorithm,
        preferenceData.sugar_calculation_algorithm,
        preferenceData.auto_scale_open_food_facts_imports,
        preferenceData.exercise_calorie_percentage,
        preferenceData.activity_level,
        preferenceData.tdee_allow_negative_adjustment,
        preferenceData.auto_scale_online_imports,
        preferenceData.default_barcode_provider_id,
        'default_barcode_provider_id' in preferenceData,
        preferenceData.first_day_of_week,
        preferenceData.barcode_fallback_open_food_facts,
        preferenceData.show_net_carbs,
        preferenceData.ai_assisted_conversions,
        preferenceData.goal_mode,
        preferenceData.goal_mode_calculation_method,
        preferenceData.goal_mode_custom_percentage,
        preferenceData.use_external_bmr,
        preferenceData.active_ai_service_id,
        'active_ai_service_id' in preferenceData,
        preferenceData.add_exercise_water_to_goal,
        preferenceData.measurement_decimal_places,
        preferenceData.active_vision_ai_service_id,
        'active_vision_ai_service_id' in preferenceData,
        preferenceData.added_sugar_algorithm,
        preferenceData.time_format,
        preferenceData.calorie_safety_floor_mode,
        preferenceData.calorie_safety_floor_value,
        preferenceData.food_search_all_providers_default,
        preferenceData.add_food_water_to_intake,
        preferenceData.standard_drink_grams,
        preferenceData.weekly_alcohol_limit_g,
        preferenceData.caffeine_half_life_hours,
        preferenceData.target_bedtime,
        preferenceData.chart_scale_mode,
        preferenceData.active_voice_ai_service_id,
        'active_voice_ai_service_id' in preferenceData,
        preferenceData.voice_input_enabled,
        preferenceData.adaptive_activity_separate,
        preferenceData.goal_mode_weekly_change_kg,
        preferenceData.use_move_ring_active_calories,
        preferenceData.adjust_macros_with_exercise,
        preferenceData.default_temperature_unit,
        preferenceData.default_glucose_unit,
        preferenceData.calorie_cycling_mode,
        preferenceData.calorie_cycling_offsets,
        preferenceData.bac_distribution_formula,
        preferenceData.bac_elimination_rate,
        preferenceData.bac_display_unit,
        preferenceData.weight_trend_smoothing,
        preferenceData.weight_trend_ema_alpha,
        preferenceData.auto_update_macros_with_weigh_in,
        preferenceData.default_food_quantity_mode,
        preferenceData.nutrient_display_mode,
        preferenceData.default_food_share_public,
        preferenceData.default_exercise_share_public,
        preferenceData.variation_suggestions_enabled,
        preferenceData.carb_display_basis,
        preferenceData.default_food_serving_unit,
        preferenceData.exercise_macro_split_mode,
        preferenceData.exercise_macro_split,
        preferenceData.breastfeeding_mode,
        preferenceData.breastfeeding_baby_birth_date,
        preferenceData.breastfeeding_baby_birth_date !== undefined,
        preferenceData.breastfeeding_kcal_override,
        preferenceData.breastfeeding_kcal_override !== undefined,
        preferenceData.front_of_pack_region,
        preferenceData.calorie_burn_dedup_mode,
        preferenceData.running_critical_power_watts ?? null,
        'running_critical_power_watts' in preferenceData,
        preferenceData.cycling_ftp_watts ?? null,
        'cycling_ftp_watts' in preferenceData,
        preferenceData.workout_refuel_percentage,
        preferenceData.use_garmin_step_goal,
        preferenceData.weekly_calorie_budget_enabled,
        preferenceData.weekly_calorie_budget_max_shift_percent,
      ]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
export type FeatureChoicesMergeResult =
  | { status: 'ok'; choices: FeatureChoices }
  | { status: 'tooMany' }
  | { status: 'noRow' };

/**
 * Merges a feature-switch patch into `feature_choices` in one statement, per
 * platform: keys set to null are removed (back to their default), the others
 * are set, and keys not in the patch are kept, so two devices changing
 * different features, or different platforms, never overwrite each other. A
 * platform left with more than MAX_FEATURE_CHOICES keys is refused, not just a
 * patch that size, so repeated patches cannot grow the stored object without
 * limit.
 */
async function mergeFeatureChoices(
  userId: string,
  patch: FeatureChoicesPatch,
  /** A caller's own transaction; it keeps and releases this connection. */
  held?: DatabaseClient
): Promise<FeatureChoicesMergeResult> {
  const client = held ?? (await getClient(userId));
  try {
    const result = await client.query(
      // Both sides are worked out from the row being updated, not a separate
      // read, so a concurrent change that commits first is merged into, never
      // overwritten.
      `UPDATE user_preferences
          SET feature_choices = jsonb_build_object(
                'web',
                jsonb_strip_nulls(
                  COALESCE(feature_choices -> 'web', '{}'::jsonb) || $2::jsonb
                ),
                'mobile',
                jsonb_strip_nulls(
                  COALESCE(feature_choices -> 'mobile', '{}'::jsonb) || $3::jsonb
                )
              ),
              updated_at = now()
        WHERE user_id = $1
          AND (SELECT count(*)
                 FROM jsonb_object_keys(jsonb_strip_nulls(
                   COALESCE(feature_choices -> 'web', '{}'::jsonb) || $2::jsonb
                 ))) <= $4
          AND (SELECT count(*)
                 FROM jsonb_object_keys(jsonb_strip_nulls(
                   COALESCE(feature_choices -> 'mobile', '{}'::jsonb) || $3::jsonb
                 ))) <= $4
        RETURNING feature_choices`,
      [
        userId,
        JSON.stringify(patch.web ?? {}),
        JSON.stringify(patch.mobile ?? {}),
        MAX_FEATURE_CHOICES,
      ]
    );
    const row = result.rows[0] as
      { feature_choices: FeatureChoices } | undefined;
    if (row) {
      return { status: 'ok', choices: row.feature_choices };
    }
    const existing = await client.query(
      'SELECT 1 FROM user_preferences WHERE user_id = $1',
      [userId]
    );
    return existing.rowCount ? { status: 'tooMany' } : { status: 'noRow' };
  } finally {
    if (!held) (client as PoolClient).release();
  }
}

/**
 * The person's stored feature choices, per platform, or null when they have
 * no preferences row. `actorUserId` is who is asking, so row-level security
 * lets someone acting for the person read them.
 */
async function getFeatureChoices(
  userId: string,
  actorUserId: string
): Promise<FeatureChoices | null> {
  const client = await getClient(userId, actorUserId);
  try {
    const result = await client.query(
      'SELECT feature_choices FROM user_preferences WHERE user_id = $1',
      [userId]
    );
    const row = result.rows[0] as
      { feature_choices: FeatureChoices } | undefined;
    return row ? row.feature_choices : null;
  } finally {
    client.release();
  }
}

export { updateUserPreferences };
export { deleteUserPreferences };
export { getUserPreferences };
export { bootstrapUserTimezoneIfUnset };
export { upsertUserPreferences };
export { getOpenFoodFactsContributionPreferences };
export { setOpenFoodFactsContributionPreferences };
export { mergeFeatureChoices };
export { getFeatureChoices };
export default {
  updateUserPreferences,
  deleteUserPreferences,
  getUserPreferences,
  bootstrapUserTimezoneIfUnset,
  upsertUserPreferences,
  getOpenFoodFactsContributionPreferences,
  setOpenFoodFactsContributionPreferences,
  mergeFeatureChoices,
  getFeatureChoices,
};
