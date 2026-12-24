import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getClient, searchByBarcode } = vi.hoisted(() => ({
  getClient: vi.fn(),
  searchByBarcode: vi.fn(),
}));

vi.mock('../db/poolManager.js', () => ({ getClient }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../integrations/openfoodfacts/openFoodFactsService.js', () => ({
  searchOpenFoodFactsByBarcodeFields: searchByBarcode,
}));

import {
  AllergenSyncAlreadyRunningError,
  backfillOffAllergens,
} from '../utils/backfillAllergens.js';

interface FakeClient {
  query: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
}

let open = 0;
let clients: FakeClient[] = [];
let rows: Array<{ variant_id: string; barcode: string }> = [];
let failUpdateFor: string | null = null;

function makeClient(): FakeClient {
  open += 1;
  const client: FakeClient = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('SELECT')) return { rows };
      if (failUpdateFor && params?.[2] === failUpdateFor) {
        throw new Error('update failed');
      }
      return { rows: [] };
    }),
    release: vi.fn(() => {
      open -= 1;
    }),
  };
  clients.push(client);
  return client;
}

describe('backfillOffAllergens', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    open = 0;
    clients = [];
    failUpdateFor = null;
    rows = [
      { variant_id: 'v1', barcode: '111' },
      { variant_id: 'v2', barcode: '222' },
    ];
    getClient.mockReset();
    getClient.mockImplementation(async () => makeClient());
    searchByBarcode.mockReset();
    searchByBarcode.mockResolvedValue({
      product: { allergens_tags: ['en:milk'], traces_tags: [] },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds no database client while fetching from Open Food Facts', async () => {
    const openDuringFetch: number[] = [];
    searchByBarcode.mockImplementation(async () => {
      openDuringFetch.push(open);
      return { product: { allergens_tags: [], traces_tags: [] } };
    });
    const run = backfillOffAllergens('u1');
    await vi.runAllTimersAsync();
    await expect(run).resolves.toEqual({ updated: 2, total: 2 });
    expect(openDuringFetch).toEqual([0, 0]);
    expect(open).toBe(0);
  });

  it('releases every client when an update fails and keeps going', async () => {
    failUpdateFor = 'v1';
    const run = backfillOffAllergens('u1');
    await vi.runAllTimersAsync();
    await expect(run).resolves.toEqual({ updated: 1, total: 2 });
    expect(open).toBe(0);
    for (const c of clients) expect(c.release).toHaveBeenCalledTimes(1);
  });

  it('refuses a second run for the same user and allows one afterwards', async () => {
    const first = backfillOffAllergens('u1');
    await expect(backfillOffAllergens('u1')).rejects.toBeInstanceOf(
      AllergenSyncAlreadyRunningError
    );
    await vi.runAllTimersAsync();
    await first;
    const again = backfillOffAllergens('u1');
    await vi.runAllTimersAsync();
    await expect(again).resolves.toMatchObject({ total: 2 });
  });

  it('lets another user run at the same time', async () => {
    const a = backfillOffAllergens('u1');
    const b = backfillOffAllergens('u2');
    await vi.runAllTimersAsync();
    await expect(Promise.all([a, b])).resolves.toHaveLength(2);
  });

  it('allows a new run after the list could not be read', async () => {
    getClient.mockRejectedValueOnce(new Error('db down'));
    await expect(backfillOffAllergens('u1')).rejects.toThrow('db down');
    const again = backfillOffAllergens('u1');
    await vi.runAllTimersAsync();
    await expect(again).resolves.toMatchObject({ total: 2 });
  });
});
