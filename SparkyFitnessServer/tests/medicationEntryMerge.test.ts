import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  createEntry,
  upsertSyncedEntry,
} from '../models/medicationEntryRepository.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const query = vi.fn();
const release = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getClient).mockResolvedValue({
    query,
    release,
  } as unknown as PoolClient);
});

const medicationRow = {
  name: 'Metformin',
  display_name: 'Metformin',
  dose_amount: 1,
  dose_unit: 'tablet',
  is_supplement: false,
  nutrients: null,
  schedule_found: null,
};

const manualDose = {
  medication_id: 'med-1',
  taken_at: '2026-12-13T08:00:00.000Z',
  status: 'taken' as const,
  source: 'manual',
};

describe('createEntry imported-dose merge', () => {
  it('updates the imported row when a manual dose is within ten minutes', async () => {
    query
      .mockResolvedValueOnce({ rows: [medicationRow] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'entry-1',
            medication_id: 'med-1',
            status: 'taken',
            taken_at: new Date('2026-12-13T08:03:00.000Z'),
            source: 'apple_health',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ id: 'entry-1', status: 'taken' }] });

    const result = await createEntry('user-1', manualDose);

    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    const [sql, params] = query.mock.calls[2] as [string, unknown[]];
    expect(sql).toContain('UPDATE medication_entries');
    expect(params).toEqual(['entry-1', 'taken', 'user-1']);
  });

  it('inserts a second row when the imported dose is outside ten minutes', async () => {
    query
      .mockResolvedValueOnce({ rows: [medicationRow] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'entry-1',
            medication_id: 'med-1',
            status: 'taken',
            taken_at: new Date('2026-12-13T07:30:00.000Z'),
            source: 'apple_health',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ id: 'entry-2' }] });

    const result = await createEntry('user-1', manualDose);

    expect(result).toEqual({ id: 'entry-2' });
    expect(String(query.mock.calls[2]?.[0])).toContain(
      'INSERT INTO medication_entries'
    );
  });

  it('keeps a note the person added to an imported dose', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 'entry-1' }] });

    await upsertSyncedEntry('user-1', {
      medication_id: 'med-1',
      status: 'taken',
      taken_at: '2026-12-13T08:03:00.000Z',
      scheduled_for: '2026-12-13T08:00:00.000Z',
      entry_date: '2026-12-13',
      med_name_snapshot: 'Metformin',
      dose_amount_snapshot: 1,
      dose_unit_snapshot: 'tablet',
      nutrients_snapshot: null,
      notes: null,
      source: 'apple_health',
      source_id: 'dose-uuid-1',
    });

    const [sql] = query.mock.calls[0] as [string];
    expect(sql).toContain('COALESCE(medication_entries.notes, EXCLUDED.notes)');
    expect(sql).not.toContain('notes = EXCLUDED.notes');
  });

  it('never merges into a manual row', async () => {
    query
      .mockResolvedValueOnce({ rows: [medicationRow] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'entry-1',
            medication_id: 'med-1',
            status: 'taken',
            taken_at: new Date('2026-12-13T08:01:00.000Z'),
            source: 'manual',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ id: 'entry-2' }] });

    const result = await createEntry('user-1', manualDose);

    expect(result).toEqual({ id: 'entry-2' });
    expect(String(query.mock.calls[2]?.[0])).toContain(
      'INSERT INTO medication_entries'
    );
  });
});
