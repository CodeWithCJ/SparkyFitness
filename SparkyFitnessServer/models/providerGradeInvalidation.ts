import type { PoolClient } from 'pg';

// The serving columns an Open Food Facts Nutri-Score grade describes.
const GRADED_VARIANT_COLUMNS = [
  'serving_size',
  'serving_unit',
  'calories',
  'fat',
  'saturated_fat',
  'sugars',
  'sodium',
  'protein',
  'dietary_fiber',
] as const;

// Join this into `UPDATE food_variants ... FROM` so RETURNING can compare the
// row with its values from before the statement.
export const gradedBeforeFromSql = (variantIdParam: string): string =>
  `(SELECT is_default AS before_is_default, ${GRADED_VARIANT_COLUMNS.map((column) => `${column} AS before_${column}`).join(', ')}
    FROM food_variants WHERE id = ${variantIdParam}) AS graded_before`;

// The grade is scored from the default serving, so only that serving's edits
// count; a variant that was default before the statement counts too, so an
// edit that also demotes it is not missed.
export const GRADED_NUTRIENTS_CHANGED_SQL = `((food_variants.is_default IS TRUE OR graded_before.before_is_default IS TRUE)
  AND ROW(${GRADED_VARIANT_COLUMNS.map((column) => `food_variants.${column}`).join(', ')})
  IS DISTINCT FROM ROW(${GRADED_VARIANT_COLUMNS.map((column) => `graded_before.before_${column}`).join(', ')})) AS graded_nutrients_changed`;

// A stored grade no longer describes the food once its default serving
// changed; the CSV overwrite in food.ts clears it the same way.
export async function clearProviderGrade(
  client: PoolClient,
  foodId: string
): Promise<void> {
  await client.query(
    `UPDATE foods SET provider_nutriscore_grade = NULL, updated_at = now()
     WHERE id = $1 AND provider_nutriscore_grade IS NOT NULL`,
    [foodId]
  );
}
