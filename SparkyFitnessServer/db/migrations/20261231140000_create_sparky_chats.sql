-- Migration: Let a person keep more than one Sparky chat

-- One row per chat. Owner-only in rls_policies.sql. account_user_id is the
-- account the chat works in, which differs from user_id after a Profile
-- Switcher switch.
CREATE TABLE IF NOT EXISTS public.sparky_chats (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    account_user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    title VARCHAR(100),
    -- The original chat gets a row only once it is renamed. Its messages keep
    -- chat_id NULL.
    is_original BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Lets a message prove its chat belongs to the same person.
    CONSTRAINT sparky_chats_id_user_key UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_sparky_chats_list
    ON public.sparky_chats (user_id, account_user_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sparky_chats_original
    ON public.sparky_chats (user_id, account_user_id) WHERE is_original;

-- NULL is the original chat, so existing messages need no change and apps that
-- know nothing about chats keep reading and writing it.
ALTER TABLE public.sparky_chat_history ADD COLUMN IF NOT EXISTS chat_id UUID;

ALTER TABLE public.sparky_chat_history
    DROP CONSTRAINT IF EXISTS sparky_chat_history_chat_fkey,
    ADD CONSTRAINT sparky_chat_history_chat_fkey FOREIGN KEY (chat_id, user_id)
        REFERENCES public.sparky_chats (id, user_id) ON DELETE CASCADE;

-- A coach's thread is already its own chat.
ALTER TABLE public.sparky_chat_history
    DROP CONSTRAINT IF EXISTS sparky_chat_history_coach_chat_check,
    ADD CONSTRAINT sparky_chat_history_coach_chat_check
        CHECK (chat_id IS NULL OR metadata->>'coach_id' IS NULL);

CREATE INDEX IF NOT EXISTS idx_sparky_chat_history_chat
    ON public.sparky_chat_history (chat_id, created_at) WHERE chat_id IS NOT NULL;
