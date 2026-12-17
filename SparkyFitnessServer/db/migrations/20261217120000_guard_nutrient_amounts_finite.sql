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
-- The runner holds every lock until this file commits. The three checked
-- tables are first locked in SHARE ROW EXCLUSIVE mode, which keeps reads going
-- but makes other writers wait, so no bad row can land between the cleanup and
-- the checks. Then they are cleaned, and the checks are added last as
-- NOT VALID: their ACCESS EXCLUSIVE lock scans nothing and lasts only until
-- the commit. VALIDATE CONSTRAINT is left out because it would scan under that
-- lock; the cleanup already fixed the stored rows.
--
-- A bad nutrient becomes NULL (unknown), a bad serving size becomes 1 (as in
-- 20260726000000_guard_serving_size_positive.sql, since NULL serving sizes are
-- read inconsistently), and a bad quantity becomes 0, so the row adds nothing
-- instead of an invented amount. Safe to run again.
--
-- custom_nutrients maps get no CHECK (that would need a subquery); the server
-- refuses bad amounts there (assertCustomNutrientAmounts in
-- utils/foodUtils.ts), and every key the server would now refuse is dropped
-- here, or copying and logging such a row would answer 400. Clients read the
-- map with parseFloat, so "1e999" is Infinity, "-5 mg" is -5, and a JSON
-- number past the double range is Infinity too.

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
  custom_table text;
  bad_amount CONSTANT text := $sql$
    CASE jsonb_typeof(e.value)
      WHEN 'number' THEN
        e.value::numeric < 0 OR abs(e.value::numeric) > 1.7976931348623157e308
      WHEN 'string' THEN COALESCE((
        SELECT m[2] IS NOT NULL OR m[3] IS NOT NULL
            OR (n.sig <> '' AND (
                  m[1] = '-'
               OR CASE
                    WHEN length(n.exp_digits) > 18 THEN NOT n.exp_negative
                    ELSE k.position > 309 OR (k.position = 309
                      AND ('0.' || left(n.sig, 25))::numeric > 0.17976931348623157)
                  END))
          FROM regexp_match(
                 regexp_replace(e.value #>> '{}', '^["'']|["'']$', '', 'g'),
                 '^\s*([+-]?)(?:(Infinity)|(NaN)|(?:(\d+)\.?(\d*)|\.(\d+))(?:[eE]([+-]?\d+))?)'
               ) AS m
          CROSS JOIN LATERAL (
            SELECT COALESCE(m[4], '') AS int_part,
                   ltrim(COALESCE(m[4], '') || COALESCE(m[5], m[6], ''), '0') AS sig,
                   length(COALESCE(m[4], '') || COALESCE(m[5], m[6], '')) AS digit_count,
                   ltrim(ltrim(COALESCE(m[7], ''), '+-'), '0') AS exp_digits,
                   COALESCE(m[7], '') LIKE '-%' AS exp_negative
          ) n
          -- The value is 0.<sig> x 10^position; only short texts are cast.
          CROSS JOIN LATERAL (
            SELECT length(n.int_part) - (n.digit_count - length(n.sig))
                   + CASE WHEN length(n.exp_digits) > 18 THEN 0
                          ELSE COALESCE(NULLIF(n.exp_digits, ''), '0')::bigint
                               * CASE WHEN n.exp_negative THEN -1 ELSE 1 END
                     END AS position
          ) k
      ), false)
      ELSE false
    END
  $sql$;
BEGIN
  LOCK TABLE public.food_variants, public.food_entries, public.meal_foods
    IN SHARE ROW EXCLUSIVE MODE;

  FOR custom_table IN
    SELECT table_name FROM information_schema.columns
     WHERE table_schema = 'public'
       AND column_name = 'custom_nutrients'
       AND data_type = 'jsonb'
  LOOP
    EXECUTE format(
      $sql$
        UPDATE public.%1$I t
           SET custom_nutrients = (
             SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
               FROM jsonb_each(t.custom_nutrients) e
              WHERE NOT (%2$s)
           )
         WHERE CASE WHEN jsonb_typeof(t.custom_nutrients) = 'object'
                 THEN EXISTS (
                   SELECT 1 FROM jsonb_each(t.custom_nutrients) e WHERE %2$s
                 )
               END
      $sql$,
      custom_table, bad_amount
    );
  END LOOP;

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
