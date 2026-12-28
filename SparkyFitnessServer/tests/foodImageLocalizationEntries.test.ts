import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  query: vi.fn(),
  release: vi.fn(),
  getClient: vi.fn(),
  localizeImages: vi.fn(),
  savedCopiesPresent: vi.fn(),
}));

vi.mock('../db/poolManager.js', () => ({
  getClient: m.getClient,
  getSystemClient: m.getClient,
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/imageLocalizer.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/imageLocalizer.js')>()),
  localizeImages: m.localizeImages,
  savedCopiesPresent: m.savedCopiesPresent,
}));

const { createFood, createFoodsInBulk } = await import('../models/food.js');
const { default: mealRepository } = await import('../models/mealRepository.js');
const { waitForBackgroundWork } = await import('../utils/shutdownHooks.js');

const ROUTE_PATH = `/api/v2/food-provider-images/11111111-1111-4111-8111-111111111111?src=%2Fa.png&sig=${'A'.repeat(43)}`;
const LOCAL = ['/uploads/foods/f1/a_12345678.png'];

beforeEach(() => {
  vi.clearAllMocks();
  m.getClient.mockResolvedValue({ query: m.query, release: m.release });
  m.localizeImages.mockResolvedValue(LOCAL);
  m.savedCopiesPresent.mockResolvedValue(true);
});

function sqlOf(prefix: string) {
  return m.query.mock.calls.filter(([sql]) => String(sql).startsWith(prefix));
}

describe('diary entries follow the local copy of a provider picture', () => {
  async function createWith(foodUpdateRows: number) {
    m.query.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO foods')) {
        return { rows: [{ id: 'f1', user_id: 'u1', images: [ROUTE_PATH] }] };
      }
      if (sql.includes('INSERT INTO food_variants')) {
        return { rows: [{ id: 'v1' }] };
      }
      if (sql.startsWith('UPDATE foods SET images')) {
        return { rows: [], rowCount: foodUpdateRows };
      }
      return { rows: [], rowCount: 0 };
    });
    await createFood({
      name: 'Pie',
      user_id: 'u1',
      images: [ROUTE_PATH],
      serving_size: 1,
      serving_unit: 'g',
    } as Parameters<typeof createFood>[0]);
    await waitForBackgroundWork();
  }

  it('moves entries still holding the old value after the food update', async () => {
    await createWith(1);
    const foodUpdate = m.query.mock.calls.findIndex(([sql]) =>
      String(sql).startsWith('UPDATE foods SET images')
    );
    const entryUpdate = m.query.mock.calls.findIndex(([sql]) =>
      String(sql).startsWith('UPDATE food_entries SET images')
    );
    expect(foodUpdate).toBeGreaterThan(-1);
    expect(entryUpdate).toBeGreaterThan(foodUpdate);
    // One transaction: BEGIN, the exclusive picture lock, both updates, COMMIT.
    const statements = m.query.mock.calls.map(([sql]) => String(sql));
    const begin = statements.lastIndexOf('BEGIN', foodUpdate);
    const lock = statements.findIndex((sql) =>
      sql.startsWith('SELECT pg_advisory_xact_lock(')
    );
    const commit = statements.indexOf('COMMIT', entryUpdate);
    expect(begin).toBeGreaterThan(-1);
    expect(lock).toBeGreaterThan(begin);
    expect(foodUpdate).toBeGreaterThan(lock);
    expect(commit).toBeGreaterThan(entryUpdate);
    const [sql, params] = m.query.mock.calls[entryUpdate];
    expect(sql).toContain(
      'food_id = $2 AND images = $3::jsonb AND user_id = $4'
    );
    expect(params).toEqual([
      JSON.stringify(LOCAL),
      'f1',
      JSON.stringify([ROUTE_PATH]),
      'u1',
    ]);
  });

  it('still moves entries holding the old value when the food changed meanwhile', async () => {
    await createWith(0);
    expect(sqlOf('UPDATE foods SET images')).toHaveLength(1);
    // The food keeps its newer value; entries that copied the pre-download
    // value get the local copy of that same picture (the guard keeps others).
    const entryUpdates = sqlOf('UPDATE food_entries SET images');
    expect(entryUpdates).toHaveLength(1);
    expect(entryUpdates[0][0]).toContain('images = $3::jsonb');
    expect(entryUpdates[0][1]).toEqual([
      JSON.stringify(LOCAL),
      'f1',
      JSON.stringify([ROUTE_PATH]),
      'u1',
    ]);
  });

  it('checks the saved copy under the lock and writes nothing once cleanup removed it', async () => {
    // Removing a dropped picture can delete the same-named file between the
    // download and the write-back; the food and its entries keep the route
    // path, which still loads.
    // Recorded rather than asserted inside the mock: the background save
    // catches whatever the check throws, so an assertion there could not fail
    // the test.
    let lockTaken = false;
    let lockHeldWhenChecked: boolean | undefined;
    m.savedCopiesPresent.mockImplementation(async () => {
      lockHeldWhenChecked = lockTaken;
      return false;
    });
    m.query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT pg_advisory_xact_lock(')) lockTaken = true;
      if (sql.includes('INSERT INTO foods')) {
        return { rows: [{ id: 'f1', user_id: 'u1', images: [ROUTE_PATH] }] };
      }
      if (sql.includes('INSERT INTO food_variants')) {
        return { rows: [{ id: 'v1' }] };
      }
      return { rows: [], rowCount: 1 };
    });
    await createFood({
      name: 'Pie',
      user_id: 'u1',
      images: [ROUTE_PATH],
      serving_size: 1,
      serving_unit: 'g',
    } as Parameters<typeof createFood>[0]);
    await waitForBackgroundWork();

    expect(lockHeldWhenChecked).toBe(true);
    expect(m.savedCopiesPresent).toHaveBeenCalledWith([ROUTE_PATH], LOCAL);
    expect(sqlOf('UPDATE foods SET images')).toHaveLength(0);
    expect(sqlOf('UPDATE food_entries SET images')).toHaveLength(0);
    expect(m.query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
  });

  it('returns the original meal pictures once cleanup removed the saved copy', async () => {
    m.localizeImages.mockResolvedValue(['/uploads/meals/m1/a.png']);
    let lockTaken = false;
    let lockHeldWhenChecked: boolean | undefined;
    m.savedCopiesPresent.mockImplementation(async () => {
      lockHeldWhenChecked = lockTaken;
      return false;
    });
    m.query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT pg_advisory_xact_lock(')) lockTaken = true;
      return { rows: [], rowCount: 1 };
    });

    const result = await mealRepository.localizeMealImages('m1', 'u1', [
      ROUTE_PATH,
    ]);

    expect(lockHeldWhenChecked).toBe(true);
    expect(result).toEqual([ROUTE_PATH]);
    expect(sqlOf('UPDATE meals SET images')).toHaveLength(0);
    expect(sqlOf('UPDATE food_entry_meals SET images')).toHaveLength(0);
    const statements = m.query.mock.calls.map(([sql]) => String(sql));
    expect(statements.indexOf('ROLLBACK')).toBeGreaterThan(
      statements.findIndex((sql) =>
        sql.startsWith('SELECT pg_advisory_xact_lock(')
      )
    );
    expect(m.release).toHaveBeenCalled();
  });

  it('moves logged meals still holding the old value after the meal update', async () => {
    m.localizeImages.mockResolvedValue(['/uploads/meals/m1/a.png']);
    m.query.mockImplementation(async () => ({ rows: [], rowCount: 1 }));
    const result = await mealRepository.localizeMealImages('m1', 'u1', [
      ROUTE_PATH,
    ]);
    expect(result).toEqual(['/uploads/meals/m1/a.png']);
    const mealUpdate = m.query.mock.calls.findIndex(([sql]) =>
      String(sql).startsWith('UPDATE meals SET images')
    );
    const loggedUpdate = m.query.mock.calls.findIndex(([sql]) =>
      String(sql).startsWith('UPDATE food_entry_meals SET images')
    );
    expect(loggedUpdate).toBeGreaterThan(mealUpdate);
    expect(m.query.mock.calls[loggedUpdate][1]).toEqual([
      JSON.stringify(['/uploads/meals/m1/a.png']),
      'm1',
      JSON.stringify([ROUTE_PATH]),
    ]);
  });

  it('leaves an edited meal alone, still moves logged meals and returns the images it was given', async () => {
    m.localizeImages.mockResolvedValue(['/uploads/meals/m1/a.png']);
    m.query.mockResolvedValue({ rows: [], rowCount: 0 });
    const result = await mealRepository.localizeMealImages('m1', 'u1', [
      ROUTE_PATH,
    ]);
    // The meal was edited while the download ran, so its row keeps the newer
    // value and the caller gets back exactly what it passed in.
    expect(result).toEqual([ROUTE_PATH]);
    const logged = sqlOf('UPDATE food_entry_meals SET images');
    expect(logged).toHaveLength(1);
    expect(logged[0][1]).toEqual([
      JSON.stringify(['/uploads/meals/m1/a.png']),
      'm1',
      JSON.stringify([ROUTE_PATH]),
    ]);
  });

  it('returns the local copy when only the logged meal refresh fails', async () => {
    m.localizeImages.mockResolvedValue(['/uploads/meals/m1/a.png']);
    m.query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('UPDATE food_entry_meals')) {
        throw new Error('connection lost');
      }
      return { rows: [], rowCount: 1 };
    });
    const result = await mealRepository.localizeMealImages('m1', 'u1', [
      ROUTE_PATH,
    ]);
    expect(result).toEqual(['/uploads/meals/m1/a.png']);
    expect(m.release).toHaveBeenCalledTimes(1);
  });

  it('keeps the food updated when only the diary entry refresh fails', async () => {
    const { log } = await import('../config/logging.js');
    m.query.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO foods')) {
        return { rows: [{ id: 'f1', user_id: 'u1', images: [ROUTE_PATH] }] };
      }
      if (sql.includes('INSERT INTO food_variants')) {
        return { rows: [{ id: 'v1' }] };
      }
      if (sql.startsWith('UPDATE food_entries')) {
        throw new Error('connection lost');
      }
      return { rows: [], rowCount: 1 };
    });
    await createFood({
      name: 'Pie',
      user_id: 'u1',
      images: [ROUTE_PATH],
      serving_size: 1,
      serving_unit: 'g',
    } as Parameters<typeof createFood>[0]);
    await waitForBackgroundWork();
    expect(sqlOf('UPDATE foods SET images')).toHaveLength(1);
    expect(vi.mocked(log)).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('Could not refresh diary entry images for f1'),
      expect.any(Error)
    );
    expect(vi.mocked(log)).not.toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('Image localization failed')
    );
  });

  it('a bulk import saves the copy the same way, diary entries included', async () => {
    m.query.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO foods')) {
        return { rows: [{ id: 'f1', name: 'Pie', brand: null }] };
      }
      if (sql.startsWith('UPDATE foods SET images')) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    await createFoodsInBulk('u1', [
      {
        name: 'Pie',
        images: [ROUTE_PATH],
        variants: [{ serving_size: 1, serving_unit: 'g', is_default: true }],
      },
      // Only the fields this path reads, as the bulk import test does.
    ] as never);

    const statements = m.query.mock.calls.map(([sql]) => String(sql));
    const lock = statements.findIndex((sql) =>
      sql.startsWith('SELECT pg_advisory_xact_lock(')
    );
    const foodUpdate = statements.findIndex((sql) =>
      sql.startsWith('UPDATE foods SET images')
    );
    const entryUpdate = statements.findIndex((sql) =>
      sql.startsWith('UPDATE food_entries SET images')
    );
    expect(lock).toBeGreaterThan(-1);
    expect(foodUpdate).toBeGreaterThan(lock);
    expect(entryUpdate).toBeGreaterThan(foodUpdate);
    expect(statements.indexOf('COMMIT', entryUpdate)).toBeGreaterThan(
      entryUpdate
    );
    expect(m.query.mock.calls[entryUpdate][1]).toEqual([
      JSON.stringify(LOCAL),
      'f1',
      JSON.stringify([ROUTE_PATH]),
      'u1',
    ]);
  });
});
