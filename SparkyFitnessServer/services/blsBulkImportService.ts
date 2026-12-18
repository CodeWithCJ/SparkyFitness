import { normalizeSearchText } from '@workspace/shared';
import type {
  BlsBulkImportStatus,
  BlsCatalogStatusResponse,
} from '@workspace/shared';
import type { PoolClient } from 'pg';
import { getSystemClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import { isShuttingDown } from '../utils/shutdownHooks.js';
import { parseZipArchive } from '../utils/zipUtils.js';
import type { ZipEntry } from '../utils/zipUtils.js';
import { openXlsxWorkbook } from '../utils/xlsxStreamReader.js';
import type { XlsxCellValue } from '../utils/xlsxStreamReader.js';
import {
  beginBulkImport,
  bulkImportLockKey,
  readBulkImport,
} from './bulkImports.js';
import {
  OFFICIAL_BLS_ARCHIVE_URL,
  downloadBlsArchive,
} from '../integrations/bls/blsService.js';
import {
  countCatalogItems,
  deleteCatalogReleaseItems,
  deleteCatalogSource,
  deleteCatalogVersionItems,
  getCatalogSource,
  insertCatalogItems,
  pruneCatalogVersions,
  setCatalogSourceActive,
  upsertCatalogRelease,
} from '../models/foodCatalogRepository.js';
import type {
  CatalogItemInput,
  CatalogReleasePatch,
} from '../models/foodCatalogRepository.js';
import type { StandardNutrientField } from '../integrations/foodProviders/per100gMapper.js';

/**
 * Bulk import of a Bundeslebensmittelschlüssel (BLS) release into the
 * instance-wide food catalog (system.food_catalog_sources /
 * system.food_catalog_items, #3478). Mirrors services/cnfBulkImportService.ts
 * in shape, but writes the shared catalog tables instead of a per-user food
 * library: the advisory lock is scoped to 'shared-catalog' so two admins
 * cannot import concurrently, and a re-import switches the catalog to the new
 * release in one final transaction.
 *
 * The archive (ZIP of XLSX files, https://blsdb.de) contains the main data
 * sheet (BLS code, German and English name, then three columns per nutrient:
 * value, Datenherkunft, Referenz — only the value columns are imported, all
 * per 100 g) and a components sheet (nutrient code, German/English name,
 * unit) that fills the source's nutrient dictionary. Missing values are
 * omitted from the item's nutrients, never written as 0.
 */

const KIND = 'bls';
/** One import per catalog, not per admin: the lock is scoped, not per user. */
const LOCK_SCOPE = 'shared-catalog';
const SOURCE_KEY = 'bls';
const DISPLAY_NAME = 'German Federal Food Code (Bundeslebensmittelschlüssel)';
const LICENSE = 'CC BY 4.0';
const ATTRIBUTION =
  'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0 — Deutsche Nährstoffdatenbank. Karlsruhe. DOI: 10.25826/Data20251217-134202-0';
const LANGUAGES = ['de', 'en'];
const BATCH_SIZE = 100;

export interface BlsSyncOptions {
  /**
   * Internal cap on the parsed rows (tests use it). A truncated import never
   * goes live: the final release switch is skipped entirely, so the catalog
   * stays on its previous release (or empty). It is not part of the public
   * route contract — the admin routes never pass it.
   */
  maxFoods?: number;
}

function idleStatus(userId: string): BlsBulkImportStatus {
  return {
    userId,
    isRunning: false,
    status: 'idle',
    progress: 0,
    total: 0,
    processed: 0,
    imported: 0,
    updated: 0,
  };
}

export async function getBlsImportStatus(
  userId: string
): Promise<BlsBulkImportStatus> {
  return (
    (await readBulkImport<BlsBulkImportStatus>(KIND, userId, {
      lockScope: LOCK_SCOPE,
    })) ?? idleStatus(userId)
  );
}

type UpdateStatus = (patch: Partial<BlsBulkImportStatus>) => Promise<void>;

/**
 * BLS (EuroFIR) codes behind each standard nutrient field, in order of
 * preference — the same codeTable convention as utils/standardNutrientCodes.ts
 * and integrations/livsmedelsverket. calories maps to ENERCC (kcal); ENERCJ
 * is kJ, a different unit, so it is not a fallback. BLS publishes no total
 * trans fat and no caffeine, so trans_fat and caffeine_mg stay unmapped.
 */
const STANDARD_NUTRIENT_CODES: Readonly<
  Partial<Record<StandardNutrientField, readonly string[]>>
> = {
  calories: ['ENERCC'],
  protein: ['PROT625'],
  carbs: ['CHO'],
  fat: ['FAT'],
  saturated_fat: ['FASAT'],
  polyunsaturated_fat: ['FAPU'],
  monounsaturated_fat: ['FAMS'],
  cholesterol: ['CHORL'],
  sodium: ['NA'],
  potassium: ['K'],
  dietary_fiber: ['FIBT'],
  sugars: ['SUGAR'],
  calcium: ['CA'],
  iron: ['FE'],
  vitamin_a: ['VITA', 'VITAA', 'RETOL'],
  vitamin_c: ['VITC'],
  water_ml: ['WATER'],
  alcohol_g: ['ALC'],
};

interface NutrientDictionaryEntry {
  names: Record<string, string>;
  unit?: string;
}

/** standard field -> BLS code, derived from the codes the release publishes. */
function deriveColumnMapping(
  availableCodes: ReadonlySet<string>
): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const [field, codes] of Object.entries(STANDARD_NUTRIENT_CODES)) {
    const code = codes?.find((candidate) => availableCodes.has(candidate));
    if (code) mapping[field] = code;
  }
  return mapping;
}

function findZipEntry(
  entries: ZipEntry[],
  ...patterns: string[]
): ZipEntry | undefined {
  return entries.find((entry) => {
    if (entry.isDirectory) return false;
    const norm = entry.path.toLowerCase().replace(/[\s_-]+/g, '');
    return patterns.some((pattern) =>
      norm.includes(pattern.toLowerCase().replace(/[\s_-]+/g, ''))
    );
  });
}

/** 'BLS_4_0_Daten_2025_DE.xlsx' -> '4.0 (2025)'; unparseable -> '4.0'. */
function parseBlsVersion(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath;
  const versionMatch = /bls[_-]?(\d+(?:[_-]\d+)*)/i.exec(fileName);
  const yearMatch = /(?:19|20)\d{2}/.exec(fileName);
  const version = versionMatch ? versionMatch[1].replace(/[_-]/g, '.') : '4.0';
  return yearMatch ? `${version} (${yearMatch[0]})` : version;
}

/**
 * XLSX float artifacts (9.3000000000000007) are rounded to at most 6
 * decimals; as a JSON number the trailing zeros disappear on their own.
 */
function roundNutrientValue(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function cellText(value: XlsxCellValue | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function cellNumber(value: XlsxCellValue | undefined): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Header cell of a nutrient value column: '<CODE> <Name> [<unit>/100g>'. */
const VALUE_COLUMN_PATTERN = /^(\S+)\s+(.+)\s+\[([^\]]+)\/100g\]$/;

interface MainSheetLayout {
  codeColumn: number;
  germanNameColumn: number;
  englishNameColumn: number;
  /** value column index -> nutrient code */
  valueColumns: Map<number, string>;
}

/**
 * Parses the main sheet's header row: the BLS code / German name / English
 * name columns (matched by their labels, with the documented positions A/B/C
 * as fallback) and every nutrient value column ('<CODE> ... [unit/100g]');
 * the '<CODE> Datenherkunft' and '<CODE> Referenz' columns carry no bracket
 * and are skipped.
 */
function parseMainSheetHeader(header: XlsxCellValue[]): MainSheetLayout {
  const normalized = header.map((cell) => cellText(cell).toLowerCase());
  const findColumn = (probe: (label: string) => boolean, fallback: number) => {
    const index = normalized.findIndex(probe);
    return index >= 0 ? index : fallback;
  };
  const codeColumn = findColumn(
    (label) => label.includes('bls') && label.includes('code'),
    0
  );
  const germanNameColumn = findColumn(
    (label) => label.includes('lebensmittel'),
    1
  );
  const englishNameColumn = findColumn(
    (label) =>
      label.includes('food name') ||
      (label.includes('name') && label.includes('en')),
    2
  );
  const valueColumns = new Map<number, string>();
  header.forEach((cell, index) => {
    if (index === codeColumn) return;
    const text = cellText(cell);
    const match = VALUE_COLUMN_PATTERN.exec(text);
    if (match) valueColumns.set(index, match[1]);
  });
  return {
    codeColumn,
    germanNameColumn,
    englishNameColumn,
    valueColumns,
  };
}

interface ComponentsSheetLayout {
  codeColumn: number;
  germanNameColumn: number | null;
  englishNameColumn: number | null;
  unitColumn: number | null;
}

/** Locates the code / name / unit columns of the components sheet by label. */
function parseComponentsSheetHeader(
  header: XlsxCellValue[]
): ComponentsSheetLayout {
  const normalized = header.map((cell) => cellText(cell).toLowerCase());
  const findColumn = (probe: (label: string) => boolean): number | null => {
    const index = normalized.findIndex(probe);
    return index >= 0 ? index : null;
  };
  const codeColumn = findColumn(
    (label) =>
      label.includes('component code') || label.includes('nährstoffcode')
  );
  if (codeColumn === null) {
    throw new Error(
      'Invalid BLS archive: the components sheet has no nutrient code column'
    );
  }
  return {
    codeColumn,
    germanNameColumn: findColumn((label) =>
      label.includes('nährstoffbezeichnung')
    ),
    englishNameColumn: findColumn((label) => label.includes('component name')),
    unitColumn: findColumn(
      (label) => label.includes('einheit') || label.includes('unit')
    ),
  };
}

/**
 * Streams the components sheet into the source's nutrient dictionary:
 * code -> { names: { de, en }, unit }.
 */
async function readNutrientDictionary(
  buffer: Buffer
): Promise<Record<string, NutrientDictionaryEntry>> {
  const workbook = await openXlsxWorkbook(buffer);
  const dictionary: Record<string, NutrientDictionaryEntry> = {};
  let layout: ComponentsSheetLayout | null = null;
  for await (const row of workbook.rows) {
    if (layout === null) {
      layout = parseComponentsSheetHeader(row);
      continue;
    }
    const code = cellText(row[layout.codeColumn]);
    if (!code) continue;
    const names: Record<string, string> = {};
    const german = layout.germanNameColumn
      ? cellText(row[layout.germanNameColumn])
      : '';
    const english = layout.englishNameColumn
      ? cellText(row[layout.englishNameColumn])
      : '';
    if (german) names.de = german;
    if (english) names.en = english;
    if (Object.keys(names).length === 0) continue;
    const unit = layout.unitColumn ? cellText(row[layout.unitColumn]) : '';
    dictionary[code] = unit ? { names, unit } : { names };
  }
  if (layout === null) {
    throw new Error('Invalid BLS archive: the components sheet is empty');
  }
  return dictionary;
}

interface ImportOutcome {
  foodCount: number;
  version: string;
}

async function executeBlsImport(
  userId: string,
  zipBuffer: Buffer,
  sourceUrl: string | null,
  options: BlsSyncOptions,
  updateStatus: UpdateStatus,
  client: PoolClient
): Promise<ImportOutcome> {
  const entries = parseZipArchive(zipBuffer);
  const xlsxEntries = entries.filter(
    (entry) => !entry.isDirectory && entry.path.toLowerCase().endsWith('.xlsx')
  );

  const componentsEntry = findZipEntry(xlsxEntries, 'components', 'component');
  const mainEntry =
    findZipEntry(xlsxEntries, 'daten', 'data') ??
    xlsxEntries.find((entry) => entry !== componentsEntry);
  if (!mainEntry || !componentsEntry) {
    throw new Error(
      'Invalid BLS ZIP archive: the main data XLSX and the components XLSX were not found.'
    );
  }

  // Components first: the nutrient dictionary and the column mapping.
  const nutrientDictionary = await readNutrientDictionary(
    componentsEntry.getData()
  );
  const columnMapping = deriveColumnMapping(
    new Set(Object.keys(nutrientDictionary))
  );
  const version = parseBlsVersion(mainEntry.path);

  // The catalog row must exist before any item references it (FK), and a
  // re-import of the release that is currently live replaces its rows batch
  // by batch so the catalog stays populated while the import runs.
  const existingSource = await getCatalogSource(client, SOURCE_KEY);
  const replacesLiveRelease = existingSource?.version === version;
  if (!existingSource) {
    // No release is live until the final switch below. The upsert never
    // writes is_active on conflict, so a hidden source stays hidden.
    const initial: CatalogReleasePatch = {
      displayName: DISPLAY_NAME,
      version: null,
      languages: LANGUAGES,
      nutrientDictionary,
      columnMapping,
      releaseMeta: {},
    };
    await upsertCatalogRelease(client, SOURCE_KEY, initial);
  }
  // Clear stale rows of the target release (a previous import of it did not
  // finish) and orphans of older crashed imports. The live release and the
  // target release are kept; a same-version re-import additionally replaces
  // its rows batch by batch below.
  await pruneCatalogVersions(client, SOURCE_KEY, [
    ...new Set(
      [existingSource?.version, version].filter(
        (keep): keep is string => typeof keep === 'string' && keep.length > 0
      )
    ),
  ]);

  const mainWorkbook = await openXlsxWorkbook(mainEntry.getData());
  const maxFoods =
    typeof options.maxFoods === 'number' && options.maxFoods > 0
      ? options.maxFoods
      : null;

  let layout: MainSheetLayout | null = null;
  let processed = 0;
  let imported = 0;
  // Set when the row loop stops early at maxFoods: a truncated import never
  // goes live (the final release switch below is skipped entirely).
  let truncated = false;
  let batch: CatalogItemInput[] = [];

  const flushBatch = async (): Promise<void> => {
    if (batch.length === 0) return;
    if (isShuttingDown()) {
      throw new Error('BLS import interrupted by server shutdown.');
    }
    const items = batch;
    batch = [];
    await client.query('BEGIN');
    try {
      if (replacesLiveRelease) {
        await deleteCatalogVersionItems(
          client,
          SOURCE_KEY,
          version,
          items.map((item) => item.externalId)
        );
      }
      await insertCatalogItems(client, SOURCE_KEY, version, items);
      await client.query('COMMIT');
    } catch (error) {
      // A failed ROLLBACK must not mask the error that caused it.
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
    imported += items.length;
    // The row count of a streamed sheet is only known once the stream ends,
    // so total/progress stay 0 until the final save; the counters count up live.
    await updateStatus({ processed, imported });
  };

  for await (const row of mainWorkbook.rows) {
    if (layout === null) {
      layout = parseMainSheetHeader(row);
      if (layout.valueColumns.size === 0) {
        throw new Error(
          'Invalid BLS archive: the main sheet has no nutrient value columns'
        );
      }
      continue;
    }
    const externalId = cellText(row[layout.codeColumn]);
    if (!externalId) continue;
    processed += 1;
    const germanName = cellText(row[layout.germanNameColumn]);
    const englishName = cellText(row[layout.englishNameColumn]);
    if (!germanName && !englishName) continue;

    const names: Record<string, string> = {};
    if (germanName) names.de = germanName;
    if (englishName) names.en = englishName;

    const nutrients: Record<string, number> = {};
    for (const [column, code] of layout.valueColumns) {
      const value = cellNumber(row[column]);
      if (value === null) continue; // missing values are omitted, never 0
      nutrients[code] = roundNutrientValue(value);
    }

    batch.push({
      externalId,
      names,
      searchText: normalizeSearchText(
        `${germanName} ${englishName} ${externalId}`
      ),
      nutrients,
      basis: '100g',
      householdMeasures: [],
      groupCode: externalId.slice(0, 2) || null,
    });
    if (maxFoods !== null && processed >= maxFoods) {
      truncated = true;
      await flushBatch();
      break;
    }
    if (batch.length >= BATCH_SIZE) {
      await flushBatch();
    }
  }
  await flushBatch();

  if (layout === null) {
    throw new Error('Invalid BLS archive: the main sheet is empty');
  }
  if (imported === 0) {
    throw new Error('Invalid BLS archive: the main sheet has no food rows');
  }

  // Final step: one transaction that switches the source row to the new
  // release (with its metadata) and removes the previous release's rows.
  // A truncated import (maxFoods) skips this entirely: the parsed rows stay
  // as invisible orphans of the target release (pruned at the next import
  // start) and the live catalog is never replaced by a partial import. The
  // upsert never writes is_active on conflict, so a hidden source stays
  // hidden across re-imports; only the first live release enables the
  // source and the seeded provider row (BLS ships disabled — a file import
  // has nothing to search until data goes live).
  if (!truncated) {
    const releaseMeta = {
      importedAt: new Date().toISOString(),
      foodCount: imported,
      attribution: ATTRIBUTION,
      license: LICENSE,
      sourceUrl,
    };
    const sourceInput: CatalogReleasePatch = {
      displayName: DISPLAY_NAME,
      version,
      languages: LANGUAGES,
      nutrientDictionary,
      columnMapping,
      releaseMeta,
    };
    await client.query('BEGIN');
    try {
      await upsertCatalogRelease(client, SOURCE_KEY, sourceInput);
      await deleteCatalogReleaseItems(client, SOURCE_KEY, version);
      if (!existingSource?.version) {
        // First live release: enable the catalog source and the seeded
        // provider row so BLS becomes searchable exactly when it has data.
        // Re-imports skip this, leaving the admin's visibility choice alone.
        await setCatalogSourceActive(client, SOURCE_KEY, true);
        await client.query(
          `UPDATE public.external_data_providers
           SET is_active = TRUE, updated_at = now()
           WHERE provider_type = $1`,
          [SOURCE_KEY]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      // A failed ROLLBACK must not mask the error that caused it.
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
  }

  await updateStatus({
    isRunning: false,
    status: 'completed',
    progress: 100,
    total: processed,
    processed,
    imported,
    updated: 0,
  });
  log(
    'info',
    truncated
      ? `[BLS Bulk Import] Truncated import (maxFoods): parsed ${imported} of ${processed} food rows of release ${version}; the live release was left untouched (user ${userId})`
      : `[BLS Bulk Import] Imported ${imported} of ${processed} food rows of release ${version} into the catalog (user ${userId})`
  );
  return { foodCount: imported, version };
}

/**
 * The error text persisted in the import status. The service's own errors
 * (invalid archive, shutdown) keep their specific message; a database or
 * driver error (pg errors carry a string `code`, e.g. 23503) is reduced to a
 * generic message — its details (SQL, constraint names) belong in the server
 * log, not in a status every admin reads.
 */
function statusErrorMessage(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'string'
  ) {
    log(
      'error',
      '[BLS Bulk Import] Import failed with a database error:',
      error
    );
    return 'The import failed because of a database error; see the server log.';
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Starts a BLS import from an uploaded ZIP archive or a URL to download one.
 * Returns null while an import runs on any instance (the lock is shared
 * across admins); otherwise once the import is marked running, with its
 * outcome. The caller tracks the returned promise as background work.
 */
export async function startBlsImport(
  userId: string,
  source: { zip: Buffer } | { url: string },
  options: BlsSyncOptions = {}
): Promise<{ done: Promise<BlsBulkImportStatus> } | null> {
  const status: BlsBulkImportStatus = {
    ...idleStatus(userId),
    isRunning: true,
    status: 'running',
    lastRunAt: new Date().toISOString(),
  };
  const job = await beginBulkImport(KIND, userId, status, {
    lockScope: LOCK_SCOPE,
  });
  if (!job) return null;

  const done = (async () => {
    try {
      const zip =
        'zip' in source ? source.zip : await downloadBlsArchive(source.url);
      const sourceUrl = 'zip' in source ? null : source.url;
      await executeBlsImport(
        userId,
        zip,
        sourceUrl,
        options,
        (patch) => job.save(Object.assign(status, patch)),
        job.client
      );
    } catch (error) {
      Object.assign(status, {
        isRunning: false,
        status: 'failed',
        error: statusErrorMessage(error),
      });
      throw error;
    } finally {
      await job
        .finish(status)
        .catch((error) =>
          log('error', 'Could not save the BLS import status:', error)
        );
    }
    return status;
  })();
  return { done };
}

/**
 * Deletes the BLS catalog (source row; its items go with it via ON DELETE
 * CASCADE). The catalog is instance-wide shared reference data, so no per-user
 * rows are involved. Returns the food count of the release that was live, or
 * { busy: true } while an import holds the shared catalog lock — a delete must
 * never race a running import.
 */
export async function deleteBlsCatalog(
  userId?: string
): Promise<{ deletedCount: number } | { busy: true }> {
  const client = await getSystemClient();
  const key = bulkImportLockKey(KIND, userId ?? '', LOCK_SCOPE);
  try {
    const { rows }: { rows: { locked: boolean }[] } = await client.query(
      'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
      [key]
    );
    if (!rows[0]?.locked) {
      return { busy: true };
    }
    try {
      const source = await getCatalogSource(client, SOURCE_KEY);
      if (!source) return { deletedCount: 0 };
      const deletedCount = source.version
        ? await countCatalogItems(client, SOURCE_KEY, source.version)
        : 0;
      await deleteCatalogSource(client, SOURCE_KEY);
      return { deletedCount };
    } finally {
      await client
        .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key])
        .catch(() => {});
    }
  } finally {
    client.release();
  }
}

/**
 * Hides or shows the BLS catalog as a food source (owner-only switch). Takes
 * the same shared catalog lock an import holds, so the switch never races a
 * running import; answers { busy: true } while one runs. Updates both the
 * catalog source row (the adapter checks it) and the seeded public
 * external_data_providers row (it drives the web provider dropdown and the
 * All-Providers fan-out).
 */
export async function setBlsCatalogVisibility(
  active: boolean,
  userId?: string
): Promise<{ active: boolean } | { busy: true }> {
  const client = await getSystemClient();
  const key = bulkImportLockKey(KIND, userId ?? '', LOCK_SCOPE);
  try {
    const { rows }: { rows: { locked: boolean }[] } = await client.query(
      'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
      [key]
    );
    if (!rows[0]?.locked) {
      return { busy: true };
    }
    try {
      await setCatalogSourceActive(client, SOURCE_KEY, active);
      await client.query(
        `UPDATE public.external_data_providers
         SET is_active = $1, updated_at = now()
         WHERE provider_type = $2`,
        [active, SOURCE_KEY]
      );
      return { active };
    } finally {
      await client
        .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key])
        .catch(() => {});
    }
  } finally {
    client.release();
  }
}

/** Defensive read of release_meta.importedAt (JSONB is typed unknown). */
function readImportedAt(releaseMeta: unknown): string | undefined {
  if (typeof releaseMeta !== 'object' || releaseMeta === null) return undefined;
  const importedAt = (releaseMeta as Record<string, unknown>).importedAt;
  return typeof importedAt === 'string' ? importedAt : undefined;
}

/**
 * The status response of the BLS admin routes: the import progress plus a
 * summary of the release currently held in the catalog (null when no release
 * is imported), matching shared blsCatalogStatusResponseSchema.
 */
export async function getBlsCatalogStatus(
  userId: string
): Promise<BlsCatalogStatusResponse> {
  const importStatus = await getBlsImportStatus(userId);
  const client = await getSystemClient();
  try {
    const source = await getCatalogSource(client, SOURCE_KEY);
    if (!source || !source.version) {
      return { import: importStatus, catalog: null };
    }
    const foodCount = await countCatalogItems(
      client,
      SOURCE_KEY,
      source.version
    );
    const importedAt = readImportedAt(source.release_meta);
    return {
      import: importStatus,
      catalog: {
        version: source.version,
        foodCount,
        isActive: source.is_active,
        ...(importedAt ? { importedAt } : {}),
        displayName: source.display_name,
      },
    };
  } finally {
    client.release();
  }
}

export { OFFICIAL_BLS_ARCHIVE_URL };

export default {
  getBlsImportStatus,
  getBlsCatalogStatus,
  startBlsImport,
  deleteBlsCatalog,
  setBlsCatalogVisibility,
};
