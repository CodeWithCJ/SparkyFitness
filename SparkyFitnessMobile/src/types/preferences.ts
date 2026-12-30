import type {
  BreastfeedingMode,
  CalorieCyclingMode,
  CalorieSafetyFloorMode,
  ExerciseMacroSplitMode,
  FoodQuantityMode,
  GoalMode,
  GoalModeCalculationMethod,
  NutrientDisplayMode,
  TemperatureUnit,
  GlucoseUnit,
  FrontOfPackRegion,
  WeightTrendMethod,
} from '@workspace/shared';

export interface UserPreferences {
  bmr_algorithm?: string;
  body_fat_algorithm?: string;
  fat_breakdown_algorithm?: string;
  mineral_calculation_algorithm?: string;
  vitamin_calculation_algorithm?: string;
  sugar_calculation_algorithm?: string;
  default_food_data_provider_id?: string;
  default_barcode_provider_id?: string;
  /** When on, food search defaults to the aggregated "All Providers" mode. Held
   *  separately from default_food_data_provider_id, a uuid column that cannot
   *  store the sentinel, so the single-provider choice survives turning it off. */
  food_search_all_providers_default?: boolean;

  default_weight_unit?: 'kg' | 'lbs' | 'st_lbs';
  default_distance_unit?: 'km' | 'miles';
  /** Unit temperatures are shown in; stored temperatures stay in °C. Absent
   *  from servers older than the setting. */
  default_glucose_unit?: GlucoseUnit;
  /** Regional front-of-pack warning style shown on foods; 'none' hides them. */
  front_of_pack_region?: FrontOfPackRegion;
  /** Regional label, off unless the user turns it on. */
  default_temperature_unit?: TemperatureUnit;
  /** The runner's own critical power in watts (50 to 600); null or absent
   *  means power zones are estimated from the run. */
  running_critical_power_watts?: number | null;
  cycling_ftp_watts?: number | null;
  /** How the weight trend on charts is smoothed. Display only; absent from servers older
   *  than the setting, which read as the long-standing 7-day average. */
  weight_trend_smoothing?: WeightTrendMethod;
  /** Share of each new day blended into the exponential trend, 0.05 to 0.5. */
  weight_trend_ema_alpha?: number;
  /** Where the quantity starts when a food is opened to log (#3929). Absent from servers
   *  older than the setting, which read as the long-standing `current`. */
  default_food_quantity_mode?: FoodQuantityMode;
  /** How a day's nutrient totals show against their goals (#2792). Stored and kept for the
   *  web; the app does not use it yet. */
  nutrient_display_mode?: NutrientDisplayMode;
  /** Whether a new food (#2435) or exercise starts shared with everyone. Absent reads as off. */
  default_food_share_public?: boolean;
  default_exercise_share_public?: boolean;
  default_measurement_unit?: 'cm' | 'inches' | 'ft_in';
  date_format?:
    | 'MM/DD/YYYY'
    | 'DD/MM/YYYY'
    | 'DD.MM.YYYY'
    | 'YYYY-MM-DD'
    | 'dd.MM.yyyy'
    | string;
  energy_unit?: 'kcal' | 'kJ';
  water_display_unit?: 'ml' | 'oz' | 'liter';
  /** Raises the daily water goal by estimated sweat loss from logged exercise. */
  add_exercise_water_to_goal?: boolean;
  /** Folds a logged food's water content into the daily water total. */
  add_food_water_to_intake?: boolean;

  include_bmr_in_net_calories?: boolean;
  /** When on, override the formula BMR with the synced Apple Health Resting Energy /
   *  Health Connect BasalMetabolicRate value for the day (mobile-only toggle). */
  use_external_bmr?: boolean;
  /** iPhone sync reads daily active calories from the Move ring instead of the
   *  Apple Health Active Energy total (mobile-only toggle). */
  use_move_ring_active_calories?: boolean;
  show_net_carbs?: boolean;
  carb_display_basis?: 'total' | 'excluding_fiber';
  default_food_serving_unit?: 'metric' | 'imperial';
  calorie_goal_adjustment_mode?: string;
  goal_mode?: GoalMode;
  goal_mode_calculation_method?: GoalModeCalculationMethod;
  adaptive_activity_separate?: boolean;
  adjust_macros_with_exercise?: boolean;
  auto_update_macros_with_weigh_in?: boolean;
  /** How exercise calories are split across the macros (#1955). */
  exercise_macro_split_mode?: ExerciseMacroSplitMode;
  /** Protein, carbs and fat percentages of the custom split. */
  exercise_macro_split?: number[];
  /** Percentage of logged workouts added to an adaptive goal; 0 is off. */
  workout_refuel_percentage?: number;
  /** Garmin's step goal for each day replaces the fixed one. */
  use_garmin_step_goal?: boolean;
  /** Extra calories while breastfeeding (#1929). */
  breastfeeding_mode?: BreastfeedingMode;
  breastfeeding_baby_birth_date?: string | null;
  breastfeeding_kcal_override?: number | null;
  /** Calorie cycling (#2327): off, training vs rest, or a custom weekday pattern. */
  calorie_cycling_mode?: CalorieCyclingMode;
  /** One whole percentage per weekday, index 0 = Sunday, -40 to 40. */
  calorie_cycling_offsets?: number[];
  /** Weekly calorie budget: carry earlier over- or under-eating over the days left. */
  weekly_calorie_budget_enabled?: boolean;
  /** Largest daily change, whole % of the day's target (5 to 50). */
  weekly_calorie_budget_max_shift_percent?: number;
  goal_mode_custom_percentage?: number;
  /** Signed kilograms per week: negative for loss, positive for gain. */
  goal_mode_weekly_change_kg?: number;
  auto_scale_open_food_facts_imports?: boolean;
  auto_scale_online_imports?: boolean;
  barcode_fallback_open_food_facts?: boolean;
  exercise_calorie_percentage?: number;
  activity_level?: string;
  tdee_allow_negative_adjustment?: boolean;
  calorie_safety_floor_mode?: CalorieSafetyFloorMode;
  calorie_safety_floor_value?: number;
  auto_clear_history?: string;
  logging_level?: string;
  timezone?: string | null;
  /** Clock display preference: 'HH:mm' (24-hour), 'h:mm A'/'h:mm a' (12-hour). */
  time_format?: 'HH:mm' | 'h:mm A' | 'h:mm a';
  /** `HH:MM` or `HH:MM:SS`; the database fills in 22:30. */
  target_bedtime?: string;
  item_display_limit?: number;
  language?: string;
  first_day_of_week?: number;
  /** AI-Assisted Unit Conversions toggle (server default: true). Gates the AI
   *  estimate path inside the unit selector sheet for cross-category swaps. */
  ai_assisted_conversions?: boolean;
  /** The AI service chat and the other AI features use; null lets the server
   *  pick an enabled personal service, then an enabled shared one. */
  active_ai_service_id?: string | null;
  /** A different service for photos and labels; null uses the active one. */
  active_vision_ai_service_id?: string | null;
  /** NULL uses free platform dictation; an ID selects a server-side audio model. */
  active_voice_ai_service_id?: string | null;
  voice_input_enabled?: boolean;
}
