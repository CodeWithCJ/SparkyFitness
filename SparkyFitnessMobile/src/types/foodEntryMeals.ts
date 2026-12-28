import type { MealFoodPayload } from './meals';

export interface FoodEntryMealFood {
  food_entry_id?: string | null;
  food_id: string | null;
  food_name: string;
  variant_id: string | null;
  quantity: number;
  unit: string;
  serving_size: number;
  serving_unit: string;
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
  glycemic_index?: string;
  custom_nutrients?: Record<string, string | number>;
}

export interface FoodEntryMeal {
  id: string;
  user_id: string;
  meal_template_id: string | null;
  meal_type: string;
  meal_type_id: string | null;
  entry_date: string;
  entry_time?: string | null;
  name: string;
  description: string | null;
  /** Per-occurrence markdown note; independent of the template's notes. */
  notes: string | null;
  quantity: number;
  unit: string;
  // TRUE for entries logged before the serving-model migration, where unit
  // === 'serving' had the special-case multiplier semantics. The server uses
  // this when recomputing/unscaling component nutrition on edit.
  legacy_serving_unit_math?: boolean;
  entry_total_servings?: number | null;
  foods: FoodEntryMealFood[];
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
  glycemic_index?: string;
  custom_nutrients?: Record<string, string | number>;

  // Per-entry override photos. Never written back to the meal template, so an
  // entry without an override falls back to `meal_images`.
  images?: string[] | null;
  // The parent meal template's own images, returned alongside the entry.
  meal_images?: string[] | null;
  /** The meal template's own note, shown read-only beside this entry's note. */
  meal_notes?: string | null;
}

export interface FoodEntryMealCreateData {
  meal_template_id?: string | null;
  meal_type: string;
  meal_type_id?: string;
  entry_date: string;
  entry_time?: string | null;
  name: string;
  description?: string;
  notes?: string | null;
  quantity: number;
  unit: string;
  entry_total_servings?: number | null;
  foods?: MealFoodPayload[];
  /**
   * Replay key (uuid). The server answers a repeat of the same key with the
   * meal it already stored and logs nothing.
   */
  client_id?: string;
}

export interface FoodEntryMealUpdateData {
  name?: string;
  description?: string | null;
  /** Omit to leave the stored note alone; null clears it. */
  notes?: string | null;
  meal_type?: string;
  meal_type_id?: string;
  entry_date?: string;
  entry_time?: string | null;
  quantity?: number;
  unit?: string;
  meal_template_id?: string | null;
  entry_total_servings?: number | null;
  foods?: MealFoodPayload[];
}
