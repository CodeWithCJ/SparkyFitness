import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
const release = vi.fn();
vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(async () => ({ query, release })),
}));

import { importImmunizations } from '../models/immunizationRepository.js';

const record = (vaccine_name: string, administered_on: string) => ({
  vaccine_name,
  administered_on,
  dose_number: null,
  lot_number: null,
  administered_by: null,
  site: null,
});

const inserts = () =>
  query.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO'));

describe('importImmunizations', () => {
  beforeEach(() => {
    query.mockReset();
    release.mockReset();
  });

  it('inserts new rows and reports how many', async () => {
    query.mockImplementation(async (sql: string) =>
      sql.includes('SELECT vaccine_name') ? { rows: [] } : { rows: [] }
    );
    const created = await importImmunizations('u1', [
      record('Influenza', '2026-10-01'),
      record('Tdap', '2026-10-01'),
    ]);
    expect(created).toBe(2);
    expect(inserts()).toHaveLength(2);
  });

  it('inserts nothing when the same payload is retried', async () => {
    query.mockImplementation(async (sql: string) =>
      sql.includes('SELECT vaccine_name')
        ? {
            rows: [
              {
                vaccine_name: 'influenza ',
                administered_on: new Date('2026-10-01T00:00:00Z'),
              },
            ],
          }
        : { rows: [] }
    );
    const created = await importImmunizations('u1', [
      record(' Influenza', '2026-10-01'),
    ]);
    expect(created).toBe(0);
    expect(inserts()).toHaveLength(0);
    expect(query).toHaveBeenCalledWith('COMMIT');
  });

  it('collapses a repeat inside one batch', async () => {
    query.mockResolvedValue({ rows: [] });
    const created = await importImmunizations('u1', [
      record('MMR', '2026-01-02'),
      record('mmr', '2026-01-02'),
      record('MMR', '2026-01-03'),
    ]);
    expect(created).toBe(2);
    expect(inserts()).toHaveLength(2);
  });
});
