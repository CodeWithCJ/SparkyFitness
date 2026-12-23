import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  createEntry,
  upsertSyncedEntry,
} from '../models/medicationEntryRepository.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  signedInUserIdOr: vi.fn((userId: string) => userId),
}));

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

const syncedDose = {
  medication_id: 'med-1',
  status: 'taken' as const,
  scheduled_for: null,
  entry_date: '2026-12-13',
  med_name_snapshot: 'Metformin',
  dose_amount_snapshot: 1,
  dose_amount_from_provider: false,
  dose_unit_snapshot: 'tablet',
  dose_unit_from_provider: false,
  nutrients_snapshot: null,
  notes: null,
  source: 'apple_health',
  source_id: 'dose-uuid-1',
};

const findCall = (fragment: string): [string, unknown[]] | undefined =>
  query.mock.calls.find((call: unknown[]) =>
    String(call[0]).includes(fragment)
  ) as [string, unknown[]] | undefined;

describe('createEntry imported-dose merge', () => {
  it('updates the imported row when a manual dose is within ten minutes', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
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

    const result = await createEntry('user-1', {
      ...manualDose,
      entry_date: '2026-12-13',
      notes: 'with breakfast',
      custom_fields: { mood: 'fine' },
    });

    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    const update = findCall('UPDATE medication_entries');
    expect(update).toBeDefined();
    expect(update![0]).toContain("source = COALESCE($12, 'manual')");
    expect(update![0]).toContain('source_id = NULL');
    expect(update![0]).toContain('notes = COALESCE($4, notes)');
    expect(update![0]).toContain(
      "custom_fields = COALESCE($5::jsonb, custom_fields, '{}'::jsonb)"
    );
    expect(update![0]).toContain(
      "jsonb_build_object('consumed_source_id', source_id)"
    );
    expect(update![0]).toContain('schedule_id = COALESCE($6, schedule_id)');
    expect(update![0]).toContain('scheduled_for = COALESCE($7, scheduled_for)');
    expect(update![1][0]).toBe('entry-1');
    expect(update![1][1]).toBe('taken');
    expect(update![1][2]).toBe('user-1');
    expect(update![1][3]).toBe('with breakfast');
    expect(update![1][4]).toBe(JSON.stringify({ mood: 'fine' }));
    expect(update![1][11]).toBe('manual');
    // The offline replay key rides the claim too; this manual dose carries
    // none, so the stored client_id (if any) survives the merge.
    expect(update![1][12]).toBeNull();
    expect(update![0]).toContain('client_id = COALESCE($13::uuid, client_id)');
    // The claim rechecks the candidate the nearby read saw: its stored
    // status, the window anchor and the targeted day. A concurrent edit
    // that moved any of them fails the recheck instead of being claimed.
    expect(update![0]).toContain('status = $14');
    expect(update![0]).toContain('taken_at BETWEEN $15::timestamptz');
    expect(update![0]).toContain(
      'entry_date = COALESCE($16::date, CURRENT_DATE)'
    );
    expect(update![1][13]).toBe('taken');
    expect(update![1][14]).toBe('2026-12-13T08:00:00.000Z');
    expect(update![1][15]).toBe('2026-12-13');
  });

  it('inserts the manual dose when the imported row moved under the merge', async () => {
    // A concurrent edit (another device, or the sync itself) moved or
    // re-decided the imported row between the nearby read and the claim.
    // The recheck fails, and the manual dose is inserted instead of
    // claiming the edited row.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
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
      .mockResolvedValueOnce({ rows: [] }) // claim UPDATE: recheck failed
      .mockResolvedValueOnce({ rows: [{ id: 'entry-2', status: 'taken' }] }) // INSERT
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', manualDose);

    expect(result).toEqual({ id: 'entry-2', status: 'taken' });
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });

  it('does not merge an imported dose from a different day', async () => {
    // A batch marking a past day stamps taken_at with the current time, so
    // the ten-minute window alone would let it claim a current-day import.
    // The scan must also require the imported row to sit on the day this
    // write targets; a mismatch falls through to its own insert.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] })
      .mockResolvedValueOnce({ rows: [] }) // nearby: the day guard excludes it
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-2', status: 'taken' }], // INSERT
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', {
      ...manualDose,
      entry_date: '2026-12-14',
      taken_at: '2026-12-21T08:00:00.000Z',
    });

    expect(result).toEqual({ id: 'entry-2', status: 'taken' });
    const nearby = findCall('taken_at BETWEEN');
    expect(nearby).toBeDefined();
    expect(nearby![0]).toContain(
      'entry_date = COALESCE($5::date, CURRENT_DATE)'
    );
    expect(nearby![1][4]).toBe('2026-12-14');
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
  });

  it('inserts the manual dose when the merge target disappears', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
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
      .mockResolvedValueOnce({ rows: [] }) // UPDATE found no row: Apple undo won
      .mockResolvedValueOnce({ rows: [{ id: 'entry-2' }] }); // INSERT

    const result = await createEntry('user-1', manualDose);

    expect(result).toEqual({ id: 'entry-2' });
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });

  it('inserts a second row when the imported dose is outside ten minutes', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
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
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });

  it('keeps a note the person added to an imported dose', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // no imported row yet
      .mockResolvedValueOnce({ rows: [] }) // no nearby manual dose
      .mockResolvedValueOnce({ rows: [{ id: 'entry-1' }] }); // INSERT

    await upsertSyncedEntry('user-1', {
      medication_id: 'med-1',
      status: 'taken',
      taken_at: '2026-12-13T08:03:00.000Z',
      scheduled_for: '2026-12-13T08:00:00.000Z',
      entry_date: '2026-12-13',
      med_name_snapshot: 'Metformin',
      dose_amount_snapshot: 1,
      dose_amount_from_provider: false,
      dose_unit_snapshot: 'tablet',
      dose_unit_from_provider: false,
      nutrients_snapshot: null,
      notes: null,
      source: 'apple_health',
      source_id: 'dose-uuid-1',
    });

    const insert = findCall('INSERT INTO medication_entries');
    expect(insert).toBeDefined();
    expect(insert![0]).toContain(
      'COALESCE(medication_entries.notes, EXCLUDED.notes)'
    );
    expect(insert![0]).not.toContain('notes = EXCLUDED.notes');
    expect(insert![0]).toContain(
      'COALESCE(\n           medication_entries.nutrients_snapshot,\n           EXCLUDED.nutrients_snapshot\n         )'
    );
  });

  it('never merges into a manual row', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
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
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });

  it('records a manual dose that came first and does not import it again after a move', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // no imported row yet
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
      }) // nearby manual row
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'entry-1',
            source_id: null,
            custom_fields: { consumed_source_id: 'dose-uuid-1' },
          },
        ],
      }); // marked manual row

    const first = await upsertSyncedEntry('user-1', {
      ...syncedDose,
      taken_at: '2026-12-13T08:03:00.000Z',
    });

    expect(first).toEqual({
      id: 'entry-1',
      source_id: null,
      custom_fields: { consumed_source_id: 'dose-uuid-1' },
    });
    const mark = findCall("jsonb_build_object('consumed_source_id', $3::text)");
    expect(mark).toBeDefined();
    expect(mark![0]).toContain("custom_fields->>'consumed_source_id' IS NULL");
    expect(mark![0]).toContain('status = $4');
    expect(mark![0]).toContain('taken_at BETWEEN $7::timestamptz');
    expect(mark![0]).toContain('entry_date = COALESCE($8::date, CURRENT_DATE)');
    expect(mark![1]).toEqual([
      'entry-1',
      'user-1',
      'dose-uuid-1',
      'taken',
      'med-1',
      'apple_health',
      '2026-12-13T08:03:00.000Z',
      '2026-12-13',
    ]);
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();

    // The person moved the manual dose outside the ten-minute window. The
    // next sync still finds the consumed sample on the row and adds nothing.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'entry-1',
            source_id: null,
            custom_fields: { consumed_source_id: 'dose-uuid-1' },
          },
        ],
      }); // existing row found by consumed sample id

    const second = await upsertSyncedEntry('user-1', {
      ...syncedDose,
      taken_at: '2026-12-13T11:00:00.000Z',
    });

    expect(second).toEqual({
      id: 'entry-1',
      source_id: null,
      custom_fields: { consumed_source_id: 'dose-uuid-1' },
    });
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
  });

  it('does not let a manual row from another day claim a late import', async () => {
    // A batch marking a past day stamps taken_at with the current time, so
    // the ten-minute window alone would let a later import for another day
    // claim that historical row and report the day's intake as already
    // logged. The scan must also require the manual row to sit on the day
    // the sample belongs to; a mismatch falls through to the import.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // no existing association
      .mockResolvedValueOnce({ rows: [] }) // nearby: the day guard excludes it
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-9', source_id: 'dose-uuid-1', status: 'taken' }], // INSERT
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await upsertSyncedEntry('user-1', {
      ...syncedDose,
      taken_at: '2026-12-13T08:03:00.000Z',
    });

    expect(result).toEqual({
      id: 'entry-9',
      source_id: 'dose-uuid-1',
      status: 'taken',
    });
    const nearby = findCall('taken_at BETWEEN');
    expect(nearby).toBeDefined();
    expect(nearby![0]).toContain(
      'entry_date = COALESCE($5::date, CURRENT_DATE)'
    );
    expect(nearby![1][4]).toBe('2026-12-13');
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });

  it('imports a second Apple sample when the manual dose already consumed one', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // no imported row for this sample
      .mockResolvedValueOnce({ rows: [] }) // the only nearby dose is claimed, so none
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-2', source_id: 'dose-uuid-2' }],
      }); // INSERT sample B

    const result = await upsertSyncedEntry('user-1', {
      ...syncedDose,
      taken_at: '2026-12-13T08:05:00.000Z',
      source_id: 'dose-uuid-2',
    });

    expect(result).toEqual({ id: 'entry-2', source_id: 'dose-uuid-2' });
    const nearby = findCall('SELECT id, medication_id, status, taken_at');
    expect(nearby![0]).toContain(
      "custom_fields->>'consumed_source_id' IS NULL"
    );
    expect(
      findCall("jsonb_build_object('consumed_source_id', $3::text)")
    ).toBeUndefined();
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });

  it('merges a second Apple sample into another unclaimed manual dose nearby', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // no imported row for sample B
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'entry-2',
            medication_id: 'med-1',
            status: 'taken',
            taken_at: new Date('2026-12-13T08:04:00.000Z'),
            source: 'manual',
          },
        ],
      }) // claimed entry-1 is filtered out; entry-2 is unclaimed
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-2', source_id: null }],
      }) // marker update claims entry-2
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await upsertSyncedEntry('user-1', {
      ...syncedDose,
      taken_at: '2026-12-13T08:05:00.000Z',
      source_id: 'dose-uuid-2',
    });

    expect(result).toEqual({ id: 'entry-2', source_id: null });
    const mark = findCall("jsonb_build_object('consumed_source_id', $3::text)");
    expect(mark![1][0]).toBe('entry-2');
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
  });

  it('merges an as-needed Apple dose into a manual taken dose', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // no imported row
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
      }) // nearby manual row
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', source_id: null }],
      }) // marker update
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await upsertSyncedEntry('user-1', {
      ...syncedDose,
      status: 'prn_taken',
      taken_at: '2026-12-13T08:03:00.000Z',
    });

    expect(result).toEqual({ id: 'entry-1', source_id: null });
    const mark = findCall("jsonb_build_object('consumed_source_id', $3::text)");
    // The guard rechecks the manual row's own status, not the Apple one.
    expect(mark![1][3]).toBe('taken');
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
  });

  it('imports a dose when the nearest manual one is outside ten minutes', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // no imported row
      .mockResolvedValueOnce({ rows: [] }) // no manual dose within ten minutes
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-2', source_id: 'dose-uuid-1' }],
      }); // INSERT

    const result = await upsertSyncedEntry('user-1', {
      ...syncedDose,
      taken_at: '2026-12-13T08:30:00.000Z',
    });

    expect(result).toEqual({ id: 'entry-2', source_id: 'dose-uuid-1' });
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });
});

describe('a dose whose time was only assumed', () => {
  const noon = '2026-12-13T12:00:00.000Z';
  const assumed = { assumed_taken_at: noon };

  it('is added next to an imported dose near that time', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM medications m')) return { rows: [medicationRow] };
      if (sql.includes('SELECT id, medication_id, status, taken_at')) {
        return {
          rows: [
            { ...syncedDose, id: 'imported', taken_at: '2026-12-13T12:03:00Z' },
          ],
        };
      }
      if (sql.includes('INSERT INTO medication_entries')) {
        return { rows: [{ id: 'new' }] };
      }
      return { rows: [] };
    });
    const entry = await createEntry('user-1', {
      ...manualDose,
      taken_at: noon,
      custom_fields: assumed,
    });
    expect(entry).toEqual({ id: 'new' });
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
  });

  it.each([
    ['does not take an imported dose near it', noon, 'imported'],
    ['matches again once a real time is set', '2026-12-13T12:05:00Z', 'manual'],
  ])('%s', async (_name, takenAt, expected) => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id, medication_id, status, taken_at')) {
        return {
          rows: [
            {
              ...manualDose,
              id: 'manual',
              taken_at: new Date(takenAt),
              custom_fields: assumed,
            },
          ],
        };
      }
      if (sql.includes('UPDATE medication_entries')) {
        return { rows: [{ id: 'manual' }] };
      }
      if (sql.includes('INSERT INTO medication_entries')) {
        return { rows: [{ id: 'imported' }] };
      }
      return { rows: [] };
    });
    const entry = await upsertSyncedEntry('user-1', {
      ...syncedDose,
      taken_at: '2026-12-13T12:03:00.000Z',
    });
    expect(entry).toEqual({ id: expected });
  });
});
