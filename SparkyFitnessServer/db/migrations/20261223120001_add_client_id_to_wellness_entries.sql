-- Migration: Add client_id to medication_entries, mood_entries, injection_entries, symptom_entries and journal_entries
--
-- The mobile app can queue these logs while the server is out of reach and
-- replay them later (see 20261121120000_add_client_id_for_offline_replay.sql).
-- A replay after a lost response may hit a request that already committed, so
-- the app mints a uuid per write and sends it as `client_id`. The server stores
-- it on the row it creates and answers a repeat with that row.
--
-- Partial unique indexes: rows written by the web, providers and older apps
-- have no client_id and stay unconstrained. The index names are what the
-- repository code recognises when two identical requests race.
ALTER TABLE public.medication_entries
  ADD COLUMN IF NOT EXISTS client_id uuid;

ALTER TABLE public.mood_entries
  ADD COLUMN IF NOT EXISTS client_id uuid;

ALTER TABLE public.injection_entries
  ADD COLUMN IF NOT EXISTS client_id uuid;

ALTER TABLE public.symptom_entries
  ADD COLUMN IF NOT EXISTS client_id uuid;

COMMENT ON COLUMN public.medication_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';
COMMENT ON COLUMN public.mood_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';
COMMENT ON COLUMN public.injection_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';
COMMENT ON COLUMN public.symptom_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_medication_entries_user_client_id
  ON public.medication_entries USING btree (user_id, client_id)
  WHERE client_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mood_entries_user_client_id
  ON public.mood_entries USING btree (user_id, client_id)
  WHERE client_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_injection_entries_user_client_id
  ON public.injection_entries USING btree (user_id, client_id)
  WHERE client_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_symptom_entries_user_client_id
  ON public.symptom_entries USING btree (user_id, client_id)
  WHERE client_id IS NOT NULL;

ALTER TABLE public.journal_entries
  ADD COLUMN IF NOT EXISTS client_id uuid;

COMMENT ON COLUMN public.journal_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_entries_user_client_id
  ON public.journal_entries USING btree (user_id, client_id)
  WHERE client_id IS NOT NULL;

-- A refill adds to the count, so a repeat must be recognised, even after
-- another phone has refilled in between. The newest keys are kept.
ALTER TABLE public.medications
  ADD COLUMN IF NOT EXISTS refill_ids uuid[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.medications.refill_ids IS 'Client-minted keys of recent stock refills, newest first, so a repeated upload is not added twice.';
