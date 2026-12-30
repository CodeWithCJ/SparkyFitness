-- Migration: Share a copy of a meal with another person
-- Date: 2026-12-30
-- Re-runnable: every statement is guarded.
--
-- The owner makes a link to one of their meals. What the link hands over is
-- frozen in `snapshot` when it is made (the meal, its linked meals and the
-- foods they use), so later edits to the original never reach a link already
-- sent, and opening the link never reads the owner's library. Whoever opens
-- the link gets their own copy, written under their own RLS context. The code
-- is looked up by its sha256; the code itself is kept only encrypted with the
-- server's API encryption key (AES-256-GCM, like provider credentials), so the
-- owner can copy the live link again.
--
-- One live link per meal: making a new one replaces it. Deleting the meal
-- deletes its link.

CREATE TABLE IF NOT EXISTS public.meal_share_links (
    meal_id UUID NOT NULL PRIMARY KEY REFERENCES public.meals(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    code_hash VARCHAR(64) NOT NULL,
    encrypted_code TEXT,
    code_iv TEXT,
    code_tag TEXT,
    snapshot JSONB NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_meal_share_links_snapshot_object CHECK (jsonb_typeof(snapshot) = 'object')
);

ALTER TABLE public.meal_share_links ADD COLUMN IF NOT EXISTS encrypted_code TEXT;
ALTER TABLE public.meal_share_links ADD COLUMN IF NOT EXISTS code_iv TEXT;
ALTER TABLE public.meal_share_links ADD COLUMN IF NOT EXISTS code_tag TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_meal_share_links_code_hash
    ON public.meal_share_links(code_hash);

CREATE INDEX IF NOT EXISTS idx_meal_share_links_user
    ON public.meal_share_links(user_id);

-- Which copy a person got from a link. Opening the same link again, for
-- example after a lost response and a retry, answers with that copy, so no
-- second copy of the meal and its foods is written. One row per person and
-- link, kept only while the copy exists: deleting the copy deletes the row,
-- and the link can then be used again. A daily job removes rows older than
-- the longest a link can live.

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
