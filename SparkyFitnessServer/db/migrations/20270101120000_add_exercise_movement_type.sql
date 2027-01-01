-- Which movement an exercise is (curl, squat, deadlift, ...), chosen by a
-- person so camera rep counting does not depend on the exercise's name or
-- language. NULL means "Automatic" (guessed from the name by the shared
-- resolveRepMovement), so existing rows need no backfill. The values are
-- MOVEMENT_TYPES in shared/src/repCounting/movementTypes.ts and the server
-- checks them on write, so adding one never needs another migration. Diary
-- entries do not copy it. No new table, so RLS policies are unchanged.

ALTER TABLE exercises
  ADD COLUMN IF NOT EXISTS movement_type text;
