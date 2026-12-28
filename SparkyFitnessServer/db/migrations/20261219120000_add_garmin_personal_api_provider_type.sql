-- Migration: Add the Garmin Personal API provider type.
-- File: SparkyFitnessServer/db/migrations/20261219120000_add_garmin_personal_api_provider_type.sql
--
-- Garmin's official Personal API reads a person's own data with a key they
-- create in Garmin Connect, instead of signing in as the Garmin Connect app.
-- It is a second way to connect Garmin, not a second Garmin: the connection is
-- the same external_data_providers row (provider_name 'garmin', one per user
-- through unique_user_provider) and its data keeps the 'garmin' source, so
-- switching between the two never doubles workouts. The key is stored
-- encrypted in app_key and the 24-hour token Garmin trades it for in
-- access_token, with token_expires_at. Never shared (is_strictly_private).
-- No new table. Re-runnable.

INSERT INTO public.external_provider_types (id, display_name, description)
VALUES ('garmin_personal', 'Garmin', 'Health data and activities read with your own Garmin Connect Personal API key')
ON CONFLICT (id) DO NOTHING;

UPDATE public.external_provider_types
SET categories = ARRAY['other'],
    required_fields = ARRAY['app_key'],
    field_labels = '{"app_key": "Personal API key"}'::jsonb,
    is_strictly_private = TRUE
WHERE id = 'garmin_personal';

-- The sign-in connection imitates the Garmin Connect app; name it so the two
-- are told apart in the provider list.
UPDATE public.external_provider_types
SET display_name = 'Garmin Connect (unofficial)'
WHERE id = 'garmin' AND display_name IS DISTINCT FROM 'Garmin Connect (unofficial)';
