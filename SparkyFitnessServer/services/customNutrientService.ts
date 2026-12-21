import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import nutrientGoalPreferenceRepository from '../models/nutrientGoalPreferenceRepository.js';
import nutrientDisplayPreferenceRepository from '../models/nutrientDisplayPreferenceRepository.js';
import { v4 as uuidv4 } from 'uuid';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  todayInZone,
  getMicronutrientById,
  normalizeNutrientName,
  SUPPLEMENT_NUTRIENT_VIEW_GROUPS,
} from '@workspace/shared';
import type { CustomNutrientDef } from '../utils/foodUtils.js';

interface CreateCustomNutrientPayload {
  name: string;
  unit: string;
  aliases?: string[];
  /**
   * Seeds the nutrient's daily target on the user's goals/presets. Catalog-seeded
   * nutrients pass their FDA Daily Value so %DV is meaningful immediately; a
   * free-text nutrient has no published target and defaults to 0.
   */
  defaultTarget?: number | null;
  /**
   * Which display view groups the nutrient becomes visible in. Omitted = the settings
   * page's default (food_database + goal + reports). Supplement nutrients pass
   * SUPPLEMENT_NUTRIENT_VIEW_GROUPS to stay off the food surfaces.
   */
  viewGroups?: string[];
}

interface UpdateCustomNutrientPayload {
  name?: string;
  unit?: string;
  aliases?: string[];
}

// Coerce arbitrary input into a clean string[] of aliases: drop non-strings,
// trim, and remove blanks/duplicates. Returns [] for any non-array input.
function sanitizeAliases(aliases: unknown): string[] {
  if (!Array.isArray(aliases)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const alias of aliases) {
    if (typeof alias !== 'string') continue;
    const trimmed = alias.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

class CustomNutrientService {
  /**
   * Creates a new custom nutrient for a user.
   * @param {string} userId - The ID of the user creating the custom nutrient.
   * @param {object} nutrientData - The data for the custom nutrient (name, default_unit, data_type).
   * @returns {object} The newly created custom nutrient.
   */

  static async createCustomNutrient(
    userId: string,
    {
      name,
      unit,
      aliases,
      defaultTarget,
      viewGroups,
    }: CreateCustomNutrientPayload
  ) {
    const client = await getClient(userId);
    try {
      const id = uuidv4();
      const result = await client.query(
        // ON CONFLICT keeps this idempotent under concurrency. Catalog provisioning
        // does a read-before-create, so two simultaneous requests for the same nutrient
        // can both see nothing and race to insert; without this the unique
        // (user_id, name) constraint fails one of them instead of returning the row
        // that now exists. The no-op DO UPDATE is what makes RETURNING yield it.
        //
        // `xmax = 0` distinguishes a real insert from a conflict. It matters: the setup
        // below seeds display views and goal targets, and re-running it for a nutrient
        // the user already has would overwrite a target they had tuned and un-hide it
        // from views they had deliberately hidden it from. The racing writers both
        // supply identical values, so the loser simply skips the setup the winner did.
        `INSERT INTO user_custom_nutrients (id, user_id, name, unit, aliases)
                     VALUES ($1, $2, $3, $4, $5::jsonb)
                     ON CONFLICT (user_id, name)
                     DO UPDATE SET name = EXCLUDED.name
                     RETURNING *, (xmax = 0) AS inserted`,
        [id, userId, name, unit, JSON.stringify(sanitizeAliases(aliases))]
      );
      const wasInserted = result.rows[0]?.inserted === true;
      if (!wasInserted) {
        log(
          'info',
          `Custom nutrient already existed: ${name} for user ${userId}; skipping view and goal setup`
        );
        const { inserted: _inserted, ...row } = result.rows[0];
        return row;
      }
      log('info', `Custom nutrient created: ${name} for user ${userId}`);
      // Automatically add to specific views (Food Database, Goal, Reports)
      try {
        const prefServicePath = './nutrientDisplayPreferenceService.js';
        const { default: nutrientDisplayPreferenceService } = await import(
          prefServicePath
        );
        // `viewGroups` lets the caller narrow where the nutrient becomes visible. The
        // supplement picker passes the report/goal groups only: a nutrient added to a
        // multivitamin should surface where its contribution and %DV are meaningful, not
        // as another always-0.0 column on every food search row.
        await nutrientDisplayPreferenceService.addNutrientToSpecificViews(
          userId,
          name,
          viewGroups
        );
        // Also add to goal_presets and future user_goals so they show up in goal
        // editing and progress tracking. Catalog-seeded nutrients start at their
        // Daily Value; free-text ones start at 0 for the user to fill in.
        const target =
          typeof defaultTarget === 'number' && Number.isFinite(defaultTarget)
            ? defaultTarget
            : 0;
        await client.query(
          `UPDATE goal_presets
           SET custom_nutrients = jsonb_set(custom_nutrients, ARRAY[$1], to_jsonb($2::numeric))
           WHERE user_id = $3`,
          [name, target, userId]
        );
        const tz = await loadUserTimezone(userId);
        const today = todayInZone(tz);
        await client.query(
          `UPDATE user_goals
           SET custom_nutrients = jsonb_set(custom_nutrients, ARRAY[$1], to_jsonb($2::numeric))
           WHERE user_id = $3 AND (goal_date >= $4 OR goal_date IS NULL)`,
          [name, target, userId, today]
        );
      } catch (autoAddError) {
        log(
          'error',
          `Failed to automatically add custom nutrient ${name} to views or goals: ${autoAddError instanceof Error ? autoAddError.message : String(autoAddError)}`
        );
        // We don't want to fail the whole creation if preference/goal update fails
      }
      // Strip the synthetic discriminator so callers see a plain nutrient row.
      const { inserted: _created, ...created } = result.rows[0];
      return created;
    } finally {
      client.release();
    }
  }
  /**
   * Retrieves all custom nutrients for a given user.
   * @param {string} userId - The ID of the user.
   * @returns {Array<object>} An array of custom nutrient objects.
   */
  static async getCustomNutrients(userId: string) {
    const client = await getClient(userId);
    try {
      const result = await client.query(
        `SELECT * FROM user_custom_nutrients
                     WHERE user_id = $1`,
        [userId]
      );
      log(
        'debug',
        `CustomNutrientService.getCustomNutrients: Fetched ${result.rows.length} custom nutrients for user ${userId}`
      );
      return result.rows;
    } finally {
      client.release();
    }
  }
  /**
   * The user's custom-nutrient definitions, shaped for provider matching.
   * Pass `client` inside an existing transaction to read under its locks
   * (bulk source sync locks these rows FOR SHARE before the food rows).
   */
  static async getCustomNutrientDefinitions(
    userId: string,
    client?: PoolClient
  ): Promise<CustomNutrientDef[]> {
    const executor = client ?? (await getClient(userId));
    try {
      const result = await executor.query(
        `SELECT name, unit, aliases
           FROM user_custom_nutrients
          WHERE user_id = $1`,
        [userId]
      );
      return (result.rows as Array<Record<string, unknown>>).flatMap((row) => {
        if (typeof row.name !== 'string' || !row.name) return [];
        return [
          {
            name: row.name,
            unit: typeof row.unit === 'string' ? row.unit : null,
            aliases: Array.isArray(row.aliases)
              ? row.aliases.filter(
                  (alias): alias is string => typeof alias === 'string'
                )
              : null,
          },
        ];
      });
    } finally {
      if (!client) executor.release();
    }
  }
  /**
   * Find-or-create the user's custom nutrients for a set of canonical catalog ids.
   *
   * Used by the supplement nutrient picker: picking "Vitamin D" must materialize a
   * `user_custom_nutrients` row with the catalog's canonical name, unit, aliases and
   * Daily Value, so that (a) %DV works immediately and (b) the provider-import
   * matcher can later map label/provider spellings onto it.
   *
   * Idempotent. A catalog entry is skipped when:
   *  - it is already a first-class `food_variants` column (`fixedField`) — creating a
   *    custom "Vitamin C" alongside the built-in one would double-count it; or
   *  - the user already has a nutrient whose name OR alias matches it (normalized),
   *    so we never create a second "Magnesium".
   *
   * @returns `resolved` (each catalog id mapped to the nutrient key the caller should
   *   store — a fixed field name, or the custom nutrient's actual name, which may be a
   *   pre-existing spelling such as "Vit D"), plus what was created and the full list.
   */
  static async ensureCatalogNutrients(userId: string, catalogIds: string[]) {
    const existing = await this.getCustomNutrients(userId);
    // Normalized index of everything the user already has, by name AND alias, mapped
    // back to that nutrient's actual name — so a catalog pick collapses onto the
    // existing row (and reports its real name) instead of duplicating it. First match
    // wins on alias collisions, matching the provider-import matcher's behaviour.
    const claimed = new Map<string, string>();
    for (const row of existing) {
      claimed.set(normalizeNutrientName(row.name), row.name);
      if (Array.isArray(row.aliases)) {
        for (const alias of row.aliases) {
          if (typeof alias !== 'string') continue;
          const key = normalizeNutrientName(alias);
          if (!claimed.has(key)) claimed.set(key, row.name);
        }
      }
    }

    const created = [];
    const resolved: {
      catalogId: string;
      name: string;
      fixedField?: string;
    }[] = [];

    for (const catalogId of catalogIds) {
      const entry = getMicronutrientById(catalogId);
      if (!entry) {
        log(
          'warn',
          `Unknown micronutrient catalog id "${catalogId}" requested`,
          { userId }
        );
        continue;
      }
      // Already a first-class nutrient column — the caller stores it there, and we
      // must not shadow it with a custom nutrient of the same name.
      if (entry.fixedField) {
        resolved.push({
          catalogId,
          name: entry.displayName,
          fixedField: entry.fixedField,
        });
        continue;
      }

      const keys = [entry.displayName, ...entry.aliases].map(
        normalizeNutrientName
      );
      const existingName = keys
        .map((key) => claimed.get(key))
        .find((name) => name !== undefined);
      if (existingName !== undefined) {
        resolved.push({ catalogId, name: existingName });
        continue;
      }

      const row = await this.createCustomNutrient(userId, {
        name: entry.displayName,
        unit: entry.unit,
        aliases: entry.aliases,
        defaultTarget: entry.rdi,
        viewGroups: SUPPLEMENT_NUTRIENT_VIEW_GROUPS,
      });
      created.push(row);
      for (const key of keys) {
        if (!claimed.has(key)) claimed.set(key, entry.displayName);
      }
      resolved.push({ catalogId, name: entry.displayName });
    }

    // createCustomNutrient returns the full inserted row, so the post-seed list is just
    // the old rows plus the new ones — no need to re-SELECT.
    return {
      created,
      resolved,
      nutrients: created.length > 0 ? [...existing, ...created] : existing,
    };
  }
  /**
   * Retrieves a specific custom nutrient by its ID for a given user.
   * @param {string} userId - The ID of the user.
   * @param {string} id - The ID of the custom nutrient.
   * @returns {object|null} The custom nutrient object if found, otherwise null.
   */
  static async getCustomNutrientById(userId: string, id: string) {
    const client = await getClient(userId);
    try {
      const result = await client.query(
        `SELECT * FROM user_custom_nutrients
                 WHERE id = $1 AND user_id = $2`,
        [id, userId]
      );
      return result.rows[0] || null;
    } finally {
      client.release();
    }
  }
  /**
   * Updates an existing custom nutrient.
   * @param {string} userId - The ID of the user who owns the custom nutrient.
   * @param {string} id - The ID of the custom nutrient to update.
   * @param {object} updateData - The data to update (name, default_unit, data_type).
   * @returns {object|null} The updated custom nutrient object if found, otherwise null.
   */

  static async updateCustomNutrient(
    userId: string,
    id: string,
    { name, unit, aliases }: UpdateCustomNutrientPayload
  ) {
    const client = await getClient(userId);
    try {
      // The definition and everything keyed by its name change together, or
      // not at all.
      await client.query('BEGIN');
      const previousRes = await client.query(
        'SELECT name FROM user_custom_nutrients WHERE id = $1 AND user_id = $2',
        [id, userId]
      );
      const previousName = previousRes.rows[0]?.name;
      // `aliases` omitted (undefined) keeps the existing value; an explicit
      // array (including []) replaces it.
      const aliasesParam =
        aliases === undefined ? null : JSON.stringify(sanitizeAliases(aliases));
      const result = await client.query(
        `UPDATE user_custom_nutrients
                     SET name = COALESCE($1, name),
                         unit = COALESCE($2, unit),
                         aliases = COALESCE($3::jsonb, aliases),
                         updated_at = NOW()
                     WHERE id = $4 AND user_id = $5
                     RETURNING *`,
        [name, unit, aliasesParam, id, userId]
      );
      if (result.rows.length > 0) {
        if (name && previousName && name !== previousName) {
          await nutrientGoalPreferenceRepository.renameNutrientGoalPreferenceKey(
            userId,
            previousName,
            name,
            client
          );
          await nutrientDisplayPreferenceRepository.renameNutrientDisplayPreferenceKey(
            userId,
            previousName,
            name,
            client
          );
          // Goal values are keyed by nutrient name too: move them (current
          // goals, past goals and saved presets) to the new name. A value
          // already stored under the new name wins; the old one is dropped.
          for (const table of ['user_goals', 'goal_presets']) {
            await client.query(
              `UPDATE ${table}
                  SET custom_nutrients = CASE
                    WHEN custom_nutrients ? $2::text
                      THEN custom_nutrients - $1::text
                    ELSE (custom_nutrients - $1::text)
                      || jsonb_build_object($2::text, custom_nutrients -> $1::text)
                  END
                WHERE user_id = $3 AND custom_nutrients ? $1::text`,
              [previousName, name, userId]
            );
          }
          // The user's own library foods keep per-variant values under the
          // name as well. Diary snapshots (food_entries) are history and stay.
          await client.query(
            `UPDATE food_variants
                SET custom_nutrients = CASE
                  WHEN custom_nutrients ? $2::text
                    THEN custom_nutrients - $1::text
                  ELSE (custom_nutrients - $1::text)
                    || jsonb_build_object($2::text, custom_nutrients -> $1::text)
                END,
                updated_at = now()
              WHERE custom_nutrients ? $1::text
                AND food_id IN (SELECT id FROM foods WHERE user_id = $3)`,
            [previousName, name, userId]
          );
          // Supplement definitions keep their per-dose custom values under the
          // nested `custom_nutrients` object. Logged snapshots
          // (medication_entries.nutrients_snapshot) are history and stay.
          await client.query(
            `UPDATE medications
                SET nutrients = jsonb_set(
                  nutrients,
                  '{custom_nutrients}',
                  CASE
                    WHEN nutrients->'custom_nutrients' ? $2::text
                      THEN (nutrients->'custom_nutrients') - $1::text
                    ELSE ((nutrients->'custom_nutrients') - $1::text)
                      || jsonb_build_object($2::text, nutrients->'custom_nutrients'->$1::text)
                  END
                )
              WHERE user_id = $3
                AND nutrients->'custom_nutrients' ? $1::text`,
            [previousName, name, userId]
          );
        }
      }
      await client.query('COMMIT');
      if (result.rows.length > 0) {
        log('info', `Custom nutrient updated: ${id} for user ${userId}`);
        return result.rows[0];
      }
      return null;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  /**
   * Deletes a custom nutrient and cleans up its data across the system.
   * @param {string} userId - The ID of the user who owns the custom nutrient.
   * @param {string} id - The ID of the custom nutrient to delete.
   * @param {boolean} deleteAllHistory - Whether to remove from historical entries and goals.
   * @returns {boolean} True if the custom nutrient was deleted, false otherwise.
   */

  static async deleteCustomNutrient(
    userId: string,
    id: string,
    deleteAllHistory = false
  ) {
    const client = await getClient(userId);
    try {
      // 1. Get the nutrient name first so we know what to clean up from JSONB
      const nutrientRes = await client.query(
        'SELECT name FROM user_custom_nutrients WHERE id = $1 AND user_id = $2',
        [id, userId]
      );
      if (nutrientRes.rows.length === 0) {
        return false;
      }
      const nutrientName = nutrientRes.rows[0].name;
      log(
        'info',
        `Deleting custom nutrient "${nutrientName}" for user ${userId}. Delete history: ${deleteAllHistory}`
      );
      // Start transaction for atomic cleanup
      await client.query('BEGIN');
      // 2. Remove the definition
      await client.query(
        'DELETE FROM user_custom_nutrients WHERE id = $1 AND user_id = $2',
        [id, userId]
      );
      // Remove from nutrient goal direction preferences (Always)
      await client.query(
        'DELETE FROM user_nutrient_goal_preferences WHERE user_id = $1 AND nutrient_key = $2',
        [userId, nutrientName]
      );
      // 3. Remove from UI Display Preferences (Always)
      const prefServicePath = './nutrientDisplayPreferenceService.js';
      const { default: nutrientDisplayPreferenceService } = await import(
        prefServicePath
      );
      await nutrientDisplayPreferenceService.removeNutrientFromAllViews(
        userId,
        nutrientName
      );
      // 4. Remove from Goal Presets (Always)
      await client.query(
        'UPDATE goal_presets SET custom_nutrients = custom_nutrients - $1 WHERE user_id = $2',
        [nutrientName, userId]
      );
      // 5. Remove from Food Database (Always - standardizes the library)
      await client.query(
        `UPDATE food_variants
            SET custom_nutrients = custom_nutrients - $1, updated_at = now()
          WHERE food_id IN (SELECT id FROM foods WHERE user_id = $2)`,
        [nutrientName, userId]
      );
      // 5b. Remove from supplement per-dose payloads (Always) - the medication-definition
      // library tier, mirroring food_variants. The custom value lives under the nested
      // `custom_nutrients` object of medications.nutrients.
      await client.query(
        `UPDATE medications
            SET nutrients = jsonb_set(nutrients, '{custom_nutrients}', (nutrients->'custom_nutrients') - $1)
          WHERE user_id = $2 AND nutrients->'custom_nutrients' ? $1`,
        [nutrientName, userId]
      );
      // 6. Remove from Future Goals (Always - date >= today)
      const tz = await loadUserTimezone(userId);
      const today = todayInZone(tz);
      await client.query(
        'UPDATE user_goals SET custom_nutrients = custom_nutrients - $1 WHERE user_id = $2 AND (goal_date >= $3 OR goal_date IS NULL)',
        [nutrientName, userId, today]
      );
      // 7. Optional: Remove from History (Diary Entries and Past Goals)
      if (deleteAllHistory) {
        log(
          'info',
          `Cleaning up historical data for nutrient "${nutrientName}" for user ${userId}`
        );
        // Remove from all Diary Entries
        await client.query(
          'UPDATE food_entries SET custom_nutrients = custom_nutrients - $1 WHERE user_id = $2',
          [nutrientName, userId]
        );
        // Remove from supplement log snapshots too (immutable history) — only when the
        // caller opts into purging history, mirroring food_entries above.
        await client.query(
          `UPDATE medication_entries
              SET nutrients_snapshot = jsonb_set(nutrients_snapshot, '{custom_nutrients}', (nutrients_snapshot->'custom_nutrients') - $1)
            WHERE user_id = $2 AND nutrients_snapshot->'custom_nutrients' ? $1`,
          [nutrientName, userId]
        );
        // Remove from all Past Goals
        await client.query(
          'UPDATE user_goals SET custom_nutrients = custom_nutrients - $1 WHERE user_id = $2 AND goal_date < $3',
          [nutrientName, userId, today]
        );
      }
      await client.query('COMMIT');
      log(
        'info',
        `Successfully deleted custom nutrient "${nutrientName}" and performed cascading cleanup for user ${userId}`
      );
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      log(
        'error',
        `Failed to delete custom nutrient ${id} for user ${userId}: ${error instanceof Error ? error.message : String(error)}`
      );
      throw error;
    } finally {
      client.release();
    }
  }
}
export default CustomNutrientService;
