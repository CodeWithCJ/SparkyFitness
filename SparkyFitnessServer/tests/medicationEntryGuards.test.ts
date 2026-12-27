import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { getClient, signedInUserIdOr } from '../db/poolManager.js';
import {
  createEntry,
  deleteEntry,
  deleteSyncedEntry,
  slotDecisionRowForGuard,
  updateEntry,
  upsertSyncedEntry,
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

// The guard read a status-carrying update performs: schedule-less and
// non-supplement, so neither the diary nor the slot-governing guard
// fires and the write proceeds exactly as before the guards existed.
const plainGuardRow = {
  medication_id: 'med-1',
  schedule_id: null,
  entry_date: '2026-12-21',
  nutrients_snapshot: null,
  is_supplement: false,
};

describe('updateEntry expected_status precondition', () => {
  it('rejects the write when the stored status moved on', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [plainGuardRow] }) // guard read: ungated
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // UPDATE: status no longer matches
      .mockResolvedValueOnce({ rows: [{}], rowCount: 1 }) // row still exists
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK (conflict)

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
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [plainGuardRow] }) // guard read: ungated
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'taken' }],
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await updateEntry('user-1', 'entry-1', {
      status: 'taken',
      expected_status: 'snoozed',
    });

    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    expect(findCall('UPDATE medication_entries')?.[0]).toContain(
      'AND status = $4'
    );
    // A successful precondition write needs no existence probe (the guard
    // read is not one: it only decides whether the write is gated).
    expect(query).toHaveBeenCalledTimes(6);
  });

  it('answers not-found (not conflict) when the row vanished', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // lock-key pre-read: row missing, no lock
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // guard read: row missing, guards skip
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // UPDATE
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // existence check
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    const result = await updateEntry('user-1', 'entry-1', {
      status: 'taken',
      expected_status: 'snoozed',
    });

    expect(result).toBeNull();
  });

  it('keeps the unconditional update when no precondition was sent', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [plainGuardRow] }) // guard read: ungated
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // UPDATE: row missing
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    const result = await updateEntry('user-1', 'entry-1', { status: 'taken' });

    expect(result).toBeNull();
    const update = findCall('UPDATE medication_entries');
    expect(update?.[0]).not.toContain('AND status = $');
    // No existence probe: a plain missing row stays a plain not-found.
    expect(query).toHaveBeenCalledTimes(6);
  });

  it('rechecks the observed day and slot, not just the status', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [plainGuardRow] }) // guard read: ungated
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // UPDATE: day/slot moved
      .mockResolvedValueOnce({ rows: [{}], rowCount: 1 }) // row still exists
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK (conflict)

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
      true,
      null,
      null,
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
      rows: [
        {
          status: 'snoozed',
          is_supplement: true,
          is_supplement_current: true,
          schedule_type: 'standard',
        },
      ],
    });

    const row = await slotDecisionRowForGuard(
      'user-1',
      'med-1',
      'sched-1',
      '2026-12-21'
    );

    expect(row).toEqual({
      status: 'snoozed',
      is_supplement: true,
      is_supplement_current: true,
      schedule_type: 'standard',
    });
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    // The gate must inspect the SAME row the replay transitions: newest
    // first, synced imports excluded, prn excluded. A governing terminal
    // row sorts first - when one exists the write returns it and completes
    // no snooze, so the gate must not inspect past it.
    expect(sql).toContain("ORDER BY (me.status IN ('taken', 'skipped')) DESC");
    expect(sql).toContain('me.created_at DESC');
    expect(sql).toContain('(me.source IS NULL OR me.source <> $5)');
    expect(sql).toContain("me.status <> 'prn_taken'");
    // The gate distinguishes a PRN schedule (a fresh insert carries only
    // the current flag) from a real transition (the historical test).
    expect(sql).toContain('ms.schedule_type_id AS schedule_type');
    expect(sql).toContain(
      'LEFT JOIN medication_schedules ms ON ms.id = me.schedule_id'
    );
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
      .mockResolvedValueOnce({
        rows: [{ '?column?': 1 }],
        rowCount: 1,
      }) // family: diary granted (top-level check)
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'snoozed' }], // slot is deferred
      })
      .mockResolvedValueOnce({
        rows: [{ '?column?': 1 }],
        rowCount: 1,
      }) // family: diary granted (transition check)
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

describe('createEntry slot races', () => {
  it('returns a skip committed after the governing check instead of completing a newer snooze', async () => {
    // A named skip can be recorded while the POST is in flight. The replay
    // reads terminal rows first, so the governing skip wins and the
    // coexisting snooze stays untouched - no second terminal decision.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-9', status: 'skipped' }], // replay: terminal first
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', scheduledManualDose);

    expect(result).toEqual({ id: 'entry-9', status: 'skipped' });
    expect(
      findCall("ORDER BY (status IN ('taken', 'skipped')) DESC")
    ).toBeDefined();
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
  });

  it('answers the conflict when the transition loses the race to a remaining snooze', async () => {
    // The refreshed read used to resolve with the leftover snooze as a
    // success, so a reminder caller retired the action while the dose
    // stayed snoozed and queue replay could never finish it. The slot is
    // not definitively decided: answer the conflict so the caller keeps
    // the action.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'snoozed' }], // slot is deferred
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // guarded transition lost
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-2', status: 'snoozed' }], // another snooze remains
      })
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(createEntry('user-1', scheduledManualDose)).rejects.toThrow(
      MedicationEntryConflictError
    );
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
  });

  it('returns the governing terminal row when the transition refresh finds one', async () => {
    // The definitive-result case: another writer decided the slot while
    // this transition raced, and the terminal-first refresh returns that
    // decision as the POST's result.
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [medicationRow] }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced doses
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'snoozed' }], // slot is deferred
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // guarded transition lost
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-9', status: 'skipped' }], // refresh: terminal won
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await createEntry('user-1', scheduledManualDose);

    expect(result).toEqual({ id: 'entry-9', status: 'skipped' });
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
  });
});

describe('diary gate in the shared write (create + update)', () => {
  // Same actor idiom as the transition-gate suite: default to the account
  // acting for itself so the access check short-circuits without a family
  // query, and let each delegate test override it.
  beforeEach(() => {
    vi.mocked(signedInUserIdOr).mockImplementation((userId: string) => userId);
  });

  const supplementMedicationRow = { ...medicationRow, is_supplement: true };
  const guardRead = {
    medication_id: 'med-1',
    schedule_id: null,
    entry_date: '2026-12-21',
    nutrients_snapshot: null,
    is_supplement: false,
  };

  it('refuses a plain supplement log without diary access before any write', async () => {
    // The shared write's own boundary: a medications-only delegate reaches
    // createEntry through the chat tools, with no route middleware in
    // front. The top-level check refuses before the governing read, the
    // merge scan, or the INSERT.
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [supplementMedicationRow], // medication lookup
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // family: no diary grant

    await expect(createEntry('user-1', scheduledManualDose)).rejects.toThrow(
      MedicationEntryDiaryAccessError
    );
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
  });

  it('refuses a counted status on a supplement without diary access', async () => {
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [{ ...guardRead, is_supplement: true }], // guard read
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // family: no diary grant
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      updateEntry('user-1', 'entry-1', { status: 'taken' })
    ).rejects.toThrow(MedicationEntryDiaryAccessError);
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
  });

  it('refuses when only the stored snapshot carries the nutrition', async () => {
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [{ ...guardRead, nutrients_snapshot: { calories: 10 } }], // guard read
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // family: no diary grant
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      updateEntry('user-1', 'entry-1', { status: 'prn_taken' })
    ).rejects.toThrow(MedicationEntryDiaryAccessError);
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
  });

  it('refuses to un-count a counted supplement dose without diary access', async () => {
    // Marking a taken supplement dose skipped takes its nutrients back
    // out of the owner's totals - the diary boundary fires on the way
    // out, not only on the way in.
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [{ ...guardRead, status: 'taken', is_supplement: true }], // guard read: stored counted dose
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // family: no diary grant
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      updateEntry('user-1', 'entry-1', { status: 'skipped' })
    ).rejects.toThrow(MedicationEntryDiaryAccessError);
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
  });

  it('lets the account un-count a counted supplement dose', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [{ ...guardRead, status: 'taken', is_supplement: true }], // guard read: stored counted dose
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'skipped' }], // UPDATE
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await updateEntry('user-1', 'entry-1', {
      status: 'skipped',
    });

    expect(result).toMatchObject({ status: 'skipped' });
    expect(findCall('family_access')).toBeUndefined();
  });

  it('lets the account set a counted supplement status without a family check', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [{ ...guardRead, is_supplement: true }], // guard read
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'taken' }], // UPDATE
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await updateEntry('user-1', 'entry-1', { status: 'taken' });

    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    expect(findCall('family_access')).toBeUndefined();
  });

  it('leaves a delegate snoozing a supplement dose ungated', async () => {
    // A snooze stores no counted nutrition and governs no slot: the
    // diary boundary must not over-fire here.
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [{ ...guardRead, is_supplement: true }], // guard read
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'snoozed' }], // UPDATE
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await updateEntry('user-1', 'entry-1', {
      status: 'snoozed',
    });

    expect(result).toEqual({ id: 'entry-1', status: 'snoozed' });
    expect(findCall('family_access')).toBeUndefined();
  });

  it('refuses a date-only move of a counted supplement dose without diary access', async () => {
    // The chat update_entry tool reaches the repository without the REST
    // gate: moving a stored counted supplement dose to a new day carries
    // its nutrition there, so the boundary must fire on the move too.
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            ...guardRead,
            status: 'taken',
            entry_date: '2026-12-20',
            is_supplement: true,
          },
        ], // guard read: stored counted supplement
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // family: no diary grant
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      updateEntry('user-1', 'entry-1', { entry_date: '2026-12-21' })
    ).rejects.toThrow(MedicationEntryDiaryAccessError);
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
  });

  it('lets the account move its counted supplement dose to a new day', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            ...guardRead,
            status: 'taken',
            entry_date: '2026-12-20',
            is_supplement: true,
          },
        ], // guard read: stored counted supplement
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'taken' }], // UPDATE
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await updateEntry('user-1', 'entry-1', {
      entry_date: '2026-12-21',
    });

    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    // Identity actor: the diary check short-circuits, no family query.
    expect(findCall('family_access')).toBeUndefined();
  });
});

describe('slot governing decision on the update path', () => {
  beforeEach(() => {
    vi.mocked(signedInUserIdOr).mockImplementation((userId: string) => userId);
  });

  const scheduledGuardRead = {
    medication_id: 'med-1',
    schedule_id: 'sched-1',
    entry_date: '2026-12-21',
    nutrients_snapshot: null,
    is_supplement: false,
  };

  it('refuses a terminal re-mark when another row governs the slot', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [scheduledGuardRead] }) // guard read
      .mockResolvedValueOnce({ rows: [{ schedule_type_id: 'standard' }] }) // schedule type
      .mockResolvedValueOnce({ rows: [{}], rowCount: 1 }) // slot already governed
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      updateEntry('user-1', 'entry-1', { status: 'taken' })
    ).rejects.toThrow(MedicationEntryConflictError);
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
    const governed = findCall('id <> $6');
    expect(governed?.[1]).toEqual([
      'user-1',
      'med-1',
      'sched-1',
      '2026-12-21',
      'apple_health',
      'entry-1',
    ]);
  });

  it('writes the terminal re-mark when no other row governs the slot', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [scheduledGuardRead] }) // guard read
      .mockResolvedValueOnce({ rows: [{ schedule_type_id: 'standard' }] }) // schedule type
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // slot not governed
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'taken' }], // UPDATE
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await updateEntry('user-1', 'entry-1', { status: 'taken' });

    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    expect(findCall('UPDATE medication_entries')).toBeDefined();
  });

  it('lets a PRN schedule keep its second terminal intake', async () => {
    // PRN schedules legitimately hold several intakes per day: a second
    // terminal row there is not an ambiguous slot decision, so the guard
    // resolves the schedule type and stands down.
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [scheduledGuardRead] }) // guard read
      .mockResolvedValueOnce({ rows: [{ schedule_type_id: 'prn' }] }) // schedule type
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'taken' }], // UPDATE
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await updateEntry('user-1', 'entry-1', { status: 'taken' });

    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    expect(findCall('id <> $6')).toBeUndefined();
  });

  it('detaches from a schedule without guarding the slot it leaves', async () => {
    // An explicit schedule_id: null is a detach, not an omission: the
    // guard must not inspect the OLD slot the write is leaving.
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [{ ...scheduledGuardRead }], // still attached to sched-1
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'taken' }], // UPDATE
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await updateEntry('user-1', 'entry-1', {
      schedule_id: null,
      status: 'taken',
    });

    expect(result).toEqual({ id: 'entry-1', status: 'taken' });
    // Effective schedule is null (the detach target): no type read, no
    // governed check on the old slot, and the UPDATE writes NULL.
    expect(findCall('schedule_type_id')).toBeUndefined();
    expect(findCall('id <> $6')).toBeUndefined();
    const update = findCall('UPDATE medication_entries');
    expect(update?.[1]).toContain(null);
  });

  it('refuses a date-only move onto a governed destination slot', async () => {
    // The row already holds a terminal decision; moving it (no status in
    // the request) onto a day whose slot is governed would pile a second
    // terminal row onto that slot.
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            medication_id: 'med-1',
            schedule_id: 'sched-1',
            entry_date: '2026-12-20',
            status: 'taken',
            nutrients_snapshot: null,
            is_supplement: false,
          },
        ], // guard read: stored terminal decision
      })
      .mockResolvedValueOnce({ rows: [{ schedule_type_id: 'standard' }] }) // schedule type
      .mockResolvedValueOnce({ rows: [{}], rowCount: 1 }) // destination governed
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      updateEntry('user-1', 'entry-1', { entry_date: '2026-12-21' })
    ).rejects.toThrow(MedicationEntryConflictError);
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
    // The check must look at the DESTINATION day, not the stored one.
    const governed = findCall('id <> $6');
    expect(governed?.[1]).toEqual([
      'user-1',
      'med-1',
      'sched-1',
      '2026-12-21',
      'apple_health',
      'entry-1',
    ]);
  });

  it('lets a date-only move through when the destination slot is free', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            medication_id: 'med-1',
            schedule_id: 'sched-1',
            entry_date: '2026-12-20',
            status: 'taken',
            nutrients_snapshot: null,
            is_supplement: false,
          },
        ], // guard read: stored terminal decision
      })
      .mockResolvedValueOnce({ rows: [{ schedule_type_id: 'standard' }] }) // schedule type
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // destination free
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', status: 'taken', entry_date: '2026-12-21' }], // UPDATE
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await updateEntry('user-1', 'entry-1', {
      entry_date: '2026-12-21',
    });

    expect(result).toMatchObject({ entry_date: '2026-12-21' });
    // The stored decision rides along: no status was sent, so the row
    // keeps 'taken' while the day moves.
    expect(findCall('UPDATE medication_entries')?.[1]).toContain('2026-12-21');
  });

  it('refuses a schedule-only move onto a governed destination slot', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rowCount: 1, rows: [{}] }) // schedule owned
      .mockResolvedValueOnce({
        rows: [
          {
            medication_id: 'med-1',
            schedule_id: 'sched-1',
            entry_date: '2026-12-21',
            status: 'taken',
            nutrients_snapshot: null,
            is_supplement: false,
          },
        ], // guard read: stored terminal decision
      })
      .mockResolvedValueOnce({ rows: [{ schedule_type_id: 'standard' }] }) // schedule type
      .mockResolvedValueOnce({ rows: [{}], rowCount: 1 }) // destination governed
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      updateEntry('user-1', 'entry-1', { schedule_id: 'sched-2' })
    ).rejects.toThrow(MedicationEntryConflictError);
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
  });

  it('checks the destination day when the move carries an explicit status', async () => {
    // The requested decision takes precedence over the stored one, and
    // the governing check still looks at the destination day.
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            medication_id: 'med-1',
            schedule_id: 'sched-1',
            entry_date: '2026-12-20',
            status: 'snoozed',
            nutrients_snapshot: null,
            is_supplement: false,
          },
        ], // guard read: stored snooze
      })
      .mockResolvedValueOnce({ rows: [{ schedule_type_id: 'standard' }] }) // schedule type
      .mockResolvedValueOnce({ rows: [{}], rowCount: 1 }) // destination governed
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      updateEntry('user-1', 'entry-1', {
        entry_date: '2026-12-21',
        status: 'taken',
      })
    ).rejects.toThrow(MedicationEntryConflictError);
    expect(findCall('UPDATE medication_entries')).toBeUndefined();
  });
});

describe('supplement diary access on delete', () => {
  // Same actor idiom as the diary-gate suites: default to the account
  // acting for itself so the access check short-circuits without a
  // family query, and let each delegate test override it.
  beforeEach(() => {
    vi.mocked(signedInUserIdOr).mockImplementation((userId: string) => userId);
  });

  it('refuses to delete a counted supplement dose without diary access', async () => {
    // Deleting a counted supplement dose takes its nutrients out of the
    // owner's totals; the chat delete tool reaches deleteEntry without
    // the REST gate, so the boundary lives in the shared write.
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            status: 'taken',
            nutrients_snapshot: null,
            is_supplement: true,
          },
        ], // guard read: counted supplement row
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // family: no diary grant
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(deleteEntry('user-1', 'entry-1')).rejects.toThrow(
      MedicationEntryDiaryAccessError
    );
    expect(findCall('DELETE FROM medication_entries')).toBeUndefined();
  });

  it('lets the account delete a counted supplement dose', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            status: 'taken',
            nutrients_snapshot: null,
            is_supplement: true,
          },
        ], // guard read: counted supplement row
      })
      .mockResolvedValueOnce({ rows: [{ id: 'entry-1' }], rowCount: 1 }) // DELETE
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    await expect(deleteEntry('user-1', 'entry-1')).resolves.toBe(true);
    expect(findCall('family_access')).toBeUndefined();
  });

  it('deletes an uncounted row without the diary gate', async () => {
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            status: 'snoozed',
            nutrients_snapshot: null,
            is_supplement: true,
          },
        ], // guard read: deferred supplement row
      })
      .mockResolvedValueOnce({ rows: [{ id: 'entry-1' }], rowCount: 1 }) // DELETE
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    await expect(deleteEntry('user-1', 'entry-1')).resolves.toBe(true);
    expect(findCall('family_access')).toBeUndefined();
  });

  it('answers false for a missing entry without opening the gate', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // lock-key pre-read: entry unknown
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // guard read: nothing to gate
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // DELETE
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    await expect(deleteEntry('user-1', 'entry-1')).resolves.toBe(false);
  });
});

// A supplement dose imported from the health store: the sync carries the
// supplement's nutrient payload, so the diary boundary applies to it.
const syncedSupplementDose = {
  medication_id: 'med-1',
  status: 'taken',
  taken_at: '2026-12-13T08:03:00.000Z',
  scheduled_for: '2026-12-13T08:00:00.000Z',
  entry_date: '2026-12-13',
  med_name_snapshot: 'Multivitamin',
  dose_amount_snapshot: 1,
  dose_amount_from_provider: false,
  dose_unit_snapshot: 'capsule',
  dose_unit_from_provider: false,
  nutrients_snapshot: { calories: 10 },
  notes: null,
  source: 'apple_health',
  source_id: 'dose-uuid-1',
};

describe('supplement diary access on health-store sync upserts', () => {
  // The health-data route authenticates like any other request, so a
  // delegate who context-switched into the owner's account (any
  // medications grant allows it) reaches upsertSyncedEntry as the owner:
  // the boundary lives in the shared write, not only in the route.
  beforeEach(() => {
    vi.mocked(signedInUserIdOr).mockImplementation((userId: string) => userId);
  });

  it('refuses to import a counted supplement dose without diary access', async () => {
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // no imported row yet
      .mockResolvedValueOnce({ rows: [] }) // no nearby manual dose
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // family: no diary grant
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      upsertSyncedEntry('user-1', syncedSupplementDose)
    ).rejects.toThrow(MedicationEntryDiaryAccessError);
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
    expect(findCall('family_access')).toBeDefined();
  });

  it('lets the account import a counted supplement dose', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // no imported row yet
      .mockResolvedValueOnce({ rows: [] }) // no nearby manual dose
      .mockResolvedValueOnce({ rows: [{ id: 'entry-1' }] }) // INSERT
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    await expect(
      upsertSyncedEntry('user-1', syncedSupplementDose)
    ).resolves.toEqual({ id: 'entry-1' });
    expect(findCall('family_access')).toBeUndefined();
  });

  it('refuses to move a counted supplement dose out of the counted state', async () => {
    // A re-sync delivering a non-counted status for a previously counted
    // imported dose takes its nutrients back out of the owner's totals,
    // which is as much a diary write as adding them.
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            source_id: 'dose-uuid-1',
            status: 'taken',
            nutrients_snapshot: { calories: 10 },
          },
        ], // the imported row the upsert would update
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // family: no diary grant
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      upsertSyncedEntry('user-1', {
        ...syncedSupplementDose,
        status: 'skipped',
      })
    ).rejects.toThrow(MedicationEntryDiaryAccessError);
    expect(findCall('INSERT INTO medication_entries')).toBeUndefined();
  });

  it('imports a non-counted supplement dose without the diary gate', async () => {
    // A skipped imported dose stores no counted nutrition: the day's
    // totals are untouched, so no boundary is crossed.
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // no imported row yet
      .mockResolvedValueOnce({ rows: [] }) // no nearby manual dose
      .mockResolvedValueOnce({ rows: [{ id: 'entry-2' }] }) // INSERT
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    await expect(
      upsertSyncedEntry('user-1', {
        ...syncedSupplementDose,
        status: 'skipped',
      })
    ).resolves.toEqual({ id: 'entry-2' });
    expect(findCall('family_access')).toBeUndefined();
  });
});

describe('supplement diary access on health-store sync deletes', () => {
  beforeEach(() => {
    vi.mocked(signedInUserIdOr).mockImplementation((userId: string) => userId);
  });

  it('refuses to delete a synced counted supplement dose without diary access', async () => {
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            status: 'taken',
            nutrients_snapshot: null,
            is_supplement: true,
          },
        ], // guard read: counted supplement row
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // family: no diary grant
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      deleteSyncedEntry('user-1', 'apple_health', 'dose-uuid-1')
    ).rejects.toThrow(MedicationEntryDiaryAccessError);
    expect(findCall('DELETE FROM medication_entries')).toBeUndefined();
  });

  it('lets the account delete a synced counted supplement dose', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            status: 'taken',
            nutrients_snapshot: null,
            is_supplement: true,
          },
        ], // guard read: counted supplement row
      })
      .mockResolvedValueOnce({ rows: [{ id: 'entry-1' }], rowCount: 1 }) // DELETE
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    await expect(
      deleteSyncedEntry('user-1', 'apple_health', 'dose-uuid-1')
    ).resolves.toBe(true);
    expect(findCall('family_access')).toBeUndefined();
  });

  it('deletes a synced uncounted row without the diary gate', async () => {
    vi.mocked(signedInUserIdOr).mockReturnValue('delegate-1');
    query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            status: 'snoozed',
            nutrients_snapshot: null,
            is_supplement: true,
          },
        ], // guard read: deferred supplement row
      })
      .mockResolvedValueOnce({ rows: [{ id: 'entry-1' }], rowCount: 1 }) // DELETE
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    await expect(
      deleteSyncedEntry('user-1', 'apple_health', 'dose-uuid-1')
    ).resolves.toBe(true);
    expect(findCall('family_access')).toBeUndefined();
  });

  it('answers false for a missing synced entry without opening the gate', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // lock-key pre-read: entry unknown
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // guard read: nothing to gate
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // DELETE
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    await expect(
      deleteSyncedEntry('user-1', 'apple_health', 'dose-uuid-1')
    ).resolves.toBe(false);
  });
});
