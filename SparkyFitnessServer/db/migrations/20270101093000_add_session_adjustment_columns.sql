-- Working sets the saved workout had when an exercise was started with fewer
-- of them on purpose (an accepted "fewer sets" suggestion). NULL for every
-- other entry, so existing rows need no backfill. While fewer working sets
-- than this are logged, progression counts the exercise as neither a missed
-- nor a successful session. No new table, so RLS policies are unchanged.

ALTER TABLE exercise_entries
  ADD COLUMN IF NOT EXISTS planned_set_count integer;

ALTER TABLE exercise_entries
  DROP CONSTRAINT IF EXISTS exercise_entries_planned_set_count_check;

ALTER TABLE exercise_entries
  ADD CONSTRAINT exercise_entries_planned_set_count_check
  CHECK (planned_set_count IS NULL OR planned_set_count > 0) NOT VALID;

COMMENT ON COLUMN exercise_entries.planned_set_count IS
  'Working sets planned before the exercise was shortened on purpose; NULL when it was not.';

-- The switch for "Suggested for today" on a planned workout. On by default, so
-- nothing changes for anyone who does not touch it. The existing owner policy
-- on user_preferences covers it.

ALTER TABLE user_preferences
  ADD COLUMN IF NOT EXISTS session_adjustments_enabled boolean NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN user_preferences.session_adjustments_enabled IS
  'Suggest changes to a planned workout before it starts; also off while adaptive_workout_suggestions is off.';
