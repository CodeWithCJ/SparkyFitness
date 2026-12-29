import moment from 'moment';
import { BLOOD_PRESSURE_CATEGORIES } from '@workspace/shared';

export interface GarminMeasurementMappingEntry {
  targetType: 'check_in' | 'custom';
  field?: string;
  name?: string;
  dataType: string;
  measurementType: string;
  frequency?: string;
}

export interface ProcessedGarminHealthMeasurement {
  type: string;
  value: unknown;
  date: string;
  source: 'garmin';
  dataType: string;
  measurementType: string;
}

export type GarminMeasurementMappingRecord = Record<
  string,
  GarminMeasurementMappingEntry | undefined
>;

const garminMeasurementMapping: GarminMeasurementMappingRecord = {
  // Check-in Measurements
  weight: {
    targetType: 'check_in',
    field: 'weight',
    dataType: 'numeric',
    measurementType: 'kg',
  },
  body_fat_percentage: {
    targetType: 'check_in',
    field: 'body_fat_percentage',
    dataType: 'numeric',
    measurementType: '%',
  },
  steps: {
    targetType: 'check_in',
    field: 'steps',
    dataType: 'integer',
    measurementType: 'count',
  },
  totalSteps: {
    targetType: 'check_in',
    field: 'steps',
    dataType: 'integer',
    measurementType: 'count',
  },
  dailySteps: {
    targetType: 'check_in',
    field: 'steps',
    dataType: 'integer',
    measurementType: 'count',
  },
  stepCount: {
    targetType: 'check_in',
    field: 'steps',
    dataType: 'integer',
    measurementType: 'count',
  },
  total_steps: {
    targetType: 'check_in',
    field: 'steps',
    dataType: 'integer',
    measurementType: 'count',
  },
  step_count: {
    targetType: 'check_in',
    field: 'steps',
    dataType: 'integer',
    measurementType: 'count',
  },
  active_calories: {
    targetType: 'custom',
    name: 'Active Calories',
    dataType: 'numeric',
    measurementType: 'kcal',
    frequency: 'Daily',
  },
  bmr_calories: {
    targetType: 'check_in',
    field: 'bmr',
    dataType: 'numeric',
    measurementType: 'kcal',
  },
  bmr: {
    targetType: 'check_in',
    field: 'bmr',
    dataType: 'numeric',
    measurementType: 'kcal',
  },
  basal_metabolic_rate: {
    targetType: 'check_in',
    field: 'bmr',
    dataType: 'numeric',
    measurementType: 'kcal',
  },
  total_calories: {
    targetType: 'custom',
    name: 'total_calories',
    dataType: 'numeric',
    measurementType: 'kcal',
    frequency: 'Daily',
  },
  bmi: {
    targetType: 'custom',
    name: 'BMI',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  // Smart-scale composition writes to check_in_measurements columns, matching
  // weight and body fat above. The Python service already converts the raw
  // gram values to kg (grams_to_kg in service.py) before they get here.
  body_water_percentage: {
    targetType: 'check_in',
    field: 'body_water_percentage',
    dataType: 'numeric',
    measurementType: '%',
  },
  bone_mass: {
    targetType: 'check_in',
    field: 'bone_mass_kg',
    dataType: 'numeric',
    measurementType: 'kg',
  },
  muscle_mass: {
    targetType: 'check_in',
    field: 'muscle_mass_kg',
    dataType: 'numeric',
    measurementType: 'kg',
  },
  hydration: {
    targetType: 'check_in',
    field: 'water',
    dataType: 'numeric',
    measurementType: 'ml',
  },
  // Custom Measurements
  resting_heart_rate: {
    targetType: 'custom',
    name: 'Resting Heart Rate',
    dataType: 'numeric',
    measurementType: 'bpm',
    frequency: 'Daily',
  },
  sleep_duration: {
    targetType: 'custom',
    name: 'Sleep Duration',
    dataType: 'numeric',
    measurementType: 'minutes',
    frequency: 'Daily',
  },
  stress_level: {
    targetType: 'custom',
    name: 'Stress Level',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  average_respiration_rate: {
    targetType: 'custom',
    name: 'Average Respiration Rate',
    dataType: 'numeric',
    measurementType: 'brpm',
    frequency: 'Daily',
  },
  sleep_respiration_avg: {
    targetType: 'custom',
    name: 'Sleep Respiration Avg',
    dataType: 'numeric',
    measurementType: 'brpm',
    frequency: 'Daily',
  },
  awake_respiration_avg: {
    targetType: 'custom',
    name: 'Awake Respiration Avg',
    dataType: 'numeric',
    measurementType: 'brpm',
    frequency: 'Daily',
  },
  average_spo2: {
    targetType: 'custom',
    name: 'Average SpO2',
    dataType: 'numeric',
    measurementType: '%',
    frequency: 'Daily',
  },
  total_intensity_minutes: {
    targetType: 'custom',
    name: 'Total Intensity Minutes',
    dataType: 'numeric',
    measurementType: 'minutes',
    frequency: 'Daily',
  },
  training_readiness_score: {
    targetType: 'custom',
    name: 'Training Readiness Score',
    dataType: 'integer',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  training_status: {
    targetType: 'custom',
    name: 'Training Status',
    dataType: 'text',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  vo2_max: {
    targetType: 'custom',
    name: 'VO2 Max',
    dataType: 'numeric',
    measurementType: 'ml/kg/min',
    frequency: 'Daily',
  },
  average_overnight_hrv: {
    targetType: 'custom',
    name: 'Average Overnight HRV',
    dataType: 'numeric',
    measurementType: 'ms',
    frequency: 'Daily',
  },
  // HRV Baseline fields from Garmin
  hrv_status: {
    targetType: 'custom',
    name: 'HRV Status',
    dataType: 'text',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  weekly_avg: {
    targetType: 'custom',
    name: 'HRV Weekly Average',
    dataType: 'numeric',
    measurementType: 'ms',
    frequency: 'Daily',
  },
  baseline_low: {
    targetType: 'custom',
    name: 'HRV Baseline Low',
    dataType: 'numeric',
    measurementType: 'ms',
    frequency: 'Daily',
  },
  baseline_high: {
    targetType: 'custom',
    name: 'HRV Baseline High',
    dataType: 'numeric',
    measurementType: 'ms',
    frequency: 'Daily',
  },
  last_night_avg: {
    targetType: 'custom',
    name: 'HRV Last Night Average',
    dataType: 'numeric',
    measurementType: 'ms',
    frequency: 'Daily',
  },
  last_night_5min_high: {
    targetType: 'custom',
    name: 'HRV Last Night 5min High',
    dataType: 'numeric',
    measurementType: 'ms',
    frequency: 'Daily',
  },
  baseline_balanced_low: {
    targetType: 'custom',
    name: 'HRV Baseline Balanced Low',
    dataType: 'numeric',
    measurementType: 'ms',
    frequency: 'Daily',
  },
  baseline_balanced_upper: {
    targetType: 'custom',
    name: 'HRV Baseline Balanced Upper',
    dataType: 'numeric',
    measurementType: 'ms',
    frequency: 'Daily',
  },
  lactate_threshold_hr: {
    targetType: 'custom',
    name: 'Lactate Threshold HR',
    dataType: 'numeric',
    measurementType: 'bpm',
    frequency: 'Daily',
  },
  endurance_score: {
    targetType: 'custom',
    name: 'Endurance Score',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  hill_score: {
    targetType: 'custom',
    name: 'Hill Score',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  race_prediction_5k: {
    targetType: 'custom',
    name: '5K Race Prediction',
    dataType: 'numeric',
    measurementType: 'seconds',
    frequency: 'Daily',
  },
  body_battery_highest: {
    targetType: 'custom',
    name: 'Body Battery Highest',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  body_battery_lowest: {
    targetType: 'custom',
    name: 'Body Battery Lowest',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  body_battery_at_wake: {
    targetType: 'custom',
    name: 'Body Battery At Wake',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  body_battery_charged: {
    targetType: 'custom',
    name: 'Body Battery Charged',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  body_battery_drained: {
    targetType: 'custom',
    name: 'Body Battery Drained',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  body_battery_current: {
    targetType: 'custom',
    name: 'Body Battery Current',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  total_distance: {
    targetType: 'custom',
    name: 'Total Distance',
    dataType: 'numeric',
    measurementType: 'km',
    frequency: 'Daily',
  },
  // Note: These fields are named "_seconds" for Garmin API compatibility, but Python converts to minutes before storing
  highly_active_seconds: {
    targetType: 'custom',
    name: 'Highly Active Minutes',
    dataType: 'numeric',
    measurementType: 'minutes',
    frequency: 'Daily',
  },
  active_seconds: {
    targetType: 'custom',
    name: 'Active Minutes',
    dataType: 'numeric',
    measurementType: 'minutes',
    frequency: 'Daily',
  },
  sedentary_seconds: {
    targetType: 'custom',
    name: 'Sedentary Minutes',
    dataType: 'numeric',
    measurementType: 'minutes',
    frequency: 'Daily',
  },
  floors_ascended: {
    targetType: 'custom',
    name: 'Floors Ascended',
    dataType: 'integer',
    measurementType: 'floors',
    frequency: 'Daily',
  },
  floors_descended: {
    targetType: 'custom',
    name: 'Floors Descended',
    dataType: 'integer',
    measurementType: 'floors',
    frequency: 'Daily',
  },
  stress_duration_total: {
    targetType: 'custom',
    name: 'Stress Duration Total',
    dataType: 'numeric',
    measurementType: 'seconds',
    frequency: 'Daily',
  },
  stress_duration_rest: {
    targetType: 'custom',
    name: 'Stress Duration Rest',
    dataType: 'numeric',
    measurementType: 'seconds',
    frequency: 'Daily',
  },
  stress_duration_activity: {
    targetType: 'custom',
    name: 'Stress Duration Activity',
    dataType: 'numeric',
    measurementType: 'seconds',
    frequency: 'Daily',
  },
  stress_duration_uncategorized: {
    targetType: 'custom',
    name: 'Stress Duration Uncategorized',
    dataType: 'numeric',
    measurementType: 'seconds',
    frequency: 'Daily',
  },
  stress_duration_low: {
    targetType: 'custom',
    name: 'Stress Duration Low',
    dataType: 'numeric',
    measurementType: 'seconds',
    frequency: 'Daily',
  },
  stress_duration_medium: {
    targetType: 'custom',
    name: 'Stress Duration Medium',
    dataType: 'numeric',
    measurementType: 'seconds',
    frequency: 'Daily',
  },
  stress_duration_high: {
    targetType: 'custom',
    name: 'Stress Duration High',
    dataType: 'numeric',
    measurementType: 'seconds',
    frequency: 'Daily',
  },
  stress_percentage_low: {
    targetType: 'custom',
    name: 'Stress Percentage Low',
    dataType: 'numeric',
    measurementType: '%',
    frequency: 'Daily',
  },
  stress_percentage_medium: {
    targetType: 'custom',
    name: 'Stress Percentage Medium',
    dataType: 'numeric',
    measurementType: '%',
    frequency: 'Daily',
  },
  stress_percentage_high: {
    targetType: 'custom',
    name: 'Stress Percentage High',
    dataType: 'numeric',
    measurementType: '%',
    frequency: 'Daily',
  },
  visceral_fat_level: {
    targetType: 'custom',
    name: 'Visceral Fat Level',
    dataType: 'integer',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  // Fitness and Training Metrics
  fitness_age: {
    targetType: 'custom',
    name: 'Fitness Age',
    dataType: 'integer',
    measurementType: 'years',
    frequency: 'Daily',
  },
  recovery_time: {
    targetType: 'custom',
    name: 'Recovery Time',
    dataType: 'numeric',
    // Garmin reports recovery time in minutes (garminconnect TrainingReadiness).
    measurementType: 'minutes',
    frequency: 'Daily',
  },
  training_load: {
    targetType: 'custom',
    name: 'Training Load',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  acute_load: {
    targetType: 'custom',
    name: 'Acute Training Load',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  chronic_load: {
    targetType: 'custom',
    name: 'Chronic Training Load',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  training_load_balance: {
    targetType: 'custom',
    name: 'Training Load Balance',
    dataType: 'numeric',
    measurementType: 'N/A',
    frequency: 'Daily',
  },
  // Race Predictions (additional distances)
  race_prediction_10k: {
    targetType: 'custom',
    name: '10K Race Prediction',
    dataType: 'numeric',
    measurementType: 'seconds',
    frequency: 'Daily',
  },
  race_prediction_half_marathon: {
    targetType: 'custom',
    name: 'Half Marathon Race Prediction',
    dataType: 'numeric',
    measurementType: 'seconds',
    frequency: 'Daily',
  },
  race_prediction_marathon: {
    targetType: 'custom',
    name: 'Marathon Race Prediction',
    dataType: 'numeric',
    measurementType: 'seconds',
    frequency: 'Daily',
  },
};

// routes.py sends each blood pressure reading as "systolic/diastolic" or
// "systolic/diastolic, pulse bpm".
const GARMIN_BLOOD_PRESSURE_PATTERN =
  /^(\d+)\/(\d+)(?:\s*,\s*(\d+(?:\.\d+)?)\s*bpm)?/i;

export function parseGarminBloodPressure(
  value: unknown
): { systolic: number; diastolic: number; pulse: number | null } | null {
  if (typeof value !== 'string') return null;
  const match = GARMIN_BLOOD_PRESSURE_PATTERN.exec(value.trim());
  if (!match) return null;
  return {
    systolic: Number(match[1]),
    diastolic: Number(match[2]),
    pulse: match[3] === undefined ? null : Number(match[3]),
  };
}

/**
 * Extracts and maps raw health and wellness metrics into structured measurement records.
 */
export function parseGarminHealthMeasurements(
  healthData: Record<string, unknown> | null | undefined
): ProcessedGarminHealthMeasurement[] {
  if (!healthData || typeof healthData !== 'object') return [];

  const processed: ProcessedGarminHealthMeasurement[] = [];
  for (const metric in healthData) {
    if (metric === 'stress') continue;
    const dailyEntries = healthData[metric];
    if (Array.isArray(dailyEntries)) {
      for (const entry of dailyEntries) {
        if (!entry || typeof entry !== 'object') continue;
        const entryRecord = entry as Record<string, unknown>;
        const calendarDateRaw = entryRecord.date;
        if (!calendarDateRaw) continue;
        const calendarDate = moment(calendarDateRaw as string).format(
          'YYYY-MM-DD'
        );
        // Blood pressure goes into the two numeric categories every source
        // shares (#3844), not one text category per reading.
        if (metric === 'blood_pressure') {
          const reading = parseGarminBloodPressure(entryRecord.value);
          if (!reading) continue;
          for (const [type, value] of [
            [BLOOD_PRESSURE_CATEGORIES.systolic, reading.systolic],
            [BLOOD_PRESSURE_CATEGORIES.diastolic, reading.diastolic],
          ] as const) {
            processed.push({
              type,
              value,
              date: calendarDate,
              source: 'garmin',
              dataType: 'numeric',
              measurementType: 'mmHg',
            });
          }
          continue;
        }
        for (const key in entryRecord) {
          if (key === 'date') continue;
          let mapping = garminMeasurementMapping[key];
          if (!mapping && key === 'value') {
            mapping = garminMeasurementMapping[metric];
          }
          if (mapping) {
            const value = entryRecord[key];
            if (value === null || value === undefined) continue;
            if (
              value === 0 &&
              mapping.targetType === 'check_in' &&
              (mapping.field === 'weight' ||
                mapping.field === 'body_fat_percentage' ||
                mapping.field === 'water')
            ) {
              continue;
            }
            const type =
              mapping.targetType === 'check_in' ? mapping.field : mapping.name;
            if (!type) continue;
            processed.push({
              type,
              value,
              date: calendarDate,
              source: 'garmin',
              dataType: mapping.dataType,
              measurementType: mapping.measurementType,
            });
          }
        }
      }
    }
  }
  return processed;
}

export default garminMeasurementMapping;
