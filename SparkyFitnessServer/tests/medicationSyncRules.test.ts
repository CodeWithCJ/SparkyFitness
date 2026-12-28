import { describe, expect, it } from 'vitest';
import {
  doseStatusFamily,
  isDuplicateOfSyncedDose,
  isManualDuplicateOfSyncedDose,
  isSyncedDose,
  SYNCED_DOSE_MERGE_WINDOW_MINUTES,
  SYNCED_MEDICATION_SOURCE,
} from '@workspace/shared';

const synced = {
  medication_id: 'med-1',
  status: 'taken',
  taken_at: '2026-12-13T08:00:00.000Z',
  source: SYNCED_MEDICATION_SOURCE,
};

describe('doseStatusFamily', () => {
  it('treats taken and prn_taken as the same family', () => {
    expect(doseStatusFamily('taken')).toBe('taken');
    expect(doseStatusFamily('prn_taken')).toBe('taken');
    expect(doseStatusFamily('skipped')).toBe('skipped');
    expect(doseStatusFamily('snoozed')).toBe('snoozed');
  });

  it('returns null for a status it does not know', () => {
    expect(doseStatusFamily('future_status')).toBeNull();
  });
});

describe('isDuplicateOfSyncedDose', () => {
  it('uses a ten-minute window', () => {
    expect(SYNCED_DOSE_MERGE_WINDOW_MINUTES).toBe(10);
  });

  it('matches a manual dose inside the window', () => {
    expect(
      isDuplicateOfSyncedDose(synced, [
        {
          medication_id: 'med-1',
          status: 'taken',
          taken_at: '2026-12-13T08:09:59.000Z',
          source: 'manual',
        },
      ])
    ).toBe(true);
  });

  it('keeps a manual dose outside the window', () => {
    expect(
      isDuplicateOfSyncedDose(synced, [
        {
          medication_id: 'med-1',
          status: 'taken',
          taken_at: '2026-12-13T08:10:01.000Z',
          source: 'manual',
        },
      ])
    ).toBe(false);
  });

  it('ignores a manual dose of another medication', () => {
    expect(
      isDuplicateOfSyncedDose(synced, [
        {
          medication_id: 'med-2',
          status: 'taken',
          taken_at: '2026-12-13T08:01:00.000Z',
          source: 'manual',
        },
      ])
    ).toBe(false);
  });

  it('ignores a different family, such as skipped', () => {
    expect(
      isDuplicateOfSyncedDose(synced, [
        {
          medication_id: 'med-1',
          status: 'skipped',
          taken_at: '2026-12-13T08:01:00.000Z',
          source: 'manual',
        },
      ])
    ).toBe(false);
  });

  it('ignores a row from the same health store', () => {
    expect(
      isDuplicateOfSyncedDose(synced, [
        {
          medication_id: 'med-1',
          status: 'taken',
          taken_at: '2026-12-13T08:01:00.000Z',
          source: SYNCED_MEDICATION_SOURCE,
        },
      ])
    ).toBe(false);
  });

  it('accepts Date values as well as ISO strings', () => {
    expect(
      isDuplicateOfSyncedDose(
        { ...synced, taken_at: new Date('2026-12-13T08:00:00.000Z') },
        [
          {
            medication_id: 'med-1',
            status: 'taken',
            taken_at: new Date('2026-12-13T08:02:00.000Z'),
            source: 'manual',
          },
        ]
      )
    ).toBe(true);
  });

  it('never matches on an unparsable time', () => {
    expect(
      isDuplicateOfSyncedDose({ ...synced, taken_at: 'not-a-date' }, [
        {
          medication_id: 'med-1',
          status: 'taken',
          taken_at: '2026-12-13T08:00:00.000Z',
          source: 'manual',
        },
      ])
    ).toBe(false);
  });
});

describe('isManualDuplicateOfSyncedDose', () => {
  const manual = {
    medication_id: 'med-1',
    status: 'taken',
    taken_at: '2026-12-13T08:00:00.000Z',
    source: 'manual',
  };

  it('matches an imported dose inside the window', () => {
    expect(
      isManualDuplicateOfSyncedDose(manual, [
        {
          medication_id: 'med-1',
          status: 'taken',
          taken_at: '2026-12-13T08:05:00.000Z',
          source: SYNCED_MEDICATION_SOURCE,
        },
      ])
    ).toBe(true);
  });

  it('keeps an imported dose outside the window', () => {
    expect(
      isManualDuplicateOfSyncedDose(manual, [
        {
          medication_id: 'med-1',
          status: 'taken',
          taken_at: '2026-12-13T08:10:01.000Z',
          source: SYNCED_MEDICATION_SOURCE,
        },
      ])
    ).toBe(false);
  });

  it('never matches a manual row', () => {
    expect(
      isManualDuplicateOfSyncedDose(manual, [
        {
          medication_id: 'med-1',
          status: 'taken',
          taken_at: '2026-12-13T08:01:00.000Z',
          source: 'manual',
        },
      ])
    ).toBe(false);
  });

  it('ignores a different family or medication', () => {
    expect(
      isManualDuplicateOfSyncedDose(manual, [
        {
          medication_id: 'med-1',
          status: 'skipped',
          taken_at: '2026-12-13T08:01:00.000Z',
          source: SYNCED_MEDICATION_SOURCE,
        },
        {
          medication_id: 'med-2',
          status: 'taken',
          taken_at: '2026-12-13T08:01:00.000Z',
          source: SYNCED_MEDICATION_SOURCE,
        },
      ])
    ).toBe(false);
  });

  it('matches prn_taken against taken', () => {
    expect(
      isManualDuplicateOfSyncedDose({ ...manual, status: 'prn_taken' }, [
        {
          medication_id: 'med-1',
          status: 'taken',
          taken_at: '2026-12-13T08:02:00.000Z',
          source: SYNCED_MEDICATION_SOURCE,
        },
      ])
    ).toBe(true);
  });
});

describe('isSyncedDose', () => {
  it('recognises the stored provider source only', () => {
    expect(isSyncedDose({ source: SYNCED_MEDICATION_SOURCE })).toBe(true);
    expect(isSyncedDose({ source: 'manual' })).toBe(false);
    expect(isSyncedDose({ source: null })).toBe(false);
  });
});
