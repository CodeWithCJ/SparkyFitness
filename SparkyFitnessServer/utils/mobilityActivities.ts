import { MOBILITY_EXERCISE_CATEGORIES } from '@workspace/shared';

const mobilityCategoriesSql = MOBILITY_EXERCISE_CATEGORIES.map(
  (category) => `'${category}'`
).join(', ');

/** Recognize saved categories across all entry sources, plus legacy sync. */
export function mobilityPredicateSql(entryAlias?: string): string {
  const category = entryAlias ? `${entryAlias}.category` : 'category';
  return `(
    LOWER(BTRIM(COALESCE(${category}, ''))) IN (${mobilityCategoriesSql})
    OR ${syncedMobilityPredicateSql(entryAlias)}
  )`;
}

/**
 * Older device imports defaulted these workouts to Cardio. Prefer the
 * original imported type recorded in the sync note over the saved exercise
 * name, which may have changed. Respect all other saved categories.
 */
export function syncedMobilityPredicateSql(entryAlias?: string): string {
  const column = (name: string) =>
    entryAlias ? `${entryAlias}.${name}` : name;

  return `(
    LOWER(COALESCE(${column('source')}, '')) IN ('healthkit', 'health connect')
    AND LOWER(BTRIM(COALESCE(${column('category')}, ''))) IN ('', 'cardio')
    AND LOWER(BTRIM(COALESCE(
      SUBSTRING(${column('notes')} FROM '^Source: [^,]+, Activity Type: (.+)$'),
      ${column('exercise_name')}, ''
    ))) IN (${mobilityCategoriesSql})
  )`;
}
