import type { PoolClient } from 'pg';
import { buildSqlRelevanceOrder } from '../utils/dbSearchHelper.js';

/**
 * Persistence for the instance-wide food catalog tables
 * (system.food_catalog_sources / system.food_catalog_items, #3478).
 *
 * Every function takes an explicit pg client as its first argument: the
 * caller passes getSystemClient() (adapter search/details) or the import
 * job's lock-holding client (bulk import). No function here acquires or
 * releases a connection itself. The catalog is instance-wide public
 * reference data written only through the owner pool, so reads never need
 * an RLS context.
 *
 * The JSONB columns (names, nutrients, household_measures,
 * nutrient_dictionary, column_mapping, release_meta) are typed `unknown` at
 * the row boundary on purpose: their shapes are defined by the import that
 * fills them, and every reader must parse them defensively so one malformed
 * row cannot throw a whole request.
 */

export type FoodCatalogSourceRow = {
  source_key: string;
  display_name: string;
  version: string | null;
  languages: string[];
  nutrient_dictionary: unknown;
  column_mapping: unknown;
  release_meta: unknown;
  created_at: Date;
  updated_at: Date;
};

export type FoodCatalogItemRow = {
  source_key: string;
  external_id: string;
  release_version: string;
  names: unknown;
  search_text: string;
  nutrients: unknown;
  basis: string;
  household_measures: unknown;
  group_code: string | null;
};

/** The release fields an import writes (see upsertCatalogRelease). */
export type CatalogReleasePatch = {
  displayName: string;
  version: string | null;
  languages: string[];
  nutrientDictionary: unknown;
  columnMapping: unknown;
  releaseMeta: unknown;
};

export type CatalogItemInput = {
  externalId: string;
  names: unknown;
  searchText: string;
  nutrients: unknown;
  basis: string;
  householdMeasures: unknown;
  groupCode: string | null;
};

/**
 * Bounds on what a caller's search string may turn into. Each term becomes its
 * own `ILIKE` clause and bind parameter, and the relevance ordering evaluates
 * every term over every row of the release before LIMIT applies, so an
 * unbounded term list would let one request set the size of the statement.
 * No real food search needs more than a handful of short words.
 */
export const MAX_CATALOG_SEARCH_TERMS = 8;
export const MAX_CATALOG_SEARCH_TERM_CHARS = 64;
export const MAX_CATALOG_SEARCH_QUERY_CHARS = 200;

const SOURCE_COLUMNS = `source_key, display_name, version, languages,
  nutrient_dictionary, column_mapping, release_meta,
  created_at, updated_at`;

/** Escapes the ILIKE wildcards and the escape character itself. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function getCatalogSource(
  client: PoolClient,
  sourceKey: string
): Promise<FoodCatalogSourceRow | null> {
  const result = await client.query<FoodCatalogSourceRow>(
    `SELECT ${SOURCE_COLUMNS} FROM system.food_catalog_sources
     WHERE source_key = $1`,
    [sourceKey]
  );
  return result.rows[0] ?? null;
}

/**
 * The source row and the food count of its live release, from one statement
 * (one snapshot): a release switch cannot commit between the two, so the
 * version, import time and count always describe the same release. The count
 * is 0 for a source without a live release.
 */
export async function getCatalogSourceWithCount(
  client: PoolClient,
  sourceKey: string
): Promise<{ source: FoodCatalogSourceRow; foodCount: number } | null> {
  const result = await client.query<
    FoodCatalogSourceRow & { food_count: number }
  >(
    `SELECT ${SOURCE_COLUMNS},
            (SELECT COUNT(*)::int FROM system.food_catalog_items i
              WHERE i.source_key = s.source_key
                AND i.release_version = s.version) AS food_count
     FROM system.food_catalog_sources s
     WHERE s.source_key = $1`,
    [sourceKey]
  );
  const row = result.rows[0];
  if (!row) return null;
  const { food_count: foodCount, ...source } = row;
  return { source, foodCount };
}

/**
 * How many of `externalIds` already exist in `releaseVersion`: lets an import
 * tell the foods a re-import replaces apart from the ones it adds, without
 * touching the live rows.
 */
export async function countCatalogVersionItems(
  client: PoolClient,
  sourceKey: string,
  releaseVersion: string,
  externalIds: readonly string[]
): Promise<number> {
  if (externalIds.length === 0) return 0;
  const result = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM system.food_catalog_items
     WHERE source_key = $1 AND release_version = $2
       AND external_id = ANY($3)`,
    [sourceKey, releaseVersion, externalIds]
  );
  return result.rows[0]?.count ?? 0;
}

export async function countCatalogItems(
  client: PoolClient,
  sourceKey: string,
  releaseVersion: string
): Promise<number> {
  const result = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM system.food_catalog_items
     WHERE source_key = $1 AND release_version = $2`,
    [sourceKey, releaseVersion]
  );
  return result.rows[0]?.count ?? 0;
}

/**
 * One JOINed read of the live release: the source row and its items come
 * from a single SQL statement, so a release switch cannot commit between
 * the source read and the item read (one statement = one snapshot). The
 * join condition `i.release_version = s.version` plus the
 * `s.version IS NOT NULL` filter replace a separate loadActiveSource check.
 *
 * The same statement enforces the administrator's switch: the global
 * provider row of the source (`provider_type = source_key`, `is_public`) must
 * be active. A public provider can be searched without naming a provider id,
 * so the request path alone cannot tell that BLS was switched off; checking
 * here means a disabled catalog serves nothing, however it is asked.
 * Returns null when the source is missing, has no live release or is
 * switched off.
 */

type JoinedCatalogRow = {
  s_source_key: string;
  s_display_name: string;
  s_version: string | null;
  s_languages: string[];
  s_nutrient_dictionary: unknown;
  s_column_mapping: unknown;
  s_release_meta: unknown;
  s_created_at: Date;
  s_updated_at: Date;
  i_source_key: string;
  i_external_id: string;
  i_release_version: string;
  i_names: unknown;
  i_search_text: string;
  i_nutrients: unknown;
  i_basis: string;
  i_household_measures: unknown;
  i_group_code: string | null;
};

const JOINED_SOURCE_COLUMNS = `s.source_key AS s_source_key,
  s.display_name AS s_display_name, s.version AS s_version,
  s.languages AS s_languages, s.nutrient_dictionary AS s_nutrient_dictionary,
  s.column_mapping AS s_column_mapping,
  s.release_meta AS s_release_meta, s.created_at AS s_created_at,
  s.updated_at AS s_updated_at`;

const JOINED_ITEM_COLUMNS = `i.source_key AS i_source_key,
  i.external_id AS i_external_id, i.release_version AS i_release_version,
  i.names AS i_names, i.search_text AS i_search_text,
  i.nutrients AS i_nutrients, i.basis AS i_basis,
  i.household_measures AS i_household_measures, i.group_code AS i_group_code`;

const JOINED_TABLES = `FROM system.food_catalog_sources s
  JOIN system.food_catalog_items i
    ON i.source_key = s.source_key AND i.release_version = s.version`;

const JOINED_WHERE = `WHERE s.source_key = $1 AND s.version IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.external_data_providers p
      WHERE p.provider_type = s.source_key
        AND p.is_public = TRUE AND p.is_active = TRUE)`;

const JOINED_FROM = `${JOINED_TABLES}
  ${JOINED_WHERE}`;

function joinedSource(row: JoinedCatalogRow): FoodCatalogSourceRow {
  return {
    source_key: row.s_source_key,
    display_name: row.s_display_name,
    version: row.s_version,
    languages: row.s_languages,
    nutrient_dictionary: row.s_nutrient_dictionary,
    column_mapping: row.s_column_mapping,
    release_meta: row.s_release_meta,
    created_at: row.s_created_at,
    updated_at: row.s_updated_at,
  };
}

function joinedItem(row: JoinedCatalogRow): FoodCatalogItemRow {
  return {
    source_key: row.i_source_key,
    external_id: row.i_external_id,
    release_version: row.i_release_version,
    names: row.i_names,
    search_text: row.i_search_text,
    nutrients: row.i_nutrients,
    basis: row.i_basis,
    household_measures: row.i_household_measures,
    group_code: row.i_group_code,
  };
}

/**
 * The live source plus its ILIKE-prefiltered items, in one statement.
 * `terms` must already be normalized by the caller (shared normalizeSearchText
 * plus per-term edge-punctuation stripping, mirroring buildSqlSearch); each
 * term gets its own AND-ed ILIKE clause so word order does not matter, exactly
 * like the local library search. Wildcards in terms are escaped here.
 * `fullQuery` is the full normalized query, used for relevance ordering.
 *
 * The rows returned are capped (`limit`), so the SQL pre-orders by
 * relevance — the same tiers as utils/dbSearchHelper.ts#buildSqlRelevanceOrder
 * (exact -> prefix -> word-start -> contains), the repo convention also used
 * by the meal and exercise searches — instead of alphabetically: an
 * alphabetical pre-selection would keep later-alphabet foods out of the
 * window for broad queries, and the adapter's JS re-ranking would never see
 * them. The tier is the best one over each localized name and the external
 * id taken on its own, NOT over the combined `search_text` (which holds every
 * name plus the id, so an exact name in one language would only ever rate as a
 * word match). The adapter re-ranks the window in JS afterwards.
 * `totalMatches` is the true match count (window function, computed before
 * LIMIT), not the window size.
 */
export async function searchCatalogWithSource(
  client: PoolClient,
  sourceKey: string,
  terms: string[],
  fullQuery: string,
  limit: number
): Promise<{
  source: FoodCatalogSourceRow;
  items: FoodCatalogItemRow[];
  totalMatches: number;
} | null> {
  // Enforced here as well as by the caller: whatever reaches this statement
  // has a bounded number of clauses, parameters and characters.
  const boundedTerms = terms
    .slice(0, MAX_CATALOG_SEARCH_TERMS)
    .map((term) => term.slice(0, MAX_CATALOG_SEARCH_TERM_CHARS));
  const boundedQuery = fullQuery.slice(0, MAX_CATALOG_SEARCH_QUERY_CHARS);
  const termClauses = boundedTerms
    .map((_, i) => `AND i.search_text ILIKE $${i + 2} ESCAPE '\\'`)
    .join('\n       ');
  const relevance = buildSqlRelevanceOrder(
    'candidate.name',
    'candidate.name',
    boundedQuery,
    boundedTerms.length + 2
  );
  const limitParam = relevance.nextParamIndex;
  const result = await client.query<
    JoinedCatalogRow & { total_matches: number }
  >(
    `SELECT ${JOINED_SOURCE_COLUMNS}, ${JOINED_ITEM_COLUMNS},
            (COUNT(*) OVER ())::int AS total_matches
     ${JOINED_TABLES}
     CROSS JOIN LATERAL (
       SELECT MIN(${relevance.orderClause}) AS tier
       FROM (
         SELECT n.value AS name FROM jsonb_each_text(
           CASE WHEN jsonb_typeof(i.names) = 'object'
                THEN i.names ELSE '{}'::jsonb END) AS n
         UNION ALL SELECT i.external_id
       ) AS candidate
     ) AS relevance
     ${JOINED_WHERE}
       ${termClauses}
     ORDER BY relevance.tier, i.search_text ASC, i.external_id ASC
     LIMIT $${limitParam}`,
    [
      sourceKey,
      ...boundedTerms.map((term) => `%${escapeLikePattern(term)}%`),
      ...relevance.queryParams,
      limit,
    ]
  );
  const first = result.rows[0];
  if (!first) return null;
  return {
    source: joinedSource(first),
    items: result.rows.map(joinedItem),
    totalMatches: first.total_matches,
  };
}

/** The live source plus one of its items by external id, in one statement. */
export async function getCatalogEntryWithSource(
  client: PoolClient,
  sourceKey: string,
  externalId: string
): Promise<{
  source: FoodCatalogSourceRow;
  item: FoodCatalogItemRow;
} | null> {
  const result = await client.query<JoinedCatalogRow>(
    `SELECT ${JOINED_SOURCE_COLUMNS}, ${JOINED_ITEM_COLUMNS}
     ${JOINED_FROM}
       AND i.external_id = $2`,
    [sourceKey, externalId]
  );
  const first = result.rows[0];
  if (!first) return null;
  return { source: joinedSource(first), item: joinedItem(first) };
}

/**
 * Inserts the source row or updates the release fields of the existing one.
 */
export async function upsertCatalogRelease(
  client: PoolClient,
  sourceKey: string,
  patch: CatalogReleasePatch
): Promise<void> {
  await client.query(
    `INSERT INTO system.food_catalog_sources
       (source_key, display_name, version, languages, nutrient_dictionary,
        column_mapping, release_meta)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb)
     ON CONFLICT (source_key) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       version = EXCLUDED.version,
       languages = EXCLUDED.languages,
       nutrient_dictionary = EXCLUDED.nutrient_dictionary,
       column_mapping = EXCLUDED.column_mapping,
       release_meta = EXCLUDED.release_meta,
       updated_at = now()`,
    [
      sourceKey,
      patch.displayName,
      patch.version,
      patch.languages,
      JSON.stringify(patch.nutrientDictionary ?? {}),
      JSON.stringify(patch.columnMapping ?? {}),
      JSON.stringify(patch.releaseMeta ?? {}),
    ]
  );
}

/**
 * One multi-row parameterized INSERT for a batch of items. The caller chunks
 * the batches and wraps them in its transaction; rows are appended as-is, so
 * a re-import of the same release must clear or replace them first.
 */
export async function insertCatalogItems(
  client: PoolClient,
  sourceKey: string,
  releaseVersion: string,
  items: CatalogItemInput[]
): Promise<void> {
  if (items.length === 0) return;
  const values: unknown[] = [sourceKey, releaseVersion];
  const rowsSql = items.map((item, index) => {
    const base = index * 7 + 3;
    values.push(
      item.externalId,
      JSON.stringify(item.names ?? {}),
      item.searchText,
      JSON.stringify(item.nutrients ?? {}),
      item.basis,
      JSON.stringify(item.householdMeasures ?? []),
      item.groupCode
    );
    return `($1, $${base}, $2, $${base + 1}::jsonb, $${base + 2}, $${base + 3}::jsonb, $${base + 4}, $${base + 5}::jsonb, $${base + 6})`;
  });
  await client.query(
    `INSERT INTO system.food_catalog_items
       (source_key, external_id, release_version, names, search_text,
        nutrients, basis, household_measures, group_code)
     VALUES ${rowsSql.join(', ')}`,
    values
  );
}

/**
 * Removes every item whose release_version is not in `keepVersions`: staged
 * rows of crashed or truncated imports. Callers keep only the live release
 * (an empty list clears the whole source).
 */
export async function pruneCatalogVersions(
  client: PoolClient,
  sourceKey: string,
  keepVersions: readonly string[]
): Promise<void> {
  await client.query(
    `DELETE FROM system.food_catalog_items
     WHERE source_key = $1 AND NOT (release_version = ANY($2))`,
    [sourceKey, keepVersions]
  );
}

/**
 * Makes a staged release the live one. An import writes its foods under a
 * staging key that no source row points at (so they are invisible to every
 * reader, and a failed or interrupted import leaves the live release exactly
 * as it was); this removes every other row of the source (the previous live
 * rows, including those of a same-version release) and renames the staged
 * rows to `releaseVersion`. Run it in the same transaction that switches the
 * source row, so the whole release goes live together or not at all.
 */
export async function publishStagedCatalogItems(
  client: PoolClient,
  sourceKey: string,
  stagingKey: string,
  releaseVersion: string
): Promise<void> {
  await client.query(
    `DELETE FROM system.food_catalog_items
     WHERE source_key = $1 AND release_version <> $2`,
    [sourceKey, stagingKey]
  );
  await client.query(
    `UPDATE system.food_catalog_items SET release_version = $3
     WHERE source_key = $1 AND release_version = $2`,
    [sourceKey, stagingKey, releaseVersion]
  );
}

/** Deletes the source row; its items go with it (ON DELETE CASCADE). */
export async function deleteCatalogSource(
  client: PoolClient,
  sourceKey: string
): Promise<void> {
  await client.query(
    'DELETE FROM system.food_catalog_sources WHERE source_key = $1',
    [sourceKey]
  );
}
