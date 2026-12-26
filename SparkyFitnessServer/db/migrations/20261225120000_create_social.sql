-- Social: profiles, follows, blocks, posts and what hangs off them.
-- RLS policies are in db/rls_policies.sql. Re-runnable.

-- A person appears in Social only after joining, which creates this row.
CREATE TABLE IF NOT EXISTS public.social_profiles (
    user_id uuid PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
    handle text NOT NULL,
    display_name text NOT NULL,
    bio text,
    default_audience text NOT NULL DEFAULT 'followers',
    open_follow boolean NOT NULL DEFAULT FALSE,
    hide_nutrition boolean NOT NULL DEFAULT FALSE,
    accepted_rules_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT social_profiles_handle_check CHECK (handle ~ '^[a-z0-9_]{3,30}$'),
    CONSTRAINT social_profiles_display_name_check
        CHECK (char_length(display_name) BETWEEN 1 AND 60),
    CONSTRAINT social_profiles_bio_check CHECK (bio IS NULL OR char_length(bio) <= 300),
    CONSTRAINT social_profiles_audience_check
        CHECK (default_audience IN ('public', 'followers', 'family', 'private'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_social_profiles_handle
    ON public.social_profiles (handle);

CREATE TABLE IF NOT EXISTS public.social_follows (
    follower_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    followee_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'pending',
    created_at timestamptz NOT NULL DEFAULT now(),
    accepted_at timestamptz,
    PRIMARY KEY (follower_id, followee_id),
    CONSTRAINT social_follows_status_check CHECK (status IN ('pending', 'accepted')),
    CONSTRAINT social_follows_self_check CHECK (follower_id <> followee_id)
);
CREATE INDEX IF NOT EXISTS idx_social_follows_followee
    ON public.social_follows (followee_id, status);

CREATE TABLE IF NOT EXISTS public.social_blocks (
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    target_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    kind text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, target_id, kind),
    CONSTRAINT social_blocks_kind_check CHECK (kind IN ('block', 'mute')),
    CONSTRAINT social_blocks_self_check CHECK (user_id <> target_id)
);
CREATE INDEX IF NOT EXISTS idx_social_blocks_target
    ON public.social_blocks (target_id, kind);

CREATE TABLE IF NOT EXISTS public.social_posts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    client_id uuid,
    audience text NOT NULL,
    body text NOT NULL DEFAULT '',
    place_name text,
    place_latitude double precision,
    place_longitude double precision,
    -- is_repost stays TRUE when the original is deleted and repost_of clears.
    is_repost boolean NOT NULL DEFAULT FALSE,
    repost_of uuid REFERENCES public.social_posts(id) ON DELETE SET NULL,
    edited_at timestamptz,
    hidden_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT social_posts_audience_check
        CHECK (audience IN ('public', 'followers', 'family', 'private')),
    CONSTRAINT social_posts_body_check CHECK (char_length(body) <= 5000),
    CONSTRAINT social_posts_place_name_check
        CHECK (place_name IS NULL OR char_length(place_name) <= 120),
    CONSTRAINT social_posts_place_point_check CHECK (
        (place_latitude IS NULL AND place_longitude IS NULL)
        OR (place_name IS NOT NULL
            AND place_latitude BETWEEN -90 AND 90
            AND place_longitude BETWEEN -180 AND 180))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_social_posts_client
    ON public.social_posts (user_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_social_posts_recent
    ON public.social_posts (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_social_posts_author
    ON public.social_posts (user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_social_posts_repost
    ON public.social_posts (repost_of) WHERE repost_of IS NOT NULL;

-- A frozen copy of what the author chose to show from their diary.
CREATE TABLE IF NOT EXISTS public.social_post_attachments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id uuid NOT NULL REFERENCES public.social_posts(id) ON DELETE CASCADE,
    position smallint NOT NULL DEFAULT 0,
    kind text NOT NULL,
    snapshot jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT social_post_attachments_kind_check
        CHECK (kind IN ('food', 'meal', 'workout', 'day'))
);
CREATE INDEX IF NOT EXISTS idx_social_post_attachments_post
    ON public.social_post_attachments (post_id, position);

CREATE TABLE IF NOT EXISTS public.social_post_photos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id uuid NOT NULL REFERENCES public.social_posts(id) ON DELETE CASCADE,
    position smallint NOT NULL DEFAULT 0,
    file_name text NOT NULL,
    thumbnail_name text NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    alt_text text,
    -- Set on the copy of a diary picture, which goes when its card does.
    attachment_id uuid REFERENCES public.social_post_attachments(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT social_post_photos_alt_check
        CHECK (alt_text IS NULL OR char_length(alt_text) <= 300)
);
CREATE INDEX IF NOT EXISTS idx_social_post_photos_post
    ON public.social_post_photos (post_id, position);

CREATE TABLE IF NOT EXISTS public.social_comments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id uuid NOT NULL REFERENCES public.social_posts(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    parent_id uuid REFERENCES public.social_comments(id) ON DELETE CASCADE,
    client_id uuid,
    body text NOT NULL,
    edited_at timestamptz,
    hidden_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT social_comments_body_check CHECK (char_length(body) BETWEEN 1 AND 1000)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_social_comments_client
    ON public.social_comments (user_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_social_comments_post
    ON public.social_comments (post_id, created_at, id);

-- A like on a post (comment_id NULL) or on one of its comments.
CREATE TABLE IF NOT EXISTS public.social_likes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    post_id uuid NOT NULL REFERENCES public.social_posts(id) ON DELETE CASCADE,
    comment_id uuid REFERENCES public.social_comments(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_social_likes_post
    ON public.social_likes (post_id, user_id) WHERE comment_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_social_likes_comment
    ON public.social_likes (comment_id, user_id) WHERE comment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.social_saves (
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    post_id uuid NOT NULL REFERENCES public.social_posts(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, post_id)
);

CREATE TABLE IF NOT EXISTS public.social_notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    actor_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    type text NOT NULL,
    post_id uuid REFERENCES public.social_posts(id) ON DELETE CASCADE,
    comment_id uuid REFERENCES public.social_comments(id) ON DELETE CASCADE,
    read_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT social_notifications_type_check CHECK (type IN (
        'follow_request', 'follow', 'follow_accepted', 'post_like',
        'comment_like', 'comment', 'reply', 'mention', 'repost'))
);
CREATE INDEX IF NOT EXISTS idx_social_notifications_user
    ON public.social_notifications (user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_social_notifications_actor
    ON public.social_notifications (actor_id, user_id, type);

CREATE TABLE IF NOT EXISTS public.social_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    target_user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    post_id uuid REFERENCES public.social_posts(id) ON DELETE SET NULL,
    comment_id uuid REFERENCES public.social_comments(id) ON DELETE SET NULL,
    reason text NOT NULL,
    details text,
    -- What was reported, kept so an edit or delete does not erase the evidence.
    content_excerpt text,
    status text NOT NULL DEFAULT 'open',
    resolved_by uuid REFERENCES public."user"(id) ON DELETE SET NULL,
    resolved_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT social_reports_reason_check
        CHECK (reason IN ('spam', 'harassment', 'hate', 'violence', 'sexual', 'self_harm', 'other')),
    CONSTRAINT social_reports_details_check
        CHECK (details IS NULL OR char_length(details) <= 1000),
    CONSTRAINT social_reports_status_check
        CHECK (status IN ('open', 'resolved', 'dismissed'))
);
CREATE INDEX IF NOT EXISTS idx_social_reports_status
    ON public.social_reports (status, created_at DESC);

-- Only the server (no signed-in context) may hide or unhide content, so an
-- author cannot undo an admin's action through their own update policy.
CREATE OR REPLACE FUNCTION public.social_guard_moderation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NULLIF(current_setting('app.authenticated_user_id', true), '') IS NOT NULL
     AND ((TG_OP = 'INSERT' AND NEW.hidden_at IS NOT NULL)
          OR (TG_OP = 'UPDATE' AND NEW.hidden_at IS DISTINCT FROM OLD.hidden_at)) THEN
    RAISE EXCEPTION 'hidden_at is set by moderation only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS social_guard_moderation ON public.social_posts;
CREATE TRIGGER social_guard_moderation
    BEFORE INSERT OR UPDATE ON public.social_posts
    FOR EACH ROW EXECUTE FUNCTION public.social_guard_moderation();

DROP TRIGGER IF EXISTS social_guard_moderation ON public.social_comments;
CREATE TRIGGER social_guard_moderation
    BEFORE INSERT OR UPDATE ON public.social_comments
    FOR EACH ROW EXECUTE FUNCTION public.social_guard_moderation();

ALTER TABLE public.global_settings
    ADD COLUMN IF NOT EXISTS enable_social BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS social_blocked_words TEXT,
    ADD COLUMN IF NOT EXISTS social_report_contact TEXT;

-- A child can post to family but cannot share by themselves, so their parents
-- see those posts. New parent links get this from PARENT_PERMISSIONS.
UPDATE public.family_access f
   SET access_permissions = f.access_permissions || '{"can_view_social": true}'::jsonb
  FROM public.child_account_parents p
 WHERE f.is_parent_link
   AND p.child_user_id = f.owner_user_id
   AND p.parent_user_id = f.family_user_id
   AND NOT f.access_permissions ? 'can_view_social';
