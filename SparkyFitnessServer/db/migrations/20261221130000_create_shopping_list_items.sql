-- Migration: Create shopping_list_items, a person's shopping list
-- Date: 2026-11-29

-- One list per person: each row is a thing to buy, typed in or added from a
-- recipe (a saved meal). Lines for the same food or name in the same unit are
-- merged by the API, which adds their amounts. food_id and meal_id only say
-- where a line came from; deleting the food or meal keeps the line.
CREATE TABLE IF NOT EXISTS public.shopping_list_items (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    name VARCHAR(200) NOT NULL,
    quantity NUMERIC(12, 3),
    unit VARCHAR(40),
    checked BOOLEAN NOT NULL DEFAULT FALSE,
    food_id UUID REFERENCES public.foods(id) ON DELETE SET NULL,
    meal_id UUID REFERENCES public.meals(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT shopping_list_items_name_check CHECK (char_length(btrim(name)) > 0),
    CONSTRAINT shopping_list_items_quantity_check
        CHECK (quantity IS NULL OR (quantity > 0 AND quantity < 1000000))
);

CREATE INDEX IF NOT EXISTS idx_shopping_list_items_user_id
    ON public.shopping_list_items (user_id);
