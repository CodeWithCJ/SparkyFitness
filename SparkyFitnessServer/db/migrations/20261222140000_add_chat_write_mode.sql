-- How Sparky chat may change data (#4279): 'always_allow' does not ask, 'ask_for_edit_delete' asks
-- before it replaces or deletes, 'always_ask' before every change, 'read_only' changes
-- nothing. A coach's own choice applies in its chat; NULL means the same as the person's own setting. New
-- columns on existing RLS tables, so no RLS change.

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS chat_write_mode TEXT NOT NULL DEFAULT 'ask_for_edit_delete';

ALTER TABLE public.user_preferences
  DROP CONSTRAINT IF EXISTS user_preferences_chat_write_mode_check;
ALTER TABLE public.user_preferences
  ADD CONSTRAINT user_preferences_chat_write_mode_check
  CHECK (chat_write_mode IN ('always_allow', 'ask_for_edit_delete', 'always_ask', 'read_only'));

ALTER TABLE public.user_coaches
  ADD COLUMN IF NOT EXISTS write_mode TEXT;

ALTER TABLE public.user_coaches
  DROP CONSTRAINT IF EXISTS user_coaches_write_mode_check;
ALTER TABLE public.user_coaches
  ADD CONSTRAINT user_coaches_write_mode_check
  CHECK (write_mode IN ('always_allow', 'ask_for_edit_delete', 'always_ask', 'read_only'));
