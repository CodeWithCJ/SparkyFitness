-- Previously only imports created reports. Keep that default for existing
-- rows and older writers, including clinical records and the demo seed.
ALTER TABLE public.lab_reports
    ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'imported';

ALTER TABLE public.lab_reports DROP CONSTRAINT IF EXISTS lab_reports_origin_check;
ALTER TABLE public.lab_reports ADD CONSTRAINT lab_reports_origin_check
    CHECK (origin IN ('imported', 'manual', 'csv'));

COMMENT ON TABLE public.lab_reports IS
    'One group of lab results. The original document is not stored.';
COMMENT ON COLUMN public.lab_reports.origin IS
    'Import deletion covers imported and csv reports. Manual reports are kept.';
COMMENT ON COLUMN public.lab_results.report_id IS
    'The report this result belongs to. NULL for standalone results. Deleting a report deletes its results.';
