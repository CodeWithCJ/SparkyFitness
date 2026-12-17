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
-- The runner commits each file on its own, and every lock is held to the
-- commit. This file only adds the checks as NOT VALID: a short ACCESS
-- EXCLUSIVE lock with no table scan, after which no new bad value can be
-- written. 20261217120001_validate_nutrient_amounts_finite.sql then cleans the
-- existing rows and validates without blocking reads or writes. Safe to run
-- again.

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
  checks text[];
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
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = constraint_name
         AND conrelid = format('public.%I', target.tbl)::regclass
    );
    checks := ARRAY[]::text[];
    FOREACH col IN ARRAY target.cols LOOP
      checks := checks || format('(%1$I >= 0 AND %1$I < ''Infinity'')', col);
    END LOOP;
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s) NOT VALID',
      target.tbl, constraint_name, array_to_string(checks, ' AND ')
    );
  END LOOP;
END $$;
