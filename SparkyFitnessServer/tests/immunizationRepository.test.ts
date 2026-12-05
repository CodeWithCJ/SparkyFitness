import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
const release = vi.fn();
vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(async () => ({ query, release })),
}));

import {
  importImmunizations,
  latestImmunizationDays,
} from '../models/immunizationRepository.js';

const record = (
  vaccine_name: string,
  administered_on: string,
  extra: { dose_number?: number | null; lot_number?: string | null } = {}
) => ({
  vaccine_name,
  administered_on,
  dose_number: extra.dose_number ?? null,
  lot_number: extra.lot_number ?? null,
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

  it('keeps two shots of one vaccine on one day with different lots', async () => {
    query.mockResolvedValue({ rows: [] });
    const created = await importImmunizations('u1', [
      record('COVID-19', '2026-01-02', { lot_number: 'A1' }),
      record('COVID-19', '2026-01-02', { lot_number: 'B2' }),
      record('COVID-19', '2026-01-02', { lot_number: 'a1 ' }),
    ]);
    expect(created).toBe(2);
  });

  it('stores the same identified shots whichever order a bare record arrives in', async () => {
    const batch = [
      record('COVID-19', '2026-01-02'),
      record('COVID-19', '2026-01-02', { lot_number: 'A1' }),
      record('COVID-19', '2026-01-02', { lot_number: 'B2' }),
    ];
    for (const input of [batch, [...batch].reverse()]) {
      query.mockReset();
      query.mockResolvedValue({ rows: [] });
      expect(await importImmunizations('u1', input)).toBe(2);
      const lots = inserts().map(([, params]) => (params as unknown[])[5]);
      expect(lots.sort()).toEqual(['A1', 'B2']);
    }
  });

  it('keeps equally partial records whichever order they arrive in', async () => {
    const batch = [
      record('COVID-19', '2026-01-02', { dose_number: 1 }),
      record('COVID-19', '2026-01-02', { lot_number: 'A1' }),
      record('COVID-19', '2026-01-02', { lot_number: 'B2' }),
    ];
    for (const input of [batch, [...batch].reverse()]) {
      query.mockReset();
      query.mockResolvedValue({ rows: [] });
      expect(await importImmunizations('u1', input)).toBe(3);
    }
  });

  it('keeps two shots on one day with different dose numbers', async () => {
    query.mockResolvedValue({ rows: [] });
    const created = await importImmunizations('u1', [
      record('HPV', '2026-01-02', { dose_number: 1 }),
      record('HPV', '2026-01-02', { dose_number: 2 }),
    ]);
    expect(created).toBe(2);
  });

  it('skips a shot with no lot or dose when the stored one has them', async () => {
    query.mockImplementation(async (sql: string) =>
      sql.includes('SELECT vaccine_name')
        ? {
            rows: [
              {
                vaccine_name: 'Tdap',
                administered_on: '2026-10-01',
                dose_number: 1,
                lot_number: 'AB1',
              },
            ],
          }
        : { rows: [] }
    );
    const created = await importImmunizations('u1', [
      record('Tdap', '2026-10-01'),
      record('Tdap', '2026-10-01', { lot_number: 'AB1', dose_number: 1 }),
      record('Tdap', '2026-10-01', { lot_number: 'ZZ9' }),
    ]);
    expect(created).toBe(1);
    expect(inserts()).toHaveLength(1);
  });
});

describe('importImmunizations against stored rows and metadata', () => {
  beforeEach(() => {
    query.mockReset();
    release.mockReset();
  });
  const stored = (rows: Record<string, unknown>[]) =>
    query.mockImplementation(async (sql: string) =>
      sql.includes('SELECT vaccine_name') ? { rows } : { rows: [] }
    );

  it('keeps two identified lots when a stored shot has no lot or dose', async () => {
    stored([{ vaccine_name: 'COVID-19', administered_on: '2026-01-02' }]);
    for (const input of [
      [
        record('COVID-19', '2026-01-02', { lot_number: 'A1' }),
        record('COVID-19', '2026-01-02', { lot_number: 'B2' }),
      ],
      [
        record('COVID-19', '2026-01-02', { lot_number: 'B2' }),
        record('COVID-19', '2026-01-02', { lot_number: 'A1' }),
      ],
    ]) {
      expect(await importImmunizations('u1', input)).toBe(2);
    }
  });

  it('reads a lone richer record as the stored bare shot, and a retry adds nothing', async () => {
    stored([{ vaccine_name: 'COVID-19', administered_on: '2026-01-02' }]);
    expect(
      await importImmunizations('u1', [
        record('COVID-19', '2026-01-02', { lot_number: 'A1' }),
      ])
    ).toBe(0);
    stored([
      {
        vaccine_name: 'COVID-19',
        administered_on: '2026-01-02',
        lot_number: 'A1',
      },
    ]);
    expect(
      await importImmunizations('u1', [
        record('COVID-19', '2026-01-02', { lot_number: 'A1' }),
      ])
    ).toBe(0);
  });

  it('keeps who gave a shot and where, whichever identical copy comes first', async () => {
    const bare = record('Tdap', '2026-01-02', { lot_number: 'L1' });
    const rich = {
      ...bare,
      administered_by: 'CVS',
      site: 'Left arm',
    };
    for (const input of [
      [bare, rich],
      [rich, bare],
    ]) {
      query.mockReset();
      query.mockResolvedValue({ rows: [] });
      expect(await importImmunizations('u1', input)).toBe(1);
      const [, params] = inserts()[0]!;
      expect((params as unknown[])[6]).toBe('CVS');
      expect((params as unknown[])[7]).toBe('Left arm');
    }
  });
});

describe('importImmunizations ambiguous metadata', () => {
  it('gives no lot the provider of a bare record that two lots both cover', async () => {
    const bare = {
      ...record('Tdap', '2026-01-02'),
      administered_by: 'CVS',
    };
    const a1 = record('Tdap', '2026-01-02', { lot_number: 'A1' });
    const b2 = record('Tdap', '2026-01-02', { lot_number: 'B2' });
    for (const input of [
      [bare, a1, b2],
      [b2, a1, bare],
    ]) {
      query.mockReset();
      query.mockResolvedValue({ rows: [] });
      expect(await importImmunizations('u1', input)).toBe(2);
      for (const [, params] of inserts()) {
        expect((params as unknown[])[6]).toBeNull();
      }
    }
  });
});

describe('latestImmunizationDays', () => {
  it('reads the latest day per vaccine over the whole history, with no row cap', async () => {
    query.mockReset();
    query.mockResolvedValue({
      rows: [{ name: 'influenza', latest_on: '2025-12-01' }],
    });
    const latest = await latestImmunizationDays('u1');
    expect(latest.get('influenza')).toBe('2025-12-01');
    const sql = String(query.mock.calls[0]![0]);
    expect(sql).toContain('GROUP BY');
    expect(sql).not.toMatch(/LIMIT/i);
  });
});
