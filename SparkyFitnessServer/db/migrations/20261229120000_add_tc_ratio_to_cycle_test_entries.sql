-- T/C ratio of an ovulation test strip (#2176). Record only.
ALTER TABLE public.cycle_test_entries
    ADD COLUMN IF NOT EXISTS tc_ratio NUMERIC(4,2);
