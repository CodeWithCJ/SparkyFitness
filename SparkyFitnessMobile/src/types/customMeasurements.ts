export type RoutineScheduleType = 'daily' | 'specific_days' | 'every_n_days';

/** Routine fields on a yes/no custom category (#3463). */
export interface RoutineFields {
  is_routine?: boolean | null;
  routine_group?: string | null;
  notes?: string | null;
  schedule_type?: RoutineScheduleType | null;
  schedule_days_of_week?: number[] | null;
  schedule_interval_days?: number | null;
  schedule_start_date?: string | null;
  reminder_times?: string[] | null;
}

export interface CustomCategory extends RoutineFields {
  is_archived?: boolean;
  id: string;
  name: string;
  display_name?: string | null;
  measurement_type: string;
  frequency: string;
  data_type?: string | null;
  updated_at?: string;
}

export type CustomCategoryFrequency = 'All' | 'Daily' | 'Hourly';
export type CustomCategoryDataType = 'numeric' | 'text' | 'boolean';

export type UpdateCustomCategoryPayload =
  SaveCustomCategoryPayload | { is_archived: boolean };

/** Body for creating or updating a category; the server owns `id` and `user_id`. */
export interface SaveCustomCategoryPayload extends RoutineFields {
  name: string;
  display_name?: string | null;
  measurement_type: string;
  frequency: CustomCategoryFrequency;
  data_type: CustomCategoryDataType;
}

/**
 * Shape of the nested `custom_categories` object the server embeds in every
 * custom-entry row. The repository builds it with `json_build_object` and does
 * NOT include `id` (or any other category column beyond the ones listed here),
 * so this must stay a separate type instead of reusing `CustomCategory`.
 */
export interface CustomCategoryEntryInfo {
  name: string;
  display_name: string | null;
  measurement_type: string;
  frequency: string;
  data_type: string;
}

export interface CustomMeasurementEntry {
  id: string;
  category_id: string;
  value: string;
  entry_date: string;
  entry_hour?: number | null;
  entry_timestamp?: string;
  notes?: string | null;
  source?: string;
  custom_categories?: CustomCategoryEntryInfo;
}

/**
 * A row of `/api/measurements/custom-measurements-range`: only the columns the
 * endpoint selects. The day and time arrive as `date` / `timestamp`; newer
 * servers also send `entry_date` / `entry_timestamp`.
 */
export interface CustomMeasurementRangeRow {
  category_id: string;
  value: string;
  hour?: number | null;
  date?: string;
  timestamp?: string;
  entry_date?: string;
  entry_timestamp?: string;
}

export interface SaveCustomMeasurementPayload {
  category_id: string;
  value: string | number | boolean;
  entry_date: string;
  entry_hour?: number | null;
  entry_timestamp?: string;
  notes?: string;
  source?: string;
  expected_unit?: string;
}

/**
 * One row of the per-category "latest manual value on or before a date" lookup
 * that backs previous-value hints.
 *
 * The shape is owned by `@workspace/shared` because the web check-in consumes
 * the same endpoint; re-exported here so existing importers keep their path and
 * the two clients cannot drift apart.
 */
export type { LatestManualCustomEntry } from '@workspace/shared';
