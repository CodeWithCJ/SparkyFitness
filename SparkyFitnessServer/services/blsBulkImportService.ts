import { normalizeSearchText } from '@workspace/shared';
import type {
  BlsBulkImportStatus,
  BlsCatalogStatusResponse,
} from '@workspace/shared';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { PoolClient } from 'pg';
import { getSystemClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import { isShuttingDown } from '../utils/shutdownHooks.js';
import { isInternalError } from '../utils/errors.js';
import { openZipFile } from '../utils/zipFileReader.js';
import type { ZipFileEntry } from '../utils/zipFileReader.js';
import { openXlsxWorkbook } from '../utils/xlsxStreamReader.js';
import type { XlsxCellValue } from '../utils/xlsxStreamReader.js';
import {
  beginBulkImport,
  bulkImportLockKey,
  readBulkImport,
} from './bulkImports.js';
import {
  OFFICIAL_BLS_ARCHIVE_URL,
  downloadBlsArchiveToFile,
} from '../integrations/bls/blsService.js';
import {
  countCatalogItems,
  deleteCatalogReleaseItems,
  deleteCatalogSource,
  deleteCatalogVersionItems,
  getCatalogSource,
  insertCatalogItems,
  pruneCatalogVersionItems,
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
 *
 * Memory: the archive is staged to a temporary file on disk (streamed download
 * or the uploaded buffer written out once) and parsed from there — the ZIP
 * central directory is read with small positioned reads, each XLSX entry is
 * extracted to a temp file by streaming, and the sheet XML is tokenized row by
 * row with the repo's own zero-dependency streaming parsers (no exceljs
 * Row/Cell document objects, which churned hundreds of MB of heap). Rows are
 * inserted in batches. Neither the archive nor any sheet is ever held in
 * memory whole (the main sheet XML inflates to ~95 MB), which keeps the
 * import's peak RSS close to the idle baseline.
 */

const KIND = 'bls';
/** One import per catalog, not per admin: the lock is scoped, not per user. */
const LOCK_SCOPE = 'shared-catalog';
const SOURCE_KEY = 'bls';
const DISPLAY_NAME = 'German Federal Food Code (Bundeslebensmittelschlüssel)';
const LICENSE = 'CC BY 4.0';
/** DOI of the 4.0 (2025) release; attached only when that release is imported. */
const BLS_4_0_DOI = 'DOI: 10.25826/Data20251217-134202-0';
/**
 * CC BY 4.0 credit for the imported release, derived from the parsed version
 * so a later release never keeps an earlier release's credit. The DOI is only
 * known for the 4.0 (2025) release and is attached only for that one.
 */
function attributionForVersion(version: string): string {
  const year = /\((\d{4})\)/.exec(version)?.[1];
  const number = version.replace(/\s*\(\d{4}\)$/, '');
  const base = `Max Rubner-Institut${year ? ` (${year})` : ''}: Bundeslebensmittelschlüssel (BLS), Version ${number} — Deutsche Nährstoffdatenbank. Karlsruhe.`;
  return version === '4.0 (2025)' ? `${base} ${BLS_4_0_DOI}` : base;
}
const LANGUAGES = ['de', 'en'];
const BATCH_SIZE = 100;
/**
 * Deliberate pause after each inserted batch (ms). Yielding to the event loop
 * between batches lowers the allocation rate, so V8 grows its young
 * generation less (smaller RSS ballooning) and gets idle windows to collect
 * garbage. Costs a few seconds over the whole import — the full ~7k-food
 * import stays well under a minute.
 */
const IMPORT_PACE_MS = 50;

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
  entries: ZipFileEntry[],
  ...patterns: string[]
): ZipFileEntry | undefined {
  return entries.find((entry) => {
    if (entry.isDirectory) return false;
    const norm = entry.path.toLowerCase().replace(/[\s_-]+/g, '');
    return patterns.some((pattern) =>
      norm.includes(pattern.toLowerCase().replace(/[\s_-]+/g, ''))
    );
  });
}

/**
 * 'BLS_4_0_Daten_2025_DE.xlsx' or 'BLS_4_0_2025_DE.xlsx' -> '4.0 (2025)';
 * unparseable -> '4.0'. Version parts are 1-3 digits, so a year that directly
 * follows the version ('4_0_2025') is never read as a third version part.
 */
function parseBlsVersion(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath;
  const versionMatch = /bls[_-]?(\d{1,3}(?:[_-]\d{1,3})*)(?!\d)/i.exec(
    fileName
  );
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
  xlsxFilePath: string
): Promise<Record<string, NutrientDictionaryEntry>> {
  const workbook = await openXlsxWorkbook(xlsxFilePath);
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
    // Column indices are `number | null`; check against null explicitly — a
    // truthiness check would treat a column at index 0 as missing.
    const german =
      layout.germanNameColumn !== null
        ? cellText(row[layout.germanNameColumn])
        : '';
    const english =
      layout.englishNameColumn !== null
        ? cellText(row[layout.englishNameColumn])
        : '';
    if (german) names.de = german;
    if (english) names.en = english;
    if (Object.keys(names).length === 0) continue;
    const unit =
      layout.unitColumn !== null ? cellText(row[layout.unitColumn]) : '';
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
  zipFilePath: string,
  sourceUrl: string | null,
  options: BlsSyncOptions,
  updateStatus: UpdateStatus,
  client: PoolClient
): Promise<ImportOutcome> {
  const entries = openZipFile(zipFilePath);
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

  // Extract both XLSX entries next to the archive: an XLSX is itself a ZIP
  // whose central directory sits at the end of the file, so the workbook
  // reader needs a seekable file. Extraction streams entry -> disk, so the
  // ~13 MB main workbook never exists in memory whole.
  const workDir = path.dirname(zipFilePath);
  const componentsPath = path.join(workDir, 'components.xlsx');
  const mainPath = path.join(workDir, 'main.xlsx');
  await pipeline(
    componentsEntry.openStream(),
    fs.createWriteStream(componentsPath)
  );
  await pipeline(mainEntry.openStream(), fs.createWriteStream(mainPath));

  // Components first: the nutrient dictionary and the column mapping.
  const nutrientDictionary = await readNutrientDictionary(componentsPath);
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
  // Clear orphans of crashed imports up front: only the live release is
  // searchable, so every other row is invisible and can go now. This also
  // clears rows of the target release left behind by a crashed earlier
  // import, so the batch inserts below cannot collide with them. A
  // same-version re-import keeps the live (= target) release and replaces
  // its rows batch by batch below, so the catalog stays populated while it
  // runs.
  await pruneCatalogVersions(
    client,
    SOURCE_KEY,
    existingSource?.version ? [existingSource.version] : []
  );

  const mainWorkbook = await openXlsxWorkbook(mainPath);
  const maxFoods =
    typeof options.maxFoods === 'number' && options.maxFoods > 0
      ? options.maxFoods
      : null;

  let layout: MainSheetLayout | null = null;
  let processed = 0;
  let imported = 0;
  let updated = 0;
  // External ids this import actually wrote; the final switch uses them to
  // remove live-release rows the new file no longer contains.
  const seenExternalIds = new Set<string>();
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
    let replaced = 0;
    await client.query('BEGIN');
    try {
      if (replacesLiveRelease) {
        replaced = await deleteCatalogVersionItems(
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
    updated += replaced;
    imported += items.length - replaced;
    // The row count of a streamed sheet is only known once the stream ends,
    // so total/progress stay 0 until the final save; the counters count up live.
    await updateStatus({ processed, imported, updated });
    if (IMPORT_PACE_MS > 0) {
      await new Promise((resolve) => setTimeout(resolve, IMPORT_PACE_MS));
    }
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
    // A duplicated BLS code within one file would collide with the primary
    // key on insert (insertCatalogItems appends as-is); the first occurrence
    // wins and later duplicates are skipped.
    if (seenExternalIds.has(externalId)) continue;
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
    seenExternalIds.add(externalId);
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
  if (imported + updated === 0) {
    throw new Error('Invalid BLS archive: the main sheet has no food rows');
  }

  const foodCount = imported + updated;

  // Final step: one transaction that switches the source row to the new
  // release (with its metadata) and removes the previous release's rows.
  // A truncated import (maxFoods) skips this entirely: the parsed rows stay
  // as invisible orphans of the target release (pruned at the next import
  // start) and the release switch never happens, so a partial import never
  // goes live. (A truncated same-version re-import has already replaced the
  // first batches of the live release row-by-row — maxFoods is a test-only
  // option, no route passes it.) The
  // upsert never writes is_active on conflict, so a hidden source stays
  // hidden across re-imports; only the first live release enables the
  // source and the seeded provider row (BLS ships disabled — a file import
  // has nothing to search until data goes live).
  if (!truncated) {
    const releaseMeta = {
      importedAt: new Date().toISOString(),
      foodCount,
      attribution: attributionForVersion(version),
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
      // A same-version re-import replaced only the rows whose foods are in
      // the new file; remove live-release rows the file no longer contains
      // so a corrected re-release cannot leave ghost foods searchable. For
      // any other import every row of the new release was written by this
      // run (orphans were pruned at start), so this is a no-op.
      await pruneCatalogVersionItems(client, SOURCE_KEY, version, [
        ...seenExternalIds,
      ]);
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
    updated,
  });
  log(
    'info',
    truncated
      ? `[BLS Bulk Import] Truncated import (maxFoods): parsed ${foodCount} of ${processed} food rows of release ${version}; the live release was left untouched (user ${userId})`
      : `[BLS Bulk Import] Imported ${foodCount} of ${processed} food rows of release ${version} into the catalog (user ${userId}; ${imported} added, ${updated} updated)`
  );
  return { foodCount, version };
}

/**
 * The error text persisted in the import status. The service's own errors
 * (invalid archive, shutdown) and app errors such as a URL the outbound
 * policy refuses keep their specific message; a database or system error
 * (utils/errors.ts isInternalError: a pg SQLSTATE error or a Node syscall
 * error) is reduced to a generic message — its details (SQL, constraint
 * names, hosts, paths) belong in the server log, not in a status every admin
 * reads. A plain string `code` is not enough to tell: the outbound URL policy
 * error carries one too.
 */
function statusErrorMessage(error: unknown): string {
  if (isInternalError(error)) {
    log(
      'error',
      '[BLS Bulk Import] Import failed with a database or system error:',
      error
    );
    return 'The import failed because of a database or system error; see the server log.';
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Stages the source archive as a file in a fresh temporary directory and
 * returns its path. A URL download streams straight to disk; an uploaded
 * buffer is written out once — so neither is held in memory while the import
 * parses the file. The caller owns the returned directory and must remove it.
 */
async function stageBlsArchive(
  source: { zip: Buffer } | { url: string }
): Promise<{
  zipFilePath: string;
  sourceUrl: string | null;
  tempDir: string;
}> {
  const tempDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'sparky-bls-import-')
  );
  try {
    const zipFilePath = path.join(tempDir, 'archive.zip');
    if ('zip' in source) {
      await fs.promises.writeFile(zipFilePath, source.zip);
      return { zipFilePath, sourceUrl: null, tempDir };
    }
    await downloadBlsArchiveToFile(source.url, zipFilePath);
    return { zipFilePath, sourceUrl: source.url, tempDir };
  } catch (error) {
    await fs.promises
      .rm(tempDir, { recursive: true, force: true })
      .catch(() => {});
    throw error;
  }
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
    let tempDir: string | null = null;
    try {
      const staged = await stageBlsArchive(source);
      tempDir = staged.tempDir;
      await executeBlsImport(
        userId,
        staged.zipFilePath,
        staged.sourceUrl,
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
      if (tempDir) {
        await fs.promises
          .rm(tempDir, { recursive: true, force: true })
          .catch((error) =>
            log(
              'error',
              'Could not remove the BLS import temp directory:',
              error
            )
          );
      }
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
 * Runs `work` while holding the shared catalog lock an import holds, on a
 * system client; answers { busy: true } while an import (or another catalog
 * mutation) holds it. If the unlock fails the connection is destroyed rather
 * than returned to the pool, because a pooled connection would keep the
 * session lock and block every later import (same rule as beginBulkImport).
 */
async function withCatalogLock<T>(
  userId: string | undefined,
  work: (client: PoolClient) => Promise<T>
): Promise<T | { busy: true }> {
  const client = await getSystemClient();
  const key = bulkImportLockKey(KIND, userId ?? '', LOCK_SCOPE);
  let destroy = false;
  try {
    let locked: boolean;
    try {
      const { rows }: { rows: { locked: boolean }[] } = await client.query(
        'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
        [key]
      );
      locked = rows[0]?.locked === true;
    } catch (error) {
      // The lock may or may not have been taken: never reuse this session.
      destroy = true;
      throw error;
    }
    if (!locked) {
      return { busy: true };
    }
    try {
      return await work(client);
    } finally {
      await client
        .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key])
        .catch(() => {
          destroy = true;
        });
    }
  } finally {
    client.release(destroy);
  }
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
  return withCatalogLock(userId, async (client) => {
    const source = await getCatalogSource(client, SOURCE_KEY);
    const deletedCount = source?.version
      ? await countCatalogItems(client, SOURCE_KEY, source.version)
      : 0;
    if (source) await deleteCatalogSource(client, SOURCE_KEY);
    // The seeded provider row lives in public.external_data_providers and
    // survives the catalog delete; deactivate it so BLS leaves the search
    // source dropdown until the next import (the first live release
    // re-activates it). Also done when the source row is already gone, so a
    // provider row left active without a catalog is still cleaned up.
    await client.query(
      `UPDATE public.external_data_providers
       SET is_active = FALSE, updated_at = now()
       WHERE provider_type = $1`,
      [SOURCE_KEY]
    );
    return { deletedCount };
  });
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
): Promise<{ active: boolean } | { busy: true } | { noCatalog: true }> {
  return withCatalogLock(userId, async (client) => {
    if (active) {
      // Showing a source with no live release would put BLS in the source
      // dropdown with nothing to search (the state deleteBlsCatalog avoids).
      const source = await getCatalogSource(client, SOURCE_KEY);
      if (!source?.version) return { noCatalog: true as const };
    }
    await setCatalogSourceActive(client, SOURCE_KEY, active);
    await client.query(
      `UPDATE public.external_data_providers
       SET is_active = $1, updated_at = now()
       WHERE provider_type = $2`,
      [active, SOURCE_KEY]
    );
    return { active };
  });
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
