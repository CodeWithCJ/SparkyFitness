-- A per-service request timeout (#3954) and a table for lab report scans that
-- run on the server while the client polls.

-- Seconds one AI request may take, for a slow model. NULL keeps the defaults
-- (90 s for a cloud service, 5 minutes for a local one).
ALTER TABLE public.ai_service_settings
  ADD COLUMN IF NOT EXISTS request_timeout_seconds INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_service_settings_request_timeout_check'
  ) THEN
    ALTER TABLE public.ai_service_settings
      ADD CONSTRAINT ai_service_settings_request_timeout_check
      CHECK (request_timeout_seconds IS NULL
        OR request_timeout_seconds BETWEEN 30 AND 1800);
  END IF;
END $$;

-- A lab report scan reads a document and waits on the person's AI model, which
-- can outlast a reverse proxy's request timeout. The scan runs in the
-- background and the app polls this row. The result is medical data: it is
-- owner-only, deleted once the app has read it, and swept after an hour.
CREATE TABLE IF NOT EXISTS public.lab_report_scan_jobs (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'running',
    result JSONB,
    http_status INTEGER,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '1 hour'),
    CONSTRAINT lab_report_scan_jobs_status_check
      CHECK (status IN ('running', 'done', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_lab_report_scan_jobs_user
    ON public.lab_report_scan_jobs (user_id);
CREATE INDEX IF NOT EXISTS idx_lab_report_scan_jobs_expires
    ON public.lab_report_scan_jobs (expires_at);

COMMENT ON TABLE public.lab_report_scan_jobs IS
  'A lab report scan running or finished for one person, so the app can poll instead of holding one long request open. Owner-only; the result is removed once read and every row expires after an hour.';
