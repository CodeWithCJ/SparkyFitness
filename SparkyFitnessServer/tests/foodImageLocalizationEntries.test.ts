import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  query: vi.fn(),
  release: vi.fn(),
  getClient: vi.fn(),
  localizeImages: vi.fn(),
}));

vi.mock('../db/poolManager.js', () => ({
  getClient: m.getClient,
  getSystemClient: m.getClient,
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/imageLocalizer.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/imageLocalizer.js')>()),
  localizeImages: m.localizeImages,
}));

const { createFood } = await import('../models/food.js');
const { default: mealRepository } = await import('../models/mealRepository.js');
const { waitForBackgroundWork } = await import('../utils/shutdownHooks.js');

const ROUTE_PATH =
  '/api/v2/food-provider-images/11111111-1111-4111-8111-111111111111?src=%2Fa.png';
const LOCAL = ['/uploads/foods/f1/a_12345678.png'];

beforeEach(() => {
  vi.clearAllMocks();
  m.getClient.mockResolvedValue({ query: m.query, release: m.release });
  m.localizeImages.mockResolvedValue(LOCAL);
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
    const [sql, params] = m.query.mock.calls[entryUpdate];
    expect(sql).toContain('food_id = $2 AND images = $3::jsonb');
    expect(params).toEqual([
      JSON.stringify(LOCAL),
      'f1',
      JSON.stringify([ROUTE_PATH]),
    ]);
  });

  it('leaves entries alone when the food changed meanwhile', async () => {
    await createWith(0);
    expect(sqlOf('UPDATE foods SET images')).toHaveLength(1);
    expect(sqlOf('UPDATE food_entries')).toHaveLength(0);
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

  it('leaves logged meals alone when the meal changed meanwhile', async () => {
    m.query.mockResolvedValue({ rows: [], rowCount: 0 });
    await mealRepository.localizeMealImages('m1', 'u1', [ROUTE_PATH]);
    expect(sqlOf('UPDATE food_entry_meals')).toHaveLength(0);
  });
});
