-- Medication sync from a health store (#2564, Apple Health's Medications API).
--
-- Apple's API (iOS 26+) is read-only and gives a stable medication concept
-- identifier per medication and a uuid per logged dose. Both are stored so a
-- re-sync updates the row it made last time instead of adding a second one,
-- the same `source` / `source_id` pattern food_entries, water_intake_entries
-- and exercises already use.
--
-- Purely additive: both columns are nullable, and each unique index is
-- partial, so manual rows (source_id NULL) and any earlier synced rows are
-- unconstrained. No backfill is needed.

-- `text`, not varchar: Apple's concept id is a base64 NSKeyedArchiver archive
-- of an HKHealthConceptIdentifier and runs past 500 characters.
ALTER TABLE public.medications
  ADD COLUMN IF NOT EXISTS source_id text;

COMMENT ON COLUMN public.medications.source_id IS 'Provider-stable record id for an imported medication (e.g. Apple Health medication concept identifier). NULL for a row made in SparkyFitness.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_medications_user_source_source_id
  ON public.medications USING btree (user_id, source, source_id)
  WHERE source IS NOT NULL AND source_id IS NOT NULL;

ALTER TABLE public.medication_entries
  ADD COLUMN IF NOT EXISTS source_id text;

COMMENT ON COLUMN public.medication_entries.source_id IS 'Provider-stable record id for an imported dose (e.g. Apple Health dose event uuid). Re-syncing the same sample updates this row. NULL for a dose logged by hand or by an API client.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_medication_entries_user_source_source_id
  ON public.medication_entries USING btree (user_id, source, source_id)
  WHERE source IS NOT NULL AND source_id IS NOT NULL;
