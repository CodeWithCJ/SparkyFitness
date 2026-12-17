-- Nutrients, serving sizes and quantities are never negative or infinite.
-- The server answers 400 for both (sanitizeNumeric in models/food.ts and
-- validateMealIngredients): parseFloat turns "1e999" into Infinity, and a
-- shared food or meal carrying Infinity or a negative value spreads into the
-- diaries and reports of everyone who logs it. These checks hold the same rule
-- for writers that do not go through those sanitizers (diary entries, syncs);
-- middleware/errorHandler.ts answers their violation with a 400 too.
--
-- Numeric NaN sorts above every number, Infinity included, so
-- `x >= 0 AND x < 'Infinity'` refuses -Infinity, negatives, Infinity and NaN,
-- while NULL (unknown) passes. abv_percent keeps its own 0-100 range check.
--
-- The runner holds every lock until this file commits. So all three tables
-- are cleaned first, under row locks only, and the checks are added last as
-- NOT VALID: their ACCESS EXCLUSIVE lock scans nothing and lasts only until
-- the commit. VALIDATE CONSTRAINT is left out because it would scan under that
-- lock; the cleanup already fixed the stored rows.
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
  add_constraints text[] := ARRAY[]::text[];
  add_constraint text;
BEGIN
  FOR target IN
    SELECT * FROM (VALUES
      ('food_variants', nutrients),
      ('food_entries', nutrients || ARRAY['quantity', 'cooked_quantity']),
      ('meal_foods', nutrients || ARRAY['quantity'])
    ) AS t(tbl, cols)
  LOOP
    constraint_name := target.tbl || '_amounts_finite_nonnegative';
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = constraint_name
         AND conrelid = format('public.%I', target.tbl)::regclass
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
    add_constraints := add_constraints || format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s) NOT VALID',
      target.tbl, constraint_name, array_to_string(checks, ' AND ')
    );
  END LOOP;

  FOREACH add_constraint IN ARRAY add_constraints LOOP
    EXECUTE add_constraint;
  END LOOP;
END $$;
