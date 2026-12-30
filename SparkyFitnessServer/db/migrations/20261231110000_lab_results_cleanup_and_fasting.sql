-- Migration: Lab results can be cleaned up and marked as fasting (#4045).
--
-- `lab_results.fasting` records whether the sample was taken fasting. NULL is
-- "not recorded", which is not "not fasting": every result saved before this
-- column has NULL.
--
-- `lab_marker_aliases` remembers the other names of a marker. When a person
-- merges markers (for example "F CHOLESTEROL, TOTAL" into Total Cholesterol),
-- the results move to the target and each source becomes an alias: a name the
-- reports print (`alias_name`), or a built-in marker that now points elsewhere
-- (`alias_marker_key`). Imports look the aliases up before the built-in names,
-- so the duplicate is not created again. The target is a built-in marker
-- (`marker_key`) or one of the user's own (`custom_marker_id`).
--
-- `lab_marker_names` holds a person's own name for a built-in marker (whose
-- catalog name lives in code, not in the database). The screens show it in
-- place of the catalog name, and a report printing it lands on that marker.

ALTER TABLE public.lab_results
    ADD COLUMN IF NOT EXISTS fasting BOOLEAN;

COMMENT ON COLUMN public.lab_results.fasting IS 'Whether the sample was taken fasting. NULL when not recorded.';

CREATE TABLE IF NOT EXISTS public.lab_marker_aliases (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    alias_name TEXT,
    alias_marker_key TEXT,
    marker_key TEXT,
    custom_marker_id UUID REFERENCES public.lab_markers(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
    updated_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
    CONSTRAINT lab_marker_aliases_one_alias_check
        CHECK ((alias_name IS NOT NULL) <> (alias_marker_key IS NOT NULL)),
    CONSTRAINT lab_marker_aliases_one_target_check
        CHECK ((marker_key IS NOT NULL) <> (custom_marker_id IS NOT NULL)),
    CONSTRAINT lab_marker_aliases_not_self_check
        CHECK (alias_marker_key IS NULL OR marker_key IS NULL OR alias_marker_key <> marker_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lab_marker_aliases_user_name
    ON public.lab_marker_aliases(user_id, lower(alias_name))
    WHERE alias_name IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_lab_marker_aliases_user_key
    ON public.lab_marker_aliases(user_id, alias_marker_key)
    WHERE alias_marker_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lab_marker_aliases_custom_marker
    ON public.lab_marker_aliases(custom_marker_id)
    WHERE custom_marker_id IS NOT NULL;

COMMENT ON TABLE public.lab_marker_aliases IS 'Other names of a lab marker, saved when markers are merged. Imports use them before the built-in names.';
COMMENT ON COLUMN public.lab_marker_aliases.alias_name IS 'A name a report may print (matched in any case). NULL when the alias is a built-in marker.';
COMMENT ON COLUMN public.lab_marker_aliases.alias_marker_key IS 'A built-in marker merged into another marker. NULL when the alias is a name.';

CREATE TABLE IF NOT EXISTS public.lab_marker_names (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    marker_key TEXT NOT NULL,
    display_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
    updated_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
    CONSTRAINT lab_marker_names_display_name_check
        CHECK (length(btrim(display_name)) BETWEEN 1 AND 120)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lab_marker_names_user_key
    ON public.lab_marker_names(user_id, marker_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lab_marker_names_user_name
    ON public.lab_marker_names(user_id, lower(display_name));

COMMENT ON TABLE public.lab_marker_names IS 'A user''s own name for a built-in lab marker, shown in place of the catalog name.';
COMMENT ON COLUMN public.lab_marker_names.marker_key IS 'The built-in marker key (LAB_MARKER_PRESETS in @workspace/shared).';
