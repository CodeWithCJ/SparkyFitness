-- Per-interval step counts (per minute from the phone, 15-minute blocks from
-- Garmin) in the existing RLS-protected sample table, so Strain can credit
-- brisk walking outside workouts.
ALTER TABLE health_metric_samples
    DROP CONSTRAINT IF EXISTS chk_health_metric_samples_metric;
ALTER TABLE health_metric_samples
    ADD CONSTRAINT chk_health_metric_samples_metric CHECK (metric IN (
        'heart_rate', 'hrv', 'respiration', 'spo2', 'stress', 'body_battery',
        'skin_temperature', 'blood_glucose', 'steps'
    ));
