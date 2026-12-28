import Papa from 'papaparse';
import { describe, expect, it } from 'vitest';
import {
  SPREADSHEET_FORMULA,
  escapeSpreadsheetFormula,
} from '@workspace/shared';

// CWE-1236: a spreadsheet runs a CSV cell that starts with =, +, -, @, a tab
// or a line break as a formula, even inside quotes. Papa.unparse puts an
// apostrophe in front of the cells this rule matches.
const unparseRow = (cells: unknown[]) =>
  Papa.unparse([cells], { quotes: true, escapeFormulae: SPREADSHEET_FORMULA });

const parseRow = (csv: string, delimiter = ',') =>
  Papa.parse<string[]>(csv, { delimiter }).data[0];

describe('SPREADSHEET_FORMULA with Papa.unparse', () => {
  it('writes formula-like text as text', () => {
    const cells = [
      '=HYPERLINK("http://x","y")',
      '+1+1',
      '-2+3',
      '@SUM(A1)',
      '\t=1',
      '\r=1',
      '\n=1',
      '=1+1\nx',
      '-1\n',
      '-',
      '＝1+1',
      '＋1+1',
      '－1+1',
      '＠SUM(A1)',
    ];

    expect(parseRow(unparseRow(cells))).toEqual(cells.map((c) => `'${c}`));
  });

  it('leaves numbers, negative ones included, and ordinary text alone', () => {
    const cells = [
      -5,
      0,
      '-0.5',
      '+3',
      '-250,5',
      '-.5',
      '-,5',
      '+.5',
      '-5.',
      '-1e3',
      '-1E+21',
      'Headache',
      '85%',
    ];

    expect(parseRow(unparseRow(cells))).toEqual(cells.map(String));
  });

  it('treats text that only starts like a number as text', () => {
    const cells = ['-1e', '-.', '-1,000,000', '-5%', '+34 600 000 000'];

    expect(parseRow(unparseRow(cells))).toEqual(cells.map((c) => `'${c}`));
  });

  it('quotes every cell', () => {
    expect(unparseRow(['Bread;=1+1', 'x', 3])).toBe('"Bread;=1+1","x","3"');
  });
});

describe('escapeSpreadsheetFormula', () => {
  it('escapes each item of a list the app joins into one cell', () => {
    expect(['Stress', '=1+1', '-5'].map(escapeSpreadsheetFormula)).toEqual([
      'Stress',
      "'=1+1",
      '-5',
    ]);
  });
});
