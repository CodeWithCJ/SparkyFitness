/**
 * SQL test for an exercise muscle column (JSON text) that holds no muscles:
 * NULL, empty, `null`, or a list of only blanks and nulls (`[]`, `[""]`,
 * and `[null]`, the legacy normalization's wrapping of a stored JSON null),
 * ignoring whitespace. Shared by the provider
 * imports that fill muscles only while a column is still empty (Hevy,
 * Liftosaur), so the check happens in the same statement as the write.
 */
export function emptyMuscleColumnSql(
  column: 'primary_muscles' | 'secondary_muscles',
  tableAlias?: 'e' | 'x'
): string {
  const ref = tableAlias ? `${tableAlias}.${column}` : column;
  return `regexp_replace(COALESCE(${ref}, ''), '\\s', '', 'g') ~ '^(|null|\\[((""|null)(,(""|null))*)?\\])$'`;
}
