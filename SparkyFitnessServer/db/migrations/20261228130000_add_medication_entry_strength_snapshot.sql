-- The strength of one unit (10 mg per tablet) at the time a dose was logged, beside the
-- amount taken. Without it a move from 10 mg to 20 mg tablets left no trace in the log.
-- Doses logged before this keep NULL: their strength then is not known.
ALTER TABLE public.medication_entries
  ADD COLUMN IF NOT EXISTS strength_value_snapshot numeric,
  ADD COLUMN IF NOT EXISTS strength_unit_snapshot character varying(20);

COMMENT ON COLUMN public.medication_entries.strength_value_snapshot IS 'Strength of one unit when the dose was logged, copied by the server from the medication. NULL when not known.';
COMMENT ON COLUMN public.medication_entries.strength_unit_snapshot IS 'Unit of strength_value_snapshot, such as mg.';

-- When a medication's strength last changed. A dose imported for an earlier day is stamped
-- with the strength only if nothing changed since; "updated_at" moves with every metadata
-- write, so it cannot say that. Existing medications start at their creation date.
ALTER TABLE public.medications
  ADD COLUMN IF NOT EXISTS strength_changed_at timestamp with time zone;

UPDATE public.medications SET strength_changed_at = created_at WHERE strength_changed_at IS NULL;

ALTER TABLE public.medications
  ALTER COLUMN strength_changed_at SET DEFAULT now(),
  ALTER COLUMN strength_changed_at SET NOT NULL;

COMMENT ON COLUMN public.medications.strength_changed_at IS 'When strength_value or strength_unit last changed, set by a trigger.';

CREATE OR REPLACE FUNCTION public.set_medication_strength_changed_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.strength_value IS DISTINCT FROM OLD.strength_value
     OR NEW.strength_unit IS DISTINCT FROM OLD.strength_unit THEN
    NEW.strength_changed_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_medication_strength_changed_at_trigger ON public.medications;
CREATE TRIGGER set_medication_strength_changed_at_trigger
BEFORE UPDATE ON public.medications
FOR EACH ROW EXECUTE FUNCTION public.set_medication_strength_changed_at();
