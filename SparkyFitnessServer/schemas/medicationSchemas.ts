import { z } from 'zod/v4';
import { SERUM_CURVE_MIN_STEP_DAYS } from '@workspace/shared';
import { optionalNullableNumber, optionalNullableInt } from './schema.utils.js';

const customFields = z.record(z.string(), z.unknown()).nullable().optional();
const optionalNullableString = z.string().nullable().optional();
const optionalDateString = z.string().nullable().optional(); // 'YYYY-MM-DD'
const nutrientValue = z.number().finite().nonnegative();
// A dose amount, when present, must be positive. Beyond being a sane display quantity, for
// a supplement it becomes the report's per-entry dose multiplier (COALESCE(ms.dose_amount,
// m.dose_amount)), where a zero or negative value would silently zero or subtract every
// nutrient in the daily total.
const positiveDoseAmount = z
  .number()
  .finite()
  .positive('dose_amount must be greater than 0')
  .nullable()
  .optional();

export const MedicationNutrientsSchema = z
  .object({
    calories: nutrientValue.optional(),
    protein: nutrientValue.optional(),
    carbs: nutrientValue.optional(),
    fat: nutrientValue.optional(),
    saturated_fat: nutrientValue.optional(),
    polyunsaturated_fat: nutrientValue.optional(),
    monounsaturated_fat: nutrientValue.optional(),
    trans_fat: nutrientValue.optional(),
    cholesterol: nutrientValue.optional(),
    sodium: nutrientValue.optional(),
    potassium: nutrientValue.optional(),
    dietary_fiber: nutrientValue.optional(),
    sugars: nutrientValue.optional(),
    vitamin_a: nutrientValue.optional(),
    vitamin_c: nutrientValue.optional(),
    calcium: nutrientValue.optional(),
    iron: nutrientValue.optional(),
    // Kept in step with the food_variants nutrient columns. The micronutrient
    // catalog offers Caffeine against fixedField caffeine_mg and the caffeine
    // kinetics query already reads nutrients_snapshot->>'caffeine_mg' off a
    // supplement, but this strict schema rejected the field -- so a
    // caffeinated supplement could be picked in the UI and never saved, and
    // the dose arm that reads it could never have any rows.
    caffeine_mg: nutrientValue.optional(),
    water_ml: nutrientValue.optional(),
    alcohol_g: nutrientValue.optional(),
    added_sugars: nutrientValue.optional(),
    custom_nutrients: z.record(z.string(), nutrientValue).optional(),
  })
  .strict();
export type MedicationNutrients = z.infer<typeof MedicationNutrientsSchema>;

// --------------------------------------------------------------------------
// Schedules
// --------------------------------------------------------------------------
/** An id the mobile app picked, so it can repeat a create (#4263). */
const clientMintedId = z.string().uuid().optional();

const ScheduleFieldsSchema = z
  .object({
    schedule_type_id: z.string().min(1, 'schedule_type_id is required'),
    time_of_day: optionalNullableString, // 'HH:MM' or 'HH:MM:SS'
    dose_amount: positiveDoseAmount,
    days_of_week: z.array(z.number().int().min(0).max(6)).nullable().optional(),
    interval_days: optionalNullableInt,
    day_of_month: z.number().int().min(1).max(31).nullable().optional(),
    cycle_on_days: optionalNullableInt,
    cycle_off_days: optionalNullableInt,
    with_meal: z
      .enum(['before', 'with', 'after', 'away_from_meals'])
      .nullable()
      .optional(),
    prn_reason: optionalNullableString,
    prn_max_per_day: optionalNullableInt,
    start_date: optionalDateString,
    end_date: optionalDateString,
    active: z.boolean().optional(),
    source: z.string().optional(),
    custom_fields: customFields,
  })
  .loose();
export const CreateScheduleBodySchema = ScheduleFieldsSchema.extend({
  id: clientMintedId,
});
export type CreateScheduleBody = z.infer<typeof CreateScheduleBodySchema>;

// Update is a partial patch — every field optional, including schedule_type_id.
export const UpdateScheduleBodySchema = ScheduleFieldsSchema.partial();
export type UpdateScheduleBody = z.infer<typeof UpdateScheduleBodySchema>;

// --------------------------------------------------------------------------
// Medications
// --------------------------------------------------------------------------
const MedicationFieldsSchema = z.object({
  name: z.string().min(1, 'name is required'),
  display_name: optionalNullableString,
  type_id: optionalNullableString,
  route_id: optionalNullableString,
  strength_value: optionalNullableNumber,
  strength_unit: optionalNullableString,
  dose_amount: positiveDoseAmount,
  dose_unit: optionalNullableString,
  rxnorm_rxcui: optionalNullableString,
  ndc: optionalNullableString,
  prescriber: optionalNullableString,
  pharmacy: optionalNullableString,
  rx_number: optionalNullableString,
  reason_text: optionalNullableString,
  effectiveness_rating: optionalNullableInt,
  color: optionalNullableString,
  icon: optionalNullableString,
  photo_path: optionalNullableString,
  is_active: z.boolean().optional(),
  is_quick: z.boolean().optional(),
  is_glp1: z.boolean().optional(),
  is_supplement: z.boolean().optional(),
  nutrients: MedicationNutrientsSchema.optional(),
  notes: optionalNullableString,
  source: z.string().optional(),
  custom_fields: customFields,
  schedules: z
    .array(CreateScheduleBodySchema)
    .max(20, 'At most 20 schedules may be created at once')
    .optional(),
});

export const CreateMedicationBodySchema = MedicationFieldsSchema.extend({
  id: clientMintedId,
}).loose();
export type CreateMedicationBody = z.infer<typeof CreateMedicationBodySchema>;

// Update is a partial patch — every field optional, including name.
export const UpdateMedicationBodySchema =
  MedicationFieldsSchema.partial().loose();
export type UpdateMedicationBody = z.infer<typeof UpdateMedicationBodySchema>;

// Stock (#4413). An omitted key is left as stored.
const stockAmount = z.number().min(0).max(1_000_000);
export const UpdateMedicationStockBodySchema = z
  .object({
    quantity: stockAmount.nullable().optional(),
    add: stockAmount.positive().optional(),
    units_per_dose: stockAmount.positive().nullable().optional(),
    low_stock_threshold: stockAmount.nullable().optional(),
    low_stock_days: z.number().int().min(0).max(365).nullable().optional(),
    // When `quantity` was counted, for a count made with no connection.
    counted_at: z.string().datetime({ offset: true }).optional(),
    // Repeats of the same refill are added once.
    refill_id: z.string().uuid().optional(),
  })
  .strict()
  .refine((body) => body.add === undefined || body.quantity === undefined, {
    message: 'Send either quantity or add, not both',
    path: ['add'],
  });
export type UpdateMedicationStockBody = z.infer<
  typeof UpdateMedicationStockBodySchema
>;

// --------------------------------------------------------------------------
// Pens / vials
// --------------------------------------------------------------------------
const PenFieldsSchema = z.object({
  kind: z.enum(['pen', 'vial']).optional(),
  label: optionalNullableString,
  dose_mg: optionalNullableNumber,
  concentration_mg_ml: optionalNullableNumber,
  volume_ml: optionalNullableNumber,
  doses_total: optionalNullableInt,
  doses_used: optionalNullableInt,
  status: z.enum(['sealed', 'in_use', 'finished']).optional(),
  opened_at: optionalDateString,
  expiry_date: optionalDateString,
  bud_date: optionalDateString,
  reorder_flag: z.boolean().optional(),
  reorder_threshold: optionalNullableInt,
  notes: optionalNullableString,
  source: z.string().optional(),
  custom_fields: customFields,
});
export const CreatePenBodySchema = PenFieldsSchema.extend({
  id: clientMintedId,
}).loose();
export type CreatePenBody = z.infer<typeof CreatePenBodySchema>;
export const UpdatePenBodySchema = PenFieldsSchema.partial().loose();
export type UpdatePenBody = z.infer<typeof UpdatePenBodySchema>;

// --------------------------------------------------------------------------
// Injections
// --------------------------------------------------------------------------
export const CreateInjectionBodySchema = z
  .object({
    medication_id: z.string().uuid(),
    pen_id: z.string().uuid().nullable().optional(),
    injected_at: z.string().nullable().optional(), // ISO timestamp
    entry_date: optionalDateString,
    site: optionalNullableString,
    dose_mg: optionalNullableNumber,
    notes: optionalNullableString,
    /**
     * when true, increment the pen's doses_used in the same txn; with a pen_id that pen is
     * used, without one the best candidate pen is auto-picked (in-use first, else oldest
     * sealed with doses remaining)
     */
    deduct_pen: z.boolean().optional(),
    source: z.string().optional(),
    custom_fields: customFields,
    /** Replay key from the mobile offline queue. */
    client_id: z.string().uuid().optional(),
  })
  .loose();
export type CreateInjectionBody = z.infer<typeof CreateInjectionBodySchema>;

// Update is a partial patch. pen_id/deduct_pen are deliberately excluded — inventory
// deduction can't be re-pointed after the fact; delete and re-log instead.
export const UpdateInjectionBodySchema = z
  .object({
    injected_at: z.string().nullable().optional(), // ISO timestamp
    entry_date: optionalDateString,
    site: optionalNullableString,
    dose_mg: optionalNullableNumber,
    notes: optionalNullableString,
    source: z.string().optional(),
    custom_fields: customFields,
  })
  .loose();
export type UpdateInjectionBody = z.infer<typeof UpdateInjectionBodySchema>;

// --------------------------------------------------------------------------
// Titration / taper steps
// --------------------------------------------------------------------------
const TitrationStepFieldsSchema = z
  .object({
    dose_mg: z.number(),
    dose_unit: z.string().optional(),
    start_date: optionalDateString,
    planned_weeks: optionalNullableInt,
    step_order: optionalNullableInt,
    status: z.enum(['done', 'active', 'planned']).optional(),
    is_taper: z.boolean().optional(),
    note: optionalNullableString,
    source: z.string().optional(),
    custom_fields: customFields,
  })
  .loose();
export const CreateTitrationStepBodySchema = TitrationStepFieldsSchema.extend({
  id: clientMintedId,
});
export type CreateTitrationStepBody = z.infer<
  typeof CreateTitrationStepBodySchema
>;

// Update is a partial patch — every field optional, including dose_mg.
export const UpdateTitrationStepBodySchema =
  TitrationStepFieldsSchema.partial();
export type UpdateTitrationStepBody = z.infer<
  typeof UpdateTitrationStepBodySchema
>;

// --------------------------------------------------------------------------
// Param / query schemas
// --------------------------------------------------------------------------
export const MedicationIdParamSchema = z
  .object({ medicationId: z.string().uuid() })
  .loose();
export type MedicationIdParam = z.infer<typeof MedicationIdParamSchema>;

export const ListMedicationsQuerySchema = z
  .object({
    glp1Only: z.coerce.boolean().optional(),
    activeOnly: z.coerce.boolean().optional(),
  })
  .loose();
export type ListMedicationsQuery = z.infer<typeof ListMedicationsQuerySchema>;

const SERUM_CURVE_MAX_DAY = 36500;
const serumCurveDay = z.coerce
  .number()
  .finite()
  .min(-SERUM_CURVE_MAX_DAY)
  .max(SERUM_CURVE_MAX_DAY);

export const SerumCurveQuerySchema = z
  .object({
    fromDay: serumCurveDay.optional(),
    toDay: serumCurveDay.optional(),
    stepDays: z.coerce
      .number()
      .finite()
      .min(SERUM_CURVE_MIN_STEP_DAYS)
      .optional(),
  })
  .loose()
  .refine(
    (q) =>
      q.fromDay === undefined || q.toDay === undefined || q.toDay >= q.fromDay,
    { message: 'toDay must not be before fromDay', path: ['toDay'] }
  );
export type SerumCurveQuery = z.infer<typeof SerumCurveQuerySchema>;

// --------------------------------------------------------------------------
// Medication Entries
// --------------------------------------------------------------------------
export const CreateMedicationEntryBodySchema = z
  .object({
    medication_id: z.string().uuid(),
    schedule_id: z.string().uuid().nullable().optional(),
    status: z.enum(['taken', 'skipped', 'snoozed', 'prn_taken']).optional(),
    taken_at: z.string().nullable().optional(),
    scheduled_for: z.string().nullable().optional(),
    entry_date: optionalDateString,
    med_name_snapshot: optionalNullableString,
    dose_amount_snapshot: optionalNullableNumber,
    dose_unit_snapshot: optionalNullableString,
    notes: optionalNullableString,
    source: z.string().optional(),
    custom_fields: customFields,
    /** Replay key from the mobile offline queue. */
    client_id: z.string().uuid().optional(),
  })
  .loose();
export type CreateMedicationEntryBody = z.infer<
  typeof CreateMedicationEntryBodySchema
>;

// Update is a partial patch — chiefly for correcting the "when" (taken_at/entry_date)
// of a dose logged after the fact. medication_id is not editable.
export const UpdateMedicationEntryBodySchema = z
  .object({
    schedule_id: z.string().uuid().nullable().optional(),
    status: z.enum(['taken', 'skipped', 'snoozed', 'prn_taken']).optional(),
    taken_at: z.string().nullable().optional(),
    scheduled_for: z.string().nullable().optional(),
    entry_date: optionalDateString,
    notes: optionalNullableString,
    custom_fields: customFields,
    // The status/day/slot this caller observed before writing. The
    // repository rechecks each in the UPDATE's WHERE, so a stale read (e.g.
    // a batch that decided a slot was pending) can neither overwrite a
    // decision recorded between the read and the commit, nor act on a row
    // that has since moved to another day or slot. Optional: writers that
    // did not read the row first omit them and keep the unconditional
    // behaviour.
    expected_status: z
      .enum(['taken', 'skipped', 'snoozed', 'prn_taken'])
      .optional(),
    expected_entry_date: optionalDateString,
    expected_schedule_id: z.string().uuid().nullable().optional(),
  })
  .loose();
export type UpdateMedicationEntryBody = z.infer<
  typeof UpdateMedicationEntryBodySchema
>;

export const ListMedicationEntriesQuerySchema = z
  .object({
    fromDate: optionalDateString,
    toDate: optionalDateString,
    medicationId: z.string().uuid().optional(),
  })
  .loose();
export type ListMedicationEntriesQuery = z.infer<
  typeof ListMedicationEntriesQuerySchema
>;

// --------------------------------------------------------------------------
// Display Preferences
// --------------------------------------------------------------------------
export const UpdateMedicationDisplayPreferencesBodySchema = z
  .object({
    visible_items: z.array(z.string()),
  })
  .loose();
export type UpdateMedicationDisplayPreferencesBody = z.infer<
  typeof UpdateMedicationDisplayPreferencesBodySchema
>;

export const DisplayPreferenceParamsSchema = z.object({
  viewGroup: z.string().min(1).max(50),
  platform: z.string().min(1).max(20),
});
export type DisplayPreferenceParams = z.infer<
  typeof DisplayPreferenceParamsSchema
>;
