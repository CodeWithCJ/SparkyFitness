import type { SerumPoint } from './glp1.ts';
import type { FoodVariantNutrientField } from '../constants/foodVariantNutrients.ts';
import type { SharedScheduleRule } from './schedules.ts';

// Contract types for the v2 medications API (/api/v2/medications). Field
// names mirror the server's medicationSchemas.ts and repository columns —
// snake_case, straight from the database.

export type MedicationEntryStatus =
  'taken' | 'skipped' | 'snoozed' | 'prn_taken';

/** Meal timing for a scheduled dose, relative to the nearest meal. */
export type MedicationWithMeal =
  'before' | 'with' | 'after' | 'away_from_meals';

/**
 * A supplement's per-serving nutrition: the fixed food-variant nutrient columns
 * plus the user's own custom nutrients, keyed by custom nutrient name.
 */
export type MedicationNutrients = Partial<
  Record<FoodVariantNutrientField, number>
> & {
  custom_nutrients?: Record<string, number>;
};

export interface Medication {
  id: string;
  user_id: string;
  name: string;
  display_name: string | null;
  type_id: string | null;
  route_id: string | null;
  /**
   * Per-unit concentration of the medication (e.g. 500 mg per tablet), not
   * an amount to take. Display it as secondary information under the dose.
   */
  strength_value: number | null;
  strength_unit: string | null;
  /**
   * Default amount taken per administration, in dose_unit (e.g. 2 tablet).
   * Rows created by the web app may carry dose mirrored from strength
   * (dose ≡ strength, in strength units); such rows are valid and mean
   * "one unit per dose". Display precedence for a dose slot is
   * schedule.dose_amount → dose_amount → strength_value (see formatDose).
   */
  dose_amount: number | null;
  dose_unit: string | null;
  reason_text: string | null;
  effectiveness_rating: number | null;
  color: string | null;
  icon: string | null;
  photo_path: string | null;
  is_active: boolean;
  is_quick: boolean;
  is_glp1: boolean;
  /** A supplement counts toward the day's nutrition through `nutrients`. */
  is_supplement?: boolean;
  /** Nutrition per serving taken, for a supplement. Empty for a medication. */
  nutrients?: MedicationNutrients;
  notes: string | null;
  source: string;
  /**
   * Provider-stable id for an imported medication (Apple Health's medication
   * concept identifier). NULL for a row made in SparkyFitness.
   */
  source_id?: string | null;
  rxnorm_rxcui?: string | null;
  ndc?: string | null;
  prescriber?: string | null;
  pharmacy?: string | null;
  rx_number?: string | null;
  custom_fields: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  schedules?: MedicationSchedule[];
  /**
   * Stock (#4413), written only through PUT /:id/stock. `stock_quantity` is
   * what was counted at `stock_counted_at`; null means not tracked. Optional
   * because a server older than the feature sends none of these.
   */
  stock_quantity?: number | null;
  stock_counted_at?: string | null;
  /** Stock units one dose uses when the dose unit is a mass or volume. */
  stock_units_per_dose?: number | null;
  low_stock_threshold?: number | null;
  low_stock_days?: number | null;
  /** The count minus the doses taken since it. May be below 0. */
  stock_remaining?: number | null;
}

export interface MedicationSchedule extends SharedScheduleRule {
  id: string;
  medication_id: string;
  schedule_type_id: string;
  time_of_day: string | null;
  /**
   * Per-schedule override of the medication's default dose_amount,
   * implicitly in the medication's dose_unit — there is no unit column.
   */
  dose_amount: number | null;
  days_of_week: number[] | null;
  interval_days: number | null;
  day_of_month: number | null;
  cycle_on_days: number | null;
  cycle_off_days: number | null;
  prn_reason: string | null;
  prn_max_per_day: number | null;
  with_meal: MedicationWithMeal | null;
  start_date: string | null;
  end_date: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export type MedicationDetail = Medication & { schedules: MedicationSchedule[] };

export interface CreateScheduleInput {
  /** Picked by the mobile app so it can repeat the create; see `client_id`. */
  id?: string;
  schedule_type_id: string;
  /** 'HH:MM' or 'HH:MM:SS'. Null for schedules without a fixed time (e.g. PRN). */
  time_of_day?: string | null;
  dose_amount?: number | null;
  days_of_week?: number[] | null;
  interval_days?: number | null;
  day_of_month?: number | null;
  cycle_on_days?: number | null;
  cycle_off_days?: number | null;
  with_meal?: MedicationWithMeal | null;
  prn_reason?: string | null;
  prn_max_per_day?: number | null;
  /** 'YYYY-MM-DD' calendar-day string. */
  start_date?: string | null;
  /** 'YYYY-MM-DD' calendar-day string. */
  end_date?: string | null;
  active?: boolean;
  source?: string;
  custom_fields?: Record<string, unknown> | null;
}

/** source is set at creation and never updateable — the server ignores it on update. */
export type UpdateScheduleInput = Partial<
  Omit<CreateScheduleInput, 'source' | 'id'>
>;

export interface CreateMedicationInput {
  /** Picked by the mobile app so it can repeat the create. */
  id?: string;
  name: string;
  display_name?: string | null;
  type_id?: string | null;
  route_id?: string | null;
  strength_value?: number | null;
  strength_unit?: string | null;
  dose_amount?: number | null;
  dose_unit?: string | null;
  rxnorm_rxcui?: string | null;
  ndc?: string | null;
  prescriber?: string | null;
  pharmacy?: string | null;
  rx_number?: string | null;
  reason_text?: string | null;
  effectiveness_rating?: number | null;
  color?: string | null;
  icon?: string | null;
  photo_path?: string | null;
  is_active?: boolean;
  is_quick?: boolean;
  is_glp1?: boolean;
  is_supplement?: boolean;
  nutrients?: MedicationNutrients;
  notes?: string | null;
  source?: string;
  custom_fields?: Record<string, unknown>;
}

export type UpdateMedicationInput = Partial<Omit<CreateMedicationInput, 'id'>>;

/**
 * Body of PUT /:id/stock. An omitted key is left as stored. `quantity` is a
 * fresh count (null stops tracking); `add` is a refill on top of what is left.
 * Send at most one of the two.
 */
export interface UpdateMedicationStockInput {
  quantity?: number | null;
  add?: number;
  units_per_dose?: number | null;
  low_stock_threshold?: number | null;
  low_stock_days?: number | null;
  /** When `quantity` was counted, if that was before it is sent. */
  counted_at?: string;
  /** Repeats of the same refill are added once. */
  refill_id?: string;
}

export interface MedicationEntry {
  id: string;
  medication_id: string;
  schedule_id: string | null;
  user_id: string;
  status: MedicationEntryStatus;
  taken_at: string;
  scheduled_for: string | null;
  entry_date: string;
  med_name_snapshot: string | null;
  dose_amount_snapshot: number | null;
  dose_unit_snapshot: string | null;
  /** Strength of one unit when the dose was logged. Absent from an older server. */
  strength_value_snapshot?: number | null;
  strength_unit_snapshot?: string | null;
  notes: string | null;
  source: string;
  /**
   * Provider-stable id for an imported dose (the health store's sample id), so
   * a re-sync updates this row instead of adding a second one.
   */
  source_id?: string | null;
  /** Replay key from the mobile offline queue; see `client_id` on the table. */
  client_id?: string | null;
  custom_fields: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  /**
   * 'injection' rows are GLP-1 injection logs merged into the entries feed by
   * the server; their id is an injection id, so deletes must go through the
   * injection endpoint.
   */
  entry_type?: 'entry' | 'injection';
  /** Injection site — only populated on entry_type='injection' rows. */
  site?: string | null;
}

export interface CreateMedicationEntryInput {
  medication_id: string;
  schedule_id?: string | null;
  status?: MedicationEntryStatus;
  taken_at?: string | null;
  scheduled_for?: string | null;
  entry_date?: string | null;
  med_name_snapshot?: string | null;
  dose_amount_snapshot?: number | null;
  dose_unit_snapshot?: string | null;
  notes?: string | null;
  source?: string;
  schedules?: CreateScheduleInput[];
  custom_fields?: Record<string, unknown> | null;
  /** Replay key from the mobile offline queue; see `client_id` on the table. */
  client_id?: string;
}

export interface UpdateMedicationEntryInput {
  schedule_id?: string | null;
  status?: MedicationEntryStatus;
  taken_at?: string | null;
  scheduled_for?: string | null;
  entry_date?: string | null;
  notes?: string | null;
  custom_fields?: Record<string, unknown> | null;
  /**
   * The status this caller observed before writing. The server rechecks it at
   * commit time and answers 409 when the row moved on, so a batch action can
   * never overwrite a decision recorded after the read. Omit for writers
   * that did not read the row first.
   */
  expected_status?: MedicationEntryStatus;
  /**
   * The entry_date this caller observed; rechecked at commit time so a row
   * moved to another day cannot be written through a stale read.
   */
  expected_entry_date?: string | null;
  /**
   * The schedule_id this caller observed (null for schedule-less entries);
   * rechecked at commit time so a re-attributed row cannot be overwritten
   * through a stale read.
   */
  expected_schedule_id?: string | null;
}

export interface ListMedicationsOptions {
  glp1Only?: boolean;
  activeOnly?: boolean;
}

export interface ListMedicationEntriesOptions {
  fromDate?: string;
  toDate?: string;
  medicationId?: string;
}

// --- GLP-1 injections, pen/vial inventory and titration ---------------------

export interface MedicationPen {
  id: string;
  medication_id: string;
  kind: 'pen' | 'vial';
  label: string | null;
  dose_mg: number | null;
  concentration_mg_ml: number | null;
  volume_ml: number | null;
  doses_total: number | null;
  doses_used: number;
  status: 'sealed' | 'in_use' | 'finished';
  opened_at: string | null;
  expiry_date: string | null;
  bud_date: string | null;
  reorder_flag: boolean;
  reorder_threshold: number | null;
  notes: string | null;
}

export interface InjectionEntry {
  id: string;
  medication_id: string;
  pen_id: string | null;
  injected_at: string;
  entry_date: string;
  site: string | null;
  dose_mg: number | null;
  notes: string | null;
  /** Replay key from the mobile offline queue; see `client_id` on the table. */
  client_id?: string | null;
}

export interface TitrationStep {
  id: string;
  medication_id: string;
  dose_mg: number;
  dose_unit: string;
  start_date: string | null;
  planned_weeks: number | null;
  step_order: number;
  status: 'done' | 'active' | 'planned';
  is_taper: boolean;
  note: string | null;
}

export interface SerumCurveResponse {
  drugId: string | null;
  drugName?: string | null;
  curve: SerumPoint[];
  currentLevelFraction: number | null;
  /** Day positions of logged injections (relative to the curve anchor), for chart markers. */
  doseDays: number[];
  /**
   * ISO timestamp of day 0 (the earliest injection in the window), so the chart can
   * plot real dates instead of day offsets. Null when there is no curve to anchor.
   */
  anchorDate: string | null;
  disclaimer: string;
}

export interface SiteSuggestionResponse {
  suggestedSiteId: string;
  restingSiteIds: string[];
  sites: { id: string; label: string; region: string; side: string }[];
  restDays: number;
  /** User's customized active site ids (ordered), or null if using defaults. */
  activeSiteIds: string[] | null;
}

export interface LogInjectionInput {
  medication_id: string;
  /** Omit while deduct_pen is true to let the server auto-pick the pen (in-use first, else oldest sealed). */
  pen_id?: string | null;
  injected_at?: string;
  entry_date?: string | null;
  site?: string | null;
  /** Omit to let the server resolve it from the active titration step or the medication's default dose. */
  dose_mg?: number | null;
  deduct_pen?: boolean;
  notes?: string | null;
  /** Replay key from the mobile offline queue; see `client_id` on the table. */
  client_id?: string;
}

// pen_id/deduct_pen are deliberately not editable: delete and re-log to change the pen.
export interface UpdateInjectionInput {
  injected_at?: string;
  entry_date?: string | null;
  site?: string | null;
  dose_mg?: number | null;
  notes?: string | null;
  custom_fields?: Record<string, unknown> | null;
}

export type UpdateTitrationStepInput = Partial<
  Omit<TitrationStep, 'id' | 'medication_id'>
>;
