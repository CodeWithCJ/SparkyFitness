import { z } from 'zod';
import {
  checkInWeight,
  checkInBodyFat,
} from '../../../schemas/measurementSchemas.js';
import {
  MIN_MEASURED_BMR_KCAL,
  MAX_MEASURED_BMR_KCAL,
} from '@workspace/shared';
import {
  dateSchema,
  optionalDateSchema,
  weightUnitEnum,
  heightUnitEnum,
  measurementsUnitEnum,
  fastingStatusEnum,
  uuidSchema,
  flagSchema,
  withDayNote,
} from './common.js';

// Fields get_biometrics_history can return, named like log_biometrics' params.
export const BIOMETRIC_METRICS = [
  'weight',
  'height',
  'neck',
  'waist',
  'hips',
  'steps',
  'body_fat',
  'muscle_mass',
  'bone_mass',
  'body_water',
  'bmr',
  'resting_heart_rate',
] as const;

// Stored column names models copy from older output, and common shorthands.
const METRIC_ALIASES: Record<string, string> = {
  body_fat_percentage: 'body_fat',
  bodyfat: 'body_fat',
  muscle_mass_kg: 'muscle_mass',
  bone_mass_kg: 'bone_mass',
  body_water_percentage: 'body_water',
  rhr: 'resting_heart_rate',
  resting_hr: 'resting_heart_rate',
};

// Limits checked before any normalizing, so an oversized value is rejected
// without being scanned: the published input type caps the string, the array
// and its items; parseMetrics caps what a comma split of the string yields.
// Twelve metrics with spacing and quotes fit easily.
const METRICS_MAX_CHARS = 1000;
const METRICS_MAX_ENTRIES = BIOMETRIC_METRICS.length * 2;
const METRIC_NAME_MAX_CHARS = 64;
// Not a metric name, so the enum rejects it and lists the valid ones.
const METRICS_TOO_LONG = 'metrics_value_too_long';

const WRAPPING_CHARS = new Set(['"', "'", '[', ']']);

// Quotes and brackets left around a name by a half-parsed JSON array, removed
// in one pass from each end.
function stripWrapping(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && WRAPPING_CHARS.has(text[start]!)) start++;
  while (end > start && WRAPPING_CHARS.has(text[end - 1]!)) end--;
  return text.slice(start, end);
}

function metricName(item: string): string {
  if (item.length > METRIC_NAME_MAX_CHARS) return METRICS_TOO_LONG;
  const name = stripWrapping(item.trim())
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (Object.hasOwn(METRIC_ALIASES, name)) return METRIC_ALIASES[name]!;
  // "weights", "steps" vs "step": fold a plural onto a known name.
  const known = BIOMETRIC_METRICS as readonly string[];
  if (!known.includes(name) && known.includes(name.replace(/s$/, ''))) {
    return name.replace(/s$/, '');
  }
  if (!known.includes(name) && known.includes(`${name}s`)) return `${name}s`;
  return name;
}

// Models send one string ("weight, body_fat"), a JSON-encoded array, or an
// array. Blank or empty means no filter.
function parseMetrics(value: unknown): unknown {
  if (value === null) return undefined;
  let list: unknown = value;
  if (typeof value === 'string') {
    const text = value.trim();
    if (text.startsWith('[')) {
      try {
        list = JSON.parse(text);
      } catch {
        list = text.split(',');
      }
    } else {
      list = text.split(',');
    }
  }
  if (!Array.isArray(list)) return list;
  if (list.length > METRICS_MAX_ENTRIES) return [METRICS_TOO_LONG];
  const names = list.map((item) =>
    typeof item === 'string' ? metricName(item) : item
  );
  const filled = names.filter((name) => name !== '');
  return filled.length > 0 ? [...new Set(filled)] : undefined;
}

// null or "" from a model means "not set".
const blankToUndefined = (value: unknown) =>
  value === null || (typeof value === 'string' && value.trim() === '')
    ? undefined
    : value;

// Published as a string or an array, so a client that checks the declared
// type before calling accepts both forms; both end as the same enum array.
const biometricMetricsSchema = z
  .union([
    z.string().max(METRICS_MAX_CHARS),
    z.array(z.string().max(METRIC_NAME_MAX_CHARS)).max(METRICS_MAX_ENTRIES),
  ])
  .nullish()
  .transform(parseMetrics)
  .pipe(z.array(z.enum(BIOMETRIC_METRICS)).optional())
  .describe(
    `Only these standard fields (${BIOMETRIC_METRICS.join(', ')}) and the days that have one of them; custom metrics then only with include_custom. An array or one comma-separated string`
  );

// True when a metrics value reads as "no filter" (missing, null, "", [] or
// "[]"), so the key can be dropped before the action is chosen.
export function metricsUnset(value: unknown): boolean {
  const parsed = biometricMetricsSchema.safeParse(value);
  return parsed.success && parsed.data === undefined;
}

const includeCustomSchema = flagSchema.describe(
  'get_biometrics_history / list_checkin_diary: also list custom metric values that came from a health app, device or import (HealthKit, Health Connect, Garmin, ...). Off by default'
);

// null or "" means "not set"; a digit string becomes a number. Anything else
// (true, [2], "2.5") is left for the number check to reject, never coerced.
const pageCount = (value: unknown) => {
  const blank = blankToUndefined(value);
  return typeof blank === 'string' && /^\s*\d+\s*$/.test(blank)
    ? Number(blank)
    : blank;
};

const historyLimitSchema = z
  .preprocess(pageCount, z.number().int().min(1).max(366).optional())
  .describe('Days per page (1-366, default 60)');

const historyOffsetSchema = z
  .preprocess(pageCount, z.number().int().min(0).optional())
  .describe('Days to skip, from the newest (default 0)');

const logBiometricsSchema = z
  .object({
    action: z.literal('log_biometrics'),
    entry_date: dateSchema,
    weight: checkInWeight.optional().describe('Weight value'),
    weight_unit: weightUnitEnum
      .optional()
      .describe('Unit for weight (defaults to kg)'),
    steps: z.coerce
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Daily step count'),
    height: z.coerce.number().min(0).optional().describe('Height value'),
    height_unit: heightUnitEnum.optional().describe('Unit for height'),
    neck: z.coerce.number().min(0).optional().describe('Neck measurement'),
    waist: z.coerce.number().min(0).optional().describe('Waist measurement'),
    hips: z.coerce.number().min(0).optional().describe('Hips measurement'),
    measurements_unit: measurementsUnitEnum
      .optional()
      .describe('Unit for body measurements'),
    body_fat: checkInBodyFat.optional().describe('Body fat percentage'),
    // Smart-scale composition. The masses follow weight_unit like weight does;
    // body_water is a percentage and is never unit-converted.
    muscle_mass: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Muscle mass (uses weight_unit)'),
    bone_mass: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Bone mass (uses weight_unit)'),
    body_water: z.coerce
      .number()
      .min(0)
      .max(100)
      .optional()
      .describe('Body water percentage'),
    bmr: z.coerce
      .number()
      .min(MIN_MEASURED_BMR_KCAL)
      .max(MAX_MEASURED_BMR_KCAL)
      .optional()
      .describe('Basal Metabolic Rate (BMR) in kcal'),
  })
  .strict();

const logCustomMetricSchema = z
  .object({
    action: z.literal('log_custom_metric'),
    category_name: z
      .string()
      .min(1)
      .max(200)
      .describe("Name of the custom category (e.g., 'Blood Pressure')"),
    value: z
      .union([z.string(), z.coerce.number()])
      .describe('The value to record'),
    unit: z.string().max(50).optional().describe('Unit for the recorded value'),
    notes: z
      .string()
      .max(2000)
      .optional()
      .describe('Optional notes for the entry'),
    entry_date: dateSchema,
  })
  .strict();

const listCategoriesSchema = z
  .object({
    action: z.literal('list_categories'),
  })
  .strict();

const createCategorySchema = z
  .object({
    action: z.literal('create_category'),
    category_name: z
      .string()
      .min(1)
      .max(200)
      .describe('Name of the custom category'),
    unit: z
      .string()
      .max(50)
      .optional()
      .describe("Unit for the new category (e.g., 'kg', 'ml')"),
    data_type: z
      .enum(['numeric', 'boolean'])
      .optional()
      .describe(
        "Type of data: 'numeric' for measurements, 'boolean' for habits (defaults to 'numeric')"
      ),
  })
  .strict();

const logMoodSchema = z
  .object({
    action: z.literal('log_mood'),
    mood_value: z.coerce
      .number()
      .int()
      .min(1)
      .max(10)
      .optional()
      .describe(
        'Mood score (1-10). Optional; omit if the user did not give one. ' +
          'Converted to the stored 10-100 scale on write -- do not widen this ' +
          'range to match the column'
      ),
    energy_value: z.coerce
      .number()
      .int()
      .min(1)
      .max(5)
      .optional()
      .describe(
        'Energy 1-5 (1 = drained, 5 = energized). Optional; omit if the user did not mention it'
      ),
    focus_value: z.coerce
      .number()
      .int()
      .min(1)
      .max(5)
      .optional()
      .describe(
        'Focus 1-5 (1 = scattered, 5 = locked in). Optional; omit if the user did not mention it'
      ),
    notes: z
      .string()
      .max(2000)
      .optional()
      .describe('Optional notes about the mood'),
    mood_tags: z
      .array(z.string())
      .optional()
      .describe(
        'Optional list of mood tags/emotions (e.g. ["anxious", "tired", "sad"])'
      ),
    entry_date: dateSchema,
  })
  .strict();

const logFastingSchema = z
  .object({
    action: z.literal('log_fasting'),
    start_time: z
      .string()
      .describe('Start timestamp of the fasting window (ISO 8601)'),
    end_time: z
      .string()
      .optional()
      .describe('End timestamp of the fasting window (ISO 8601)'),
    fasting_status: fastingStatusEnum
      .optional()
      .describe('Current status of the fast'),
    fasting_type: z
      .string()
      .max(50)
      .optional()
      .describe("Type of fasting (e.g., 'Intermittent')"),
  })
  .strict();

const listFastingSchema = z
  .object({
    action: z.literal('list_fasting'),
    limit: z
      .preprocess(pageCount, z.number().int().min(1).max(50).optional())
      .describe('Fasts per page (1-50, default 20)'),
    offset: z
      .preprocess(pageCount, z.number().int().min(0).optional())
      .describe('Fasts to skip, from the newest (default 0)'),
  })
  .strict();

const updateFastingSchema = z
  .object({
    action: z.literal('update_fasting'),
    fast_id: uuidSchema,
    start_time: z.string().optional(),
    end_time: z.string().optional(),
    fasting_status: z.enum(['COMPLETED', 'CANCELLED']).optional(),
    fasting_type: z.string().max(50).optional(),
  })
  .strict();

const deleteFastingSchema = z
  .object({
    action: z.literal('delete_fasting'),
    fast_id: uuidSchema,
  })
  .strict();

const logSleepSchema = z
  .object({
    action: z.literal('log_sleep'),
    entry_date: dateSchema,
    duration_seconds: z.coerce
      .number()
      .min(0)
      .optional()
      .describe('Total sleep duration in seconds'),
    sleep_score: z.coerce
      .number()
      .int()
      .min(0)
      .max(100)
      .optional()
      .describe('Sleep quality score (0-100)'),
    bedtime: z.string().optional().describe('Bedtime timestamp (ISO 8601)'),
    wake_time: z.string().optional().describe('Wake up timestamp (ISO 8601)'),
    source: z
      .string()
      .max(100)
      .optional()
      .describe("Source of data (e.g., 'manual', 'Garmin', 'Fitbit')"),
  })
  .strict();

const listCheckinDiarySchema = z
  .object({
    action: z.literal('list_checkin_diary'),
    entry_date: optionalDateSchema,
    include_custom: includeCustomSchema,
  })
  .strict();

const getFastingStatusSchema = z
  .object({
    action: z.literal('get_fasting_status'),
  })
  .strict();

const getBiometricsHistorySchema = z
  .object({
    action: z.literal('get_biometrics_history'),
    start_date: dateSchema
      .optional()
      .describe(withDayNote('Start date for the history range')),
    end_date: dateSchema
      .optional()
      .describe(withDayNote('End date for the history range')),
    metrics: biometricMetricsSchema,
    include_custom: includeCustomSchema,
    limit: historyLimitSchema,
    offset: historyOffsetSchema,
  })
  .strict();

const getCustomMetricsHistorySchema = z
  .object({
    action: z.literal('get_custom_metrics_history'),
    start_date: dateSchema
      .optional()
      .describe(withDayNote('Start date for the history range')),
    end_date: dateSchema
      .optional()
      .describe(withDayNote('End date for the history range')),
    category_name: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe('Only this custom metric (name or display name)'),
  })
  .strict();

const getOralCareSummarySchema = z
  .object({
    action: z.literal('get_oral_care_summary'),
    start_date: dateSchema
      .optional()
      .describe(withDayNote('First day (defaults to 6 days before end_date)')),
    end_date: dateSchema
      .optional()
      .describe(withDayNote('Last day (defaults to today)')),
  })
  .strict();

const logBloodPressureSchema = z
  .object({
    action: z.literal('log_blood_pressure'),
    systolic_mmhg: z.coerce.number().min(30).max(300),
    diastolic_mmhg: z.coerce.number().min(10).max(200),
    pulse_bpm: z.coerce.number().min(20).max(300).optional(),
    arm: z.enum(['left', 'right']).optional(),
    body_position: z
      .enum(['sitting', 'standing', 'lying', 'reclining'])
      .optional(),
    notes: z.string().trim().max(500).optional(),
    taken_at: z.string().datetime({ offset: true }).optional(),
    entry_date: dateSchema.optional(),
  })
  .strict();

const getBloodPressureSummarySchema = z
  .object({
    action: z.literal('get_blood_pressure_summary'),
    start_date: dateSchema
      .optional()
      .describe('First day (defaults to 29 days before end_date)'),
    end_date: dateSchema.optional().describe('Last day (defaults to today)'),
  })
  .strict();

const listImmunizationsSchema = z
  .object({
    action: z.literal('list_immunizations'),
    start_date: dateSchema
      .optional()
      .describe('Only vaccines given on or after this day'),
    end_date: dateSchema
      .optional()
      .describe('Only vaccines given on or before this day'),
  })
  .strict();

export const manageCheckinSchema = z.discriminatedUnion('action', [
  logBiometricsSchema,
  logCustomMetricSchema,
  listCategoriesSchema,
  createCategorySchema,
  logMoodSchema,
  logFastingSchema,
  listFastingSchema,
  updateFastingSchema,
  deleteFastingSchema,
  logSleepSchema,
  listCheckinDiarySchema,
  getFastingStatusSchema,
  getBiometricsHistorySchema,
  getCustomMetricsHistorySchema,
  getOralCareSummarySchema,
  logBloodPressureSchema,
  getBloodPressureSummarySchema,
  listImmunizationsSchema,
]);

export type ManageCheckinInput = z.infer<typeof manageCheckinSchema>;

// Flat input shape published to the LLM as `inputSchema`. See comment on
// manageFoodInput in ./food.js for the rationale. Runtime validation still
// uses manageCheckinSchema in the tool handler via safeParse.
export const manageCheckinInput = z.object({
  action: z
    .enum([
      'log_biometrics',
      'log_custom_metric',
      'list_categories',
      'create_category',
      'log_mood',
      'log_fasting',
      'list_fasting',
      'update_fasting',
      'delete_fasting',
      'log_sleep',
      'list_checkin_diary',
      'get_fasting_status',
      'get_biometrics_history',
      'get_custom_metrics_history',
      'get_oral_care_summary',
      'log_blood_pressure',
      'get_blood_pressure_summary',
      'list_immunizations',
    ])
    .optional()
    .describe('Action to perform; see tool description for per-action fields.'),
  entry_date: dateSchema
    .optional()
    .describe(withDayNote('Date for the entry (YYYY-MM-DD)')),
  // Unpublished, it would be dropped and the call would fall back to today.
  date: dateSchema.optional().describe(withDayNote('Same as entry_date')),
  // biometrics
  weight: checkInWeight.optional().describe('Weight value'),
  weight_unit: weightUnitEnum
    .optional()
    .describe('Unit for weight (defaults to kg)'),
  steps: z.coerce.number().int().min(0).optional().describe('Daily step count'),
  height: z.coerce.number().min(0).optional().describe('Height value'),
  height_unit: heightUnitEnum.optional().describe('Unit for height'),
  neck: z.coerce.number().min(0).optional().describe('Neck measurement'),
  waist: z.coerce.number().min(0).optional().describe('Waist measurement'),
  hips: z.coerce.number().min(0).optional().describe('Hips measurement'),
  measurements_unit: measurementsUnitEnum
    .optional()
    .describe('Unit for body measurements'),
  body_fat: checkInBodyFat.optional().describe('Body fat percentage'),
  muscle_mass: z.coerce
    .number()
    .min(0)
    .optional()
    .describe('Muscle mass (uses weight_unit)'),
  bone_mass: z.coerce
    .number()
    .min(0)
    .optional()
    .describe('Bone mass (uses weight_unit)'),
  body_water: z.coerce
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe('Body water percentage'),
  // custom metrics / categories
  category_name: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe('Name of the custom category'),
  value: z
    .union([z.string(), z.coerce.number()])
    .optional()
    .describe('Value to record (numeric or string)'),
  unit: z.string().max(50).optional().describe('Unit for the recorded value'),
  notes: z.string().max(2000).optional().describe('Optional notes'),
  data_type: z
    .enum(['numeric', 'boolean'])
    .optional()
    .describe('Type of data for create_category'),
  // mood
  mood_value: z.coerce
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe(
      'Mood score (1-10). Optional; omit if the user did not give one. Converted to the stored 10-100 scale'
    ),
  energy_value: z.coerce
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .describe(
      'Energy 1-5 (1 = drained, 5 = energized). Optional; omit if the user did not mention it'
    ),
  focus_value: z.coerce
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .describe(
      'Focus 1-5 (1 = scattered, 5 = locked in). Optional; omit if the user did not mention it'
    ),
  mood_tags: z
    .array(z.string())
    .optional()
    .describe(
      'Optional mood tags for log_mood (e.g. ["anxious", "tired", "sad"])'
    ),
  // blood pressure
  systolic_mmhg: z.coerce
    .number()
    .min(30)
    .max(300)
    .optional()
    .describe('Systolic blood pressure in mmHg (log_blood_pressure)'),
  diastolic_mmhg: z.coerce
    .number()
    .min(10)
    .max(200)
    .optional()
    .describe('Diastolic blood pressure in mmHg (log_blood_pressure)'),
  pulse_bpm: z.coerce
    .number()
    .min(20)
    .max(300)
    .optional()
    .describe('Pulse in bpm taken with the reading (log_blood_pressure)'),
  arm: z
    .enum(['left', 'right'])
    .optional()
    .describe('Arm the reading was taken on (log_blood_pressure)'),
  body_position: z
    .enum(['sitting', 'standing', 'lying', 'reclining'])
    .optional()
    .describe('Body position during the reading (log_blood_pressure)'),
  taken_at: z
    .string()
    .optional()
    .describe(
      'When the reading was taken (ISO 8601 with offset); defaults to now, or noon of entry_date'
    ),
  // fasting
  fast_id: z
    .string()
    .optional()
    .describe('Fast ID from list_fasting (update_fasting, delete_fasting)'),
  start_time: z
    .string()
    .optional()
    .describe('Start timestamp (ISO 8601) — for log_fasting, update_fasting'),
  end_time: z
    .string()
    .optional()
    .describe('End timestamp (ISO 8601) — for log_fasting, update_fasting'),
  fasting_status: fastingStatusEnum
    .optional()
    .describe('Fasting session status'),
  fasting_type: z
    .string()
    .max(50)
    .optional()
    .describe("Type of fasting (e.g., 'Intermittent')"),
  // sleep
  duration_seconds: z.coerce
    .number()
    .min(0)
    .optional()
    .describe('Total sleep duration in seconds'),
  sleep_score: z.coerce
    .number()
    .int()
    .min(0)
    .max(100)
    .optional()
    .describe('Sleep quality score (0-100)'),
  bedtime: z.string().optional().describe('Bedtime timestamp (ISO 8601)'),
  wake_time: z.string().optional().describe('Wake-up timestamp (ISO 8601)'),
  source: z
    .string()
    .max(100)
    .optional()
    .describe("Source of data (e.g., 'manual', 'Garmin')"),
  // history range
  start_date: dateSchema
    .optional()
    .describe(withDayNote('Start date for the history range')),
  end_date: dateSchema
    .optional()
    .describe(withDayNote('End date for the history range')),
  // get_biometrics_history / list_checkin_diary
  metrics: biometricMetricsSchema,
  include_custom: includeCustomSchema,
  limit: historyLimitSchema.describe(
    'Days per page (1-366, default 60), or fasts for list_fasting (max 50, default 20)'
  ),
  offset: historyOffsetSchema.describe(
    'Days to skip, from the newest (default 0), or fasts for list_fasting (default 0)'
  ),
});
