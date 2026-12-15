import type { PoolClient } from 'pg';

import { GRADED_VARIANT_FIELDS as GRADED_VARIANT_COLUMNS } from '@workspace/shared';

// Join this into `UPDATE food_variants ... FROM` so RETURNING can compare the
// row with its values from before the statement.
export const gradedBeforeFromSql = (variantIdParam: string): string =>
  `(SELECT food_id AS before_food_id, is_default AS before_is_default, ${GRADED_VARIANT_COLUMNS.map((column) => `${column} AS before_${column}`).join(', ')}
    FROM food_variants WHERE id = ${variantIdParam}) AS graded_before`;

// The grade is scored from the default serving: it is stale once that serving's
// nutrients change, or once another serving takes over as the default (the
// promoted serving's own nutrients may be unchanged). Edits to other servings
// keep it.
export const GRADED_NUTRIENTS_CHANGED_SQL = `((food_variants.is_default IS DISTINCT FROM graded_before.before_is_default)
  OR ((food_variants.is_default IS TRUE OR graded_before.before_is_default IS TRUE)
  AND ROW(${GRADED_VARIANT_COLUMNS.map((column) => `food_variants.${column}`).join(', ')})
  IS DISTINCT FROM ROW(${GRADED_VARIANT_COLUMNS.map((column) => `graded_before.before_${column}`).join(', ')}))) AS graded_nutrients_changed`;

// Every input a grade depends on: the food's own scoring fields plus its
// default serving. Compare two snapshots around a multi-statement rewrite (the
// CSV overwrite in food.ts) to tell whether the grade still applies.
export async function gradedInputsSnapshot(
  client: PoolClient,
  foodId: string
): Promise<string> {
  const result = await client.query(
    `SELECT f.fruit_veg_legume_percent, f.nutri_score_category,
       ${GRADED_VARIANT_COLUMNS.map((column) => `v.${column}`).join(', ')}
     FROM foods f
     LEFT JOIN food_variants v ON v.food_id = f.id AND v.is_default
     WHERE f.id = $1
     ORDER BY v.id`,
    [foodId]
  );
  return JSON.stringify(result.rows);
}

// Locks a food's servings, then the food: the order a serving edit takes them
// (its serving row, then the food in clearProviderGrade). A rewrite that
// touches both in another order can deadlock against that edit.
export async function lockServingsThenFood(
  client: PoolClient,
  foodId: string
): Promise<void> {
  await client.query(
    'SELECT 1 FROM food_variants WHERE food_id = $1 ORDER BY id FOR UPDATE',
    [foodId]
  );
  await client.query('SELECT 1 FROM foods WHERE id = $1 FOR UPDATE', [foodId]);
}

// A stored grade no longer describes the food once its default serving
// changed.
export async function clearProviderGrade(
  client: PoolClient,
  foodId: string
): Promise<void> {
  // Lock the food even when it has no grade, so a grade restore that holds
  // this lock finishes first and is then cleared here (restoreProviderGrade).
  await client.query('SELECT 1 FROM foods WHERE id = $1 FOR UPDATE', [foodId]);
  await client.query(
    `UPDATE foods SET provider_nutriscore_grade = NULL, updated_at = now()
     WHERE id = $1 AND provider_nutriscore_grade IS NOT NULL`,
    [foodId]
  );
}
