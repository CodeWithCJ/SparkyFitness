-- Migration: Create live_shares (share a live location during a walk, run or ride)

-- One row per link. Only the SHA-256 of the link's token is stored. A row holds
-- the newest position, never a history, except for the trail the person may turn
-- on; both are erased when the recording ends, and the row is deleted when the
-- person stops sharing or its time runs out. Owner-only in rls_policies.sql: a
-- viewer has no account, so the public route looks a link up by its hash on the
-- system client.
CREATE TABLE IF NOT EXISTS public.live_shares (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    token_hash CHAR(64) NOT NULL,
    activity VARCHAR(10) NOT NULL,
    show_trail BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ,
    lat DOUBLE PRECISION,
    lon DOUBLE PRECISION,
    paused BOOLEAN NOT NULL DEFAULT FALSE,
    elapsed_seconds INTEGER,
    distance_meters DOUBLE PRECISION,
    trail JSONB NOT NULL DEFAULT '[]'::jsonb,
    CONSTRAINT live_shares_token_hash_key UNIQUE (token_hash),
    CONSTRAINT live_shares_activity_check CHECK (activity IN ('walk', 'run', 'ride')),
    CONSTRAINT live_shares_position_check CHECK ((lat IS NULL) = (lon IS NULL)),
    -- An ended share keeps no trace of where the person was.
    CONSTRAINT live_shares_ended_erased_check CHECK (
        ended_at IS NULL OR (lat IS NULL AND lon IS NULL AND trail = '[]'::jsonb)
    )
);

CREATE INDEX IF NOT EXISTS idx_live_shares_user_id
    ON public.live_shares (user_id);
CREATE INDEX IF NOT EXISTS idx_live_shares_expires_at
    ON public.live_shares (expires_at);

-- The admin switch. Off refuses every live share route and hides the switch in the app.
ALTER TABLE public.global_settings
    ADD COLUMN IF NOT EXISTS enable_live_sharing BOOLEAN NOT NULL DEFAULT TRUE;
