/**
 * One CSV line with every cell quoted and inner quotes doubled (RFC 4180), so
 * a food name with an inch mark, a note in quotes or a stored data series
 * cannot end a cell early. Used by every Reports export.
 */
export const toCsvLine = (cells: ReadonlyArray<unknown>): string =>
  cells.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',');
