-- Migration: Remember which copy a person got from a meal share link
-- Date: 2026-12-28
-- Re-runnable: every statement is guarded.
--
-- Adding a shared meal answers with the copy the person already has when the
-- same link is opened again, for example after a lost response and a retry,
-- so no second copy of the meal and its foods is written. One row per person
-- and link, kept only while the copy exists: deleting the copy deletes the
-- row, and the link can then be used again. A daily job removes rows older
-- than the longest a link can live.

CREATE TABLE IF NOT EXISTS public.meal_share_redemptions (
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    code_hash VARCHAR(64) NOT NULL,
    meal_id UUID NOT NULL REFERENCES public.meals(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, code_hash)
);

CREATE INDEX IF NOT EXISTS idx_meal_share_redemptions_meal
    ON public.meal_share_redemptions(meal_id);

CREATE INDEX IF NOT EXISTS idx_meal_share_redemptions_created
    ON public.meal_share_redemptions(created_at);

CREATE INDEX IF NOT EXISTS idx_meal_share_links_expires
    ON public.meal_share_links(expires_at);
