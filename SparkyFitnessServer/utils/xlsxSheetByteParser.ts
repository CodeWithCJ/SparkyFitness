import {
  MAX_RETAINED_CONSTRUCT_CHARS,
  decodeXmlEntities,
} from './xmlStreamTokenizer.js';
import type { XlsxCellValue } from './xlsxStreamReader.js';

/**
 * Byte-level streaming parser for spreadsheetML worksheet XML (issue #3478).
 * The hot path of the BLS bulk import: the official main sheet is ~95 MB of
 * XML with ~3 M cells, and every allocation per cell makes V8 commit heap
 * pages (RSS ballooning). This parser works directly on the raw bytes of the
 * stream and allocates almost nothing per cell:
 *
 * - no event objects, no tag-name strings, no attribute objects — tag and
 *   attribute names are compared as bytes against literals;
 * - cell references (column letters) and shared-string indices are parsed
 *   manually from the bytes;
 * - numbers go through one small string + parseFloat (correctness first);
 * - shared-string cells allocate nothing at all (index -> table lookup);
 * - entity decoding only runs when an '&' byte is actually present.
 *
 * Constructs are only processed when complete: `<v>...</v>`, `<f>...</f>`
 * and `<t>...</t>` are handled atomically (open + content + close), so a
 * multi-byte UTF-8 character split across stream chunks is never decoded
 * half — incomplete tails stay buffered until the next feed. Rows are
 * emitted as plain value arrays, same contract as the tokenizer-based
 * reader this replaces.
 *
 * Element names are matched by local name, so a namespace-prefixed
 * worksheet (`<x:c><x:v>1</x:v></x:c>`) parses like the default-namespace one
 * Excel writes.
 */

const LT = 0x3c; // <
const GT = 0x3e; // >
const SLASH = 0x2f; // /
const QUOTE = 0x22; // "
const SQUOTE = 0x27; // '
const COLON = 0x3a; // :
const EQ = 0x3d; // =

const COMMENT_CLOSE = Buffer.from('-->');
const CDATA_CLOSE = Buffer.from(']]>');

/**
 * Widest worksheet the OOXML format allows: columns A..XFD, so 0-based index
 * 16383. A cell reference or implicit column beyond it can only come from a
 * malformed or hostile file, and would otherwise make the row padding loop
 * allocate hundreds of millions of null cells.
 */
const MAX_COLUMN_INDEX = 16383;
/** Most bytes retained for one unfinished construct between two feeds. */
const MAX_RETAINED_BYTES = MAX_RETAINED_CONSTRUCT_CHARS;

/** Cell value types, compared as bytes to avoid string allocation. */
const TYPE_N = 0;
const TYPE_S = 1;
const TYPE_INLINE = 2;
const TYPE_STR = 3;
const TYPE_B = 4;
const TYPE_E = 5;

function isWhitespaceByte(b: number): boolean {
  return b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d;
}

/** Compares buf[start,end) to an ASCII literal without allocating. */
function bytesEqual(
  buf: Buffer,
  start: number,
  end: number,
  literal: string
): boolean {
  if (end - start !== literal.length) return false;
  for (let i = 0; i < literal.length; i++) {
    if (buf[start + i] !== literal.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Decodes a text range of a buffer. Entity references are decoded only in
 * ordinary text: the content of a CDATA section is literal, so its markers
 * are stripped and what is inside is kept exactly as written
 * (`<![CDATA[A &amp; B]]>` is the text `A &amp; B`). Entity decoding only
 * runs when an '&' is present.
 */
function decodeRange(buf: Buffer, start: number, end: number): string {
  const raw = buf.toString('utf8', start, end);
  const hasAmp = raw.includes('&');
  if (!raw.includes('<![CDATA[')) {
    return hasAmp ? decodeXmlEntities(raw) : raw;
  }
  let text = '';
  let last = 0;
  for (const section of raw.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)) {
    const outside = raw.slice(last, section.index);
    text += hasAmp ? decodeXmlEntities(outside) : outside;
    text += section[1];
    last = section.index + section[0].length;
  }
  const rest = raw.slice(last);
  return text + (hasAmp ? decodeXmlEntities(rest) : rest);
}

/**
 * Finds the closing tag of the text element `local` (`v`, `f` or `t`) at or
 * after `from`, with or without a namespace prefix: `</v>` and `</x:v>` both
 * match. Returns the offset of its '<' and of its '>'; either is -1 when the
 * closing tag is not completely buffered yet (the caller keeps the element
 * buffered, or fails at end of stream).
 *
 * Text inside a CDATA section or a comment is not markup, so a literal `</v>`
 * in `<![CDATA[A </v> B]]>` is skipped. The scan is linear: it moves from one
 * '<' to the next, and a candidate closing tag is read only up to the next
 * '<' (a tag name cannot contain one), so a run of `</</</…` cannot make every
 * candidate re-scan the rest of the buffer.
 */
function findClosingTag(
  buf: Buffer,
  from: number,
  local: string
): { close: number; end: number } {
  let search = from;
  for (;;) {
    const lt = buf.indexOf(LT, search);
    if (lt === -1) return { close: -1, end: -1 };
    if (buf[lt + 1] === 0x21 /* ! */) {
      const isCdata = buf.toString('latin1', lt, lt + 9) === '<![CDATA[';
      const isComment =
        !isCdata && buf[lt + 2] === 0x2d && buf[lt + 3] === 0x2d;
      if (isCdata || isComment) {
        const terminator = isCdata ? CDATA_CLOSE : COMMENT_CLOSE;
        const stop = buf.indexOf(terminator, lt + (isCdata ? 9 : 4));
        if (stop === -1) return { close: -1, end: -1 };
        search = stop + terminator.length;
        continue;
      }
    }
    if (buf[lt + 1] !== SLASH) {
      search = lt + 1;
      continue;
    }
    // A closing-tag candidate: read to its '>' but never past the next '<'.
    let end = -1;
    let i = lt + 2;
    for (; i < buf.length; i++) {
      const byte = buf[i];
      if (byte === GT) {
        end = i;
        break;
      }
      if (byte === LT) break;
    }
    if (i >= buf.length) return { close: lt, end: -1 }; // not complete yet
    if (end === -1) {
      search = i; // another '<' came first: not a closing tag, resume there
      continue;
    }
    let nameEnd = lt + 2;
    while (nameEnd < end && !isWhitespaceByte(buf[nameEnd])) nameEnd++;
    let nameStart = lt + 2;
    for (let k = nameStart; k < nameEnd; k++) {
      if (buf[k] === COLON) {
        nameStart = k + 1;
        break;
      }
    }
    if (bytesEqual(buf, nameStart, nameEnd, local)) return { close: lt, end };
    search = end + 1;
  }
}

export class XlsxSheetByteParser {
  private pending: Buffer = Buffer.alloc(0);
  private pos = 0;

  private inSheetData = false;
  private inRow = false;
  private row: XlsxCellValue[] = [];
  private nextCol = 0;

  private inCell = false;
  private cellCol = 0;
  private cellType: number = TYPE_N;
  private cellValue: Buffer | null = null;
  private inlineParts: string[] | null = null;
  private inInline = false;
  private inRPh = false;

  constructor(private readonly sharedStrings: readonly string[]) {}

  /** Feeds a raw chunk of sheet XML; returns the rows it completes. */
  feed(chunk: Buffer): XlsxCellValue[][] {
    this.pending =
      this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk]);
    this.pos = 0;
    const rows: XlsxCellValue[][] = [];
    this.run(rows, false);
    this.pending = this.pending.slice(this.pos);
    this.pos = 0;
    // An unfinished tag, comment or value is re-searched from its start on
    // every feed, so cap what may stay buffered (quadratic work otherwise).
    if (this.pending.length > MAX_RETAINED_BYTES) {
      this.pending = Buffer.alloc(0);
      throw new Error(
        'Invalid sheet XML: an unfinished construct exceeds the size limit'
      );
    }
    return rows;
  }

  /** Flushes at end of stream; throws when a construct is truncated. */
  end(): XlsxCellValue[][] {
    const rows: XlsxCellValue[][] = [];
    this.run(rows, true);
    const rest = this.pending.slice(this.pos);
    this.pending = Buffer.alloc(0);
    this.pos = 0;
    for (let i = 0; i < rest.length; i++) {
      if (!isWhitespaceByte(rest[i])) {
        throw new Error(
          'Invalid sheet XML: truncated construct at end of stream'
        );
      }
    }
    // A worksheet cut right after a complete tag leaves nothing pending, so
    // structural completion is checked too: a still-open row, cell or
    // sheetData means the file ended early and its rows must not be trusted.
    if (this.inCell || this.inRow || this.inSheetData) {
      throw new Error(
        'Invalid sheet XML: the worksheet ends inside an unclosed row, cell or sheetData'
      );
    }
    return rows;
  }

  private run(rows: XlsxCellValue[][], final: boolean): void {
    const buf = this.pending;
    while (this.pos < buf.length) {
      const lt = buf.indexOf(LT, this.pos);
      if (lt === -1) {
        // Trailing text between tags is insignificant whitespace.
        this.pos = buf.length;
        break;
      }
      // Comments first: their text is not markup, so a quote inside one
      // (<!-- don't -->) must not open an attribute "quote" in the tag-end
      // search below.
      if (buf[lt + 1] === 0x21 /* ! */) {
        if (lt + 3 >= buf.length && !final) {
          this.pos = lt;
          break; // too few bytes to tell a comment from a declaration
        }
        if (buf[lt + 2] === 0x2d /* - */ && buf[lt + 3] === 0x2d) {
          const end = buf.indexOf(COMMENT_CLOSE, lt + 4);
          if (end === -1) {
            if (final) throw new Error('Invalid sheet XML: truncated comment');
            this.pos = lt;
            break;
          }
          this.pos = end + 3;
          continue;
        }
      }
      // Find the tag end, ignoring '>' inside quoted attribute values.
      let gt = -1;
      let quote = 0;
      for (let i = lt + 1; i < buf.length; i++) {
        const b = buf[i];
        if (quote !== 0) {
          if (b === quote) quote = 0;
        } else if (b === QUOTE || b === SQUOTE) {
          quote = b;
        } else if (b === GT) {
          gt = i;
          break;
        }
      }
      if (gt === -1) {
        if (final) throw new Error('Invalid sheet XML: truncated tag');
        this.pos = lt;
        break; // retain the incomplete tag
      }

      // Skip declarations (<!DOCTYPE ...>); comments are handled
      // before the tag-end search above.
      if (buf[lt + 1] === 0x21 /* ! */) {
        this.pos = gt + 1;
        continue;
      }
      if (buf[lt + 1] === 0x3f /* ? */) {
        this.pos = gt + 1;
        continue;
      }

      // Tag name: after '<' or '</', until whitespace, '/' or '>'.
      let nameStart = lt + 1;
      const closing = buf[nameStart] === SLASH;
      if (closing) nameStart++;
      let nameEnd = nameStart;
      while (
        nameEnd < gt &&
        !isWhitespaceByte(buf[nameEnd]) &&
        buf[nameEnd] !== SLASH &&
        buf[nameEnd] !== GT
      ) {
        nameEnd++;
      }
      // Strip a namespace prefix.
      for (let i = nameStart; i < nameEnd; i++) {
        if (buf[i] === COLON) {
          nameStart = i + 1;
          break;
        }
      }
      const selfClosing = !closing && gt > lt + 1 && buf[gt - 1] === SLASH;

      if (bytesEqual(buf, nameStart, nameEnd, 'sheetData')) {
        // A self-closing <sheetData/> is an empty sheet, never an open one.
        this.inSheetData = !closing && !selfClosing;
        this.pos = gt + 1;
        continue;
      }
      if (bytesEqual(buf, nameStart, nameEnd, 'row')) {
        if (closing) {
          if (this.inRow) {
            this.inRow = false;
            rows.push(this.row);
          }
        } else if (this.inSheetData) {
          this.inRow = true;
          this.row = [];
          this.nextCol = 0;
          if (selfClosing) {
            this.inRow = false;
            rows.push(this.row);
          }
        }
        this.pos = gt + 1;
        continue;
      }
      if (bytesEqual(buf, nameStart, nameEnd, 'c')) {
        if (closing) {
          if (this.inCell) this.finishCell();
        } else if (this.inRow) {
          this.beginCell(buf, nameEnd, gt);
          if (selfClosing) this.finishCell();
        }
        this.pos = gt + 1;
        continue;
      }
      if (!closing && bytesEqual(buf, nameStart, nameEnd, 'v')) {
        if (this.inCell && !selfClosing) {
          // Atomic: only consume when the whole <v>...</v> is buffered.
          const { close, end: closeEnd } = findClosingTag(buf, gt + 1, 'v');
          if (close === -1 || closeEnd === -1) {
            if (final) throw new Error('Invalid sheet XML: truncated <v>');
            this.pos = lt;
            break;
          }
          this.cellValue = buf.slice(gt + 1, close);
          this.pos = closeEnd + 1;
          continue;
        }
        this.pos = gt + 1;
        continue;
      }
      if (!closing && bytesEqual(buf, nameStart, nameEnd, 'f')) {
        if (this.inCell && !selfClosing) {
          const { close, end: closeEnd } = findClosingTag(buf, gt + 1, 'f');
          if (close === -1 || closeEnd === -1) {
            if (final) throw new Error('Invalid sheet XML: truncated <f>');
            this.pos = lt;
            break;
          }
          this.pos = closeEnd + 1; // formula text is ignored
          continue;
        }
        this.pos = gt + 1;
        continue;
      }
      if (bytesEqual(buf, nameStart, nameEnd, 'is')) {
        if (this.inCell) {
          this.inInline = !closing;
          if (!closing && this.inlineParts === null) this.inlineParts = [];
        }
        this.pos = gt + 1;
        continue;
      }
      if (bytesEqual(buf, nameStart, nameEnd, 'rPh')) {
        // Phonetic guides inside inline strings: their <t> runs are excluded,
        // matching the shared-strings reader (xlsxStreamReader).
        if (this.inCell && this.inInline) {
          this.inRPh = !closing && !selfClosing;
        }
        this.pos = gt + 1;
        continue;
      }
      if (!closing && bytesEqual(buf, nameStart, nameEnd, 't')) {
        if (this.inCell && this.inInline && !this.inRPh && !selfClosing) {
          const { close, end: closeEnd } = findClosingTag(buf, gt + 1, 't');
          if (close === -1 || closeEnd === -1) {
            if (final) throw new Error('Invalid sheet XML: truncated <t>');
            this.pos = lt;
            break;
          }
          this.inlineParts!.push(decodeRange(buf, gt + 1, close));
          this.pos = closeEnd + 1;
          continue;
        }
        this.pos = gt + 1;
        continue;
      }
      // Any other tag: skip.
      this.pos = gt + 1;
    }
  }

  /** Reads the r/t attributes of a <c> tag and sets the cell state. */
  private beginCell(buf: Buffer, from: number, gt: number): void {
    this.inCell = true;
    this.cellType = TYPE_N;
    this.cellValue = null;
    this.inlineParts = null;
    this.inInline = false;
    this.cellCol = this.nextCol;

    let i = from;
    while (i < gt) {
      while (i < gt && isWhitespaceByte(buf[i])) i++;
      if (i >= gt || buf[i] === SLASH) break;
      const attrStart = i;
      while (i < gt && !isWhitespaceByte(buf[i]) && buf[i] !== EQ) i++;
      const attrEnd = i;
      while (i < gt && isWhitespaceByte(buf[i])) i++;
      if (buf[i] !== EQ) continue;
      i++;
      while (i < gt && isWhitespaceByte(buf[i])) i++;
      const quote = buf[i];
      if (quote !== QUOTE && quote !== SQUOTE) continue;
      i++;
      const valueStart = i;
      while (i < gt && buf[i] !== quote) i++;
      const valueEnd = i;
      i++;
      if (bytesEqual(buf, attrStart, attrEnd, 'r')) {
        const col = this.columnFromRef(buf, valueStart, valueEnd);
        if (col >= 0) this.cellCol = col;
      } else if (bytesEqual(buf, attrStart, attrEnd, 't')) {
        if (bytesEqual(buf, valueStart, valueEnd, 's')) this.cellType = TYPE_S;
        else if (bytesEqual(buf, valueStart, valueEnd, 'inlineStr'))
          this.cellType = TYPE_INLINE;
        else if (
          bytesEqual(buf, valueStart, valueEnd, 'str') ||
          // ISO 8601 date cells (t="d") read as text; the numeric path would
          // parseFloat "2020-01-01" into 2020.
          bytesEqual(buf, valueStart, valueEnd, 'd')
        )
          this.cellType = TYPE_STR;
        else if (bytesEqual(buf, valueStart, valueEnd, 'b'))
          this.cellType = TYPE_B;
        else if (bytesEqual(buf, valueStart, valueEnd, 'e'))
          this.cellType = TYPE_E;
      }
    }
  }

  /** Column letters of a cell reference to a 0-based index; -1 when absent. */
  private columnFromRef(buf: Buffer, start: number, end: number): number {
    let n = 0;
    for (let i = start; i < end; i++) {
      const b = buf[i];
      if (b >= 0x41 && b <= 0x5a) n = n * 26 + (b - 0x40);
      else if (b >= 0x61 && b <= 0x7a) n = n * 26 + (b - 0x60);
      else break;
      if (n - 1 > MAX_COLUMN_INDEX) {
        throw new Error(
          'Invalid sheet XML: a cell reference is outside the worksheet column range'
        );
      }
    }
    return n - 1;
  }

  private finishCell(): void {
    // Also covers implicit columns (a row of cells without references that
    // runs past the last column): nothing reaches the padding loop unbounded.
    if (this.cellCol > MAX_COLUMN_INDEX) {
      throw new Error(
        'Invalid sheet XML: a cell is outside the worksheet column range'
      );
    }
    const value = this.cellValueFor(this.cellType);
    while (this.row.length < this.cellCol) this.row.push(null);
    this.row[this.cellCol] = value;
    this.nextCol = this.cellCol + 1;
    this.inCell = false;
    this.cellValue = null;
    this.inlineParts = null;
    this.inInline = false;
    this.inRPh = false;
  }

  private cellValueFor(type: number): XlsxCellValue {
    const raw = this.cellValue;
    switch (type) {
      case TYPE_S: {
        if (!raw) return null;
        const index = this.parseIndex(raw);
        return index >= 0 && index < this.sharedStrings.length
          ? this.sharedStrings[index]
          : null;
      }
      case TYPE_INLINE:
        return this.inlineParts ? this.inlineParts.join('') : '';
      case TYPE_STR:
        return raw ? decodeRange(raw, 0, raw.length) : '';
      case TYPE_B: {
        if (!raw) return 'FALSE';
        return raw.toString('utf8').trim() === '1' ? 'TRUE' : 'FALSE';
      }
      case TYPE_E:
        return null;
      default: {
        if (!raw) return null;
        const text = raw.toString('utf8').trim();
        if (text === '') return null;
        const num = Number.parseFloat(text);
        return Number.isFinite(num) ? num : null;
      }
    }
  }

  /** Parses a shared-string index from raw bytes (leading digits). */
  private parseIndex(raw: Buffer): number {
    let i = 0;
    while (i < raw.length && isWhitespaceByte(raw[i])) i++;
    let n = 0;
    let digits = 0;
    while (i < raw.length && raw[i] >= 0x30 && raw[i] <= 0x39) {
      n = n * 10 + (raw[i] - 0x30);
      i++;
      digits++;
    }
    return digits === 0 ? -1 : n;
  }
}
