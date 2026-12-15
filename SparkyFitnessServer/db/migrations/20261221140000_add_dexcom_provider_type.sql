-- Migration: Add the Dexcom provider type.
-- File: SparkyFitnessServer/db/migrations/20261221140000_add_dexcom_provider_type.sql
--
-- Dexcom CGM readings are pulled with the person's own Dexcom developer app:
-- client id in app_id, client secret in app_key (both encrypted). The account
-- region (us, eu, jp or sandbox; empty means us) is kept in
-- external_data_providers.base_url. Never shared (is_strictly_private = TRUE).
-- No new table.

INSERT INTO public.external_provider_types (id, display_name, description)
VALUES ('dexcom', 'Dexcom', 'Continuous glucose readings from your Dexcom account')
ON CONFLICT (id) DO NOTHING;

UPDATE public.external_provider_types
SET categories = ARRAY['other'],
    required_fields = ARRAY['app_id', 'app_key'],
    field_labels = '{"app_id": "Client ID", "app_key": "Client Secret"}'::jsonb,
    is_strictly_private = TRUE
WHERE id = 'dexcom';
