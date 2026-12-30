import { Exercise } from './exercises';
import { Food, FoodVariant } from './food';
import type { ExerciseDashboardSummary, TimedSet } from '@workspace/shared';

interface PersonalRecord {
  date: string;
  oneRM: number;
  weight: number;
  reps: number;
}
export type PersonalRecordsMap = Record<string, PersonalRecord>;
export interface NutritionData {
  date: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  saturated_fat: number;
  polyunsaturated_fat: number;
  monounsaturated_fat: number;
  trans_fat: number;
  cholesterol: number;
  sodium: number;
  potassium: number;
  dietary_fiber: number;
  sugars: number;
  vitamin_a: number;
  vitamin_c: number;
  calcium: number;
  iron: number;
  caffeine_mg: number;
  water_ml: number;
  alcohol_g: number;
  added_sugars: number;
  [key: string]: number | string; // Add index signature for custom nutrients
}

export interface DailyFoodEntry {
  entry_date: string;
  meal_type: string;
  quantity: number;
  unit: string;
  foods?: Food;
  food_variants?: FoodVariant;
  custom_nutrients?: Record<string, number>; // Add custom_nutrients
  isTotal?: boolean;
  /** A synced caffeine-only sample; counted in totals, not listed as food. */
  is_standalone_caffeine?: boolean;
  calories?: number;
  protein?: number;
  carbs?: number;
  fat?: number;
  saturated_fat?: number;
  polyunsaturated_fat?: number;
  monounsaturated_fat?: number;
  trans_fat?: number;
  cholesterol?: number;
  sodium?: number;
  potassium?: number;
  dietary_fiber?: number;
  sugars?: number;
  vitamin_a?: number;
  vitamin_c?: number;
  calcium?: number;
  iron?: number;
  caffeine_mg?: number;
  water_ml?: number;
  alcohol_g?: number;
  added_sugars?: number | null;
  /** Known part of a meal row's added sugars, for daily totals. */
  known_added_sugars?: number | null;
  food_name?: string;
  brand_name?: string;
  glycemic_index?: string | number;
  [key: string]:
    | string
    | number
    | Record<string, number>
    | boolean
    | Food
    | FoodVariant
    | null
    | undefined;
}

export interface DailyExerciseEntry {
  id: string;
  entry_date: string;
  duration_minutes: number;
  calories_burned: number;
  calories_applied?: number | null;
  notes?: string;
  exercises: Exercise; // Use the comprehensive Exercise interface
  exercise_entry_id?: string; // New field
  provider_name?: string; // New field
  sets: {
    // Define the structure of sets
    id: string;
    set_number: number;
    set_type: string;
    reps: number | null;
    weight: number | null;
    side?: 'left' | 'right' | null;
    duration?: number; // seconds
    rest_time?: number; // seconds
    notes?: string;
    completed_at?: string | null;
    started_at?: string | null;
  }[];
  /** The workout this entry belongs to, with the times of all its sets. */
  session?: { sets?: TimedSet[] | null } | null;
  [key: string]: string | number | boolean | object | null | undefined;
}

export interface ExerciseDashboardData extends ExerciseDashboardSummary {
  prData: PersonalRecordsMap;
  bestSetRepRange: {
    [exerciseName: string]: {
      [repRange: string]: {
        weight: number;
        reps: number;
        date: string;
      };
    };
  };
  exerciseEntries: DailyExerciseEntry[];
  prProgressionData: {
    [exerciseName: string]: {
      date: string;
      oneRM: number | null;
      maxWeight: number;
      maxReps: number;
    }[];
  };
  setPerformanceData: {
    [exerciseName: string]: {
      firstSet: {
        avgReps: number;
        avgWeight: number;
      };
      middleSet: {
        avgReps: number;
        avgWeight: number;
      };
      lastSet: {
        avgReps: number;
        avgWeight: number;
      };
    };
  };
}
interface WorkoutStep {
  [key: string]: unknown;
}

export interface WorkoutData {
  workoutName: string;
  description?: string;
  sportType?: { sportTypeKey: string };
  estimatedDurationInSecs?: number;
  workoutSegments?: {
    segmentOrder: number;
    workoutSteps: WorkoutStep[];
  }[];
}

export interface ChartDataPoint {
  timestamp: number;
  activityDuration: number;
  distance: number;
  speed: number;
  pace: number;
  heartRate: number | null;
  runCadence: number;
  elevation: number | null;
  /** Watts. */
  power?: number;
  /** Milliseconds. */
  groundContactTime?: number;
  /** Millimetres. */
  verticalOscillation?: number;
  /** Centimetres. */
  strideLength?: number;
}

import {
  CheckInMeasurementsResponse,
  CustomCategoriesResponse,
  CustomMeasurementsResponse,
} from '@workspace/shared';
import {
  Medication,
  MedicationEntry,
  InjectionEntry,
  TitrationStep,
} from './medications';

export interface SymptomEntry {
  id: string;
  user_id: string;
  /** Set when the symptom was logged as a side effect of a specific medication. */
  medication_id?: string | null;
  symptom_name_snapshot: string;
  severity: number;
  entry_date: string;
  body_location?: string | null;
  context_text?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SleepAnalyticsData {
  date: string;
  total_sleep_hours: number;
  deep_sleep_hours: number;
  rem_sleep_hours: number;
  light_sleep_hours: number;
  awake_hours: number;
  sleep_score: number;
  time_in_bed_hours: number;
}

export interface ReportResponse {
  nutritionData: NutritionData[];
  tabularData: DailyFoodEntry[];
  exerciseEntries: DailyExerciseEntry[];
  measurementData: CheckInMeasurementsResponse[];
  customCategories: CustomCategoriesResponse[];
  customMeasurementsData: CustomMeasurementsResponse[];
  sleepAnalyticsData: SleepAnalyticsData[];
  medications?: Medication[];
  medicationEntries?: MedicationEntry[];
  symptomEntries?: SymptomEntry[];
  injections?: InjectionEntry[];
  titrationSteps?: TitrationStep[];
}
