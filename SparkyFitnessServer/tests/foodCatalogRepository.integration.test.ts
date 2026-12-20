/**
 * The food catalog's SQL against a migrated PostgreSQL: relevance ranked per
 * localized name, the administrator's switch enforced in the same statement
 * that reads the release, the single-statement source + count read, and the
 * staged-release publication.
 *
 * Every test runs inside a transaction that is rolled back, so nothing is
 * committed and an instance's real catalog and provider rows are untouched
 * (the real 'bls' source is removed, and its provider rows switched off,
 * inside that transaction only).
 *
 * Skipped when no database is reachable, like the other integration tests.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { PoolClient } from 'pg';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { normalizeSearchText } from '@workspace/shared';
import {
  countCatalogVersionItems,
  getCatalogEntryWithSource,
  getCatalogSourceWithCount,
  insertCatalogItems,
  publishStagedCatalogItems,
  searchCatalogWithSource,
  upsertCatalogRelease,
} from '../models/foodCatalogRepository.js';

function newClient() {
  return new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
}

async function isDbReachable(): Promise<boolean> {
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  const probe = newClient();
  try {
    try {
      await probe.connect();
    } catch {
      return false;
    }
    try {
      await probe.query('SELECT 1 FROM system.food_catalog_items LIMIT 0');
      return true;
    } catch (error) {
      // CI always migrates its database, so a missing table there is a failure, not a skip.
      if (process.env.CI === 'true') throw error;
      return false;
    }
  } finally {
    await probe.end().catch(() => {});
  }
}

const reachable = await isDbReachable();

const SOURCE = 'bls';
const LIVE = '1.0';

function item(
  externalId: string,
  names: Record<string, string>
): Parameters<typeof insertCatalogItems>[3][number] {
  return {
    externalId,
    names,
    searchText: normalizeSearchText(
      `${Object.values(names).join(' ')} ${externalId}`
    ),
    nutrients: { ENERCC: 100 },
    basis: '100g',
    householdMeasures: [],
    groupCode: null,
  };
}

describe.skipIf(!reachable)('food catalog repository (PostgreSQL)', () => {
  let db: pg.Client;
  let tx: PoolClient;
  const adminId = randomUUID();

  beforeAll(async () => {
    db = newClient();
    await db.connect();
  });

  afterAll(async () => {
    await db.end();
  });

  beforeEach(async () => {
    tx = db as unknown as PoolClient;
    await db.query('BEGIN');
    // A clean slate, for this transaction only.
    await db.query(
      'DELETE FROM system.food_catalog_sources WHERE source_key = $1',
      [SOURCE]
    );
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [adminId, `catalog-repo-${adminId}@example.test`]
    );
    // Each test sets up its own global BLS provider row, and there can be only
    // one. Clear whatever exists, after the user is created: on a fresh
    // database the first user becomes the admin and the first-admin trigger
    // seeds the default global providers, BLS among them.
    await db.query(
      `DELETE FROM public.external_data_providers
       WHERE provider_type = $1 AND is_public = TRUE`,
      [SOURCE]
    );
    await upsertCatalogRelease(tx, SOURCE, {
      displayName: 'Test catalog',
      version: LIVE,
      languages: ['de', 'en'],
      nutrientDictionary: {},
      columnMapping: {},
      releaseMeta: { releaseId: 'r1' },
    });
  });

  afterEach(async () => {
    await db.query('ROLLBACK');
  });

  async function setProvider(options: { active: boolean; isPublic: boolean }) {
    await db.query(
      `INSERT INTO public.external_data_providers
         (user_id, provider_name, provider_type, is_active, is_public)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        adminId,
        `Test BLS ${randomUUID()}`,
        SOURCE,
        options.active,
        options.isPublic,
      ]
    );
  }

  it('ranks by the best individual localized name before the candidate limit', async () => {
    await setProvider({ active: true, isPublic: true });
    // 200 foods whose English name merely contains the word, plus one whose
    // English name is exactly the query but sorts last alphabetically. The
    // combined search_text only ever rates the exact name as a word match,
    // so it would fall outside the first 200 (and the first page).
    const filler = Array.from({ length: 200 }, (_, i) =>
      item(`X${String(i).padStart(3, '0')}`, {
        de: `A${String(i).padStart(3, '0')}`,
        en: 'Milk product',
      })
    );
    await insertCatalogItems(tx, SOURCE, LIVE, [
      ...filler,
      item('ZZ1', { de: 'Zzz', en: 'Milk' }),
    ]);

    const result = await searchCatalogWithSource(
      tx,
      SOURCE,
      ['milk'],
      'milk',
      20
    );

    expect(result).not.toBeNull();
    expect(result!.items[0].external_id).toBe('ZZ1');
    expect(result!.items).toHaveLength(20);
    // The true match count, not the window size.
    expect(result!.totalMatches).toBe(201);
  });

  it('bounds the statement a caller-supplied term list can build', async () => {
    await setProvider({ active: true, isPublic: true });
    await insertCatalogItems(tx, SOURCE, LIVE, [
      item('X1', { de: 'Hafer', en: 'Oat' }),
    ]);
    // 10,000 terms and a huge query: only the first few terms, of bounded
    // length, may become clauses and bind parameters.
    const terms = [
      'oat',
      ...Array.from({ length: 9999 }, () => 'a'.repeat(500)),
    ];
    const seen: unknown[][] = [];
    const spy = {
      query: (text: string, params?: unknown[]) => {
        seen.push(params ?? []);
        return db.query(text, params);
      },
    } as unknown as PoolClient;

    const result = await searchCatalogWithSource(
      spy,
      SOURCE,
      terms,
      terms.join(' '),
      20
    );

    // source + 8 term patterns + 4 relevance parameters + limit
    expect(seen[0].length).toBeLessThanOrEqual(1 + 8 + 4 + 1);
    for (const param of seen[0]) {
      // %<term>% with a term of at most 64 characters, or the (bounded) query.
      if (typeof param === 'string') expect(param.length).toBeLessThan(300);
    }
    // The first eight terms are still honored (the 500-character terms were
    // cut to 64, so none of them matches): no row, and no error.
    expect(result).toBeNull();
    const oneTerm = await searchCatalogWithSource(
      spy,
      SOURCE,
      ['oat'],
      'oat',
      20
    );
    expect(oneTerm!.items).toHaveLength(1);
  });

  it('ranks an exact external id as a best match', async () => {
    await setProvider({ active: true, isPublic: true });
    await insertCatalogItems(tx, SOURCE, LIVE, [
      item('B100000', { de: 'Brot', en: 'Bread' }),
      item('B100001', { de: 'Aaa Brot B100000x', en: 'Aaa bread' }),
    ]);
    const result = await searchCatalogWithSource(
      tx,
      SOURCE,
      ['b100000'],
      'b100000',
      20
    );
    expect(result!.items[0].external_id).toBe('B100000');
  });

  it('serves nothing while the global provider is switched off, however it is asked', async () => {
    await insertCatalogItems(tx, SOURCE, LIVE, [
      item('X1', { de: 'Hafer', en: 'Oat' }),
    ]);

    // Switched off (the seeded row exists but is inactive).
    await setProvider({ active: false, isPublic: true });
    expect(
      await searchCatalogWithSource(tx, SOURCE, ['oat'], 'oat', 20)
    ).toBeNull();
    expect(await getCatalogEntryWithSource(tx, SOURCE, 'X1')).toBeNull();

    // Switched on again.
    await db.query(
      `UPDATE public.external_data_providers SET is_active = TRUE
       WHERE provider_type = $1 AND user_id = $2`,
      [SOURCE, adminId]
    );
    expect(
      (await searchCatalogWithSource(tx, SOURCE, ['oat'], 'oat', 20))!.items
    ).toHaveLength(1);
    expect(await getCatalogEntryWithSource(tx, SOURCE, 'X1')).not.toBeNull();
  });

  it('is not enabled by a private provider row of a user', async () => {
    await insertCatalogItems(tx, SOURCE, LIVE, [
      item('X1', { de: 'Hafer', en: 'Oat' }),
    ]);
    await setProvider({ active: true, isPublic: false });
    expect(
      await searchCatalogWithSource(tx, SOURCE, ['oat'], 'oat', 20)
    ).toBeNull();
    // And with no provider row at all.
    await db.query(
      'DELETE FROM public.external_data_providers WHERE user_id = $1',
      [adminId]
    );
    expect(await getCatalogEntryWithSource(tx, SOURCE, 'X1')).toBeNull();
  });

  it('reads the source and its food count in one statement', async () => {
    await insertCatalogItems(tx, SOURCE, LIVE, [
      item('X1', { de: 'Hafer', en: 'Oat' }),
      item('X2', { de: 'Roggen', en: 'Rye' }),
    ]);
    // Rows of another release are not counted.
    await insertCatalogItems(tx, SOURCE, 'staging: 2.0', [
      item('X1', { de: 'Hafer', en: 'Oat' }),
    ]);
    const found = await getCatalogSourceWithCount(tx, SOURCE);
    expect(found!.source.version).toBe(LIVE);
    expect(found!.foodCount).toBe(2);
    expect(await getCatalogSourceWithCount(tx, 'no-such-source')).toBeNull();
  });

  it('counts which of a batch of ids already exist in a release', async () => {
    await insertCatalogItems(tx, SOURCE, LIVE, [
      item('X1', { de: 'Hafer', en: 'Oat' }),
      item('X2', { de: 'Roggen', en: 'Rye' }),
    ]);
    expect(await countCatalogVersionItems(tx, SOURCE, LIVE, ['X1', 'X3'])).toBe(
      1
    );
    expect(await countCatalogVersionItems(tx, SOURCE, LIVE, [])).toBe(0);
  });

  it('makes a staged same-version release live whole, replacing every previous row', async () => {
    await setProvider({ active: true, isPublic: true });
    // The live release, and a staged replacement of the SAME version label
    // that dropped X2 and added X3. Staged rows are invisible meanwhile.
    await insertCatalogItems(tx, SOURCE, LIVE, [
      item('X1', { de: 'Hafer alt', en: 'Oat old' }),
      item('X2', { de: 'Roggen', en: 'Rye' }),
    ]);
    await insertCatalogItems(tx, SOURCE, 'staging: 1.0', [
      item('X1', { de: 'Hafer neu', en: 'Oat new' }),
      item('X3', { de: 'Gerste', en: 'Barley' }),
    ]);
    const before = await searchCatalogWithSource(
      tx,
      SOURCE,
      ['hafer'],
      'hafer',
      20
    );
    expect(before!.items.map((row) => row.external_id)).toEqual(['X1']);
    expect(before!.items[0].names).toMatchObject({ de: 'Hafer alt' });

    await publishStagedCatalogItems(tx, SOURCE, 'staging: 1.0', LIVE);

    const after = await db.query<{
      external_id: string;
      release_version: string;
    }>(
      `SELECT external_id, release_version FROM system.food_catalog_items
       WHERE source_key = $1 ORDER BY external_id`,
      [SOURCE]
    );
    // X2 (not in the new file) is gone; nothing is left under the staging key.
    expect(after.rows).toEqual([
      { external_id: 'X1', release_version: LIVE },
      { external_id: 'X3', release_version: LIVE },
    ]);
    const live = await searchCatalogWithSource(
      tx,
      SOURCE,
      ['hafer'],
      'hafer',
      20
    );
    expect(live!.items[0].names).toMatchObject({ de: 'Hafer neu' });
  });
});
