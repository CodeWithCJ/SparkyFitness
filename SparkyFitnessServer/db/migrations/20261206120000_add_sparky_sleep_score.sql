-- Sparky's own sleep score (#3776). `sleep_score` keeps only what a device
-- reported; `sparky_sleep_score` is worked out the same way for every night
-- from every source (shared computeSleepScore) and filled by the writers and
-- the `sleep-score-backfill` job.
--
-- The clean-up runs once, in the same step that adds the column, so a re-run
-- never clears a device score stored afterwards. Before this, everything but
-- the four sources below stored Sparky's own computed number, or (Fitbit,
-- Google Health) the sleep efficiency, in `sleep_score`; both are reproducible
-- and the new column replaces them. A 0 from Oura, Withings or Polar was a
-- placeholder for "no score".
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sleep_entries'
      AND column_name = 'sparky_sleep_score'
  ) THEN
    ALTER TABLE public.sleep_entries
      ADD COLUMN sparky_sleep_score NUMERIC(5, 2)
      CHECK (sparky_sleep_score IS NULL OR (sparky_sleep_score >= 0 AND sparky_sleep_score <= 100));

    UPDATE public.sleep_entries
    SET sleep_score = NULL
    WHERE sleep_score IS NOT NULL
      AND source NOT IN ('Oura', 'Polar', 'Withings', 'ZeppBridge');

    UPDATE public.sleep_entries
    SET sleep_score = NULL
    WHERE sleep_score = 0;
  END IF;
END $$;

-- The backfill job reads nights that still have no Sparky score.
CREATE INDEX IF NOT EXISTS idx_sleep_entries_unscored
  ON public.sleep_entries (user_id, entry_date)
  WHERE sparky_sleep_score IS NULL AND time_asleep_in_seconds > 0;
