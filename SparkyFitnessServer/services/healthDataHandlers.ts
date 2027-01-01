import { assertSleepStageCount } from '../utils/sleepStageLimits.js';
import {
  checkInWeight,
  checkInBodyFat,
} from '../schemas/measurementSchemas.js';
import { log } from '../config/logging.js';
import { isConvertibleCustomUnit } from '@workspace/shared';
import { dbContextStorage } from '../db/poolManager.js';
import { VO2_MAX_BOUNDS } from '../utils/vo2MaxDailySummary.js';
import measurementRepository, {
  type CheckInWrite,
} from '../models/measurementRepository.js';
import exerciseDb from '../models/exercise.js';
import exerciseEntryDb, {
  EXERCISE_ENTRY_TELEMETRY_COLUMNS,
} from '../models/exerciseEntry.js';
import foodRepository from '../models/foodRepository.js';
import type {
  SleepEntryInput,
  SleepEntryUpsertOptions,
} from '../models/sleepRepository.js';
import type { SleepUserProfile } from '../models/userRepository.js';
import moodRepository from '../models/moodRepository.js';
import waterContainerRepository from '../models/waterContainerRepository.js';
import * as workoutTelemetryRepo from '../models/workoutTelemetryRepository.js';
import * as mindfulnessRepository from '../models/mindfulnessRepository.js';
import * as oralCareRepository from '../models/oralCareRepository.js';
import medicationRepository, {
  type SyncedMedicationRow,
} from '../models/medicationRepository.js';
import medicationEntryRepository from '../models/medicationEntryRepository.js';
import { resolveActivityMapping } from './workoutActivityMapping.js';
import {
  recordSyncedBloodPressure,
  type SyncedBloodPressureReading,
} from './bloodPressureSyncService.js';
import {
  addDays,
  computeTimeInZones,
  bucketsFromAppleWorkoutZones,
  appleWorkoutZonesFromWire,
  hasCoordinates,
  MAX_WORKOUT_LAPS,
  MAX_WORKOUT_TRACK_POINTS,
  observedMaxBpm,
  FEATURE_CUSTOM_CATEGORIES,
  WORKOUT_INCOMPLETE_SERIES_KEYS,
  type ExerciseEntryLapsInitializer,
  type GpsTrackPoint,
  type HrSample,
  type HrZoneBucket,
  type WorkoutIncompleteSeriesKey,
} from '@workspace/shared';

const OWNER_ONLY_CUSTOM_CATEGORY_NAMES = new Set<string>(
  FEATURE_CUSTOM_CATEGORIES.cycle ?? []
);
import heartRateZoneService from './heartRateZoneService.js';
import { HEALTH_TYPE_DISPLAY_NAMES } from '../utils/healthCategoryDisplayNames.js';
import {
  deriveLaps,
  deriveWorkoutTelemetry,
  LapSampleWorkBudgetError,
  lapSampleWorkExceedsBudget,
  MAX_LAP_SAMPLE_WORK,
  type LapWindow,
  type TelemetryGpsPoint,
} from './workoutTelemetryDerivation.js';
import {
  type FlatHealthSample,
  upsertSamplesByDay,
} from './healthMetricSampleWriter.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import * as genericHealthRepository from '../models/genericHealthRepository.js';
import {
  BUILT_IN_MOODS,
  instantForDay,
  instantHourMinute,
  instantHourMinuteInZone,
  instantToDay,
  isDayString,
  isSkinTemperatureSite,
  MAX_HEALTH_TOTAL_CALORIES_PER_DAY,
  type SkinTemperatureSite,
  MIN_MEASURED_BMR_KCAL,
  MAX_MEASURED_BMR_KCAL,
  resolveRecordZone,
  todayInZone,
  SYNCED_MEDICATION_SOURCE,
  unreadablePackedField,
} from '@workspace/shared';

/**
 * Per-type handlers for processHealthData. Each handler owns the validation
 * and persistence of one health record type; measurementService owns the
 * batch orchestration (timezone/date resolution, pre-cleanup, result
 * assembly) and injects its per-request dependencies via HealthEntryContext,
 * which keeps this module free of import cycles.
 */

/**
 * Default units for health metric types when not provided by client (e.g. HealthConnect sync).
 * Ensures graphs and UI show a unit instead of "N/A". Aligned with mobile HealthMetrics and API usage.
 */
const DEFAULT_UNITS_BY_HEALTH_TYPE = {
  step: 'steps',
  steps: 'steps',
  heart_rate: 'bpm',
  HeartRate: 'bpm',
  'Active Calories': 'kcal',
  ActiveCaloriesBurned: 'kcal',
  total_calories: 'kcal',
  TotalCaloriesBurned: 'kcal',
  distance: 'm',
  Distance: 'm',
  floors_climbed: 'count',
  FloorsClimbed: 'count',
  weight: 'kg',
  Weight: 'kg',
  sleep_session: 'min',
  SleepSession: 'min',
  stress: 'level',
  Stress: 'level',
  blood_pressure: 'mmHg',
  BloodPressure: 'mmHg',
  basal_metabolic_rate: 'kcal',
  BasalMetabolicRate: 'kcal',
  blood_glucose: 'mmol/L',
  BloodGlucose: 'mmol/L',
  body_fat: '%',
  BodyFat: '%',
  body_temperature: 'celsius',
  BodyTemperature: 'celsius',
  resting_heart_rate: 'bpm',
  RestingHeartRate: 'bpm',
  HRV: 'ms',
  HRV_SDNN: 'ms',
  respiratory_rate: 'breaths/min',
  RespiratoryRate: 'breaths/min',
  oxygen_saturation: '%',
  OxygenSaturation: '%',
  BloodOxygenSaturation: '%',
  vo2_max: 'ml/kg/min',
  Vo2Max: 'ml/kg/min',
  height: 'm',
  Height: 'm',
  neck: 'cm',
  waist: 'cm',
  hips: 'cm',
  hydration: 'L',
  Hydration: 'L',
  lean_body_mass: 'kg',
  LeanBodyMass: 'kg',
  basal_body_temperature: 'celsius',
  BasalBodyTemperature: 'celsius',
  elevation_gained: 'm',
  ElevationGained: 'm',
  bone_mass: 'kg',
  BoneMass: 'kg',
  speed: 'm/s',
  Speed: 'm/s',
  power: 'watts',
  Power: 'watts',
  steps_cadence: 'steps/min',
  StepsCadence: 'steps/min',
  cycling_pedaling_cadence: 'rpm',
  CyclingPedalingCadence: 'rpm',
  blood_alcohol_content: '%',
  BloodAlcoholContent: '%',
  nutrition: 'kcal',
  Nutrition: 'kcal',
  // Aggregated min/max/avg types from mobile health data
  // Chunk 1: Heart rate + vitals
  heart_rate_min: 'bpm',
  heart_rate_max: 'bpm',
  heart_rate_avg: 'bpm',
  blood_glucose_min: 'mmol/L',
  blood_glucose_max: 'mmol/L',
  blood_glucose_avg: 'mmol/L',
  blood_oxygen_saturation_min: 'percent',
  blood_oxygen_saturation_max: 'percent',
  blood_oxygen_saturation_avg: 'percent',
  respiratory_rate_min: 'breaths/min',
  respiratory_rate_max: 'breaths/min',
  respiratory_rate_avg: 'breaths/min',
  HRV_min: 'ms',
  HRV_max: 'ms',
  HRV_avg: 'ms',
  HRV_SDNN_min: 'ms',
  HRV_SDNN_max: 'ms',
  HRV_SDNN_avg: 'ms',
  // Chunk 2: Running metrics
  running_speed_min: 'm/s',
  running_speed_max: 'm/s',
  running_speed_avg: 'm/s',
  running_power_min: 'W',
  running_power_max: 'W',
  running_power_avg: 'W',
  running_stride_length_min: 'cm',
  running_stride_length_max: 'cm',
  running_stride_length_avg: 'cm',
  running_ground_contact_min: 'ms',
  running_ground_contact_max: 'ms',
  running_ground_contact_avg: 'ms',
  running_vertical_oscillation_min: 'cm',
  running_vertical_oscillation_max: 'cm',
  running_vertical_oscillation_avg: 'cm',
  // Chunk 3: Cycling metrics
  cycling_speed_min: 'm/s',
  cycling_speed_max: 'm/s',
  cycling_speed_avg: 'm/s',
  cycling_power_min: 'W',
  cycling_power_max: 'W',
  cycling_power_avg: 'W',
  cycling_cadence_min: 'rpm',
  cycling_cadence_max: 'rpm',
  cycling_cadence_avg: 'rpm',
  // Chunk 4: Walking / mobility metrics
  walking_speed_min: 'm/s',
  walking_speed_max: 'm/s',
  walking_speed_avg: 'm/s',
  walking_step_length_min: 'cm',
  walking_step_length_max: 'cm',
  walking_step_length_avg: 'cm',
  walking_asymmetry_min: 'percent',
  walking_asymmetry_max: 'percent',
  walking_asymmetry_avg: 'percent',
  walking_double_support_min: 'percent',
  walking_double_support_max: 'percent',
  walking_double_support_avg: 'percent',
  steps_cadence_min: 'steps/min',
  steps_cadence_max: 'steps/min',
  steps_cadence_avg: 'steps/min',
  // Chunk 5: Apple ring times + dietary (sum types)
  apple_move_time: 'seconds',
  apple_exercise_time: 'seconds',
  apple_stand_time: 'seconds',
  dietary_fat_total: 'g',
  dietary_protein: 'g',
  dietary_sodium: 'mg',
  // Chunk 6: Audio exposure
  environmental_audio_exposure_min: 'dB',
  environmental_audio_exposure_max: 'dB',
  environmental_audio_exposure_avg: 'dB',
  headphone_audio_exposure_min: 'dB',
  headphone_audio_exposure_max: 'dB',
  headphone_audio_exposure_avg: 'dB',
  // Last types
  cycling_ftp: 'W',
};
const METER_HEIGHT_UNITS = new Set(['m', 'meter', 'meters', 'metre', 'metres']);
const CENTIMETER_HEIGHT_UNITS = new Set([
  'cm',
  'centimeter',
  'centimeters',
  'centimetre',
  'centimetres',
]);

function normalizeHeightForCheckIn(value: unknown, unit: unknown) {
  const numericValue =
    typeof value === 'number' ? value : parseFloat(String(value));
  if (isNaN(numericValue) || numericValue <= 0) {
    return null;
  }

  const normalizedUnit =
    typeof unit === 'string' ? unit.trim().toLowerCase() : '';
  if (METER_HEIGHT_UNITS.has(normalizedUnit)) {
    return parseFloat((numericValue * 100).toFixed(2));
  }
  if (CENTIMETER_HEIGHT_UNITS.has(normalizedUnit)) {
    return numericValue;
  }

  return null;
}
const HEALTH_CONNECT_SLEEP_SOURCES = new Set([
  'Health Connect',
  'HealthConnect',
]);
const VALID_SLEEP_STAGE_TYPES = new Set([
  'awake',
  'rem',
  'light',
  'deep',
  // Asleep, stage unspecified (#4126).
  'asleep',
  'in_bed',
  'unknown',
]);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isHealthConnectSleepSource(source: any) {
  return typeof source === 'string' && HEALTH_CONNECT_SLEEP_SOURCES.has(source);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sanitizeHealthConnectSleepStageEvents(stageEvents: any) {
  if (!Array.isArray(stageEvents)) {
    return [];
  }
  assertSleepStageCount(stageEvents.length);
  return stageEvents.reduce((sanitized, stageEvent) => {
    if (!stageEvent || typeof stageEvent !== 'object') {
      return sanitized;
    }
    const stageType =
      typeof stageEvent.stage_type === 'string'
        ? stageEvent.stage_type.toLowerCase()
        : null;
    if (!stageType || !VALID_SLEEP_STAGE_TYPES.has(stageType)) {
      return sanitized;
    }
    const startTime = new Date(stageEvent.start_time);
    const endTime = new Date(stageEvent.end_time);
    if (isNaN(startTime.getTime()) || isNaN(endTime.getTime())) {
      return sanitized;
    }
    let durationInSeconds = Number(stageEvent.duration_in_seconds);
    if (!Number.isFinite(durationInSeconds) || durationInSeconds <= 0) {
      durationInSeconds = (endTime.getTime() - startTime.getTime()) / 1000;
    }
    durationInSeconds = Math.round(durationInSeconds);
    if (durationInSeconds <= 0) {
      return sanitized;
    }
    sanitized.push({
      stage_type: stageType,
      start_time: startTime.toISOString(),
      end_time: endTime.toISOString(),
      duration_in_seconds: durationInSeconds,
    });
    return sanitized;
  }, []);
}

// Health Connect nutrient fields that map to dedicated food_entry columns.
// (Vitamins/minerals without a column arrive already grouped in custom_nutrients.)
const NUTRITION_DIRECT_COLUMNS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'saturated_fat',
  'polyunsaturated_fat',
  'monounsaturated_fat',
  'trans_fat',
  'cholesterol',
  'sodium',
  'potassium',
  'dietary_fiber',
  'sugars',
  'vitamin_a',
  'vitamin_c',
  'calcium',
  'iron',
  'caffeine_mg',
] as const;

// Maps the client's display label (dataEntry.source) to a stable provider tag
// used for food deduplication and diary entry source. Unknown/missing values
// fall back to 'health_connect' so existing Android data is byte-for-byte
// unchanged (Android sends 'Health Connect').
const PROVIDER_TYPE_BY_SOURCE: Record<string, string> = {
  'Health Connect': 'health_connect',
  HealthKit: 'healthkit',
};

function resolveProvider(source: string | undefined): {
  providerType: string;
  fallbackName: string;
} {
  const providerType =
    PROVIDER_TYPE_BY_SOURCE[source ?? ''] ?? 'health_connect';
  const fallbackName =
    providerType === 'healthkit' ? 'Apple Health food' : 'Health Connect food';
  return { providerType, fallbackName };
}

// Ingest a single health-platform NutritionRecord (Health Connect or HealthKit)
// as a food entry.
//
// A NutritionRecord is a *consumed amount*, not a per-serving food definition, so
// the food/variant is just a labelled container: we reuse one food per name
// (provider_external_id = name) and refresh its variant to the latest values,
// mirroring the Garmin nutrition path (findFoodByProviderExternalId /
// updateFoodVariantNutrition). The consumed nutrients are written onto the diary
// entry itself, so two different amounts of the same food keep their own values
// instead of collapsing to one variant's. The entry upserts by (source,
// source_id), so re-syncing the same record updates in place — which lets the
// client chunk freely without a destructive range-delete.
async function ingestNutritionFoodEntry(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dataEntry: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  parsedDate: string,
  entryTime: string | null = null
) {
  const { providerType, fallbackName } = resolveProvider(dataEntry.source);
  const trimmedName =
    typeof dataEntry.food_name === 'string' ? dataEntry.food_name.trim() : '';
  const foodName = trimmedName || fallbackName;
  // Named records reuse one food per name; nameless ones key off the record id so
  // each gets its own (hidden) food instead of collapsing onto a single shared
  // 'Health Connect food' row whose variant would churn on every sync.
  const providerExternalId = trimmedName || dataEntry.source_id || foodName;

  // Consumed nutrients (serving_size = 1, so one serving = the consumed amount).
  // Fields the provider omitted are stored as null, never a phantom 0.
  const nutrients: Record<string, number | null> = {};
  for (const field of NUTRITION_DIRECT_COLUMNS) {
    nutrients[field] = dataEntry[field] ?? null;
  }

  // Reuse this provider's food for the same external id if present (refreshing its
  // variant to the latest values), else create it. The provider_type scoping
  // keeps user-authored library foods untouched.
  let food = await foodRepository.findFoodByProviderExternalId(
    userId,
    providerExternalId,
    providerType
  );
  let variantId = food?.default_variant_id ?? food?.default_variant?.id;
  if (food && variantId) {
    await foodRepository.updateFoodVariantNutrition(variantId, userId, {
      serving_size: 1,
      serving_unit: 'serving',
      ...nutrients,
    });
  } else {
    food = await foodRepository.createFood({
      name: foodName,
      user_id: userId,
      is_custom: false,
      // Hidden from food search (these are diary-only provider entries, and the
      // generic fallback food name would otherwise clutter results).
      is_quick_food: true,
      provider_type: providerType,
      provider_external_id: providerExternalId,
      shared_with_public: false,
      // food_variants.source is constrained to manual|ai_estimate|imported.
      source: 'imported',
      serving_size: 1,
      serving_unit: 'serving',
      ...nutrients,
    });
    variantId = food.default_variant_id ?? food.default_variant?.id;
  }

  // The consumed nutrients are passed through as snapshot overrides so the entry
  // keeps its own values; createFoodEntry upserts on (user, source, source_id).
  return foodRepository.createFoodEntry(
    {
      user_id: userId,
      food_id: food.id,
      variant_id: variantId,
      quantity: 1,
      unit: 'serving',
      entry_date: parsedDate,
      // Local wall-clock time the record was logged at, so time-dependent
      // views (caffeine kinetics, diary order) use the real instant instead of
      // falling back to the meal's default time.
      ...(entryTime ? { entry_time: entryTime } : {}),
      meal_type: dataEntry.meal_type || 'snacks',
      serving_size: 1,
      serving_unit: 'serving',
      food_name: foodName,
      ...nutrients,
      // Idempotency key. Tagged with the provider tag (not the client's display
      // label) so it stays consistent with the food's provider_type.
      source: providerType,
      source_id: dataEntry.source_id || null,
    },
    actingUserId
  );
}

// ── Registry types ─────────────────────────────────────────────────────────

export interface SleepContext {
  tz: string;
  userProfile: SleepUserProfile | null | undefined;
}

/**
 * Per-request dependencies injected by processHealthData. processSleepEntry
 * and resolveCategory live in measurementService and are passed in rather
 * than imported so this module stays cycle-free (and so the orchestrator can
 * swap in a request-scoped category resolver without touching handlers).
 */
export interface HealthBatchContext {
  userId: string;
  actingUserId: string;
  getSleepContext: () => Promise<SleepContext>;
  processSleepEntry: (
    userId: string,
    actingUserId: string,
    sleepEntryData: SleepEntryInput,
    sleepContext: SleepContext,
    options?: SleepEntryUpsertOptions
  ) => Promise<{ id: string } & Record<string, unknown>>;
  resolveCategory: (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    userId: any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    actingUserId: any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    categoryName: any,
    dataType?: string,
    measurementType?: string
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) => Promise<any>;
  /**
   * True when the client predates the seconds-based workout set model
   * (no X-Workout-Model-Version header) and sends per-set duration in minutes.
   */
  legacyWorkoutSetMinutes?: boolean;
}

/** HealthBatchContext plus the per-entry resolved date values. */
export interface HealthEntryContext extends HealthBatchContext {
  parsedDate: string;
  entryTimestamp: string;
  entryHour: number;
}

/** An entry with its resolved date values, as queued for a handleBatch call. */
export interface PreparedHealthEntry {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entry: any;
  parsedDate: string;
  entryTimestamp: string;
  entryHour: number;
}

export type HandlerOutcome =
  | { status: 'success'; data: unknown }
  | { status: 'error'; error: string }
  | { status: 'skipped'; reason: string };

export type HandleBatchFn = (
  entries: PreparedHealthEntry[],
  ctx: HealthBatchContext
) => Promise<HandlerOutcome[]>;

export interface HealthTypeHandler {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handle(entry: any, ctx: HealthEntryContext): Promise<HandlerOutcome>;
  /**
   * Optional batched write path. The orchestrator groups entries by
   * handleBatch function identity (handlers sharing one fn share a write
   * group), preserving payload order within the group, and expects one
   * outcome per prepared entry, aligned by index. Per-record validation stays
   * per-record inside the batch so a bad value errors only its own record; a
   * failed batch write attributes the error to every record in that write.
   */
  handleBatch?: HandleBatchFn;
}

// ── Category resolution ─────────────────────────────────────────────────────

/**
 * Request-scoped category resolver: fetches the user's categories once per
 * request and answers subsequent lookups (and remembers creations) from a
 * name-keyed map, instead of getOrCreateCustomCategory's
 * fetch-all-then-find per record. The get-or-create semantics (display-name
 * backfill, creation defaults) replicate getOrCreateCustomCategory exactly.
 */
export function createCategoryResolver(): HealthBatchContext['resolveCategory'] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let categoriesByName: Map<string, any> | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const loadCategories = async (userId: any) => {
    if (!categoriesByName) {
      const existingCategories =
        await measurementRepository.getCustomCategories(userId);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      categoriesByName = new Map<string, any>();
      for (const category of existingCategories) {
        // Keep the first category per name, matching the .find() the
        // per-record lookup uses.
        if (!categoriesByName.has(category.name)) {
          categoriesByName.set(category.name, category);
        }
      }
    }
    return categoriesByName;
  };
  return async (
    userId,
    actingUserId,
    categoryName,
    dataType = 'numeric',
    measurementType = 'N/A'
  ) => {
    const effectiveActorId =
      dbContextStorage.getStore()?.authenticatedUserId || actingUserId;
    if (
      effectiveActorId &&
      userId &&
      effectiveActorId !== userId &&
      OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(categoryName)
    ) {
      throw new Error(
        'Forbidden: You do not have permission to access this custom category.'
      );
    }
    const byName = await loadCategories(userId);
    const displayName = HEALTH_TYPE_DISPLAY_NAMES[categoryName as string];
    const category = byName.get(categoryName);
    if (category) {
      // Backfill a friendly display_name for health-derived categories created
      // before labels existed (e.g. the HRV category first added by Fitbit/Google).
      if (displayName && !category.display_name) {
        await measurementRepository.updateCustomCategory(
          category.id,
          userId,
          actingUserId,
          { display_name: displayName }
        );
        const updated = { ...category, display_name: displayName };
        byName.set(categoryName, updated);
        return updated;
      }
      return category;
    }
    // Create new category if it doesn't exist
    const newCategoryData = {
      user_id: userId,
      created_by_user_id: actingUserId, // Use actingUserId for audit
      name: categoryName,
      display_name: displayName ?? null,
      measurement_type: measurementType, // Default to numeric for Health Connect data
      frequency: 'Daily', // Default frequency, can be refined later if needed
      data_type: dataType, // Default to numeric for new categories from health data
    };
    const newCategory =
      await measurementRepository.createCustomCategory(newCategoryData);
    // The stored settings win: a concurrent create may have made the category first.
    const created = { ...newCategoryData, ...newCategory.category };
    byName.set(categoryName, created);
    return created;
  };
}

// ── Handlers ────────────────────────────────────────────────────────────────

// Validates a check-in-family entry (steps/weight/body_fat/height) and maps it
// to its check_in_measurements column. One source of truth for both the
// per-entry and batched paths.
function prepareCheckInMeasurement(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entry: any
):
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  { measurements: Record<string, any> } | { error: string } {
  const canonical = TYPE_ALIASES[entry.type] ?? entry.type;
  switch (canonical) {
    case 'steps': {
      const raw: unknown = entry.value;
      const parsed = typeof raw === 'string' && raw.trim() ? Number(raw) : raw;
      if (typeof parsed !== 'number' || !Number.isFinite(parsed)) {
        return { error: 'Invalid value for step. Must be an integer.' };
      }
      // Keep truncating fractional totals from imports, but require the whole
      // value to be numeric so a string like "12abc" cannot become 12 steps.
      const stepValue = Math.trunc(parsed);
      // Reject overflow before taking the daily maximum. Otherwise one bad
      // count can abort the entire check-in batch at the PostgreSQL integer cast.
      if (stepValue < -2_147_483_648 || stepValue > 2_147_483_647) {
        return { error: 'Step count is outside the supported integer range.' };
      }
      return { measurements: { steps: stepValue } };
    }
    case 'weight': {
      const weight = checkInWeight.safeParse(entry.value);
      if (!weight.success) {
        return {
          error: `Invalid value for ${entry.type}. Must be a positive number.`,
        };
      }
      return { measurements: { weight: weight.data } };
    }
    case 'body_fat': {
      const fat = checkInBodyFat.safeParse(entry.value);
      if (!fat.success) {
        return {
          error: `Invalid value for ${entry.type}. Must be greater than 0 and at most 100.`,
        };
      }
      return { measurements: { body_fat_percentage: fat.data } };
    }
    case 'height': {
      const heightCm = normalizeHeightForCheckIn(
        entry.value,
        entry.unit ?? entry.measurementType
      );
      if (heightCm === null) {
        return {
          error: `Invalid value for ${entry.type}. Must be a positive number in meters or centimeters.`,
        };
      }
      return { measurements: { height: heightCm } };
    }
    case 'neck':
    case 'waist':
    case 'hips':
    case 'muscle_mass_kg':
    case 'bone_mass_kg': {
      // The smart-scale masses (muscle/bone) are stored in check_in_measurements;
      // providers normalize before dispatch — Garmin via grams_to_kg in the
      // Python service, Withings via its kg-denominated measure types.
      const numericValue = parseFloat(entry.value);
      if (isNaN(numericValue) || numericValue <= 0) {
        return {
          error: `Invalid value for ${entry.type}. Must be a positive number.`,
        };
      }
      return { measurements: { [canonical]: numericValue } };
    }
    case 'bmr': {
      const trimmed = String(entry.value).trim();
      const numericValue = Number(trimmed);
      if (
        trimmed === '' ||
        !Number.isFinite(numericValue) ||
        numericValue < MIN_MEASURED_BMR_KCAL ||
        numericValue > MAX_MEASURED_BMR_KCAL
      ) {
        return {
          error: `Invalid value for ${entry.type}. Must be between ${MIN_MEASURED_BMR_KCAL} and ${MAX_MEASURED_BMR_KCAL} kcal.`,
        };
      }
      return { measurements: { [canonical]: numericValue } };
    }
    case 'body_water_percentage': {
      const numericValue = parseFloat(entry.value);
      if (isNaN(numericValue) || numericValue <= 0 || numericValue > 100) {
        return {
          error: `Invalid value for ${entry.type}. Must be greater than 0 and at most 100.`,
        };
      }
      return { measurements: { body_water_percentage: numericValue } };
    }
    default:
      // Unreachable: only the check-in handlers route here.
      return { error: `Unsupported check-in measurement type: ${entry.type}` };
  }
}

/**
 * The source a check-in record is credited to. A post without one counts as
 * typed in, as for every other health type; a source that is not text is an
 * error for that record alone.
 */
function checkInEntrySource(entry: {
  source?: unknown;
}): { source: string } | { error: string } {
  const source = entry?.source;
  if (source === undefined || source === null) {
    return { source: 'manual' };
  }
  if (typeof source !== 'string') {
    return { error: 'Invalid source: must be a string.' };
  }
  return { source: source.trim() === '' ? 'manual' : source };
}

// Both kilograms and percentages can use a paired weight. Match only a real
// instant in this upload, never the synthetic midnight of a date-only entry.
function explicitEntryInstant(entry: {
  timestamp?: unknown;
  date?: unknown;
  entry_date?: unknown;
}): string | null {
  const raw = entry?.timestamp ?? entry?.date ?? entry?.entry_date;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    const date = new Date(raw);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.toISOString() : null;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed === '' ||
    isDayString(trimmed) ||
    !/[T\s]\d{1,2}:\d{2}/.test(trimmed)
  ) {
    return null;
  }
  const parsed = new Date(trimmed);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function bodyWaterFromWeight(
  type: string,
  massKg: number,
  weight: number | undefined
):
  | { measurements: { body_water_percentage: number } }
  | { outcome: HandlerOutcome } {
  if (weight === undefined) {
    return {
      outcome: {
        status: 'skipped',
        reason:
          'Body water mass needs a weight on the same day to be stored as a percentage.',
      },
    };
  }
  // Rounding can hide a mass just above the matched weight.
  if (massKg > weight) {
    return {
      outcome: {
        status: 'error',
        error: `Invalid value for ${type}. Body water mass cannot exceed the weight of the same day.`,
      },
    };
  }
  const percentage = Math.round((massKg / weight) * 10000) / 100;
  return { measurements: { body_water_percentage: percentage } };
}

// Shared batched write for the check-in family (steps/weight/body_fat/height):
// all valid records go through one bulkUpsertCheckInMeasurements call (one
// client + one transaction), with same-date records merged server-side
// (highest steps, last eligible value for each other column).
/**
 * Sources whose BMR is a running daily total rather than a rate, so a value read
 * before the day ends is only part of it.
 */
const ACCUMULATING_BMR_SOURCES = new Set(['garmin']);

const checkInHandleBatch: HandleBatchFn = async (entries, ctx) => {
  const outcomes: HandlerOutcome[] = new Array(entries.length);
  const writes: Array<CheckInWrite & { index: number }> = [];
  // Garmin reports BMR as a daily *accumulation*, not a rate: `bmrKilocalories`
  // sits in the daily summary beside `totalKilocalories`, so a sync while the day
  // is still running hands back part of it. A 4am sync reported 716 kcal against a
  // ~1800 kcal formula estimate (issue #2395), and a late-afternoon one is worse
  // because it looks plausible enough to clear the ratio band.
  //
  // Scoped to those sources deliberately. HealthKit already keeps only fully
  // elapsed days and stamps each one with D+1 — the day it applies to — so a
  // blanket "refuse today" rejected precisely the value it is designed to send and
  // stopped iOS storing any BMR at all. Health Connect's BasalMetabolicRate is an
  // instantaneous rate and is fine on the current day too.
  const isAccumulatingBmrSource = (entry: { source?: unknown }) =>
    typeof entry?.source === 'string' &&
    ACCUMULATING_BMR_SOURCES.has(entry.source.toLowerCase());
  const hasGuardedBmrWrite = entries.some(
    (e) =>
      (TYPE_ALIASES[e.entry?.type] ?? e.entry?.type) === 'bmr' &&
      isAccumulatingBmrSource(e.entry)
  );
  const todayForUser = hasGuardedBmrWrite
    ? todayInZone(await loadUserTimezone(ctx.userId))
    : null;

  // For clinical_import entries, skip weight and height on days that already
  // have a value in check_in_measurements (or from another entry on that day)
  // so a multi-year clinical export never silently overwrites a person's own
  // check-in readings.
  const clinicalDates = [
    ...new Set(
      entries
        .filter((e) => {
          if (e.entry?.source !== 'clinical_import' || !e.parsedDate) {
            return false;
          }
          const canonical = TYPE_ALIASES[e.entry?.type] ?? e.entry?.type;
          return canonical === 'weight' || canonical === 'height';
        })
        .map((e) => e.parsedDate)
    ),
  ].sort();
  const occupiedWeightDates = new Set<string>();
  const occupiedHeightDates = new Set<string>();
  if (clinicalDates.length > 0) {
    const existingRows =
      (await measurementRepository.getCheckInMeasurementsByDateRange(
        ctx.userId,
        clinicalDates[0],
        clinicalDates[clinicalDates.length - 1],
        ctx.actingUserId ?? null
      )) ?? [];
    for (const row of existingRows) {
      const dateKey =
        row.entry_date instanceof Date
          ? row.entry_date.toISOString().slice(0, 10)
          : String(row.entry_date).slice(0, 10);
      if (Number(row.weight) > 0) {
        occupiedWeightDates.add(dateKey);
      }
      if (Number(row.height) > 0) {
        occupiedHeightDates.add(dateKey);
      }
    }
    for (const { entry, parsedDate } of entries) {
      if (!parsedDate || entry?.source === 'clinical_import') continue;
      // A record the write below refuses must not hold the day.
      if ('error' in checkInEntrySource(entry)) continue;
      const preparedNonClinical = prepareCheckInMeasurement(entry);
      if ('error' in preparedNonClinical) continue;
      if (preparedNonClinical.measurements.weight !== undefined) {
        occupiedWeightDates.add(parsedDate);
      }
      if (preparedNonClinical.measurements.height !== undefined) {
        occupiedHeightDates.add(parsedDate);
      }
    }
  }

  const hasBodyWater = entries.some(({ entry }) => {
    const type = TYPE_ALIASES[entry?.type] ?? entry?.type;
    return type === 'body_water_mass' || type === 'body_water_percentage';
  });
  const uniqueWeightBySourceAndInstant = new Map<string, number | null>();
  if (hasBodyWater) {
    for (const { entry, parsedDate } of entries) {
      if ((TYPE_ALIASES[entry?.type] ?? entry?.type) !== 'weight') continue;
      const instant = explicitEntryInstant(entry);
      if (!instant) continue;
      const entrySource = checkInEntrySource(entry);
      if ('error' in entrySource) continue;
      const preparedWeight = prepareCheckInMeasurement(entry);
      if (
        'error' in preparedWeight ||
        preparedWeight.measurements.weight === undefined
      ) {
        continue;
      }
      const key = `${parsedDate}\0${entrySource.source}\0${instant}`;
      if (uniqueWeightBySourceAndInstant.has(key)) {
        uniqueWeightBySourceAndInstant.set(key, null);
      } else {
        uniqueWeightBySourceAndInstant.set(
          key,
          preparedWeight.measurements.weight
        );
      }
    }
  }

  for (let i = 0; i < entries.length; i++) {
    const entrySource = checkInEntrySource(entries[i].entry);
    if ('error' in entrySource) {
      outcomes[i] = { status: 'error', error: entrySource.error };
      continue;
    }
    const { entry, parsedDate } = entries[i];
    const type = TYPE_ALIASES[entry?.type] ?? entry?.type;
    const instant =
      type === 'body_water_mass' || type === 'body_water_percentage'
        ? explicitEntryInstant(entry)
        : null;
    const matchedWeight = instant
      ? uniqueWeightBySourceAndInstant.get(
          `${parsedDate}\0${entrySource.source}\0${instant}`
        )
      : undefined;
    if (type === 'body_water_mass') {
      const massKg = parseFloat(entry.value);
      if (!Number.isFinite(massKg) || massKg <= 0) {
        outcomes[i] = {
          status: 'error',
          error: `Invalid value for ${entry.type}. Must be a positive number.`,
        };
        continue;
      }
      if (typeof matchedWeight === 'number') {
        const converted = bodyWaterFromWeight(
          entry.type,
          massKg,
          matchedWeight
        );
        if (!('measurements' in converted)) {
          outcomes[i] = converted.outcome;
          continue;
        }
        writes.push({
          index: i,
          entryDate: parsedDate,
          measurements: converted.measurements,
          bodyWaterMassKg: massKg,
          source: entrySource.source,
        });
        continue;
      }
      writes.push({
        index: i,
        entryDate: parsedDate,
        measurements: {},
        source: entrySource.source,
        bodyWaterMassKg: massKg,
        fromWeight: (weight) => {
          const converted = bodyWaterFromWeight(entry.type, massKg, weight);
          if ('measurements' in converted) return converted.measurements;
          if (converted.outcome.status === 'skipped') {
            log(
              'info',
              `healthDataHandlers: skipping ${entry.type} for ${parsedDate} — no weight on that day to convert it to a percentage.`
            );
          }
          outcomes[i] = converted.outcome;
          return null;
        },
      });
      continue;
    }
    const prepared = prepareCheckInMeasurement(entry);
    if ('error' in prepared) {
      outcomes[i] = { status: 'error', error: prepared.error };
      continue;
    }
    if (entries[i].entry?.source === 'clinical_import') {
      const dateKey = entries[i].parsedDate;
      if (prepared.measurements.weight !== undefined) {
        if (occupiedWeightDates.has(dateKey)) {
          outcomes[i] = {
            status: 'skipped',
            reason: 'Weight already exists for this day.',
          };
          continue;
        }
        occupiedWeightDates.add(dateKey);
      }
      if (prepared.measurements.height !== undefined) {
        if (occupiedHeightDates.has(dateKey)) {
          outcomes[i] = {
            status: 'skipped',
            reason: 'Height already exists for this day.',
          };
          continue;
        }
        occupiedHeightDates.add(dateKey);
      }
    }
    if (
      prepared.measurements.bmr !== undefined &&
      todayForUser !== null &&
      isAccumulatingBmrSource(entries[i].entry) &&
      entries[i].parsedDate >= todayForUser
    ) {
      delete prepared.measurements.bmr;
      log(
        'info',
        `healthDataHandlers: ignoring BMR for ${entries[i].parsedDate} from ${entries[i].entry?.source} — that source reports BMR as a daily total and the day is not complete in the user's timezone.`
      );
      if (Object.keys(prepared.measurements).length === 0) {
        outcomes[i] = {
          status: 'skipped',
          reason:
            'BMR is only accepted for a completed day, since some providers report it as a running daily total.',
        };
        continue;
      }
    }
    writes.push({
      index: i,
      entryDate: entries[i].parsedDate,
      measurements: prepared.measurements,
      source: entrySource.source,
      ...(typeof matchedWeight === 'number' &&
        prepared.measurements.body_water_percentage !== undefined && {
          bodyWaterMassKg:
            (prepared.measurements.body_water_percentage * matchedWeight) / 100,
        }),
    });
  }
  if (writes.length > 0) {
    try {
      const written = await measurementRepository.bulkUpsertCheckInMeasurements(
        ctx.userId,
        ctx.actingUserId,
        writes.map(({ index: _index, ...write }) => write)
      );
      writes.forEach((write, position) => {
        // Already answered while converting: nothing was written for it.
        if (outcomes[write.index]) return;
        outcomes[write.index] =
          written?.[position] === null
            ? {
                status: 'skipped',
                reason: 'A higher-ranked source already has this for the day.',
              }
            : { status: 'success', data: written?.[position] };
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // A failed batch write fails every record in the write group (mirrors
      // the per-entry catch in processHealthData).
      for (const write of writes) {
        outcomes[write.index] = {
          status: 'error',
          error: `Failed to process entry: ${message}`,
        };
      }
    }
  }
  return outcomes;
};

// Per-entry path delegates to the batch write with a single-entry group so
// both paths share one implementation.
async function handleCheckInEntry(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entry: any,
  ctx: HealthEntryContext
): Promise<HandlerOutcome> {
  const [outcome] = await checkInHandleBatch(
    [
      {
        entry,
        parsedDate: ctx.parsedDate,
        entryTimestamp: ctx.entryTimestamp,
        entryHour: ctx.entryHour,
      },
    ],
    ctx
  );
  return outcome;
}

const stepsHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

const waterHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const { source = 'manual' } = entry;
    if (
      entry.value === null ||
      entry.value === undefined ||
      String(entry.value).trim() === ''
    ) {
      return {
        status: 'error',
        error: 'Invalid value for water. Must be a valid number.',
      };
    }
    const waterValue = Number(entry.value);
    if (!Number.isFinite(waterValue) || isNaN(waterValue)) {
      return {
        status: 'error',
        error: 'Invalid value for water. Must be a valid number.',
      };
    }
    if (waterValue <= 0) {
      return { status: 'success', data: null };
    }
    const result = await measurementRepository.upsertWaterData(
      ctx.userId,
      ctx.actingUserId,
      waterValue,
      ctx.parsedDate,
      source
    );
    return { status: 'success', data: result };
  },

  async handleBatch(entries, ctx) {
    const outcomes: HandlerOutcome[] = new Array(entries.length);
    if (entries.length === 0) return outcomes;

    // Group additions/updates by source.
    const entriesBySource = new Map<
      string,
      Array<{
        index: number;
        entry: PreparedHealthEntry['entry'];
        parsedDate: string;
        waterMl: number;
      }>
    >();

    // Group deletions by source.
    const deletionsBySource = new Map<
      string,
      Array<{
        index: number;
        sourceId: string;
      }>
    >();

    for (let i = 0; i < entries.length; i++) {
      const item = entries[i];
      const source = (item.entry.source as string) || 'manual';

      if (item.entry.deleted === true || item.entry.action === 'delete') {
        if (!item.entry.source_id) {
          outcomes[i] = {
            status: 'error',
            error: 'Missing source_id for water deletion',
          };
          continue;
        }
        if (source === 'manual') {
          outcomes[i] = {
            status: 'error',
            error:
              'Manual water entries cannot be deleted via health data sync',
          };
          continue;
        }
        const existingDeletions = deletionsBySource.get(source) || [];
        existingDeletions.push({
          index: i,
          sourceId: String(item.entry.source_id),
        });
        deletionsBySource.set(source, existingDeletions);
        continue;
      }

      if (
        item.entry.value === null ||
        item.entry.value === undefined ||
        String(item.entry.value).trim() === ''
      ) {
        outcomes[i] = {
          status: 'error',
          error: 'Invalid value for water. Must be a valid number.',
        };
        continue;
      }
      const waterValue = Number(item.entry.value);
      if (!Number.isFinite(waterValue) || isNaN(waterValue)) {
        outcomes[i] = {
          status: 'error',
          error: 'Invalid value for water. Must be a valid number.',
        };
        continue;
      }
      if (waterValue <= 0) {
        outcomes[i] = {
          status: 'success',
          data: null,
        };
        continue;
      }
      const existing = entriesBySource.get(source) || [];
      existing.push({
        index: i,
        entry: item.entry,
        parsedDate: item.parsedDate,
        waterMl: waterValue,
      });
      entriesBySource.set(source, existing);
    }

    // Process deletions first
    for (const [source, deletionGroup] of deletionsBySource) {
      if (deletionGroup.length === 0) continue;
      const sourceIds = deletionGroup.map((d) => d.sourceId);
      try {
        const affectedDates =
          await measurementRepository.deleteWaterIntakeSamplesBySourceIds(
            ctx.userId,
            ctx.actingUserId,
            source,
            sourceIds
          );
        // `affectedDates` is group-wide: repeating it on every outcome makes
        // the response O(entries x distinct dates). Report it once on the first entry, plus a count.
        deletionGroup.forEach((d, pos) => {
          outcomes[d.index] = {
            status: 'success',
            data: {
              deleted: true,
              source_id: d.sourceId,
              affectedDateCount: affectedDates.length,
              ...(pos === 0 ? { affectedDates } : {}),
            },
          };
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        log(
          'error',
          `[waterHandler.handleBatch] deleteWaterIntakeSamplesBySourceIds failed for source '${source}' (${deletionGroup.length} record(s)): ${msg}`,
          error
        );
        deletionGroup.forEach((d) => {
          outcomes[d.index] = { status: 'error', error: msg };
        });
      }
    }

    // Exclude additions that share (source, source_id) with a tombstone in the same batch
    // so the deletion is the final state.
    for (const [source, deletionGroup] of deletionsBySource) {
      if (deletionGroup.length === 0) continue;
      const deletedSourceIds = new Set(deletionGroup.map((d) => d.sourceId));
      const group = entriesBySource.get(source);
      if (group) {
        const filteredGroup: typeof group = [];
        for (const item of group) {
          const itemSourceId = item.entry.source_id as string | undefined;
          if (itemSourceId && deletedSourceIds.has(itemSourceId)) {
            // Tombstone takes precedence over addition with same ID in same batch
            outcomes[item.index] = {
              status: 'success',
              data: {
                deleted: true,
                source_id: itemSourceId,
                supersededByTombstone: true,
              },
            };
          } else {
            filteredGroup.push(item);
          }
        }
        entriesBySource.set(source, filteredGroup);
      }
    }

    // If there are no additions to process, return early without querying primary container
    const totalAdditions = Array.from(entriesBySource.values()).reduce(
      (sum, g) => sum + g.length,
      0
    );
    if (totalAdditions === 0) {
      return outcomes;
    }

    // Synced entries log against the user's default container, same as manual entries.
    let primaryContainerId: number | null = null;
    let primaryContainerName = 'Default';
    try {
      const primaryContainer =
        await waterContainerRepository.getPrimaryWaterContainerByUserId(
          ctx.userId
        );
      primaryContainerId = primaryContainer?.id ?? null;
      primaryContainerName = primaryContainer?.name || 'Default';
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      log(
        'error',
        `[waterHandler.handleBatch] Failed to fetch primary container: ${msg}`,
        error
      );
      // Contain container lookup failure to addition outcomes, preserving deletion successes
      for (const [, group] of entriesBySource) {
        group.forEach((g) => {
          outcomes[g.index] = { status: 'error', error: msg };
        });
      }
      return outcomes;
    }

    for (const [source, group] of entriesBySource) {
      if (group.length === 0) continue;

      const samples = group.map((g) => ({
        entryDate: g.parsedDate,
        waterMl: g.waterMl,
        containerId: primaryContainerId,
        containerName: primaryContainerName,
        source,
        sourceId: (g.entry.source_id as string) || null,
        loggedAt:
          (g.entry.timestamp as string) ||
          (g.entry.startTime as string) ||
          null,
      }));

      try {
        // Idempotent per-record upsert keyed on (user, source, sourceId).
        // Keyed samples never delete entries outside this batch, so
        // partial/incremental sync batches can't wipe out earlier same-day
        // entries; unkeyed non-manual samples (older apps, CSV imports)
        // replace their day's unkeyed rows instead so re-sends don't
        // duplicate.
        const written = await measurementRepository.upsertWaterIntakeSamples(
          ctx.userId,
          ctx.actingUserId,
          samples
        );
        group.forEach((g, pos) => {
          const row = written?.[pos];
          outcomes[g.index] = row
            ? { status: 'success', data: row }
            : { status: 'error', error: 'Water sample was not persisted' };
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        log(
          'error',
          `[waterHandler.handleBatch] upsertWaterIntakeSamples failed for source '${source}' (${group.length} record(s)): ${msg}`,
          error
        );
        group.forEach((g) => {
          outcomes[g.index] = { status: 'error', error: msg };
        });
      }
    }

    return outcomes;
  },
};

const activeCaloriesHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const { source = 'manual' } = entry;
    const activeCaloriesValue = parseFloat(entry.value);
    if (isNaN(activeCaloriesValue) || activeCaloriesValue < 0) {
      return {
        status: 'error',
        error:
          'Invalid value for active_calories. Must be a non-negative number.',
      };
    }
    const exerciseSource = source || 'Health Data';
    if (typeof exerciseSource !== 'string') {
      return { status: 'error', error: 'Invalid source: must be a string.' };
    }
    const exerciseId = await exerciseDb.getOrCreateActiveCaloriesExercise(
      ctx.userId,
      exerciseSource
    );
    const result = await exerciseEntryDb.upsertExerciseEntryData(
      ctx.userId,
      ctx.actingUserId,
      exerciseId,
      activeCaloriesValue,
      ctx.parsedDate,
      exerciseSource
    );
    // A write stamps its own source, so another one means the ranking kept it.
    if (result?.source && result.source !== exerciseSource) {
      return {
        status: 'skipped',
        reason: 'A higher-ranked source already has this for the day.',
      };
    }
    return { status: 'success', data: result };
  },
};

const normalizeHealthSourceProvider = (source: unknown): string => {
  if (typeof source !== 'string' || source.trim() === '') {
    return 'health_connect';
  }
  const normalized = source
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return normalized === 'healthconnect' ? 'health_connect' : normalized;
};

const totalCaloriesHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const rawValue: unknown = entry.value;
    const totalCaloriesValue =
      typeof rawValue === 'number'
        ? rawValue
        : typeof rawValue === 'string' && rawValue.trim() !== ''
          ? Number(rawValue)
          : Number.NaN;

    if (
      !Number.isFinite(totalCaloriesValue) ||
      totalCaloriesValue < 0 ||
      totalCaloriesValue > MAX_HEALTH_TOTAL_CALORIES_PER_DAY
    ) {
      return {
        status: 'error',
        error: `Invalid value for total_calories. Must be between 0 and ${MAX_HEALTH_TOTAL_CALORIES_PER_DAY}.`,
      };
    }

    const result = await genericHealthRepository.upsertDailyHealthMetrics(
      String(ctx.userId),
      String(ctx.actingUserId),
      {
        user_id: String(ctx.userId),
        entry_date: ctx.parsedDate,
        source_provider: normalizeHealthSourceProvider(entry.source),
        total_calories: totalCaloriesValue,
        total_calories_captured_at: new Date(ctx.entryTimestamp),
      }
    );
    return { status: 'success', data: result };
  },
};

const weightHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

const bodyFatHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

const heightHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

// Body-circumference measurements share the check-in write path so they land in
// their check_in_measurements columns (neck/waist/hips) rather than falling
// through to custom_measurements. Values are stored as-is; callers convert to
// the stored metric unit (cm) before sending.
const neckHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

const waistHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

const hipsHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

// Smart-scale composition. Shares the check-in write path so provider-synced
// values land in check_in_measurements alongside weight and body fat, rather
// than falling through to per-provider custom_measurements categories.
const muscleMassHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

const boneMassHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

const bodyWaterHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

// Health Connect body water arrives as a mass in kg and is converted to
// body_water_percentage in checkInHandleBatch (see bodyWaterFromWeight).
const bodyWaterMassHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

const bmrHandler: HealthTypeHandler = {
  handle: handleCheckInEntry,
  handleBatch: checkInHandleBatch,
};

// Overnight HRV, resting heart rate, SpO2, and respiratory rate ride along on
// Health Connect sleep sessions. Only finite, plausible numbers are kept;
// anything else is dropped so stored values are left alone rather than
// overwritten with junk.
function positiveBiometrics(entry: {
  avg_overnight_hrv?: unknown;
  resting_heart_rate?: unknown;
  average_spo2_value?: unknown;
  lowest_spo2_value?: unknown;
  highest_spo2_value?: unknown;
  average_respiration_value?: unknown;
  lowest_respiration_value?: unknown;
  highest_respiration_value?: unknown;
}): {
  avg_overnight_hrv?: number;
  resting_heart_rate?: number;
  average_spo2_value?: number;
  lowest_spo2_value?: number;
  highest_spo2_value?: number;
  average_respiration_value?: number;
  lowest_respiration_value?: number;
  highest_respiration_value?: number;
} {
  const result: {
    avg_overnight_hrv?: number;
    resting_heart_rate?: number;
    average_spo2_value?: number;
    lowest_spo2_value?: number;
    highest_spo2_value?: number;
    average_respiration_value?: number;
    lowest_respiration_value?: number;
    highest_respiration_value?: number;
  } = {};
  const hrv = entry.avg_overnight_hrv;
  if (typeof hrv === 'number' && Number.isFinite(hrv) && hrv > 0) {
    result.avg_overnight_hrv = hrv;
  }
  const rhr = entry.resting_heart_rate;
  if (typeof rhr === 'number' && Number.isFinite(rhr) && rhr > 0) {
    result.resting_heart_rate = rhr;
  }
  const normalizeSpo2 = (raw: unknown): number | undefined => {
    if (
      typeof raw !== 'number' ||
      !Number.isFinite(raw) ||
      raw <= 0 ||
      raw > 100
    ) {
      return undefined;
    }
    return raw <= 1 ? Math.round(raw * 1000) / 10 : raw;
  };
  const avgSpo2 = normalizeSpo2(entry.average_spo2_value);
  if (avgSpo2 !== undefined) result.average_spo2_value = avgSpo2;
  const lowSpo2 = normalizeSpo2(entry.lowest_spo2_value);
  if (lowSpo2 !== undefined) result.lowest_spo2_value = lowSpo2;
  const highSpo2 = normalizeSpo2(entry.highest_spo2_value);
  if (highSpo2 !== undefined) result.highest_spo2_value = highSpo2;

  const validRespiration = (raw: unknown): number | undefined =>
    typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 && raw <= 120
      ? raw
      : undefined;
  const avgResp = validRespiration(entry.average_respiration_value);
  if (avgResp !== undefined) result.average_respiration_value = avgResp;
  const lowResp = validRespiration(entry.lowest_respiration_value);
  if (lowResp !== undefined) result.lowest_respiration_value = lowResp;
  const highResp = validRespiration(entry.highest_respiration_value);
  if (highResp !== undefined) result.highest_respiration_value = highResp;
  return result;
}

const sleepSessionHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const { source = 'manual', timestamp } = entry;
    try {
      const stageEvents = isHealthConnectSleepSource(source)
        ? sanitizeHealthConnectSleepStageEvents(entry.stage_events)
        : entry.stage_events || [];
      // Map the dataEntry fields to what processSleepEntry expects
      const sleepEntryData = {
        entry_date: ctx.parsedDate,
        bedtime: entry.bedtime ? new Date(entry.bedtime) : new Date(timestamp),
        wake_time: entry.wake_time
          ? new Date(entry.wake_time)
          : entry.duration_in_seconds
            ? new Date(
                new Date(timestamp).getTime() + entry.duration_in_seconds * 1000
              )
            : new Date(timestamp),
        duration_in_seconds: Number(entry.duration_in_seconds) || 0,
        time_asleep_in_seconds: Number(entry.time_asleep_in_seconds) || 0,
        sleep_score: Number(entry.sleep_score) || 0,
        source: source,
        stage_events: stageEvents,
        deep_sleep_seconds: Number(entry.deep_sleep_seconds) || 0,
        light_sleep_seconds: Number(entry.light_sleep_seconds) || 0,
        rem_sleep_seconds: Number(entry.rem_sleep_seconds) || 0,
        awake_sleep_seconds: Number(entry.awake_sleep_seconds) || 0,
        record_timezone: entry.record_timezone,
        record_utc_offset_minutes: entry.record_utc_offset_minutes,
        ...positiveBiometrics(entry),
      };
      const sleepEntryResult = await ctx.processSleepEntry(
        ctx.userId,
        ctx.actingUserId,
        sleepEntryData,
        await ctx.getSleepContext(),
        { keepExistingBiometrics: true }
      );
      return { status: 'success', data: sleepEntryResult };
    } catch (sleepError) {
      log(
        'error',
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        `Error processing sleep entry: ${sleepError.message}`
      );
      return {
        status: 'error',
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error: `Failed to process sleep entry: ${sleepError.message}`,
      };
    }
  },
};

// A custom-measurement row queued for one bulkUpsertCustomMeasurements call,
// remembering which prepared entry it came from.
interface CustomMeasurementWrite {
  index: number;
  row: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    categoryId: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    value: any;
    entryDate: string;
    entryHour: number;
    entryTimestamp: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    notes: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    frequency: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    source: any;
    incomingUnit?: string;
  };
}

// Flushes queued custom-measurement rows through one
// bulkUpsertCustomMeasurements transaction, assigning each source record its
// written row; a failed batch write fails every record in the write group.
async function flushCustomMeasurementWrites(
  writes: CustomMeasurementWrite[],
  outcomes: HandlerOutcome[],
  ctx: HealthBatchContext,
  errorPrefix: string
) {
  if (writes.length === 0) {
    return;
  }
  try {
    const written = await measurementRepository.bulkUpsertCustomMeasurements(
      ctx.userId,
      ctx.actingUserId,
      writes.map((write) => write.row)
    );
    writes.forEach((write, position) => {
      const savedRow = written?.[position];
      if (savedRow === null && write.row.incomingUnit !== undefined) {
        outcomes[write.index] = {
          status: 'error',
          error: `${errorPrefix}Could not convert value from "${write.row.incomingUnit}" to the category's stored unit.`,
        };
        return;
      }
      outcomes[write.index] = { status: 'success', data: savedRow };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    for (const write of writes) {
      outcomes[write.index] = {
        status: 'error',
        error: `${errorPrefix}${message}`,
      };
    }
  }
}

// Map incoming stress data to the existing custom measurement system
const stressHandleBatch: HandleBatchFn = async (entries, ctx) => {
  const outcomes: HandlerOutcome[] = new Array(entries.length);
  const writes: CustomMeasurementWrite[] = [];
  for (let i = 0; i < entries.length; i++) {
    const { entry, parsedDate, entryTimestamp, entryHour } = entries[i];
    const { value, source = 'manual' } = entry;
    try {
      const stressCategory = await ctx.resolveCategory(
        ctx.userId,
        ctx.actingUserId,
        'Stress',
        'numeric',
        'Daily'
      );
      if (!stressCategory || !stressCategory.id) {
        outcomes[i] = {
          status: 'error',
          error: 'Failed to get or create custom category for Stress',
        };
        continue;
      }
      // Check if 'value' is present, otherwise checks strictly for Stress it might be just presence?
      // Usually Stress has a level/value. If it's just a session token (val=1), use that.
      const stressValue = value !== undefined && value !== null ? value : 1;
      writes.push({
        index: i,
        row: {
          categoryId: stressCategory.id,
          value: stressValue,
          entryDate: parsedDate,
          entryHour,
          entryTimestamp,
          notes: `Source: ${source}`,
          frequency: stressCategory.frequency,
          source,
        },
      });
    } catch (stressError) {
      outcomes[i] = {
        status: 'error',
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error: `Failed to process Stress entry: ${stressError.message}`,
      };
    }
  }
  await flushCustomMeasurementWrites(
    writes,
    outcomes,
    ctx,
    'Failed to process Stress entry: '
  );
  return outcomes;
};

const stressHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const [outcome] = await stressHandleBatch(
      [
        {
          entry,
          parsedDate: ctx.parsedDate,
          entryTimestamp: ctx.entryTimestamp,
          entryHour: ctx.entryHour,
        },
      ],
      ctx
    );
    return outcome;
  },
  handleBatch: stressHandleBatch,
};

// Names (slug or display name) already covered by the app's built-in mood
// chips — an imported tag matching one of these needs no custom mood record.
const BUILT_IN_MOOD_NAMES = new Set(
  BUILT_IN_MOODS.flatMap((m) => [
    m.name.toLowerCase(),
    m.displayName.toLowerCase(),
  ])
);

// Auto-creates a bare custom mood (name only, default icon/color) for any
// imported tag that matches neither a built-in mood nor an existing custom
// one, so it shows up in Settings > Manage Moods afterward. The existing-name
// set is fetched once up front and never re-queried: moodRepository.
// createCustomMood upserts on (user_id, name) and would overwrite an
// existing mood's icon/color with null, so it must only be called for names
// confirmed to be genuinely new.
async function ensureCustomMoodsExist(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  tags: string[]
): Promise<void> {
  const unknownTags = tags.filter(
    (tag) => !BUILT_IN_MOOD_NAMES.has(tag.toLowerCase())
  );
  if (unknownTags.length === 0) return;
  const existing = await moodRepository.listCustomMoods(userId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const existingNames = new Set(existing.map((m: any) => m.name.toLowerCase()));
  for (const tag of unknownTags) {
    const normalized = tag.toLowerCase().trim();
    if (!existingNames.has(normalized)) {
      await moodRepository.createCustomMood(userId, { name: tag });
      existingNames.add(normalized);
    }
  }
}

// A record dated by day alone, as the CSV import sends it, has no time of its
// own: resolveHealthEntryDate stamps it at UTC midnight, which is the evening
// before for anyone west of UTC. Such a mood takes now for today and local noon
// for a past day instead.
async function importedMoodTimestamp(
  entry: { date?: unknown; entry_date?: unknown; timestamp?: unknown },
  ctx: HealthEntryContext
): Promise<string | Date> {
  const day = entry.date || entry.entry_date;
  if (entry.timestamp || typeof day !== 'string' || !isDayString(day)) {
    return ctx.entryTimestamp;
  }
  return instantForDay(ctx.parsedDate, await loadUserTimezone(ctx.userId));
}

// Mood has its own dedicated table (mood_entries), upserted as the day's
// 'import' derived row on (user_id, entry_date, source) so a re-import never
// touches manual check-ins — unlike Stress it does not go through
// custom_measurements. mood_value is a 10-100 scale (see MoodMeter.tsx /
// moodUtils.ts for the band->label mapping); mood_tags is an optional array
// of free-form tag names, auto-creating any unrecognized custom mood.
const moodHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const moodValue = parseInt(entry.value, 10);
    if (isNaN(moodValue) || moodValue < 10 || moodValue > 100) {
      return {
        status: 'error',
        error: 'Invalid value for Mood. Must be an integer between 10 and 100.',
      };
    }
    const moodTags = Array.isArray(entry.mood_tags)
      ? entry.mood_tags.filter(
          (tag: unknown) => typeof tag === 'string' && tag.trim() !== ''
        )
      : null;
    try {
      if (moodTags && moodTags.length > 0) {
        await ensureCustomMoodsExist(ctx.userId, moodTags);
      }
      const result = await moodRepository.upsertDerivedMood(
        ctx.userId,
        'import',
        {
          moodValue,
          notes: entry.notes ?? null,
          moodTags,
          entryDate: ctx.parsedDate,
          entryTimestamp: await importedMoodTimestamp(entry, ctx),
        }
      );
      return { status: 'success', data: result };
    } catch (moodError) {
      const message =
        moodError instanceof Error ? moodError.message : String(moodError);
      return {
        status: 'error',
        error: `Failed to process Mood entry: ${message}`,
      };
    }
  },
};

const mindfulnessHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const rawDuration =
      entry.duration_seconds ??
      entry.duration ??
      (entry.value !== null && entry.value !== undefined
        ? Number(entry.value) * 60
        : undefined);
    const durationSeconds = Number(rawDuration);
    if (isNaN(durationSeconds) || durationSeconds <= 0) {
      return {
        status: 'error',
        error:
          'Invalid duration for MindfulnessSession. Must be greater than 0 seconds.',
      };
    }
    const sessionType =
      typeof entry.session_type === 'string'
        ? entry.session_type
        : 'meditation';
    const provider =
      typeof entry.source === 'string' ? entry.source : 'apple_health';
    const externalId = entry.source_id
      ? String(entry.source_id)
      : entry.id
        ? String(entry.id)
        : null;
    try {
      const heartRateAvgRaw =
        entry.heart_rate_avg !== null && entry.heart_rate_avg !== undefined
          ? Number(entry.heart_rate_avg)
          : entry.avg_heart_rate !== null && entry.avg_heart_rate !== undefined
            ? Number(entry.avg_heart_rate)
            : null;
      const heartRateStartRaw =
        entry.heart_rate_start !== null && entry.heart_rate_start !== undefined
          ? Number(entry.heart_rate_start)
          : null;
      const heartRateEndRaw =
        entry.heart_rate_end !== null && entry.heart_rate_end !== undefined
          ? Number(entry.heart_rate_end)
          : null;
      const hrvRmssdRaw =
        entry.hrv_rmssd !== null && entry.hrv_rmssd !== undefined
          ? Number(entry.hrv_rmssd)
          : null;

      const result = await mindfulnessRepository.createMindfulnessSession(
        ctx.userId,
        {
          entry_date: ctx.parsedDate,
          start_time: entry.startTime ? String(entry.startTime) : null,
          end_time: entry.endTime ? String(entry.endTime) : null,
          duration_seconds: Math.round(durationSeconds),
          session_type: sessionType,
          provider,
          external_id: externalId,
          heart_rate_avg: heartRateAvgRaw,
          heart_rate_start: heartRateStartRaw,
          heart_rate_end: heartRateEndRaw,
          hrv_rmssd: hrvRmssdRaw,
          notes: entry.notes ? String(entry.notes) : null,
        },
        ctx.actingUserId
      );
      return { status: 'success', data: result };
    } catch (mindfulError) {
      const message =
        mindfulError instanceof Error
          ? mindfulError.message
          : String(mindfulError);
      return {
        status: 'error',
        error: `Failed to process MindfulnessSession entry: ${message}`,
      };
    }
  },
};

/**
 * Columns the client is allowed to set directly via `telemetry`.
 *
 * avg_heart_rate is not part of EXERCISE_ENTRY_TELEMETRY_COLUMNS — it predates
 * that array and is written as its own base column — so it is added explicitly
 * here. Anything outside this set is dropped: the payload is spread into the
 * repository's column list, so an unfiltered spread would be a write primitive
 * for arbitrary columns.
 */
const WORKOUT_TELEMETRY_ALLOWLIST: ReadonlySet<string> = new Set<string>([
  ...EXERCISE_ENTRY_TELEMETRY_COLUMNS,
  'avg_heart_rate',
]);

/** Telemetry columns that hold free text rather than a measurement. */
const TELEMETRY_TEXT_COLUMNS: ReadonlySet<string> = new Set([
  'weather_condition',
  'gear_name',
  'gear_external_id',
]);

/**
 * Narrows a client-supplied telemetry object to known columns with values of the
 * right kind, dropping everything else. NaN/Infinity are rejected along with
 * unknown keys — Number.isFinite covers both, and a non-finite value would
 * otherwise reach the numeric columns as NaN.
 */
function sanitizeTelemetry(
  raw: unknown
): Record<string, number | string | null> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number | string | null> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!WORKOUT_TELEMETRY_ALLOWLIST.has(key)) continue;
    if (value === null) {
      out[key] = null;
    } else if (TELEMETRY_TEXT_COLUMNS.has(key)) {
      if (typeof value === 'string') out[key] = value;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Chronological comparator for ISO timestamp strings. Lexicographic order
 * (localeCompare) only agrees with chronological order when every string uses
 * the same UTC offset — a mix of `Z` and `+02:00` instants, or fractional vs
 * whole seconds, sorts wrong even though Date.parse handles both fine.
 */
const byInstant = (a: string, b: string): number =>
  Date.parse(a) - Date.parse(b);

/**
 * Min/max over a possibly-large array of epoch-ms instants without spreading
 * into Math.min/Math.max — a long session at 1s sampling can produce tens of
 * thousands of points, and one argument per element risks
 * "RangeError: Maximum call stack size exceeded".
 */
function minMax(instantsMs: number[]): { startMs: number; endMs: number } {
  let startMs = instantsMs[0];
  let endMs = instantsMs[0];
  for (const ms of instantsMs) {
    if (ms < startMs) startMs = ms;
    if (ms > endMs) endMs = ms;
  }
  return { startMs, endMs };
}

/** A client-supplied sensor reading, or null when it is missing or unusable. */
const finiteOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * Keeps only well-formed trackpoints: either a valid GPS fix (`lat`/`lon` both
 * finite and within `[-90, 90]` / `[-180, 180]`) or a coordinate-free indoor
 * trackpoint carrying at least one finite telemetry metric.
 *
 * Every optional sensor reading is narrowed to a finite number or null, because
 * these land in numeric columns and a JSONB round-trip: a string, NaN, or
 * Infinity from the wire would otherwise be stored verbatim.
 *
 * Oversized payloads (`> MAX_WORKOUT_TRACK_POINTS`) are rejected up front in
 * `invalidWorkoutReason` and guarded here as defense in depth before sorting or
 * telemetry derivation runs.
 */
function sanitizeGpsPoints(raw: unknown): TelemetryGpsPoint[] {
  if (!Array.isArray(raw) || raw.length > MAX_WORKOUT_TRACK_POINTS) return [];
  const points: TelemetryGpsPoint[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    if (typeof p.t !== 'string' || !Number.isFinite(Date.parse(p.t))) continue;

    const hasLat = p.lat !== undefined && p.lat !== null;
    const hasLon = p.lon !== undefined && p.lon !== null;
    let lat: number | null = null;
    let lon: number | null = null;
    if (hasLat || hasLon) {
      if (
        typeof p.lat !== 'number' ||
        typeof p.lon !== 'number' ||
        !Number.isFinite(p.lat) ||
        !Number.isFinite(p.lon) ||
        p.lat < -90 ||
        p.lat > 90 ||
        p.lon < -180 ||
        p.lon > 180
      ) {
        continue;
      }
      lat = p.lat;
      lon = p.lon;
    }

    const alt = finiteOrNull(p.alt);
    const speed = finiteOrNull(p.speed);
    const hr = finiteOrNull(p.hr);
    const cad = finiteOrNull(p.cad);
    const power = finiteOrNull(p.power);
    const gct = finiteOrNull(p.gct);
    const vo = finiteOrNull(p.vo);
    const stride = finiteOrNull(p.stride);
    const dist = finiteOrNull(p.dist);

    if (
      lat === null &&
      hr === null &&
      speed === null &&
      cad === null &&
      power === null &&
      dist === null &&
      alt === null &&
      gct === null &&
      vo === null &&
      stride === null
    ) {
      continue;
    }

    points.push({
      t: p.t,
      lat,
      lon,
      alt,
      speed,
      hr,
      cad,
      power,
      gct,
      vo,
      stride,
      dist,
      hacc: finiteOrNull(p.hacc),
      vacc: finiteOrNull(p.vacc),
      course: finiteOrNull(p.course),
    });
  }
  return points.sort((a, b) => byInstant(a.t, b.t));
}

/**
 * Apple's zone group on a synced workout, or undefined when the client did
 * not send one (or it was not five usable zones). An empty array is a real
 * answer: Apple reported five zones and no time in any of them.
 */
function appleDeviceZones(
  entry: Record<string, unknown>
): HrZoneBucket[] | undefined {
  if (!Object.prototype.hasOwnProperty.call(entry, 'hr_zones'))
    return undefined;
  const parsed = appleWorkoutZonesFromWire(entry.hr_zones);
  if (!parsed) return undefined;
  return bucketsFromAppleWorkoutZones(parsed) ?? undefined;
}

/** Keeps only well-formed bpm readings. */
function sanitizeHrSamples(raw: unknown): HrSample[] {
  if (!Array.isArray(raw) || raw.length > MAX_WORKOUT_TRACK_POINTS) return [];
  return raw
    .filter(
      (s): s is HrSample =>
        !!s &&
        typeof s === 'object' &&
        typeof (s as HrSample).t === 'string' &&
        Number.isFinite((s as HrSample).bpm) &&
        Number.isFinite(Date.parse((s as HrSample).t))
    )
    .sort((a, b) => byInstant(a.t, b.t));
}

const VALID_INCOMPLETE_SERIES: ReadonlySet<string> = new Set(
  WORKOUT_INCOMPLETE_SERIES_KEYS
);

/**
 * Narrows `entry.incomplete_series` strictly to the four mergeable per-point
 * telemetry series keys (`hr`, `speed`, `power`, `cad`).
 */
function sanitizeIncompleteSeries(
  raw: unknown
): Set<WorkoutIncompleteSeriesKey> {
  const out = new Set<WorkoutIncompleteSeriesKey>();
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    if (typeof item === 'string' && VALID_INCOMPLETE_SERIES.has(item)) {
      out.add(item as WorkoutIncompleteSeriesKey);
    }
  }
  return out;
}

/** Telemetry point with optional extra stored fields preserved during route merge. */
interface MergedGpsPoint extends TelemetryGpsPoint {
  resp?: number | null;
  temp?: number | null;
}

const pointHasCoordinates = (p: {
  lat?: number | null;
  lon?: number | null;
}): p is { lat: number; lon: number } =>
  typeof p.lat === 'number' &&
  typeof p.lon === 'number' &&
  hasCoordinates({ lat: p.lat, lon: p.lon });

const hasFiniteField = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Evenly subsamples a chronologically sorted array to at most `limit` entries,
 * always keeping the first and last entries when `limit >= 2` so coverage spans
 * the full workout rather than truncating the tail.
 */
function capChronological<T>(items: readonly T[], limit: number): T[] {
  if (limit <= 0) return [];
  if (items.length <= limit) return [...items];
  if (limit === 1) return [items[0]];
  const out: T[] = [];
  const lastIndex = items.length - 1;
  const denom = limit - 1;
  for (let i = 0; i < limit; i += 1) {
    out.push(items[Math.floor((i * lastIndex) / denom)]);
  }
  return out;
}

/** Linear-time chronological merge of two already-sorted point lists. */
function mergeChronological(
  first: ReadonlyArray<{ ms: number; point: MergedGpsPoint }>,
  second: ReadonlyArray<{ ms: number; point: MergedGpsPoint }>
): MergedGpsPoint[] {
  const combined: MergedGpsPoint[] = [];
  let i = 0;
  let j = 0;
  while (i < first.length && j < second.length) {
    if (first[i].ms <= second[j].ms) {
      combined.push(first[i].point);
      i += 1;
    } else {
      combined.push(second[j].point);
      j += 1;
    }
  }
  while (i < first.length) {
    combined.push(first[i].point);
    i += 1;
  }
  while (j < second.length) {
    combined.push(second[j].point);
    j += 1;
  }
  return combined;
}

function sortTimedPoints<T extends { t: string }>(
  points: readonly T[]
): Array<{ ms: number; point: T }> {
  const timed: Array<{ ms: number; point: T }> = [];
  let isSorted = true;
  for (const point of points) {
    const ms = Date.parse(point.t);
    if (!Number.isFinite(ms)) continue;
    if (timed.length > 0 && ms < timed[timed.length - 1].ms) {
      isSorted = false;
    }
    timed.push({ ms, point });
  }
  if (!isSorted) timed.sort((a, b) => a.ms - b.ms);
  return timed;
}

/**
 * Losslessly preserves previously stored per-point readings for any series the
 * client reported as failed (`incomplete_series`) in strict O(n + m) time while
 * enforcing the stored track point budget:
 * 1. Absorbs stored failed-channel readings onto incoming points at the exact
 *    same timestamp (`ms`) using cached per-bucket explicit flags and monotonic
 *    next-free pointers (explicit finite incoming values always win at that
 *    instant, with no quadratic rescanning inside duplicate-timestamp buckets).
 * 2. Retains every non-absorbed stored reading for a failed channel verbatim
 *    as a standalone coordinate-free point carrying ONLY `t` and the failed
 *    channel fields.
 * 3. Returns `null` (early exit) if the lossless merge would exceed
 *    `Math.max(MAX_WORKOUT_TRACK_POINTS, sortedExisting.length)` so the caller
 *    leaves the existing stored track untouched rather than discarding stored
 *    readings or growing a row past the point budget.
 */
function mergeIncompleteSeriesIntoPoints(
  incomingPoints: readonly TelemetryGpsPoint[],
  existingPoints: readonly GpsTrackPoint[],
  incompleteSeries: ReadonlySet<WorkoutIncompleteSeriesKey>
): MergedGpsPoint[] | null {
  const sortedIncoming = sortTimedPoints(incomingPoints);
  const sortedExisting = sortTimedPoints(existingPoints);
  const maxPoints = Math.max(MAX_WORKOUT_TRACK_POINTS, sortedExisting.length);

  type FailedField = 'hr' | 'speed' | 'power' | 'cad';
  type MergedIncomingEntry = {
    ms: number;
    point: MergedGpsPoint;
  };
  type IncomingBucket = {
    entries: MergedIncomingEntry[];
    explicit: Record<FailedField, boolean>;
    nextFree: Record<FailedField, number>;
    absorbedValues: Record<FailedField, Set<number>>;
  };

  const mergedIncoming: MergedIncomingEntry[] = [];
  const incomingByMs = new Map<number, IncomingBucket>();
  for (const { ms, point } of sortedIncoming) {
    const entry: MergedIncomingEntry = { ms, point: { ...point } };
    mergedIncoming.push(entry);
    let bucket = incomingByMs.get(ms);
    if (!bucket) {
      bucket = {
        entries: [],
        explicit: { hr: false, speed: false, power: false, cad: false },
        nextFree: { hr: 0, speed: 0, power: 0, cad: 0 },
        absorbedValues: {
          hr: new Set(),
          speed: new Set(),
          power: new Set(),
          cad: new Set(),
        },
      };
      incomingByMs.set(ms, bucket);
    }
    bucket.entries.push(entry);
    if (hasFiniteField(point.hr)) bucket.explicit.hr = true;
    if (hasFiniteField(point.speed)) bucket.explicit.speed = true;
    if (hasFiniteField(point.power)) bucket.explicit.power = true;
    if (hasFiniteField(point.cad)) bucket.explicit.cad = true;
  }

  const absorbField = (
    bucket: IncomingBucket,
    field: FailedField,
    storedValue: number | null
  ): number | null => {
    if (storedValue === null) return null;
    if (bucket.explicit[field]) return null;
    let idx = bucket.nextFree[field];
    while (
      idx < bucket.entries.length &&
      hasFiniteField(bucket.entries[idx].point[field])
    ) {
      idx += 1;
    }
    if (idx < bucket.entries.length) {
      bucket.entries[idx].point[field] = storedValue;
      bucket.absorbedValues[field].add(storedValue);
      bucket.nextFree[field] = idx + 1;
      return null;
    }
    bucket.nextFree[field] = idx;
    if (bucket.absorbedValues[field].has(storedValue)) {
      return null;
    }
    return storedValue;
  };

  const remainingBudget = maxPoints - mergedIncoming.length;
  const retainedStored: Array<{ ms: number; point: MergedGpsPoint }> = [];
  for (const { ms, point: ep } of sortedExisting) {
    let hr = incompleteSeries.has('hr') ? finiteOrNull(ep.hr) : null;
    let speed = incompleteSeries.has('speed') ? finiteOrNull(ep.speed) : null;
    let power = incompleteSeries.has('power') ? finiteOrNull(ep.power) : null;
    let cad = incompleteSeries.has('cad') ? finiteOrNull(ep.cad) : null;
    if (hr === null && speed === null && power === null && cad === null) {
      continue;
    }

    const bucket = incomingByMs.get(ms);
    if (bucket) {
      hr = absorbField(bucket, 'hr', hr);
      speed = absorbField(bucket, 'speed', speed);
      power = absorbField(bucket, 'power', power);
      cad = absorbField(bucket, 'cad', cad);
    }

    if (hr === null && speed === null && power === null && cad === null) {
      continue;
    }
    if (retainedStored.length >= remainingBudget) {
      // Lossless merge would exceed the point ceiling: abort early so the
      // caller preserves the existing stored track intact instead of dropping
      // failed-channel samples or growing the stored row past budget.
      return null;
    }
    retainedStored.push({
      ms,
      point: {
        t: ep.t,
        lat: null,
        lon: null,
        alt: null,
        speed,
        hr,
        cad,
        power,
        gct: null,
        vo: null,
        stride: null,
        dist: null,
        hacc: null,
        vacc: null,
        course: null,
      },
    });
  }

  if (retainedStored.length === 0) {
    return mergedIncoming.map((entry) => entry.point);
  }

  return mergeChronological(mergedIncoming, retainedStored);
}

/**
 * When a re-sync uploads coordinate-free trackpoints (e.g. a background sync
 * that could not read ExerciseRoute) for an entry that already has a stored
 * GPS route, keeps the entire stored route geometry intact (never truncating
 * legacy routes > `MAX_WORKOUT_TRACK_POINTS`), overlays exact-timestamp finite
 * non-coordinate metrics in O(n + m) time while keeping stored values when
 * omitted, and retains every non-exact incoming coordinate-free sample
 * (including dense readings within seconds of stored GPS fixes) in
 * chronological order within the remaining point budget.
 */
function mergeMetricsOntoStoredRoute(
  existingPoints: readonly GpsTrackPoint[],
  incomingPoints: readonly TelemetryGpsPoint[]
): { points: MergedGpsPoint[]; droppedCount: number; limit: number } {
  const sortedExisting = sortTimedPoints(existingPoints);
  const sortedIncoming = sortTimedPoints(incomingPoints);

  type RouteEntry = { ms: number; point: MergedGpsPoint };
  type RouteBucket = {
    entries: RouteEntry[];
    nextOverlayIdx: number;
  };

  const mergedRoute: RouteEntry[] = [];
  const routeByMs = new Map<number, RouteBucket>();
  for (const { point: ep, ms } of sortedExisting) {
    const entry: RouteEntry = {
      ms,
      point: {
        t: ep.t,
        lat: finiteOrNull(ep.lat),
        lon: finiteOrNull(ep.lon),
        alt: finiteOrNull(ep.alt),
        speed: finiteOrNull(ep.speed),
        hr: finiteOrNull(ep.hr),
        resp: finiteOrNull(ep.resp),
        cad: finiteOrNull(ep.cad),
        power: finiteOrNull(ep.power),
        gct: finiteOrNull(ep.gct),
        vo: finiteOrNull(ep.vo),
        stride: finiteOrNull(ep.stride),
        temp: finiteOrNull(ep.temp),
        dist: finiteOrNull(ep.dist),
        hacc: finiteOrNull(ep.hacc),
        vacc: finiteOrNull(ep.vacc),
        course: finiteOrNull(ep.course),
      },
    };
    mergedRoute.push(entry);
    let bucket = routeByMs.get(ms);
    if (!bucket) {
      bucket = { entries: [], nextOverlayIdx: 0 };
      routeByMs.set(ms, bucket);
    }
    bucket.entries.push(entry);
  }

  const unmatchedIncoming: RouteEntry[] = [];
  for (const { ms, point: incoming } of sortedIncoming) {
    const bucket = routeByMs.get(ms);
    if (bucket && bucket.nextOverlayIdx < bucket.entries.length) {
      const target = bucket.entries[bucket.nextOverlayIdx].point;
      bucket.nextOverlayIdx += 1;
      if (!hasFiniteField(target.alt) && hasFiniteField(incoming.alt)) {
        target.alt = incoming.alt;
      }
      if (hasFiniteField(incoming.speed)) target.speed = incoming.speed;
      if (hasFiniteField(incoming.hr)) target.hr = incoming.hr;
      if (hasFiniteField(incoming.cad)) target.cad = incoming.cad;
      if (hasFiniteField(incoming.power)) target.power = incoming.power;
      if (hasFiniteField(incoming.gct)) target.gct = incoming.gct;
      if (hasFiniteField(incoming.vo)) target.vo = incoming.vo;
      if (hasFiniteField(incoming.stride)) target.stride = incoming.stride;
      if (hasFiniteField(incoming.dist)) target.dist = incoming.dist;
    } else {
      unmatchedIncoming.push({ ms, point: incoming });
    }
  }

  // Never truncate an existing stored route that already exceeds
  // MAX_WORKOUT_TRACK_POINTS; only bound newly appended unmatched points.
  const effectiveLimit = Math.max(
    MAX_WORKOUT_TRACK_POINTS,
    sortedExisting.length
  );
  const remainingBudget = Math.max(0, effectiveLimit - mergedRoute.length);
  if (unmatchedIncoming.length === 0) {
    return {
      points: mergedRoute.map((entry) => entry.point),
      droppedCount: 0,
      limit: effectiveLimit,
    };
  }
  if (remainingBudget === 0) {
    return {
      points: mergedRoute.map((entry) => entry.point),
      droppedCount: unmatchedIncoming.length,
      limit: effectiveLimit,
    };
  }

  const keptUnmatched = capChronological(unmatchedIncoming, remainingBudget);
  return {
    points: mergeChronological(mergedRoute, keptUnmatched),
    droppedCount: unmatchedIncoming.length - keptUnmatched.length,
    limit: effectiveLimit,
  };
}

function toFlatGpsPointRows(
  userId: string,
  exerciseEntryId: string,
  entryDate: string,
  points: readonly MergedGpsPoint[]
): workoutTelemetryRepo.FlatGpsPointRow[] {
  return points.map((p) => ({
    user_id: userId,
    exercise_entry_id: exerciseEntryId,
    entry_date: entryDate,
    timestamp: new Date(p.t),
    latitude: p.lat ?? null,
    longitude: p.lon ?? null,
    altitude_meters: p.alt ?? null,
    speed_mps: p.speed ?? null,
    heart_rate_bpm: p.hr ?? null,
    ...(hasFiniteField(p.resp) ? { respiration_rate_brpm: p.resp } : {}),
    cadence: p.cad ?? null,
    power_watts: p.power ?? null,
    ground_contact_time_ms: p.gct ?? null,
    vertical_oscillation_mm: p.vo ?? null,
    stride_length_cm: p.stride ?? null,
    ...(hasFiniteField(p.temp) ? { temperature_celsius: p.temp } : {}),
    distance_meters: p.dist ?? null,
    horizontal_accuracy_meters: p.hacc ?? null,
    vertical_accuracy_meters: p.vacc ?? null,
    course_degrees: p.course ?? null,
  }));
}

/** Keeps only laps with a usable window, renumbering to a dense 1-based index. */
function sanitizeLaps(raw: unknown): LapWindow[] {
  if (!Array.isArray(raw) || raw.length > MAX_WORKOUT_LAPS) return [];
  return raw
    .filter(
      (l): l is LapWindow =>
        !!l &&
        typeof l === 'object' &&
        typeof (l as LapWindow).start_time === 'string' &&
        typeof (l as LapWindow).end_time === 'string' &&
        Number.isFinite(Date.parse((l as LapWindow).start_time)) &&
        Number.isFinite(Date.parse((l as LapWindow).end_time))
    )
    .sort((a, b) => byInstant(a.start_time, b.start_time))
    .map((lap, index) => ({ ...lap, lap_index: index + 1 }));
}

/**
 * Persists the relational telemetry that hangs off an exercise entry: the GPS
 * track, lap splits, time-in-zone, and the intraday heart-rate series.
 *
 * Isolated from the entry write and individually guarded: a workout whose
 * summary saved fine must not be reported as failed because one optional
 * telemetry table rejected a row.
 */
async function persistWorkoutTelemetry(
  entry: Record<string, unknown>,
  ctx: HealthEntryContext,
  exerciseEntryId: string,
  source: string,
  gpsPoints: TelemetryGpsPoint[],
  hrSamples: HrSample[],
  incompleteSeries: ReadonlySet<WorkoutIncompleteSeriesKey> = new Set()
): Promise<void> {
  const entryDate = ctx.parsedDate;
  const lapWindows = sanitizeLaps(entry.laps);
  let trackPointsForZones: MergedGpsPoint[] = [];

  if (gpsPoints.length > 0 || lapWindows.length > 0) {
    const incomingHasCoords = gpsPoints.some(pointHasCoordinates);
    const readExistingTrack =
      gpsPoints.length > 0
        ? incompleteSeries.size > 0 || !incomingHasCoords
        : true;

    await workoutTelemetryRepo.persistWorkoutTrackAndLapsAtomically(
      ctx.userId,
      ctx.actingUserId,
      exerciseEntryId,
      { readExistingTrack },
      (existingPoints) => {
        let effectiveGpsPoints: MergedGpsPoint[] = gpsPoints;
        let gpsRows: workoutTelemetryRepo.FlatGpsPointRow[] | undefined;

        if (gpsPoints.length > 0) {
          let preserveExistingTrack = false;
          if (existingPoints.length > 0) {
            if (
              !incomingHasCoords &&
              existingPoints.some(pointHasCoordinates)
            ) {
              const mergedRoute = mergeMetricsOntoStoredRoute(
                existingPoints,
                gpsPoints
              );
              effectiveGpsPoints = mergedRoute.points;
              if (mergedRoute.droppedCount > 0) {
                log(
                  'warn',
                  `[processHealthData] Dropped ${mergedRoute.droppedCount} coordinate-free sensor reading(s) for workout ${exerciseEntryId} because the stored route reached the track point budget (${mergedRoute.limit}).`
                );
              }
            } else if (incompleteSeries.size > 0) {
              const merged = mergeIncompleteSeriesIntoPoints(
                gpsPoints,
                existingPoints,
                incompleteSeries
              );
              if (merged === null) {
                preserveExistingTrack = true;
                effectiveGpsPoints = existingPoints;
                log(
                  'warn',
                  `[processHealthData] Preserving existing track for workout ${exerciseEntryId}: lossless partial-series merge would exceed track point budget.`
                );
              } else {
                effectiveGpsPoints = merged;
              }
            }
          }
          if (!preserveExistingTrack) {
            gpsRows = toFlatGpsPointRows(
              ctx.userId,
              exerciseEntryId,
              entryDate,
              effectiveGpsPoints
            );
            trackPointsForZones = effectiveGpsPoints;
          }
        } else {
          // Re-sync sent laps without GPS points (e.g. partial/background sync
          // where route could not be read): derive laps against the locked
          // stored track so route-derived distance/speed/elevation stay intact.
          effectiveGpsPoints = existingPoints;
        }

        let laps: ExerciseEntryLapsInitializer[] | undefined;
        if (lapWindows.length > 0) {
          try {
            const derivedLaps = deriveLaps(
              lapWindows,
              effectiveGpsPoints,
              hrSamples
            );
            if (derivedLaps.length > 0) {
              laps = derivedLaps.map((lap) => ({
                user_id: ctx.userId,
                exercise_entry_id: exerciseEntryId,
                entry_date: entryDate,
                lap_index: lap.lap_index,
                start_time: new Date(lap.start_time),
                end_time: new Date(lap.end_time),
                duration_seconds: lap.duration_seconds,
                distance_meters: lap.distance_meters,
                calories: lap.calories,
                avg_heart_rate: lap.avg_heart_rate,
                max_heart_rate: lap.max_heart_rate,
                avg_speed_mps: lap.avg_speed_mps,
                max_speed_mps: lap.max_speed_mps,
                avg_cadence: lap.avg_cadence,
                avg_power_watts: lap.avg_power_watts,
                elevation_gain_meters: lap.elevation_gain_meters,
                elevation_loss_meters: lap.elevation_loss_meters,
                moving_time_seconds: lap.moving_time_seconds,
                avg_moving_speed_mps: lap.avg_moving_speed_mps,
              }));
            }
          } catch (lapError) {
            if (lapError instanceof LapSampleWorkBudgetError) {
              // Preserve any previously stored laps rather than failing or
              // wiping them when merging onto or reading a stored route pushes
              // lap work over budget; any track write still commits cleanly.
              log(
                'warn',
                `[processHealthData] Skipping lap derivation for workout ${exerciseEntryId}: ${lapError.message}`
              );
            } else {
              throw lapError;
            }
          }
        }

        return { gpsRows, laps };
      }
    );
  }

  // Zones need the whole series, so fall back to the HR carried on the
  // trackpoints when no dedicated series was sent. If the client explicitly
  // reported that the heart-rate read failed (`incomplete_series` includes
  // 'hr') and sent no dedicated `hr_samples`, do not overwrite previously
  // stored time-in-zone rows with estimates from merged trackpoints (clients
  // compute 5-zone bars on the fly when no stored zones exist yet).
  const hrSeriesIncomplete =
    incompleteSeries.has('hr') && hrSamples.length === 0;
  const zoneSamples: HrSample[] = hrSamples.length
    ? hrSamples
    : hrSeriesIncomplete
      ? []
      : trackPointsForZones
          .filter((p) => typeof p.hr === 'number' && Number.isFinite(p.hr))
          .map((p) => ({ t: p.t, bpm: p.hr as number }));

  // Apple already summed these on the workout. Re-bucketing the series with
  // Sparky's settings would disagree, including by dropping time below zone 1
  // that Apple counts as zone 1. Absent or unusable zones fall through.
  const deviceZones = appleDeviceZones(entry);
  if (deviceZones !== undefined) {
    if (deviceZones.length > 0) {
      await workoutTelemetryRepo.bulkInsertExerciseEntryHrZones(
        ctx.userId,
        ctx.actingUserId,
        deviceZones.map((zone) => ({
          user_id: ctx.userId,
          exercise_entry_id: exerciseEntryId,
          entry_date: entryDate,
          zone_index: zone.zone_index,
          zone_lower_bpm: zone.zone_lower_bpm,
          zone_upper_bpm: zone.zone_upper_bpm,
          seconds_in_zone: zone.seconds_in_zone,
          zone_method: 'device',
        }))
      );
    }
  } else if (zoneSamples.length > 1) {
    const resolved = await heartRateZoneService.resolveZonesForUser(
      ctx.userId,
      observedMaxBpm(zoneSamples)
    );
    const zones = computeTimeInZones(zoneSamples, resolved.floors);
    if (zones.length > 0) {
      await workoutTelemetryRepo.bulkInsertExerciseEntryHrZones(
        ctx.userId,
        ctx.actingUserId,
        zones.map((zone) => ({
          user_id: ctx.userId,
          exercise_entry_id: exerciseEntryId,
          entry_date: entryDate,
          zone_index: zone.zone_index,
          zone_lower_bpm: zone.zone_lower_bpm,
          zone_upper_bpm: zone.zone_upper_bpm,
          seconds_in_zone: zone.seconds_in_zone,
          zone_method: resolved.effectiveMethod,
        }))
      );
    }
  }

  if (hrSamples.length > 0) {
    const { tz } = await ctx.getSleepContext();
    const times = hrSamples.map((s) => Date.parse(s.t));
    await upsertSamplesByDay(
      ctx.userId,
      ctx.actingUserId,
      'heart_rate',
      source,
      hrSamples.map((s) => ({
        // Bucket by the user's local day, not UTC, so a workout that runs past
        // midnight splits across the same two days the diary shows.
        entry_date: instantToDay(s.t, tz),
        timestamp: new Date(s.t),
        ex: exerciseEntryId,
        bpm: Math.round(s.bpm),
      })),
      {
        // health_metric_samples holds ONE row per (user, metric, day, provider).
        // Replacing it here would delete the rest of the day's readings, so only
        // the span this workout covers is swapped out.
        mode: 'merge',
        window: minMax(times),
      }
    );
  }
}

function localEntryTime(iso: string, tz: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || !tz) return null;
  try {
    const { hour, minute } = instantHourMinute(ms, tz);
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
  } catch {
    return null;
  }
}

/**
 * Shape check for a workout record, run before the pre-cleanup deletes anything
 * (#2938) and again by the handler. Returns why the record cannot be stored, or
 * null when it can.
 */
export function invalidWorkoutReason(
  entry: Record<string, unknown>
): string | null {
  const unreadable = unreadablePackedField(entry);
  if (unreadable) return `Invalid workout: ${unreadable} could not be read.`;
  if (
    Array.isArray(entry.gps_points) &&
    entry.gps_points.length > MAX_WORKOUT_TRACK_POINTS
  ) {
    return `Invalid workout: gps_points cannot exceed ${MAX_WORKOUT_TRACK_POINTS} points.`;
  }
  if (
    Array.isArray(entry.hr_samples) &&
    entry.hr_samples.length > MAX_WORKOUT_TRACK_POINTS
  ) {
    return `Invalid workout: hr_samples cannot exceed ${MAX_WORKOUT_TRACK_POINTS} samples.`;
  }
  if (Array.isArray(entry.laps) && entry.laps.length > MAX_WORKOUT_LAPS) {
    return `Invalid workout: laps cannot exceed ${MAX_WORKOUT_LAPS} entries.`;
  }
  const { sets } = entry;
  if (sets !== undefined && sets !== null) {
    if (!Array.isArray(sets)) return 'Invalid workout: sets must be an array.';
    if (
      sets.some(
        (set) => typeof set !== 'object' || set === null || Array.isArray(set)
      )
    ) {
      return 'Invalid workout: every set must be an object.';
    }
  }
  if (Array.isArray(entry.laps) && entry.laps.length > 0) {
    const rawGpsCount = Array.isArray(entry.gps_points)
      ? entry.gps_points.length
      : 0;
    const rawHrCount = Array.isArray(entry.hr_samples)
      ? entry.hr_samples.length
      : 0;
    if (entry.laps.length * (rawGpsCount + rawHrCount) > MAX_LAP_SAMPLE_WORK) {
      const laps = sanitizeLaps(entry.laps);
      if (
        laps.length > 0 &&
        lapSampleWorkExceedsBudget(
          laps,
          sanitizeGpsPoints(entry.gps_points),
          sanitizeHrSamples(entry.hr_samples)
        )
      ) {
        return `Invalid workout: laps exceed the maximum sample derivation budget (${MAX_LAP_SAMPLE_WORK}).`;
      }
    }
  }
  return null;
}

const workoutHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const { type, source = 'manual' } = entry;
    const invalidReason = invalidWorkoutReason(entry);
    if (invalidReason) return { status: 'error', error: invalidReason };
    try {
      const {
        activityType,
        caloriesBurned,
        distance,
        duration,
        exercise_source_id,
        raw_data,
        source_id,
        steps,
      } = entry;
      const exerciseName = activityType || `${source} Exercise`;
      const { category, modality } = resolveActivityMapping(
        activityType,
        entry.modality
      );
      let exercise = null;
      if (
        typeof exercise_source_id === 'string' &&
        exercise_source_id.length > 0
      ) {
        exercise = await exerciseDb.getExerciseBySourceAndSourceId(
          source,
          exercise_source_id,
          ctx.userId
        );
      }
      if (!exercise) {
        exercise = await exerciseDb.findExerciseByNameAndUserId(
          exerciseName,
          ctx.userId
        );
        if (
          exercise &&
          typeof exercise_source_id === 'string' &&
          exercise_source_id.length > 0 &&
          (exercise.source !== source ||
            (exercise.source_id && exercise.source_id !== exercise_source_id))
        ) {
          exercise = null;
        }
        // Backfill source_id on existing legacy exercise so future syncs remain linked after rename
        if (
          exercise &&
          !exercise.source_id &&
          typeof exercise_source_id === 'string' &&
          exercise_source_id.length > 0
        ) {
          await exerciseDb.updateExercise(exercise.id, ctx.userId, {
            source_id: exercise_source_id,
          });
          exercise.source_id = exercise_source_id;
        }
      }
      if (!exercise) {
        const newSourceId =
          typeof exercise_source_id === 'string' &&
          exercise_source_id.length > 0
            ? exercise_source_id
            : null;
        try {
          exercise = await exerciseDb.createExercise({
            user_id: ctx.userId,
            name: exerciseName,
            is_custom: true,
            shared_with_public: false,
            source: source,
            source_id: newSourceId,
            // Modality is snapshotted from this row when the entry is created, so
            // it has to be right here; setting it on the entry has no effect.
            category,
            modality,
            calories_per_hour: caloriesBurned
              ? caloriesBurned / (duration / 3600)
              : 0,
          });
        } catch (createError) {
          // If a concurrent sync request inserted the exercise first, fetch the committed row.
          if (newSourceId) {
            exercise = await exerciseDb.getExerciseBySourceAndSourceId(
              source,
              newSourceId,
              ctx.userId
            );
          }
          if (!exercise) {
            throw createError;
          }
        }
      }
      // Per-set duration is stored in integer seconds. Clients send either
      // duration_seconds (always seconds; old servers drop the unknown field
      // instead of misreading it as minutes) or the legacy duration field,
      // whose unit depends on X-Workout-Model-Version (absent ⇒ minutes).
      const rawSets: Array<
        { duration?: number | null; duration_seconds?: number | null } & Record<
          string,
          unknown
        >
      > | null = entry.sets || null;
      const sets = rawSets
        ? rawSets.map(({ duration_seconds, ...set }) => ({
            ...set,
            duration:
              typeof duration_seconds === 'number'
                ? Math.round(duration_seconds)
                : typeof set.duration === 'number' &&
                    ctx.legacyWorkoutSetMinutes
                  ? Math.round(set.duration * 60)
                  : set.duration,
          }))
        : rawSets;
      // Indoor workouts have no route, so the heart-rate graph is the day's
      // samples clipped to this start time. The phone already sends the
      // instant; it just was not stored.
      const { tz } = await ctx.getSleepContext();
      const zone =
        typeof entry.record_timezone === 'string' && entry.record_timezone
          ? entry.record_timezone
          : tz;
      const entryTime = localEntryTime(ctx.entryTimestamp, zone);
      // Wearable telemetry (X-Workout-Model-Version 3+). All optional: a client
      // that sends none of it takes exactly the pre-telemetry path.
      const gpsPoints = sanitizeGpsPoints(entry.gps_points);
      const hrSamples = sanitizeHrSamples(entry.hr_samples);
      const incompleteSeries = sanitizeIncompleteSeries(
        entry.incomplete_series
      );
      const derivedTelemetry = deriveWorkoutTelemetry(gpsPoints, hrSamples);
      const explicitTelemetry = sanitizeTelemetry(entry.telemetry);
      const telemetry = {
        // Values the device reported win; the series only backfills what is
        // missing, so a watch's own averages are never overwritten by ours.
        ...derivedTelemetry,
        ...explicitTelemetry,
      };
      // When the client reports that its speed series read failed on a re-sync,
      // GPS-derived speed and moving-time estimates may still populate a first
      // insert or null columns, but must not overwrite stored device summaries.
      const preserveExistingTelemetryColumns = incompleteSeries.has('speed')
        ? (
            [
              'avg_speed_mps',
              'max_speed_mps',
              'avg_moving_speed_mps',
              'moving_time_seconds',
            ] as const
          ).filter(
            (column) =>
              explicitTelemetry[column] === undefined ||
              explicitTelemetry[column] === null
          )
        : [];
      const entryOptions: {
        activityDetail?: {
          provider_name: string;
          detail_type: string;
          detail_data: string;
          created_by_user_id: string;
          updated_by_user_id: string;
        };
        preserveExistingTelemetryColumns?: readonly string[];
      } = {};
      if (raw_data) {
        entryOptions.activityDetail = {
          provider_name: source,
          detail_type: `${type}_raw_data`,
          detail_data: JSON.stringify(raw_data),
          created_by_user_id: ctx.actingUserId,
          updated_by_user_id: ctx.actingUserId,
        };
      }
      if (preserveExistingTelemetryColumns.length > 0) {
        entryOptions.preserveExistingTelemetryColumns =
          preserveExistingTelemetryColumns;
      }
      const exerciseEntry = await exerciseEntryDb.createExerciseEntry(
        ctx.userId,
        {
          exercise_id: exercise.id,
          duration_minutes: duration ? duration / 60 : 0,
          calories_burned: caloriesBurned,
          entry_date: ctx.parsedDate,
          // The zone travels with entry_time so a later read converts it
          // back in the zone it was taken in, not the viewer's current one.
          ...(entryTime
            ? { entry_time: entryTime, record_timezone: zone }
            : {}),
          notes: `Source: ${source}, Activity Type: ${activityType}`,
          ...(distance !== undefined && distance !== null ? { distance } : {}),
          sets, // Pass sets if present for mobile workout sync
          source_id: source_id || null,
          ...(typeof steps === 'number' && Number.isFinite(steps) && steps > 0
            ? { steps: Math.round(steps) }
            : {}),
          ...telemetry,
        },
        ctx.actingUserId,
        source,
        null,
        // Stored inside the entry's own transaction rather than afterwards: a
        // second sync of the same source range-deletes and re-inserts these
        // rows, so a detail written against an already committed parent can hit
        // a parent that is gone, which its RLS policy reports as a row-level
        // security violation and the workout loses its raw data.
        entryOptions
      );
      if (
        gpsPoints.length > 0 ||
        hrSamples.length > 0 ||
        entry.laps ||
        Array.isArray(entry.hr_zones)
      ) {
        try {
          await persistWorkoutTelemetry(
            entry,
            ctx,
            exerciseEntry.id,
            source,
            gpsPoints,
            hrSamples,
            incompleteSeries
          );
        } catch (telemetryError) {
          // The workout itself is saved; losing the map or the zone chart is a
          // degraded result, not a failed import, and reporting it as an error
          // would make the client re-send the whole session.
          const message =
            telemetryError instanceof Error
              ? telemetryError.message
              : String(telemetryError);
          log(
            'error',
            `[processHealthData] Saved workout ${exerciseEntry.id} but failed to persist its telemetry: ${message}`
          );
        }
      }
      return { status: 'success', data: exerciseEntry };
    } catch (workoutError) {
      return {
        status: 'error',
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error: `Failed to process Workout entry: ${workoutError.message}`,
      };
    }
  },
};

/** The fields of a nutrition record that decide when it was logged. */
interface NutritionRecordTime {
  timestamp?: string | number | null;
  date?: string | null;
  entry_date?: string | null;
  record_timezone?: string | null;
  record_utc_offset_minutes?: number | null;
}

// True when the record carries a real instant rather than only a day. Mirrors
// which field resolveHealthEntryDate takes entryTimestamp from: `timestamp`
// when it parses, else the `date` / `entry_date` basis.
function hasLoggedInstant(entry: NutritionRecordTime): boolean {
  const isInstant = (value: unknown) =>
    (typeof value === 'number' && Number.isFinite(value)) ||
    (typeof value === 'string' &&
      !isDayString(value) &&
      Number.isFinite(Date.parse(value)));
  const timestamp = entry.timestamp;
  if (timestamp && Number.isFinite(new Date(timestamp).getTime())) {
    return isInstant(timestamp);
  }
  return isInstant(entry.date || entry.entry_date);
}

// Local wall-clock time of a nutrition record, resolved with the same zone
// precedence the entry date uses (record timezone, then record UTC offset,
// then the user's timezone), so date and time always agree.
async function nutritionEntryTime(
  entry: NutritionRecordTime,
  ctx: HealthEntryContext
): Promise<string | null> {
  // A date-only record has no logged time: the resolver's entryTimestamp is
  // then a synthesized midnight, which must not become 00:00.
  if (!hasLoggedInstant(entry) || !ctx.entryTimestamp) return null;
  const zone = resolveRecordZone(
    entry.record_timezone,
    entry.record_utc_offset_minutes
  );
  if (zone) {
    const { hour, minute } = instantHourMinuteInZone(ctx.entryTimestamp, zone);
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
  }
  const { tz } = await ctx.getSleepContext();
  return localEntryTime(ctx.entryTimestamp, tz);
}

// Ingest a Health Connect NutritionRecord as a food entry
// (see ingestNutritionFoodEntry).
const nutritionHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    // Idempotency depends on source_id (the upsert key). A record without
    // one can't be deduped and would re-insert on every sync, so skip it
    // rather than risk duplicates (guards against client/device variance).
    if (!entry.source_id) {
      log(
        'warn',
        `[processHealthData] Skipping Nutrition record without source_id (cannot dedupe): '${entry.food_name || 'unnamed'}'`
      );
      return {
        status: 'skipped',
        reason:
          'Nutrition record without source_id cannot be deduplicated; skipped.',
      };
    }
    try {
      const entryTime = await nutritionEntryTime(entry, ctx);
      const foodEntry = await ingestNutritionFoodEntry(
        entry,
        ctx.userId,
        ctx.actingUserId,
        ctx.parsedDate,
        entryTime
      );
      return { status: 'success', data: foodEntry };
    } catch (nutritionError) {
      const errMsg =
        nutritionError instanceof Error
          ? nutritionError.message
          : String(nutritionError);
      log('error', `Error processing Nutrition entry: ${errMsg}`, entry);
      return {
        status: 'error',
        error: `Failed to process Nutrition entry: ${errMsg}`,
      };
    }
  },
};

// Handle structured sleep entry data (legacy/web)
const sleepEntryHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    try {
      const sleepEntryResult = await ctx.processSleepEntry(
        ctx.userId,
        ctx.actingUserId,
        entry,
        await ctx.getSleepContext()
      );
      return { status: 'success', data: sleepEntryResult };
    } catch (sleepError) {
      log(
        'error',
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        `Error processing sleep entry: ${sleepError.message}`
      );
      return {
        status: 'error',
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error: `Failed to process sleep entry: ${sleepError.message}`,
      };
    }
  },
};

// Fallback: any type without a dedicated handler is stored as a custom
// measurement.
const customMeasurementHandleBatch: HandleBatchFn = async (entries, ctx) => {
  const outcomes: HandlerOutcome[] = new Array(entries.length);
  const writes: CustomMeasurementWrite[] = [];

  // For clinical_import entries, preserve distinct intraday timestamps even when
  // the category itself uses the shared 'Daily' default, and skip readings that
  // already exist for the same (category, timestamp, source).
  const clinicalDates = [
    ...new Set(
      entries
        .filter((e) => e.entry?.source === 'clinical_import' && e.parsedDate)
        .map((e) => e.parsedDate)
    ),
  ].sort();
  const existingClinicalKeys = new Set<string>();
  if (clinicalDates.length > 0) {
    const existingRows =
      (await measurementRepository.getCustomMeasurementEntriesByDateRange(
        String(ctx.userId),
        clinicalDates[0],
        clinicalDates[clinicalDates.length - 1],
        ctx.actingUserId ?? null,
        'clinical_import'
      )) ?? [];
    for (const row of existingRows) {
      if (row.source !== 'clinical_import' || !row.entry_timestamp) continue;
      const tsMs = new Date(row.entry_timestamp).getTime();
      if (Number.isFinite(tsMs)) {
        existingClinicalKeys.add(`${row.category_id}|${tsMs}|${row.source}`);
      }
    }
  }
  const activeClinicalAttemptIndex = new Map<string, number>();
  const clinicalCandidatesByKey = new Map<string, CustomMeasurementWrite[]>();

  for (let i = 0; i < entries.length; i++) {
    const { entry, parsedDate, entryTimestamp, entryHour } = entries[i];
    const { value, type, source = 'manual', dataType } = entry;
    // Use unit from payload (e.g. HealthConnect sends "unit") or default so UI does not show "N/A"
    const unitFromPayload = entry.unit ?? entry.measurementType;
    let resolvedMeasurementType;
    let suppliedIncomingUnit: string | undefined;
    if (
      unitFromPayload &&
      typeof unitFromPayload === 'string' &&
      unitFromPayload.trim()
    ) {
      resolvedMeasurementType = unitFromPayload.trim();
      // Older mobile clients send the mislabeled "ml/min/kg" for VO2 max;
      // keep the category on the canonical "ml/kg/min".
      if (
        (type === 'vo2_max' || type === 'Vo2Max') &&
        resolvedMeasurementType.toLowerCase() === 'ml/min/kg'
      ) {
        resolvedMeasurementType = 'ml/kg/min';
      }
      if (resolvedMeasurementType.toLowerCase() !== 'n/a') {
        suppliedIncomingUnit = resolvedMeasurementType;
      }
    } else {
      resolvedMeasurementType =
        // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
        DEFAULT_UNITS_BY_HEALTH_TYPE[type] || 'N/A';
      if (isConvertibleCustomUnit(resolvedMeasurementType)) {
        suppliedIncomingUnit = resolvedMeasurementType;
      }
    }
    let category;
    try {
      category = await ctx.resolveCategory(
        ctx.userId,
        ctx.actingUserId,
        type,
        dataType,
        resolvedMeasurementType
      );
    } catch (error) {
      outcomes[i] = {
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      };
      continue;
    }
    if (!category || !category.id) {
      outcomes[i] = {
        status: 'error',
        error: `Failed to get or create custom category for type: ${type}`,
      };
      continue;
    }
    let processedValue = value;
    if (category.data_type === 'numeric') {
      const numericValue = parseFloat(value);
      if (isNaN(numericValue)) {
        outcomes[i] = {
          status: 'error',
          error: `Invalid numeric value for custom measurement type: ${type}. Value: ${value}`,
        };
        continue;
      }
      processedValue = numericValue;
    }
    const isClinicalImport = source === 'clinical_import';
    let clinicalKey: string | null = null;
    if (isClinicalImport) {
      const tsMs = Date.parse(entryTimestamp);
      if (Number.isFinite(tsMs)) {
        clinicalKey = `${category.id}|${tsMs}|${source}`;
        if (existingClinicalKeys.has(clinicalKey)) {
          outcomes[i] = {
            status: 'skipped',
            reason:
              'Reading already exists for the same category, time, and source.',
          };
          continue;
        }
      }
    }
    // If data_type is 'text', we use the value as is.
    const write: CustomMeasurementWrite = {
      index: i,
      row: {
        categoryId: category.id,
        value: processedValue,
        entryDate: parsedDate,
        entryHour,
        entryTimestamp,
        notes: entry.notes, // Pass notes if available
        frequency: isClinicalImport ? 'All' : category.frequency, // Pass the frequency from the category
        source, // Pass the source
        ...(category.data_type === 'numeric' && suppliedIncomingUnit
          ? { incomingUnit: suppliedIncomingUnit }
          : {}),
      },
    };
    if (clinicalKey !== null) {
      if (activeClinicalAttemptIndex.has(clinicalKey)) {
        const queued = clinicalCandidatesByKey.get(clinicalKey) ?? [];
        queued.push(write);
        clinicalCandidatesByKey.set(clinicalKey, queued);
        continue;
      }
      activeClinicalAttemptIndex.set(clinicalKey, i);
    }
    writes.push(write);
  }
  await flushCustomMeasurementWrites(
    writes,
    outcomes,
    ctx,
    'Failed to process entry: '
  );
  // If a clinical_import candidate failed conversion, let a subsequent
  // same-key candidate from the same batch attempt the write instead of
  // falsely skipping it as a duplicate.
  while (clinicalCandidatesByKey.size > 0) {
    const retryWrites: CustomMeasurementWrite[] = [];
    for (const [key, queue] of [...clinicalCandidatesByKey.entries()]) {
      const attemptIdx = activeClinicalAttemptIndex.get(key);
      if (
        attemptIdx !== undefined &&
        outcomes[attemptIdx]?.status === 'success'
      ) {
        for (const candidate of queue) {
          outcomes[candidate.index] = {
            status: 'skipped',
            reason:
              'Reading already exists for the same category, time, and source.',
          };
        }
        clinicalCandidatesByKey.delete(key);
        continue;
      }
      const nextCandidate = queue.shift();
      if (!nextCandidate) {
        clinicalCandidatesByKey.delete(key);
        continue;
      }
      if (queue.length === 0) {
        clinicalCandidatesByKey.delete(key);
      }
      activeClinicalAttemptIndex.set(key, nextCandidate.index);
      retryWrites.push(nextCandidate);
    }
    if (retryWrites.length === 0) {
      break;
    }
    await flushCustomMeasurementWrites(
      retryWrites,
      outcomes,
      ctx,
      'Failed to process entry: '
    );
  }
  return outcomes;
};

export const customMeasurementHandler: HealthTypeHandler = {
  handle: async (entry, ctx) => {
    const [outcome] = await customMeasurementHandleBatch(
      [
        {
          entry,
          parsedDate: ctx.parsedDate,
          entryTimestamp: ctx.entryTimestamp,
          entryHour: ctx.entryHour,
        },
      ],
      ctx
    );
    return outcome;
  },
  handleBatch: customMeasurementHandleBatch,
};

// ── Daily wearable summary readings ─────────────────────────────────────────

// The Daily Wearable Health Summary reads resting heart rate and VO2 max from
// daily_health_metrics. Health Connect and HealthKit deliver both as plain
// records, so they only ever reached custom_measurements and the summary stayed
// empty. Each record is still stored as a custom measurement exactly as before;
// the latest valid reading per day and source is also copied onto that day's
// daily_health_metrics row, the same way total_calories is.
type DailySummaryColumn = 'resting_heart_rate' | 'vo2_max';

function parseDailySummaryReading(rawValue: unknown): number | null {
  const value =
    typeof rawValue === 'number'
      ? rawValue
      : typeof rawValue === 'string' && rawValue.trim() !== ''
        ? Number(rawValue)
        : Number.NaN;
  return Number.isFinite(value) ? value : null;
}

function createDailySummaryReadingHandler(
  column: DailySummaryColumn,
  bounds: { min: number; max: number; decimals: number }
): HealthTypeHandler {
  const scale = 10 ** bounds.decimals;
  const handleBatch: HandleBatchFn = async (entries, ctx) => {
    const outcomes = await customMeasurementHandleBatch(entries, ctx);

    // One reading per day and source: the one taken last wins, whatever order
    // the records arrived in.
    const latest = new Map<
      string,
      {
        parsedDate: string;
        sourceProvider: string;
        value: number;
        takenAt: number;
        indexes: number[];
      }
    >();
    entries.forEach(({ entry, parsedDate, entryTimestamp }, i) => {
      if (outcomes[i]?.status !== 'success') {
        return;
      }
      const value = parseDailySummaryReading(entry.value);
      if (value === null || value < bounds.min || value > bounds.max) {
        log(
          'info',
          `healthDataHandlers: not copying ${entry?.type} ${entry?.value} for ${parsedDate} to the daily summary — outside ${bounds.min} to ${bounds.max}.`
        );
        return;
      }
      const sourceProvider = normalizeHealthSourceProvider(entry.source);
      const key = `${parsedDate}|${sourceProvider}`;
      const takenAt = Date.parse(entryTimestamp);
      const current = latest.get(key);
      if (!current) {
        latest.set(key, {
          parsedDate,
          sourceProvider,
          value,
          takenAt,
          indexes: [i],
        });
        return;
      }
      current.indexes.push(i);
      if (!(takenAt < current.takenAt)) {
        current.value = value;
        current.takenAt = takenAt;
      }
    });

    for (const reading of latest.values()) {
      const value = Math.round(reading.value * scale) / scale;
      try {
        await genericHealthRepository.upsertDailyHealthMetrics(
          String(ctx.userId),
          String(ctx.actingUserId),
          {
            user_id: String(ctx.userId),
            entry_date: reading.parsedDate,
            source_provider: reading.sourceProvider,
            ...(column === 'resting_heart_rate'
              ? { resting_heart_rate: value }
              : { vo2_max: value }),
          }
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        for (const i of reading.indexes) {
          outcomes[i] = {
            status: 'error',
            error: `Failed to update daily health metrics: ${message}`,
          };
        }
      }
    }
    return outcomes;
  };

  return {
    handle: async (entry, ctx) => {
      const [outcome] = await handleBatch(
        [
          {
            entry,
            parsedDate: ctx.parsedDate,
            entryTimestamp: ctx.entryTimestamp,
            entryHour: ctx.entryHour,
          },
        ],
        ctx
      );
      return outcome;
    },
    handleBatch,
  };
}

const restingHeartRateHandler = createDailySummaryReadingHandler(
  'resting_heart_rate',
  { min: 20, max: 250, decimals: 0 }
);

const vo2MaxHandler = createDailySummaryReadingHandler(
  'vo2_max',
  VO2_MAX_BOUNDS
);

// Apple's sleeping wrist temperature and Android Health Connect's
// SkinTemperature arrive as plain records, one per night. They are kept as
// `skin_temperature` samples (carrying absolute °C and/or deviation from
// baseline °C), not custom measurements, so Sleep and Recovery read them from
// the same place as Polar and Google Health.
const SKIN_TEMPERATURE_BOUNDS = { min: 20, max: 45 };
const SKIN_TEMPERATURE_DEVIATION_BOUNDS = { min: -10, max: 10 };

const skinTemperatureHandleBatch: HandleBatchFn = async (entries, ctx) => {
  const outcomes: HandlerOutcome[] = new Array(entries.length);
  // One write per provider and site: wrist and body readings share the
  // provider's day row, and each write replaces only its own site's samples.
  interface SiteGroup {
    provider: string;
    site: SkinTemperatureSite | undefined;
    indexes: number[];
    samples: FlatHealthSample[];
    replaceByDay: Map<string, Set<number>>;
    replaceSourceIdsByDay: Map<string, Set<string>>;
  }
  const byProvider = new Map<string, SiteGroup>();

  const registerSourceIdCleanup = (
    group: SiteGroup,
    sourceId: string,
    anchorDay: string
  ) => {
    for (const day of [
      addDays(anchorDay, -1),
      anchorDay,
      addDays(anchorDay, 1),
    ]) {
      const set = group.replaceSourceIdsByDay.get(day) ?? new Set<string>();
      set.add(sourceId);
      group.replaceSourceIdsByDay.set(day, set);
    }
  };

  entries.forEach(({ entry, parsedDate, entryTimestamp }, i) => {
    const timestamp = new Date(entryTimestamp);
    if (!Number.isFinite(timestamp.getTime())) {
      outcomes[i] = {
        status: 'error',
        error: `Invalid skin temperature value: ${String(entry.value)}`,
      };
      return;
    }
    // A site the server does not know is refused rather than dropped: written
    // without one, the merge would treat it as an older reading.
    if (
      entry.site !== undefined &&
      entry.site !== null &&
      !isSkinTemperatureSite(entry.site)
    ) {
      outcomes[i] = {
        status: 'error',
        error: `Invalid skin temperature site: ${String(entry.site)}`,
      };
      return;
    }

    const sourceId =
      typeof entry.source_id === 'string' && entry.source_id.trim().length > 0
        ? entry.source_id.trim().slice(0, 256)
        : undefined;
    const provider = normalizeHealthSourceProvider(entry.source);
    const site = isSkinTemperatureSite(entry.site) ? entry.site : undefined;
    const key = `${provider}|${site ?? ''}`;
    const getGroup = (): SiteGroup => {
      const existing = byProvider.get(key);
      if (existing) return existing;
      const created: SiteGroup = {
        provider,
        site,
        indexes: [],
        samples: [],
        replaceByDay: new Map(),
        replaceSourceIdsByDay: new Map(),
      };
      byProvider.set(key, created);
      return created;
    };

    if (entry.remove === true) {
      const group = getGroup();
      group.indexes.push(i);
      const set = group.replaceByDay.get(parsedDate) ?? new Set<number>();
      set.add(timestamp.getTime());
      group.replaceByDay.set(parsedDate, set);
      if (sourceId) {
        registerSourceIdCleanup(group, sourceId, parsedDate);
      }
      return;
    }

    const hasValue = entry.value !== undefined && entry.value !== null;
    const celsius = hasValue ? parseDailySummaryReading(entry.value) : null;
    if (
      hasValue &&
      (celsius === null ||
        celsius < SKIN_TEMPERATURE_BOUNDS.min ||
        celsius > SKIN_TEMPERATURE_BOUNDS.max)
    ) {
      outcomes[i] = {
        status: 'error',
        error: `Invalid skin temperature value: ${String(entry.value)}`,
      };
      return;
    }

    const rawDeviation = entry.deviation_celsius ?? entry.deviation;
    const hasDeviation = rawDeviation !== undefined && rawDeviation !== null;
    const deviation = hasDeviation
      ? parseDailySummaryReading(rawDeviation)
      : null;
    if (
      hasDeviation &&
      (deviation === null ||
        deviation < SKIN_TEMPERATURE_DEVIATION_BOUNDS.min ||
        deviation > SKIN_TEMPERATURE_DEVIATION_BOUNDS.max)
    ) {
      outcomes[i] = {
        status: 'error',
        error: `Invalid skin temperature deviation: ${String(rawDeviation)}`,
      };
      return;
    }

    if (celsius === null && deviation === null) {
      outcomes[i] = {
        status: 'error',
        error: `Invalid skin temperature value: ${String(entry.value)}`,
      };
      return;
    }

    const group = getGroup();
    group.indexes.push(i);
    group.samples.push({
      entry_date: parsedDate,
      timestamp,
      ...(celsius !== null ? { celsius: Math.round(celsius * 100) / 100 } : {}),
      ...(deviation !== null
        ? { deviation_celsius: Math.round(deviation * 100) / 100 }
        : {}),
      // Wrist and overnight body temperature both come from one source, so the
      // site keeps their baselines apart.
      ...(site ? { site } : {}),
      ...(sourceId ? { source_id: sourceId } : {}),
      device_name: typeof entry.source === 'string' ? entry.source : null,
    });
    if (sourceId) {
      registerSourceIdCleanup(group, sourceId, parsedDate);
    }
    if (typeof entry.replaced_timestamp === 'string') {
      const replacedMs = Date.parse(entry.replaced_timestamp);
      if (Number.isFinite(replacedMs)) {
        const replacedDate =
          typeof entry.replaced_date === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(entry.replaced_date) &&
          Number.isFinite(Date.parse(`${entry.replaced_date}T00:00:00Z`)) &&
          new Date(`${entry.replaced_date}T00:00:00Z`)
            .toISOString()
            .slice(0, 10) === entry.replaced_date
            ? entry.replaced_date
            : parsedDate;
        if (replacedMs !== timestamp.getTime() || replacedDate !== parsedDate) {
          const set = group.replaceByDay.get(replacedDate) ?? new Set<number>();
          set.add(replacedMs);
          group.replaceByDay.set(replacedDate, set);
        }
        if (sourceId && replacedDate !== parsedDate) {
          registerSourceIdCleanup(group, sourceId, replacedDate);
        }
      }
    }
  });

  for (const {
    provider,
    site,
    replaceByDay,
    replaceSourceIdsByDay,
    ...group
  } of byProvider.values()) {
    try {
      await upsertSamplesByDay(
        ctx.userId,
        ctx.actingUserId,
        'skin_temperature',
        provider,
        group.samples,
        {
          // One row per (user, metric, day, provider): replace only the span
          // these readings cover, so a re-sync does not duplicate a night.
          mode: 'merge',
          ...(group.samples.length > 0
            ? {
                window: minMax(group.samples.map((s) => s.timestamp.getTime())),
              }
            : {}),
          ...(site ? { site } : {}),
          ...(replaceByDay.size > 0 ? { replaceByDay } : {}),
          ...(replaceSourceIdsByDay.size > 0 ? { replaceSourceIdsByDay } : {}),
        }
      );
      for (const i of group.indexes) {
        outcomes[i] = {
          status: 'success',
          data: { metric: 'skin_temperature' },
        };
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const i of group.indexes) {
        outcomes[i] = {
          status: 'error',
          error: `Failed to store skin temperature: ${message}`,
        };
      }
    }
  }
  return outcomes;
};

const skinTemperatureHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const [outcome] = await skinTemperatureHandleBatch(
      [
        {
          entry,
          parsedDate: ctx.parsedDate,
          entryTimestamp: ctx.entryTimestamp,
          entryHour: ctx.entryHour,
        },
      ],
      ctx
    );
    return outcome;
  },
  handleBatch: skinTemperatureHandleBatch,
};

// Toothbrushing from a health store (#1862; Apple Health's ToothbrushingEvent,
// which smart brushes such as Oral-B write). The sample's start and end give
// the duration. Re-sending a sample updates its row through
// (user, provider, external_id). A brush the person also logged in Sparky is
// kept and counted once when read (shared oralCareSessionsCoveredBySync).
const toothbrushingHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const startTime =
      typeof entry.startTime === 'string' && entry.startTime
        ? entry.startTime
        : null;
    const endTime =
      typeof entry.endTime === 'string' && entry.endTime ? entry.endTime : null;
    const startMs = startTime ? Date.parse(startTime) : Number.NaN;
    const endMs = endTime ? Date.parse(endTime) : Number.NaN;
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs < startMs) {
      return {
        status: 'error',
        error: 'Invalid Toothbrushing entry: endTime is before startTime.',
      };
    }
    const sentDuration = Number(entry.duration_seconds ?? entry.duration);
    const durationSeconds =
      Number.isFinite(sentDuration) && sentDuration > 0
        ? Math.round(sentDuration)
        : Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
          ? Math.round((endMs - startMs) / 1000)
          : null;
    const externalId = entry.source_id
      ? String(entry.source_id)
      : entry.id
        ? String(entry.id)
        : null;
    try {
      const result = await oralCareRepository.upsertOralCareSession(
        ctx.userId,
        {
          entry_date: ctx.parsedDate,
          start_time: startTime,
          end_time: endTime,
          // A brushing longer than an hour is not one brushing.
          duration_seconds:
            durationSeconds !== null && durationSeconds <= 3600
              ? durationSeconds
              : null,
          care_type: 'brushing',
          custom_label: null,
          provider:
            typeof entry.source === 'string' && entry.source
              ? entry.source
              : 'apple_health',
          external_id: externalId,
          notes: null,
        },
        ctx.actingUserId
      );
      return { status: 'success', data: result };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        status: 'error',
        error: `Failed to process Toothbrushing entry: ${message}`,
      };
    }
  },
};

// ── Blood pressure ──────────────────────────────────────────────────────────

// Health Connect and Apple Health deliver systolic and diastolic as two
// records of the same instant; a record may also carry `pulse_bpm`, `arm`
// (left or right), `body_position` (sitting, standing, lying or reclining) and
// a `note`, which are kept with the reading. Each is still stored as a custom measurement
// exactly as before; a record that carries its own `timestamp` is also written
// to `vitals_entries`, the single home of blood pressure. Records of one
// instant join into one row; a record without an instant (an older app sends
// only the day) is not written there, since the day alone would pair readings
// that were not taken together.
const BLOOD_PRESSURE_PART: Record<string, 'systolic' | 'diastolic'> = {
  blood_pressure_systolic: 'systolic',
  blood_pressure_diastolic: 'diastolic',
};

const bloodPressureHandleBatch: HandleBatchFn = async (entries, ctx) => {
  const outcomes = await customMeasurementHandleBatch(entries, ctx);
  const readings: SyncedBloodPressureReading[] = [];
  entries.forEach(({ entry, parsedDate, entryTimestamp }, i) => {
    if (outcomes[i]?.status !== 'success') return;
    const part = BLOOD_PRESSURE_PART[String(entry?.type)];
    // A reading needs a real instant of its own; a missing or unreadable one
    // falls back to the start of the day, which would merge separate readings.
    // A bare day ("2026-11-20") parses, but only to midnight UTC, so it is
    // refused too: readings of one day would then join into one record.
    const stamp = String(entry.timestamp);
    if (!part || isDayString(stamp) || !Number.isFinite(Date.parse(stamp))) {
      return;
    }
    const value = Number(entry.value);
    if (!Number.isFinite(value)) return;
    // Either record of a pair may carry the optional context; the two halves
    // are merged by instant and source, and values that are not in the set the
    // manual routes use are dropped by `recordSyncedBloodPressure`.
    const rawPulse =
      entry.pulse_bpm === undefined || entry.pulse_bpm === null
        ? null
        : Number(entry.pulse_bpm);
    readings.push({
      entryDate: parsedDate,
      timestamp: entryTimestamp,
      sourceProvider: normalizeHealthSourceProvider(entry.source),
      [part]: value,
      pulse: rawPulse !== null && Number.isFinite(rawPulse) ? rawPulse : null,
      arm: typeof entry.arm === 'string' ? entry.arm : null,
      bodyPosition:
        typeof entry.body_position === 'string' ? entry.body_position : null,
      note: typeof entry.note === 'string' ? entry.note : null,
    });
  });
  await recordSyncedBloodPressure(
    String(ctx.userId),
    String(ctx.actingUserId),
    readings
  );
  return outcomes;
};

const bloodPressureHandler: HealthTypeHandler = {
  handle: async (entry, ctx) => {
    const [outcome] = await bloodPressureHandleBatch(
      [
        {
          entry,
          parsedDate: ctx.parsedDate,
          entryTimestamp: ctx.entryTimestamp,
          entryHour: ctx.entryHour,
        },
      ],
      ctx
    );
    return outcome;
  },
  handleBatch: bloodPressureHandleBatch,
};

// ── Health-store medications (#2564, Apple Health iOS 26+) ──────────────────

/** Apple's manufactured form → the `medication_types` id Sparky shows. */
const SYNCED_MEDICATION_FORMS: Record<string, string> = {
  capsule: 'capsule',
  cream: 'cream',
  device: 'other',
  drops: 'drops',
  foam: 'cream',
  gel: 'cream',
  inhaler: 'inhaler',
  injection: 'injection',
  liquid: 'liquid',
  lotion: 'cream',
  ointment: 'cream',
  patch: 'patch',
  powder: 'powder',
  spray: 'nasal_spray',
  suppository: 'suppository',
  tablet: 'tablet',
  topical: 'cream',
  unknown: 'other',
};

/** Apple's log status → the status Sparky stores. */
const SYNCED_DOSE_STATUS: Record<string, 'taken' | 'skipped' | 'snoozed'> = {
  taken: 'taken',
  skipped: 'skipped',
  snoozed: 'snoozed',
};

function syncedString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * One medication from a health store.
 *
 * The goal is a list the person can use without retyping it, not a second
 * source of truth: the row is created without schedules (Apple shares no
 * times and already sends its own reminders), and a later sync only follows
 * the archive state while keeping every Sparky-side field as the person set
 * it. See `upsertSyncedMedication`.
 */
const syncedMedicationHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const sourceId = syncedString(entry.source_id);
    const name = syncedString(entry.name);
    if (!sourceId || !name) {
      return {
        status: 'error',
        error: 'Invalid Medication entry: name and source_id are required.',
      };
    }
    const generalForm = syncedString(entry.general_form) ?? 'unknown';
    try {
      const medication = await medicationRepository.upsertSyncedMedication(
        ctx.userId,
        {
          source: SYNCED_MEDICATION_SOURCE,
          source_id: sourceId,
          name,
          display_name: syncedString(entry.nickname),
          // Only used when the row is created; an existing row keeps its form.
          type_id: SYNCED_MEDICATION_FORMS[generalForm] ?? 'other',
          rxnorm_rxcui: syncedString(entry.rxnorm_rxcui),
          // Apple archives a finished medication; the sync follows that.
          is_active: entry.is_archived !== true,
          has_schedule: entry.has_schedule === true,
        }
      );
      return { status: 'success', data: medication };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        status: 'error',
        error: `Failed to process Medication entry: ${message}`,
      };
    }
  },
};

/**
 * Doses logged in a health store, in one batch.
 *
 * The medication is resolved first (the app sends medications before doses),
 * then the dose is written by its provider record id. A dose the person also
 * logged by hand within {@link SYNCED_DOSE_MERGE_WINDOW_MINUTES} is the same
 * intake: the repository keeps that manual row and records the Apple sample on
 * it, so a later time edit cannot import the sample again and a supplement's
 * nutrients are never counted twice. `not_logged` (Apple's undo) removes the
 * row the earlier sync wrote.
 */
const syncedMedicationDoseHandleBatch: HandleBatchFn = async (
  preparedEntries,
  ctx
) => {
  const outcomes: HandlerOutcome[] = new Array(preparedEntries.length);
  const medicationCache = new Map<
    string,
    Promise<SyncedMedicationRow | null>
  >();

  const resolveMedication = (
    conceptId: string,
    displayName: string | null
  ): Promise<SyncedMedicationRow | null> => {
    let pending = medicationCache.get(conceptId);
    if (!pending) {
      pending = (async () => {
        const found = await medicationRepository.findSyncedMedication(
          ctx.userId,
          SYNCED_MEDICATION_SOURCE,
          conceptId
        );
        if (found) return found;
        // A partial sync can deliver a dose before its medication. The event's
        // own display name is enough to create the row; a later Medication
        // record links to it by this same concept id.
        if (!displayName) return null;
        return medicationRepository.upsertSyncedMedication(ctx.userId, {
          source: SYNCED_MEDICATION_SOURCE,
          source_id: conceptId,
          name: displayName,
          display_name: null,
          type_id: null,
          rxnorm_rxcui: null,
          is_active: true,
          has_schedule: false,
          is_fallback: true,
        });
      })();
      medicationCache.set(conceptId, pending);
    }
    return pending;
  };

  for (let index = 0; index < preparedEntries.length; index++) {
    const prepared = preparedEntries[index];
    const entry = prepared.entry;
    const sourceId = syncedString(entry.source_id);
    const conceptId = syncedString(entry.medication_source_id);
    const rawStatus = syncedString(entry.log_status);

    if (!sourceId || !conceptId || !rawStatus) {
      outcomes[index] = {
        status: 'error',
        error:
          'Invalid MedicationDose entry: medication_source_id, log_status and source_id are required.',
      };
      continue;
    }

    // A reminder the person never answered, or that the system could not
    // deliver, is not a dose.
    if (
      rawStatus === 'not_interacted' ||
      rawStatus === 'notification_not_sent'
    ) {
      outcomes[index] = {
        status: 'skipped',
        reason: `Reminder status '${rawStatus}' is not a logged dose.`,
      };
      continue;
    }

    // The person undid the dose in the health store, so the row goes too.
    if (rawStatus === 'not_logged') {
      try {
        await medicationEntryRepository.deleteSyncedEntry(
          ctx.userId,
          SYNCED_MEDICATION_SOURCE,
          sourceId
        );
        outcomes[index] = {
          status: 'success',
          data: { deleted: true, source_id: sourceId },
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        outcomes[index] = {
          status: 'error',
          error: `Failed to remove MedicationDose entry: ${message}`,
        };
      }
      continue;
    }

    const mappedStatus = SYNCED_DOSE_STATUS[rawStatus];
    if (!mappedStatus) {
      outcomes[index] = {
        status: 'error',
        error: `Unknown MedicationDose log_status '${rawStatus}'.`,
      };
      continue;
    }

    const takenAtRaw =
      syncedString(entry.taken_at) ??
      (prepared.entryTimestamp !== '' ? prepared.entryTimestamp : null);
    const takenAtMs = takenAtRaw ? Date.parse(takenAtRaw) : Number.NaN;
    if (!takenAtRaw || !Number.isFinite(takenAtMs)) {
      outcomes[index] = {
        status: 'error',
        error: 'Invalid MedicationDose entry: a valid taken_at is required.',
      };
      continue;
    }

    const scheduledRaw = syncedString(entry.scheduled_for);
    const scheduledFor =
      scheduledRaw && Number.isFinite(Date.parse(scheduledRaw))
        ? scheduledRaw
        : null;
    const scheduleType = syncedString(entry.schedule_type) ?? 'scheduled';
    const status =
      mappedStatus === 'taken' && scheduleType === 'as_needed'
        ? 'prn_taken'
        : mappedStatus;

    try {
      const medication = await resolveMedication(
        conceptId,
        syncedString(entry.medication_name)
      );
      if (!medication) {
        outcomes[index] = {
          status: 'skipped',
          reason:
            'Skipped a dose whose medication is not among the shared Apple Health medications.',
        };
        continue;
      }

      const quantity = Number(entry.dose_quantity);
      const hasProviderQuantity = Number.isFinite(quantity) && quantity > 0;
      const providerUnit = syncedString(entry.dose_unit);
      const doseAmount = hasProviderQuantity
        ? quantity
        : (medication.dose_amount ?? null);
      const result = await medicationEntryRepository.upsertSyncedEntry(
        ctx.userId,
        {
          medication_id: medication.id,
          status,
          taken_at: new Date(takenAtMs).toISOString(),
          scheduled_for: scheduledFor,
          entry_date: prepared.parsedDate,
          med_name_snapshot: medication.display_name || medication.name || null,
          dose_amount_snapshot: doseAmount,
          dose_amount_from_provider: hasProviderQuantity,
          dose_unit_snapshot: providerUnit ?? medication.dose_unit ?? null,
          dose_unit_from_provider: providerUnit !== null,
          // A supplement's payload is per serving, so its imported doses keep
          // the day's nutrient total correct.
          nutrients_snapshot: medication.is_supplement
            ? (medication.nutrients ?? null)
            : null,
          notes: null,
          source: SYNCED_MEDICATION_SOURCE,
          source_id: sourceId,
        }
      );
      // A manual dose within ten minutes is kept by the repository, which
      // also records this Apple sample on it. That row has no source_id.
      const keptManual = result?.source_id !== sourceId;
      outcomes[index] = keptManual
        ? { status: 'skipped', reason: 'Dose already logged in SparkyFitness.' }
        : { status: 'success', data: result };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      outcomes[index] = {
        status: 'error',
        error: `Failed to process MedicationDose entry: ${message}`,
      };
    }
  }

  return outcomes;
};

const syncedMedicationDoseHandler: HealthTypeHandler = {
  async handle(entry, ctx) {
    const [outcome] = await syncedMedicationDoseHandleBatch(
      [
        {
          entry,
          parsedDate: ctx.parsedDate,
          entryTimestamp: ctx.entryTimestamp,
          entryHour: ctx.entryHour,
        },
      ],
      ctx
    );
    return outcome;
  },
  handleBatch: syncedMedicationDoseHandleBatch,
};

// ── Registry ────────────────────────────────────────────────────────────────

// Handlers keyed by canonical type name.
export const HEALTH_TYPE_HANDLERS: Record<string, HealthTypeHandler> = {
  steps: stepsHandler,
  water: waterHandler,
  active_calories: activeCaloriesHandler,
  total_calories: totalCaloriesHandler,
  weight: weightHandler,
  body_fat: bodyFatHandler,
  height: heightHandler,
  neck: neckHandler,
  waist: waistHandler,
  hips: hipsHandler,
  muscle_mass_kg: muscleMassHandler,
  bone_mass_kg: boneMassHandler,
  body_water_percentage: bodyWaterHandler,
  body_water_mass: bodyWaterMassHandler,
  bmr: bmrHandler,
  SleepSession: sleepSessionHandler,
  Stress: stressHandler,
  Workout: workoutHandler,
  Nutrition: nutritionHandler,
  sleep_entry: sleepEntryHandler,
  Mood: moodHandler,
  MindfulnessSession: mindfulnessHandler,
  Toothbrushing: toothbrushingHandler,
  resting_heart_rate: restingHeartRateHandler,
  vo2_max: vo2MaxHandler,
  skin_temperature: skinTemperatureHandler,
  blood_pressure_systolic: bloodPressureHandler,
  blood_pressure_diastolic: bloodPressureHandler,
  Medication: syncedMedicationHandler,
  MedicationDose: syncedMedicationDoseHandler,
};

// Lookup-only normalization of incoming type spellings to canonical handler
// keys. Handlers still receive and echo the raw incoming type (e.g. in
// detail_type), so this must never rewrite the entry itself.
export const TYPE_ALIASES: Record<string, string> = {
  step: 'steps',
  'Active Calories': 'active_calories',
  ActiveCaloriesBurned: 'active_calories',
  TotalCaloriesBurned: 'total_calories',
  body_fat_percentage: 'body_fat',
  // Health Connect spellings for bone mass; both already arrive in kg.
  // LeanBodyMass is deliberately absent — it is not muscle mass and stays a
  // custom measurement.
  bone_mass: 'bone_mass_kg',
  BoneMass: 'bone_mass_kg',
  muscle_mass: 'muscle_mass_kg',
  // Health Connect body water is a mass (kg); converted to a percentage.
  BodyWaterMass: 'body_water_mass',
  Height: 'height',
  basal_metabolic_rate: 'bmr',
  BasalMetabolicRate: 'bmr',
  resting_energy: 'bmr',
  ExerciseSession: 'Workout',
  mood: 'Mood',
  MindfulSession: 'MindfulnessSession',
  mindfulness_session: 'MindfulnessSession',
  mindfulness: 'MindfulnessSession',
  mindful: 'MindfulnessSession',
  ToothbrushingEvent: 'Toothbrushing',
  HKCategoryTypeIdentifierToothbrushingEvent: 'Toothbrushing',
  toothbrushing: 'Toothbrushing',
  RestingHeartRate: 'resting_heart_rate',
  Vo2Max: 'vo2_max',
  SkinTemperature: 'skin_temperature',
};

/**
 * Returns the handler for a raw incoming type string, or undefined when the
 * type has no dedicated handler (callers fall back to
 * customMeasurementHandler).
 */
export function resolveHandler(type: unknown): HealthTypeHandler | undefined {
  if (typeof type !== 'string') {
    return undefined;
  }
  const canonical = TYPE_ALIASES[type] ?? type;
  return HEALTH_TYPE_HANDLERS[canonical];
}
