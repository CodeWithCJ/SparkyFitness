/**
 * A CSV cell a spreadsheet would run as a formula (CWE-1236): text that starts
 * with =, +, -, @, a tab, a carriage return, a line feed or the full-width
 * = + - @ (OWASP's CSV injection list; some East Asian Excel locales read the
 * full-width ones too), unless the whole cell is a single plain number (with
 * a decimal point or comma, and an optional exponent), so a negative value
 * stays a number.
 *
 * Pass it to Papa.unparse as `escapeFormulae`, together with `quotes: true`;
 * Papa then puts an apostrophe in front of a matching cell. Papa's own default
 * (`escapeFormulae: true`) misses a cell that starts with a line feed, a
 * formula followed by a line break and the full-width forms, and also marks a
 * negative number stored as text.
 *
 * A CSV line built without Papa runs each cell through
 * `escapeSpreadsheetFormula` (the web Reports exports' `toCsvLine`). It guards
 * the start of a cell only. A value the app builds by joining items (a list in
 * one cell) escapes each item with `escapeSpreadsheetFormula`, and a reader
 * that splits a file on a separator other than the one it was written with can
 * still split a value inside a cell.
 */
export const SPREADSHEET_FORMULA =
  /^(?![+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$)[=+\-@\t\r\n＝＋－＠]/;

/** The text with an apostrophe in front when a spreadsheet would run it. */
export const escapeSpreadsheetFormula = (text: string): string =>
  SPREADSHEET_FORMULA.test(text) ? `'${text}` : text;
