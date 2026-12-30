-- Weekdays a sequential (rotating) workout plan is trained on, 0 = Sunday, so
-- its coming sessions can be placed on the training calendar. Empty means no
-- set days, which is how every existing plan keeps behaving.
ALTER TABLE workout_plan_templates
  ADD COLUMN IF NOT EXISTS training_days smallint[] NOT NULL DEFAULT '{}';

ALTER TABLE workout_plan_templates
  DROP CONSTRAINT IF EXISTS chk_workout_plan_training_days;
ALTER TABLE workout_plan_templates
  ADD CONSTRAINT chk_workout_plan_training_days
  CHECK (training_days <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]);
