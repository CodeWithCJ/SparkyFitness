import { addDays, compareDays } from './timezone.ts';

/** How many days ahead a next-due date counts as "due soon". */
export const IMMUNIZATION_DUE_SOON_DAYS = 30;

export type ImmunizationDueStatus =
  'overdue' | 'due_soon' | 'upcoming' | 'none';

/**
 * Where a vaccine's next-due date stands against `today` (a `YYYY-MM-DD` day in
 * the person's zone). A date before today is overdue, one within
 * `IMMUNIZATION_DUE_SOON_DAYS` is due soon, and none means nothing is due.
 * Web and mobile both label records with this, never their own date maths.
 */
export function immunizationDueStatus(
  nextDueOn: string | null | undefined,
  today: string
): ImmunizationDueStatus {
  if (!nextDueOn) return 'none';
  if (compareDays(nextDueOn, today) < 0) return 'overdue';
  if (compareDays(nextDueOn, addDays(today, IMMUNIZATION_DUE_SOON_DAYS)) <= 0) {
    return 'due_soon';
  }
  return 'upcoming';
}

/** The vaccine name as compared between records: trimmed, lowercase. */
export function normalizeVaccineName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * A row's next-due date stops counting once a later dose of the same vaccine
 * is on record (same name, given on a later day): the series moved on, so the
 * earlier row neither reminds nor shows as overdue. Each dose is its own row,
 * and nothing else links them. Returns the records whose due date still
 * counts, in their original order; web, mobile, the assistant and the
 * reminders all use this, never their own check.
 */
export function immunizationsWithOpenDueDates<
  T extends { vaccine_name: string; administered_on: string },
>(records: readonly T[]): T[] {
  const latestByName = new Map<string, string>();
  for (const record of records) {
    const key = normalizeVaccineName(record.vaccine_name);
    const seen = latestByName.get(key);
    if (seen === undefined || compareDays(record.administered_on, seen) > 0) {
      latestByName.set(key, record.administered_on);
    }
  }
  return records.filter(
    (record) =>
      latestByName.get(normalizeVaccineName(record.vaccine_name)) ===
      record.administered_on
  );
}

/**
 * Common vaccine names, offered as suggestions when logging one. Only a hint:
 * a record keeps whatever name the person types, and the names are English
 * display text that each app may translate.
 */
export const COMMON_VACCINE_NAMES = [
  'COVID-19',
  'Influenza (flu)',
  'Tdap',
  'Td',
  'MMR',
  'Varicella (chickenpox)',
  'Hepatitis A',
  'Hepatitis B',
  'HPV',
  'Pneumococcal',
  'Shingles (zoster)',
  'RSV',
  'Meningococcal',
  'Polio',
  'Typhoid',
  'Yellow fever',
  'Rabies',
] as const;
