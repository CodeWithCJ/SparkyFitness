import {
  doseEntryLookup,
  isDoseLogged,
  doseSlotStatus,
} from '../../src/utils/medications';
import type {
  MedicationDetail,
  MedicationEntry,
  MedicationEntryStatus,
} from '@workspace/shared';

function buildEntry(overrides: Partial<MedicationEntry> = {}): MedicationEntry {
  return {
    id: 'entry-1',
    user_id: 'user-1',
    medication_id: 'med-1',
    schedule_id: 'sched-1',
    status: 'taken',
    taken_at: '2026-07-28T09:05:00Z',
    scheduled_for: null,
    entry_date: '2026-07-28',
    med_name_snapshot: null,
    dose_amount_snapshot: null,
    dose_unit_snapshot: null,
    notes: null,
    source: 'manual',
    custom_fields: {},
    created_at: '2026-07-28T09:05:00Z',
    updated_at: '2026-07-28T09:05:00Z',
    ...overrides,
  };
}

// Two daily slots, 10:30 and 23:00, as in issue #4036. UTC keeps the times plain.
const TZ = 'UTC';
const DATE = '2026-07-28';
const twiceDaily = {
  id: 'med-1',
  is_active: true,
  schedules: [
    { id: 'sched-am', schedule_type_id: 'daily', time_of_day: '10:30' },
    { id: 'sched-pm', schedule_type_id: 'daily', time_of_day: '23:00' },
  ],
} as unknown as MedicationDetail;

const lookupFor = (entries: MedicationEntry[], meds = [twiceDaily]) =>
  doseEntryLookup(meds, entries, DATE, TZ);

describe('doseEntryLookup', () => {
  it('finds an entry logged against the slot', () => {
    const entry = buildEntry({ schedule_id: 'sched-am' });
    expect(lookupFor([entry])('med-1', 'sched-am')).toBe(entry);
    expect(lookupFor([entry])('med-1', 'sched-pm')).toBeUndefined();
  });

  it('gives a schedule-less morning entry to the morning slot only (#4036)', () => {
    const entry = buildEntry({
      schedule_id: null,
      taken_at: '2026-07-28T10:30:00Z',
    });
    const lookup = lookupFor([entry]);
    expect(lookup('med-1', 'sched-am')).toBe(entry);
    expect(lookup('med-1', 'sched-pm')).toBeUndefined();
  });

  it('gives a schedule-less late entry to the nearest slot', () => {
    const entry = buildEntry({
      schedule_id: null,
      taken_at: '2026-07-28T23:05:00Z',
    });
    const lookup = lookupFor([entry]);
    expect(lookup('med-1', 'sched-am')).toBeUndefined();
    expect(lookup('med-1', 'sched-pm')).toBe(entry);
  });

  it('never gives a PRN log a scheduled slot', () => {
    const lookup = lookupFor([
      buildEntry({ schedule_id: null, status: 'prn_taken' }),
    ]);
    expect(lookup('med-1', 'sched-am')).toBeUndefined();
    expect(lookup('med-1', 'sched-pm')).toBeUndefined();
  });

  it('ignores entries of another day', () => {
    const lookup = lookupFor([
      buildEntry({ schedule_id: 'sched-am', entry_date: '2026-07-27' }),
    ]);
    expect(lookup('med-1', 'sched-am')).toBeUndefined();
  });

  it('finds only entries that name the slot while the medications are unknown', () => {
    const named = buildEntry({ id: 'named', schedule_id: 'sched-pm' });
    const lookup = doseEntryLookup(
      undefined,
      [buildEntry({ schedule_id: null }), named],
      DATE,
      TZ
    );
    expect(lookup('med-1', 'sched-am')).toBeUndefined();
    expect(lookup('med-1', 'sched-pm')).toBe(named);
  });

  it('prefers a taken entry over a pending one for a reminder stored without a slot id', () => {
    const taken = buildEntry({ id: 'taken', schedule_id: null });
    const prn = buildEntry({
      id: 'prn',
      schedule_id: null,
      status: 'prn_taken',
    });
    const snoozed = buildEntry({
      id: 'snoozed',
      schedule_id: null,
      status: 'snoozed',
    });
    // Either order: a newer pending entry must not hide the completed one.
    expect(lookupFor([prn, taken])('med-1', null)).toBe(taken);
    expect(lookupFor([taken, prn])('med-1', null)).toBe(taken);
    expect(lookupFor([snoozed, taken])('med-1', null)).toBe(taken);
    expect(isDoseLogged(lookupFor([snoozed, taken]), 'med-1', null)).toBe(true);
    expect(isDoseLogged(lookupFor([prn]), 'med-1', null)).toBe(false);
  });

  it('finds a schedule-less entry for a reminder stored without a slot id', () => {
    const entry = buildEntry({ schedule_id: null });
    expect(lookupFor([entry])('med-1', null)).toBe(entry);
    expect(lookupFor([buildEntry()])('med-1', null)).toBeUndefined();
  });
});

describe('isDoseLogged', () => {
  it.each([['taken'], ['skipped']] as const)(
    'treats a %s entry as logged',
    (status) => {
      expect(
        isDoseLogged(
          lookupFor([buildEntry({ status, schedule_id: 'sched-am' })]),
          'med-1',
          'sched-am'
        )
      ).toBe(true);
    }
  );

  it.each([['snoozed'], ['prn_taken']] as MedicationEntryStatus[][])(
    'does not treat a %s entry as logged',
    (status) => {
      expect(
        isDoseLogged(
          lookupFor([buildEntry({ status, schedule_id: 'sched-am' })]),
          'med-1',
          'sched-am'
        )
      ).toBe(false);
    }
  );

  it('keeps the evening reminder after a schedule-less morning dose (#4036)', () => {
    const lookup = lookupFor([
      buildEntry({ schedule_id: null, taken_at: '2026-07-28T10:31:00Z' }),
    ]);
    expect(isDoseLogged(lookup, 'med-1', 'sched-am')).toBe(true);
    expect(isDoseLogged(lookup, 'med-1', 'sched-pm')).toBe(false);
  });
});

describe('doseSlotStatus', () => {
  it.each([
    ['taken', 'taken'],
    ['prn_taken', 'taken'],
    ['skipped', 'skipped'],
    ['snoozed', 'pending'],
  ] as [MedicationEntryStatus, string][])(
    'maps a %s entry to %s',
    (status, expected) => {
      expect(doseSlotStatus(buildEntry({ status }))).toBe(expected);
    }
  );

  it('maps no entry to pending', () => {
    expect(doseSlotStatus(undefined)).toBe('pending');
  });
});
