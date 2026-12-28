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

  it('rejects a worksheet that ends inside a row, a cell or sheetData', () => {
    // Cut right after a complete tag: nothing is pending, but the file is
    // not finished, so the rows read so far must not be trusted.
    const cases = [
      '<sheetData><row r="1"><c r="A1"><v>1</v></c>',
      '<sheetData><row r="1"><c r="A1">',
      '<sheetData><row r="1"><c r="A1"><v>1</v></c></row>',
    ];
    for (const xml of cases) {
      const parser = new XlsxSheetByteParser([]);
      parser.feed(Buffer.from(xml, 'utf8'));
      expect(() => parser.end()).toThrow('unclosed row, cell or sheetData');
    }
  });

  it('treats a self-closing sheetData as an empty sheet', () => {
    expect(
      parseWith([Buffer.from('<worksheet><sheetData/></worksheet>')])
    ).toEqual([]);
  });

  it('rejects cell references and implicit columns outside the worksheet', () => {
    const parser = new XlsxSheetByteParser([]);
    expect(() =>
      parser.feed(
        Buffer.from(
          '<sheetData><row r="1"><c r="ZZZZZZ1"><v>1</v></c></row></sheetData>'
        )
      )
    ).toThrow('column range');

    // The last legal column (XFD) still works and pads with nulls.
    const ok = parseWith([
      Buffer.from('<sheetData><row><c r="XFD1"><v>1</v></c></row></sheetData>'),
    ]);
    expect(ok[0]).toHaveLength(16384);
    expect(ok[0][16383]).toBe(1);

    // Cells without references walk past the last column.
    const implicit =
      '<sheetData><row>' +
      '<c><v>1</v></c>'.repeat(16385) +
      '</row></sheetData>';
    expect(() =>
      new XlsxSheetByteParser([]).feed(Buffer.from(implicit))
    ).toThrow('column range');
  });

  it('keeps the content of a CDATA section literal (no entity decoding)', () => {
    const rows = parseWith([
      Buffer.from(
        '<sheetData><row>' +
          '<c t="inlineStr"><is><t><![CDATA[A &amp; B]]></t></is></c>' +
          '<c t="str"><v><![CDATA[C &lt; D]]></v></c>' +
          '<c t="inlineStr"><is><t>E &amp; <![CDATA[F &amp; G]]> &lt;H</t></is></c>' +
          '</row></sheetData>'
      ),
    ]);
    expect(rows).toEqual([['A &amp; B', 'C &lt; D', 'E & F &amp; G <H']]);
  });

  it('bounds an unfinished construct instead of re-scanning it forever', () => {
    const parser = new XlsxSheetByteParser([]);
    parser.feed(Buffer.from('<sheetData><!-- never closed '));
    const filler = Buffer.alloc(1024 * 1024, 0x61);
    expect(() => {
      for (let i = 0; i < 6; i++) parser.feed(filler);
    }).toThrow('size limit');
  });

  it('parses a namespace-prefixed worksheet, at every split position', () => {
    const xml =
      '<x:worksheet xmlns:x="http://example.com"><x:sheetData>' +
      '<x:row r="1">' +
      '<x:c r="A1"><x:v>1.5</x:v></x:c>' +
      '<x:c r="B1" t="inlineStr"><x:is><x:t>Mail &amp; Co</x:t></x:is></x:c>' +
      '<x:c r="C1" t="str"><x:f>CONCAT()</x:f><x:v>result</x:v></x:c>' +
      '<x:c r="D1" t="s"><x:v>1</x:v></x:c>' +
      '</x:row></x:sheetData></x:worksheet>';
    const expected = [[1.5, 'Mail & Co', 'result', 'World & <Friends>']];
    const bytes = Buffer.from(xml, 'utf8');
    for (let split = 0; split <= bytes.length; split++) {
      expect(
        parseWith([bytes.subarray(0, split), bytes.subarray(split)])
      ).toEqual(expected);
    }
  });

  it('still reports a prefixed value that is never closed as truncated', () => {
    const parser = new XlsxSheetByteParser([]);
    parser.feed(
      Buffer.from('<x:sheetData><x:row><x:c><x:v>1</x:c></x:row></x:sheetData>')
    );
    expect(() => parser.end()).toThrow('truncated');
  });

  it('does not take a closing tag inside CDATA or a comment for the end of a value', () => {
    const xml =
      '<sheetData><row>' +
      '<c t="str"><v><![CDATA[A </v> B]]></v></c>' +
      '<c t="inlineStr"><is><t><![CDATA[x </t> y]]></t></is></c>' +
      '<x:c t="str"><x:f><!-- </x:f> -->SUM()</x:f><x:v><![CDATA[p </x:v> q]]></x:v></x:c>' +
      '</row></sheetData>';
    const expected = [['A </v> B', 'x </t> y', 'p </x:v> q']];
    const bytes = Buffer.from(xml, 'utf8');
    for (let split = 0; split <= bytes.length; split++) {
      expect(
        parseWith([bytes.subarray(0, split), bytes.subarray(split)])
      ).toEqual(expected);
    }
  });

  it('finds a value end in linear time even when the value is a long run of "</"', () => {
    // Every "</" is a closing-tag candidate that is not "</v>". Reading each
    // candidate to the end of the buffer instead of the next "<" would make
    // this quadratic (seconds at this size).
    const run = '</'.repeat(100_000);
    const xml = `<sheetData><row><c t="str"><v>${run}</v></c></row></sheetData>`;
    const started = performance.now();
    const rows = parseWith([Buffer.from(xml, 'utf8')]);
    const elapsed = performance.now() - started;
    expect(rows).toEqual([[run]]);
    expect(elapsed).toBeLessThan(1000);
  });
});
