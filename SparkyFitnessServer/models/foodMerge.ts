import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';

// Name/brand key for duplicate detection: lower case, letters and digits only,
// so "Greek Yogurt", "greek-yogurt" and "Greek  Yogurt." group together.
const keySql = (column: string) =>
  `regexp_replace(lower(COALESCE(${column}, '')), '[^[:alnum:]]+', '', 'g')`;

export interface DuplicateFoodRow {
  id: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  group_key: string;
  times_used: number;
  last_used: string | null;
  serving_size: number | null;
  serving_unit: string | null;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
}

/**
 * The profile's own (non-public) foods that share a name and brand once case,
 * spaces and punctuation are ignored. Each row carries all-time diary usage
 * and the default serving's nutrition so a keeper can be picked. With a name
 * filter, a group is listed when any of its foods matches. At most `maxRows`
 * foods, in whole groups.
 */
async function findDuplicateFoods(
  userId: string,
  nameFilter?: string | null,
  maxRows = 200
): Promise<{ rows: DuplicateFoodRow[]; truncated: boolean }> {
  const client = await getClient(userId);
  try {
    // One row past the limit tells whether the list was cut.
    const params: unknown[] = [userId, maxRows + 1];
    let filterSql = '';
    const filter = nameFilter?.trim();
    if (filter) {
      params.push(filter);
      // Compare keys, so the filter ignores case, spaces and punctuation as
      // the grouping does ("greek yogurt" finds "Greek-Yogurt"). A group
      // shows when any of its foods matches, by name or by brand and name.
      // A filter of only punctuation matches nothing, not every group.
      const filterKey = keySql(`$${params.length}::text`);
      filterSql = `AND EXISTS (
        SELECT 1 FROM own m
        WHERE m.name_key = own.name_key AND m.brand_key = own.brand_key
          AND ${filterKey} <> ''
          AND (strpos(m.name_key, ${filterKey}) > 0
               OR strpos(m.brand_key || m.name_key, ${filterKey}) > 0)
      )`;
    }
    const result = await client.query(
      `WITH own AS (
         SELECT f.id, f.name, f.brand, f.barcode, f.created_at,
                ${keySql('f.name')} AS name_key,
                ${keySql('f.brand')} AS brand_key
         FROM foods f
         WHERE f.user_id = $1
           AND f.shared_with_public = FALSE
           AND f.is_quick_food = FALSE
       ),
       dup AS (
         SELECT name_key, brand_key
         FROM own
         WHERE name_key <> ''
           ${filterSql}
         GROUP BY name_key, brand_key
         HAVING COUNT(*) > 1
       )
       SELECT o.id, o.name, o.brand, o.barcode,
              o.name_key || '|' || o.brand_key AS group_key,
              COALESCE(u.times_used, 0) AS times_used,
              u.last_used,
              fv.serving_size, fv.serving_unit, fv.calories,
              fv.protein, fv.carbs, fv.fat
       FROM own o
       JOIN dup d ON d.name_key = o.name_key AND d.brand_key = o.brand_key
       LEFT JOIN (
         SELECT fe.food_id, COUNT(*)::int AS times_used,
                MAX(fe.entry_date) AS last_used
         FROM food_entries fe
         WHERE fe.user_id = $1 AND fe.food_id IS NOT NULL
         GROUP BY fe.food_id
       ) u ON u.food_id = o.id
       LEFT JOIN LATERAL (
         SELECT v.serving_size, v.serving_unit, v.calories,
                v.protein, v.carbs, v.fat
         FROM food_variants v
         WHERE v.food_id = o.id AND v.is_default = TRUE
         ORDER BY v.updated_at DESC, v.id
         LIMIT 1
       ) fv ON TRUE
       ORDER BY o.name_key, o.brand_key, times_used DESC,
                u.last_used DESC NULLS LAST, o.created_at, o.id
       LIMIT $2`,
      params
    );
    const rows: DuplicateFoodRow[] = result.rows;
    if (rows.length <= maxRows) return { rows, truncated: false };
    // Cut: drop the last group, which may be incomplete.
    // A single group larger than the limit is shown cut rather than not at all.
    const lastKey = rows[maxRows].group_key;
    const whole = rows.slice(0, maxRows).filter((r) => r.group_key !== lastKey);
    return {
      rows: whole.length > 0 ? whole : rows.slice(0, maxRows),
      truncated: true,
    };
  } finally {
    client.release();
  }
}

export interface MergeFoodsResult {
  keep_food_id: string;
  removed_food_ids: string[];
  moved_variants: number;
  moved_diary_entries: number;
  moved_meal_items: number;
  moved_meal_plan_items: number;
  moved_meal_plan_template_items: number;
  moved_favorites: number;
  moved_recipe_mappings: number;
  moved_water_containers: number;
  moved_action_tags: number;
  barcode_copied: boolean;
}

interface MergeFoodRow {
  id: string;
  user_id: string | null;
  shared_with_public: boolean;
  is_quick_food: boolean;
  barcode: string | null;
}

export class MergeFoodsError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION' | 'BUSY',
    message: string
  ) {
    super(message);
    this.name = 'MergeFoodsError';
  }
}

/**
 * Folds duplicate foods into one, in one transaction. The removed foods'
 * variants move to the kept food (never as its default, and with their ids,
 * so every variant_id reference stays valid), every reference to a removed
 * food is repointed to the kept one, and the removed foods are deleted.
 *
 * Only the profile's own, non-public foods can be merged, and only while no
 * other account uses the removed ones (a family member may have logged,
 * planned or saved one in their own account, or put it on an action tag).
 * Changing their rows is not this user's to do, and deleting the food would
 * cascade into them, so the merge is refused. Everything runs on the user's
 * own connection, under row-level security; the check for other accounts is
 * the SECURITY DEFINER function foods_used_by_other_accounts. Diary entries keep their stored name and nutrition, so no day's
 * totals change.
 */
async function mergeFoods(
  userId: string,
  keepFoodId: string,
  removeFoodIds: string[]
): Promise<MergeFoodsResult> {
  // Postgres returns ids in lower case; an upper-case UUID is still valid.
  keepFoodId = keepFoodId.toLowerCase();
  const removeIds = [
    ...new Set(removeFoodIds.map((id) => id.toLowerCase())),
  ].filter((id) => id !== keepFoodId);
  if (removeIds.length === 0) {
    throw new MergeFoodsError(
      'VALIDATION',
      'remove_food_ids must name at least one food other than keep_food_id.'
    );
  }
  const allIds = [keepFoodId, ...removeIds];
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // Fail fast instead of queueing behind a long diary or plan write.
    await client.query("SET LOCAL lock_timeout = '5s'");
    // Only this profile's foods are read, so another account's food looks
    // the same as a missing one and its existence is not revealed.
    const foods = await client.query(
      `SELECT id, user_id, shared_with_public, is_quick_food, barcode
       FROM foods WHERE id = ANY($1::uuid[]) AND user_id = $2
       ORDER BY id
       FOR UPDATE`,
      [allIds, userId]
    );
    const byId = new Map<string, MergeFoodRow>(
      foods.rows.map((row: MergeFoodRow) => [row.id, row])
    );
    const missing = allIds.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw new MergeFoodsError(
        'NOT_FOUND',
        `Not found among your own foods: ${missing.join(', ')}. If merge_foods already ran with these ids, the merge is done.`
      );
    }
    const shared = allIds.filter((id) => byId.get(id)!.shared_with_public);
    if (shared.length > 0) {
      throw new MergeFoodsError(
        'FORBIDDEN',
        `Foods shared publicly cannot be merged: ${shared.join(', ')}`
      );
    }
    const keep = byId.get(keepFoodId)!;
    if (keep.is_quick_food) {
      throw new MergeFoodsError(
        'VALIDATION',
        'keep_food_id is a Quick Add food, which is hidden from the food list. Keep a saved food instead.'
      );
    }

    // Row-level security hides other accounts' rows; this function sees them
    // but only answers for the profile's own foods. The FOR UPDATE above
    // holds the foods, so no new foreign key reference to them can be added
    // before the delete (an action tag stores the id in JSON, without one).
    const usedElsewhere: string[] = (
      await client.query(
        'SELECT food_id FROM foods_used_by_other_accounts($1::uuid[]) AS food_id',
        [removeIds]
      )
    ).rows.map((row: { food_id: string }) => row.food_id);
    if (usedElsewhere.length > 0) {
      const one = usedElsewhere.length === 1;
      throw new MergeFoodsError(
        'FORBIDDEN',
        `Another account uses ${usedElsewhere.join(', ')}: a family member logged, planned or saved ${one ? 'it' : 'them'} in their own account, or put ${one ? 'it' : 'them'} on an action tag. Merging would change their data, so nothing was merged. Merge the other foods and leave ${one ? 'this one' : 'these'} as ${one ? 'it is' : 'they are'}.`
      );
    }

    const params = [keepFoodId, removeIds];
    const repoint = async (sql: string) =>
      (await client.query(sql, params)).rowCount ?? 0;

    // A kept food without a default serving takes one of the moved ones, so
    // search and logging still find its nutrition: a removed food's default,
    // most recently updated first. Picked before the move, because the
    // update trigger sets updated_at on every moved row.
    const keepHasDefault =
      (
        await client.query(
          'SELECT 1 FROM food_variants WHERE food_id = $1 AND is_default = TRUE LIMIT 1',
          [keepFoodId]
        )
      ).rowCount! > 0;
    const promoteId: string | undefined = keepHasDefault
      ? undefined
      : (
          await client.query(
            `SELECT id FROM food_variants WHERE food_id = ANY($1::uuid[])
             ORDER BY is_default DESC, updated_at DESC, id LIMIT 1
             FOR UPDATE`,
            [removeIds]
          )
        ).rows[0]?.id;
    // A diary entry, meal item, template item or water container without a
    // serving uses its food's default one. Pin it to the removed food's
    // serving first, so it does not switch to the kept food's default once it
    // is repointed. (A food row in meal_plans must name a serving, by a check
    // constraint, and recipe_food_mappings.variant_id is NOT NULL.)
    for (const [table, foodCol, variantCol] of [
      ['food_entries', 'food_id', 'variant_id'],
      ['meal_foods', 'food_id', 'variant_id'],
      ['meal_plan_template_assignments', 'food_id', 'variant_id'],
      ['user_water_containers', 'linked_food_id', 'linked_variant_id'],
    ]) {
      await client.query(
        `UPDATE ${table} r SET ${variantCol} = (
           SELECT v.id FROM food_variants v WHERE v.food_id = r.${foodCol}
           ORDER BY v.is_default DESC, v.updated_at DESC, v.id LIMIT 1
         )
         WHERE r.${foodCol} = ANY($1::uuid[]) AND r.${variantCol} IS NULL`,
        [removeIds]
      );
    }
    const movedVariants = await repoint(
      `UPDATE food_variants
       SET food_id = $1, is_default = FALSE, updated_at = now()
       WHERE food_id = ANY($2::uuid[])`
    );
    if (promoteId) {
      await client.query(
        'UPDATE food_variants SET is_default = TRUE, updated_at = now() WHERE id = $1',
        [promoteId]
      );
    }
    const movedEntries = await repoint(
      'UPDATE food_entries SET food_id = $1 WHERE food_id = ANY($2::uuid[])'
    );
    const movedMealItems = await repoint(
      'UPDATE meal_foods SET food_id = $1 WHERE food_id = ANY($2::uuid[])'
    );
    const movedPlanItems = await repoint(
      'UPDATE meal_plans SET food_id = $1 WHERE food_id = ANY($2::uuid[])'
    );
    const movedTemplateItems = await repoint(
      `UPDATE meal_plan_template_assignments SET food_id = $1
       WHERE food_id = ANY($2::uuid[])`
    );
    const movedRecipeMappings = await repoint(
      `UPDATE recipe_food_mappings SET food_id = $1, updated_at = now()
       WHERE food_id = ANY($2::uuid[])`
    );
    // A shopping list line only remembers its food; keep it pointing at the
    // food that stays.
    await repoint(
      `UPDATE shopping_list_items SET food_id = $1
       WHERE food_id = ANY($2::uuid[])`
    );
    const movedContainers = await repoint(
      `UPDATE user_water_containers SET linked_food_id = $1
       WHERE linked_food_id = ANY($2::uuid[])`
    );
    // A food action tag names the food and one of its servings; the
    // serving moved with its id, so only the food id changes. Only this
    // profile's tags are visible here, and other accounts' tags were
    // refused above.
    const movedActionTags = await repoint(
      `UPDATE action_tags
       SET action = jsonb_set(action, '{food_id}', to_jsonb($1::text)),
           updated_at = now()
       WHERE action->>'type' = 'food'
         AND lower(action->>'food_id') = ANY($2::text[])`
    );
    // A favorite moves unless the kept food is a favorite already; the
    // removed foods' own rows go with them (ON DELETE CASCADE).
    const movedFavorites = await repoint(
      `INSERT INTO food_favorites (user_id, food_id)
       SELECT DISTINCT ff.user_id, $1::uuid
       FROM food_favorites ff
       WHERE ff.food_id = ANY($2::uuid[])
       ON CONFLICT ON CONSTRAINT food_favorites_unique_food DO NOTHING`
    );

    // Keep a barcode so the next scan finds the kept food instead of
    // creating the duplicate again.
    let barcodeCopied = false;
    if (!keep.barcode) {
      const barcode = removeIds
        .map((id) => byId.get(id)!.barcode)
        .find((b) => !!b);
      if (barcode) {
        await client.query(
          'UPDATE foods SET barcode = $2, updated_at = now() WHERE id = $1',
          [keepFoodId, barcode]
        );
        barcodeCopied = true;
      }
    }

    await client.query('DELETE FROM foods WHERE id = ANY($1::uuid[])', [
      removeIds,
    ]);
    await client.query('COMMIT');
    log(
      'info',
      `Merged foods ${removeIds.join(', ')} into ${keepFoodId} for user ${userId}`
    );
    return {
      keep_food_id: keepFoodId,
      removed_food_ids: removeIds,
      moved_variants: movedVariants,
      moved_diary_entries: movedEntries,
      moved_meal_items: movedMealItems,
      moved_meal_plan_items: movedPlanItems,
      moved_meal_plan_template_items: movedTemplateItems,
      moved_favorites: movedFavorites,
      moved_recipe_mappings: movedRecipeMappings,
      moved_water_containers: movedContainers,
      moved_action_tags: movedActionTags,
      barcode_copied: barcodeCopied,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    // lock_not_available (from lock_timeout) or a deadlock: another write
    // held one of the rows. The transaction rolled back, so retrying is safe.
    const code = (error as { code?: unknown } | null)?.code;
    if (code === '55P03' || code === '40P01') {
      throw new MergeFoodsError(
        'BUSY',
        'These foods are being changed by another request right now. Nothing was merged; try again in a moment.'
      );
    }
    throw error;
  } finally {
    client.release();
  }
}

export { findDuplicateFoods, mergeFoods };
export default { findDuplicateFoods, mergeFoods };
