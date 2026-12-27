import type { MedicationDoseMark } from '@workspace/shared';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { markLabel, placeReportMarks } from '../../src/utils/customReportMarks';

const mark = (
  date: string,
  kind: 'start' | 'change' | 'stop',
  dose: string | null
): MedicationDoseMark => ({
  date,
  changes: [{ medicationId: 'a', name: 'Lisinopril', kind, dose }],
});

beforeAll(async () => {
  await initializeI18n('en');
});

it('words a start, a change and a stop', () => {
  const words = (m: MedicationDoseMark, named = false) =>
    markLabel(m, named, i18n.t);
  expect(words(mark('2026-01-01', 'start', '10 mg'))).toBe('Started 10 mg');
  expect(words(mark('2026-01-01', 'start', null))).toBe('Started');
  expect(words(mark('2026-01-01', 'change', '20 mg'), true)).toBe(
    'Lisinopril: Changed to 20 mg'
  );
  expect(words(mark('2026-01-01', 'stop', null))).toBe('Stopped');
});

it('places marks by day, keeps one in the last week and drops those outside', () => {
  const rows = [{ date: '2026-01-05' }, { date: '2026-01-12' }];
  const marks = ['2026-01-04', '2026-01-08', '2026-01-15', '2026-01-19'].map(
    (date) => mark(date, 'start', null)
  );
  expect(
    placeReportMarks(marks, rows, 'week', 1).map((m) => [m.mark.date, m.x])
  ).toEqual([
    ['2026-01-08', 3],
    ['2026-01-15', 7],
  ]);
  expect(placeReportMarks(marks, [], 'week', 1)).toEqual([]);
});
