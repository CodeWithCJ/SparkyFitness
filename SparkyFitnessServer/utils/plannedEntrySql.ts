/**
 * SQL for the inputs of the shared `isPlannedEntryRow` rule (a prefilled plan
 * row nobody started is not work done). Trend charts, strength volume and
 * challenge scoring all read the same inputs, so they share these fragments
 * and the planned-row rule cannot drift between them.
 */

/**
 * `edited` for one diary row: whether it changed after it was created.
 * COALESCE: `created_at` is nullable, and the schema wants a boolean.
 */
export function plannedEntryEditedSql(entryAlias: string): string {
  return `COALESCE(${entryAlias}.updated_at > ${entryAlias}.created_at, false)`;
}

/**
 * The `session` json for one workout preset entry: its source, whether it
 * finished or was edited (itself or any of its rows), whether a plan
 * assignment put it there, and its set times. Only the owner's rows are read.
 * Wrap with `CASE WHEN <preset>.id IS NULL THEN NULL ELSE ... END` where the
 * preset is optional (a LEFT JOIN).
 *
 * @param presetAlias  alias of `exercise_preset_entries`
 * @param ownerAlias   alias of the row whose `user_id` owns the preset entry
 */
export function plannedSessionJsonSql(
  presetAlias: string,
  ownerAlias: string
): string {
  return `json_build_object(
           'source', ${presetAlias}.source,
           'finished_at', ${presetAlias}.finished_at,
           'edited', COALESCE(${presetAlias}.updated_at > ${presetAlias}.created_at, false) OR EXISTS (
             SELECT 1 FROM exercise_entries pe_e
              WHERE pe_e.exercise_preset_entry_id = ${presetAlias}.id
                AND pe_e.user_id = ${ownerAlias}.user_id
                AND pe_e.updated_at > pe_e.created_at),
           'has_plan_assignment', EXISTS (
             SELECT 1 FROM exercise_entries pe_e
              WHERE pe_e.exercise_preset_entry_id = ${presetAlias}.id
                AND pe_e.user_id = ${ownerAlias}.user_id
                AND pe_e.workout_plan_assignment_id IS NOT NULL),
           'sets', COALESCE((
             SELECT json_agg(json_build_object(
                      'completed_at', pe_s.completed_at, 'started_at', pe_s.started_at))
               FROM exercise_entry_sets pe_s
               JOIN exercise_entries pe_e ON pe_e.id = pe_s.exercise_entry_id
              WHERE pe_e.exercise_preset_entry_id = ${presetAlias}.id
                AND pe_e.user_id = ${ownerAlias}.user_id), '[]'::json))`;
}

/**
 * Matches a workout preset entry whose session is still unfinished, mirroring
 * `deriveWorkoutSessionStatus`.
 */
export function unfinishedPresetSessionSql(
  presetAlias: string,
  userExpr: string
): string {
  return `(${presetAlias}.finished_at IS NULL AND (
    lower(btrim(coalesce(${presetAlias}.source, ''))) IN ('sparky', 'workout plan')
    OR EXISTS (
      SELECT 1 FROM exercise_entries pe_e
      WHERE pe_e.exercise_preset_entry_id = ${presetAlias}.id
        AND pe_e.user_id = ${userExpr}
        AND pe_e.workout_plan_assignment_id IS NOT NULL
    )
    OR EXISTS (
      SELECT 1 FROM exercise_entry_sets pe_s
      JOIN exercise_entries pe_e ON pe_e.id = pe_s.exercise_entry_id
      WHERE pe_e.exercise_preset_entry_id = ${presetAlias}.id
        AND pe_e.user_id = ${userExpr}
        AND (pe_s.completed_at IS NOT NULL OR pe_s.started_at IS NOT NULL)
    )
  ))`;
}
