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
