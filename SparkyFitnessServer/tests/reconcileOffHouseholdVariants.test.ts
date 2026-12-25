import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
// @ts-expect-error no supertest types
import request from 'supertest';

const { getClient, log, searchByBarcode, mapProduct, authenticateMock } =
  vi.hoisted(() => ({
    log: vi.fn(),
    getClient: vi.fn(),
    searchByBarcode: vi.fn(),
    mapProduct: vi.fn(),
    authenticateMock: vi.fn(
      (
        req: { userId: string; authenticatedUserId: string },
        _res: unknown,
        next: () => void
      ) => {
        req.userId = 'user-123';
        req.authenticatedUserId = 'user-123';
        next();
      }
    ),
  }));

vi.mock('../db/poolManager.js', () => ({ getClient }));
vi.mock('../config/logging.js', () => ({ log }));
vi.mock('../integrations/openfoodfacts/openFoodFactsService.js', () => ({
  searchOpenFoodFactsByBarcodeFields: searchByBarcode,
  mapOpenFoodFactsProduct: mapProduct,
  METRIC_SERVING_UNITS: new Set(['g', 'ml', 'kg', 'l', 'oz']),
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: any, res: any, next: any) =>
    authenticateMock(req, res, next),
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: vi.fn(
    () =>
      (
        _req: express.Request,
        _res: express.Response,
        next: express.NextFunction
      ) =>
        next()
  ),
}));
vi.mock('../services/foodService.js', () => ({ default: {} }));

import foodCrudRoutes from '../routes/foodCrudRoutes.js';
import {
  HouseholdVariantReconcileAlreadyRunningError,
  reconcileOffHouseholdVariants,
} from '../utils/reconcileOffHouseholdVariants.js';

interface FakeClient {
  query: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
}

type Row = Record<string, unknown>;

const NO_COUNTS = {
  candidates: 0,
  repaired: 0,
  alreadyConsistent: 0,
  ambiguous: 0,
  fetchFailed: 0,
  updateFailed: 0,
};

const READ_AT = '2026-07-01 10:00:00.123456+00';

const PER_100G = {
  calories: 472,
  protein: 6.6,
  carbs: 65,
  fat: 20,
  saturated_fat: 9,
  polyunsaturated_fat: 0,
  monounsaturated_fat: 0,
  trans_fat: 0,
  cholesterol: 0,
  sodium: 300,
  potassium: 0,
  dietary_fiber: 3,
  sugars: null,
  vitamin_a: 0,
  vitamin_c: 0,
  calcium: 50,
  iron: 2,
  caffeine_mg: 0,
  water_ml: 0,
  alcohol_g: 0,
  abv_percent: null,
  glycemic_index: null,
  custom_nutrients: {},
};

function poisonedPair(
  foodId = 'f1',
  barcode = '111',
  overrides: Row = {}
): Row[] {
  const shared = {
    ...PER_100G,
    food_id: foodId,
    barcode,
    updated_at: READ_AT,
    ...overrides,
  };
  return [
    {
      ...shared,
      id: `${foodId}-metric`,
      serving_size: 100,
      serving_unit: 'g',
      is_default: true,
    },
    {
      ...shared,
      id: `${foodId}-household`,
      serving_size: 2,
      serving_unit: 'cookies',
      is_default: false,
    },
  ];
}

function mappedAt(weight: number, unit = 'g') {
  const metric = { serving_size: weight, serving_unit: unit };
  return {
    default_variant: metric,
    variants: [metric, { serving_size: 2, serving_unit: 'cookies' }],
  };
}

let open = 0;
let clients: FakeClient[] = [];
let rows: Row[] = [];
let updates: Array<{ sql: string; params: unknown[] }> = [];
let failUpdateFor: string | null = null;
let updateRowCount = 1;
// updated_at values that moved after the SELECT, by variant id.
let editedAt: Record<string, string> = {};

function makeClient(): FakeClient {
  open += 1;
  const client: FakeClient = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT')) return { rows };
      updates.push({ sql, params });
      if (failUpdateFor && params[21] === failUpdateFor) {
        throw new Error('update failed');
      }
      const stored = rows.find((row) => row.id === params[21]);
      const storedAt = editedAt[String(params[21])] ?? stored?.updated_at;
      if (sql.includes('updated_at = $23') && params[22] !== storedAt) {
        return { rows: [], rowCount: 0 };
      }
      if (stored && updateRowCount > 0) stored.calories = params[0];
      return { rows: [], rowCount: updateRowCount };
    }),
    release: vi.fn(() => {
      open -= 1;
    }),
  };
  clients.push(client);
  return client;
}

async function reconcile(userId = 'u1') {
  const run = reconcileOffHouseholdVariants(userId);
  await vi.runAllTimersAsync();
  return run;
}

beforeEach(() => {
  open = 0;
  clients = [];
  updates = [];
  failUpdateFor = null;
  updateRowCount = 1;
  editedAt = {};
  log.mockReset();
  authenticateMock.mockReset();
  rows = poisonedPair();
  getClient.mockReset();
  getClient.mockImplementation(async () => makeClient());
  searchByBarcode.mockReset();
  searchByBarcode.mockResolvedValue({ status: 1, product: { code: '111' } });
  mapProduct.mockReset();
  mapProduct.mockReturnValue(mappedAt(28));
});

describe('reconcileOffHouseholdVariants', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('scopes the candidate scan to foods the requesting user owns', async () => {
    await reconcile('user-123');
    const selectCall = clients[0].query.mock.calls.find(([sql]) =>
      String(sql).includes('FROM food_variants')
    );
    if (!selectCall) throw new Error('candidate SELECT not found');
    expect(String(selectCall[0])).toContain('f.user_id = $1');
    expect(selectCall[1]).toEqual(['user-123']);
  });

  it('repairs a poisoned smaller household serving', async () => {
    await expect(reconcile()).resolves.toEqual({
      ...NO_COUNTS,
      candidates: 1,
      repaired: 1,
    });
    expect(searchByBarcode).toHaveBeenCalledWith(
      '111',
      undefined,
      'en',
      undefined,
      undefined,
      'personal',
      undefined
    );
    expect(mapProduct).toHaveBeenCalledWith(
      { code: '111' },
      { autoScale: true, language: 'en' }
    );
    expect(updates).toHaveLength(1);
    const { sql, params } = updates[0];
    expect(sql).toContain('UPDATE food_variants');
    expect(sql).not.toContain('food_entries');
    expect(params).toHaveLength(23);
    expect(params[0]).toBeCloseTo(132.16, 8);
    expect(params[1]).toBeCloseTo(1.848, 8);
    expect(params[2]).toBeCloseTo(18.2, 8);
    expect(params[3]).toBeCloseTo(5.6, 8);
    expect(params[9]).toBeCloseTo(84, 8);
    expect(params[12]).toBeNull();
    expect(params[16]).toBeCloseTo(0.56, 8);
    expect(params[21]).toBe('f1-household');
    expect(params[22]).toBe(READ_AT);
  });

  it('never modifies the metric twin', async () => {
    await reconcile();
    expect(updates.map(({ params }) => params[21])).toEqual(['f1-household']);
    expect(rows[0]).toEqual(poisonedPair()[0]);
    expect(rows[1].calories).toBeCloseTo(132.16, 8);
  });

  it('ignores a correct pair whose stated weight later drifted', async () => {
    rows[0].serving_size = 28;
    mapProduct.mockReturnValue(mappedAt(30));
    await expect(reconcile()).resolves.toEqual(NO_COUNTS);
    expect(searchByBarcode).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it('reads the metric rows it compares household rows with', async () => {
    await reconcile();
    const sql = clients[0].query.mock.calls[0][0] as string;
    expect(sql).toContain("fv.serving_unit IN ('g', 'ml', 'kg', 'l', 'oz')");
  });

  it('leaves a legitimate 100 g household serving alone', async () => {
    mapProduct.mockReturnValue(mappedAt(100));
    await expect(reconcile()).resolves.toEqual({
      ...NO_COUNTS,
      candidates: 1,
      alreadyConsistent: 1,
    });
    expect(updates).toEqual([]);
  });

  it('counts a fetch failure and retries', async () => {
    searchByBarcode.mockRejectedValue(new Error('off down'));
    await expect(reconcile()).resolves.toEqual({
      ...NO_COUNTS,
      candidates: 1,
      fetchFailed: 1,
    });
    expect(searchByBarcode).toHaveBeenCalledTimes(3);
    expect(updates).toEqual([]);
  });

  it('leaves a variant the current data no longer states', async () => {
    const metric = { serving_size: 28, serving_unit: 'g' };
    const unproven = { ...NO_COUNTS, candidates: 1, ambiguous: 1 };

    mapProduct.mockReturnValue({
      default_variant: metric,
      variants: [metric, { serving_size: 3, serving_unit: 'cookies' }],
    });
    await expect(reconcile()).resolves.toEqual(unproven);

    mapProduct.mockReturnValue({ default_variant: metric });
    await expect(reconcile()).resolves.toEqual(unproven);

    searchByBarcode.mockResolvedValue({ status: 0 });
    await expect(reconcile()).resolves.toEqual(unproven);
    expect(updates).toEqual([]);
  });

  it('leaves a variant whose metric unit differs from the current data', async () => {
    mapProduct.mockReturnValue(mappedAt(28, 'ml'));
    await expect(reconcile()).resolves.toEqual({
      ...NO_COUNTS,
      candidates: 1,
      ambiguous: 1,
    });
    expect(updates).toEqual([]);
  });

  it('ignores a household variant that matches no metric twin', async () => {
    rows[1].calories = 132;
    await expect(reconcile()).resolves.toEqual(NO_COUNTS);
    expect(searchByBarcode).not.toHaveBeenCalled();
  });

  it('refuses a second run for the same user and allows one afterwards', async () => {
    const first = reconcileOffHouseholdVariants('u1');
    await expect(reconcileOffHouseholdVariants('u1')).rejects.toBeInstanceOf(
      HouseholdVariantReconcileAlreadyRunningError
    );
    await vi.runAllTimersAsync();
    await first;
    rows = poisonedPair();
    await expect(reconcile()).resolves.toMatchObject({ candidates: 1 });
  });

  it('holds no database client while fetching from Open Food Facts', async () => {
    rows = [...poisonedPair('f1', '111'), ...poisonedPair('f2', '222')];
    const openDuringFetch: number[] = [];
    searchByBarcode.mockImplementation(async () => {
      openDuringFetch.push(open);
      return { status: 1, product: {} };
    });
    await expect(reconcile()).resolves.toMatchObject({ repaired: 2 });
    expect(openDuringFetch).toEqual([0, 0]);
    expect(open).toBe(0);
  });

  it('survives an update failure and releases every client', async () => {
    rows = [...poisonedPair('f1', '111'), ...poisonedPair('f2', '222')];
    failUpdateFor = 'f1-household';
    await expect(reconcile()).resolves.toEqual({
      ...NO_COUNTS,
      candidates: 2,
      repaired: 1,
      updateFailed: 1,
    });
    expect(open).toBe(0);
    for (const c of clients) expect(c.release).toHaveBeenCalledTimes(1);
  });

  it('does not count a row the person may read but not write as repaired', async () => {
    updateRowCount = 0;
    await expect(reconcile()).resolves.toEqual({
      ...NO_COUNTS,
      candidates: 1,
      updateFailed: 1,
    });
  });

  it('leaves a row that was edited during the run', async () => {
    editedAt = { 'f1-household': '2026-07-01 10:00:00.123457+00' };
    await expect(reconcile()).resolves.toEqual({
      ...NO_COUNTS,
      candidates: 1,
      updateFailed: 1,
    });
    expect(updates[0].sql).toContain('WHERE id = $22 AND updated_at = $23');
    expect(rows).toEqual(poisonedPair());
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('not writable or changed during the run')
    );
  });

  it('reads updated_at as text to keep its microseconds', async () => {
    await reconcile();
    const sql = clients[0].query.mock.calls[0][0] as string;
    expect(sql).toContain('fv.updated_at::text AS updated_at');
  });

  it('scales custom_nutrients values', async () => {
    rows = poisonedPair('f1', '111', {
      custom_nutrients: { Magnesium: 50, Note: 'label' },
    });
    await reconcile();
    expect(updates[0].params[20]).toEqual({
      Magnesium: expect.closeTo(14, 8),
      Note: 'label',
    });
  });

  it('leaves a variant whose scaled amounts are not finite', async () => {
    mapProduct.mockReturnValue(mappedAt(1e308));
    await expect(reconcile()).resolves.toEqual({
      ...NO_COUNTS,
      candidates: 1,
      ambiguous: 1,
    });
    expect(updates).toEqual([]);
    expect(rows).toEqual(poisonedPair());
  });

  it.each([500, '500'])(
    'leaves a variant whose scaled custom nutrient (%j) is not finite',
    async (amount) => {
      // Only the custom nutrient overflows; every other amount stays finite.
      const overrides = {
        ...Object.fromEntries(
          Object.entries(PER_100G).map(([field, value]) => [
            field,
            typeof value === 'number' ? 0 : value,
          ])
        ),
        custom_nutrients: { Magnesium: amount, Note: 'label' },
      };
      rows = poisonedPair('f1', '111', overrides);
      mapProduct.mockReturnValue(mappedAt(1e308));
      await expect(reconcile()).resolves.toEqual({
        ...NO_COUNTS,
        candidates: 1,
        ambiguous: 1,
      });
      expect(updates).toEqual([]);
      expect(rows).toEqual(poisonedPair('f1', '111', overrides));
    }
  );

  it('leaves a variant whose custom nutrient text already overflows', async () => {
    // "1e999" parses as numeric but is unrepresentable: a broken amount, not
    // a label like "trace", so the candidate is ambiguous rather than repaired.
    const overrides = {
      custom_nutrients: { Magnesium: '1e999', Note: 'label' },
    };
    rows = poisonedPair('f1', '111', overrides);
    await expect(reconcile()).resolves.toEqual({
      ...NO_COUNTS,
      candidates: 1,
      ambiguous: 1,
    });
    expect(updates).toEqual([]);
    expect(rows).toEqual(poisonedPair('f1', '111', overrides));
  });

  it('continues with later candidates after one throws', async () => {
    rows = [...poisonedPair('f1', '111'), ...poisonedPair('f2', '222')];
    mapProduct.mockImplementationOnce(() => {
      throw new Error('malformed product');
    });
    await expect(reconcile()).resolves.toEqual({
      ...NO_COUNTS,
      candidates: 2,
      repaired: 1,
      ambiguous: 1,
    });
    expect(updates.map(({ params }) => params[21])).toEqual(['f2-household']);
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('f1-household')
    );
    expect(open).toBe(0);
  });

  it('does not scale abv_percent or glycemic_index', async () => {
    rows = poisonedPair('f1', '111', { abv_percent: 5, glycemic_index: 'Low' });
    await reconcile();
    expect(updates).toHaveLength(1);
    expect(updates[0].sql).not.toContain('abv_percent');
    expect(updates[0].sql).not.toContain('glycemic_index');
  });
});

describe('POST /foods/reconcile-off-household-variants', () => {
  const app = express();
  app.use(express.json());
  app.use('/foods', foodCrudRoutes);

  it('returns the reconciliation counts', async () => {
    rows = [];
    const res = await request(app)
      .post('/foods/reconcile-off-household-variants')
      .expect(200);
    expect(res.body).toEqual(NO_COUNTS);
    expect(getClient).toHaveBeenCalledWith('user-123');
  });

  it('rejects a switched-profile delegate with 403', async () => {
    authenticateMock.mockImplementationOnce(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (req: any, _res: any, next: any) => {
        // A delegate switched into the owner's profile: userId is the profile,
        // authenticatedUserId is the signed-in caller.
        req.userId = 'owner-456';
        req.authenticatedUserId = 'user-123';
        next();
      }
    );
    const res = await request(app)
      .post('/foods/reconcile-off-household-variants')
      .expect(403);
    expect(getClient).not.toHaveBeenCalled();
    expect(res.body).toEqual({
      error: "Reconciliation runs on the signed-in user's own foods.",
    });
  });

  it('answers 409 while a run is in progress', async () => {
    let finishSelect = () => {};
    getClient.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSelect = () => resolve(makeClient());
        })
    );
    rows = [];
    const running = reconcileOffHouseholdVariants('user-123');
    await request(app)
      .post('/foods/reconcile-off-household-variants')
      .expect(409);
    finishSelect();
    await running;
  });
});
