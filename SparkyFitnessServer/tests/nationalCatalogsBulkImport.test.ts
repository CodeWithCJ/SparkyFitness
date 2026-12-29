import { describe, it, expect, vi, beforeEach } from 'vitest';
import { parseFridaWorkbook } from '../services/fridaBulkImportService.js';
import { parseAusnutWorkbook } from '../services/ausnutBulkImportService.js';
import { parseCiqualArchive } from '../services/ciqualBulkImportService.js';
import type { CatalogItemInput } from '../models/foodCatalogRepository.js';
import type { XlsxCellValue } from '../utils/xlsxStreamReader.js';

const mockWorkbook = vi.hoisted(() => ({
  sheetNames: [] as string[],
  rowsBySheet: new Map<string, XlsxCellValue[][]>(),
}));

const mockZip = vi.hoisted(() => ({
  files: new Map<string, Buffer>(),
}));

vi.mock('../utils/xlsxStreamReader.js', () => ({
  openXlsxWorkbook: vi.fn(
    async (_filePath: string, opts?: { sheetName?: string }) => {
      const sheetName = opts?.sheetName ?? mockWorkbook.sheetNames[0];
      const rows = mockWorkbook.rowsBySheet.get(sheetName) ?? [];
      async function* iter() {
        for (const row of rows) yield row;
      }
      return { sheetNames: mockWorkbook.sheetNames, rows: iter() };
    }
  ),
}));

vi.mock('../utils/zipFileReader.js', () => ({
  openZipFile: vi.fn(async () => {
    return [...mockZip.files.entries()].map(([p, buf]) => ({
      path: p,
      isDirectory: false,
      uncompressedSize: buf.length,
      async *openStream() {
        yield buf;
      },
    }));
  }),
}));

describe('National food catalog parsers', () => {
  beforeEach(() => {
    mockWorkbook.sheetNames = [];
    mockWorkbook.rowsBySheet = new Map();
    mockZip.files = new Map();
  });

  it('parseFridaWorkbook maps bilingual names and standard nutrients', async () => {
    mockWorkbook.sheetNames = ['Food', 'Parameter', 'Data_Normalised'];
    mockWorkbook.rowsBySheet = new Map([
      [
        'Parameter',
        [
          ['ParameterNavn', 'ParameterName', 'Unit', 'SortKey', 'ParameterID'],
          ['Energi (kcal)', 'Energy (kcal)', 'kcal/100 g', 1030, 356],
          ['Protein', 'Protein', 'g/100g', 1110, 218],
          [
            'Tilgængelig kulhydrat',
            'Available carbohydrates',
            'g/100g',
            1220,
            172,
          ],
          ['Kostfibre', 'Dietary fibre', 'g/100g', 1240, 168],
          ['Fedt', 'Fat', 'g/100g', 1310, 141],
          ['Koffein', 'Caffeine', 'mg/100g', 9000, 121],
        ],
      ],
      [
        'Food',
        [
          ['FødevareNavn', 'FoodName', 'FoodID', 'FoodGroupID'],
          ['Jordbær, rå', 'Strawberry, raw', 1, 51],
        ],
      ],
      [
        'Data_Normalised',
        [
          ['FoodID', 'ParameterID', 'ResVal'],
          [1, 356, 38],
          [1, 218, 0.7],
          [1, 172, 6.5],
          [1, 168, 2.0],
          [1, 141, 0.4],
          [1, 121, 'NULL'],
        ],
      ],
    ]);

    const release = await parseFridaWorkbook('/tmp/frida.xlsx', {
      version: '6.1',
      minFoods: 1,
    });
    expect(release.languages).toEqual(['da', 'en']);
    expect(release.columnMapping).toMatchObject({
      calories: '356',
      protein: '218',
      carbs: '172',
      dietary_fiber: '168',
      fat: '141',
    });

    const items: CatalogItemInput[] = [];
    for await (const item of release.foods) {
      if (item) items.push(item);
    }
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      externalId: '1',
      names: { da: 'Jordbær, rå', en: 'Strawberry, raw' },
      nutrients: { '356': 38, '218': 0.7, '172': 6.5, '168': 2, '141': 0.4 },
    });
    expect(
      (items[0]!.nutrients as Record<string, number>)['121']
    ).toBeUndefined();
  });

  it('parseAusnutWorkbook converts kJ to kcal and trans fat mg to g', async () => {
    mockWorkbook.sheetNames = ['Food nutrient profiles'];
    mockWorkbook.rowsBySheet = new Map([
      [
        'Food nutrient profiles',
        [
          ['AUSNUT 2023'],
          [],
          [
            'Survey ID',
            'Public food key',
            'Derivation',
            'Food name',
            'Energy with dietary fibre (kJ)',
            'Protein (g)',
            'Total fat (g)',
            'Available carbohydrate, with sugar alcohols (g)',
            'Dietary fibre (g)',
            'Total trans fatty acids (mg)',
            'Preformed vitamin A (retinol) (ug)',
            'Pro vitamin A (beta-carotene equivalents) (ug)',
            'Vitamin A retinol equivalents (ug)',
          ],
          [
            '1',
            'F0001',
            'Analysed',
            'Sample Bread',
            1000,
            9.2,
            3.1,
            45.0,
            4.5,
            120,
            10,
            120,
            30,
          ],
        ],
      ],
    ]);

    const release = await parseAusnutWorkbook('/tmp/ausnut.xlsx', {
      version: '2023',
      minFoods: 1,
      measuresPath: '/tmp/nonexistent-measures.xlsx',
    });

    const items: CatalogItemInput[] = [];
    for await (const item of release.foods) {
      if (item) items.push(item);
    }
    expect(items).toHaveLength(1);
    const n = items[0]!.nutrients as Record<string, number>;
    expect(n[release.columnMapping.calories!]).toBeCloseTo(239, 0);
    expect(n[release.columnMapping.trans_fat!]).toBeCloseTo(0.12, 4);
    expect(n[release.columnMapping.protein!]).toBe(9.2);
    expect(release.columnMapping.vitamin_a).toBe('VITAMIN_A_RAE');
    expect(n.VITAMIN_A_RAE).toBeCloseTo(20, 2);
    expect(n.VITAMIN_A_RETINOL_EQUIVALENTS_UG).toBe(30);
  });

  it('parseAusnutWorkbook rejects a workbook without usable nutrient data', async () => {
    mockWorkbook.sheetNames = ['Food nutrient profiles'];
    mockWorkbook.rowsBySheet = new Map([
      [
        'Food nutrient profiles',
        [
          ['Public food key', 'Food name', 'Protein (g)'],
          ['F0001', 'Sample Bread', ''],
        ],
      ],
    ]);

    await expect(
      parseAusnutWorkbook('/tmp/ausnut.xlsx', {
        version: '2023',
        minFoods: 1,
        measuresPath: '/tmp/nonexistent-measures.xlsx',
      })
    ).rejects.toThrow(/foods with nutrient data/i);
  });

  it('parseCiqualArchive parses bilingual XML tables and comma decimals', async () => {
    mockZip.files.set(
      'const_2020_07_07.xml',
      Buffer.from(
        `<TABLE>
          <CONST><const_code>328</const_code><const_nom_fr>Energie (kcal/100g)</const_nom_fr><const_nom_eng>Energy (kcal/100g)</const_nom_eng></CONST>
          <CONST><const_code>25000</const_code><const_nom_fr>Protéines (g/100g)</const_nom_fr><const_nom_eng>Protein (g/100g)</const_nom_eng></CONST>
          <CONST><const_code>31000</const_code><const_nom_fr>Glucides (g/100g)</const_nom_fr><const_nom_eng>Carbohydrate (g/100g)</const_nom_eng></CONST>
          <CONST><const_code>51200</const_code><const_nom_fr>Rétinol (µg/100g)</const_nom_fr><const_nom_eng>Retinol (µg/100g)</const_nom_eng></CONST>
          <CONST><const_code>51330</const_code><const_nom_fr>Bêta-carotène (µg/100g)</const_nom_fr><const_nom_eng>Beta-carotene (µg/100g)</const_nom_eng></CONST>
        </TABLE>`,
        'latin1'
      )
    );
    mockZip.files.set(
      'alim_2020_07_07.xml',
      Buffer.from(
        `<TABLE>
          <ALIM><alim_code>1000</alim_code><alim_nom_fr>Pastis</alim_nom_fr><alim_nom_eng>Pastis</alim_nom_eng><alim_grp_code>06</alim_grp_code></ALIM>
        </TABLE>`,
        'latin1'
      )
    );
    mockZip.files.set(
      'compo_2020_07_07.xml',
      Buffer.from(
        `<TABLE>
          <COMPO><alim_code>1000</alim_code><const_code>328</const_code><teneur>274</teneur></COMPO>
          <COMPO><alim_code>1000</alim_code><const_code>25000</const_code><teneur>0,5</teneur></COMPO>
          <COMPO><alim_code>1000</alim_code><const_code>31000</const_code><teneur>traces</teneur></COMPO>
          <COMPO><alim_code>1000</alim_code><const_code>51200</const_code><teneur>15</teneur></COMPO>
          <COMPO><alim_code>1000</alim_code><const_code>51330</const_code><teneur>120</teneur></COMPO>
        </TABLE>`,
        'latin1'
      )
    );

    const release = await parseCiqualArchive('/tmp/ciqual.zip', {
      version: '2020',
      minFoods: 1,
    });
    expect(release.languages).toEqual(['fr', 'en']);
    expect(release.columnMapping).toMatchObject({
      calories: '328',
      protein: '25000',
      carbs: '31000',
      vitamin_a: 'vitamin_a_rae',
    });

    const items: CatalogItemInput[] = [];
    for await (const item of release.foods) {
      if (item) items.push(item);
    }
    expect(items).toHaveLength(1);
    expect(items[0]!.nutrients).toEqual({
      '328': 274,
      '25000': 0.5,
      '51200': 15,
      '51330': 120,
      vitamin_a_rae: 25,
    });
  });

  it('parseCiqualArchive rejects an archive without usable composition data', async () => {
    mockZip.files.set(
      'const_2020_07_07.xml',
      Buffer.from('<TABLE></TABLE>', 'latin1')
    );
    mockZip.files.set(
      'alim_2020_07_07.xml',
      Buffer.from(
        '<TABLE><ALIM><alim_code>1000</alim_code><alim_nom_fr>Eau</alim_nom_fr></ALIM></TABLE>',
        'latin1'
      )
    );
    mockZip.files.set(
      'compo_2020_07_07.xml',
      Buffer.from('<TABLE></TABLE>', 'latin1')
    );

    await expect(
      parseCiqualArchive('/tmp/ciqual.zip', { version: '2020', minFoods: 1 })
    ).rejects.toThrow(/foods with nutrient data/i);
  });
});
