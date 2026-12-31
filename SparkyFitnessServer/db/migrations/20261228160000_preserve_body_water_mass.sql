-- An earlier percentage and the current daily weight need not have come
-- from the same reading. Leave old rows unknown rather than guessing.
ALTER TABLE public.check_in_measurements
    ADD COLUMN IF NOT EXISTS body_water_mass_kg NUMERIC;

COMMENT ON COLUMN public.check_in_measurements.body_water_mass_kg IS
    'Water mass in kg, as received or calculated once from the paired or same-day weight. NULL when unknown. Independent of later weight edits.';
