-- Add the Matvaretabellen (Norwegian food composition table) catalog provider (#4657).
-- The foods live in the shared system.food_catalog_* tables, so there are no new
-- tables. Safe to run again.

INSERT INTO public.external_provider_types (id, display_name, description)
VALUES (
  'matvaretabellen',
  'Norwegian Food Composition Table (Matvaretabellen)',
  'Matvaretabellen, the national food composition table of Norway, published by the Norwegian Food Safety Authority.'
)
ON CONFLICT (id) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  description = EXCLUDED.description;

UPDATE public.external_provider_types
SET categories = ARRAY['food'],
    required_fields = ARRAY[]::VARCHAR[],
    is_strictly_private = FALSE,
    supports_barcode = FALSE
WHERE id = 'matvaretabellen';

-- New installs seed the provider row from this function.
CREATE OR REPLACE FUNCTION public.create_global_default_providers(p_admin_user_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  -- Free Exercise DB
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Free Exercise DB', 'free-exercise-db', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- Wger
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Wger', 'wger', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- Open Food Facts
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Open Food Facts', 'openfoodfacts', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- Swiss Food Database
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Swiss Food Database', 'swissfood', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- Canadian Nutrient File
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Canadian Nutrient File', 'canadian-nutrient-file', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- Swedish Food Agency (Livsmedelsverket)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Swedish Food Agency (Livsmedelsverket)', 'livsmedelsverket', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- NIH Dietary Supplement Label Database
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'NIH Dietary Supplement Label Database', 'dsld', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- German Nutrient Database (BLS). A file import has nothing to search
  -- until data goes live, so it ships disabled; the first completed import
  -- activates the row (services/blsBulkImportService.ts). On a name conflict only an
  -- existing BLS row is made public: an unrelated provider the administrator
  -- keeps under the same name stays private.
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'German Nutrient Database (BLS)', 'bls', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'bls';

  -- Finnish Food Composition Database (Fineli). Ships disabled like the BLS:
  -- the first completed import turns it on.
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Finnish Food Composition Database (Fineli)', 'fineli', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'fineli';

  -- Norwegian Food Composition Table (Matvaretabellen). Ships disabled like the BLS:
  -- the first completed import turns it on.
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Norwegian Food Composition Table (Matvaretabellen)', 'matvaretabellen', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'matvaretabellen';
END;
$$;

-- Seed the provider row for an existing admin, disabled until the first import.
DO $$
DECLARE
  v_admin_id uuid;
BEGIN
  SELECT id INTO v_admin_id FROM public."user" WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1;
  IF v_admin_id IS NOT NULL THEN
    INSERT INTO public.external_data_providers (
      user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
    ) VALUES (
      v_admin_id, 'Norwegian Food Composition Table (Matvaretabellen)', 'matvaretabellen', FALSE, TRUE, now(), now()
    ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
      WHERE external_data_providers.provider_type = 'matvaretabellen';
  END IF;
END $$;

-- At most one global Matvaretabellen provider row: its switch is the catalog's switch.
CREATE UNIQUE INDEX IF NOT EXISTS uq_external_data_providers_global_matvaretabellen
  ON public.external_data_providers (provider_type)
  WHERE is_public = TRUE AND provider_type = 'matvaretabellen';
