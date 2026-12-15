import preferenceRepository, {
  type FeatureChoicesMergeResult,
} from '../models/preferenceRepository.js';
import { log } from '../config/logging.js';
import {
  isValidTimeZone,
  SUPPORTED_TIME_FORMATS,
  MAX_GOAL_MODE_PERCENTAGE,
  MAX_GOAL_MODE_WEEKLY_CHANGE_KG,
  CALORIE_SAFETY_FLOOR_MODES,
  MIN_CALORIE_SAFETY_FLOOR,
  MAX_CALORIE_SAFETY_FLOOR,
  DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR,
  CHART_SCALE_MODES,
  FRONT_OF_PACK_REGIONS,
  TEMPERATURE_UNITS,
  WEIGHT_PREFERENCE_UNITS,
  workoutWeightUnit,
  DEFAULT_GLUCOSE_UNIT,
  isGlucoseUnit,
  DEFAULT_TEMPERATURE_UNIT,
  DEFAULT_CHART_SCALE_MODE,
  CALORIE_CYCLING_DEFAULT_OFFSETS,
  BAC_DISPLAY_UNITS,
  BAC_DISTRIBUTION_FORMULAS,
  BAC_ELIMINATION_RATE_RANGE,
  DEFAULT_FOOD_QUANTITY_MODE,
  DEFAULT_NUTRIENT_DISPLAY_MODE,
  DEFAULT_WEIGHT_TREND_EMA_ALPHA,
  DEFAULT_WEIGHT_TREND_METHOD,
  MAX_WEIGHT_TREND_EMA_ALPHA,
  MIN_WEIGHT_TREND_EMA_ALPHA,
  WEIGHT_TREND_METHODS,
  type FeatureChoices,
  type FeatureChoicesPatch,
  type UserPreferencesMutator,
  userPreferencesMutatorSchema,
} from '@workspace/shared';

/** The subset of preference fields `validateGoalMode` inspects. */
type GoalModePreferenceInput = Partial<
  Pick<
    UserPreferencesMutator,
    | 'goal_mode'
    | 'goal_mode_calculation_method'
    | 'goal_mode_custom_percentage'
    | 'goal_mode_weekly_change_kg'
  >
>;
type CalorieSafetyFloorPreferenceInput = Partial<
  Pick<
    UserPreferencesMutator,
    'calorie_safety_floor_mode' | 'calorie_safety_floor_value'
  >
>;
type EnumPreferenceInput = Partial<
  Pick<UserPreferencesMutator, 'chart_scale_mode' | 'front_of_pack_region'>
>;

function validateActivityPreferences(
  preferences: UserPreferencesMutator
): void {
  if (
    !userPreferencesMutatorSchema.shape.adjust_macros_with_exercise.safeParse(
      preferences.adjust_macros_with_exercise
    ).success
  ) {
    throw Object.assign(
      new Error('adjust_macros_with_exercise must be a boolean.'),
      { status: 400 }
    );
  }
  if (
    !userPreferencesMutatorSchema.shape.auto_update_macros_with_weigh_in.safeParse(
      preferences.auto_update_macros_with_weigh_in
    ).success
  ) {
    throw Object.assign(
      new Error('auto_update_macros_with_weigh_in must be a boolean.'),
      { status: 400 }
    );
  }
  if (
    !userPreferencesMutatorSchema.shape.adaptive_activity_separate.safeParse(
      preferences.adaptive_activity_separate
    ).success
  ) {
    throw Object.assign(
      new Error('adaptive_activity_separate must be a boolean.'),
      {
        status: 400,
      }
    );
  }
}
/** Calorie cycling (#2327): a known mode and 7 whole weekday percentages within range. */
function validateCalorieCycling(
  preferences: Pick<
    UserPreferencesMutator,
    'calorie_cycling_mode' | 'calorie_cycling_offsets'
  >
): void {
  if (
    preferences.calorie_cycling_mode !== undefined &&
    !userPreferencesMutatorSchema.shape.calorie_cycling_mode.safeParse(
      preferences.calorie_cycling_mode
    ).success
  ) {
    throw Object.assign(
      new Error(
        `Invalid calorie_cycling_mode: '${String(preferences.calorie_cycling_mode)}'`
      ),
      { status: 400 }
    );
  }
  if (
    preferences.calorie_cycling_offsets !== undefined &&
    !userPreferencesMutatorSchema.shape.calorie_cycling_offsets.safeParse(
      preferences.calorie_cycling_offsets
    ).success
  ) {
    throw Object.assign(
      new Error(
        'calorie_cycling_offsets must be 7 whole percentages between -40 and 40.'
      ),
      { status: 400 }
    );
  }
}
/** Estimated blood alcohol settings: a known formula and unit, and a rate within range. */
function validateBloodAlcoholPreferences(
  preferences: Pick<
    UserPreferencesMutator,
    'bac_distribution_formula' | 'bac_elimination_rate' | 'bac_display_unit'
  >
): void {
  const { shape } = userPreferencesMutatorSchema;
  if (
    !shape.bac_distribution_formula.safeParse(
      preferences.bac_distribution_formula
    ).success
  ) {
    throw Object.assign(
      new Error(
        `Invalid bac_distribution_formula: '${String(preferences.bac_distribution_formula)}'. Must be one of: ${BAC_DISTRIBUTION_FORMULAS.join(', ')}.`
      ),
      { status: 400 }
    );
  }
  if (
    !shape.bac_elimination_rate.safeParse(preferences.bac_elimination_rate)
      .success
  ) {
    throw Object.assign(
      new Error(
        `bac_elimination_rate must be a number between ${BAC_ELIMINATION_RATE_RANGE.min} and ${BAC_ELIMINATION_RATE_RANGE.max}.`
      ),
      { status: 400 }
    );
  }
  if (!shape.bac_display_unit.safeParse(preferences.bac_display_unit).success) {
    throw Object.assign(
      new Error(
        `Invalid bac_display_unit: '${String(preferences.bac_display_unit)}'. Must be one of: ${BAC_DISPLAY_UNITS.join(', ')}.`
      ),
      { status: 400 }
    );
  }
}
/** Food logging and display choices (#3929, #2792, #2435): known values only. */
function validateFoodLoggingPreferences(
  preferences: Pick<
    UserPreferencesMutator,
    | 'default_food_quantity_mode'
    | 'nutrient_display_mode'
    | 'default_food_share_public'
    | 'default_exercise_share_public'
  >
): void {
  const { shape } = userPreferencesMutatorSchema;
  for (const key of [
    'default_food_quantity_mode',
    'nutrient_display_mode',
    'default_food_share_public',
    'default_exercise_share_public',
  ] as const) {
    const value = preferences[key];
    if (value !== undefined && !shape[key].safeParse(value).success) {
      throw Object.assign(new Error(`Invalid ${key}: '${String(value)}'.`), {
        status: 400,
      });
    }
  }
}
/** Weight trend smoothing: a known method and an alpha inside the supported range. */
function validateWeightTrendPreferences(
  preferences: Pick<
    UserPreferencesMutator,
    'weight_trend_smoothing' | 'weight_trend_ema_alpha'
  >
): void {
  const { shape } = userPreferencesMutatorSchema;
  if (
    !shape.weight_trend_smoothing.safeParse(preferences.weight_trend_smoothing)
      .success
  ) {
    throw Object.assign(
      new Error(
        `Invalid weight_trend_smoothing: '${String(preferences.weight_trend_smoothing)}'. Must be one of: ${WEIGHT_TREND_METHODS.join(', ')}.`
      ),
      { status: 400 }
    );
  }
  if (
    !shape.weight_trend_ema_alpha.safeParse(preferences.weight_trend_ema_alpha)
      .success
  ) {
    throw Object.assign(
      new Error(
        `weight_trend_ema_alpha must be a number between ${MIN_WEIGHT_TREND_EMA_ALPHA} and ${MAX_WEIGHT_TREND_EMA_ALPHA}.`
      ),
      { status: 400 }
    );
  }
}
async function validateTimezone(
  preferenceData: Pick<UserPreferencesMutator, 'timezone'>
) {
  if (
    preferenceData.timezone !== undefined &&
    preferenceData.timezone !== null &&
    !isValidTimeZone(preferenceData.timezone)
  ) {
    throw Object.assign(
      new Error(`Invalid timezone: '${preferenceData.timezone}'`),
      { status: 400 }
    );
  }
}
type TimeFormatPayload = { time_format?: string };
async function validateTimeFormat(preferenceData: TimeFormatPayload) {
  if (
    preferenceData.time_format !== undefined &&
    !(SUPPORTED_TIME_FORMATS as readonly string[]).includes(
      preferenceData.time_format
    )
  ) {
    throw Object.assign(
      new Error(
        `Invalid time_format: '${preferenceData.time_format}'. Must be one of: ${SUPPORTED_TIME_FORMATS.join(', ')}`
      ),
      { status: 400 }
    );
  }
}
async function validateGoalMode(preferenceData: GoalModePreferenceInput) {
  if (preferenceData.goal_mode !== undefined) {
    const validGoalModes = [
      'maintain',
      'recomp',
      'cut',
      'high_cut',
      'lean_bulk',
      'bulk',
      'manual',
      'weekly',
    ];
    if (!validGoalModes.includes(preferenceData.goal_mode)) {
      throw Object.assign(
        new Error(`Invalid goal_mode: '${preferenceData.goal_mode}'`),
        { status: 400 }
      );
    }
  }
  if (preferenceData.goal_mode_calculation_method !== undefined) {
    const validMethods = ['adaptive', 'manual'];
    if (!validMethods.includes(preferenceData.goal_mode_calculation_method)) {
      throw Object.assign(
        new Error(
          `Invalid goal_mode_calculation_method: '${preferenceData.goal_mode_calculation_method}'`
        ),
        { status: 400 }
      );
    }
  }
  if (preferenceData.goal_mode_custom_percentage !== undefined) {
    const pct = Number(preferenceData.goal_mode_custom_percentage);
    // Stored convention: positive expresses a surplus (weight gain), negative a
    // deficit. Migration 20260816173934 flipped existing rows to match.
    if (
      isNaN(pct) ||
      !Number.isInteger(pct) ||
      pct < -MAX_GOAL_MODE_PERCENTAGE ||
      pct > MAX_GOAL_MODE_PERCENTAGE
    ) {
      throw Object.assign(
        new Error(
          `Invalid goal_mode_custom_percentage: '${preferenceData.goal_mode_custom_percentage}'. Must be an integer between -${MAX_GOAL_MODE_PERCENTAGE} and ${MAX_GOAL_MODE_PERCENTAGE}.`
        ),
        { status: 400 }
      );
    }
  }
  if (preferenceData.goal_mode_weekly_change_kg !== undefined) {
    const rate = preferenceData.goal_mode_weekly_change_kg;
    if (
      typeof rate !== 'number' ||
      !Number.isFinite(rate) ||
      Math.abs(rate) > MAX_GOAL_MODE_WEEKLY_CHANGE_KG ||
      Math.round(rate * 1000) / 1000 !== rate
    ) {
      throw Object.assign(
        new Error(
          `Invalid goal_mode_weekly_change_kg: '${rate}'. Must be a number between -${MAX_GOAL_MODE_WEEKLY_CHANGE_KG} and ${MAX_GOAL_MODE_WEEKLY_CHANGE_KG}, with at most three decimal places.`
        ),
        { status: 400 }
      );
    }
  }
}
async function validateCalorieSafetyFloor(
  preferenceData: CalorieSafetyFloorPreferenceInput
) {
  if (
    preferenceData.calorie_safety_floor_mode !== undefined &&
    !(CALORIE_SAFETY_FLOOR_MODES as readonly string[]).includes(
      preferenceData.calorie_safety_floor_mode
    )
  ) {
    throw Object.assign(
      new Error(
        `Invalid calorie_safety_floor_mode: '${preferenceData.calorie_safety_floor_mode}'. Must be one of: ${CALORIE_SAFETY_FLOOR_MODES.join(', ')}.`
      ),
      { status: 400 }
    );
  }
  if (preferenceData.calorie_safety_floor_value !== undefined) {
    const value = preferenceData.calorie_safety_floor_value;
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < MIN_CALORIE_SAFETY_FLOOR ||
      value > MAX_CALORIE_SAFETY_FLOOR
    ) {
      throw Object.assign(
        new Error(
          `Invalid calorie_safety_floor_value: '${preferenceData.calorie_safety_floor_value}'. Must be an integer between ${MIN_CALORIE_SAFETY_FLOOR} and ${MAX_CALORIE_SAFETY_FLOOR}.`
        ),
        { status: 400 }
      );
    }
  }
}
const ENUM_PREFERENCES: Record<keyof EnumPreferenceInput, readonly string[]> = {
  chart_scale_mode: CHART_SCALE_MODES,
  front_of_pack_region: FRONT_OF_PACK_REGIONS,
};
async function validateEnumPreferences(preferenceData: EnumPreferenceInput) {
  for (const [field, allowed] of Object.entries(ENUM_PREFERENCES)) {
    const value = preferenceData[field as keyof EnumPreferenceInput];
    if (value !== undefined && !allowed.includes(value)) {
      throw Object.assign(
        new Error(
          `Invalid ${field}: ${typeof value === 'string' ? `'${value}'` : typeof value}. Must be one of: ${allowed.join(', ')}.`
        ),
        { status: 400 }
      );
    }
  }
}
function assertValidTemperatureUnit(
  preferenceData: Pick<UserPreferencesMutator, 'default_temperature_unit'>
) {
  if (
    preferenceData.default_temperature_unit !== undefined &&
    !(TEMPERATURE_UNITS as readonly string[]).includes(
      preferenceData.default_temperature_unit
    )
  ) {
    throw Object.assign(
      new Error(
        `Invalid default_temperature_unit: '${preferenceData.default_temperature_unit}'. Must be one of: ${TEMPERATURE_UNITS.join(', ')}.`
      ),
      { status: 400 }
    );
  }
}
/**
 * Weight unit (#4069): store only kg, lbs or st_lbs. A non-string is refused; an
 * unknown string (such as `lb`) is saved as the unit every app already shows it
 * as, so a client that sends back an older stored value still saves.
 */
function normalizeWeightUnitPreference(
  preferenceData: Pick<UserPreferencesMutator, 'default_weight_unit'>
) {
  const unit: unknown = preferenceData.default_weight_unit;
  if (unit === undefined) return;
  if (typeof unit !== 'string') {
    // A fixed message: converting an arbitrary value to text can itself throw.
    throw Object.assign(
      new Error(
        `default_weight_unit must be one of: ${WEIGHT_PREFERENCE_UNITS.join(', ')}.`
      ),
      { status: 400 }
    );
  }
  if (!(WEIGHT_PREFERENCE_UNITS as readonly string[]).includes(unit)) {
    preferenceData.default_weight_unit = workoutWeightUnit(unit);
  }
}
/** Rejects unsupported display units before persistence, while allowing omitted partial updates. */
function assertValidGlucoseUnit(
  preferenceData: Pick<UserPreferencesMutator, 'default_glucose_unit'>
) {
  if (
    preferenceData.default_glucose_unit !== undefined &&
    !isGlucoseUnit(preferenceData.default_glucose_unit)
  ) {
    throw Object.assign(
      new Error('Invalid default_glucose_unit. Must be mmol/L or mg/dL.'),
      { status: 400 }
    );
  }
}
function getDefaultPreferences() {
  return {
    voice_input_enabled: true,
    active_voice_ai_service_id: null,
    calorie_goal_adjustment_mode: 'dynamic',
    adaptive_activity_separate: false,
    adjust_macros_with_exercise: false,
    auto_update_macros_with_weigh_in: false,
    show_net_carbs: false,
    carb_display_basis: 'total',
    default_food_serving_unit: 'metric',
    use_move_ring_active_calories: false,
    timezone: null,
    time_format: 'h:mm A',
    calorie_safety_floor_mode: 'standard',
    calorie_safety_floor_value: DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR,
    chart_scale_mode: DEFAULT_CHART_SCALE_MODE,
    front_of_pack_region: 'none',
    default_temperature_unit: DEFAULT_TEMPERATURE_UNIT,
    default_glucose_unit: DEFAULT_GLUCOSE_UNIT,
    goal_mode_weekly_change_kg: 0,
    calorie_cycling_mode: 'off',
    calorie_cycling_offsets: [...CALORIE_CYCLING_DEFAULT_OFFSETS],
    weight_trend_smoothing: DEFAULT_WEIGHT_TREND_METHOD,
    weight_trend_ema_alpha: DEFAULT_WEIGHT_TREND_EMA_ALPHA,
    default_food_quantity_mode: DEFAULT_FOOD_QUANTITY_MODE,
    nutrient_display_mode: DEFAULT_NUTRIENT_DISPLAY_MODE,
    default_food_share_public: false,
    default_exercise_share_public: false,
    variation_suggestions_enabled: true,
  };
}
/**
 * Optional feature choices are read through GET /features only: the general
 * preferences reads fall back to defaults on any error, which would show
 * features the person turned off (#3487). So no general preferences response
 * carries them, and an app never picks them up from there.
 */
function withoutFeatureChoices<T extends object>(row: T): T {
  const copy: T & { feature_choices?: unknown } = { ...row };
  delete copy.feature_choices;
  return copy;
}
async function updateUserPreferences(
  authenticatedUserId: string,
  targetUserId: string,
  preferenceData: UserPreferencesMutator
) {
  try {
    validateActivityPreferences(preferenceData);
    await validateTimezone(preferenceData);
    await validateTimeFormat(preferenceData);
    await validateGoalMode(preferenceData);
    await validateCalorieSafetyFloor(preferenceData);
    validateCalorieCycling(preferenceData);
    validateBloodAlcoholPreferences(preferenceData);
    validateWeightTrendPreferences(preferenceData);
    validateFoodLoggingPreferences(preferenceData);
    await validateEnumPreferences(preferenceData);
    assertValidTemperatureUnit(preferenceData);
    normalizeWeightUnitPreference(preferenceData);
    assertValidGlucoseUnit(preferenceData);
    const updatedPreferences = await preferenceRepository.updateUserPreferences(
      targetUserId,
      preferenceData
    );
    if (!updatedPreferences) {
      throw new Error(
        'User preferences not found or not authorized to update.'
      );
    }
    return withoutFeatureChoices(updatedPreferences);
  } catch (error) {
    log(
      'error',
      `Error updating preferences for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

async function deleteUserPreferences(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  targetUserId: any
) {
  try {
    const success =
      await preferenceRepository.deleteUserPreferences(targetUserId);
    if (!success) {
      throw new Error('User preferences not found.');
    }
    return { message: 'User preferences deleted successfully.' };
  } catch (error) {
    log(
      'error',
      `Error deleting preferences for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
const OWNER_ONLY_PREFERENCE_FIELDS = [
  'max_heart_rate',
  'resting_heart_rate',
  'hr_zone_method',
  'hr_zone_custom_floors',
  'hr_zone_display_count',
] as const;
async function getUserPreferences(
  authenticatedUserId: string | undefined,
  targetUserId: string
) {
  try {
    const preferences =
      await preferenceRepository.getUserPreferences(targetUserId);
    if (!preferences) {
      return getDefaultPreferences();
    }
    const result = withoutFeatureChoices({
      ...preferences,
      time_format: preferences.time_format ?? 'h:mm A',
    });
    // Heart rate zone settings are owner-only: a switched delegate reads the
    // rest of the preferences but never these.
    if (authenticatedUserId && authenticatedUserId !== targetUserId) {
      for (const field of OWNER_ONLY_PREFERENCE_FIELDS) {
        delete result[field];
      }
    }
    return result;
  } catch (error) {
    log(
      'error',
      `Error fetching preferences for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    return getDefaultPreferences();
  }
}
async function bootstrapUserTimezone(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  targetUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  timezone: any
) {
  try {
    await validateTimezone({ timezone });
    const preferences = await preferenceRepository.bootstrapUserTimezoneIfUnset(
      targetUserId,
      timezone
    );
    if (!preferences) {
      throw new Error(
        'User preferences not found or not authorized to update.'
      );
    }
    return withoutFeatureChoices(preferences);
  } catch (error) {
    log(
      'error',
      `Error bootstrapping timezone for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

async function upsertUserPreferences(
  authenticatedUserId: string,
  preferenceData: UserPreferencesMutator
) {
  try {
    validateActivityPreferences(preferenceData);
    await validateTimezone(preferenceData);
    await validateTimeFormat(preferenceData);
    await validateGoalMode(preferenceData);
    await validateCalorieSafetyFloor(preferenceData);
    validateCalorieCycling(preferenceData);
    validateBloodAlcoholPreferences(preferenceData);
    validateWeightTrendPreferences(preferenceData);
    validateFoodLoggingPreferences(preferenceData);
    await validateEnumPreferences(preferenceData);
    assertValidTemperatureUnit(preferenceData);
    normalizeWeightUnitPreference(preferenceData);
    assertValidGlucoseUnit(preferenceData);
    // Provide a default for calorie_goal_adjustment_mode if it's not present
    if (!preferenceData.calorie_goal_adjustment_mode) {
      preferenceData.calorie_goal_adjustment_mode = 'dynamic';
    }
    const newPreferences = await preferenceRepository.upsertUserPreferences({
      ...preferenceData,
      user_id: authenticatedUserId,
    });
    return withoutFeatureChoices(newPreferences);
  } catch (error) {
    log(
      'error',
      `Error upserting preferences for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
/**
 * The person's optional-feature choices for both platforms, for the owner or
 * someone acting for them (they see the account as the owner set it up). A
 * person without choices gets empty maps. Errors are thrown, never answered
 * with defaults, so a failed read cannot show features the person turned off.
 *
 * Null when someone acting for the person cannot see the row: every account
 * has a preferences row, so an empty read there means their grant does not
 * cover preferences, not that there are no choices.
 */
async function getFeatureChoices(
  authenticatedUserId: string,
  targetUserId: string
): Promise<Required<FeatureChoices> | null> {
  const stored = await preferenceRepository.getFeatureChoices(
    targetUserId,
    authenticatedUserId
  );
  if (!stored && authenticatedUserId !== targetUserId) return null;
  return { web: stored?.web ?? {}, mobile: stored?.mobile ?? {} };
}
/** Applies a feature-switch patch for the owner; see `mergeFeatureChoices`. */
async function updateFeatureChoices(
  userId: string,
  patch: FeatureChoicesPatch
): Promise<FeatureChoicesMergeResult> {
  try {
    return await preferenceRepository.mergeFeatureChoices(userId, patch);
  } catch (error) {
    log('error', `Error updating feature choices for user ${userId}:`, error);
    throw error;
  }
}
export { updateUserPreferences };
export { deleteUserPreferences };
export { getUserPreferences };
export { bootstrapUserTimezone };
export { upsertUserPreferences };
export { updateFeatureChoices };
export { getFeatureChoices };
export default {
  updateUserPreferences,
  deleteUserPreferences,
  getUserPreferences,
  bootstrapUserTimezone,
  upsertUserPreferences,
  updateFeatureChoices,
  getFeatureChoices,
};
