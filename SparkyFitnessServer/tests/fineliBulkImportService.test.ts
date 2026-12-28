import { beforeEach, describe, expect, it, vi } from 'vitest';
import zlib from 'node:zlib';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

const bulkImport = vi.hoisted(() => ({
  client: undefined as unknown,
  save: vi.fn(),
  finish: vi.fn(async () => {}),
}));
const beginBulkImportMock = vi.hoisted(() => vi.fn());
vi.mock('../services/bulkImports.js', () => ({
  beginBulkImport: beginBulkImportMock,
  readBulkImport: vi.fn(),
  failAbandonedBulkImports: vi.fn(),
  bulkImportLockKey: (kind: string, userId: string, lockScope?: string) =>
    `bulk-import:${kind}:${lockScope ?? userId}`,
}));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import { getSystemClient } from '../db/poolManager.js';
import { startFineliImport } from '../services/fineliBulkImportService.js';

/** A ZIP with stored (uncompressed) entries. */
function buildZip(files: Record<string, Buffer>): Buffer {
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBytes = Buffer.from(name, 'utf-8');
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    directory.push(entry, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

const csv = (lines: string[]): string => `${lines.join('\r\n')}\r\n`;

interface PackageOptions {
  foods?: number;
  components?: number;
  encoding?: 'utf-8' | 'latin1';
  emptyValues?: boolean;
}

/**
 * A package in Fineli's layout: a few described foods, padded with filler
 * foods and components up to the size of a real Basic package.
 */
function fineliZip({
  foods = 3000,
  components = 55,
  encoding = 'utf-8',
  emptyValues = false,
}: PackageOptions = {}): Buffer {
  const filler = Array.from({ length: foods - 2 }, (_, i) => 100 + i);
  const codes = [
    'ENERC;KJ',
    'CHOAVL;G',
    'FIBC;G',
    'PROT;G',
    'FAT;G',
    'NA;MG',
    'VITA;UG',
    'WATER;G',
  ];
  while (codes.length < components) codes.push(`X${codes.length};MG`);

  const names = (language: string, oat: string, salmon: string) =>
    csv([
      'FOODID;FOODNAME;LANG',
      `1;${oat};${language}`,
      `2;${salmon};${language}`,
      ...filler.map((id) => `${id};FILLER ${id};${language}`),
    ]);
  const units = (language: string, decilitre: string, energy: string) =>
    csv([
      'THSCODE;DESCRIPT;LANG',
      `DL;${decilitre};${language}`,
      `PORT1000KJ;${energy};${language}`,
    ]);
  const nutrients = (language: string, energy: string) =>
    csv(['THSCODE;DESCRIPT;LANG', `ENERC;${energy};${language}`]);

  const files: Record<string, string> = {
    'descript.txt': 'Versio. Version. Release. 20.0\r\n',
    'food.csv': csv([
      'FOODID;FOODNAME;FOODTYPE;IGCLASS',
      '1;KAURAHIUTALE;FOOD;CEREAL',
      '2;LOHI, SAVUSTETTU;FOOD;FISH',
      ...filler.map((id) => `${id};FILLER ${id};DISH;MISC`),
    ]),
    'foodname_FI.csv': names('FI', 'KAURAHIUTALE', 'LOHI, SÄVUSTETTU'),
    'foodname_SV.csv': names('SV', 'HAVREFLINGA', 'LAX, RÖKT'),
    'foodname_EN.csv': names('EN', 'OAT FLAKE', 'Salmon, smoked (ASC)'),
    'component.csv': csv(['EUFDNAME;COMPUNIT', ...codes]),
    // The extra column of Release 20 must not matter.
    'component_value.csv': csv([
      'FOODID;EUFDNAME;BESTLOC;ACQTYPE;METHTYPE;METHIND',
      '1;ENERC;1523,0;S;S;MI1',
      '1;CHOAVL;56,500;S;S;MI1',
      '1;FIBC;10,600;S;S;MI1',
      '1;PROT;13,000;S;S;MI1',
      '1;FAT;7,100;S;S;MI1',
      '1;NA;;S;S;MI1',
    ]),
    'eufdname_FI.csv': nutrients('FI', 'energia'),
    'eufdname_SV.csv': nutrients('SV', 'energi'),
    'eufdname_EN.csv': nutrients('EN', 'energy,calculated'),
    'foodaddunit.csv': csv([
      'FOODID;FOODUNIT;MASS',
      '1;DL;35,00',
      '1;PORT1000KJ;65,70',
      '1;DL;0',
    ]),
    'foodunit_FI.csv': units('FI', 'desilitra', 'annos 1000 kJ'),
    'foodunit_SV.csv': units('SV', 'deciliter', 'portion 1000 kJ'),
    'foodunit_EN.csv': units('EN', 'decilitre', 'portion 1000 kJ'),
  };
  if (emptyValues) {
    files['component_value.csv'] = csv(['FOODID;EUFDNAME;BESTLOC']);
  }
  return buildZip(
    Object.fromEntries(
      Object.entries(files).map(([name, text]) => [
        `Fineli_Rel20/${name}`,
        Buffer.from(text, encoding),
      ])
    )
  );
}

interface StagedItem {
  names: Record<string, string>;
  searchText: string;
  nutrients: Record<string, number>;
  householdMeasures: {
    descriptions: Record<string, string>;
    grams: number;
  }[];
}

const mockQuery = vi.fn();
const mockClient = { query: mockQuery, release: vi.fn() };

const queries = (needle: string) =>
  mockQuery.mock.calls.filter((call) => String(call[0]).includes(needle));

/** The staged items, decoded from the insert statements' parameters. */
function stagedItems(): Map<string, StagedItem> {
  const items = new Map<string, StagedItem>();
  for (const call of queries('INSERT INTO system.food_catalog_items')) {
    const values = call[1] as string[];
    for (let base = 2; base + 6 < values.length; base += 7) {
      items.set(values[base]!, {
        names: JSON.parse(values[base + 1]!),
        searchText: values[base + 2]!,
        nutrients: JSON.parse(values[base + 3]!),
        householdMeasures: JSON.parse(values[base + 5]!),
      });
    }
  }
  return items;
}

async function runImport(zip: Buffer) {
  const started = await startFineliImport('admin-1', { zip });
  return started!.done;
}

describe('fineliBulkImportService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bulkImport.client = mockClient;
    beginBulkImportMock.mockResolvedValue(bulkImport);
    mockQuery.mockImplementation(async (sql: unknown) => {
      const text = String(sql);
      if (text.includes('FROM system.food_catalog_sources')) {
        return { rows: [] };
      }
      if (text.includes('COUNT(*)')) return { rows: [{ count: 0 }] };
      return { rows: [{ '?column?': 1 }], rowCount: 1 };
    });
    vi.mocked(getSystemClient).mockResolvedValue(
      mockClient as unknown as import('pg').PoolClient
    );
  });

  it.each(['utf-8', 'latin1'] as const)(
    'imports a %s package with sentence-case names',
    async (encoding) => {
      const status = await runImport(fineliZip({ encoding }));

      expect(status).toMatchObject({ status: 'completed', imported: 3000 });
      const salmon = stagedItems().get('2')!;
      expect(salmon.names).toEqual({
        fi: 'Lohi, sävustettu',
        sv: 'Lax, rökt',
        // Already in mixed case: left as published.
        en: 'Salmon, smoked (ASC)',
      });
      expect(salmon.searchText).toContain('lax');
    }
  );

  it('stores kcal, leaves missing values out and reads portions', async () => {
    await runImport(fineliZip());

    const oat = stagedItems().get('1')!;
    expect(oat.nutrients).toEqual({
      ENERC: 364.006,
      CHOAVL: 56.5,
      FIBC: 10.6,
      PROT: 13,
      FAT: 7.1,
    });
    // The energy-defined unit and the zero weight are skipped.
    expect(oat.householdMeasures).toEqual([
      {
        descriptions: { fi: 'desilitra', sv: 'deciliter', en: 'decilitre' },
        grams: 35,
      },
    ]);

    const upsert = queries('INSERT INTO system.food_catalog_sources').at(-1)!;
    const written = JSON.stringify(upsert[1]);
    expect(written).toContain('20 (2019)');
    expect(written).toContain('kcal');
    expect(written).toContain('dietary_fiber');
    expect(written).toContain('Finnish Institute for Health and Welfare');
  });

  it.each([
    ['the food industry package', fineliZip({ foods: 1370, components: 40 })],
    ['another ZIP', buildZip({ 'readme.txt': Buffer.from('hello') })],
    ['a package with no nutrient values', fineliZip({ emptyValues: true })],
  ])('refuses %s and leaves the catalog alone', async (_name, zip) => {
    await expect(runImport(zip)).rejects.toThrow('Basic package 2');

    expect(queries('system.food_catalog_items')).toHaveLength(0);
    expect(queries('system.food_catalog_sources')).toHaveLength(0);
  });
});
