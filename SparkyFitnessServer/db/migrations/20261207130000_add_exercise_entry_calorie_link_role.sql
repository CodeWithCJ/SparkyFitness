-- Which side of a calorie link an entry is, for a link between two synced
-- workouts (the same run from Apple Health and Garmin).
--
-- A link between a workout logged in SparkyFitness (or Hevy) and a synced one
-- reads its sides from the source, so calorie_link_role stays NULL there.
-- Two synced entries have no such difference, so the link stores it:
-- 'primary' is the side `sparkyfitness`, `average` and `custom` count,
-- 'secondary' the side `synced` counts. Cleared with the link.
--
-- Operators, upgrades: the constraint below needs the role cleared whenever
-- calorie_link_id is. Servers from before this change clear the link id on
-- unlink and delete without clearing the role, so on a row that holds a role
-- (only a link between two synced workouts made by the new server) the old
-- server's unlink, delete or provider cleanup fails while old and new servers
-- run together. Upgrade this release without overlap: set Helm
-- `server.strategy.type: Recreate` for this release (scaling to one replica is
-- not enough, the chart may still roll), or stop every old server and
-- background job before the new server serves requests. Do not roll back to
-- an older server once such a link has been saved without first clearing it:
--   UPDATE public.exercise_entries
--      SET calorie_link_role = NULL, calorie_link_id = NULL,
--          calorie_link_resolution = NULL, calories_applied = NULL
--    WHERE calorie_link_role IS NOT NULL;
-- The CHECK is added NOT VALID so the migration does not scan exercise_entries
-- under the table lock (the column is new, so every existing row is NULL). It
-- still applies to every new and updated row.
ALTER TABLE public.exercise_entries ADD COLUMN IF NOT EXISTS calorie_link_role text;
ALTER TABLE public.exercise_entries DROP CONSTRAINT IF EXISTS chk_exercise_entries_calorie_link_role;
ALTER TABLE public.exercise_entries
  ADD CONSTRAINT chk_exercise_entries_calorie_link_role
  CHECK (
    calorie_link_role IS NULL
    OR (calorie_link_id IS NOT NULL AND calorie_link_role IN ('primary', 'secondary'))
  ) NOT VALID;
