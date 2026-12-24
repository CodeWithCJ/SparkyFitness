-- Migration: One Dexcom provider per user, enforced by the database.
--
-- Linking, sync, status and disconnect act on the user's Dexcom row, and its
-- readings share one reserved source, so a second row could never be kept
-- apart. The server checks this before a save; the index closes the gap
-- between that check and the write.
--
-- A database that already holds two Dexcom rows for one user (possible only
-- where an early build of this connector ran) is left as it is: which row to
-- keep is the user's choice, so nothing is deleted, the index is skipped with a
-- warning, and startup goes on with the server's own check.

DO $$
BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS uq_external_data_providers_user_dexcom
    ON public.external_data_providers (user_id)
    WHERE provider_type = 'dexcom';
EXCEPTION
  WHEN unique_violation THEN
    RAISE WARNING 'A user has more than one Dexcom provider, so uq_external_data_providers_user_dexcom was not created. Remove the extra provider in Settings, then create the index by hand (see this migration).';
END
$$;
