/**
 * At most one global BLS provider row, against a migrated PostgreSQL. The
 * catalog has a single source, so its provider switch has to be a single row;
 * the partial unique index in the catalog migration is what makes that true
 * for every writer (the first-import fallback, the admin "add provider" form,
 * and a row's type being changed to BLS).
 *
 * Every test runs inside a transaction that is rolled back, so nothing is
 * committed and the instance's real provider rows are untouched. Skipped when
 * no database is reachable, or locally when the database was migrated before
 * the index existed (CI migrates a fresh database, so there it must exist).
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

const INDEX = 'uq_external_data_providers_global_bls';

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

async function schemaState(): Promise<'ready' | 'no-database' | 'no-index'> {
  if (!process.env.SPARKY_FITNESS_DB_HOST) return 'no-database';
  const probe = newClient();
  try {
    try {
      await probe.connect();
    } catch {
      return 'no-database';
    }
    try {
      const { rows } = await probe.query(
        'SELECT 1 FROM pg_indexes WHERE indexname = $1',
        [INDEX]
      );
      if (rows.length > 0) return 'ready';
    } catch {
      return 'no-database';
    }
    // CI always migrates its database, so a missing index there is a failure.
    if (process.env.CI === 'true') {
      throw new Error(`${INDEX} is missing from the migrated database`);
    }
    return 'no-index';
  } finally {
    await probe.end().catch(() => {});
  }
}

const state = await schemaState();

describe.skipIf(state !== 'ready')('one global BLS provider row', () => {
  let db: pg.Client;
  const adminA = randomUUID();
  const adminB = randomUUID();

  beforeAll(async () => {
    db = newClient();
    await db.connect();
  });

  afterAll(async () => {
    await db.end();
  });

  beforeEach(async () => {
    await db.query('BEGIN');
    for (const id of [adminA, adminB]) {
      await db.query(
        'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
        [id, `global-bls-${id}@example.test`]
      );
    }
    // A clean slate for this transaction only. Done after the users exist: on a
    // fresh database the first user becomes the admin and the first-admin
    // trigger seeds the default global providers, BLS among them.
    await db.query(
      `DELETE FROM public.external_data_providers
       WHERE provider_type = 'bls' AND is_public = TRUE`
    );
  });

  afterEach(async () => {
    await db.query('ROLLBACK');
  });

  function addProvider(options: {
    user: string;
    name: string;
    type: string;
    isPublic: boolean;
  }) {
    return db.query(
      `INSERT INTO public.external_data_providers
         (user_id, provider_name, provider_type, is_active, is_public)
       VALUES ($1, $2, $3, FALSE, $4)`,
      [options.user, options.name, options.type, options.isPublic]
    );
  }

  /** Runs a statement that is expected to fail without aborting the test's transaction. */
  async function expectViolation(statement: () => Promise<unknown>) {
    await db.query('SAVEPOINT attempt');
    let failure: { code?: string; constraint?: string } | null = null;
    try {
      await statement();
    } catch (error) {
      failure = error as { code?: string; constraint?: string };
    }
    await db.query('ROLLBACK TO SAVEPOINT attempt');
    return failure;
  }

  it('refuses a second global BLS row, even under another name or another administrator', async () => {
    await addProvider({
      user: adminA,
      name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      type: 'bls',
      isPublic: true,
    });

    const otherName = await expectViolation(() =>
      addProvider({
        user: adminA,
        name: 'BLS again',
        type: 'bls',
        isPublic: true,
      })
    );
    const otherAdmin = await expectViolation(() =>
      addProvider({ user: adminB, name: 'BLS', type: 'bls', isPublic: true })
    );

    for (const failure of [otherName, otherAdmin]) {
      expect(failure?.code).toBe('23505');
      expect(failure?.constraint).toBe(INDEX);
    }
  });

  it('refuses changing another global row to BLS while one exists', async () => {
    await addProvider({
      user: adminA,
      name: 'BLS',
      type: 'bls',
      isPublic: true,
    });
    await addProvider({
      user: adminB,
      name: 'Other global',
      type: 'openfoodfacts',
      isPublic: true,
    });

    const failure = await expectViolation(() =>
      db.query(
        `UPDATE public.external_data_providers SET provider_type = 'bls'
         WHERE user_id = $1 AND provider_name = 'Other global'`,
        [adminB]
      )
    );

    expect(failure?.code).toBe('23505');
    expect(failure?.constraint).toBe(INDEX);
  });

  it('does not limit private BLS rows, other types or a recreated global row', async () => {
    // Private rows of any number of users stay allowed.
    await addProvider({
      user: adminA,
      name: 'Mine',
      type: 'bls',
      isPublic: false,
    });
    await addProvider({
      user: adminB,
      name: 'Mine',
      type: 'bls',
      isPublic: false,
    });
    // Other types may have several global rows, as before.
    await addProvider({
      user: adminA,
      name: 'Global one',
      type: 'openfoodfacts',
      isPublic: true,
    });
    await addProvider({
      user: adminB,
      name: 'Global two',
      type: 'openfoodfacts',
      isPublic: true,
    });
    // After the global BLS row is deleted a new one can be created (the import
    // recreates it).
    await addProvider({
      user: adminA,
      name: 'BLS',
      type: 'bls',
      isPublic: true,
    });
    await db.query(
      `DELETE FROM public.external_data_providers
       WHERE provider_type = 'bls' AND is_public = TRUE`
    );
    await addProvider({
      user: adminB,
      name: 'BLS',
      type: 'bls',
      isPublic: true,
    });

    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM public.external_data_providers
       WHERE provider_type = 'bls' AND is_public = TRUE`
    );
    expect(rows[0].n).toBe(1);
  });
});
