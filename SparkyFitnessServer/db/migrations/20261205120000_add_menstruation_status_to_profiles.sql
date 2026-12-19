-- Optional menstruation status for women (#3431). Read only by the D-A-CH and
-- EFSA nutrient options for the iron target; NULL means not set (age is used).
ALTER TABLE public.profiles
ADD COLUMN IF NOT EXISTS menstruation_status TEXT;

ALTER TABLE public.profiles
DROP CONSTRAINT IF EXISTS profiles_menstruation_status_check;

ALTER TABLE public.profiles
ADD CONSTRAINT profiles_menstruation_status_check
CHECK (
  menstruation_status IS NULL
  OR menstruation_status IN ('menstruating', 'not_menstruating', 'postmenopausal')
);
