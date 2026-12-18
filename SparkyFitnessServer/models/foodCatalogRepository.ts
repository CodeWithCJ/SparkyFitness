import type { PoolClient } from 'pg';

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
  is_active: boolean;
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

/**
 * The release fields an import writes. `is_active` is deliberately absent:
 * a re-import must never flip the visibility switch an admin set (see
 * upsertCatalogRelease).
 */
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

const SOURCE_COLUMNS = `source_key, display_name, version, languages,
  nutrient_dictionary, column_mapping, is_active, release_meta,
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
 * join condition `i.release_version = s.version` plus the `s.is_active`
 * / `s.version IS NOT NULL` filters replace a separate loadActiveSource
 * check. Returns null when the source is missing, hidden or has no live
 * release.
 */

type JoinedCatalogRow = {
  s_source_key: string;
  s_display_name: string;
  s_version: string | null;
  s_languages: string[];
  s_nutrient_dictionary: unknown;
  s_column_mapping: unknown;
  s_is_active: boolean;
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
  s.column_mapping AS s_column_mapping, s.is_active AS s_is_active,
  s.release_meta AS s_release_meta, s.created_at AS s_created_at,
  s.updated_at AS s_updated_at`;

const JOINED_ITEM_COLUMNS = `i.source_key AS i_source_key,
  i.external_id AS i_external_id, i.release_version AS i_release_version,
  i.names AS i_names, i.search_text AS i_search_text,
  i.nutrients AS i_nutrients, i.basis AS i_basis,
  i.household_measures AS i_household_measures, i.group_code AS i_group_code`;

const JOINED_FROM = `FROM system.food_catalog_sources s
  JOIN system.food_catalog_items i
    ON i.source_key = s.source_key AND i.release_version = s.version
  WHERE s.source_key = $1 AND s.is_active = TRUE AND s.version IS NOT NULL`;

function joinedSource(row: JoinedCatalogRow): FoodCatalogSourceRow {
  return {
    source_key: row.s_source_key,
    display_name: row.s_display_name,
    version: row.s_version,
    languages: row.s_languages,
    nutrient_dictionary: row.s_nutrient_dictionary,
    column_mapping: row.s_column_mapping,
    is_active: row.s_is_active,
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
 * `fullQuery` is the full normalized query, used only for exact-match ranking.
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
} | null> {
  const termClauses = terms
    .map((_, i) => `AND i.search_text ILIKE $${i + 2} ESCAPE '\\'`)
    .join('\n       ');
  const fullQueryParam = terms.length + 2;
  const limitParam = terms.length + 3;
  const result = await client.query<JoinedCatalogRow>(
    `SELECT ${JOINED_SOURCE_COLUMNS}, ${JOINED_ITEM_COLUMNS}
     ${JOINED_FROM}
       ${termClauses}
     ORDER BY (i.search_text = $${fullQueryParam}) DESC, i.search_text ASC, i.external_id ASC
     LIMIT $${limitParam}`,
    [
      sourceKey,
      ...terms.map((term) => `%${escapeLikePattern(term)}%`),
      fullQuery,
      limit,
    ]
  );
  const first = result.rows[0];
  if (!first) return null;
  return {
    source: joinedSource(first),
    items: result.rows.map(joinedItem),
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
 * Inserts the source row (active by default) or updates the release fields of
 * the existing one. The ON CONFLICT update sets ONLY the release fields —
 * never `is_active` — so re-importing a release preserves a hidden source:
 * the admin's visibility switch survives every import.
 */
export async function upsertCatalogRelease(
  client: PoolClient,
  sourceKey: string,
  patch: CatalogReleasePatch
): Promise<void> {
  await client.query(
    `INSERT INTO system.food_catalog_sources
       (source_key, display_name, version, languages, nutrient_dictionary,
        column_mapping, is_active, release_meta)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, TRUE, $7::jsonb)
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

/** Removes every item of older releases, keeping only `keepReleaseVersion`. */
export async function deleteCatalogReleaseItems(
  client: PoolClient,
  sourceKey: string,
  keepReleaseVersion: string
): Promise<void> {
  await client.query(
    `DELETE FROM system.food_catalog_items
     WHERE source_key = $1 AND release_version <> $2`,
    [sourceKey, keepReleaseVersion]
  );
}

/**
 * Removes every item whose release_version is not in `keepVersions`: stale
 * rows of a target release a previous import did not finish, and orphans of
 * older crashed imports. An empty list clears the whole source.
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
 * Removes items of one release: the whole release when `externalIds` is
 * omitted (clearing stale rows of a release a previous import did not
 * finish), or just the listed items (a re-import of the release that is
 * currently live replaces them batch by batch, so the catalog stays
 * populated while it runs — insertCatalogItems appends as-is and would
 * otherwise collide with the primary key).
 */
export async function deleteCatalogVersionItems(
  client: PoolClient,
  sourceKey: string,
  releaseVersion: string,
  externalIds?: readonly string[]
): Promise<void> {
  if (externalIds) {
    if (externalIds.length === 0) return;
    await client.query(
      `DELETE FROM system.food_catalog_items
       WHERE source_key = $1 AND release_version = $2
         AND external_id = ANY($3)`,
      [sourceKey, releaseVersion, externalIds]
    );
    return;
  }
  await client.query(
    `DELETE FROM system.food_catalog_items
     WHERE source_key = $1 AND release_version = $2`,
    [sourceKey, releaseVersion]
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

export async function setCatalogSourceActive(
  client: PoolClient,
  sourceKey: string,
  active: boolean
): Promise<void> {
  await client.query(
    `UPDATE system.food_catalog_sources
     SET is_active = $2, updated_at = now()
     WHERE source_key = $1`,
    [sourceKey, active]
  );
}
