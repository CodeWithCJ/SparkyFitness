-- A receipt survives edits and deletions of the copied foods. One key covers
-- every destination in the request, including a selection with no entries.
CREATE TABLE IF NOT EXISTS public.meal_copy_operations (
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    client_id uuid NOT NULL,
    PRIMARY KEY (user_id, client_id)
);

-- Store counts and a request fingerprint, never the contents of the diary.
ALTER TABLE public.meal_copy_operations
    ADD COLUMN IF NOT EXISTS request_hash text,
    ADD COLUMN IF NOT EXISTS copied integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS skipped_empty integer NOT NULL DEFAULT 0;
