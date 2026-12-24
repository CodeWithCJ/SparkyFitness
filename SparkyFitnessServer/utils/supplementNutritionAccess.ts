import { canAccessUserData } from './permissionUtils.js';

/** The fields of a medication write that change what a supplement counts as nutrition. */
export interface NutritionWriteFields {
  nutrients?: unknown;
  is_supplement?: unknown;
  dose_amount?: unknown;
}

/**
 * A medication write that carries a supplement's nutrients, turns the flag on,
 * or changes its dose is a nutrition write: it shifts a person's daily totals.
 * Medication access alone does not allow it, so without `diary` access to the
 * account those fields are dropped (the rest of the write goes through). One
 * rule for the REST routes and the chat/MCP tools, so they cannot drift.
 *
 * `keepSupplementFlag` is true on create (a medication can be created as a
 * supplement without a payload), false on update. `targetIsSupplement` is asked
 * only when needed, since a bare dose patch does not say what it edits.
 */
export async function stripNutritionWritesWithoutDiaryAccess(
  fields: NutritionWriteFields,
  options: {
    accountId: string;
    actorId: string;
    keepSupplementFlag: boolean;
    targetIsSupplement: () => Promise<boolean>;
  }
): Promise<void> {
  const touchesNutrition =
    fields.nutrients !== undefined ||
    fields.is_supplement !== undefined ||
    fields.dose_amount !== undefined;
  if (!touchesNutrition) return;
  if (await canAccessUserData(options.accountId, 'diary', options.actorId)) {
    return;
  }
  const targetIsSupplement =
    fields.is_supplement === true || (await options.targetIsSupplement());
  delete fields.nutrients;
  if (!options.keepSupplementFlag) delete fields.is_supplement;
  // dose_amount multiplies the nutrient payload when a dose is logged, so for a
  // supplement it is part of the same write.
  if (targetIsSupplement) delete fields.dose_amount;
}

/**
 * A bare slot decision: a create that only asks for the slot's status
 * (taken or skipped, defaulting to taken) with no notes, dose details or
 * schedule overrides. Only these creates replay an existing slot decision
 * or complete a snoozed row through the repository; a submission carrying
 * details is a distinct write and keeps the base insert behaviour. One
 * rule for the REST routes (which gate the historical row such a write
 * can transition) and the repository, so they cannot drift.
 */
export function isBareSlotDecision(body: {
  status?: unknown;
  notes?: unknown;
  custom_fields?: unknown;
  scheduled_for?: unknown;
  med_name_snapshot?: unknown;
  dose_amount_snapshot?: unknown;
  dose_unit_snapshot?: unknown;
}): boolean {
  const isAbsent = (value: unknown) => value === undefined || value === null;
  return (
    body.status !== 'prn_taken' &&
    isAbsent(body.notes) &&
    isAbsent(body.custom_fields) &&
    isAbsent(body.scheduled_for) &&
    isAbsent(body.med_name_snapshot) &&
    isAbsent(body.dose_amount_snapshot) &&
    isAbsent(body.dose_unit_snapshot)
  );
}
