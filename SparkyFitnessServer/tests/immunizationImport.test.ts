import {
  immunizationImportBody,
  immunizationImportProblem,
  isStillRecorded,
  planImmunizationImport,
  type ImmunizationScanRecord,
} from '@workspace/shared';
import { describe, expect, it } from 'vitest';

const record = (
  over: Partial<ImmunizationScanRecord> = {}
): ImmunizationScanRecord => ({
  vaccine_name: 'Tdap',
  administered_on: '2025-05-04',
  dose_number: 2,
  lot_number: 'AB1',
  administered_by: 'Clinic',
  site: null,
  already_recorded: false,
  ...over,
});
const row = (over: Partial<ImmunizationScanRecord> = {}) =>
  planImmunizationImport([record(over)])[0]!;

describe('immunization import review', () => {
  it('starts only clear, new vaccines included', () => {
    expect(row().included).toBe(true);
    expect(row({ already_recorded: true }).included).toBe(false);
    expect(row({ administered_on: null }).included).toBe(false);
    expect(row({ review_reasons: ['hard_to_read'] }).included).toBe(false);
  });

  it('names what stops a row from being saved', () => {
    const today = '2026-12-27';
    expect(immunizationImportProblem(row(), today)).toBeNull();
    expect(immunizationImportProblem({ ...row(), name: ' ' }, today)).toBe(
      'name'
    );
    expect(
      immunizationImportProblem(row({ administered_on: null }), today)
    ).toBe('date');
    expect(
      immunizationImportProblem({ ...row(), date: '2026-12-28' }, today)
    ).toBe('future');
  });

  it('drops the already recorded mark once the row is edited', () => {
    const recorded = row({ already_recorded: true });
    expect(isStillRecorded(recorded)).toBe(true);
    expect(isStillRecorded({ ...recorded, date: '2025-05-05' })).toBe(false);
  });

  it('saves the edited values of the included rows, without the review marks', () => {
    const marked = row({ review_reasons: ['out_of_order'] });
    const body = immunizationImportBody([
      { ...marked, included: true, name: ' Boostrix ', date: '2025-05-05' },
      { ...row(), included: false },
    ]);
    expect(body).toEqual({
      records: [
        {
          vaccine_name: 'Boostrix',
          administered_on: '2025-05-05',
          dose_number: 2,
          lot_number: 'AB1',
          administered_by: 'Clinic',
          site: null,
        },
      ],
    });
  });
});
