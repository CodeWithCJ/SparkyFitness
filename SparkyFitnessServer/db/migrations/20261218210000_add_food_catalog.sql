-- Migration: Add the food catalog tables and the BLS provider type
-- File: SparkyFitnessServer/db/migrations/20261218210000_add_food_catalog.sql
--
-- Mass-imported food databases (#3478) keep their own catalog tables in the
-- system schema instead of being copied into each user's food library:
-- system.food_catalog_sources describes one imported database (the
-- Bundeslebensmittelschlüssel first) and system.food_catalog_items holds its
-- foods per release. Written only through the owner pool; the app role gets
-- SELECT alone (db/grantPermissions.ts), like system.schema_migrations.

-- 1. Catalog tables
CREATE TABLE IF NOT EXISTS system.food_catalog_sources (
  source_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  version TEXT,
  languages TEXT[] NOT NULL DEFAULT '{}',
  nutrient_dictionary JSONB NOT NULL DEFAULT '{}'::jsonb,
  column_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
  release_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS system.food_catalog_items (
  source_key TEXT NOT NULL REFERENCES system.food_catalog_sources(source_key) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  release_version TEXT NOT NULL,
  names JSONB NOT NULL,
  search_text TEXT NOT NULL,
  nutrients JSONB NOT NULL,
  basis TEXT NOT NULL DEFAULT '100g',
  household_measures JSONB NOT NULL DEFAULT '[]'::jsonb,
  group_code TEXT,
  PRIMARY KEY (source_key, external_id, release_version)
);

CREATE INDEX IF NOT EXISTS idx_food_catalog_items_source_release
  ON system.food_catalog_items (source_key, release_version);

CREATE INDEX IF NOT EXISTS idx_food_catalog_items_source_search
  ON system.food_catalog_items (source_key, search_text);

-- 2. Insert 'bls' into external_provider_types lookup table (mirrors the
-- Canadian Nutrient File and Livsmedelsverket seeds)
INSERT INTO public.external_provider_types (id, display_name, description)
VALUES (
  'bls',
  'German Federal Food Code (Bundeslebensmittelschlüssel)',
  'German Federal Food Code (Bundeslebensmittelschlüssel) reference food composition database reporting nutritional values for foods on the German market.'
)
ON CONFLICT (id) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  description = EXCLUDED.description;

UPDATE public.external_provider_types
SET categories = ARRAY['food'],
    required_fields = ARRAY[]::VARCHAR[],
    is_strictly_private = FALSE,
    supports_barcode = FALSE
WHERE id = 'bls';

-- 3. Update create_global_default_providers to include bls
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

  -- German Federal Food Code (Bundeslebensmittelschlüssel). A file import has nothing to search
  -- until data goes live, so it ships disabled; the first completed import
  -- activates the row (services/blsBulkImportService.ts). On a name conflict only an
  -- existing BLS row is made public: an unrelated provider the administrator
  -- keeps under the same name stays private.
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'German Federal Food Code (Bundeslebensmittelschlüssel)', 'bls', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'bls';
END;
$$;

-- 4. Seed for existing admin user if one exists (disabled until the first
-- import goes live, like the function above)
DO $$
DECLARE
  v_admin_id uuid;
BEGIN
  SELECT id INTO v_admin_id FROM public."user" WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1;
  IF v_admin_id IS NOT NULL THEN
    INSERT INTO public.external_data_providers (
      user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
    ) VALUES (
      v_admin_id, 'German Federal Food Code (Bundeslebensmittelschlüssel)', 'bls', FALSE, TRUE, now(), now()
    ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
      WHERE external_data_providers.provider_type = 'bls';
  END IF;
END $$;

-- 5. At most one global BLS provider row. The catalog has a single source
-- ('bls'), so its provider switch must be one row: with two active global rows
-- turning one card off would leave the catalog searchable through the other.
-- The seed above and the first import create exactly one, so this only stops
-- an administrator from adding a second BLS card (or changing another row to
-- BLS). The catalog read and the import lifecycle treat the global BLS row as
-- the one switch.
CREATE UNIQUE INDEX IF NOT EXISTS uq_external_data_providers_global_bls
  ON public.external_data_providers (provider_type)
  WHERE is_public = TRUE AND provider_type = 'bls';
