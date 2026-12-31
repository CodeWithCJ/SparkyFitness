import { addLog } from '../LogService';
import { attachWorkoutTelemetry } from '../shared/workoutTelemetryPayload';
import {
  TransformedExerciseSession,
  TransformedMindfulnessSession,
  TransformedNutritionEntry,
  TransformedSkinTemperatureRecord,
  SparkyMealType,
  AggregatedSleepSession,
  RecordTimezoneMetadata,
  SleepStageType,
  HEALTH_CONNECT_SOURCE,
} from '../../types/healthRecords';
import { toLocalDateString } from '../../utils/dateUtils';
import { BODY_CLIENT_RECORD_PREFIX } from '../shared/bodyWriteback';
import { VO2_CLIENT_RECORD_PREFIX } from '../shared/vo2Writeback';
import {
  instantToDayWithOffset,
  isDayString,
  type MindfulnessSessionType,
} from '@workspace/shared';
import {
  BLOOD_GLUCOSE_MG_DL_PER_MMOL_L,
  createBloodPressureTransformer,
  createGetDateString,
  createHydrationTransformer,
  createTransformHealthRecords,
  extractDirectValue,
  extractNestedValue,
  HC_NUTRIENT_COLUMNS,
  tidyNumber,
  type DirectTransformer,
  type ValueTransformer,
} from '../shared/dataTransformation';

// Moved to the shared transformer module; re-exported for existing importers
// (the writeback mappers on both platforms).
export {
  G_TO_MG,
  G_TO_MCG,
  tidyNumber,
  HC_NUTRIENT_COLUMNS,
} from '../shared/dataTransformation';

// ============================================================================
// Own-app exclusion (read/write feedback-loop guard)
// ============================================================================

// Health Connect returns records written by *this* app too. If writeback is on,
// re-importing them would duplicate diary entries (and compound every sync). Per
// Google's guidance we skip records whose dataOrigin is our own package. The
// package name is injected from the service layer (setOwnPackageName) so this
// pure module needs no expo-application import.
/** Every clientRecordId exercise write-back (#1750) writes starts with this. */
// The 'sparky-' namespace of writebackMappers' SPARKY_CLIENT_RECORD_PREFIX
// (spelled out here because writebackMappers imports this module).
export const EXERCISE_CLIENT_RECORD_PREFIX = 'sparky-exercise-';

/**
 * True for a record exercise write-back wrote, by its client record id. The
 * read side skips these (the diary session they came from is already in
 * Sparky). Matched by id rather than this app's package, because the dev seed
 * tool also writes sessions from this app and those must still be imported.
 */
export const isOwnWrittenExerciseRecord = (rec: unknown): boolean => {
  const id = (rec as { metadata?: { clientRecordId?: unknown } } | null)
    ?.metadata?.clientRecordId;
  return typeof id === 'string' && id.startsWith(EXERCISE_CLIENT_RECORD_PREFIX);
};

/**
 * True for a record body measurement write-back (#2465) wrote, by its client
 * record id. The read side skips these: the value came from the check-in. Matched
 * by id rather than this app's package, as the dev seed tool writes body records too.
 */
export const isOwnWrittenBodyRecord = (rec: unknown): boolean => {
  const id = (rec as { metadata?: { clientRecordId?: unknown } } | null)
    ?.metadata?.clientRecordId;
  return typeof id === 'string' && id.startsWith(BODY_CLIENT_RECORD_PREFIX);
};

/**
 * True for a record estimated VO2 max write-back wrote, by its client record id.
 * The read side skips these: the value is a model estimate, never a device
 * reading, and would otherwise return as one. Matched by id rather than this
 * app's package, as the dev seed tool writes records from the same package.
 */
export const isOwnWrittenVo2Record = (rec: unknown): boolean => {
  const id = (rec as { metadata?: { clientRecordId?: unknown } } | null)
    ?.metadata?.clientRecordId;
  return typeof id === 'string' && id.startsWith(VO2_CLIENT_RECORD_PREFIX);
};

let ownPackageName: string | null = null;
export const getOwnPackageName = (): string | null => ownPackageName;
export const setOwnPackageName = (pkg: string | null): void => {
  ownPackageName = pkg;
};

const isOwnRecord = (rec: Record<string, unknown>): boolean => {
  if (!ownPackageName) return false;
  const dataOrigin = (rec.metadata as { dataOrigin?: string } | undefined)
    ?.dataOrigin;
  return dataOrigin === ownPackageName;
};

// ============================================================================
// Transformer Infrastructure
// ============================================================================

// Wrapper for toLocalDateString that handles unknown input and errors
const getDateString = createGetDateString('[HealthConnectService]');

// Try multiple date fields in order of preference
const extractDate = (
  rec: Record<string, unknown>,
  ...fields: string[]
): string | null => {
  for (const field of fields) {
    const date = getDateString(rec[field]);
    if (date) return date;
  }
  return null;
};

// ============================================================================
// Timezone Metadata Extraction
// ============================================================================

/**
 * Extract UTC offset from Health Connect zone offset fields.
 * Instantaneous records use zoneOffset. Intervals carry startZoneOffset/endZoneOffset.
 * Defaults to startZoneOffset; direct transformers (e.g., SleepSession) can override
 * to use endZoneOffset for wake-based day derivation.
 */
export const extractTimezoneMetadata = (
  rec: Record<string, unknown>,
  preferEnd = false
): RecordTimezoneMetadata => {
  const instantOffset = (
    rec.zoneOffset as { totalSeconds?: number } | undefined
  )?.totalSeconds;
  if (
    rec.time &&
    typeof instantOffset === 'number' &&
    Number.isFinite(instantOffset)
  ) {
    return { record_utc_offset_minutes: Math.round(instantOffset / 60) };
  }
  const preferred = preferEnd ? 'endZoneOffset' : 'startZoneOffset';
  const fallback = preferEnd ? 'startZoneOffset' : 'endZoneOffset';

  const offset = rec[preferred] as { totalSeconds?: number } | undefined;
  if (offset?.totalSeconds != null) {
    return { record_utc_offset_minutes: Math.round(offset.totalSeconds / 60) };
  }

  const fallbackOffset = rec[fallback] as { totalSeconds?: number } | undefined;
  if (fallbackOffset?.totalSeconds != null) {
    return {
      record_utc_offset_minutes: Math.round(fallbackOffset.totalSeconds / 60),
    };
  }

  return {};
};

// ============================================================================
// Robust Value Extractor - for records with multiple possible field formats
// ============================================================================

interface RobustExtractorConfig {
  // Array of extraction strategies to try in order
  valueStrategies: ((rec: Record<string, unknown>) => number | null)[];
  // Date fields to try in order
  dateFields: string[];
  // Validation function for the extracted value
  validateValue?: (value: number) => boolean;
  // Log label for debugging
  logLabel: string;
}

const createRobustTransformer = (
  config: RobustExtractorConfig
): ValueTransformer => {
  return (rec, _metricConfig, index) => {
    // Log sample record for debugging on first record
    if (index === 0) {
      addLog(
        `[Transform] ${config.logLabel} sample keys: ${Object.keys(rec).join(', ')}`,
        'DEBUG'
      );
    }

    // Try value extraction strategies in order
    let value: number | null = null;
    for (const strategy of config.valueStrategies) {
      value = strategy(rec);
      if (value !== null) break;
    }

    // Extract date
    const date = extractDate(rec, ...config.dateFields);

    // Validate
    const isValidValue =
      value !== null &&
      !isNaN(value) &&
      (!config.validateValue || config.validateValue(value));
    const isValidDate = date !== null && date.length > 0;

    if (isValidValue && isValidDate) {
      if (index === 0) {
        addLog(`[Transform] ${config.logLabel} SUCCESS on ${date}`, 'INFO');
      }
      return { value: value!, date };
    }

    if (index === 0) {
      const issues: string[] = [];
      if (!isValidValue) issues.push('invalid value');
      if (!isValidDate) issues.push('invalid date');
      addLog(
        `[Transform] ${config.logLabel} FAILED: ${issues.join(', ')}`,
        'WARNING'
      );
    }
    return null;
  };
};

// ============================================================================
// Value Transformers - extract value and date from raw records
// ============================================================================

const VALUE_TRANSFORMERS: Record<string, ValueTransformer> = {
  // Weight-like records with nested objects
  Weight: (rec) => {
    const value = extractNestedValue(rec, 'weight', 'inKilograms');
    const date = getDateString(rec.time);
    return value !== null && date ? { value, date } : null;
  },

  Height: (rec) => {
    const value = extractNestedValue(rec, 'height', 'inMeters');
    const date = getDateString(rec.time);
    return value !== null && date ? { value, date } : null;
  },

  Distance: (rec) => {
    const value = extractNestedValue(rec, 'distance', 'inMeters');
    const date = getDateString(rec.startTime);
    return value !== null && date ? { value, date } : null;
  },

  Hydration: createHydrationTransformer(isOwnRecord, getDateString),

  BodyTemperature: (rec) => {
    const value = extractNestedValue(rec, 'temperature', 'inCelsius');
    const date = getDateString(rec.time);
    return value !== null && date ? { value, date } : null;
  },

  BasalBodyTemperature: (rec) => {
    const value = extractNestedValue(rec, 'temperature', 'inCelsius');
    const date = getDateString(rec.time);
    return value !== null && date ? { value, date } : null;
  },

  LeanBodyMass: (rec) => {
    const value = extractNestedValue(rec, 'mass', 'inKilograms');
    const date = extractDate(rec, 'time', 'startTime');
    return value !== null && date ? { value, date } : null;
  },

  BoneMass: (rec) => {
    const value = extractNestedValue(rec, 'mass', 'inKilograms');
    const date = extractDate(rec, 'time', 'startTime');
    return value !== null && date ? { value, date } : null;
  },

  BodyWaterMass: (rec) => {
    const value = extractNestedValue(rec, 'mass', 'inKilograms');
    const date = extractDate(rec, 'time', 'startTime');
    return value !== null && date ? { value, date } : null;
  },

  ElevationGained: (rec) => {
    const value = extractNestedValue(rec, 'elevation', 'inMeters');
    const date = getDateString(rec.startTime);
    return value !== null && date ? { value, date } : null;
  },

  // Direct value records
  FloorsClimbed: (rec) => {
    const value = extractDirectValue(rec, 'floors');
    const date = getDateString(rec.startTime);
    return value !== null && date ? { value, date } : null;
  },

  RespiratoryRate: (rec) => {
    const value = extractDirectValue(rec, 'rate');
    const date = extractDate(rec, 'time', 'startTime');
    return value !== null && date ? { value, date } : null;
  },

  RestingHeartRate: (rec) => {
    const value = extractDirectValue(rec, 'beatsPerMinute');
    const date = getDateString(rec.time);
    return value !== null && date ? { value, date } : null;
  },

  HeartRateVariabilityRmssd: (rec) => {
    const value = extractDirectValue(rec, 'heartRateVariabilityMillis');
    const date = getDateString(rec.time);
    return value !== null && date ? { value, date } : null;
  },

  WheelchairPushes: (rec) => {
    const value = extractDirectValue(rec, 'count');
    const date = getDateString(rec.startTime);
    return value !== null && date ? { value, date } : null;
  },

  IntermenstrualBleeding: (rec) => {
    const date = getDateString(rec.time);
    return date ? { value: 1, date } : null;
  },

  // Percentage records
  BloodAlcoholContent: (rec) => {
    const value = extractNestedValue(rec, 'percentage', 'inPercent');
    const date = getDateString(rec.time);
    return value !== null && date ? { value, date } : null;
  },

  BloodOxygenSaturation: (rec) => {
    const value = extractNestedValue(rec, 'percentage', 'inPercent');
    const date = getDateString(rec.time);
    return value !== null && date ? { value, date } : null;
  },
};

// ============================================================================
// Robust Transformers - for records with multiple possible field formats
// ============================================================================

VALUE_TRANSFORMERS['BasalMetabolicRate'] = createRobustTransformer({
  logLabel: 'BMR',
  dateFields: ['time', 'startTime', 'timestamp', 'date'],
  validateValue: (v) => v > 0 && v < 10000,
  valueStrategies: [
    (rec) =>
      extractNestedValue(rec, 'basalMetabolicRate', 'inKilocaloriesPerDay'),
    (rec) => extractNestedValue(rec, 'basalMetabolicRate', 'inCalories'),
    (rec) => extractNestedValue(rec, 'basalMetabolicRate', 'inKilocalories'),
    (rec) => {
      const bmr = rec.basalMetabolicRate;
      return typeof bmr === 'number' ? bmr : null;
    },
    (rec) => extractDirectValue(rec, 'bmr'),
    (rec) => extractDirectValue(rec, 'value'),
  ],
});

VALUE_TRANSFORMERS['BloodGlucose'] = createRobustTransformer({
  logLabel: 'BloodGlucose',
  dateFields: ['time', 'startTime', 'timestamp', 'date'],
  validateValue: (v) => v > 0,
  valueStrategies: [
    (rec) => extractNestedValue(rec, 'level', 'inMillimolesPerLiter'),
    (rec) => extractNestedValue(rec, 'bloodGlucose', 'inMillimolesPerLiter'),
    (rec) => {
      const mgDl = extractNestedValue(rec, 'level', 'inMilligramsPerDeciliter');
      return mgDl !== null ? mgDl / BLOOD_GLUCOSE_MG_DL_PER_MMOL_L : null;
    },
    (rec) => {
      const mgDl = extractNestedValue(
        rec,
        'bloodGlucose',
        'inMilligramsPerDeciliter'
      );
      return mgDl !== null ? mgDl / BLOOD_GLUCOSE_MG_DL_PER_MMOL_L : null;
    },
    (rec) => {
      const level = rec.level;
      return typeof level === 'number' ? level : null;
    },
    (rec) => extractDirectValue(rec, 'value'),
  ],
});

VALUE_TRANSFORMERS['BodyFat'] = createRobustTransformer({
  logLabel: 'BodyFat',
  dateFields: ['time', 'startTime', 'timestamp', 'date'],
  validateValue: (v) => v >= 0 && v <= 100,
  valueStrategies: [
    (rec) => extractNestedValue(rec, 'percentage', 'inPercent'),
    (rec) => {
      const pct = rec.percentage;
      return typeof pct === 'number' ? pct : null;
    },
    (rec) => extractDirectValue(rec, 'value'),
    (rec) => extractDirectValue(rec, 'bodyFat'),
    (rec) => extractNestedValue(rec, 'bodyFatPercentage', 'inPercent'),
  ],
});

VALUE_TRANSFORMERS['OxygenSaturation'] = createRobustTransformer({
  logLabel: 'OxygenSaturation',
  dateFields: ['time', 'startTime', 'timestamp', 'date'],
  validateValue: (v) => v > 0 && v <= 100,
  valueStrategies: [
    (rec) => extractNestedValue(rec, 'percentage', 'inPercent'),
    (rec) => {
      const pct = rec.percentage;
      return typeof pct === 'number' ? pct : null;
    },
    (rec) => extractDirectValue(rec, 'value'),
    (rec) => extractDirectValue(rec, 'oxygenSaturation'),
    (rec) => extractDirectValue(rec, 'spo2'),
  ],
});

VALUE_TRANSFORMERS['Vo2Max'] = createRobustTransformer({
  logLabel: 'Vo2Max',
  dateFields: ['time', 'startTime', 'timestamp', 'date'],
  validateValue: (v) => v > 0 && v < 100,
  valueStrategies: [
    (rec) => extractDirectValue(rec, 'vo2MillilitersPerMinuteKilogram'),
    (rec) => extractDirectValue(rec, 'vo2Max'),
    (rec) => extractDirectValue(rec, 'vo2'),
    (rec) => extractDirectValue(rec, 'value'),
  ],
});

// ============================================================================
// Direct Transformers - handle complex records that push directly to output
// ============================================================================

// Exercise Type Mapping — matches ExerciseType constants from react-native-health-connect
const EXERCISE_MAP: Record<number, string> = {
  0: 'Other Workout',
  1: 'Back Extension',
  2: 'Badminton',
  3: 'Barbell Shoulder Press',
  4: 'Baseball',
  5: 'Basketball',
  6: 'Bench Press',
  7: 'Bench Sit-Up',
  8: 'Biking',
  9: 'Biking (Stationary)',
  10: 'Boot Camp',
  11: 'Boxing',
  12: 'Burpee',
  13: 'Calisthenics',
  14: 'Cricket',
  15: 'Crunch',
  16: 'Dancing',
  17: 'Deadlift',
  18: 'Dumbbell Curl (Left Arm)',
  19: 'Dumbbell Curl (Right Arm)',
  20: 'Dumbbell Front Raise',
  21: 'Dumbbell Lateral Raise',
  22: 'Dumbbell Triceps Extension (Left Arm)',
  23: 'Dumbbell Triceps Extension (Right Arm)',
  24: 'Dumbbell Triceps Extension (Two Arm)',
  25: 'Elliptical',
  26: 'Exercise Class',
  27: 'Fencing',
  28: 'Football (American)',
  29: 'Football (Australian)',
  30: 'Forward Twist',
  31: 'Frisbee Disc',
  32: 'Golf',
  33: 'Guided Breathing',
  34: 'Gymnastics',
  35: 'Handball',
  36: 'High Intensity Interval Training',
  37: 'Hiking',
  38: 'Ice Hockey',
  39: 'Ice Skating',
  40: 'Jumping Jack',
  41: 'Jump Rope',
  42: 'Lat Pull-Down',
  43: 'Lunge',
  44: 'Martial Arts',
  46: 'Paddling',
  47: 'Paragliding',
  48: 'Pilates',
  49: 'Plank',
  50: 'Racquetball',
  51: 'Rock Climbing',
  52: 'Roller Hockey',
  53: 'Rowing',
  54: 'Rowing Machine',
  55: 'Rugby',
  56: 'Running',
  57: 'Running (Treadmill)',
  58: 'Sailing',
  59: 'Scuba Diving',
  60: 'Skating',
  61: 'Skiing',
  62: 'Snowboarding',
  63: 'Snowshoeing',
  64: 'Soccer',
  65: 'Softball',
  66: 'Squash',
  67: 'Squat',
  68: 'Stair Climbing',
  69: 'Stair Climbing Machine',
  70: 'Strength Training',
  71: 'Stretching',
  72: 'Surfing',
  73: 'Swimming (Open Water)',
  74: 'Swimming (Pool)',
  75: 'Table Tennis',
  76: 'Tennis',
  77: 'Upper Twist',
  78: 'Volleyball',
  79: 'Walking',
  80: 'Water Polo',
  81: 'Weightlifting',
  82: 'Wheelchair',
  83: 'Yoga',
} as const;

/**
 * EXERCISE_TYPE_OTHER_WORKOUT. Health Connect has no code for every sport —
 * bowling, padel and darts have none — so those apps write this code and put
 * the real activity in the record's `title`. It is a number, and 0 is falsy,
 * so it has to be compared explicitly rather than tested for truthiness.
 */
const EXERCISE_TYPE_OTHER_WORKOUT = 0;

// Health Connect SleepStageType constants from react-native-health-connect.
// We skip UNKNOWN values so they do not distort asleep-time totals downstream.
export const mapHealthConnectSleepStage = (
  stage: number
): SleepStageType | null => {
  switch (stage) {
    case 1:
      return 'awake';
    case 2:
      return 'asleep'; // SLEEPING: asleep, stage unspecified (#4126)
    case 3:
      return 'awake'; // OUT_OF_BED → awake
    case 4:
      return 'light';
    case 5:
      return 'deep';
    case 6:
      return 'rem';
    case 0:
      addLog('[HealthConnect] Skipping UNKNOWN sleep stage value', 'WARNING');
      return null;
    default:
      addLog(
        `[HealthConnect] Skipping unsupported sleep stage value: ${stage}`,
        'WARNING'
      );
      return null;
  }
};

// Health Connect MealType constants → Sparky meal_type slug.
// HC: BREAKFAST=1, LUNCH=2, DINNER=3, SNACK=4, UNKNOWN=0.
const mapHealthConnectMealType = (mealType: unknown): SparkyMealType => {
  switch (mealType) {
    case 1:
      return 'breakfast';
    case 2:
      return 'lunch';
    case 3:
      return 'dinner';
    case 4:
      return 'snacks';
    default:
      return 'snacks'; // UNKNOWN/0 → snacks (no neutral bucket in Sparky)
  }
};

// Health Connect MindfulnessSessionType constants → Sparky session_type.
// HC: UNKNOWN=0, MEDITATION=1, BREATHING=2, MUSIC=3, MOVEMENT=4, UNGUIDED=5.
const mapHealthConnectMindfulnessType = (
  sessionType: unknown
): MindfulnessSessionType => {
  switch (sessionType) {
    case 1:
      return 'meditation';
    case 2:
      return 'breathwork';
    case 5:
      return 'unguided';
    default:
      return 'other'; // MUSIC, MOVEMENT and UNKNOWN have no own Sparky type
  }
};

// HC's other Mass nutrients (biotin, magnesium, vitaminB12, …) are intentionally
// dropped: Sparky has no column for them, and its custom_nutrients are matched by
// name to *user-defined* nutrients with *user-chosen* units — so there's no unit
// we could store them in that would display correctly. Forwarding them would be
// fabricating both the value's unit and a name that nothing renders.

// HC's native bridge emits `{ inGrams: 0 }` / `{ inKilocalories: 0 }` for every
// nutrient a source did NOT set — it cannot distinguish "0" from "absent". So we
// treat 0 (and NaN) as "not provided" and omit it, rather than writing a wall of
// phantom zeros to the food entry. A genuinely-zero nutrient is reported as
// "unknown" rather than a misleading 0, which is the honest representation.
const extractMassGrams = (
  rec: Record<string, unknown>,
  field: string
): number | undefined => {
  const grams = (rec[field] as { inGrams?: number } | undefined)?.inGrams;
  return grams != null && !isNaN(grams) && grams > 0 ? grams : undefined;
};

// Convert grams to the target unit and strip float noise.
const convertMass = (
  grams: number | undefined,
  factor: number
): number | undefined =>
  grams != null ? tidyNumber(grams * factor) : undefined;

// Energy carries inKilocalories; some sources only populate inCalories.
const extractEnergyKcal = (
  rec: Record<string, unknown>,
  field: string
): number | undefined => {
  const energy = rec[field] as
    { inKilocalories?: number; inCalories?: number } | undefined;
  const kcal =
    energy?.inKilocalories != null && !isNaN(energy.inKilocalories)
      ? energy.inKilocalories
      : energy?.inCalories != null && !isNaN(energy.inCalories)
        ? energy.inCalories / 1000
        : undefined;
  return kcal != null && kcal > 0 ? tidyNumber(kcal) : undefined;
};

const createSeriesOrFlatTransformer =
  (field: string, nestedUnitKey: string): DirectTransformer =>
  (rec, _record, metricConfig, output) => {
    const { unit, type } = metricConfig;
    const tz = extractTimezoneMetadata(rec);
    const samples = rec.samples as
      (Record<string, unknown> & { time?: string })[] | undefined;

    if (Array.isArray(samples)) {
      for (const sample of samples) {
        if (!sample || typeof sample !== 'object') continue;
        const value = extractNestedValue(sample, field, nestedUnitKey);
        if (value === null || !Number.isFinite(value)) continue;
        const date = getDateString(sample.time ?? rec.startTime);
        if (!date) continue;
        output.push({
          value: parseFloat(value.toFixed(2)),
          type,
          date,
          unit,
          source: HEALTH_CONNECT_SOURCE,
          ...(sample.time ? { timestamp: sample.time } : {}),
          ...tz,
        });
      }
      return;
    }

    // Backward-compatible fallback for flat fixtures passing rec[field] directly.
    const value = extractNestedValue(rec, field, nestedUnitKey);
    const date = getDateString(rec.startTime);
    if (value !== null && Number.isFinite(value) && date) {
      output.push({
        value: parseFloat(value.toFixed(2)),
        type,
        date,
        unit,
        source: HEALTH_CONNECT_SOURCE,
        ...tz,
      });
    }
  };

const DIRECT_TRANSFORMERS: Record<string, DirectTransformer> = {
  Power: createSeriesOrFlatTransformer('power', 'inWatts'),

  Speed: createSeriesOrFlatTransformer('speed', 'inMetersPerSecond'),
  Nutrition: (rec, _record, _metricConfig, output) => {
    if (!rec.startTime) return;
    if (isOwnRecord(rec)) return; // don't re-import nutrition Sparky wrote

    const metadata = rec.metadata as { id?: string } | undefined;
    // Skip records without HC's stable id: the server keys idempotent re-sync on
    // it, so an id-less record would create a duplicate entry on every sync.
    if (!metadata?.id) return;

    // Send only the instant (timestamp) plus the offset metadata, never a
    // pre-bucketed day string: the server derives the calendar day from the
    // instant + offset. Sending a day string alongside a timestamp makes the
    // server parse it as UTC midnight and shift negative-offset zones to the
    // previous day.
    const entry: TransformedNutritionEntry = {
      type: 'Nutrition',
      source: HEALTH_CONNECT_SOURCE,
      // metadata.id is HC's own UUID — globally unique. (clientRecordId is set by
      // the writing app and could collide across apps, so it's not used as the key.)
      source_id: metadata?.id,
      timestamp: rec.startTime as string,
      food_name: (rec.name as string) || 'Health Connect food',
      meal_type: mapHealthConnectMealType(rec.mealType),
      ...extractTimezoneMetadata(rec),
    };

    const calories = extractEnergyKcal(rec, 'energy');
    if (calories != null) entry.calories = calories;

    for (const { hcField, column, factor } of HC_NUTRIENT_COLUMNS) {
      const value = convertMass(extractMassGrams(rec, hcField), factor);
      if (value != null) {
        (entry as unknown as Record<string, unknown>)[column] = value;
      }
    }

    output.push(entry);
  },

  HeartRate: (rec, _record, metricConfig, output) => {
    const samples = rec.samples as
      { time?: string; beatsPerMinute: number }[] | undefined;
    if (!rec.startTime || !samples) return;

    const { unit, type } = metricConfig;

    for (const sample of samples) {
      if (sample.beatsPerMinute != null && !isNaN(sample.beatsPerMinute)) {
        // Series records can span local midnight, so each sample buckets to
        // its own day rather than the record's start day.
        const date = getDateString(sample.time ?? rec.startTime);
        if (!date) continue;
        output.push({
          value: sample.beatsPerMinute,
          type,
          date,
          unit,
          source: HEALTH_CONNECT_SOURCE,
          // Lets aggregateByDay weight the daily average by time.
          ...(sample.time ? { timestamp: sample.time } : {}),
        });
      }
    }
  },

  BloodPressure: createBloodPressureTransformer(
    HEALTH_CONNECT_SOURCE,
    getDateString
  ),

  MindfulnessSession: (rec, _record, _metricConfig, output) => {
    if (!rec.startTime || !rec.endTime) return;
    if (isOwnRecord(rec)) return;

    const metadata = rec.metadata as { id?: string } | undefined;
    // The server upserts on (provider, external_id); without HC's stable id a
    // re-sync would create a duplicate session every time.
    if (!metadata?.id) return;

    const start = new Date(rec.startTime as string).getTime();
    const end = new Date(rec.endTime as string).getTime();
    if (isNaN(start) || isNaN(end)) return;
    const durationSeconds = Math.round((end - start) / 1000);
    if (durationSeconds <= 0) return;

    const title = typeof rec.title === 'string' ? rec.title.trim() : '';
    const body = typeof rec.notes === 'string' ? rec.notes.trim() : '';
    const notes = [title, body].filter(Boolean).join('\n');

    // Instant + offset only, no day string: the server derives the calendar
    // day from them (same as Nutrition).
    const session: TransformedMindfulnessSession = {
      type: 'MindfulnessSession',
      source: HEALTH_CONNECT_SOURCE,
      source_id: metadata.id,
      timestamp: rec.startTime as string,
      startTime: rec.startTime as string,
      endTime: rec.endTime as string,
      duration_seconds: durationSeconds,
      // /api/health-data rejects any type outside its complex-type list that
      // has no `value`. The handler reads duration_seconds first and only
      // falls back to value (minutes).
      value: durationSeconds / 60,
      session_type: mapHealthConnectMindfulnessType(rec.mindfulnessSessionType),
      ...(notes ? { notes } : {}),
      ...extractTimezoneMetadata(rec),
    };
    output.push(session);
  },

  SleepSession: (rec, _record, _metricConfig, output) => {
    if (!rec.startTime || !rec.endTime) return;

    const start = new Date(rec.startTime as string).getTime();
    const end = new Date(rec.endTime as string).getTime();
    if (isNaN(start) || isNaN(end)) return;

    const durationInSeconds = (end - start) / 1000;
    if (durationInSeconds <= 0) return;
    const recordDate = toLocalDateString(rec.endTime as string);

    const stages = rec.stages as
      { startTime: string; endTime: string; stage: number }[] | undefined;

    let deepSeconds = 0;
    let lightSeconds = 0;
    let remSeconds = 0;
    let awakeSeconds = 0;
    let unstagedSeconds = 0;
    let hasRecognizedStages = false;
    const stageEvents: AggregatedSleepSession['stage_events'] = [];

    if (stages && stages.length > 0) {
      for (const stage of stages) {
        const stageStart = new Date(stage.startTime).getTime();
        const stageEnd = new Date(stage.endTime).getTime();
        if (isNaN(stageStart) || isNaN(stageEnd)) continue;

        const stageDuration = (stageEnd - stageStart) / 1000;
        if (stageDuration <= 0) continue;

        const stageType = mapHealthConnectSleepStage(stage.stage);
        if (!stageType) continue;

        hasRecognizedStages = true;
        stageEvents.push({
          stage_type: stageType,
          start_time: new Date(stageStart).toISOString(),
          end_time: new Date(stageEnd).toISOString(),
          duration_in_seconds: stageDuration,
        });

        switch (stageType) {
          case 'deep':
            deepSeconds += stageDuration;
            break;
          case 'light':
            lightSeconds += stageDuration;
            break;
          case 'rem':
            remSeconds += stageDuration;
            break;
          case 'awake':
            awakeSeconds += stageDuration;
            break;
          case 'asleep':
            unstagedSeconds += stageDuration;
            break;
        }
      }
    }

    const timeAsleep = hasRecognizedStages
      ? deepSeconds + lightSeconds + remSeconds + unstagedSeconds
      : durationInSeconds;

    const sleepSession: AggregatedSleepSession = {
      type: 'SleepSession',
      source: HEALTH_CONNECT_SOURCE,
      timestamp: rec.startTime as string,
      entry_date: recordDate,
      bedtime: rec.startTime as string,
      wake_time: rec.endTime as string,
      duration_in_seconds: durationInSeconds,
      time_asleep_in_seconds: timeAsleep,
      stage_events: stageEvents,
      sleep_score: 0,
      deep_sleep_seconds: deepSeconds,
      // A session without stages says nothing about light sleep (#4126); the
      // server stores it as one unstaged "asleep" stage.
      light_sleep_seconds: lightSeconds,
      rem_sleep_seconds: remSeconds,
      awake_sleep_seconds: awakeSeconds,
      ...extractTimezoneMetadata(rec, true),
    };
    if (typeof rec.avg_overnight_hrv === 'number') {
      sleepSession.avg_overnight_hrv = rec.avg_overnight_hrv;
    }
    if (typeof rec.resting_heart_rate === 'number') {
      sleepSession.resting_heart_rate = rec.resting_heart_rate;
    }
    if (typeof rec.average_spo2_value === 'number') {
      sleepSession.average_spo2_value = rec.average_spo2_value;
    }
    if (typeof rec.lowest_spo2_value === 'number') {
      sleepSession.lowest_spo2_value = rec.lowest_spo2_value;
    }
    if (typeof rec.highest_spo2_value === 'number') {
      sleepSession.highest_spo2_value = rec.highest_spo2_value;
    }
    if (typeof rec.average_respiration_value === 'number') {
      sleepSession.average_respiration_value = rec.average_respiration_value;
    }
    if (typeof rec.lowest_respiration_value === 'number') {
      sleepSession.lowest_respiration_value = rec.lowest_respiration_value;
    }
    if (typeof rec.highest_respiration_value === 'number') {
      sleepSession.highest_respiration_value = rec.highest_respiration_value;
    }
    output.push(sleepSession);
  },

  SkinTemperature: (rec, _record, metricConfig, output) => {
    const instant =
      (typeof rec.endTime === 'string' && rec.endTime) ||
      (typeof rec.startTime === 'string' && rec.startTime) ||
      (typeof rec.time === 'string' && rec.time) ||
      null;
    if (!instant || !Number.isFinite(Date.parse(instant))) return;

    const tzMeta = extractTimezoneMetadata(rec, true);
    const date =
      tzMeta.record_utc_offset_minutes != null
        ? instantToDayWithOffset(instant, tzMeta.record_utc_offset_minutes)
        : toLocalDateString(instant);
    if (!date) return;

    // SkinTemperatureMeasurementLocation: 1 = FINGER, 2 = TOE, 3 = WRIST, 0 = UNKNOWN
    const site: TransformedSkinTemperatureRecord['site'] =
      rec.measurementLocation === 3
        ? 'wrist'
        : rec.measurementLocation === 1
          ? 'finger'
          : rec.measurementLocation === 2
            ? 'toe'
            : undefined;

    const rawId = (rec.metadata as { id?: unknown } | undefined)?.id;
    const sourceId =
      typeof rawId === 'string' && rawId.trim().length > 0
        ? rawId.trim().slice(0, 256)
        : undefined;

    if (rec._reconcileRemoval === true) {
      output.push({
        type: metricConfig.type as 'skin_temperature',
        source: HEALTH_CONNECT_SOURCE,
        date,
        unit: metricConfig.unit,
        timestamp: new Date(instant).toISOString(),
        remove: true,
        ...(site ? { site } : {}),
        ...(sourceId ? { source_id: sourceId } : {}),
        ...tzMeta,
      });
      return;
    }

    const baselineObj = rec.baseline as
      { inCelsius?: unknown; inFahrenheit?: unknown } | undefined;
    const rawBaseline =
      typeof baselineObj?.inCelsius === 'number' &&
      Number.isFinite(baselineObj.inCelsius)
        ? baselineObj.inCelsius
        : typeof baselineObj?.inFahrenheit === 'number' &&
            Number.isFinite(baselineObj.inFahrenheit)
          ? ((baselineObj.inFahrenheit - 32) * 5) / 9
          : null;
    const baselineCelsius =
      rawBaseline !== null && rawBaseline >= 20 && rawBaseline <= 45
        ? rawBaseline
        : null;

    const rawDeltas = Array.isArray(rec.deltas) ? rec.deltas : [];
    const validDeltas: number[] = [];
    for (const entry of rawDeltas) {
      const deltaObj = (
        entry as { delta?: { inCelsius?: unknown; inFahrenheit?: unknown } }
      )?.delta;
      const deltaC =
        typeof deltaObj?.inCelsius === 'number' &&
        Number.isFinite(deltaObj.inCelsius)
          ? deltaObj.inCelsius
          : typeof deltaObj?.inFahrenheit === 'number' &&
              Number.isFinite(deltaObj.inFahrenheit)
            ? (deltaObj.inFahrenheit * 5) / 9
            : null;
      if (deltaC !== null && deltaC >= -10 && deltaC <= 10) {
        validDeltas.push(deltaC);
      }
    }

    const avgDelta =
      validDeltas.length > 0
        ? validDeltas.reduce((sum, d) => sum + d, 0) / validDeltas.length
        : null;

    const computedCelsius =
      baselineCelsius !== null ? baselineCelsius + (avgDelta ?? 0) : null;
    const value =
      computedCelsius !== null && computedCelsius >= 20 && computedCelsius <= 45
        ? parseFloat(computedCelsius.toFixed(2))
        : undefined;
    const deviation =
      avgDelta !== null ? parseFloat(avgDelta.toFixed(2)) : undefined;

    if (value === undefined && deviation === undefined) return;

    const replacedTimestamp =
      typeof rec.replaced_timestamp === 'string' &&
      Number.isFinite(Date.parse(rec.replaced_timestamp))
        ? new Date(rec.replaced_timestamp).toISOString()
        : undefined;
    const replacedDate =
      replacedTimestamp &&
      typeof rec.replaced_date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(rec.replaced_date)
        ? rec.replaced_date
        : undefined;

    const transformed: TransformedSkinTemperatureRecord = {
      type: metricConfig.type as 'skin_temperature',
      source: HEALTH_CONNECT_SOURCE,
      date,
      unit: metricConfig.unit,
      timestamp: new Date(instant).toISOString(),
      ...(value !== undefined ? { value } : {}),
      ...(deviation !== undefined ? { deviation } : {}),
      ...(site ? { site } : {}),
      ...(sourceId ? { source_id: sourceId } : {}),
      ...(replacedTimestamp ? { replaced_timestamp: replacedTimestamp } : {}),
      ...(replacedDate ? { replaced_date: replacedDate } : {}),
      ...tzMeta,
    };
    output.push(transformed);
  },

  ExerciseSession: (rec, record, _metricConfig, output) => {
    if (!rec.startTime || !rec.endTime) return;
    // Written from the diary by exercise write-back (#1750); already in Sparky.
    if (isOwnWrittenExerciseRecord(rec)) return;

    const start = new Date(rec.startTime as string).getTime();
    const end = new Date(rec.endTime as string).getTime();
    if (isNaN(start) || isNaN(end)) return;

    const durationInSeconds = (end - start) / 1000;
    if (durationInSeconds <= 0) return;
    const recordDate = toLocalDateString(rec.startTime as string);
    const exerciseType = rec.exerciseType as number | undefined;
    const sourceTitle = typeof rec.title === 'string' ? rec.title.trim() : '';
    const mappedName =
      exerciseType == null ? undefined : EXERCISE_MAP[exerciseType];

    // A recognized, specific code is authoritative: it names the same activity
    // every session, which keeps the server's exercise-library row stable. The
    // title is a per-workout label ("Morning Run", "Lauf am Morgen"), and the
    // server creates one exercise per distinct name, so letting it win over a
    // specific code would fragment the library and split PR history.
    const isSpecificType =
      mappedName !== undefined && exerciseType !== EXERCISE_TYPE_OTHER_WORKOUT;

    // Only when the code carries no activity — OTHER_WORKOUT, absent, or a code
    // newer than EXERCISE_MAP — is the title the most specific thing we have,
    // and it beats a generic fallback that would drop the activity entirely.
    const genericName =
      mappedName ??
      (exerciseType == null
        ? 'Exercise Session'
        : `Exercise Type ${exerciseType}`);

    const activityTypeName = isSpecificType
      ? mappedName
      : sourceTitle || genericName;
    const title = sourceTitle || activityTypeName;

    // Extract calories burned
    let caloriesBurned = 0;
    const energy = rec.energy as Record<string, number> | undefined;
    if (energy?.inKilocalories != null && !isNaN(energy.inKilocalories)) {
      caloriesBurned = energy.inKilocalories;
    } else if (energy?.inCalories != null && !isNaN(energy.inCalories)) {
      caloriesBurned = energy.inCalories / 1000;
    }

    // Exercise entries store distance in kilometers, but Health Connect
    // returns aggregate session distance in meters. Omit `distance` when
    // absent instead of sending `0`: on a cached or background re-sync where
    // route consent cannot be prompted and no HC Distance record exists,
    // sending `distance: 0` would overwrite a previously stored GPS-derived
    // distance on the server, while omitting it preserves the existing value.
    const distanceObj = rec.distance as Record<string, unknown> | undefined;
    const distanceMeters =
      typeof distanceObj?.inMeters === 'number' &&
      Number.isFinite(distanceObj.inMeters)
        ? distanceObj.inMeters
        : undefined;

    const metadata = rec.metadata as { id?: string } | undefined;

    const exerciseSession: TransformedExerciseSession = {
      type: 'ExerciseSession',
      source: HEALTH_CONNECT_SOURCE,
      date: recordDate,
      entry_date: recordDate,
      timestamp: rec.startTime as string,
      startTime: rec.startTime as string,
      endTime: rec.endTime as string,
      duration: durationInSeconds,
      activityType: activityTypeName,
      title: title,
      caloriesBurned: parseFloat(caloriesBurned.toFixed(2)),
      ...(distanceMeters !== undefined
        ? { distance: parseFloat((distanceMeters / 1000).toFixed(2)) }
        : {}),
      ...(typeof rec.steps === 'number' &&
      Number.isFinite(rec.steps) &&
      rec.steps > 0
        ? { steps: Math.round(rec.steps) }
        : {}),
      notes: rec.notes as string | undefined,
      raw_data: record,
      // duration_seconds instead of duration: servers without the seconds-based
      // set model drop the unknown field rather than misreading it as minutes.
      sets: [
        {
          set_number: 1,
          set_type: 'Working Set',
          duration_seconds: Math.round(durationInSeconds),
        },
      ],
      source_id: metadata?.id,
      ...(exerciseType != null
        ? {
            exercise_source_id: isSpecificType
              ? String(exerciseType)
              : sourceTitle
                ? `${exerciseType}_${sourceTitle.toLowerCase()}`
                : String(exerciseType),
          }
        : {}),
      ...extractTimezoneMetadata(rec),
    };
    output.push(attachWorkoutTelemetry(exerciseSession, rec));
  },

  MenstruationPeriod: (rec, _record, metricConfig, output) => {
    if (!rec.startTime || !rec.endTime) return;

    const { unit, type } = metricConfig;
    const start = new Date(rec.startTime as string);
    const end = new Date(rec.endTime as string);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) return;

    // Normalize to local midnight so a record like day1 20:00 → day2 08:00 still
    // emits both calendar days (the loop otherwise terminates after day 1).
    const startDay = new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate()
    );
    const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    for (let d = startDay; d <= endDay; d.setDate(d.getDate() + 1)) {
      output.push({
        value: 1,
        type,
        date: toLocalDateString(d),
        unit,
        source: HEALTH_CONNECT_SOURCE,
      });
    }
  },

  CyclingPedalingCadence: (rec, _record, metricConfig, output) => {
    const samples = rec.samples as
      { time?: string; revolutionsPerMinute: number }[] | undefined;
    if (!rec.startTime || !samples) return;

    const { unit, type } = metricConfig;

    samples.forEach((sample) => {
      const date = getDateString(sample.time ?? rec.startTime);
      if (!date) return;
      output.push({
        value: sample.revolutionsPerMinute,
        type,
        date,
        unit,
        source: HEALTH_CONNECT_SOURCE,
      });
    });
  },

  StepsCadence: (rec, _record, metricConfig, output) => {
    const samples = rec.samples as
      { time?: string; rate: number }[] | undefined;
    if (!rec.startTime || !samples) return;

    const { unit, type } = metricConfig;

    samples.forEach((sample) => {
      const date = getDateString(sample.time ?? rec.startTime);
      if (!date) return;
      output.push({
        value: sample.rate,
        type,
        date,
        unit,
        source: HEALTH_CONNECT_SOURCE,
      });
    });
  },
};

// ============================================================================
// Calorie Transformers - special handling for aggregated vs raw records
// ============================================================================

const createCalorieTransformer = (
  aggregatedType: string,
  logLabel: string
): ValueTransformer => {
  return (rec, _metricConfig, index) => {
    // Check if this is an aggregated record (handles both naming conventions from different aggregation functions)
    const isAggregatedCalories =
      rec.type === aggregatedType ||
      rec.type === 'total_calories' ||
      rec.type === 'Active Calories' ||
      rec.type === 'active_calories';
    if (rec.value !== undefined && rec.date && isAggregatedCalories) {
      const value = rec.value as number;
      const recordDate = rec.date as string;
      if (index === 0) {
        addLog(
          `[Transform] ${logLabel} (aggregated as ${rec.type}) on ${recordDate}`,
          'DEBUG'
        );
      }
      // Preserve the original type from aggregated records
      return { value, date: recordDate, type: rec.type as string };
    }

    // Handle raw record
    const energy = rec.energy as Record<string, number> | undefined;
    let value: number | null = null;

    if (energy?.inKilocalories != null) {
      value = energy.inKilocalories;
    } else if (energy?.inCalories != null) {
      value = energy.inCalories / 1000;
    }

    const date = extractDate(rec, 'startTime', 'time', 'date');

    if (value !== null && date) {
      if (index === 0) {
        addLog(`[Transform] ${logLabel} (raw) on ${date}`, 'DEBUG');
      }
      return { value, date };
    }

    if (index === 0) {
      addLog(
        `[Transform] ${logLabel} FAILED: missing ${value === null ? 'value' : 'date'}`,
        'WARNING'
      );
    }
    return null;
  };
};

VALUE_TRANSFORMERS['ActiveCaloriesBurned'] = createCalorieTransformer(
  'Active Calories',
  'ActiveCalories'
);
VALUE_TRANSFORMERS['TotalCaloriesBurned'] = createCalorieTransformer(
  'total_calories',
  'TotalCalories'
);

// The server trusts a supplied day even when a timestamp accompanies it.
// Use the measurement's own offset for that day, keeping the existing device
// day when no offset was recorded. Writeback must match this same day.
export const bodyReadingTime = (rec: Record<string, unknown>) => {
  const timestamp = rec.time ?? rec.startTime ?? rec.timestamp;
  if (
    typeof timestamp !== 'string' ||
    isDayString(timestamp) ||
    !Number.isFinite(Date.parse(timestamp))
  ) {
    return null;
  }
  const offset = extractTimezoneMetadata(rec).record_utc_offset_minutes;
  return {
    timestamp,
    date:
      offset == null
        ? toLocalDateString(timestamp)
        : instantToDayWithOffset(timestamp, offset),
  };
};

for (const type of [
  'Weight',
  'BodyFat',
  'Height',
  'BoneMass',
  'BodyWaterMass',
  'LeanBodyMass',
  'BasalMetabolicRate',
]) {
  const base = VALUE_TRANSFORMERS[type];
  VALUE_TRANSFORMERS[type] = (rec, metricConfig, index) => {
    if (isOwnWrittenBodyRecord(rec)) return null;
    const result = base(rec, metricConfig, index);
    if (!result) return null;
    const reading = bodyReadingTime(rec);
    return reading ? { ...result, ...reading } : result;
  };
}

// VO2 max write-back's own records are never imported (see isOwnWrittenVo2Record).
{
  const base = VALUE_TRANSFORMERS['Vo2Max'];
  VALUE_TRANSFORMERS['Vo2Max'] = (rec, metricConfig, index) =>
    isOwnWrittenVo2Record(rec) ? null : base(rec, metricConfig, index);
}

// ============================================================================
// Skip Types - qualitative records that should be skipped
// ============================================================================

const SKIP_TYPES = new Set([
  'CervicalMucus',
  'MenstruationFlow',
  'OvulationTest',
  'SexualActivity',
]);

// ============================================================================
// Main Transform Function
// ============================================================================

export const transformHealthRecords = createTransformHealthRecords({
  source: HEALTH_CONNECT_SOURCE,
  logTag: '[HealthConnectService]',
  skipTypes: SKIP_TYPES,
  valueTransformers: VALUE_TRANSFORMERS,
  directTransformers: DIRECT_TRANSFORMERS,
  extractTimezoneMetadata,
});
