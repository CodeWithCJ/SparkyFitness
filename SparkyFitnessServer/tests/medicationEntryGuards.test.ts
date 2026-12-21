import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { getClient, signedInUserIdOr } from '../db/poolManager.js';
import {
  createEntry,
  slotDecisionRowForGuard,
  updateEntry,
} from '../models/medicationEntryRepository.js';
import {
  MedicationEntryConflictError,
  MedicationEntryDiaryAccessError,
} from '../utils/medicationEntryErrors.js';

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

const findCall = (fragment: string): [string, unknown[]] | undefined =>
  query.mock.calls.find((call: unknown[]) =>
    String(call[0]).includes(fragment)
  ) as [string, unknown[]] | undefined;

const medicationRow = {
  name: 'Metformin',
  display_name: 'Metformin',
  dose_amount: 1,
  dose_unit: 'tablet',
  is_supplement: false,
  nutrients: null,
  schedule_found: 'sched-1',
};

// A manual, schedule-bound dose — the shape a mobile "log this dose" or a
// batch "mark all as taken" sends.
const scheduledManualDose = {
  medication_id: 'med-1',
  schedule_id: 'sched-1',
  status: 'taken' as const,
  taken_at: '2026-12-21T08:00:00.000Z',
  entry_date: '2026-12-21',
  source: 'manual',
};

describe('updateEntry expected_status precondition', () => {
  it('rejects the write when the stored status moved on', async () => {
    query
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // UPDATE: status no longer matches
      .mockResolvedValueOnce({ rows: [{}], rowCount: 1 }); // row still exists

    await expect(
      updateEntry('user-1', 'entry-1', {
        status: 'taken',
        expected_status: 'snoozed',
      })
    ).rejects.toThrow(MedicationEntryConflictError);

    const update = findCall('UPDATE medication_entries');
    expect(update).toBeDefined();
    // The precondition rides in the WHERE clause, rechecked at commit time.
    expect(update?.[0]).toContain('AND status = $4');
    expect(update?.[1][3]).toBe('snoozed');
  });

  it('writes when the stored status still matches', async () => {
    query.mockResolvedValueOnce({
      rows: [{ id: 'entry-1', status: 'taken' }],
    });

    const result = await updateEntry('user-1', 'entry-1', {
      status: 'taken',
      expected_status: 'snoozed',
    });

    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    expect(findCall('UPDATE medication_entries')?.[0]).toContain(
      'AND status = $4'
    );
    // A successful precondition write needs no existence probe.
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('answers not-found (not conflict) when the row vanished', async () => {
    query
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // UPDATE
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // existence check

    const result = await updateEntry('user-1', 'entry-1', {
      status: 'taken',
      expected_status: 'snoozed',
    });

    expect(result).toBeNull();
  });

  it('keeps the unconditional update when no precondition was sent', async () => {
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const result = await updateEntry('user-1', 'entry-1', { status: 'taken' });

    expect(result).toBeNull();
    const update = findCall('UPDATE medication_entries');
    expect(update?.[0]).not.toContain('AND status = $');
    // No existence probe: a plain missing row stays a plain not-found.
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('rechecks the observed day and slot, not just the status', async () => {
    query
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // UPDATE: day/slot moved
      .mockResolvedValueOnce({ rows: [{}], rowCount: 1 }); // row still exists

    await expect(
      updateEntry('user-1', 'entry-1', {
        status: 'taken',
        expected_status: 'snoozed',
        expected_entry_date: '2026-12-20',
        expected_schedule_id: null,
      })
    ).rejects.toThrow(MedicationEntryConflictError);

    const update = findCall('UPDATE medication_entries');
    expect(update?.[0]).toContain('AND status = $4');
    expect(update?.[0]).toContain('entry_date IS NOT DISTINCT FROM $5');
    expect(update?.[0]).toContain('schedule_id IS NOT DISTINCT FROM $6');
    expect(update?.[1][3]).toBe('snoozed');
    expect(update?.[1][4]).toBe('2026-12-20');
    expect(update?.[1][5]).toBeNull();
  });

  it('applies a stated expectation to an expected-only read (stale -> conflict)', async () => {
    query
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // SELECT with clauses
      .mockResolvedValueOnce({ rows: [{}], rowCount: 1 }); // row still exists

    await expect(
      updateEntry('user-1', 'entry-1', { expected_status: 'snoozed' })
    ).rejects.toThrow(MedicationEntryConflictError);

    const select = query.mock.calls[0] as [string, unknown[]];
    // The clauses ride in the read exactly as they ride in the write.
    expect(select[0]).toContain('AND status = $3');
    expect(select[1]).toEqual(['entry-1', 'user-1', 'snoozed']);
  });

  it('returns the row when an expected-only read still matches', async () => {
    query.mockResolvedValueOnce({
      rows: [{ id: 'entry-1', status: 'snoozed' }],
    });

    const result = await updateEntry('user-1', 'entry-1', {
      expected_status: 'snoozed',
    });

    expect(result).toEqual({ id: 'entry-1', status: 'snoozed' });
    // A matching expectation needs no existence probe.
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('answers not-found when an expected-only read finds nothing', async () => {
    query
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // SELECT with clauses
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // row vanished

    const result = await updateEntry('user-1', 'entry-1', {
      expected_status: 'snoozed',
    });

    expect(result).toBeNull();
  });

  it('keeps the unconditional read when no expectation was sent', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 'entry-1' }] });

    const result = await updateEntry('user-1', 'entry-1', {});

    expect(result).toEqual({ id: 'entry-1' });
    const select = query.mock.calls[0] as [string, unknown[]];
    expect(select[0]).not.toContain('AND status');
  });
});

describe('createEntry repeat-safe scheduled writes', () => {
  it('returns the stored terminal decision instead of inserting a second one', async () => {
    // The governing terminal check runs ahead of the import merge: a slot
    // that already carries a decision returns it untouched, whatever a
    // nearby imported row might otherwise have claimed.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'taken' }], // slot already decided
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', scheduledManualDose);

    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
    const decided = findCall("status IN ('taken', 'skipped')");
    expect(decided).toBeDefined();
    expect(decided![1][2]).toBe('sched-1');
    expect(decided![1][3]).toBe('2026-12-21');
  });

  it('completes a snoozed slot with a bare decision instead of replaying the snooze', async () => {
    // The reminder handler and a batch both POST a bare terminal decision
    // for the slot. Replaying the stored snooze would tell the caller the
    // dose was logged while the row keeps it deferred, so the snooze must
    // transition to the requested status under a guard.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'snoozed' }], // slot is deferred
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'taken' }], // guarded transition
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', scheduledManualDose);

    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    const transition = findCall(
      "WHERE id = $1 AND user_id = $4 AND status = 'snoozed'"
    );
    expect(transition).toBeDefined();
    expect(transition![0]).toContain(
      'taken_at = COALESCE($3::timestamptz, NOW())'
    );
    expect(transition![0]).toContain(
      'entry_date = COALESCE($5::date, CURRENT_DATE)'
    );
    expect(transition![0]).toContain('schedule_id = $6');
    expect(transition![1]).toEqual([
      'entry-1',
      'taken',
      '2026-12-21T08:00:00.000Z',
      'user-1',
      '2026-12-21',
      'sched-1',
    ]);
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
  });

  it('returns the stored truth when a concurrent write completed the snooze first', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'snoozed' }], // read as snoozed
      })
      .mockResolvedValueOnce({ rows: [] }) // transition: lost the race
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'skipped' }], // refreshed read
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', scheduledManualDose);

    expect(result).toEqual({ id: 'entry-1', status: 'skipped' });
  });

  it('does not transition a snooze when the request is not terminal', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'snoozed' }], // slot is deferred
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', {
      ...scheduledManualDose,
      status: 'snoozed',
    });

    expect(result).toEqual({ id: 'entry-1', status: 'snoozed' });
    expect(findCall("status = 'snoozed'")).toBeUndefined();
  });

  it('returns the governing terminal decision over a newer snooze and a nearby import', async () => {
    // A named skip and a newer snooze coexist (detailed creates bypass the
    // replay, and an update can set snoozed). The shared matcher governs
    // the slot by its terminal entry, so the bare decision returns the
    // skip untouched: it must not complete the snooze as taken, and it
    // must not claim a nearby imported row either. The merge scan is
    // deliberately left unmocked - reaching it fails the test.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-skip', status: 'skipped' }], // governing decision
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', scheduledManualDose);

    expect(result).toEqual({ id: 'entry-skip', status: 'skipped' });
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
  });

  it('inserts the requested decision when the row vanished under the transition', async () => {
    // The transition lost the race AND the refreshed slot read is empty:
    // the row moved to another day or slot, or was removed. The request
    // must not resolve with the stale snooze - the slot holds no matching
    // dose, so the decision is inserted.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'snoozed' }], // slot read as snoozed
      })
      .mockResolvedValueOnce({ rows: [] }) // transition: moved or removed
      .mockResolvedValueOnce({ rows: [] }) // refreshed slot read: empty
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-9', status: 'taken' }], // INSERT
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', scheduledManualDose);

    expect(result).toEqual({ id: 'entry-9', status: 'taken' });
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });

  it('inserts when the slot has no stored row yet', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({ rows: [] }) // slot replay check: empty
      .mockResolvedValueOnce({ rows: [{ id: 'entry-9', status: 'taken' }] }) // INSERT
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', scheduledManualDose);

    expect(result).toEqual({ id: 'entry-9', status: 'taken' });
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });

  it('does not replay for schedule-less or PRN logs', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-9', status: 'prn_taken' }], // INSERT
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', {
      medication_id: 'med-1',
      status: 'prn_taken',
      taken_at: '2026-12-21T08:00:00.000Z',
      entry_date: '2026-12-21',
      source: 'manual',
    });

    expect(result).toEqual({ id: 'entry-9', status: 'prn_taken' });
    // No slot to collide on: the replay check must not run, the insert stands.
    expect(findCall('COALESCE($4::date, CURRENT_DATE)')).toBeUndefined();
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });

  it('never replays a PRN request, even with a schedule id', async () => {
    // Web logs a PRN intake with the medication's prn schedule id; a second
    // intake the same day is a distinct dose, not a retry of the first.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-9', status: 'prn_taken' }], // second INSERT
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', {
      medication_id: 'med-1',
      schedule_id: 'prn-sched-1',
      status: 'prn_taken',
      taken_at: '2026-12-21T20:00:00.000Z',
      entry_date: '2026-12-21',
      source: 'manual',
    });

    expect(result).toEqual({ id: 'entry-9', status: 'prn_taken' });
    expect(findCall('COALESCE($4::date, CURRENT_DATE)')).toBeUndefined();
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });

  it('never replays a prn-typed schedule submitted with a plain status', async () => {
    // A caller can name the prn schedule while omitting the status, which
    // defaults to taken (the AI log tool does exactly that): a second
    // intake the same day is still a distinct dose, so the schedule's own
    // type - resolved server-side - keeps it out of the replay.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            ...medicationRow,
            schedule_found: 'prn-sched-1',
            schedule_type: 'prn',
          },
        ],
      }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-9', status: 'taken' }], // INSERT
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', {
      medication_id: 'med-1',
      schedule_id: 'prn-sched-1',
      status: 'taken',
      taken_at: '2026-12-21T20:00:00.000Z',
      entry_date: '2026-12-21',
      source: 'manual',
    });

    expect(result).toEqual({ id: 'entry-9', status: 'taken' });
    expect(findCall('COALESCE($4::date, CURRENT_DATE)')).toBeUndefined();
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });

  it('does not replay a submission carrying notes or dose details', async () => {
    // A distinct write (e.g. an AI tool logging with a note) keeps the base
    // insert behaviour even when the slot already has a stored row.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-9', status: 'taken' }], // INSERT
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', {
      ...scheduledManualDose,
      notes: 'logged from the chatbot with a note',
    });

    expect(result).toEqual({ id: 'entry-9', status: 'taken' });
    expect(findCall('COALESCE($4::date, CURRENT_DATE)')).toBeUndefined();
    expect(findCall('INSERT INTO medication_entries')).toBeDefined();
  });
});

describe('slotDecisionRowForGuard (diary gate row mirror)', () => {
  it('selects the newest non-synced row for the slot and day', async () => {
    query.mockResolvedValueOnce({
      rows: [{ status: 'snoozed', is_supplement: true }],
    });

    const row = await slotDecisionRowForGuard(
      'user-1',
      'med-1',
      'sched-1',
      '2026-12-21'
    );

    expect(row).toEqual({ status: 'snoozed', is_supplement: true });
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    // The gate must inspect the SAME row the replay transitions: newest
    // first, synced imports excluded, prn excluded. A governing terminal
    // row sorts first - when one exists the write returns it and completes
    // no snooze, so the gate must not inspect past it.
    expect(sql).toContain("ORDER BY (me.status IN ('taken', 'skipped')) DESC");
    expect(sql).toContain('me.created_at DESC');
    expect(sql).toContain('(me.source IS NULL OR me.source <> $5)');
    expect(sql).toContain("me.status <> 'prn_taken'");
    expect(params).toEqual([
      'user-1',
      'med-1',
      'sched-1',
      '2026-12-21',
      'apple_health',
    ]);
  });

  it('returns null when the slot holds nothing the write could transition', async () => {
    query.mockResolvedValueOnce({ rows: [] });

    const row = await slotDecisionRowForGuard('user-1', 'med-1', 'sched-1');

    expect(row).toBeNull();
    const [, params] = query.mock.calls[0] as [string, unknown[]];
    // No day from the request: the COALESCE in the query falls back to
    // the same expression the write uses.
    expect(params[3]).toBeNull();
  });
});

describe('createEntry supplement diary gate', () => {
  // The guard resolves its actor through the request context: default to the
  // account acting for itself so the access check short-circuits without a
  // family query, and let each delegate test override it.
  beforeEach(() => {
    vi.mocked(signedInUserIdOr).mockImplementation((userId: string) => userId);
  });

  const supplementMedicationRow = { ...medicationRow, is_supplement: true };

  it('refuses to complete a snoozed supplement dose without diary access', async () => {
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [supplementMedicationRow], // medication lookup
      })
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'snoozed' }], // slot is deferred
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // family: no diary grant
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(createEntry('user-1', scheduledManualDose)).rejects.toThrow(
      MedicationEntryDiaryAccessError
    );
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
  });

  it('completes the snoozed supplement dose when the delegate has diary access', async () => {
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [supplementMedicationRow], // medication lookup
      })
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'snoozed' }], // slot is deferred
      })
      .mockResolvedValueOnce({
        rows: [{ '?column?': 1 }],
        rowCount: 1,
      }) // family: diary granted
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'taken' }], // guarded transition
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', scheduledManualDose);
    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    expect(findCall('family_access')).toBeDefined();
  });

  it('applies the historical snapshot test when the supplement flag is gone', async () => {
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // flag no longer set
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'entry-1',
            status: 'snoozed',
            nutrients_snapshot: { calories: 10 }, // classified earlier
          },
        ], // slot is deferred and carries nutrition
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // family: no diary grant
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(createEntry('user-1', scheduledManualDose)).rejects.toThrow(
      MedicationEntryDiaryAccessError
    );
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
  });

  it('lets the account complete its own supplement dose without a family check', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [supplementMedicationRow], // medication lookup
      })
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'snoozed' }], // slot is deferred
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'taken' }], // guarded transition
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', scheduledManualDose);
    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    expect(findCall('family_access')).toBeUndefined();
  });
});
