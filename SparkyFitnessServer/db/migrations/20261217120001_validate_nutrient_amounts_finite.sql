-- Cleans the rows that break the checks 20261217120000_guard_nutrient_amounts_finite.sql
-- added as NOT VALID, then validates them. VALIDATE CONSTRAINT takes SHARE
-- UPDATE EXCLUSIVE and the cleanup only row locks, so reads and writes go on
-- while the tables are scanned. Until this file commits, an update of a row
-- that still holds a bad value is refused, which is why it runs right after.
--
-- A bad nutrient becomes NULL (unknown), a bad serving size becomes 1 (as in
-- 20260726000000_guard_serving_size_positive.sql, since NULL serving sizes are
-- read inconsistently), and a bad quantity becomes 0, so the row adds nothing
-- instead of an invented amount. Safe to run again.

DO $$
DECLARE
  nutrients CONSTANT text[] := ARRAY[
    'calories', 'protein', 'carbs', 'fat', 'saturated_fat',
    'polyunsaturated_fat', 'monounsaturated_fat', 'trans_fat', 'cholesterol',
    'sodium', 'potassium', 'dietary_fiber', 'sugars', 'vitamin_a', 'vitamin_c',
    'calcium', 'iron', 'caffeine_mg', 'water_ml', 'alcohol_g', 'added_sugars',
    'serving_size'
  ];
  target record;
  col text;
  finite text;
  checks text[];
  fixes text[];
  constraint_name text;
BEGIN
  FOR target IN
    SELECT * FROM (VALUES
      ('food_variants', nutrients),
      ('food_entries', nutrients || ARRAY['quantity', 'cooked_quantity']),
      ('meal_foods', nutrients || ARRAY['quantity'])
    ) AS t(tbl, cols)
  LOOP
    constraint_name := target.tbl || '_amounts_finite_nonnegative';
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = constraint_name
         AND conrelid = format('public.%I', target.tbl)::regclass
         AND NOT convalidated
    );
    checks := ARRAY[]::text[];
    fixes := ARRAY[]::text[];
    FOREACH col IN ARRAY target.cols LOOP
      finite := format('(%1$I >= 0 AND %1$I < ''Infinity'')', col);
      checks := checks || finite;
      -- NOT on a NULL column is NULL, so the ELSE branch keeps it.
      fixes := fixes || format(
        '%1$I = CASE WHEN NOT %2$s THEN %3$s ELSE %1$I END',
        col, finite,
        CASE col WHEN 'serving_size' THEN '1' WHEN 'quantity' THEN '0' ELSE 'NULL' END
      );
    END LOOP;
    EXECUTE format(
      'UPDATE public.%I SET %s WHERE NOT (%s)',
      target.tbl, array_to_string(fixes, ', '), array_to_string(checks, ' AND ')
    );
    EXECUTE format(
      'ALTER TABLE public.%I VALIDATE CONSTRAINT %I',
      target.tbl, constraint_name
    );
  END LOOP;
END $$;
