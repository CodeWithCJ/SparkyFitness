-- Show the BLS database under one name everywhere: "German Nutrient Database (BLS)".
-- Safe to run again: each update matches only the old seeded name, so a name an
-- administrator chose is kept.

UPDATE public.external_provider_types
SET display_name = 'German Nutrient Database (BLS)',
    description = 'Bundeslebensmittelschlüssel (BLS), Germany''s national nutrient database, published by the Max Rubner-Institut.'
WHERE id = 'bls';

UPDATE public.external_data_providers AS p
SET provider_name = 'German Nutrient Database (BLS)', updated_at = now()
WHERE p.provider_type = 'bls'
  AND p.provider_name = 'German Federal Food Code (Bundeslebensmittelschlüssel)'
  AND NOT EXISTS (
    SELECT 1 FROM public.external_data_providers AS other
    WHERE other.user_id = p.user_id AND other.provider_name = 'German Nutrient Database (BLS)'
  );

UPDATE system.food_catalog_sources
SET display_name = 'German Nutrient Database (BLS)'
WHERE display_name = 'German Federal Food Code (Bundeslebensmittelschlüssel)';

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
END;
$$;
