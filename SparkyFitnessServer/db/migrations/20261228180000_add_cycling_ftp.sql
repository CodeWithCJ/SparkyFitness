-- Migration: Add cycling_ftp_watts to user_preferences
-- Description: A rider's own threshold power (watts), the base of the seven
-- cycling power zones. Separate from running critical power. NULL means
-- "estimate it from the recent rides".
-- Date: 2026-12-27

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS cycling_ftp_watts INTEGER;

ALTER TABLE public.user_preferences
  DROP CONSTRAINT IF EXISTS user_preferences_cycling_ftp_watts_check;
ALTER TABLE public.user_preferences
  ADD CONSTRAINT user_preferences_cycling_ftp_watts_check
    CHECK (cycling_ftp_watts IS NULL
           OR cycling_ftp_watts BETWEEN 50 AND 600);

COMMENT ON COLUMN public.user_preferences.cycling_ftp_watts IS
  'Rider''s own threshold power (FTP) in watts (50 to 600), the base of the seven cycling power zones. NULL = estimate from recent rides.';
