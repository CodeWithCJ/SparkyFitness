-- Bulk "Sync from source" for personal foods. The app queues one job per
-- person, the scheduled worker refreshes each food from its provider, and the
-- app polls job progress. Rows are owner-only: RLS is enabled here so an
-- interrupted first upgrade leaves the tables closed to the app role, and the
-- policies live in rls_policies.sql. Finished jobs are swept after 7 days.
CREATE TABLE IF NOT EXISTS public.food_source_sync_jobs (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'queued',
    cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
    options JSONB NOT NULL DEFAULT '{"update_diary_entries": false, "sync_diary_photos": false}'::jsonb,
    total_items INTEGER NOT NULL DEFAULT 0,
    processed_items INTEGER NOT NULL DEFAULT 0,
    updated_items INTEGER NOT NULL DEFAULT 0,
    unchanged_items INTEGER NOT NULL DEFAULT 0,
    skipped_items INTEGER NOT NULL DEFAULT 0,
    failed_items INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT food_source_sync_jobs_status_check
      CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled')),
    CONSTRAINT food_source_sync_jobs_counts_check
      CHECK (
        total_items >= 0 AND processed_items >= 0 AND updated_items >= 0
        AND unchanged_items >= 0 AND skipped_items >= 0 AND failed_items >= 0
      )
);

CREATE INDEX IF NOT EXISTS idx_food_source_sync_jobs_user_status
    ON public.food_source_sync_jobs (user_id, status);
CREATE INDEX IF NOT EXISTS idx_food_source_sync_jobs_status_created
    ON public.food_source_sync_jobs (status, created_at);
CREATE INDEX IF NOT EXISTS idx_food_source_sync_jobs_finished
    ON public.food_source_sync_jobs (finished_at)
    WHERE finished_at IS NOT NULL;

COMMENT ON TABLE public.food_source_sync_jobs IS
  'One bulk "Sync from source" job for a person: options, progress counts and final status. Owner-only; finished jobs are swept after 7 days.';

CREATE TABLE IF NOT EXISTS public.food_source_sync_job_items (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    job_id UUID NOT NULL REFERENCES public.food_source_sync_jobs(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    food_id UUID NOT NULL,
    food_name TEXT NOT NULL,
    provider_type TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    outcome TEXT,
    reason TEXT,
    detail JSONB,
    attempts INTEGER NOT NULL DEFAULT 0,
    diary_entries_updated INTEGER NOT NULL DEFAULT 0,
    locked_at TIMESTAMPTZ,
    claim_token UUID,
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT food_source_sync_job_items_status_check
      CHECK (status IN ('pending', 'processing', 'done', 'cancelled')),
    CONSTRAINT food_source_sync_job_items_outcome_check
      CHECK (outcome IS NULL OR outcome IN ('updated', 'unchanged', 'skipped', 'failed')),
    CONSTRAINT food_source_sync_job_items_attempts_check
      CHECK (attempts >= 0 AND diary_entries_updated >= 0),
    CONSTRAINT food_source_sync_job_items_job_food_key
      UNIQUE (job_id, food_id)
);

CREATE INDEX IF NOT EXISTS idx_food_source_sync_job_items_job_status
    ON public.food_source_sync_job_items (job_id, status, created_at);

COMMENT ON TABLE public.food_source_sync_job_items IS
  'One food inside a food_source_sync_jobs row, with its processing state and outcome (updated, unchanged, skipped with reason, or failed). Owner-only; food_name is snapshotted so results survive a food being removed.';

ALTER TABLE public.food_source_sync_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_source_sync_job_items ENABLE ROW LEVEL SECURITY;
