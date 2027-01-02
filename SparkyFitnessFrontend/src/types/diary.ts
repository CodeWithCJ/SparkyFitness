import { WorkoutPresetSet } from './workout';

export interface ExerciseEntry {
  id: string;
  // Null once the underlying library exercise is deleted; the entry keeps its
  // own snapshot (name, calories) and still renders.
  exercise_id: string | null;
  duration_minutes: number;
  calories_burned: number;
  entry_date: string;
  entry_time?: string | null;
  notes?: string;
  sets?: WorkoutPresetSet[]; // Add sets property
  image_url?: string;
  exercises: {
    id: string;
    name: string;
    user_id?: string;
    category: string;
    calories_per_hour: number;
  } | null;
}

export interface DayData {
  date: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  dietary_fiber: number;
  sodium?: number;
}

export interface MealTypeDefinition {
  id: string;
  name: string;
  sort_order: number;
  user_id: string | null;
  is_visible?: boolean;
  show_in_quick_log?: boolean;
  default_time?: string | null;
}

export interface FoodEntryUpdateData {
  quantity?: number;
  unit?: string;
  variant_id?: string | null;
  meal_type_id?: string;
  entry_date?: string;
  entry_time?: string | null;
  /** undefined leaves the stored note alone; null clears it. */
  notes?: string | null;
  /**
   * Cooked weight eaten, in `unit`. Send it with every quantity or unit
   * change: the server clears it when either changes without it.
   */
  cooked_quantity?: number | null;
}

export interface FoodDiaryImportRow {
  date: string;
  meal_type: string;
  meal_name?: string;
  food_name?: string;
  brand?: string;
  quantity: string;
  unit: string;
  // Assembled client-side from the CSV's extra (non-standard) columns, keyed
  // by custom-nutrient name.
  custom_nutrients?: Record<string, number>;
  [key: string]: string | Record<string, number> | undefined;
}

export interface FoodDiaryImportScope {
  family?: boolean;
  public?: boolean;
}

export interface FoodDiaryImportResult {
  message: string;
  processed: unknown[];
  errors: { error: string; entry: unknown }[];
  skipped: unknown[];
}
