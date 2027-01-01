-- Deleting a keyed report removes its results and clears the collection
-- details. Keep the existing unique (user_id, client_request_id) reservation
-- so a delayed retry cannot re-create the report or repeat its side effects.
ALTER TABLE public.lab_reports ADD COLUMN IF NOT EXISTS retired BOOLEAN NOT NULL DEFAULT FALSE;

-- A live clinical report also reserves its source batch across previews.
-- Unlike the request ID, this key is released when the report is deleted.
ALTER TABLE public.lab_reports ADD COLUMN IF NOT EXISTS clinical_import_key UUID;
CREATE UNIQUE INDEX IF NOT EXISTS lab_reports_clinical_import_key_idx
  ON public.lab_reports (user_id, clinical_import_key) WHERE clinical_import_key IS NOT NULL;

-- Older clients could delete the last result without removing the header.
-- With no retry reservation, remove the header only if no row references it.
DELETE FROM public.lab_reports p
WHERE p.client_request_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.lab_results r WHERE r.report_id = p.id);

-- Preserve the retry reservation without retaining the deleted collection.
UPDATE public.lab_reports p
SET retired = TRUE, clinical_import_key = NULL, lab_name = NULL, collected_on = NULL, collected_time = NULL,
    created_by_user_id = NULL, updated_by_user_id = NULL, updated_at = NOW()
WHERE p.client_request_id IS NOT NULL AND NOT p.retired
  AND NOT EXISTS (
    SELECT 1 FROM public.lab_results r WHERE r.user_id = p.user_id AND r.report_id = p.id
  );

ALTER TABLE public.lab_reports DROP CONSTRAINT IF EXISTS lab_reports_retired_check;
ALTER TABLE public.lab_reports ADD CONSTRAINT lab_reports_retired_check CHECK (
    NOT retired OR (client_request_id IS NOT NULL AND lab_name IS NULL
        AND clinical_import_key IS NULL AND collected_on IS NULL AND collected_time IS NULL)
);
COMMENT ON COLUMN public.lab_reports.retired IS 'Deleted report. The retry key is unavailable for reuse.';
