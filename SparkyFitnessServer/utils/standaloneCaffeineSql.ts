import { FOOD_VARIANT_NUTRIENT_FIELDS } from '@workspace/shared';

/**
 * Every column that says a row holds something besides caffeine. water_ml is not
 * in the shared list; glycemic_index is a label, not an amount, so it is left out.
 */
const OTHER_NUTRIENT_COLUMNS = [
  ...FOOD_VARIANT_NUTRIENT_FIELDS.filter((field) => field !== 'caffeine_mg'),
  'water_ml',
];

/**
 * Whether a food_entries row is a caffeine sample synced from Apple Health on
 * its own (an intake, not something the user ate). Never NULL, so it can be
 * negated safely. `alias` is a table name or alias written in code, never input.
 *
 * The iOS app gives loose samples the source_id `<bundle>:<ISO instant>`, while
 * food correlations keep their UUID. The food name, zero calories and the app's
 * name are deliberately not used: they do not tell a sample from a real drink.
 * An explicit 0 is a stated nutrient, so it keeps the row in the diary. The iOS
 * app drops zero samples before upload, so a loose zero-calorie drink that
 * carries only caffeine cannot be told apart and counts as a sample.
 * A note is something the user wrote on the entry, so it stays reachable there.
 */
export function standaloneCaffeineSql(alias: string): string {
  const noOtherNutrients = OTHER_NUTRIENT_COLUMNS.map(
    (column) => `${alias}.${column} IS NULL`
  ).join(' AND ');
  return `((${alias}.source = 'healthkit'
    AND ${alias}.source_id ~ '^.+:\\d{4}-\\d{2}-\\d{2}T'
    AND ${alias}.food_entry_meal_id IS NULL
    AND NULLIF(TRIM(${alias}.notes), '') IS NULL
    AND ${alias}.caffeine_mg > 0
    AND ${noOtherNutrients}
    AND (${alias}.custom_nutrients IS NULL OR ${alias}.custom_nutrients IN ('{}'::jsonb, 'null'::jsonb))
  ) IS TRUE)`;
}
