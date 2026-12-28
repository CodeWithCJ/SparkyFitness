-- Issue #2275: how the weight trend on charts is smoothed (display only), and
-- the person's own saved report definitions (`custom_reports`, below).
--
-- `weight_trend_smoothing` is deliberately NOT a calorie rule: it never reaches
-- AdaptiveTdeeService or any target, so it is not in CALORIE_RULE_FIELDS and the
-- calorie rule history trigger ignores it.
ALTER TABLE public.user_preferences
    ADD COLUMN IF NOT EXISTS weight_trend_smoothing TEXT NOT NULL DEFAULT 'sma',
    ADD COLUMN IF NOT EXISTS weight_trend_ema_alpha DOUBLE PRECISION NOT NULL DEFAULT 0.25;

ALTER TABLE public.user_preferences
    DROP CONSTRAINT IF EXISTS user_preferences_weight_trend_smoothing_check;
ALTER TABLE public.user_preferences
    ADD CONSTRAINT user_preferences_weight_trend_smoothing_check
    CHECK (weight_trend_smoothing IN ('sma', 'ema'));

ALTER TABLE public.user_preferences
    DROP CONSTRAINT IF EXISTS user_preferences_weight_trend_ema_alpha_check;
ALTER TABLE public.user_preferences
    ADD CONSTRAINT user_preferences_weight_trend_ema_alpha_check
    CHECK (weight_trend_ema_alpha >= 0.05 AND weight_trend_ema_alpha <= 0.5);

COMMENT ON COLUMN public.user_preferences.weight_trend_smoothing IS
  'Smoothing of the weight trend line on charts: sma (7-day average) or ema (exponential). Display only.';
COMMENT ON COLUMN public.user_preferences.weight_trend_ema_alpha IS
  'Share of each new day blended into the ema trend, 0.05 to 0.5. Read only when weight_trend_smoothing is ema.';

-- A person's saved chart definitions for Reports -> Custom. `config` is a report
-- definition validated by the API (shared customReportConfigSchema): the series it
-- plots, how days are grouped, and any formula. The server stores a formula and checks
-- that it reads; it never evaluates one. Personal, so owner-only: a delegate never
-- sees or changes someone else's reports.
CREATE TABLE IF NOT EXISTS public.custom_reports (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    config JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT custom_reports_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    CONSTRAINT custom_reports_config_check CHECK (jsonb_typeof(config) = 'object')
);

-- One name per person, whatever the case, so the report picker is unambiguous. The
-- index also serves the per-person list.
CREATE UNIQUE INDEX IF NOT EXISTS idx_custom_reports_user_name
    ON public.custom_reports (user_id, lower(name));

COMMENT ON TABLE public.custom_reports IS
  'A person''s saved report definitions for Reports > Custom. Owner-only; formulas are stored as text and evaluated by the apps, never by the server.';
