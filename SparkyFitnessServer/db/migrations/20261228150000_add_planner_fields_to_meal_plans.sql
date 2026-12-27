-- Migration: Dated meal planner on meal_plans
-- Date: 2026-11-29

-- meal_plans holds meals and foods placed on a date and meal type. The dated
-- planner adds two things: a line can be a note ("Leftovers", "Eating out"),
-- and a planned meal can carry an amount in the meal's own unit (servings,
-- or grams for a meal measured by weight). Logging a line points it at the
-- diary entry it made; deleting that entry makes the line unlogged again.
ALTER TABLE public.meal_plans
    ADD COLUMN IF NOT EXISTS note VARCHAR(200),
    ADD COLUMN IF NOT EXISTS logged_food_entry_id UUID
        REFERENCES public.food_entries(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS logged_food_entry_meal_id UUID
        REFERENCES public.food_entry_meals(id) ON DELETE SET NULL;

-- A line is a meal (with an optional amount), a food with its serving and
-- amount, or a note on its own. Existing rows are meals without an amount or
-- foods, so they all pass.
ALTER TABLE public.meal_plans DROP CONSTRAINT IF EXISTS chk_meal_or_food;
ALTER TABLE public.meal_plans ADD CONSTRAINT chk_meal_or_food CHECK (
    (meal_id IS NOT NULL AND food_id IS NULL AND variant_id IS NULL
        AND note IS NULL
        AND (quantity IS NULL) = (unit IS NULL))
    OR (meal_id IS NULL AND food_id IS NOT NULL AND variant_id IS NOT NULL
        AND quantity IS NOT NULL AND unit IS NOT NULL AND note IS NULL)
    OR (meal_id IS NULL AND food_id IS NULL AND variant_id IS NULL
        AND quantity IS NULL AND unit IS NULL
        AND note IS NOT NULL AND char_length(btrim(note)) > 0)
);

ALTER TABLE public.meal_plans DROP CONSTRAINT IF EXISTS chk_meal_plans_quantity;
-- NOT VALID: rows written before the planner (the old weekly template
-- lines) are not checked, so an old out-of-range amount cannot stop the
-- migration; every new or changed row is.
ALTER TABLE public.meal_plans ADD CONSTRAINT chk_meal_plans_quantity
    CHECK (quantity IS NULL OR (quantity > 0 AND quantity < 100000)) NOT VALID;

-- A planned food needs its serving (chk_meal_or_food), so deleting a serving
-- removes the lines planned with it instead of nulling variant_id, which the
-- check refuses and which made the serving impossible to delete.
ALTER TABLE public.meal_plans DROP CONSTRAINT IF EXISTS meal_plans_variant_id_fkey;
ALTER TABLE public.meal_plans ADD CONSTRAINT meal_plans_variant_id_fkey
    FOREIGN KEY (variant_id) REFERENCES public.food_variants(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_meal_plans_user_plan_date
    ON public.meal_plans (user_id, plan_date);

-- The two diary links are ON DELETE SET NULL, so without these indexes each
-- deleted food_entries or food_entry_meals row scans all of meal_plans.
CREATE INDEX IF NOT EXISTS idx_meal_plans_logged_food_entry_id
    ON public.meal_plans (logged_food_entry_id)
    WHERE logged_food_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_meal_plans_logged_food_entry_meal_id
    ON public.meal_plans (logged_food_entry_meal_id)
    WHERE logged_food_entry_meal_id IS NOT NULL;
