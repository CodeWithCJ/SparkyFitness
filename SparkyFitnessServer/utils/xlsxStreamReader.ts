import { StringDecoder } from 'node:string_decoder';
import { openZipFile } from './zipFileReader.js';
import type { ZipFileEntry } from './zipFileReader.js';
import { XmlStreamTokenizer, decodeXmlEntities } from './xmlStreamTokenizer.js';
import { XlsxSheetByteParser } from './xlsxSheetByteParser.js';
import type { XmlStreamEvent } from './xmlStreamTokenizer.js';

/**
 * Bounded-memory streaming reader for XLSX workbooks (issue #3478), built
 * on the repo's own zero-dependency parsers: utils/zipFileReader.ts locates
 * the parts inside the XLSX (itself a ZIP) via the central directory,
 * utils/xlsxSheetByteParser.ts parses the sheet XML directly on the raw
 * bytes, and utils/xmlStreamTokenizer.ts reads the shared-string table.
 *
 * Why not exceljs: its streaming reader still builds a full Row/Cell document
 * object per cell (~3 M objects for the BLS main sheet), which churns hundreds
 * of MB of heap during an import. The byte parser emits plain value arrays
 * with almost no per-cell allocation (no event objects, no tag strings), so a
 * sheet is never materialized and V8 commits far fewer heap pages.
 *
 * Memory notes: the workbook must be a seekable file (the XLSX central
 * directory sits at the end of the file), so callers extract the XLSX entry
 * from the outer archive to a temporary file first. Only three parts are ever
 * read: xl/workbook.xml and xl/_rels/workbook.xml.rels (a few KB, read whole)
 * and xl/sharedStrings.xml (read whole into the string table — ~2 MB for the
 * official BLS files, capped at MAX_SHARED_STRINGS_BYTES). The worksheet XML
 * itself is streamed row by row and never held whole.
 *
 * Cell semantics mirror what the BLS import relied on from exceljs with
 * styles ignored: shared strings (t="s") resolve through the string table,
 * inline strings (t="inlineStr") and formula string results (t="str") are
 * entity-decoded text, booleans (t="b") become 'TRUE'/'FALSE', error cells
 * (t="e") and unparseable or missing values become null, and everything else
 * is parseFloat'd (date-style serials stay numbers — styles are not read).
 * Formula elements are skipped; their cached <v> result is used, matching
 * exceljs's result flattening. Rows are 0-based arrays; cells present but
 * empty and gaps between present cells are null, trailing absent cells are
 * absent.
 */

export type XlsxCellValue = string | number | null;

export interface XlsxSheetSelector {
  /** Exact sheet name to read (matched against xl/workbook.xml). */
  sheetName?: string;
  /** 0-based position of the sheet in declaration order. Default: first. */
  sheetIndex?: number;
}

export interface XlsxWorkbookStream {
  /** Sheet names declared in the workbook, in declaration order. */
  sheetNames: string[];
  /**
   * Rows of the selected sheet as 0-based arrays of cell values, produced
   * incrementally from the streamed sheet XML.
   */
  rows: AsyncIterableIterator<XlsxCellValue[]>;
}

/** Cap for parts read whole into memory (workbook.xml, rels, sharedStrings). */
const MAX_META_BYTES = 16 * 1024 * 1024;
const MAX_SHARED_STRINGS_BYTES = 64 * 1024 * 1024;

async function readEntryText(
  entry: ZipFileEntry,
  capBytes: number
): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of entry.openStream()) {
    const buffer = Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    if (total > capBytes) {
      throw new Error(
        `XLSX part ${entry.path} exceeds the ${capBytes} byte read limit`
      );
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

interface SheetDeclaration {
  name: string;
  /** Archive path of the sheet data, e.g. xl/worksheets/sheet1.xml. */
  target: string;
}

const RELATIONSHIPS_NAMESPACE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/**
 * Tokenizes a small XML part read whole; self-closing tags get a close event.
 * The tokenizer only notices a cut inside a tag, so a document cut right after
 * a complete tag would pass: the element depth is checked too, and a part with
 * no root element or an unclosed one is refused.
 */
function tokenizeWhole(xml: string, part: string): XmlStreamEvent[] {
  const tokenizer = new XmlStreamTokenizer();
  const events = [...tokenizer.feed(xml), ...tokenizer.end()].flatMap(
    (event) =>
      event.kind === 'open' && event.selfClosing
        ? [event, { kind: 'close' as const, name: event.name }]
        : [event]
  );
  let depth = 0;
  let sawRoot = false;
  for (const event of events) {
    if (event.kind === 'open') {
      depth += 1;
      sawRoot = true;
    } else if (event.kind === 'close') {
      depth -= 1;
    }
  }
  if (!sawRoot || depth !== 0) {
    throw new Error(`Invalid XLSX archive: ${part} is incomplete`);
  }
  return events;
}

/** The value of the attribute whose local name (prefix stripped) is `local`. */
function attributeByLocalName(
  attributes: Record<string, string>,
  local: string,
  accept: (prefix: string | null) => boolean = () => true
): string | undefined {
  for (const [name, value] of Object.entries(attributes)) {
    const colon = name.indexOf(':');
    const prefix = colon === -1 ? null : name.slice(0, colon);
    if (
      (colon === -1 ? name : name.slice(colon + 1)) === local &&
      accept(prefix)
    ) {
      return decodeXmlEntities(value);
    }
  }
  return undefined;
}

/**
 * Maps the sheets declared in xl/workbook.xml to their data part via
 * xl/_rels/workbook.xml.rels. Both parts are a few KB and read whole, and are
 * read with the XML tokenizer rather than regular expressions, so prefixed
 * elements (`<x:sheet>`), any prefix for the relationships namespace and
 * single-quoted attributes all work, and attribute values are entity-decoded.
 */
function parseSheetDeclarations(
  workbookXml: string,
  relsXml: string | null
): SheetDeclaration[] {
  const rels = new Map<string, string>();
  // An absent relationships part is allowed (the conventional worksheet path
  // is the fallback below); a present one must be complete.
  const relEvents =
    relsXml === null
      ? []
      : tokenizeWhole(relsXml, 'xl/_rels/workbook.xml.rels');
  for (const event of relEvents) {
    if (event.kind !== 'open' || event.name !== 'Relationship') continue;
    const id = attributeByLocalName(event.attributes, 'Id');
    const target = attributeByLocalName(event.attributes, 'Target');
    if (id && target) rels.set(id, target);
  }

  // Prefixes bound to the relationships namespace (usually `r`, but any
  // prefix is legal). Declared on the root element, read before <sheet>.
  const relationshipPrefixes = new Set<string>();
  const sheets: SheetDeclaration[] = [];
  let inSheets = false;
  for (const event of tokenizeWhole(workbookXml, 'xl/workbook.xml')) {
    if (event.kind === 'open') {
      for (const [name, value] of Object.entries(event.attributes)) {
        if (name.startsWith('xmlns:') && value === RELATIONSHIPS_NAMESPACE) {
          relationshipPrefixes.add(name.slice('xmlns:'.length));
        }
      }
      if (event.name === 'sheets') inSheets = true;
      if (!inSheets || event.name !== 'sheet') continue;
      const name = attributeByLocalName(event.attributes, 'name') ?? '';
      // The relationship id is the `id` attribute in the relationships
      // namespace; an unprefixed `id` is tolerated like before.
      const relId =
        attributeByLocalName(
          event.attributes,
          'id',
          (prefix) => prefix !== null && relationshipPrefixes.has(prefix)
        ) ??
        attributeByLocalName(
          event.attributes,
          'id',
          (prefix) => prefix === 'r'
        ) ??
        attributeByLocalName(
          event.attributes,
          'id',
          (prefix) => prefix === null
        );
      let target = relId ? rels.get(relId) : undefined;
      if (!target) {
        // No usable relationship: fall back to the conventional part name.
        target = `worksheets/sheet${sheets.length + 1}.xml`;
      }
      target = target.replace(/^\//, '');
      if (!target.startsWith('xl/')) target = `xl/${target}`;
      sheets.push({ name, target });
    } else if (event.kind === 'close' && event.name === 'sheets') {
      inSheets = false;
    }
  }
  if (sheets.length === 0) {
    throw new Error(
      'Invalid XLSX archive: no sheets declared in xl/workbook.xml'
    );
  }
  return sheets;
}

/**
 * Streams xl/sharedStrings.xml into the string table. Plain <si><t>text</t>
 * and rich-text runs (<si><r><t>a</t></r><r><t>b</t></r></si> -> 'ab') are
 * concatenated; phonetic runs (<rPh>) are excluded.
 */
async function readSharedStrings(
  entry: ZipFileEntry | undefined
): Promise<string[]> {
  if (!entry) return [];
  const strings: string[] = [];
  const tokenizer = new XmlStreamTokenizer();
  const decoder = new StringDecoder('utf8');
  let inSi = false;
  let inRPh = false;
  let inT = false;
  let current = '';
  // Ordinary text of the current <t>, kept raw until the run ends: an entity
  // can straddle two feeds (`&am` + `p;`), so decoding waits for the whole
  // run. CDATA content is literal and goes straight to `current`.
  let rawText = '';
  let totalBytes = 0;
  // Element depth over the whole part: the tokenizer only notices a cut inside
  // a tag, so a table cut right after a complete <si> would otherwise be
  // returned as if finished, and the foods whose names were lost with it
  // skipped without an error.
  let depth = 0;
  let sawRoot = false;

  const flushText = (): void => {
    if (rawText) {
      current += decodeXmlEntities(rawText);
      rawText = '';
    }
  };

  const handle = (event: XmlStreamEvent): void => {
    if (event.kind === 'open') {
      if (event.name === 'si') {
        inSi = true;
        current = '';
        rawText = '';
      } else if (event.name === 'rPh' && inSi) {
        inRPh = true;
      } else if (event.name === 't' && inSi && !inRPh) {
        inT = true;
      }
    } else if (event.kind === 'close') {
      if (event.name === 'si') {
        flushText();
        strings.push(current);
        inSi = false;
        inT = false;
      } else if (event.name === 'rPh') {
        inRPh = false;
      } else if (event.name === 't') {
        flushText();
        inT = false;
      }
    } else if (inSi && inT && !inRPh) {
      if (event.cdata) {
        flushText();
        current += event.text;
      } else {
        rawText += event.text;
      }
    }
  };

  /** Self-closing tags get a synthetic close event right after their open. */
  const process = (event: XmlStreamEvent): void => {
    if (event.kind === 'open') {
      depth += 1;
      sawRoot = true;
    } else if (event.kind === 'close') {
      depth -= 1;
    }
    handle(event);
    if (event.kind === 'open' && event.selfClosing) {
      depth -= 1;
      handle({ kind: 'close', name: event.name });
    }
  };

  for await (const chunk of entry.openStream()) {
    totalBytes += (chunk as Uint8Array).byteLength;
    if (totalBytes > MAX_SHARED_STRINGS_BYTES) {
      throw new Error(
        `XLSX part ${entry.path} exceeds the ${MAX_SHARED_STRINGS_BYTES} byte read limit`
      );
    }
    for (const event of tokenizer.feed(
      decoder.write(Buffer.from(chunk as Uint8Array))
    )) {
      process(event);
    }
  }
  for (const event of tokenizer.feed(decoder.end())) process(event);
  for (const event of tokenizer.end()) process(event);
  if (!sawRoot || depth !== 0) {
    throw new Error(`Invalid XLSX archive: ${entry.path} is incomplete`);
  }
  return strings;
}

/**
 * Streams one worksheet part, emitting a value array per <row> inside
 * <sheetData>. Parsing happens on the raw bytes with
 * utils/xlsxSheetByteParser.ts (no per-tag event objects), so the ~95 MB
 * official BLS sheet parses with minimal allocation churn.
 */
async function* iterateSheetRows(
  entry: ZipFileEntry,
  sharedStrings: readonly string[]
): AsyncGenerator<XlsxCellValue[]> {
  const parser = new XlsxSheetByteParser(sharedStrings);
  for await (const chunk of entry.openStream()) {
    for (const row of parser.feed(Buffer.from(chunk as Uint8Array))) {
      yield row;
    }
  }
  for (const row of parser.end()) {
    yield row;
  }
}

/**
 * Opens an XLSX workbook file for a bounded-memory streaming read of one
 * sheet (the first, unless a selector names another). The workbook must be
 * a seekable file — callers extract the XLSX entry from the outer archive
 * to a temporary file first (an XLSX is a ZIP whose central directory sits
 * at the end of the file). Sheet names come from xl/workbook.xml; the rows
 * stream incrementally from the sheet XML.
 */
export async function openXlsxWorkbook(
  filePath: string,
  selector: XlsxSheetSelector = {}
): Promise<XlsxWorkbookStream> {
  const entries = openZipFile(filePath);
  const byPath = new Map(
    entries.map((entry) => [entry.path.replace(/\\/g, '/'), entry])
  );

  const workbookEntry = byPath.get('xl/workbook.xml');
  if (!workbookEntry) {
    throw new Error('Invalid XLSX archive: xl/workbook.xml not found');
  }
  const relsEntry = byPath.get('xl/_rels/workbook.xml.rels');
  const workbookXml = await readEntryText(workbookEntry, MAX_META_BYTES);
  const relsXml = relsEntry
    ? await readEntryText(relsEntry, MAX_META_BYTES)
    : null;
  const sheets = parseSheetDeclarations(workbookXml, relsXml);

  let index: number;
  if (selector.sheetName !== undefined) {
    index = sheets.findIndex((sheet) => sheet.name === selector.sheetName);
  } else {
    index = selector.sheetIndex ?? 0;
  }
  if (index < 0 || index >= sheets.length) {
    const wanted =
      selector.sheetName !== undefined
        ? `name ${JSON.stringify(selector.sheetName)}`
        : `index ${selector.sheetIndex ?? 0}`;
    throw new Error(
      `XLSX sheet ${wanted} not found (sheets: ${sheets.map((sheet) => sheet.name).join(', ')})`
    );
  }

  const sheetEntry = byPath.get(sheets[index].target);
  if (!sheetEntry) {
    throw new Error(
      `Invalid XLSX archive: sheet data ${sheets[index].target} not found`
    );
  }
  const sharedStrings = await readSharedStrings(
    byPath.get('xl/sharedStrings.xml')
  );

  return {
    sheetNames: sheets.map((sheet) => sheet.name),
    rows: iterateSheetRows(sheetEntry, sharedStrings),
  };
}
