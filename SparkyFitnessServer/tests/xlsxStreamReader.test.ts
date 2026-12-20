import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  openXlsxWorkbook,
  type XlsxCellValue,
} from '../utils/xlsxStreamReader.js';

/** Minimal ZIP builder (deflate), same style as the zipFileReader test. */
function createMockZip(files: Array<{ name: string; data: string }>): Buffer {
  const localHeaders: Buffer[] = [];
  const centralHeaders: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = Buffer.from(file.name, 'utf8');
    const rawContent = Buffer.from(file.data, 'utf8');
    const body = zlib.deflateRawSync(rawContent);

    const local = Buffer.alloc(30 + nameBytes.length + body.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(zlib.crc32(rawContent), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(rawContent.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    nameBytes.copy(local, 30);
    body.copy(local, 30 + nameBytes.length);
    localHeaders.push(local);

    const cd = Buffer.alloc(46 + nameBytes.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(zlib.crc32(rawContent), 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(rawContent.length, 24);
    cd.writeUInt16LE(nameBytes.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt16LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    nameBytes.copy(cd, 46);
    centralHeaders.push(cd);

    offset += local.length;
  }

  const cdTotalSize = centralHeaders.reduce((acc, h) => acc + h.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdTotalSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localHeaders, ...centralHeaders, eocd]);
}

const WORKBOOK_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
  '<sheets>' +
  '<sheet name="Data" sheetId="1" r:id="rId1"/>' +
  '<sheet name="Second &amp; Sheet" sheetId="2" r:id="rId2"/>' +
  '</sheets></workbook>';

const RELS_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://example.com/worksheet" Target="worksheets/sheet1.xml"/>' +
  '<Relationship Id="rId2" Type="http://example.com/worksheet" Target="worksheets/sheet2.xml"/>' +
  '</Relationships>';

const SHARED_STRINGS_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="5" uniqueCount="5">' +
  '<si><t>Hello</t></si>' +
  '<si><t>World &amp; &lt;Friends&gt;</t></si>' +
  '<si><r><t>Rich</t></r><r><t>Text</t></r></si>' +
  '<si><rPh><t>phonetic</t></rPh><t>Base</t></si>' +
  '<si><t xml:space="preserve">  padded  </t></si>' +
  '</sst>';

function sheetXml(rows: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${rows}</sheetData></worksheet>`
  );
}

function buildXlsx(sheet1Rows: string, sheet2Rows = ''): Buffer {
  return createMockZip([
    { name: 'xl/workbook.xml', data: WORKBOOK_XML },
    { name: 'xl/_rels/workbook.xml.rels', data: RELS_XML },
    { name: 'xl/sharedStrings.xml', data: SHARED_STRINGS_XML },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml(sheet1Rows) },
    {
      name: 'xl/worksheets/sheet2.xml',
      data: sheetXml(
        sheet2Rows || '<row r="1"><c r="A1" t="s"><v>0</v></c></row>'
      ),
    },
  ]);
}

async function withXlsx(
  zip: Buffer,
  fn: (filePath: string) => Promise<void>
): Promise<void> {
  const tempDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'xlsx-reader-test-')
  );
  try {
    const filePath = path.join(tempDir, 'workbook.xlsx');
    await fs.promises.writeFile(filePath, zip);
    await fn(filePath);
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
}

async function readRows(
  filePath: string,
  selector?: { sheetName?: string; sheetIndex?: number }
): Promise<XlsxCellValue[][]> {
  const workbook = await openXlsxWorkbook(filePath, selector);
  const rows: XlsxCellValue[][] = [];
  for await (const row of workbook.rows) rows.push(row);
  return rows;
}

describe('xlsxStreamReader', () => {
  it('reads shared strings, numbers, gaps and empty cells', async () => {
    const zip = buildXlsx(
      '<row r="1">' +
        '<c r="A1" t="s"><v>0</v></c>' +
        '<c r="B1" t="s"><v>1</v></c>' +
        '<c r="D1"><v>3.5</v></c>' + // C1 absent: gap
        '<c r="E1"/>' + // present but empty
        '</row>' +
        '<row r="2">' +
        '<c r="A2" t="s"><v>2</v></c>' + // rich text run
        '<c r="B2" t="s"><v>3</v></c>' + // rPh excluded
        '<c r="C2" t="s"><v>4</v></c>' + // xml:space preserve
        '</row>' +
        '<row r="3"/>' + // self-closing empty row
        '<row r="4"><c r="B4"><v>1E2</v></c></row>' // positional gap at A4
    );
    await withXlsx(zip, async (filePath) => {
      const workbook = await openXlsxWorkbook(filePath);
      expect(workbook.sheetNames).toEqual(['Data', 'Second & Sheet']);
      const rows: XlsxCellValue[][] = [];
      for await (const row of workbook.rows) rows.push(row);
      expect(rows).toEqual([
        ['Hello', 'World & <Friends>', null, 3.5, null],
        ['RichText', 'Base', '  padded  '],
        [],
        [null, 100],
      ]);
    });
  });

  it('reads inline strings, formula results, booleans, errors and scientific notation', async () => {
    const zip = buildXlsx(
      '<row r="1">' +
        '<c r="A1" t="inlineStr"><is><t>Mail &amp; Co</t></is></c>' +
        '<c r="B1" t="str"><f>CONCAT()</f><v>formula result</v></c>' +
        '<c r="C1" t="b"><v>1</v></c>' +
        '<c r="D1" t="b"><v>0</v></c>' +
        '<c r="E1" t="e"><v>#DIV/0!</v></c>' +
        '<c r="F1"><v>3.1300000000000001E-2</v></c>' +
        '<c r="G1"><f>SUM(A1:A2)</f><v>42</v></c>' +
        '<c r="H1"><v>not-a-number</v></c>' +
        '</row>'
    );
    await withXlsx(zip, async (filePath) => {
      const rows = await readRows(filePath);
      expect(rows).toHaveLength(1);
      expect(rows[0].slice(0, 5)).toEqual([
        'Mail & Co',
        'formula result',
        'TRUE',
        'FALSE',
        null,
      ]);
      // Scientific notation parses exactly like parseFloat (exceljs did the
      // same); compare against parseFloat to avoid float literal ambiguity.
      expect(rows[0][5]).toBe(Number.parseFloat('3.1300000000000001E-2'));
      expect(rows[0][6]).toBe(42);
      expect(rows[0][7]).toBeNull();
    });
  });

  it('selects sheets by name and index and rejects unknown sheets', async () => {
    const zip = buildXlsx(
      '<row r="1"><c r="A1" t="s"><v>0</v></c></row>',
      '<row r="1"><c r="A1"><v>7</v></c></row>'
    );
    await withXlsx(zip, async (filePath) => {
      expect(await readRows(filePath, { sheetIndex: 1 })).toEqual([[7]]);
      expect(await readRows(filePath, { sheetName: 'Second & Sheet' })).toEqual(
        [[7]]
      );
      await expect(readRows(filePath, { sheetName: 'Nope' })).rejects.toThrow(
        'XLSX sheet name "Nope" not found'
      );
      await expect(readRows(filePath, { sheetIndex: 5 })).rejects.toThrow(
        'XLSX sheet index 5 not found'
      );
    });
  });

  it('keeps a large cell value intact across stream chunk boundaries', async () => {
    // > 64 KB of text forces the file stream to split feeds mid-tag and
    // mid-text; the value must round-trip without duplication or loss.
    const big = 'x'.repeat(200 * 1024) + 'END';
    const zip = buildXlsx(
      `<row r="1"><c r="A1" t="inlineStr"><is><t>${big}</t></is></c>` +
        '<c r="B1"><v>9</v></c></row>'
    );
    await withXlsx(zip, async (filePath) => {
      expect(await readRows(filePath)).toEqual([[big, 9]]);
    });
  });

  it('throws when xl/workbook.xml is missing', async () => {
    const zip = createMockZip([
      { name: 'xl/worksheets/sheet1.xml', data: sheetXml('') },
    ]);
    await withXlsx(zip, async (filePath) => {
      await expect(openXlsxWorkbook(filePath)).rejects.toThrow(
        'xl/workbook.xml not found'
      );
    });
  });

  it('reads workbook metadata with prefixed elements, any relationships prefix and single quotes', async () => {
    const workbook =
      "<?xml version='1.0'?>" +
      '<x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<x:sheets>' +
      "<x:sheet name='Data &amp; More' sheetId='1' rel:id='rId7'/>" +
      '</x:sheets></x:workbook>';
    const rels =
      '<pr:Relationships xmlns:pr="http://schemas.openxmlformats.org/package/2006/relationships">' +
      "<pr:Relationship Id='rId7' Type='http://example.com/worksheet' Target='worksheets/custom.xml'/>" +
      '</pr:Relationships>';
    const zip = createMockZip([
      { name: 'xl/workbook.xml', data: workbook },
      { name: 'xl/_rels/workbook.xml.rels', data: rels },
      {
        name: 'xl/worksheets/custom.xml',
        data: sheetXml(
          '<row r="1"><c r="A1" t="inlineStr"><is><t>ok</t></is></c></row>'
        ),
      },
    ]);
    await withXlsx(zip, async (filePath) => {
      const stream = await openXlsxWorkbook(filePath);
      expect(stream.sheetNames).toEqual(['Data & More']);
      const rows: XlsxCellValue[][] = [];
      for await (const row of stream.rows) rows.push(row);
      expect(rows).toEqual([['ok']]);
    });
  });

  it('keeps CDATA literal in shared strings and joins entities split across chunks', async () => {
    const sst =
      '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<si><t><![CDATA[A &amp; B]]></t></si>' +
      '<si><t>x &amp; <![CDATA[y &lt; z]]> &lt;w</t></si>' +
      '</sst>';
    const zip = createMockZip([
      { name: 'xl/workbook.xml', data: WORKBOOK_XML },
      { name: 'xl/_rels/workbook.xml.rels', data: RELS_XML },
      { name: 'xl/sharedStrings.xml', data: sst },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: sheetXml(
          '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>'
        ),
      },
      { name: 'xl/worksheets/sheet2.xml', data: sheetXml('') },
    ]);
    await withXlsx(zip, async (filePath) => {
      expect(await readRows(filePath)).toEqual([
        ['A &amp; B', 'x & y &lt; z <w'],
      ]);
    });
  });

  it('rejects a shared-string table cut off right after a complete item', async () => {
    // Cut after a complete <si>: the tokenizer sees no broken tag, but the
    // table is incomplete and every later string would silently read as null.
    const cut =
      '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<si><t>Hello</t></si>';
    const zip = createMockZip([
      { name: 'xl/workbook.xml', data: WORKBOOK_XML },
      { name: 'xl/_rels/workbook.xml.rels', data: RELS_XML },
      { name: 'xl/sharedStrings.xml', data: cut },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: sheetXml('<row r="1"><c r="A1" t="s"><v>0</v></c></row>'),
      },
      { name: 'xl/worksheets/sheet2.xml', data: sheetXml('') },
    ]);
    await withXlsx(zip, async (filePath) => {
      await expect(openXlsxWorkbook(filePath)).rejects.toThrow(
        'xl/sharedStrings.xml is incomplete'
      );
    });
  });

  it('accepts an empty but complete shared-string table', async () => {
    const empty =
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="0" uniqueCount="0"/>';
    const zip = createMockZip([
      { name: 'xl/workbook.xml', data: WORKBOOK_XML },
      { name: 'xl/_rels/workbook.xml.rels', data: RELS_XML },
      { name: 'xl/sharedStrings.xml', data: empty },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: sheetXml('<row r="1"><c r="A1"><v>7</v></c></row>'),
      },
      { name: 'xl/worksheets/sheet2.xml', data: sheetXml('') },
    ]);
    await withXlsx(zip, async (filePath) => {
      expect(await readRows(filePath)).toEqual([[7]]);
    });
  });

  it('rejects a workbook part cut off after a complete tag', async () => {
    const cutWorkbook =
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets><sheet name="Data" sheetId="1" r:id="rId1"/>';
    const zip = createMockZip([
      { name: 'xl/workbook.xml', data: cutWorkbook },
      { name: 'xl/_rels/workbook.xml.rels', data: RELS_XML },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: sheetXml('<row r="1"><c r="A1"><v>1</v></c></row>'),
      },
    ]);
    await withXlsx(zip, async (filePath) => {
      await expect(openXlsxWorkbook(filePath)).rejects.toThrow(
        'xl/workbook.xml is incomplete'
      );
    });
  });

  it('falls back to the conventional worksheet path when the relationships part is absent', async () => {
    const zip = createMockZip([
      { name: 'xl/workbook.xml', data: WORKBOOK_XML },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: sheetXml('<row r="1"><c r="A1"><v>3</v></c></row>'),
      },
      { name: 'xl/worksheets/sheet2.xml', data: sheetXml('') },
    ]);
    await withXlsx(zip, async (filePath) => {
      expect(await readRows(filePath)).toEqual([[3]]);
    });
  });
});
