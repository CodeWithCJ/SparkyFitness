-- Add the UK CoFID, Danish Frida, Australian AUSNUT, and French Ciqual catalog providers.
-- The foods live in the shared system.food_catalog_* tables, so there are no new
-- tables. Safe to run again.

INSERT INTO public.external_provider_types (id, display_name, description)
VALUES
  (
    'cofid',
    'UK Composition of Foods (CoFID)',
    'McCance and Widdowson''s Composition of Foods Integrated Dataset (CoFID), published by Public Health England and the Quadram Institute.'
  ),
  (
    'frida',
    'Danish Food Composition Database (Frida)',
    'Frida, the national food composition database of Denmark, published by the DTU National Food Institute.'
  ),
  (
    'ausnut',
    'Australian Food and Nutrient Database (AUSNUT)',
    'AUSNUT 2023, the Australian Food and Nutrient Database published by Food Standards Australia New Zealand.'
  ),
  (
    'ciqual',
    'French Food Composition Table (Ciqual)',
    'Table de composition nutritionnelle des aliments Ciqual, published by ANSES.'
  )
ON CONFLICT (id) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  description = EXCLUDED.description;

UPDATE public.external_provider_types
SET categories = ARRAY['food'],
    required_fields = ARRAY[]::VARCHAR[],
    is_strictly_private = FALSE,
    supports_barcode = FALSE
WHERE id IN ('cofid', 'frida', 'ausnut', 'ciqual');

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

  -- German Nutrient Database (BLS)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'German Nutrient Database (BLS)', 'bls', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'bls';

  -- Finnish Food Composition Database (Fineli)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Finnish Food Composition Database (Fineli)', 'fineli', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'fineli';

  -- Norwegian Food Composition Table (Matvaretabellen)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Norwegian Food Composition Table (Matvaretabellen)', 'matvaretabellen', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'matvaretabellen';

  -- UK Composition of Foods (CoFID)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'UK Composition of Foods (CoFID)', 'cofid', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'cofid';

  -- Danish Food Composition Database (Frida)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Danish Food Composition Database (Frida)', 'frida', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'frida';

  -- Australian Food and Nutrient Database (AUSNUT)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Australian Food and Nutrient Database (AUSNUT)', 'ausnut', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'ausnut';

  -- French Food Composition Table (Ciqual)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'French Food Composition Table (Ciqual)', 'ciqual', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'ciqual';
END;
$$;

-- Seed the provider rows for an existing admin, disabled until the first import.
DO $$
DECLARE
  v_admin_id uuid;
BEGIN
  SELECT id INTO v_admin_id FROM public."user" WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1;
  IF v_admin_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.external_data_providers
      WHERE is_public = TRUE AND provider_type = 'cofid'
    ) THEN
      INSERT INTO public.external_data_providers (
        user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
      ) VALUES (
        v_admin_id, 'UK Composition of Foods (CoFID)', 'cofid', FALSE, TRUE, now(), now()
      ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
        WHERE external_data_providers.provider_type = 'cofid';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.external_data_providers
      WHERE is_public = TRUE AND provider_type = 'frida'
    ) THEN
      INSERT INTO public.external_data_providers (
        user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
      ) VALUES (
        v_admin_id, 'Danish Food Composition Database (Frida)', 'frida', FALSE, TRUE, now(), now()
      ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
        WHERE external_data_providers.provider_type = 'frida';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.external_data_providers
      WHERE is_public = TRUE AND provider_type = 'ausnut'
    ) THEN
      INSERT INTO public.external_data_providers (
        user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
      ) VALUES (
        v_admin_id, 'Australian Food and Nutrient Database (AUSNUT)', 'ausnut', FALSE, TRUE, now(), now()
      ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
        WHERE external_data_providers.provider_type = 'ausnut';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.external_data_providers
      WHERE is_public = TRUE AND provider_type = 'ciqual'
    ) THEN
      INSERT INTO public.external_data_providers (
        user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
      ) VALUES (
        v_admin_id, 'French Food Composition Table (Ciqual)', 'ciqual', FALSE, TRUE, now(), now()
      ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
        WHERE external_data_providers.provider_type = 'ciqual';
    END IF;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_external_data_providers_global_cofid
  ON public.external_data_providers (provider_type)
  WHERE is_public = TRUE AND provider_type = 'cofid';

CREATE UNIQUE INDEX IF NOT EXISTS uq_external_data_providers_global_frida
  ON public.external_data_providers (provider_type)
  WHERE is_public = TRUE AND provider_type = 'frida';

CREATE UNIQUE INDEX IF NOT EXISTS uq_external_data_providers_global_ausnut
  ON public.external_data_providers (provider_type)
  WHERE is_public = TRUE AND provider_type = 'ausnut';

CREATE UNIQUE INDEX IF NOT EXISTS uq_external_data_providers_global_ciqual
  ON public.external_data_providers (provider_type)
  WHERE is_public = TRUE AND provider_type = 'ciqual';
