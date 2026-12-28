-- Preserve one finalized Recovery V4 result per owner and local wake date.
CREATE TABLE IF NOT EXISTS public.recovery_v4_morning_snapshots (
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    wake_date date NOT NULL,
    snapshot jsonb NOT NULL,
    finalized_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, wake_date),
    CONSTRAINT recovery_v4_morning_snapshot_valid CHECK (
        (
            CASE
                WHEN jsonb_typeof(snapshot -> 'score') = 'number' THEN
                    jsonb_typeof(snapshot) = 'object'
                    AND snapshot ->> 'date' = to_char(wake_date, 'YYYY-MM-DD')
                    AND snapshot ->> 'status' = 'ok'
                    AND (snapshot ->> 'score')::numeric BETWEEN 0 AND 100
                    AND NOT (snapshot ? 'appleHealthNight')
                ELSE false
            END
        ) IS TRUE
    )
);

ALTER TABLE public.recovery_v4_morning_snapshots
    ADD COLUMN IF NOT EXISTS sleep_entry_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
    ADD COLUMN IF NOT EXISTS sleep_start timestamptz,
    ADD COLUMN IF NOT EXISTS sleep_end timestamptz;

-- Only an explicit diary deletion invalidates a saved reading. Some
-- integrations replace sleep rows during a normal sync. The trigger runs
-- after a permitted delete, so a delegate can neither read snapshots nor
-- target an unrelated snapshot. Imports can select a different period
-- on the same day, so only recorded input IDs establish a dependency.
CREATE OR REPLACE FUNCTION public.delete_morning_for_removed_sleep_entry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    IF TG_RELID <> 'public.sleep_entries'::regclass
       OR TG_OP <> 'DELETE'
       OR current_setting('sparky.explicit_sleep_deletion', true) IS DISTINCT FROM 'on' THEN
        RETURN OLD;
    END IF;
    DELETE FROM public.recovery_v4_morning_snapshots AS morning
    WHERE morning.user_id = OLD.user_id
      AND OLD.id = ANY(morning.sleep_entry_ids);
    RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_morning_for_removed_sleep_entry() FROM PUBLIC;

DROP TRIGGER IF EXISTS delete_morning_for_removed_sleep_entry ON public.sleep_entries;
CREATE TRIGGER delete_morning_for_removed_sleep_entry
AFTER DELETE ON public.sleep_entries
FOR EACH ROW
WHEN (current_setting('sparky.explicit_sleep_deletion', true) = 'on')
EXECUTE FUNCTION public.delete_morning_for_removed_sleep_entry();
