// A spreadsheet runs a cell that starts with one of these as a formula, quoted
// or not (CWE-1236), so a food or exercise name such as =HYPERLINK(...) would
// become a live link or command in the exported file. The list follows OWASP's
// CSV injection guidance, full-width forms included (some East Asian Excel
// locales read them as formulas too).
const FORMULA_PREFIX = /^[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/;
// A single plain number keeps its sign, so a negative value (an assisted
// bodyweight set) stays a number. Other text that starts with "-", such as a
// negative sleep debt ("-1h 30m"), gets the apostrophe; Excel used to read it
// as a broken formula, and some programs (LibreOffice) show the apostrophe.
const PLAIN_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/** A cell's text, with an apostrophe before anything a spreadsheet would run. */
const csvCellText = (cell: unknown): string => {
  const text = String(cell ?? '');
  return FORMULA_PREFIX.test(text) && !PLAIN_NUMBER.test(text)
    ? `'${text}`
    : text;
};

/**
 * One CSV line with every cell quoted and inner quotes doubled (RFC 4180), so
 * a food name with an inch mark, a note in quotes or a stored data series
 * cannot end a cell early, and with formula prefixes neutralised. Used by the
 * Reports exports that build their lines by hand (reportUtil and the Sleep
 * report); the Medication and Symptoms reports use Papa.unparse, which quotes
 * for itself.
 */
export const toCsvLine = (cells: ReadonlyArray<unknown>): string =>
  cells.map((cell) => `"${csvCellText(cell).replace(/"/g, '""')}"`).join(',');
