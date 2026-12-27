-- Migration: Add the Dexcom provider type.
-- File: SparkyFitnessServer/db/migrations/20261224130000_add_dexcom_provider_type.sql
--
-- Dexcom CGM readings are pulled with the person's own Dexcom developer app:
-- client id in app_id, client secret in app_key (both encrypted). The account
-- region (us, eu, jp or sandbox; empty means us) is kept in
-- external_data_providers.base_url. Never shared (is_strictly_private = TRUE).
-- No new table. Safe to run again.

INSERT INTO public.external_provider_types (id, display_name, description)
VALUES ('dexcom', 'Dexcom', 'Continuous glucose readings from your Dexcom account')
ON CONFLICT (id) DO NOTHING;

UPDATE public.external_provider_types
SET categories = ARRAY['other'],
    required_fields = ARRAY['app_id', 'app_key'],
    field_labels = '{"app_id": "Client ID", "app_key": "Client Secret"}'::jsonb,
    is_strictly_private = TRUE
WHERE id = 'dexcom';

-- One Dexcom provider per user, enforced by the database.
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
