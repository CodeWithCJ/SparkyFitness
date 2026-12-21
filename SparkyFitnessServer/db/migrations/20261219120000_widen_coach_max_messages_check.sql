-- The coach settings (web and mobile) and PUT /api/v2/coaches/profile accept
-- max_messages_per_day from 1 to MAX_COACH_MESSAGES_PER_DAY (50, in
-- shared/src/schemas/api/Coaches.api.zod.ts), but the check added with the
-- table only allowed 1..5, so saving 6..50 failed with a 500.
ALTER TABLE public.coach_profile DROP CONSTRAINT IF EXISTS chk_coach_profile_max_messages;
ALTER TABLE public.coach_profile ADD CONSTRAINT chk_coach_profile_max_messages
  CHECK (max_messages_per_day BETWEEN 1 AND 50);
