import { describe, expect, it, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import { blsBulkImportStatusSchema } from '@workspace/shared';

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
  bulkImportLockKey: (kind: string, userId: string, lockScope?: string) =>
    `bulk-import:${kind}:${lockScope ?? userId}`,
}));

vi.mock('../config/logging.js', () => ({
  log: vi.fn(),
}));

const blsServiceMock = vi.hoisted(() => ({
  downloadBlsArchiveToFile: vi.fn(),
}));
vi.mock('../integrations/bls/blsService.js', () => ({
  OFFICIAL_BLS_ARCHIVE_URL: 'https://example.com/BLS_4_0_2025_DE.zip',
  downloadBlsArchiveToFile: blsServiceMock.downloadBlsArchiveToFile,
}));

import { getSystemClient } from '../db/poolManager.js';
import { readBulkImport } from '../services/bulkImports.js';
import { log } from '../config/logging.js';
import {
  startBlsImport,
  getBlsImportStatus,
  getBlsCatalogStatus,
  deleteBlsCatalog,
  setBlsCatalogVisibility,
} from '../services/blsBulkImportService.js';

// --- Fixtures ---------------------------------------------------------------

const MAIN_HEADER = [
  'BLS Code',
  'Lebensmittelbezeichnung',
  'Food name',
  'ENERCJ Energie (Kilojoule) [kJ/100g]',
  'ENERCJ Datenherkunft',
  'ENERCJ Referenz',
  'ENERCC Energie (Kilokalorien) [kcal/100g]',
  'ENERCC Datenherkunft',
  'ENERCC Referenz',
  'PROT625 Protein (Nx6,25) [g/100g]',
  'PROT625 Datenherkunft',
  'PROT625 Referenz',
  'WATER Wasser [g/100g]',
  'WATER Datenherkunft',
  'WATER Referenz',
];

const COMPONENTS_HEADER = [
  'Index',
  'Nährstoffcode / Component code',
  'Nährstoffbezeichnung',
  'Component name',
  'Einheit / Unit',
  'Nährstoffgruppe',
  'Component group',
];

const COMPONENTS: Array<[string, string, string, string]> = [
  ['ENERCJ', 'Energie (Kilojoule)', 'Energy (kilojoule)', 'kJ'],
  ['ENERCC', 'Energie (Kilokalorien)', 'Energy (kilocalorie)', 'kcal'],
  ['WATER', 'Wasser', 'Water', 'g'],
  ['PROT625', 'Protein (Nx6,25)', 'Protein (Nx6.25)', 'g'],
  ['FAT', 'Fett', 'Fat', 'g'],
  ['CHO', 'Kohlenhydrate, verfügbar', 'Carbohydrate, available', 'g'],
  ['FIBT', 'Ballaststoffe, gesamt', 'Fibre, dietary, total', 'g'],
  ['ALC', 'Alkohol (Ethanol)', 'Alcohol (Ethanol)', 'g'],
  [
    'FASAT',
    'Fettsäuren, gesättigt, gesamt',
    'Fatty acids, saturated, total',
    'g',
  ],
  [
    'FAPU',
    'Fettsäuren, mehrfach ungesättigt, gesamt',
    'Fatty acids, polyunsaturated, total',
    'g',
  ],
  [
    'FAMS',
    'Fettsäure, einfach ungesättigt, gesamt',
    'Fatty acids, monounsaturated, total',
    'g',
  ],
  ['CHORL', 'Cholesterin', 'Cholesterol', 'mg'],
  ['NA', 'Natrium', 'Sodium', 'mg'],
  ['K', 'Kalium', 'Potassium', 'mg'],
  ['CA', 'Calcium', 'Calcium', 'mg'],
  ['FE', 'Eisen', 'Iron', 'mg'],
  [
    'VITA',
    'Vitamin A, Retinol-Äquivalent (RE)',
    'Vitamin A, retinol equivalents (RE)',
    'µg',
  ],
  ['VITC', 'Vitamin C', 'Vitamin C', 'mg'],
  [
    'SUGAR',
    'Zucker (Mono- und Disaccharide), gesamt',
    'Sugars (mono- and disaccharides), total',
    'g',
  ],
];

async function buildComponentsXlsx(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Components');
  sheet.addRow(COMPONENTS_HEADER);
  COMPONENTS.forEach(([code, de, en, unit], index) => {
    sheet.addRow([index + 1, code, de, en, unit, 'Gruppe', 'Group']);
  });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

interface MainRow {
  code: string;
  de: string;
  en: string;
  enercJ?: number | null;
  enercc?: number | null;
  protein?: number | null;
  water?: number | null;
}

async function buildMainXlsx(rows: MainRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('BLS_4_0_Daten_2025_DE');
  sheet.addRow(MAIN_HEADER);
  for (const row of rows) {
    sheet.addRow([
      row.code,
      row.de,
      row.en,
      row.enercJ ?? null,
      'Formelberechnung',
      '-',
      row.enercc ?? null,
      'Formelberechnung',
      '-',
      row.protein ?? null,
      'Analyse',
      '-',
      row.water ?? null,
      'Analyse',
      '-',
    ]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** ZIP archive builder (deflate), same style as the CNF bulk import test. */
function createMockZip(files: Array<{ name: string; data: Buffer }>): Buffer {
  const localHeaders: Buffer[] = [];
  const centralHeaders: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = Buffer.from(file.name, 'utf8');
    const body = zlib.deflateRawSync(file.data);

    const local = Buffer.alloc(30 + nameBytes.length + body.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8); // Deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(zlib.crc32(file.data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(file.data.length, 22);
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
    cd.writeUInt32LE(zlib.crc32(file.data), 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(file.data.length, 24);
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

async function buildBlsZip(
  mainRows: MainRow[],
  mainFileName = 'BLS_4_0_Daten_2025_DE.xlsx'
): Promise<Buffer> {
  const [main, components] = await Promise.all([
    buildMainXlsx(mainRows),
    buildComponentsXlsx(),
  ]);
  return createMockZip([
    { name: `BLS_4_0_2025_DE/${mainFileName}`, data: main },
    { name: 'BLS_4_0_2025_DE/BLS_4_0_Components_DE_EN.xlsx', data: components },
  ]);
}

const THREE_FOODS: MainRow[] = [
  {
    code: 'C131000',
    de: 'Hafer ganzes Korn, roh',
    en: 'Oat whole grain, raw',
    enercJ: 1443,
    enercc: 343,
    protein: 13.5,
    // 0.1 + 0.2 keeps the XLSX float artifact 0.30000000000000004
    water: 0.1 + 0.2,
  },
  {
    code: 'C131100',
    de: 'Hähnchenbrust, roh',
    en: 'Chicken breast, raw',
    enercJ: 513.4,
    enercc: 123,
    // protein missing on purpose: must be omitted, never written as 0
    protein: null,
    water: 74.2,
  },
  {
    code: 'C131200',
    de: 'Rindfleisch, roh',
    en: 'Beef, raw',
    enercJ: 613,
    enercc: 147,
    protein: 21.2,
    water: 70.1,
  },
];

// --- Helpers ----------------------------------------------------------------

type QueryCall = [string, unknown[]?];

function callsContaining(mockQuery: ReturnType<typeof vi.fn>, text: string) {
  return mockQuery.mock.calls.filter(
    (call) => typeof call[0] === 'string' && call[0].includes(text)
  );
}

function lastIndexWhere(values: string[], probe: (value: string) => boolean) {
  for (let i = values.length - 1; i >= 0; i--) {
    if (probe(values[i])) return i;
  }
  return -1;
}

/** Decodes the values array of an insertCatalogItems call into item objects. */
function insertedItems(call: QueryCall) {
  const values = call[1] as unknown[];
  const sourceKey = values[0];
  const releaseVersion = values[1];
  const items = [];
  for (let base = 2; base + 6 < values.length; base += 7) {
    items.push({
      externalId: values[base],
      names: JSON.parse(values[base + 1] as string),
      searchText: values[base + 2],
      nutrients: JSON.parse(values[base + 3] as string),
      basis: values[base + 4],
      householdMeasures: JSON.parse(values[base + 5] as string),
      groupCode: values[base + 6],
    });
  }
  return { sourceKey, releaseVersion, items };
}

describe('blsBulkImportService', () => {
  const mockQuery = vi.fn();
  const mockClient = {
    query: mockQuery,
    release: vi.fn(),
  };
  let existingSourceRow: Record<string, unknown> | null = null;
  let lockGranted = true;
  // Snapshots of every saved status: the service mutates one status object,
  // so mock call arguments alone all show the final state.
  let savedStatuses: Array<Record<string, unknown>>;

  beforeEach(() => {
    vi.clearAllMocks();
    existingSourceRow = null;
    lockGranted = true;
    savedStatuses = [];
    bulkImport.client = mockClient;
    beginBulkImportMock.mockResolvedValue(bulkImport);
    bulkImport.save.mockImplementation(async (status: unknown) => {
      savedStatuses.push({ ...(status as Record<string, unknown>) });
    });
    bulkImport.finish.mockResolvedValue(undefined);
    mockQuery.mockImplementation(async (sql: unknown) => {
      const text = String(sql);
      if (text.includes('pg_try_advisory_lock')) {
        return { rows: [{ locked: lockGranted }] };
      }
      if (text.includes('pg_advisory_unlock')) {
        return { rows: [{ unlocked: true }] };
      }
      if (text.includes('FROM system.food_catalog_sources')) {
        return { rows: existingSourceRow ? [existingSourceRow] : [] };
      }
      if (text.includes('COUNT(*)')) {
        return { rows: [{ count: 42 }] };
      }
      return { rows: [], rowCount: 1 };
    });
    vi.mocked(getSystemClient).mockResolvedValue(
      mockClient as unknown as import('pg').PoolClient
    );
  });

  it('imports catalog items with the BLS import contract and no public.foods rows', async () => {
    const zip = await buildBlsZip(THREE_FOODS);
    const started = await startBlsImport('user-1', { zip });
    expect(started).not.toBeNull();
    const status = await started!.done;

    // The shared lock scope is passed to beginBulkImport. (The status object
    // is mutated in place while the import runs, so only its stable fields
    // are asserted here.)
    const beginArgs = beginBulkImportMock.mock.calls[0] as unknown[];
    expect(beginArgs[0]).toBe('bls');
    expect(beginArgs[1]).toBe('user-1');
    expect(beginArgs[2]).toMatchObject({ userId: 'user-1' });
    expect(beginArgs[3]).toEqual({ lockScope: 'shared-catalog' });

    // Catalog items were written under the parsed release version.
    const itemInserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_items'
    );
    expect(itemInserts.length).toBeGreaterThan(0);
    const { sourceKey, releaseVersion, items } = insertedItems(
      itemInserts[0] as QueryCall
    );
    expect(sourceKey).toBe('bls');
    expect(releaseVersion).toBe('4.0 (2025)');
    expect(items).toHaveLength(3);

    const oat = items.find((item) => item.externalId === 'C131000')!;
    expect(oat.names).toEqual({
      de: 'Hafer ganzes Korn, roh',
      en: 'Oat whole grain, raw',
    });
    expect(oat.basis).toBe('100g');
    expect(oat.groupCode).toBe('C1');
    expect(oat.householdMeasures).toEqual([]);
    expect(oat.nutrients.ENERCC).toBe(343);
    expect(oat.nutrients.PROT625).toBe(13.5);
    // Float artifact rounded to at most 6 decimals.
    expect(oat.nutrients.WATER).toBe(0.3);
    // Datenherkunft/Referenz columns are not imported as nutrients.
    expect(Object.keys(oat.nutrients).sort()).toEqual([
      'ENERCC',
      'ENERCJ',
      'PROT625',
      'WATER',
    ]);

    const chicken = items.find((item) => item.externalId === 'C131100')!;
    // Missing values are omitted, never zeroed.
    expect(chicken.nutrients.PROT625).toBeUndefined();
    expect(chicken.nutrients.WATER).toBe(74.2);

    // No per-user food library or diary tables are touched.
    const allSql = mockQuery.mock.calls.map((call) => String(call[0]));
    for (const sql of allSql) {
      expect(sql).not.toMatch(/INSERT INTO foods\b/);
      expect(sql).not.toMatch(/FROM foods\b/);
      expect(sql).not.toMatch(/public\.foods/);
      expect(sql).not.toMatch(/food_entries/);
      expect(sql).not.toMatch(/food_variants/);
      expect(sql).not.toMatch(/meal_foods/);
    }

    // The source row carries the import contract metadata. The final upsert
    // inserts is_active TRUE but never updates it on conflict (FIX: a
    // re-import preserves the admin's visibility switch).
    const sourceUpserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_sources'
    );
    const finalUpsert = sourceUpserts[sourceUpserts.length - 1] as QueryCall;
    const finalUpsertSql = String(finalUpsert[0]);
    expect(finalUpsertSql).toContain('ON CONFLICT (source_key) DO UPDATE');
    expect(finalUpsertSql).not.toContain('is_active = EXCLUDED.is_active');
    const upsertValues = finalUpsert[1] as unknown[];
    expect(upsertValues[0]).toBe('bls');
    expect(upsertValues[1]).toBe(
      'German Federal Food Code (Bundeslebensmittelschlüssel)'
    );
    expect(upsertValues[2]).toBe('4.0 (2025)');
    expect(upsertValues[3]).toEqual(['de', 'en']);
    const dictionary = JSON.parse(upsertValues[4] as string);
    expect(dictionary.ENERCC).toEqual({
      names: {
        de: 'Energie (Kilokalorien)',
        en: 'Energy (kilocalorie)',
      },
      unit: 'kcal',
    });
    const columnMapping = JSON.parse(upsertValues[5] as string);
    expect(columnMapping).toMatchObject({
      calories: 'ENERCC',
      protein: 'PROT625',
      fat: 'FAT',
      carbs: 'CHO',
      dietary_fiber: 'FIBT',
      alcohol_g: 'ALC',
      water_ml: 'WATER',
      saturated_fat: 'FASAT',
      polyunsaturated_fat: 'FAPU',
      monounsaturated_fat: 'FAMS',
      cholesterol: 'CHORL',
      sodium: 'NA',
      potassium: 'K',
      calcium: 'CA',
      iron: 'FE',
      vitamin_a: 'VITA',
      vitamin_c: 'VITC',
      sugars: 'SUGAR',
    });
    expect(columnMapping.trans_fat).toBeUndefined();
    expect(columnMapping.caffeine_mg).toBeUndefined();
    const releaseMeta = JSON.parse(upsertValues[6] as string);
    expect(releaseMeta.foodCount).toBe(3);
    expect(releaseMeta.license).toBe('CC BY 4.0');
    expect(releaseMeta.attribution).toContain('Max Rubner-Institut');
    expect(typeof releaseMeta.importedAt).toBe('string');

    // Final status matches the shared contract and finish() saved it.
    expect(blsBulkImportStatusSchema.safeParse(status).success).toBe(true);
    expect(status).toMatchObject({
      isRunning: false,
      status: 'completed',
      progress: 100,
      total: 3,
      processed: 3,
      imported: 3,
      updated: 0,
    });
    expect(bulkImport.finish).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'completed', isRunning: false })
    );
  });

  it('imports from a URL by streaming the download to a temp file', async () => {
    const zip = await buildBlsZip(THREE_FOODS);
    blsServiceMock.downloadBlsArchiveToFile.mockImplementation(
      async (_url: string, destinationPath: string) => {
        await fs.promises.writeFile(destinationPath, zip);
      }
    );

    const started = await startBlsImport('user-1', {
      url: 'https://example.com/BLS_4_0_2025_DE.zip',
    });
    expect(started).not.toBeNull();
    const status = await started!.done;

    // The download went to a temp file path, not into a memory buffer.
    expect(blsServiceMock.downloadBlsArchiveToFile).toHaveBeenCalledWith(
      'https://example.com/BLS_4_0_2025_DE.zip',
      expect.any(String)
    );
    const itemInserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_items'
    );
    expect(itemInserts.length).toBeGreaterThan(0);
    const { items } = insertedItems(itemInserts[0] as QueryCall);
    expect(items).toHaveLength(3);

    // The download URL is recorded in the release metadata.
    const sourceUpserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_sources'
    );
    const finalUpsert = sourceUpserts[sourceUpserts.length - 1] as QueryCall;
    const releaseMeta = JSON.parse((finalUpsert[1] as unknown[])[6] as string);
    expect(releaseMeta.sourceUrl).toBe(
      'https://example.com/BLS_4_0_2025_DE.zip'
    );
    expect(status).toMatchObject({
      isRunning: false,
      status: 'completed',
      imported: 3,
    });
  });

  it('saves progress after each batch of 100 foods', async () => {
    const rows: MainRow[] = [];
    for (let i = 0; i < 205; i++) {
      rows.push({
        code: `C9${String(i).padStart(5, '0')}`,
        de: `Lebensmittel ${i}`,
        en: `Food ${i}`,
        enercc: 100 + i,
      });
    }
    const zip = await buildBlsZip(rows);
    const started = await startBlsImport('user-1', { zip });
    const status = await started!.done;

    expect(status.imported).toBe(205);
    const itemInserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_items'
    );
    expect(itemInserts).toHaveLength(3); // 100 + 100 + 5
    const savedProcessed = savedStatuses
      .map((saved) => saved.processed)
      .filter(
        (processed): processed is number => typeof processed === 'number'
      );
    // Three batch saves (100, 200, 205) plus the final completed save.
    expect(savedProcessed).toEqual([100, 200, 205, 205]);
  });

  it('switches the release on re-import and deletes the previous release rows', async () => {
    // A previous release is live.
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: '4.0 (2025)',
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: true,
      release_meta: {},
    };
    const zip = await buildBlsZip(THREE_FOODS, 'BLS_4_1_Daten_2026_DE.xlsx');
    const started = await startBlsImport('user-1', { zip });
    const status = await started!.done;
    expect(status.status).toBe('completed');

    const allSql = mockQuery.mock.calls.map((call) => String(call[0]));
    // Orphans are pruned up front, keeping only the live release (rows of
    // the target release left by a crashed import are cleared so the batch
    // inserts cannot collide with them).
    const pruneCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('NOT (release_version = ANY')
    );
    expect(pruneCall).toBeDefined();
    expect(pruneCall![1] as unknown[]).toEqual(['bls', ['4.0 (2025)']]);
    // Items are written under the new release...
    const itemInserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_items'
    );
    const { releaseVersion } = insertedItems(itemInserts[0] as QueryCall);
    expect(releaseVersion).toBe('4.1 (2026)');
    // ...and the final transaction removes every other release's rows.
    const switchDelete = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('release_version <> $2')
    );
    expect(switchDelete).toBeDefined();
    expect((switchDelete![1] as unknown[]).slice(0, 2)).toEqual([
      'bls',
      '4.1 (2026)',
    ]);
    // The switch happens inside one transaction: BEGIN precedes the upsert
    // and the delete, COMMIT follows them.
    const beginIndex = lastIndexWhere(allSql, (sql) => sql === 'BEGIN');
    const commitIndex = lastIndexWhere(allSql, (sql) => sql === 'COMMIT');
    const upsertIndex = lastIndexWhere(allSql, (sql) =>
      sql.includes('INSERT INTO system.food_catalog_sources')
    );
    const deleteIndex = lastIndexWhere(allSql, (sql) =>
      sql.includes('release_version <> $2')
    );
    expect(beginIndex).toBeLessThan(upsertIndex);
    expect(upsertIndex).toBeLessThan(deleteIndex);
    expect(deleteIndex).toBeLessThan(commitIndex);
  });

  it('re-import of the live release replaces its rows batch by batch', async () => {
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: '4.0 (2025)',
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: true,
      release_meta: {},
    };
    const zip = await buildBlsZip(THREE_FOODS);
    const started = await startBlsImport('user-1', { zip });
    const status = await started!.done;
    expect(status.status).toBe('completed');

    // The up-front prune keeps the live (and target) release...
    const pruneCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('NOT (release_version = ANY')
    );
    expect(pruneCall).toBeDefined();
    expect(pruneCall![1] as unknown[]).toEqual(['bls', ['4.0 (2025)']]);
    // ...and each batch deletes its own external ids before inserting.
    const batchDelete = mockQuery.mock.calls.find(
      (call) =>
        String(call[0]).includes('DELETE FROM system.food_catalog_items') &&
        String(call[0]).includes('ANY') &&
        !String(call[0]).includes('NOT (release_version = ANY')
    );
    expect(batchDelete).toBeDefined();
    expect((batchDelete![1] as unknown[])[0]).toBe('bls');
    expect((batchDelete![1] as unknown[])[1]).toBe('4.0 (2025)');
    expect((batchDelete![1] as unknown[])[2]).toEqual([
      'C131000',
      'C131100',
      'C131200',
    ]);
  });

  it('reports replaced rows as updated and new rows as added on a same-version re-import', async () => {
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: '4.0 (2025)',
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: true,
      release_meta: {},
    };
    // The batch delete reports how many rows actually existed: 2 of the 3
    // foods were already in the catalog, 1 is new.
    mockQuery.mockImplementation(async (sql: unknown) => {
      const text = String(sql);
      if (text.includes('pg_try_advisory_lock')) {
        return { rows: [{ locked: true }] };
      }
      if (text.includes('pg_advisory_unlock')) {
        return { rows: [{ unlocked: true }] };
      }
      if (text.includes('FROM system.food_catalog_sources')) {
        return { rows: [existingSourceRow] };
      }
      if (
        text.includes('DELETE FROM system.food_catalog_items') &&
        text.includes('external_id = ANY') &&
        !text.includes('NOT (external_id = ANY')
      ) {
        return { rows: [], rowCount: 2 };
      }
      return { rows: [], rowCount: 1 };
    });
    const zip = await buildBlsZip(THREE_FOODS);
    const started = await startBlsImport('user-1', { zip });
    const status = await started!.done;
    expect(status.status).toBe('completed');
    expect(status.imported).toBe(1);
    expect(status.updated).toBe(2);
    // The release metadata counts every row of the new file.
    const sourceUpserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_sources'
    );
    const finalUpsert = sourceUpserts[sourceUpserts.length - 1] as QueryCall;
    const releaseMeta = JSON.parse((finalUpsert[1] as unknown[])[6] as string);
    expect(releaseMeta.foodCount).toBe(3);
  });

  it('removes live-release rows the new file no longer contains on a same-version re-import', async () => {
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: '4.0 (2025)',
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: true,
      release_meta: {},
    };
    const zip = await buildBlsZip(THREE_FOODS);
    const started = await startBlsImport('user-1', { zip });
    const status = await started!.done;
    expect(status.status).toBe('completed');
    // The final switch deletes live-release rows whose external ids are not
    // in the new file, so a corrected re-release cannot leave ghost foods
    // searchable.
    const stalePrune = mockQuery.mock.calls.find(
      (call) =>
        String(call[0]).includes('DELETE FROM system.food_catalog_items') &&
        String(call[0]).includes('NOT (external_id = ANY')
    );
    expect(stalePrune).toBeDefined();
    expect(stalePrune![1] as unknown[]).toEqual([
      'bls',
      '4.0 (2025)',
      ['C131000', 'C131100', 'C131200'],
    ]);
  });

  it('clears target-release orphans of a crashed import so batch inserts cannot collide', async () => {
    // A crashed first import left a source row without a live version (and
    // orphan rows of the target release) behind.
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: null,
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: false,
      release_meta: {},
    };
    const zip = await buildBlsZip(THREE_FOODS);
    const started = await startBlsImport('user-1', { zip });
    const status = await started!.done;
    expect(status.status).toBe('completed');
    // With no live release the up-front prune keeps nothing, clearing the
    // orphans of the target release.
    const pruneCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('NOT (release_version = ANY')
    );
    expect(pruneCall).toBeDefined();
    expect(pruneCall![1] as unknown[]).toEqual(['bls', []]);
    // Nothing is live, so no batch replace runs before the inserts.
    const batchDelete = mockQuery.mock.calls.find(
      (call) =>
        String(call[0]).includes('DELETE FROM system.food_catalog_items') &&
        String(call[0]).includes('external_id = ANY') &&
        !String(call[0]).includes('NOT (external_id = ANY')
    );
    expect(batchDelete).toBeUndefined();
  });

  it('skips duplicated BLS codes within one file (first occurrence wins)', async () => {
    const rows: MainRow[] = [
      ...THREE_FOODS,
      { code: 'C131000', de: 'Duplikat', en: 'Duplicate' },
    ];
    const zip = await buildBlsZip(rows);
    const started = await startBlsImport('user-1', { zip });
    const status = await started!.done;

    // Four rows carry a code, but the duplicated C131000 is skipped, so no
    // primary-key collision aborts the import.
    expect(status.status).toBe('completed');
    expect(status.processed).toBe(4);
    expect(status.imported).toBe(3);
    const itemInserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_items'
    );
    const { items } = insertedItems(itemInserts[0] as QueryCall);
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.externalId)).toEqual([
      'C131000',
      'C131100',
      'C131200',
    ]);
    expect(items[0].names.de).toBe('Hafer ganzes Korn, roh');
  });

  it('reads a components sheet whose name column sits at index 0', async () => {
    // Regression: the reader checked column indices for truthiness, so a
    // column at index 0 was treated as missing.
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Components');
    sheet.addRow([
      'Nährstoffbezeichnung',
      'Nährstoffcode / Component code',
      'Component name',
      'Einheit / Unit',
    ]);
    sheet.addRow([
      'Energie (Kilokalorien)',
      'ENERCC',
      'Energy (kilocalorie)',
      'kcal',
    ]);
    const components = Buffer.from(await workbook.xlsx.writeBuffer());
    const main = await buildMainXlsx(THREE_FOODS);
    const zip = createMockZip([
      { name: 'BLS_4_0_2025_DE/BLS_4_0_Daten_2025_DE.xlsx', data: main },
      {
        name: 'BLS_4_0_2025_DE/BLS_4_0_Components_DE_EN.xlsx',
        data: components,
      },
    ]);

    const started = await startBlsImport('user-1', { zip });
    const status = await started!.done;
    expect(status.status).toBe('completed');

    const sourceUpserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_sources'
    );
    const finalUpsert = sourceUpserts[sourceUpserts.length - 1] as QueryCall;
    const dictionary = JSON.parse((finalUpsert[1] as unknown[])[4] as string);
    expect(dictionary.ENERCC).toEqual({
      names: {
        de: 'Energie (Kilokalorien)',
        en: 'Energy (kilocalorie)',
      },
      unit: 'kcal',
    });
  });

  it('does not read a year right after the version as a version part', async () => {
    const zip = await buildBlsZip(THREE_FOODS, 'BLS_4_0_2025_DE.xlsx');
    const started = await startBlsImport('user-1', { zip });
    const status = await started!.done;
    expect(status.status).toBe('completed');

    const itemInserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_items'
    );
    const { releaseVersion } = insertedItems(itemInserts[0] as QueryCall);
    expect(releaseVersion).toBe('4.0 (2025)');
    // The release keeps its DOI in the stored attribution.
    // The last source upsert is the release switch (an earlier one only
    // registers the source without a version).
    const upsert = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_sources'
    ).at(-1) as QueryCall;
    expect((upsert[1] as unknown[])[2]).toBe('4.0 (2025)');
    const releaseMeta = JSON.parse((upsert[1] as unknown[])[6] as string);
    expect(releaseMeta.attribution).toContain('Version 4.0');
    expect(releaseMeta.attribution).toContain('DOI:');
  });

  it('deactivates the provider row even when the catalog source is already gone', async () => {
    existingSourceRow = null;
    expect(await deleteBlsCatalog('user-1')).toEqual({ deletedCount: 0 });
    const deleteCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('DELETE FROM system.food_catalog_sources')
    );
    expect(deleteCall).toBeUndefined();
    const deactivate = mockQuery.mock.calls.find(
      (call) =>
        String(call[0]).includes('UPDATE public.external_data_providers') &&
        String(call[0]).includes('is_active = FALSE')
    );
    expect(deactivate).toBeDefined();
  });

  it('destroys the connection instead of pooling it when the unlock fails', async () => {
    const defaultImpl = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation(async (sql: unknown, params?: unknown) => {
      if (String(sql).includes('pg_advisory_unlock')) {
        throw new Error('connection lost');
      }
      return defaultImpl(sql, params);
    });
    await deleteBlsCatalog('user-1');
    expect(mockClient.release).toHaveBeenCalledWith(true);

    mockClient.release.mockClear();
    await setBlsCatalogVisibility(false, 'user-1');
    expect(mockClient.release).toHaveBeenCalledWith(true);
  });

  it('returns the connection to the pool after a clean unlock', async () => {
    await setBlsCatalogVisibility(false, 'user-1');
    expect(mockClient.release).toHaveBeenCalledWith(false);
  });

  it('refuses to show the catalog when no release is imported', async () => {
    existingSourceRow = null;
    expect(await setBlsCatalogVisibility(true, 'user-1')).toEqual({
      noCatalog: true,
    });
    const providerCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('UPDATE public.external_data_providers')
    );
    expect(providerCall).toBeUndefined();
    // The lock is still released.
    const unlockCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('pg_advisory_unlock')
    );
    expect(unlockCall).toBeDefined();
  });

  it('shows the catalog when a release is imported', async () => {
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: '4.0 (2025)',
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: false,
      release_meta: {},
    };
    expect(await setBlsCatalogVisibility(true, 'user-1')).toEqual({
      active: true,
    });
    const providerCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('UPDATE public.external_data_providers')
    );
    expect(providerCall![1] as unknown[]).toEqual([true, 'bls']);
  });

  it('deactivates the seeded provider row when the catalog is deleted', async () => {
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: '4.0 (2025)',
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: true,
      release_meta: {},
    };
    const result = await deleteBlsCatalog('user-1');
    expect(result).toEqual({ deletedCount: 42 });

    // Without this the provider stays in the search source dropdown and
    // returns nothing until a re-import.
    const deactivate = mockQuery.mock.calls.find(
      (call) =>
        String(call[0]).includes('UPDATE public.external_data_providers') &&
        String(call[0]).includes('is_active = FALSE')
    );
    expect(deactivate).toBeDefined();
    expect(deactivate![1]).toEqual(['bls']);
  });

  it('writes nothing when the import cannot start (lock held elsewhere)', async () => {
    beginBulkImportMock.mockResolvedValueOnce(null);
    const zip = await buildBlsZip(THREE_FOODS);
    const started = await startBlsImport('user-1', { zip });
    expect(started).toBeNull();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('fails the import when the status connection is lost mid-run', async () => {
    const zip = await buildBlsZip(THREE_FOODS);
    bulkImport.save.mockRejectedValueOnce(new Error('Connection terminated'));
    const started = await startBlsImport('user-1', { zip });
    await expect(started!.done).rejects.toThrow('Connection terminated');
    expect(bulkImport.finish).toHaveBeenCalledWith(
      expect.objectContaining({ isRunning: false, status: 'failed' })
    );
    // The failure aborts the run: no final release switch happens.
    const switchDelete = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('release_version <> $2')
    );
    expect(switchDelete).toBeUndefined();
  });

  it('rejects archives without the BLS xlsx files', async () => {
    const zip = createMockZip([
      { name: 'readme.txt', data: Buffer.from('hello') },
    ]);
    const started = await startBlsImport('user-1', { zip });
    await expect(started!.done).rejects.toThrow(
      /main data XLSX and the components XLSX were not found/
    );
    // The service's own validation error keeps its specific message.
    expect(bulkImport.finish).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        error: expect.stringContaining(
          'main data XLSX and the components XLSX were not found'
        ),
      })
    );
  });

  it('sanitizes a database error in the persisted status and logs the full error', async () => {
    const zip = await buildBlsZip(THREE_FOODS);
    const pgError = Object.assign(
      new Error(
        'duplicate key value violates unique constraint "food_catalog_items_pkey"'
      ),
      // Real pg errors carry a SQLSTATE code and a severity.
      { code: '23505', severity: 'ERROR' }
    );
    mockQuery.mockImplementation(async (sql: unknown) => {
      const text = String(sql);
      if (text.includes('INSERT INTO system.food_catalog_items')) {
        throw pgError;
      }
      if (text.includes('FROM system.food_catalog_sources')) {
        return { rows: [] };
      }
      return { rows: [], rowCount: 1 };
    });
    const started = await startBlsImport('user-1', { zip });
    await expect(started!.done).rejects.toThrow(/duplicate key value/);
    // The raw driver message (SQL, constraint names) is not persisted...
    expect(bulkImport.finish).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        error:
          'The import failed because of a database or system error; see the server log.',
      })
    );
    // ...but the full error is in the server log.
    expect(log).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('database or system error'),
      pgError
    );
  });

  it('keeps the message of an app error that carries a non-SQLSTATE code (blocked download URL)', async () => {
    // The outbound URL policy error has a string `code` too; it is not a
    // database error and its message tells the admin what to fix.
    const blocked = Object.assign(
      new Error(
        'AI service URL resolves to a private or internal address (10.0.0.5).'
      ),
      { name: 'OutboundUrlBlockedError', code: 'private_network_forbidden' }
    );
    blsServiceMock.downloadBlsArchiveToFile.mockRejectedValueOnce(blocked);
    const started = await startBlsImport('user-1', {
      url: 'http://10.0.0.5/bls.zip',
    });
    await expect(started!.done).rejects.toThrow(/private or internal/);
    expect(bulkImport.finish).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        error: expect.stringContaining('private or internal address'),
      })
    );
  });

  it('sanitizes a Node system error (disk full) in the persisted status', async () => {
    const enospc = Object.assign(
      new Error('ENOSPC: no space left on device, write'),
      { code: 'ENOSPC', errno: -28, syscall: 'write' }
    );
    blsServiceMock.downloadBlsArchiveToFile.mockRejectedValueOnce(enospc);
    const started = await startBlsImport('user-1', {
      url: 'https://blsdb.de/bls.zip',
    });
    await expect(started!.done).rejects.toThrow(/ENOSPC/);
    expect(bulkImport.finish).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        error:
          'The import failed because of a database or system error; see the server log.',
      })
    );
  });

  it('caps the import at maxFoods without switching the live release (first import stays empty)', async () => {
    const rows: MainRow[] = [];
    for (let i = 0; i < 10; i++) {
      rows.push({
        code: `C8${String(i).padStart(5, '0')}`,
        de: `Lebensmittel ${i}`,
        en: `Food ${i}`,
        enercc: 100,
      });
    }
    const zip = await buildBlsZip(rows);
    const started = await startBlsImport('user-1', { zip }, { maxFoods: 4 });
    const status = await started!.done;
    // A truncated run completes with its parsed counts...
    expect(status.status).toBe('completed');
    expect(status.imported).toBe(4);
    expect(status.processed).toBe(4);
    const itemInserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_items'
    );
    const { items } = insertedItems(itemInserts[0] as QueryCall);
    expect(items).toHaveLength(4);
    // ...but the final release switch is skipped entirely: the only source
    // upsert is the pre-import one, which leaves version null (no live
    // release), and no old-release delete runs.
    const sourceUpserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_sources'
    );
    expect(sourceUpserts).toHaveLength(1);
    expect((sourceUpserts[0]![1] as unknown[])[2]).toBeNull();
    const switchDelete = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('release_version <> $2')
    );
    expect(switchDelete).toBeUndefined();
  });

  it('a truncated import leaves the previous live release untouched', async () => {
    // A previous release is live.
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: '4.0 (2025)',
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: true,
      release_meta: {},
    };
    const zip = await buildBlsZip(THREE_FOODS, 'BLS_4_1_Daten_2026_DE.xlsx');
    const started = await startBlsImport('user-1', { zip }, { maxFoods: 2 });
    const status = await started!.done;
    expect(status.status).toBe('completed');
    expect(status.imported).toBe(2);

    // The parsed rows are written under the new release (invisible orphans,
    // pruned at the next import start)...
    const itemInserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_items'
    );
    const { releaseVersion } = insertedItems(itemInserts[0] as QueryCall);
    expect(releaseVersion).toBe('4.1 (2026)');
    // ...but the live release is never switched: no source upsert at all
    // (the pre-upsert only runs when no source exists) and no delete of the
    // previous release's rows.
    const sourceUpserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_sources'
    );
    expect(sourceUpserts).toHaveLength(0);
    const switchDelete = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('release_version <> $2')
    );
    expect(switchDelete).toBeUndefined();
    // The up-front prune kept only the live release; the truncated run's
    // orphan rows of the target release are cleared at the next import start.
    const pruneCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('NOT (release_version = ANY')
    );
    expect(pruneCall![1] as unknown[]).toEqual(['bls', ['4.0 (2025)']]);
  });

  it('keeps a hidden source hidden across a re-import while the new release goes live', async () => {
    // The admin hid the source; a previous release is live.
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: '4.0 (2025)',
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: false,
      release_meta: {},
    };
    const zip = await buildBlsZip(THREE_FOODS, 'BLS_4_1_Daten_2026_DE.xlsx');
    const started = await startBlsImport('user-1', { zip });
    const status = await started!.done;
    expect(status.status).toBe('completed');

    // The final release switch updates the version (the new release goes
    // live) but its ON CONFLICT update never writes is_active, so the hidden
    // source stays hidden.
    const sourceUpserts = callsContaining(
      mockQuery,
      'INSERT INTO system.food_catalog_sources'
    );
    const finalUpsert = sourceUpserts[sourceUpserts.length - 1] as QueryCall;
    const sql = String(finalUpsert[0]);
    expect(sql).toContain('ON CONFLICT (source_key) DO UPDATE');
    expect(sql).not.toContain('is_active = EXCLUDED.is_active');
    expect((finalUpsert[1] as unknown[])[2]).toBe('4.1 (2026)');
    const switchDelete = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('release_version <> $2')
    );
    expect((switchDelete![1] as unknown[]).slice(0, 2)).toEqual([
      'bls',
      '4.1 (2026)',
    ]);
    // No statement of the import flips is_active.
    for (const call of mockQuery.mock.calls) {
      expect(String(call[0])).not.toContain('SET is_active');
    }
  });

  it('enables the source and the seeded provider row on the first live release', async () => {
    // Fresh catalog: no source row yet, so this import puts the first
    // release live. BLS ships disabled (the migration seeds the provider
    // row with is_active FALSE), so the first completed import must enable
    // both switches inside the switch transaction.
    existingSourceRow = null;
    const zip = await buildBlsZip(THREE_FOODS);
    const started = await startBlsImport('user-1', { zip });
    const status = await started!.done;
    expect(status.status).toBe('completed');

    const allSql = mockQuery.mock.calls.map((call) => String(call[0]));
    const beginIndex = allSql.lastIndexOf('BEGIN');
    const commitIndex = allSql.lastIndexOf('COMMIT');
    expect(beginIndex).toBeGreaterThanOrEqual(0);
    expect(commitIndex).toBeGreaterThan(beginIndex);

    const sourceEnable = mockQuery.mock.calls.find(
      (call) =>
        String(call[0]).includes('UPDATE system.food_catalog_sources') &&
        String(call[0]).includes('SET is_active')
    );
    expect(sourceEnable).toBeDefined();
    expect((sourceEnable![1] as unknown[]).slice(0, 2)).toEqual(['bls', true]);

    const providerEnable = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('UPDATE public.external_data_providers')
    );
    expect(providerEnable).toBeDefined();
    expect(String(providerEnable![0])).toContain('SET is_active = TRUE');
    expect(providerEnable![1]).toEqual(['bls']);

    // Both activations happen inside the release-switch transaction.
    for (const call of [sourceEnable!, providerEnable!]) {
      const index = allSql.indexOf(String(call[0]));
      expect(index).toBeGreaterThan(beginIndex);
      expect(index).toBeLessThan(commitIndex);
    }
  });

  it('reads the import status through the shared lock scope', async () => {
    vi.mocked(readBulkImport).mockResolvedValueOnce(null);
    const idle = await getBlsImportStatus('user-1');
    expect(idle).toMatchObject({ isRunning: false, status: 'idle' });
    expect(readBulkImport).toHaveBeenCalledWith('bls', 'user-1', {
      lockScope: 'shared-catalog',
    });

    const running = {
      userId: 'user-1',
      isRunning: true,
      status: 'running',
      progress: 0,
      total: 0,
      processed: 100,
      imported: 100,
      updated: 0,
    };
    vi.mocked(readBulkImport).mockResolvedValueOnce(running);
    expect(await getBlsImportStatus('user-1')).toEqual(running);
  });

  it('summarizes the catalog status from the source row', async () => {
    vi.mocked(readBulkImport).mockResolvedValueOnce(null);
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: '4.0 (2025)',
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: true,
      release_meta: { importedAt: '2026-12-19T10:00:00.000Z', foodCount: 42 },
    };
    const status = await getBlsCatalogStatus('user-1');
    expect(status.catalog).toEqual({
      version: '4.0 (2025)',
      foodCount: 42,
      isActive: true,
      importedAt: '2026-12-19T10:00:00.000Z',
      displayName: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
    });
    expect(status.import).toMatchObject({ status: 'idle' });

    existingSourceRow = null;
    vi.mocked(readBulkImport).mockResolvedValueOnce(null);
    const empty = await getBlsCatalogStatus('user-1');
    expect(empty.catalog).toBeNull();
  });

  it('deletes the catalog via the system client under the shared catalog lock', async () => {
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: '4.0 (2025)',
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: true,
      release_meta: {},
    };
    const result = await deleteBlsCatalog('user-1');
    expect(result).toEqual({ deletedCount: 42 });
    // The same scoped advisory lock an import holds was tried first...
    const lockCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('pg_try_advisory_lock')
    );
    expect(lockCall).toBeDefined();
    expect((lockCall![1] as unknown[])[0]).toBe(
      'bulk-import:bls:shared-catalog'
    );
    // ...and released afterwards.
    const unlockCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('pg_advisory_unlock')
    );
    expect(unlockCall).toBeDefined();
    const deleteCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('DELETE FROM system.food_catalog_sources')
    );
    expect(deleteCall).toBeDefined();
    expect((deleteCall![1] as unknown[])[0]).toBe('bls');
    expect(mockClient.release).toHaveBeenCalled();

    existingSourceRow = null;
    expect(await deleteBlsCatalog('user-1')).toEqual({ deletedCount: 0 });
  });

  it('reports busy and deletes nothing while an import holds the catalog lock', async () => {
    lockGranted = false;
    existingSourceRow = {
      source_key: 'bls',
      display_name: 'German Federal Food Code (Bundeslebensmittelschlüssel)',
      version: '4.0 (2025)',
      languages: ['de', 'en'],
      nutrient_dictionary: {},
      column_mapping: {},
      is_active: true,
      release_meta: {},
    };
    const result = await deleteBlsCatalog('user-1');
    expect(result).toEqual({ busy: true });
    const deleteCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('DELETE FROM system.food_catalog_sources')
    );
    expect(deleteCall).toBeUndefined();
    // The client is released without holding the lock.
    expect(mockClient.release).toHaveBeenCalled();
    const unlockCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('pg_advisory_unlock')
    );
    expect(unlockCall).toBeUndefined();
  });

  it('sets the catalog visibility on both the source row and the public provider row', async () => {
    const result = await setBlsCatalogVisibility(false, 'user-1');
    expect(result).toEqual({ active: false });
    const lockCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('pg_try_advisory_lock')
    );
    expect((lockCall![1] as unknown[])[0]).toBe(
      'bulk-import:bls:shared-catalog'
    );
    // The adapter checks the source row...
    const updateCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('UPDATE system.food_catalog_sources')
    );
    expect(updateCall).toBeDefined();
    expect((updateCall![1] as unknown[]).slice(0, 2)).toEqual(['bls', false]);
    // ...and the seeded public provider row drives the web provider dropdown.
    const providerCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('UPDATE public.external_data_providers')
    );
    expect(providerCall).toBeDefined();
    expect(providerCall![1] as unknown[]).toEqual([false, 'bls']);
    const unlockCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('pg_advisory_unlock')
    );
    expect(unlockCall).toBeDefined();
  });

  it('reports busy and changes nothing on visibility while an import holds the lock', async () => {
    lockGranted = false;
    const result = await setBlsCatalogVisibility(true, 'user-1');
    expect(result).toEqual({ busy: true });
    const updateCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('UPDATE system.food_catalog_sources')
    );
    expect(updateCall).toBeUndefined();
    const providerCall = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('UPDATE public.external_data_providers')
    );
    expect(providerCall).toBeUndefined();
    expect(mockClient.release).toHaveBeenCalled();
  });
});
