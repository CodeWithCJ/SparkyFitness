-- Deleting a keyed report removes its results and clears the collection
-- details. Keep the existing unique (user_id, client_request_id) reservation
-- so a delayed retry cannot re-create the report or repeat its side effects.
ALTER TABLE public.lab_reports ADD COLUMN IF NOT EXISTS retired BOOLEAN NOT NULL DEFAULT FALSE;

-- Match the original C-CDA row even after its value is corrected. Deleting
-- the result releases only its own key, regardless of report batch boundaries.
ALTER TABLE public.lab_results ADD COLUMN IF NOT EXISTS clinical_source_key UUID;
CREATE UNIQUE INDEX IF NOT EXISTS lab_results_clinical_source_key_idx
  ON public.lab_results (user_id, clinical_source_key) WHERE clinical_source_key IS NOT NULL;

-- Older clients can send only the timestamp-based identity. Two distinct
-- observations can share it, so this lookup must not enforce uniqueness.
ALTER TABLE public.lab_results ADD COLUMN IF NOT EXISTS clinical_timestamp_key UUID;
CREATE INDEX IF NOT EXISTS lab_results_clinical_timestamp_key_idx
  ON public.lab_results (user_id, clinical_timestamp_key) WHERE clinical_timestamp_key IS NOT NULL;

-- Older clients could delete the last result without removing the header.
-- With no retry reservation, remove the header only if no row references it.
DELETE FROM public.lab_reports p
WHERE p.client_request_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.lab_results r WHERE r.report_id = p.id);

-- Preserve the retry reservation without retaining the deleted collection.
UPDATE public.lab_reports p
SET retired = TRUE, lab_name = NULL, collected_on = NULL, collected_time = NULL,
    created_by_user_id = NULL, updated_by_user_id = NULL, updated_at = NOW()
WHERE p.client_request_id IS NOT NULL AND NOT p.retired
  AND NOT EXISTS (
    SELECT 1 FROM public.lab_results r WHERE r.user_id = p.user_id AND r.report_id = p.id
  );

ALTER TABLE public.lab_reports DROP CONSTRAINT IF EXISTS lab_reports_retired_check;
ALTER TABLE public.lab_reports ADD CONSTRAINT lab_reports_retired_check CHECK (
    NOT retired OR (client_request_id IS NOT NULL AND lab_name IS NULL
        AND collected_on IS NULL AND collected_time IS NULL)
);
COMMENT ON COLUMN public.lab_reports.retired IS 'Retry receipt for a deleted report or a skipped clinical batch. No collection details are kept.';
