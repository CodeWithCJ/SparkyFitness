import { escapeSpreadsheetFormula } from '@workspace/shared';

/**
 * One CSV line with every cell quoted and inner quotes doubled (RFC 4180), so
 * a food name with an inch mark, a note in quotes or a stored data series
 * cannot end a cell early. A cell a spreadsheet would run as a formula gets an
 * apostrophe in front (CWE-1236), by the same rule as the Papa.unparse exports
 * (`escapeSpreadsheetFormula` in @workspace/shared): a single plain number
 * keeps its sign, while other text that starts with "-", such as a negative
 * sleep debt ("-1h 30m"), gets the apostrophe. Used by the Reports exports
 * that build their lines by hand (reportUtil and the Sleep report).
 */
export const toCsvLine = (cells: ReadonlyArray<unknown>): string =>
  cells
    .map(
      (cell) =>
        `"${escapeSpreadsheetFormula(String(cell ?? '')).replace(/"/g, '""')}"`
    )
    .join(',');
