import { DEFAULT_CSV_FORMAT } from '@workspace/shared';
import {
  cycleCsvDay,
  detectCycleDateFormat,
  readCycleCsv,
} from '@/utils/cycleCsvImport';

describe('cycle CSV dates and columns (#1819)', () => {
  it.each([
    ['03/02/2026', 'dd/MM/yyyy', '2026-02-03'],
    ['03/02/2026', 'MM/dd/yyyy', '2026-03-02'],
    ['3.2.2026', 'dd.MM.yyyy', '2026-02-03'],
    ['Feb 03, 2026', 'MMM dd, yyyy', '2026-02-03'],
    ['03/02/2026 14:30', 'dd/MM/yyyy', '2026-02-03'],
    ['2026-02-03', 'dd/MM/yyyy', '2026-02-03'],
    ['Feb 03, 2026 14:30', 'MMM dd, yyyy', '2026-02-03'],
    ['03/02/2026 2:30 PM', 'dd/MM/yyyy', '2026-02-03'],
  ])('reads %s as %s', (raw, dateFormat, day) => {
    expect(cycleCsvDay(raw, dateFormat)).toBe(day);
  });

  it('picks the format that reads the file, and says when two could', () => {
    expect(detectCycleDateFormat(['25/06/2025'], 'MM/dd/yyyy')).toEqual({
      dateFormat: 'dd/MM/yyyy',
      alternative: undefined,
    });
    expect(detectCycleDateFormat(['03/06/2025'], 'dd/MM/yyyy')).toEqual({
      dateFormat: 'dd/MM/yyyy',
      alternative: 'MM/dd/yyyy',
    });
    expect(detectCycleDateFormat(['2025-06-03'], 'MM/dd/yyyy')).toEqual({
      dateFormat: 'MM/dd/yyyy',
      alternative: undefined,
    });
  });

  it('leaves an unreadable or two-digit-year date to be counted as bad', () => {
    expect(cycleCsvDay('31/02/2026', 'dd/MM/yyyy')).toBe('31/02/2026');
    expect(cycleCsvDay('03/02/26', 'dd/MM/yyyy')).toBe('03/02/26');
  });

  it('keeps chosen columns we have no field for in the day note', () => {
    const result = readCycleCsv(
      'date,notes,Temp,Weight,Id\n2026-01-03,tired,36.5,,7\n2026-01-03,,36.7,61,8',
      DEFAULT_CSV_FORMAT,
      { date: 'date', notes: 'notes' },
      ['Temp', 'Weight'],
      '2026-12-14'
    );
    expect(result.days[0]?.note).toBe(
      'tired\nTemp: 36.5\nTemp: 36.7\nWeight: 61'
    );
  });

  it("reads a semicolon file with the person's own headers", () => {
    const result = readCycleCsv(
      'Datum;Blutung;Extra\n03/01/2026;heavy;a\n;;\n99/99/2026;light;b',
      { ...DEFAULT_CSV_FORMAT, dateFormat: 'dd/MM/yyyy' },
      { date: 'Datum', flow: 'Blutung' },
      [],
      '2026-12-14'
    );
    expect(result.days).toMatchObject([{ date: '2026-01-03', flow: 'heavy' }]);
    expect(result.skipped).toEqual([{ reason: 'bad_date', count: 1 }]);
  });
});
