import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { parseCofidWorkbook } from '../services/cofidBulkImportService.js';
import type { CatalogItemInput } from '../models/foodCatalogRepository.js';
import type { XlsxCellValue } from '../utils/xlsxStreamReader.js';

const mockSheets = vi.hoisted(() => ({
  sheetNames: [] as string[],
  rowsBySheet: new Map<string, XlsxCellValue[][]>(),
}));

vi.mock('../utils/xlsxStreamReader.js', () => ({
  openXlsxWorkbook: vi.fn(
    async (
      _filePath: string,
      opts?: { sheetName?: string; sheetIndex?: number }
    ) => {
      const sheetName = opts?.sheetName ?? mockSheets.sheetNames[0];
      const rows = mockSheets.rowsBySheet.get(sheetName) ?? [];
      async function* iter() {
        for (const row of rows) {
          yield row;
        }
      }
      return {
        sheetNames: mockSheets.sheetNames,
        rows: iter(),
      };
    }
  ),
}));

// Prevent EventEmitter warnings in tests if any listeners attach
EventEmitter.defaultMaxListeners = 20;

describe('parseCofidWorkbook', () => {
  beforeEach(() => {
    mockSheets.sheetNames = [
      '1.3 Proximates',
      '1.4 Inorganics',
      '1.5 Vitamins',
    ];
    mockSheets.rowsBySheet = new Map([
      [
        '1.3 Proximates',
        [
          [
            'Food Code',
            'Food Name',
            'Description',
            'Group',
            'Previous',
            'Main data references',
            'Footnote',
            'Water (g)',
            'Protein (g)',
            'Fat (g)',
            'Carbohydrate (g)',
            'Energy (kcal) (kcal)',
            'AOAC fibre (g)',
            'Total sugars (g)',
          ],
          [
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            'WATER',
            'PROT',
            'FAT',
            'CHO',
            'KCALS',
            'AOACFIB',
            'TOTSUG',
          ],
          [
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            'Water',
            'Protein',
            'Fat',
            'Carbohydrate',
            'kcal',
            'AOAC fibre',
            'Total sugars',
          ],
          [
            '13-145',
            'Ackee, canned, drained',
            '8 cans',
            'DG',
            '554',
            'MW4',
            null,
            '76.7',
            '2.9',
            '15.2',
            '0.8',
            '151',
            'Tr',
            'N',
          ],
        ],
      ],
      [
        '1.4 Inorganics',
        [
          [
            'Food Code',
            'Food Name',
            'Description',
            'Group',
            'Previous',
            'Main data references',
            'Footnote',
            'Sodium (mg)',
            'Iron (mg)',
          ],
          [null, null, null, null, null, null, null, 'NA', 'FE'],
          [null, null, null, null, null, null, null, 'Sodium', 'Iron'],
          [
            '13-145',
            'Ackee, canned, drained',
            '8 cans',
            'DG',
            null,
            null,
            null,
            '240',
            '0.70',
          ],
        ],
      ],
      [
        '1.5 Vitamins',
        [
          [
            'Food Code',
            'Food Name',
            'Description',
            'Group',
            'Previous',
            'Main data references',
            'Footnote',
            'Vitamin C (mg)',
          ],
          [null, null, null, null, null, null, null, 'VITC'],
          [null, null, null, null, null, null, null, 'Vitamin C'],
          [
            '13-145',
            'Ackee, canned, drained',
            '8 cans',
            'DG',
            null,
            null,
            null,
            '30',
          ],
        ],
      ],
    ]);
  });

  it('merges proximates, inorganics, and vitamins per food code and omits Tr/N', async () => {
    const release = await parseCofidWorkbook('/tmp/cofid.xlsx', {
      version: '2021',
      minFoods: 1,
    });

    expect(release.version).toBe('2021');
    expect(release.languages).toEqual(['en']);
    expect(release.columnMapping).toMatchObject({
      calories: 'KCALS',
      protein: 'PROT',
      carbs: 'CHO',
      fat: 'FAT',
      dietary_fiber: 'AOACFIB',
      sugars: 'TOTSUG',
      sodium: 'NA',
      iron: 'FE',
      vitamin_c: 'VITC',
      water_ml: 'WATER',
    });

    const items: CatalogItemInput[] = [];
    for await (const item of release.foods) {
      if (item) items.push(item);
    }

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      externalId: '13-145',
      names: { en: 'Ackee, canned, drained' },
      groupCode: 'DG',
      basis: '100g',
      nutrients: {
        WATER: 76.7,
        PROT: 2.9,
        FAT: 15.2,
        CHO: 0.8,
        KCALS: 151,
        NA: 240,
        FE: 0.7,
        VITC: 30,
      },
    });
    const nutrients = items[0]!.nutrients as Record<string, number>;
    expect(nutrients.AOACFIB).toBeUndefined();
    expect(nutrients.TOTSUG).toBeUndefined();
  });

  it('rejects workbooks missing the 1.3 Proximates sheet', async () => {
    mockSheets.sheetNames = ['Sheet1'];
    await expect(
      parseCofidWorkbook('/tmp/wrong.xlsx', { minFoods: 1 })
    ).rejects.toThrow(/not a CoFID Integrated Dataset/i);
  });
});
