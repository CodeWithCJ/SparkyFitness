// Activity labels sent by the Apple Health and Health Connect workout adapters.
const MOBILITY_ACTIVITY_LABELS = [
  'mobility',
  'stretching',
  'flexibility',
  'cooldown',
  'yoga',
  'pilates',
] as const;

export function isMobilityActivityLabel(label: string): boolean {
  return MOBILITY_ACTIVITY_LABELS.some((value) => value === label);
}

/**
 * Older device imports defaulted these workouts to Cardio. Prefer the
 * original imported type recorded in the sync note over the saved exercise
 * name, which may have changed. Respect all other saved categories.
 */
export function syncedMobilityPredicateSql(entryAlias?: string): string {
  const column = (name: string) =>
    entryAlias ? `${entryAlias}.${name}` : name;
  const activityLabels = MOBILITY_ACTIVITY_LABELS.map((label) => `'${label}'`);
  return `(
    LOWER(COALESCE(${column('source')}, '')) IN ('healthkit', 'health connect')
    AND LOWER(BTRIM(COALESCE(${column('category')}, ''))) IN ('', 'cardio')
    AND LOWER(BTRIM(COALESCE(
      SUBSTRING(${column('notes')} FROM '^Source: [^,]+, Activity Type: (.+)$'),
      ${column('exercise_name')}, ''
    ))) IN (${activityLabels.join(', ')})
  )`;
}
