-- Recipe book, phase 1: optional cooking detail on saved meals.
--
-- A recipe is an ordinary saved meal; its ingredients and nutrition stay in
-- meal_foods. These columns add what a cook needs on top: ordered steps, prep
-- and cook times, free-text tags and the page the recipe came from. Every
-- column is nullable or defaults to empty, so existing meals are unchanged and
-- no backfill is needed. meals RLS already covers the new columns.
--
-- recipe_steps is a JSON array of {text, section, timer_seconds}; it is always
-- read and written with its meal, and the server validates its shape with
-- mealRecipeFieldsSchema (shared/src/schemas/api/Recipe.api.zod.ts).

ALTER TABLE public.meals
    ADD COLUMN IF NOT EXISTS prep_minutes integer,
    ADD COLUMN IF NOT EXISTS cook_minutes integer,
    ADD COLUMN IF NOT EXISTS source_url text,
    ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}'::text[],
    ADD COLUMN IF NOT EXISTS recipe_steps jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.meals DROP CONSTRAINT IF EXISTS chk_meals_prep_minutes;
ALTER TABLE public.meals ADD CONSTRAINT chk_meals_prep_minutes
    CHECK (prep_minutes IS NULL OR (prep_minutes >= 0 AND prep_minutes <= 10080));

ALTER TABLE public.meals DROP CONSTRAINT IF EXISTS chk_meals_cook_minutes;
ALTER TABLE public.meals ADD CONSTRAINT chk_meals_cook_minutes
    CHECK (cook_minutes IS NULL OR (cook_minutes >= 0 AND cook_minutes <= 10080));

ALTER TABLE public.meals DROP CONSTRAINT IF EXISTS chk_meals_source_url;
ALTER TABLE public.meals ADD CONSTRAINT chk_meals_source_url
    CHECK (source_url IS NULL OR (length(source_url) <= 2048 AND source_url ~* '^https?://'));

ALTER TABLE public.meals DROP CONSTRAINT IF EXISTS chk_meals_tags;
ALTER TABLE public.meals ADD CONSTRAINT chk_meals_tags
    CHECK (cardinality(tags) <= 30);

ALTER TABLE public.meals DROP CONSTRAINT IF EXISTS chk_meals_recipe_steps;
ALTER TABLE public.meals ADD CONSTRAINT chk_meals_recipe_steps
    CHECK (jsonb_typeof(recipe_steps) = 'array' AND jsonb_array_length(recipe_steps) <= 200);

CREATE INDEX IF NOT EXISTS idx_meals_tags ON public.meals USING gin (tags);
