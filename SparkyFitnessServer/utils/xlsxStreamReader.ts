import ExcelJS from 'exceljs';
import { Readable } from 'node:stream';
import { parseZipArchive } from './zipUtils.js';

/**
 * Bounded-memory streaming reader for XLSX workbooks, built on exceljs
 * (added as a dependency for this, issue #3478).
 *
 * Why exceljs: its documented streaming API (`ExcelJS.stream.xlsx.WorkbookReader`,
 * see the "Streaming XLSX" section of the exceljs README) iterates worksheets
 * and rows with `for await`, parses the sheet XML incrementally with SAX and
 * resolves shared strings (`sharedStrings: 'cache'`) and inline strings, so a
 * sheet is never loaded into memory whole. SheetJS's community `xlsx` package
 * was evaluated first and rejected: its CE build has no row-by-row streaming
 * reader (`XLSX.read` materializes the whole workbook).
 *
 * Memory notes: the workbook buffer itself is held by the caller (the BLS
 * main file is ~14 MB zipped). exceljs streams the zip; when a worksheet
 * entry precedes `xl/sharedStrings.xml` in the archive — the layout of the
 * official BLS files — exceljs spools that sheet to a temporary file and
 * parses it from there once the shared-string table is known, so heap use
 * stays bounded (measured ~123 MB peak reading the 99.6 MB uncompressed BLS
 * main sheet, 7141 rows). Row values are normalized to plain
 * `string | number | null` arrays; rich text, formula results, hyperlinks and
 * dates are flattened, and cells exceljs cannot resolve (error values,
 * unresolved shared-string placeholders) become null.
 *
 * Sheet names are read up front from `xl/workbook.xml` (a few KB, parsed
 * with the repo's zip utility) so callers know the workbook's sheets without
 * streaming it; the rows themselves always come from exceljs's streaming
 * reader.
 */

export type XlsxCellValue = string | number | null;

export interface XlsxSheetSelector {
  /** Exact sheet name to read (matched against the streamed worksheet). */
  sheetName?: string;
  /** 0-based position of the sheet in stream order. Default: the first sheet. */
  sheetIndex?: number;
}

export interface XlsxWorkbookStream {
  /** Sheet names declared in the workbook, in declaration order. */
  sheetNames: string[];
  /**
   * Rows of the selected sheet as 0-based arrays of cell values. Rows are
   * produced incrementally; trailing empty cells are absent, so a row can be
   * shorter than the header row.
   */
  rows: AsyncIterableIterator<XlsxCellValue[]>;
}

/** The runtime worksheet reader carries a name the bundled types omit. */
interface NamedWorksheetReader {
  name?: string;
  [Symbol.asyncIterator](): AsyncGenerator<{ values: unknown }>;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10))
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * The sheet names declared in `xl/workbook.xml`, in declaration order. The
 * file is a few KB, so reading it whole is bounded; the sheet data itself is
 * never loaded here.
 */
function listSheetNames(buffer: Buffer): string[] {
  const entries = parseZipArchive(buffer);
  const workbookEntry = entries.find(
    (entry) =>
      !entry.isDirectory && entry.path.replace(/\\/g, '/') === 'xl/workbook.xml'
  );
  if (!workbookEntry) {
    throw new Error('Invalid XLSX archive: xl/workbook.xml not found');
  }
  const xml = workbookEntry.getData().toString('utf8');
  const names: string[] = [];
  for (const match of xml.matchAll(/<sheet\b[^>]*>/g)) {
    const nameMatch = /\bname="([^"]*)"/.exec(match[0]);
    names.push(nameMatch ? decodeXmlEntities(nameMatch[1]) : '');
  }
  if (names.length === 0) {
    throw new Error(
      'Invalid XLSX archive: no sheets declared in xl/workbook.xml'
    );
  }
  return names;
}

function normalizeCell(value: unknown): XlsxCellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.richText)) {
      return record.richText
        .map((part) =>
          part && typeof part === 'object' && typeof part.text === 'string'
            ? part.text
            : ''
        )
        .join('');
    }
    if (typeof record.text === 'string') return record.text;
    if ('result' in record) return normalizeCell(record.result);
    // Error cells and unresolved shared-string placeholders carry no value.
    return null;
  }
  return null;
}

/** exceljs rows are 1-based (`values[0]` is empty); re-base to 0-based. */
function normalizeRowValues(values: unknown): XlsxCellValue[] {
  const out: XlsxCellValue[] = [];
  if (Array.isArray(values)) {
    for (let i = 1; i < values.length; i++) {
      out.push(normalizeCell(values[i]));
    }
  } else if (values !== null && typeof values === 'object') {
    for (const key of Object.keys(values)) {
      out.push(normalizeCell((values as Record<string, unknown>)[key]));
    }
  }
  return out;
}

async function* iterateWorksheetRows(
  worksheet: NamedWorksheetReader
): AsyncGenerator<XlsxCellValue[]> {
  for await (const row of worksheet) {
    yield normalizeRowValues(row.values);
  }
}

/**
 * Opens an XLSX workbook buffer for a bounded-memory streaming read of one
 * sheet (the first, unless a selector names another). Sheet names come from
 * the workbook header; rows stream incrementally from exceljs. Sheets after
 * the selected one are drained so exceljs can finish cleanly (and clean up
 * its temporary spool files).
 */
export async function openXlsxWorkbook(
  buffer: Buffer,
  selector: XlsxSheetSelector = {}
): Promise<XlsxWorkbookStream> {
  const sheetNames = listSheetNames(buffer);
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(
    Readable.from([buffer]),
    {
      sharedStrings: 'cache',
      styles: 'ignore',
      hyperlinks: 'ignore',
      entries: 'ignore',
    }
  );

  const rows = (async function* (): AsyncGenerator<XlsxCellValue[]> {
    let position = 0;
    let matched = false;
    for await (const worksheetReader of reader) {
      const worksheet = worksheetReader as unknown as NamedWorksheetReader;
      const isSelected = selector.sheetName
        ? worksheet.name === selector.sheetName
        : position === (selector.sheetIndex ?? 0);
      position += 1;
      if (isSelected && !matched) {
        matched = true;
        yield* iterateWorksheetRows(worksheet);
      } else {
        // Drain unselected sheets so the underlying stream finishes cleanly.
        for await (const row of worksheet) {
          void row;
        }
      }
    }
    if (!matched) {
      const wanted =
        selector.sheetName !== undefined
          ? `name ${JSON.stringify(selector.sheetName)}`
          : `index ${selector.sheetIndex ?? 0}`;
      throw new Error(
        `XLSX sheet ${wanted} not found (sheets: ${sheetNames.join(', ')})`
      );
    }
  })();

  return { sheetNames, rows };
}
