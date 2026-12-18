import { getSystemClient } from '../db/poolManager.js';

/** Singleton row of `custom_food_source_config` (id = 1). */
export interface CustomFoodSourceConfigRow {
  id: number;
  name: string;
  search_url_template: string;
  method: 'GET' | 'POST';
  headers_ciphertext: string | null;
  headers_iv: string | null;
  headers_auth_tag: string | null;
  body_template: string | null;
  results_path: string;
  field_map: Record<string, string>;
  nutrition_basis: 'perServing' | 'per100g';
  updated_by_user_id: string | null;
  updated_at: Date | string;
}

export interface CustomFoodSourceConfigUpsert {
  name: string;
  searchUrlTemplate: string;
  method: 'GET' | 'POST';
  headersCiphertext: string | null;
  headersIv: string | null;
  headersAuthTag: string | null;
  bodyTemplate: string | null;
  resultsPath: string;
  fieldMap: Record<string, string>;
  nutritionBasis: 'perServing' | 'per100g';
  updatedByUserId: string | null;
}

type DbClient = Awaited<ReturnType<typeof getSystemClient>>;

async function getConfigRowWithClient(
  client: DbClient
): Promise<CustomFoodSourceConfigRow | null> {
  const result = await client.query(
    'SELECT * FROM custom_food_source_config WHERE id = 1'
  );
  return (result.rows[0] as CustomFoodSourceConfigRow | undefined) ?? null;
}

async function getConfigRow(): Promise<CustomFoodSourceConfigRow | null> {
  const client = await getSystemClient();
  try {
    return await getConfigRowWithClient(client);
  } finally {
    client.release();
  }
}

function versionConflictError(): Error {
  return Object.assign(
    new Error(
      'Custom food source configuration changed. Reload it and try again.'
    ),
    { status: 409, code: 'CUSTOM_FOOD_SOURCE_VERSION_CONFLICT' }
  );
}

async function upsertConfigWithClient(
  client: DbClient,
  config: CustomFoodSourceConfigUpsert,
  expectedUpdatedAt?: string
): Promise<CustomFoodSourceConfigRow> {
  const params = [
    config.name,
    config.searchUrlTemplate,
    config.method,
    config.headersCiphertext,
    config.headersIv,
    config.headersAuthTag,
    config.bodyTemplate,
    config.resultsPath,
    JSON.stringify(config.fieldMap),
    config.nutritionBasis,
    config.updatedByUserId,
  ];
  if (expectedUpdatedAt !== undefined) {
    const updated = await client.query(
      `UPDATE custom_food_source_config SET
         name = $1,
         search_url_template = $2,
         method = $3,
         headers_ciphertext = $4,
         headers_iv = $5,
         headers_auth_tag = $6,
         body_template = $7,
         results_path = $8,
         field_map = $9::jsonb,
         nutrition_basis = $10,
         updated_by_user_id = $11,
         updated_at = now()
       WHERE id = 1
         AND date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $12::timestamptz)
       RETURNING *`,
      [...params, expectedUpdatedAt]
    );
    if ((updated.rowCount ?? 0) === 0) {
      throw versionConflictError();
    }
    return updated.rows[0] as CustomFoodSourceConfigRow;
  }
  const result = await client.query(
    `INSERT INTO custom_food_source_config (
       id, name, search_url_template, method,
       headers_ciphertext, headers_iv, headers_auth_tag,
       body_template, results_path, field_map, nutrition_basis,
       updated_by_user_id, updated_at
     ) VALUES (
       1, $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, now()
     )
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       search_url_template = EXCLUDED.search_url_template,
       method = EXCLUDED.method,
       headers_ciphertext = EXCLUDED.headers_ciphertext,
       headers_iv = EXCLUDED.headers_iv,
       headers_auth_tag = EXCLUDED.headers_auth_tag,
       body_template = EXCLUDED.body_template,
       results_path = EXCLUDED.results_path,
       field_map = EXCLUDED.field_map,
       nutrition_basis = EXCLUDED.nutrition_basis,
       updated_by_user_id = EXCLUDED.updated_by_user_id,
       updated_at = now()
     RETURNING *`,
    params
  );
  return result.rows[0] as CustomFoodSourceConfigRow;
}

async function deleteConfigWithClient(client: DbClient): Promise<boolean> {
  const result = await client.query(
    'DELETE FROM custom_food_source_config WHERE id = 1'
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Keeps one active global `external_data_providers` row for the custom source
 * so it appears in every user's provider list and food-search dropdown.
 */
async function upsertGlobalProviderWithClient(
  client: DbClient,
  params: {
    name: string;
    adminUserId: string;
  }
): Promise<{ id: string }> {
  const existing = await client.query(
    `SELECT id FROM external_data_providers
     WHERE provider_type = 'custom' AND is_public = TRUE
     ORDER BY created_at ASC
     LIMIT 1`
  );
  if (existing.rows[0]) {
    const updated = await client.query(
      `UPDATE external_data_providers
       SET provider_name = $1, is_active = TRUE, updated_at = now()
       WHERE id = $2
       RETURNING id`,
      [params.name, existing.rows[0].id]
    );
    return updated.rows[0] as { id: string };
  }
  const created = await client.query(
    `INSERT INTO external_data_providers (
       provider_name, provider_type, user_id, is_active, is_public,
       sync_frequency, created_at, updated_at
     ) VALUES ($1, 'custom', $2, TRUE, TRUE, 'manual', now(), now())
     RETURNING id`,
    [params.name, params.adminUserId]
  );
  return created.rows[0] as { id: string };
}

async function deleteGlobalCustomProviderWithClient(
  client: DbClient
): Promise<boolean> {
  const result = await client.query(
    `DELETE FROM external_data_providers
     WHERE provider_type = 'custom' AND is_public = TRUE`
  );
  return (result.rowCount ?? 0) > 0;
}

/** Publishes the config and its global provider listing in one transaction. */
async function saveConfigWithGlobalProvider(
  config: CustomFoodSourceConfigUpsert,
  provider: { name: string; adminUserId: string },
  options?: { expectedUpdatedAt?: string }
): Promise<CustomFoodSourceConfigRow> {
  const client = await getSystemClient();
  try {
    await client.query('BEGIN');
    const row = await upsertConfigWithClient(
      client,
      config,
      options?.expectedUpdatedAt
    );
    await upsertGlobalProviderWithClient(client, provider);
    await client.query('COMMIT');
    return row;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The original failure is the useful error.
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Removes the config and its global provider listing in one transaction. */
async function deleteConfigWithGlobalProvider(): Promise<boolean> {
  const client = await getSystemClient();
  try {
    await client.query('BEGIN');
    const configDeleted = await deleteConfigWithClient(client);
    await deleteGlobalCustomProviderWithClient(client);
    await client.query('COMMIT');
    return configDeleted;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The original failure is the useful error.
    }
    throw error;
  } finally {
    client.release();
  }
}

export default {
  getConfigRow,
  saveConfigWithGlobalProvider,
  deleteConfigWithGlobalProvider,
};
