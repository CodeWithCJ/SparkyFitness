import { describe, expect, it, vi } from 'vitest';
import { enrichRows } from '../integrations/foodProviders/enrichRows.js';

describe('enrichRows', () => {
  const rows = Array.from({ length: 12 }, (_, i) => i);

  it('loads every row in order with at most five at once', async () => {
    let running = 0;
    let most = 0;
    const results = await enrichRows(
      rows,
      async (row) => {
        most = Math.max(most, ++running);
        await new Promise((resolve) => setTimeout(resolve, (12 - row) % 4));
        running--;
        return row * 2;
      },
      (row) => row
    );

    expect(results).toEqual(rows.map((row) => row * 2));
    expect(most).toBe(5);
  });

  it('falls back for one failed row and carries on', async () => {
    const results = await enrichRows(
      rows,
      async (row) => {
        if (row === 3) throw new Error('boom');
        return `loaded ${row}`;
      },
      (row) => `summary ${row}`
    );

    expect(results[3]).toBe('summary 3');
    expect(results[11]).toBe('loaded 11');
  });

  it('starts no more loads after a 429', async () => {
    const load = vi.fn(async () => {
      throw Object.assign(new Error('slow down'), { status: 429 });
    });

    const results = await enrichRows(rows, load, (row) => `summary ${row}`);

    expect(load).toHaveBeenCalledTimes(5);
    expect(results).toEqual(rows.map((row) => `summary ${row}`));
  });
});
