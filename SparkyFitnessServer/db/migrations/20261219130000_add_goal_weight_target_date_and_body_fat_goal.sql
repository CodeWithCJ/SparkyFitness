-- Migration: Add the goal weight target date and the body fat goal
-- Both only add columns to the owner's existing onboarding_data row: no new
-- table and no RLS change, because the table's policies already cover new
-- columns (owner writes, profile-read delegates read). Safe to run twice.

-- Goal weight target date: an optional day a person wants to reach their goal weight, and the day the goal
-- or date was last set (where the planned path on the charts starts). Both stay
-- NULL for existing rows, so nothing changes until someone picks a date.
ALTER TABLE public.onboarding_data
  ADD COLUMN IF NOT EXISTS target_weight_date DATE,
  ADD COLUMN IF NOT EXISTS target_weight_set_on DATE;

COMMENT ON COLUMN public.onboarding_data.target_weight_date IS
  'Calendar day the person wants to reach target_weight. Advisory only: it suggests a weekly pace and never changes calorie goals by itself.';
COMMENT ON COLUMN public.onboarding_data.target_weight_set_on IS
  'Calendar day (profile timezone) the goal weight or its date last changed; the start of the planned path.';

-- Body fat goal: a body-fat % goal next to the goal weight, for people doing body
-- recomposition. Stored the same way as target_weight (one nullable column on
-- the owner's onboarding_data row, written only by the owner through
-- PUT /api/onboarding/target-body-fat). NULL means no goal. The range matches
-- BODY_FAT_GOAL_MIN_PERCENT / BODY_FAT_GOAL_MAX_PERCENT in
-- shared/src/utils/bodyFatGoal.ts. The table's existing RLS policies cover the
-- new column (owner writes, profile-read delegates read), so none change.

ALTER TABLE public.onboarding_data
  ADD COLUMN IF NOT EXISTS target_body_fat_percentage NUMERIC(4, 1);

ALTER TABLE public.onboarding_data
  DROP CONSTRAINT IF EXISTS onboarding_data_target_body_fat_percentage_range;

ALTER TABLE public.onboarding_data
  ADD CONSTRAINT onboarding_data_target_body_fat_percentage_range
    CHECK (
      target_body_fat_percentage IS NULL
      OR target_body_fat_percentage BETWEEN 3 AND 60
    );

COMMENT ON COLUMN public.onboarding_data.target_body_fat_percentage IS
  'Target body fat percentage (3 to 60), or NULL for no goal. Set beside target_weight on the Goals page; drives the Body Fat % chart goal line and projected goal date.';
