import { describe, expect, it } from 'vitest';
import { XlsxSheetByteParser } from '../utils/xlsxSheetByteParser.js';
import type { XlsxCellValue } from '../utils/xlsxStreamReader.js';

const SHARED = ['Hello', 'World & <Friends>', 'García'];

const SHEET =
  '<?xml version="1.0"?>' +
  '<worksheet xmlns="http://example.com">' +
  '<sheetData>' +
  '<row r="1">' +
  '<c r="A1" t="s"><v>0</v></c>' +
  '<c r="B1" t="s"><v>1</v></c>' +
  '<c r="D1"><v>3.5</v></c>' +
  '<c r="E1"/>' +
  '</row>' +
  '<row r="2">' +
  '<c r="A2" t="inlineStr"><is><t>Mail &amp; Co</t></is></c>' +
  '<c r="B2" t="str"><f>CONCAT()</f><v>result</v></c>' +
  '<c r="C2" t="b"><v>1</v></c>' +
  '<c r="D2" t="e"><v>#DIV/0!</v></c>' +
  '<c r="E2"><v>3.1300000000000001E-2</v></c>' +
  '</row>' +
  '<row r="3"/>' +
  '<row r="4"><c r="B4" t="s"><v>2</v></c></row>' +
  '</sheetData>' +
  '</worksheet>';

const EXPECTED: XlsxCellValue[][] = [
  ['Hello', 'World & <Friends>', null, 3.5, null],
  [
    'Mail & Co',
    'result',
    'TRUE',
    null,
    Number.parseFloat('3.1300000000000001E-2'),
  ],
  [],
  [null, 'García'],
];

function parseWith(chunks: Buffer[]): XlsxCellValue[][] {
  const parser = new XlsxSheetByteParser(SHARED);
  const rows: XlsxCellValue[][] = [];
  for (const chunk of chunks) rows.push(...parser.feed(chunk));
  rows.push(...parser.end());
  return rows;
}

describe('XlsxSheetByteParser', () => {
  it('parses cells, gaps, self-closing tags and typed values', () => {
    expect(parseWith([Buffer.from(SHEET, 'utf8')])).toEqual(EXPECTED);
  });

  it('produces identical rows for every byte-level split position', () => {
    const bytes = Buffer.from(SHEET, 'utf8');
    for (let split = 0; split <= bytes.length; split++) {
      const rows = parseWith([bytes.subarray(0, split), bytes.subarray(split)]);
      expect(rows).toEqual(EXPECTED);
    }
  });

  it('produces identical rows when fed one byte at a time', () => {
    const bytes = Buffer.from(SHEET, 'utf8');
    const chunks: Buffer[] = [];
    for (let i = 0; i < bytes.length; i++)
      chunks.push(bytes.subarray(i, i + 1));
    expect(parseWith(chunks)).toEqual(EXPECTED);
  });

  it('decodes multi-byte UTF-8 split across feeds correctly', () => {
    // 'ä' is 0xC3 0xA4 — split the two bytes across two feeds mid-value.
    const xml =
      '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Hafer</t></is></c>' +
      '<c r="B1" t="inlineStr"><is><t>Grütze</t></is></c></row></sheetData>';
    const bytes = Buffer.from(xml, 'utf8');
    const ueIndex = bytes.indexOf(0xc3); // first byte of 'ü' in 'Grütze'
    expect(ueIndex).toBeGreaterThan(0);
    const rows = parseWith([
      bytes.subarray(0, ueIndex + 1), // ends after 0xC3, mid-character
      bytes.subarray(ueIndex + 1),
    ]);
    expect(rows).toEqual([['Hafer', 'Grütze']]);
  });

  it('throws on a truncated construct at end of stream', () => {
    const parser = new XlsxSheetByteParser(SHARED);
    parser.feed(Buffer.from('<sheetData><row r="1"><c r="A1"><v>3.1', 'utf8'));
    expect(() => parser.end()).toThrow('truncated');
  });

  it('reads ISO 8601 date cells (t="d") as text', () => {
    const rows = parseWith([
      Buffer.from(
        '<sheetData><row r="1"><c r="A1" t="d"><v>2025-01-15T00:00:00</v></c></row></sheetData>',
        'utf8'
      ),
    ]);
    expect(rows).toEqual([['2025-01-15T00:00:00']]);
  });

  it('excludes phonetic rPh runs from inline strings', () => {
    const rows = parseWith([
      Buffer.from(
        '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>base</t><rPh sb="0" eb="2"><t>phonetic</t></rPh></is></c></row></sheetData>',
        'utf8'
      ),
    ]);
    expect(rows).toEqual([['base']]);
  });

  it('skips a comment containing a lone quote, at every split position', () => {
    // A quote inside a comment is text, not the start of an attribute value.
    const xml =
      '<worksheet><!-- don\'t "stop" here --><sheetData>' +
      '<row><c><v>1</v></c></row></sheetData></worksheet>';
    const bytes = Buffer.from(xml, 'utf8');
    for (let split = 0; split <= bytes.length; split++) {
      const parser = new XlsxSheetByteParser([]);
      const rows = [
        ...parser.feed(bytes.subarray(0, split)),
        ...parser.feed(bytes.subarray(split)),
        ...parser.end(),
      ];
      expect(rows).toEqual([[1]]);
    }
  });
});
