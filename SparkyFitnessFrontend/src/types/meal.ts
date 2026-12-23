import type { RecipeStep } from '@workspace/shared';
import type { Food } from './food';

export interface Meal {
  id?: string;
  user_id?: string;
  name: string;
  description?: string;
  /** Owner-authored markdown reference note, e.g. a recipe. */
  notes?: string | null;
  is_public?: boolean;
  serving_size?: number;
  serving_unit?: string;
  total_servings?: number;
  /** Image paths for this meal, same convention as `Food.images`. */
  images?: string[];
  /** Recipe detail (the recipe book); empty on a plain meal. */
  prep_minutes?: number | null;
  cook_minutes?: number | null;
  source_url?: string | null;
  tags?: string[];
  recipe_steps?: RecipeStep[];
  foods?: MealFood[];
  // ISO timestamp of when the current user starred this meal. Present only on
  // items returned by the favorites endpoint; used to order the Favorites list.
  favorited_at?: string;
}

export type MealComponentType = 'food' | 'meal';

export interface MealFood {
  id?: string;
  /** Existing diary component, or null for an ingredient added during editing. */
  food_entry_id?: string | null;
  // 'food' (default) or 'meal' when this ingredient links a reusable sub-meal.
  item_type?: MealComponentType;
  food_id?: string;
  // Set when item_type === 'meal': the linked sub-meal being composed in.
  child_meal_id?: string;
  child_meal_name?: string;
  child_meal_serving_size?: number;
  child_meal_serving_unit?: string;
  child_meal_total_servings?: number;
  quantity: number;
  unit: string;
  food_name?: string;
  food?: Food;
  variant_id?: string;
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
  serving_size?: number;
  serving_unit?: string;
}

export interface MealPayload {
  name: string;
  description?: string;
  notes?: string | null;
  is_public?: boolean;
  serving_size?: number;
  serving_unit?: string;
  total_servings?: number;
  images?: string[];
  prep_minutes?: number | null;
  cook_minutes?: number | null;
  source_url?: string | null;
  tags?: string[];
  recipe_steps?: RecipeStep[];
  foods: MealFoodPayload[];
}

export interface MealFoodPayload {
  item_type?: MealComponentType;
  food_id?: string;
  child_meal_id?: string;
  quantity: number;
  unit: string;
  food_name?: string;
  variant_id?: string;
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
  serving_size?: number;
  serving_unit?: string;
}

export interface MealPlanTemplateAssignment {
  item_type: 'food' | 'meal';
  day_of_week: number; // 0 for Sunday, 1 for Monday, etc.
  meal_type: string; // e.g., 'breakfast', 'lunch', 'dinner', 'snacks'
  food_id?: string;
  food_name?: string;
  meal_id?: string;
  meal_name?: string;
  variant_id?: string;
  quantity?: number;
  unit?: string;
}

export interface MealPlanTemplate {
  id?: string;
  user_id?: string;
  plan_name: string;
  description?: string;
  start_date: string;
  end_date?: string;
  is_active: boolean;
  assignments: MealPlanTemplateAssignment[];
}

export interface MealDeletionImpact {
  usedByOtherUsers: boolean;
  usedByCurrentUser: boolean;
}

// New interface for FoodEntryMeal
export interface FoodEntryMeal {
  id: string;
  user_id: string;
  meal_template_id?: string;
  meal_type: string;
  meal_type_id?: string | null;
  entry_date: string;
  entry_time?: string | null;
  name: string;
  description?: string;
  /** Per-occurrence markdown note; independent of the template's `notes`. */
  notes?: string | null;
  quantity?: number;
  unit?: string;
  legacy_serving_unit_math?: boolean;
  entry_total_servings?: number | null;
  /** Images from the meal template this entry was logged from. */
  meal_images?: string[] | null;
  /** The meal template's own note, shown read-only beside this entry's note. */
  meal_notes?: string | null;
  /**
   * Per-entry override photos. Apply only to this diary entry and never change
   * the meal template. Empty means "fall back to `meal_images`".
   */
  images?: string[] | null;
  foods: MealFood[]; // The component foods of this logged meal
  calories?: number; // Aggregated calories
  protein?: number; // Aggregated protein
  carbs?: number; // Aggregated carbs
  fat?: number; // Aggregated fat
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
  glycemic_index?: string; // Aggregated glycemic index
  custom_nutrients?: Record<string, string | number>;
}

export interface MealTotals {
  calories: number; // Stored internally as kcal
  protein: number;
  carbs: number;
  fat: number;
  dietary_fiber: number;
  sugars: number;
  sodium: number;
  cholesterol: number;
  saturated_fat: number;
  monounsaturated_fat: number;
  polyunsaturated_fat: number;
  trans_fat: number;
  potassium: number;
  vitamin_a: number;
  vitamin_c: number;
  iron: number;
  calcium: number;
  caffeine_mg: number;
  /** Optional: meal totals sum it, day totals deliberately do not. */
  water_ml?: number;
  alcohol_g: number;
  /** Null on a single entry whose added sugars are unknown; sums skip it. */
  added_sugars: number | null;
  custom_nutrients?: Record<string, number>; // Add custom_nutrients support
  [key: string]: number | string | Record<string, number> | null | undefined;
}

export type MealFilter = 'all' | 'mine' | 'family' | 'public' | 'needs-review';
export type MealPercentages = Record<string, number>;
