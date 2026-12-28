import { tool } from 'ai';
import { instantForDay, todayInZone } from '@workspace/shared';
import { log } from '../../config/logging.js';
import medicationRepository from '../../models/medicationRepository.js';
import medicationEntryRepository from '../../models/medicationEntryRepository.js';
import { MedicationEntryReferenceError } from '../../utils/medicationEntryErrors.js';
import injectionRepository from '../../models/injectionRepository.js';
import CustomNutrientService from '../../services/customNutrientService.js';
import { actorUserIdFor } from '../../db/poolManager.js';
import { stripNutritionWritesWithoutDiaryAccess } from '../../utils/supplementNutritionAccess.js';
import { ERRORS } from './errors.js';
import { dayString, formatConfirmation, formatList } from './formatting.js';
import { normalizeActionArgs } from './dates.js';
import { formatActionZodError, settleDate } from './crossActionKeys.js';
import type { MedicationNutrients } from '../../schemas/medicationSchemas.js';
import {
  manageMedicationsSchema,
  manageMedicationsInput,
  type ManageMedicationsInput,
} from './schemas/medications.js';

interface MedicationSummary {
  id: string;
  display_name: string | null;
  name: string;
}

interface ScheduleSummary {
  time_of_day: string | null;
}

interface MedicationRow {
  nutrients?: Record<string, unknown> | null;
  id: string;
  display_name: string | null;
  name: string;
  strength_value: number | null;
  strength_unit: string | null;
  is_active: boolean;
  schedules: ScheduleSummary[];
}

interface MedicationDetailRow extends MedicationRow {
  dose_amount: number | null;
  dose_unit: string | null;
  is_glp1: boolean;
  is_supplement?: boolean | null;
  nutrients?: Record<string, unknown> | null;
  reason_text: string | null;
  notes: string | null;
  schedules: {
    id: string;
    time_of_day: string | null;
    active: boolean | null;
    dose_amount: number | null;
    prn_reason: string | null;
  }[];
}

interface MedicationEntryRow {
  status: string;
  med_name_snapshot: string | null;
  entry_date: string;
  dose_amount_snapshot: number | null;
  dose_unit_snapshot: string | null;
  notes: string | null;
  entry_type: string | null;
}

interface InjectionRow {
  entry_date: string;
  dose_mg: number | null;
  site: string | null;
  notes: string | null;
}

interface InjectionWithPenRow extends InjectionRow {
  pen: {
    doses_used: number;
    doses_total: number | null;
  } | null;
}

interface MedicationMutationRow {
  id: string;
  display_name: string | null;
  name: string;
  strength_value: number | null;
  strength_unit: string | null;
  is_active: boolean;
}

interface ScheduleRow {
  id: string;
  schedule_type_id: string;
  time_of_day: string | null;
  dose_amount: number | null;
  active: boolean | null;
  prn_reason: string | null;
}

interface PreProcessedArgs {
  action?: string;
  entry_date?: string;
  date?: string;
  dosage?: number;
  dosage_unit?: string;
  dose_amount_snapshot?: number;
  dose_unit_snapshot?: string;
  medication_id?: string;
  medication_name?: string;
  status?: string;
  taken_at?: string;
  notes?: string | null;
  glp1_only?: boolean;
  active_only?: boolean;
  from_date?: string;
  to_date?: string;
  dose_mg?: number;
  site?: string;
  deduct_pen?: boolean;
  entry_id?: string;
  name?: string;
  strength_value?: number | null;
  strength_unit?: string | null;
  dose_amount?: number | null;
  dose_unit?: string | null;
  type_id?: string | null;
  reason_text?: string | null;
  is_glp1?: boolean;
  is_supplement?: boolean;
  nutrients?: MedicationNutrients;
  is_active?: boolean;
  schedule_id?: string;
  schedule_type_id?: string;
  time_of_day?: string;
  days_of_week?: number[];
  interval_days?: number;
  with_meal?: 'before' | 'with' | 'after';
  prn_reason?: string;
  start_date?: string;
}

const VALID_ACTIONS = [
  'list_medications',
  'get_medication',
  'log',
  'list_entries',
  'update_entry',
  'delete_entry',
  'log_injection',
  'list_injections',
  'create_medication',
  'update_medication',
  'delete_medication',
  'list_schedules',
  'add_schedule',
  'delete_schedule',
];

// Units of the built-in food nutrient columns; the rest are grams.
const BUILTIN_NUTRIENT_UNITS: Record<string, string> = {
  calories: 'kcal',
  cholesterol: 'mg',
  sodium: 'mg',
  potassium: 'mg',
  vitamin_a: 'µg',
  vitamin_c: 'mg',
  calcium: 'mg',
  iron: 'mg',
  caffeine_mg: 'mg',
  water_ml: 'mL',
};

/** A schedule dose in the medication's own unit; no unit when it has none. */
function scheduleDose(
  amount: number | string,
  med: { dose_unit?: string | null; strength_unit?: string | null }
): string {
  const unit = med.dose_unit || med.strength_unit;
  return unit ? `${amount} ${unit}` : String(amount);
}

/** The unit each of the person's custom nutrients was defined with. */
async function customNutrientUnits(
  userId: string
): Promise<Map<string, string>> {
  const rows: { name: string; unit: string }[] =
    await CustomNutrientService.getCustomNutrients(userId);
  return new Map(rows.map((row) => [row.name, row.unit]));
}

function describeNutrients(
  nutrients: Record<string, unknown> | null | undefined,
  customUnits: Map<string, string>
): string {
  if (!nutrients) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(nutrients)) {
    if (key === 'custom_nutrients' && value && typeof value === 'object') {
      for (const [name, amount] of Object.entries(value)) {
        const unit = customUnits.get(name);
        parts.push(`${name} ${String(amount)}${unit ? ` ${unit}` : ''}`);
      }
    } else if (typeof value === 'number') {
      parts.push(`${key} ${value} ${BUILTIN_NUTRIENT_UNITS[key] ?? 'g'}`);
    }
  }
  return parts.join(', ');
}

/** The medication a name (as shown) or an ID points to, or null. */
export async function resolveMedicationId(
  userId: string,
  nameOrId: string | undefined
): Promise<string | null> {
  if (!nameOrId) return null;
  const uuidRe =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRe.test(nameOrId)) return nameOrId;
  const meds: MedicationSummary[] = await medicationRepository.listMedications(
    userId,
    {}
  );
  const q = nameOrId.trim().toLowerCase();
  const match = meds.find(
    (m) => (m.display_name || m.name).toLowerCase() === q
  );
  return match?.id ?? null;
}

export function buildMedicationTools(userId: string, tz: string) {
  return {
    sparky_manage_medications: tool({
      description: `Medication tracking: manage medications and schedules, log doses, and view history.

Actions:
- list_medications(glp1_only?, active_only?)
- get_medication(medication_id)
- create_medication(name, strength_value?, strength_unit?, dose_amount?, dose_unit?, type_id?, reason_text?, is_glp1?, is_supplement?, nutrients?, is_active?, notes?)
- update_medication(medication_id, name?, strength_value?, strength_unit?, dose_amount?, dose_unit?, type_id?, reason_text?, is_glp1?, is_supplement?, nutrients?, is_active?, notes?)
- delete_medication(medication_id)
- list_schedules(medication_id)
- add_schedule(medication_id, schedule_type_id?, time_of_day?, dose_amount?, days_of_week?, interval_days?, with_meal?, prn_reason?, start_date?)
- delete_schedule(schedule_id)
- log(medication_id?|medication_name?, schedule_id?, status?, taken_at?, entry_date?, dosage?, dosage_unit?, notes?) — pass schedule_id for a medication taken several times a day; without it the dose counts for the slot nearest taken_at
- list_entries(medication_id?, from_date?, to_date?)
- update_entry(entry_id, status?, taken_at?, entry_date?, notes?)
- delete_entry(entry_id)
- log_injection(medication_id?|medication_name?, dose_mg?, site?, deduct_pen?, entry_date?, notes?)
- list_injections(medication_id?, from_date?, to_date?)`,
      inputSchema: manageMedicationsInput,
      execute: async (rawArgs) => {
        const normalized = normalizeActionArgs(
          rawArgs,
          tz,
          VALID_ACTIONS,
          (args: Record<string, unknown>) => {
            if (args.schedule_id) {
              // A slot named with dose details is a log for that slot; a bare
              // schedule id stays a delete_schedule, as before logs took one.
              const isDoseLog =
                args.status !== undefined ||
                args.taken_at !== undefined ||
                args.medication_id !== undefined ||
                args.medication_name !== undefined ||
                args.dosage !== undefined;
              return isDoseLog ? 'log' : 'delete_schedule';
            }
            if (
              args.schedule_type_id ||
              args.time_of_day ||
              args.days_of_week ||
              args.interval_days ||
              args.with_meal ||
              args.prn_reason ||
              args.start_date
            ) {
              return 'add_schedule';
            }
            const hasMedicationUpdateField =
              args.name !== undefined ||
              args.strength_value !== undefined ||
              args.strength_unit !== undefined ||
              args.dose_amount !== undefined ||
              args.dose_unit !== undefined ||
              args.type_id !== undefined ||
              args.reason_text !== undefined ||
              args.is_glp1 !== undefined ||
              args.is_supplement !== undefined ||
              args.nutrients !== undefined ||
              args.is_active !== undefined;
            if (args.entry_id) {
              if (
                args.status !== undefined ||
                args.taken_at !== undefined ||
                args.entry_date !== undefined ||
                args.date !== undefined ||
                args.notes !== undefined
              ) {
                return 'update_entry';
              }
              return 'delete_entry';
            }
            if (args.site || args.dose_mg || args.deduct_pen !== undefined) {
              return 'log_injection';
            }
            if (args.medication_name || args.dosage !== undefined) return 'log';
            if (args.status) return 'log';
            if (hasMedicationUpdateField) {
              return args.medication_id
                ? 'update_medication'
                : 'create_medication';
            }
            if (args.medication_id) {
              if (args.from_date || args.to_date) return 'list_entries';
              return 'get_medication';
            }
            if (args.from_date || args.to_date) return 'list_injections';
            if (
              args.glp1_only !== undefined ||
              args.active_only !== undefined
            ) {
              return 'list_medications';
            }
            return 'list_medications';
          }
        ) as PreProcessedArgs;

        settleDate(normalized, manageMedicationsSchema);

        if (
          normalized.dosage !== undefined &&
          normalized.dose_amount_snapshot === undefined
        ) {
          normalized.dose_amount_snapshot = normalized.dosage;
        }
        delete normalized.dosage;

        if (normalized.dosage_unit && !normalized.dose_unit_snapshot) {
          normalized.dose_unit_snapshot = normalized.dosage_unit;
        }
        delete normalized.dosage_unit;

        if (normalized.medication_name && !normalized.medication_id) {
          const resolvedId = await resolveMedicationId(
            userId,
            normalized.medication_name
          );
          if (!resolvedId) {
            return ERRORS.VALIDATION(
              `Medication "${normalized.medication_name}" not found.`
            );
          }
          normalized.medication_id = resolvedId;
          delete normalized.medication_name;
        }

        const parsed = manageMedicationsSchema.safeParse(normalized);
        if (!parsed.success)
          return formatActionZodError(
            parsed.error,
            manageMedicationsSchema,
            normalized.action,
            tz
          );
        const args: ManageMedicationsInput = parsed.data;
        try {
          switch (args.action) {
            case 'list_medications': {
              const meds: MedicationRow[] =
                await medicationRepository.listMedications(userId, {
                  glp1Only: args.glp1_only,
                  activeOnly: args.active_only,
                });
              const units = meds.some((m) => m.nutrients)
                ? await customNutrientUnits(userId)
                : new Map<string, string>();
              return formatList(meds, 'Medications', (m) => {
                let text = `**${m.display_name || m.name}**`;
                if (m.strength_value && m.strength_unit) {
                  text += ` — ${m.strength_value}${m.strength_unit}`;
                }
                if (!m.is_active) text += ' (inactive)';
                text += `\n  ID: ${m.id}`;
                const facts = describeNutrients(m.nutrients, units);
                if (facts) text += `\n  Nutrients per serving: ${facts}`;
                const schedules = m.schedules || [];
                if (schedules.length > 0) {
                  const times = schedules
                    .map((s) => s.time_of_day || 'as needed')
                    .join(', ');
                  text += `\n  Schedules: ${times}`;
                }
                return text;
              });
            }
            case 'get_medication': {
              const med: MedicationDetailRow | null =
                await medicationRepository.getMedicationById(
                  userId,
                  args.medication_id
                );
              if (!med)
                return ERRORS.NOT_FOUND('Medication', args.medication_id);
              let text = `**${med.display_name || med.name}**`;
              if (med.strength_value && med.strength_unit) {
                text += ` — ${med.strength_value}${med.strength_unit}`;
              }
              if (med.dose_amount && med.dose_unit) {
                text += `\nDose: ${med.dose_amount} ${med.dose_unit}`;
              }
              text += `\nActive: ${med.is_active ? 'Yes' : 'No'}`;
              if (med.is_glp1) text += '\nType: GLP-1';
              if (med.is_supplement) {
                text += '\nType: Supplement';
                const facts = describeNutrients(
                  med.nutrients,
                  med.nutrients ? await customNutrientUnits(userId) : new Map()
                );
                if (facts) text += `\nNutrients per serving: ${facts}`;
              }
              if (med.reason_text) text += `\nReason: ${med.reason_text}`;
              if (med.notes) text += `\nNotes: ${med.notes}`;
              text += `\nID: ${med.id}`;
              const schedules = med.schedules || [];
              if (schedules.length > 0) {
                text += '\n\n**Schedules:**';
                for (const s of schedules) {
                  text += `\n- ${s.time_of_day || 'Any time'}`;
                  if (!s.active) text += ' (inactive)';
                  if (s.dose_amount)
                    text += ` | ${scheduleDose(s.dose_amount, med)}`;
                  if (s.prn_reason) text += ` | PRN: ${s.prn_reason}`;
                  text += ` | ID: ${s.id}`;
                }
              }
              return text;
            }
            case 'log': {
              if (!args.entry_date) args.entry_date = todayInZone(tz);
              // Only the day is known: noon stands in for the time.
              const timeAssumed =
                !args.taken_at && args.entry_date !== todayInZone(tz);
              if (!args.taken_at) {
                args.taken_at = instantForDay(
                  args.entry_date,
                  tz
                ).toISOString();
              }
              let entry: MedicationEntryRow;
              try {
                entry = await medicationEntryRepository.createEntry(userId, {
                  medication_id: args.medication_id!,
                  ...(args.schedule_id
                    ? { schedule_id: args.schedule_id }
                    : {}),
                  status: args.status,
                  taken_at: args.taken_at,
                  entry_date: args.entry_date!,
                  dose_amount_snapshot: args.dose_amount_snapshot ?? undefined,
                  dose_unit_snapshot: args.dose_unit_snapshot ?? undefined,
                  notes: args.notes ?? null,
                  ...(timeAssumed && {
                    custom_fields: { assumed_taken_at: args.taken_at },
                  }),
                });
              } catch (error) {
                // Not the caller's medication or slot: say so, instead of a database error.
                if (error instanceof MedicationEntryReferenceError) {
                  return error.reason === 'schedule_mismatch'
                    ? ERRORS.NOT_FOUND('Schedule', args.schedule_id!)
                    : ERRORS.NOT_FOUND('Medication', args.medication_id!);
                }
                throw error;
              }
              let detail = `"${entry.status}"`;
              if (entry.dose_amount_snapshot) {
                detail += ` (${entry.dose_amount_snapshot} ${entry.dose_unit_snapshot || ''})`;
              }
              return formatConfirmation(
                `Dose logged as ${detail} for ${entry.med_name_snapshot} on ${dayString(entry.entry_date)}.`
              );
            }
            case 'list_entries': {
              const entries: MedicationEntryRow[] =
                await medicationEntryRepository.listEntriesWithInjections(
                  userId,
                  {
                    fromDate: args.from_date,
                    toDate: args.to_date,
                    medicationId: args.medication_id,
                  }
                );
              return formatList(entries, 'Medication Entries', (e) => {
                const icon =
                  e.status === 'taken'
                    ? '✅'
                    : e.status === 'skipped'
                      ? '❌'
                      : e.status === 'snoozed'
                        ? '⏰'
                        : '💊';
                let text = `${icon} ${e.med_name_snapshot || 'Unknown'} — ${e.status} on ${dayString(e.entry_date)}`;
                if (e.dose_amount_snapshot) {
                  text += ` (${e.dose_amount_snapshot} ${e.dose_unit_snapshot || ''})`;
                }
                if (e.notes) text += ` — ${e.notes}`;
                if (e.entry_type === 'injection') text += ' [injection]';
                return text;
              });
            }
            case 'update_entry': {
              const entry: MedicationEntryRow | null =
                await medicationEntryRepository.updateEntry(
                  userId,
                  args.entry_id,
                  {
                    status: args.status,
                    taken_at: args.taken_at,
                    entry_date: args.entry_date,
                    notes: args.notes !== undefined ? args.notes : undefined,
                  }
                );
              if (!entry) return ERRORS.NOT_FOUND('Entry', args.entry_id);
              return formatConfirmation(
                `Entry updated (${entry.status}) for ${entry.med_name_snapshot} on ${dayString(entry.entry_date)}.`
              );
            }
            case 'delete_entry': {
              const ok = await medicationEntryRepository.deleteEntry(
                userId,
                args.entry_id
              );
              if (!ok) return ERRORS.NOT_FOUND('Entry', args.entry_id);
              return formatConfirmation('Entry deleted.');
            }
            case 'log_injection': {
              if (!args.entry_date) args.entry_date = todayInZone(tz);
              const injection: InjectionWithPenRow =
                await injectionRepository.createInjection(userId, {
                  medication_id: args.medication_id!,
                  dose_mg: args.dose_mg,
                  site: args.site ?? null,
                  deduct_pen: args.deduct_pen,
                  entry_date: args.entry_date!,
                  injected_at: instantForDay(args.entry_date, tz).toISOString(),
                  notes: args.notes ?? null,
                });
              let text = `Injection logged (${injection.dose_mg} mg) for ${dayString(injection.entry_date)}.`;
              if (injection.pen) {
                text += ` Pen: ${injection.pen.doses_used}/${injection.pen.doses_total ?? '?'} doses used.`;
              }
              return formatConfirmation(text);
            }
            case 'list_injections': {
              const injections: InjectionRow[] =
                await injectionRepository.listInjections(userId, {
                  medicationId: args.medication_id,
                  fromDate: args.from_date,
                  toDate: args.to_date,
                });
              return formatList(
                injections,
                'Injections',
                (i) =>
                  `${dayString(i.entry_date)}: ${i.dose_mg} mg${i.site ? ` at ${i.site}` : ''}${i.notes ? ` — ${i.notes}` : ''}`
              );
            }
            case 'create_medication': {
              // Nutrition fields need diary access, as on the REST route.
              const nutritionFields = {
                nutrients: args.nutrients,
                is_supplement: args.is_supplement,
                dose_amount: args.dose_amount,
              };
              await stripNutritionWritesWithoutDiaryAccess(nutritionFields, {
                accountId: userId,
                actorId: actorUserIdFor(userId),
                keepSupplementFlag: true,
                targetIsSupplement: async () => false,
              });
              const med: MedicationMutationRow =
                await medicationRepository.createMedication(userId, {
                  name: args.name!,
                  strength_value: args.strength_value ?? undefined,
                  strength_unit: args.strength_unit ?? undefined,
                  dose_amount:
                    (nutritionFields.dose_amount as
                      number | null | undefined) ?? undefined,
                  dose_unit: args.dose_unit ?? undefined,
                  type_id: args.type_id ?? undefined,
                  reason_text: args.reason_text ?? undefined,
                  is_glp1: args.is_glp1,
                  is_supplement: nutritionFields.is_supplement as
                    boolean | undefined,
                  nutrients: nutritionFields.nutrients as
                    MedicationNutrients | undefined,
                  is_active: args.is_active,
                  notes: args.notes ?? undefined,
                });
              let label = `**${med.display_name || med.name}**`;
              if (med.strength_value && med.strength_unit) {
                label += ` — ${med.strength_value}${med.strength_unit}`;
              }
              return formatConfirmation(
                `Medication ${label} created (ID: ${med.id}).`
              );
            }
            case 'update_medication': {
              const nutritionFields = {
                nutrients: args.nutrients,
                is_supplement: args.is_supplement,
                dose_amount: args.dose_amount,
              };
              await stripNutritionWritesWithoutDiaryAccess(nutritionFields, {
                accountId: userId,
                actorId: actorUserIdFor(userId),
                keepSupplementFlag: false,
                targetIsSupplement: async () =>
                  Boolean(
                    (
                      (await medicationRepository.getMedicationById(
                        userId,
                        args.medication_id
                      )) as { is_supplement?: boolean } | null
                    )?.is_supplement
                  ),
              });
              const med: MedicationMutationRow | null =
                await medicationRepository.updateMedication(
                  userId,
                  args.medication_id,
                  {
                    name: args.name ?? undefined,
                    strength_value: args.strength_value,
                    strength_unit: args.strength_unit,
                    dose_amount: nutritionFields.dose_amount as
                      number | null | undefined,
                    dose_unit: args.dose_unit,
                    type_id: args.type_id,
                    reason_text: args.reason_text,
                    is_glp1: args.is_glp1,
                    is_supplement: nutritionFields.is_supplement as
                      boolean | undefined,
                    nutrients: nutritionFields.nutrients as
                      MedicationNutrients | undefined,
                    is_active: args.is_active,
                    notes: args.notes,
                  }
                );
              if (!med)
                return ERRORS.NOT_FOUND('Medication', args.medication_id);
              let label = `**${med.display_name || med.name}**`;
              if (med.strength_value && med.strength_unit) {
                label += ` — ${med.strength_value}${med.strength_unit}`;
              }
              return formatConfirmation(`Medication ${label} updated.`);
            }
            case 'delete_medication': {
              const ok = await medicationRepository.deleteMedication(
                userId,
                args.medication_id
              );
              if (!ok)
                return ERRORS.NOT_FOUND('Medication', args.medication_id);
              return formatConfirmation('Medication deleted.');
            }
            case 'list_schedules': {
              const med: MedicationDetailRow | null =
                await medicationRepository.getMedicationById(
                  userId,
                  args.medication_id
                );
              if (!med)
                return ERRORS.NOT_FOUND('Medication', args.medication_id);
              const schedules = (med.schedules || []) as ScheduleRow[];
              return formatList(
                schedules,
                `Schedules for ${med.display_name || med.name}`,
                (s) => {
                  let text = `**${s.time_of_day || 'Any time'}** (${s.schedule_type_id})`;
                  if (!s.active) text += ' (inactive)';
                  if (s.dose_amount)
                    text += ` | ${scheduleDose(s.dose_amount, med)}`;
                  if (s.prn_reason) text += ` | PRN: ${s.prn_reason}`;
                  text += `\n  ID: ${s.id}`;
                  return text;
                }
              );
            }
            case 'add_schedule': {
              const schedule: ScheduleRow =
                await medicationRepository.addSchedule(
                  userId,
                  args.medication_id,
                  {
                    schedule_type_id: args.schedule_type_id,
                    time_of_day: args.time_of_day ?? null,
                    dose_amount: args.dose_amount ?? undefined,
                    days_of_week: args.days_of_week ?? null,
                    interval_days: args.interval_days ?? null,
                    with_meal: args.with_meal ?? null,
                    prn_reason: args.prn_reason ?? null,
                    start_date: args.start_date ?? null,
                  }
                );
              return formatConfirmation(
                `Schedule added (${schedule.schedule_type_id}${schedule.time_of_day ? ` at ${schedule.time_of_day}` : ''}, ID: ${schedule.id}).`
              );
            }
            case 'delete_schedule': {
              const ok = await medicationRepository.deleteSchedule(
                userId,
                args.schedule_id
              );
              if (!ok) return ERRORS.NOT_FOUND('Schedule', args.schedule_id);
              return formatConfirmation('Schedule deleted.');
            }
            default:
              return ERRORS.INVALID_ACTION(
                (args as { action?: string }).action ?? 'unknown',
                VALID_ACTIONS
              );
          }
        } catch (error) {
          log('error', '[Medication Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
