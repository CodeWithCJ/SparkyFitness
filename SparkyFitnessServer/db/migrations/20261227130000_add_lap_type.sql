-- What each lap was for (warm-up, active, recovery, rest, cool-down), as a
-- structured workout labels it on the watch. Without it a run's pace can only
-- be read over the whole activity, walking included. NULL means the source did
-- not say.

ALTER TABLE exercise_entry_laps
  ADD COLUMN IF NOT EXISTS lap_type TEXT;

ALTER TABLE exercise_entry_laps
  DROP CONSTRAINT IF EXISTS chk_exercise_entry_laps_lap_type;
ALTER TABLE exercise_entry_laps
  ADD CONSTRAINT chk_exercise_entry_laps_lap_type
  CHECK (lap_type IN ('warmup', 'active', 'recovery', 'rest', 'cooldown'));

-- Garmin runs already synced: the kind is in the stored activity payload.
WITH garmin_laps AS (
  SELECT d.exercise_entry_id,
         lap ->> 'lapIndex' AS lap_index,
         CASE upper(regexp_replace(lap ->> 'intensityType', '[\s_-]', '', 'g'))
           WHEN 'WARMUP' THEN 'warmup'
           WHEN 'ACTIVE' THEN 'active'
           WHEN 'INTERVAL' THEN 'active'
           WHEN 'RECOVERY' THEN 'recovery'
           WHEN 'REST' THEN 'rest'
           WHEN 'COOLDOWN' THEN 'cooldown'
         END AS lap_type
  FROM exercise_entry_activity_details d
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(d.detail_data -> 'splits' -> 'lapDTOs') = 'array'
         THEN d.detail_data -> 'splits' -> 'lapDTOs'
         ELSE '[]'::jsonb END
  ) AS lap
  WHERE d.provider_name = 'garmin'
    AND d.detail_type = 'full_activity_data'
    AND d.exercise_entry_id IS NOT NULL
)
UPDATE exercise_entry_laps l
SET lap_type = g.lap_type
FROM garmin_laps g
WHERE l.exercise_entry_id = g.exercise_entry_id
  AND l.lap_index::text = g.lap_index
  AND l.lap_type IS NULL
  AND g.lap_type IS NOT NULL;
