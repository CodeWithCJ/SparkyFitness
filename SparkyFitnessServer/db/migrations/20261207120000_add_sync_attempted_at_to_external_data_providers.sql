-- Migration: Record when an on-demand sync last claimed each external data provider
-- File: SparkyFitnessServer/db/migrations/20261207120000_add_sync_attempted_at_to_external_data_providers.sql
--
-- An on-demand sync (the AI sync tool) sets sync_attempted_at in the same
-- statement that claims the row, and that statement refuses the claim while
-- the last attempt or last_sync_at is under 5 minutes old. Keeping it here
-- instead of in server memory makes the limit hold across restarts and server
-- instances, and covers an attempt that failed, which does not move
-- last_sync_at. Scheduled syncs neither read nor write it. NULL means no
-- on-demand attempt yet.


ALTER TABLE public.external_data_providers
  ADD COLUMN IF NOT EXISTS sync_attempted_at TIMESTAMPTZ NULL;
