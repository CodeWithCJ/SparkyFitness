import type { MenstruationStatus } from '@workspace/shared';

export interface UserPreferencesChat {
  auto_clear_history: string;
  active_ai_service_id?: string | null;
  active_vision_ai_service_id?: string | null;
  active_voice_ai_service_id?: string | null;
  voice_input_enabled?: boolean;
}

export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface DataProvider {
  id: string;
  name: string;
  provider_type: string; // e.g., 'wger', 'fatsecret', 'openfoodfacts', 'nutritionix'
  provider_name: string; // e.g., 'Wger', 'FatSecret' (for display and value)
  is_active: boolean; // Changed from is_enabled to is_active
  availability_error?: string;
  has_token?: boolean;
  shared_with_public?: boolean;
  is_strictly_private?: boolean;
  base_url?: string;
  app_key: string;
  categories?: string[];
  required_fields?: string[];
  field_labels?: Record<string, string>;
  supports_barcode?: boolean;
}

export interface WaterContainer {
  id: number;
  user_id: string;
  name: string;
  volume: number;
  unit: 'ml' | 'oz' | 'liter'; // Removed 'cup'
  is_primary: boolean;
  servings_per_container: number; // New field
  hydration_factor?: number;
  linked_food_id?: string | null;
  linked_variant_id?: string | null;
  linked_meal_type_id?: string | null;
  /** Servings of the linked food one press logs. 1 when unlinked. */
  linked_quantity?: number;
  linked_variant_water_ml?: number | string | null;
  linked_food_name?: string | null;
  linked_variant_serving_size?: number | string | null;
  linked_variant_serving_unit?: string | null;
  linked_meal_type_name?: string | null;
  /** Saved meal one press logs (#2898); never set with linked_food_id. */
  linked_meal_id?: string | null;
  linked_meal_name?: string | null;
  linked_meal_serving_unit?: string | null;
  is_quick_add?: boolean;
  sort_order?: number;
}

export interface FamilyAccess {
  id: string;
  owner_user_id: string;
  owner_email?: string; // Added owner_email
  owner_full_name?: string | null; // Added owner_full_name
  family_email: string;
  family_user_id: string | null;
  family_user_email?: string; // Added family_user_email
  family_full_name?: string | null; // Added family_full_name
  access_permissions: {
    can_manage_diary: boolean;
    can_view_food_library: boolean;
    can_view_exercise_library: boolean;
    can_manage_checkin: boolean; // Added can_manage_checkin
    can_view_reports: boolean; // Added can_view_reports
    can_manage_medications: boolean; // Added can_manage_medications
    can_manage_symptoms: boolean;
    can_view_social?: boolean;
    share_external_providers: boolean;
  };
  access_end_date: string | null;
  is_active: boolean;
  /** Parent and child rows of a child account; managed there, not here. */
  is_parent_link?: boolean;
  status: string;
  created_at: string;
}

export interface Profile {
  id: string;
  full_name: string | null;
  phone_number: string | null;
  date_of_birth: string | null;
  bio: string | null;
  avatar_url: string | null;
  gender: string | null;
  menstruation_status?: MenstruationStatus | null;
  target_weight?: string | number | null;
  /** NUMERIC(4,1) percent, so it arrives as a string. */
  target_body_fat_percentage?: string | number | null;
  /** YYYY-MM-DD day to reach the goal weight, when set. */
  target_weight_date?: string | null;
}

export interface ProfileFormState {
  full_name: string;
  phone: string;
  date_of_birth: string;
  bio: string;
  gender: string;
  menstruation_status: MenstruationStatus | '';
  height: number | string;
}

export type { AdaptiveTdeeResult } from '@workspace/shared';
