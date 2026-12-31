-- The local clock time printed on a report, independent of the server zone.
-- Unknown times and historical ordering stay unknown.
ALTER TABLE public.lab_reports
    ADD COLUMN IF NOT EXISTS collected_time TIME WITHOUT TIME ZONE,
    ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.lab_results
    ADD COLUMN IF NOT EXISTS report_position INTEGER;

ALTER TABLE public.lab_reports DROP CONSTRAINT IF EXISTS lab_reports_revision_check;
ALTER TABLE public.lab_reports ADD CONSTRAINT lab_reports_revision_check CHECK (revision > 0);

ALTER TABLE public.lab_reports DROP CONSTRAINT IF EXISTS lab_reports_time_check;
ALTER TABLE public.lab_reports ADD CONSTRAINT lab_reports_time_check
    CHECK (collected_time IS NULL OR
        (collected_time < TIME '24:00' AND EXTRACT(SECOND FROM collected_time) = 0));

ALTER TABLE public.lab_results DROP CONSTRAINT IF EXISTS lab_results_position_check;
ALTER TABLE public.lab_results ADD CONSTRAINT lab_results_position_check
    CHECK (report_position IS NULL OR (report_id IS NOT NULL AND report_position >= 0));

COMMENT ON COLUMN public.lab_reports.collected_time IS 'Local collection time to the minute as printed, NULL if unknown.';
COMMENT ON COLUMN public.lab_results.report_position IS 'Zero-based row within a report, NULL for older or standalone results.';
COMMENT ON COLUMN public.lab_reports.client_request_id IS 'Per-user key for retrying a report save. Older imports may omit it.';
