-- Consolidated re-runnable migration for batch features PR

-- #2376: Diacritic-insensitive search
CREATE EXTENSION IF NOT EXISTS unaccent;

-- #2929: Percentage modifier for bodyweight exercises
ALTER TABLE public.exercises
  ADD COLUMN IF NOT EXISTS bodyweight_percentage NUMERIC(5,2) NOT NULL DEFAULT 100;

ALTER TABLE public.exercises
  DROP CONSTRAINT IF EXISTS exercises_bodyweight_percentage_check;

ALTER TABLE public.exercises
  ADD CONSTRAINT exercises_bodyweight_percentage_check
  CHECK (bodyweight_percentage > 0 AND bodyweight_percentage <= 200);

ALTER TABLE public.exercise_entries
  ADD COLUMN IF NOT EXISTS bodyweight_percentage NUMERIC(5,2) NOT NULL DEFAULT 100;

-- #2447: Email verification & trusted SSO provider flag
ALTER TABLE public.sso_provider
  ADD COLUMN IF NOT EXISTS trust_email_verified BOOLEAN NOT NULL DEFAULT false;

UPDATE public."user"
  SET email_verified = true
  WHERE email_verified = false;

-- #1835: UK/EU carbohydrate definitions (Total vs Excluding Fiber)
ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS carb_display_basis TEXT NOT NULL DEFAULT 'total';

ALTER TABLE public.user_preferences
  DROP CONSTRAINT IF EXISTS user_preferences_carb_display_basis_check;

ALTER TABLE public.user_preferences
  ADD CONSTRAINT user_preferences_carb_display_basis_check
  CHECK (carb_display_basis IN ('total', 'excluding_fiber'));

ALTER TABLE public.foods
  ADD COLUMN IF NOT EXISTS carb_basis TEXT;

ALTER TABLE public.foods
  DROP CONSTRAINT IF EXISTS foods_carb_basis_check;

ALTER TABLE public.foods
  ADD CONSTRAINT foods_carb_basis_check
  CHECK (carb_basis IS NULL OR carb_basis IN ('total', 'net'));

-- #3745: Global food serving unit preference (metric g/ml vs imperial oz/fl oz)
ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS default_food_serving_unit TEXT NOT NULL DEFAULT 'metric';

ALTER TABLE public.user_preferences
  DROP CONSTRAINT IF EXISTS user_preferences_default_food_serving_unit_check;

ALTER TABLE public.user_preferences
  ADD CONSTRAINT user_preferences_default_food_serving_unit_check
  CHECK (default_food_serving_unit IN ('metric', 'imperial'));

-- #2737: Outbound Webhooks (user-initiated events)
CREATE TABLE IF NOT EXISTS public.user_webhooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  secret TEXT,
  events TEXT[] NOT NULL DEFAULT ARRAY['food.logged', 'exercise.logged', 'water.logged', 'checkin.logged', 'fasting.completed']::TEXT[],
  enabled BOOLEAN NOT NULL DEFAULT true,
  last_triggered_at TIMESTAMPTZ,
  last_status INTEGER,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.user_webhooks
  DROP CONSTRAINT IF EXISTS user_webhooks_user_id_fkey;

ALTER TABLE public.user_webhooks
  ADD CONSTRAINT user_webhooks_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_user_webhooks_user_id
  ON public.user_webhooks(user_id);
