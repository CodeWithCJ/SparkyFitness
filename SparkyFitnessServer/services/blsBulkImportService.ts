import { normalizeSearchText } from '@workspace/shared';
import type {
  BlsBulkImportStatus,
  BlsCatalogStatusResponse,
} from '@workspace/shared';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { PoolClient } from 'pg';
import { getSystemClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import { isShuttingDown, shutdownSignal } from '../utils/shutdownHooks.js';
import { isInternalError } from '../utils/errors.js';
import { openZipFile } from '../utils/zipFileReader.js';
import type { ZipFileEntry } from '../utils/zipFileReader.js';
import { openXlsxWorkbook } from '../utils/xlsxStreamReader.js';
import type { XlsxCellValue } from '../utils/xlsxStreamReader.js';
import {
  beginBulkImport,
  bulkImportLockKey,
  failAbandonedBulkImports,
  readBulkImport,
} from './bulkImports.js';
import {
  OFFICIAL_BLS_ARCHIVE_URL,
  downloadBlsArchiveToFile,
  redactUrlForDisplay,
} from '../integrations/bls/blsService.js';
import {
  countCatalogVersionItems,
  deleteCatalogSource,
  getCatalogSource,
  getCatalogSourceWithCount,
  insertCatalogItems,
  pruneCatalogVersions,
  publishStagedCatalogItems,
  upsertCatalogRelease,
} from '../models/foodCatalogRepository.js';
import type {
  CatalogItemInput,
  CatalogReleasePatch,
  FoodCatalogSourceRow,
} from '../models/foodCatalogRepository.js';
import type { StandardNutrientField } from '../integrations/foodProviders/per100gMapper.js';

/**
 * Bulk import of a Bundeslebensmittelschlüssel (BLS) release into the
 * instance-wide food catalog (system.food_catalog_sources /
 * system.food_catalog_items, #3478). Mirrors services/cnfBulkImportService.ts
 * in shape, but writes the shared catalog tables instead of a per-user food
 * library: the advisory lock is scoped to 'shared-catalog' so two admins
 * cannot import concurrently, and a re-import switches the catalog to the new
 * release in one final transaction: the foods are first written under a
 * staging key no source row points at (invisible to searches), and the final
 * transaction swaps them in, switches the source row and records the import's
 * completion together. A failed, truncated or interrupted import, of a new or
 * of an unchanged version label alike, therefore leaves the live release as
 * it was.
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
const DISPLAY_NAME = 'German Nutrient Database (BLS)';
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
/**
 * Release key the foods of a running import are staged under. No source row
 * has it as its version (a parsed version never starts like this), so staged
 * rows are invisible until the final transaction renames them to the release.
 */
const STAGING_PREFIX = 'staging: ';
function stagingKey(version: string): string {
  return `${STAGING_PREFIX}${version}`;
}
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
  // Activity equivalents (RAE, what USDA reports) before retinol equivalents,
  // which count about twice as much from beta-carotene.
  vitamin_a: ['VITAA', 'VITA', 'RETOL'],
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

/**
 * Matches on the file name only: a directory called `data/` must not make
 * every workbook inside it look like the main data sheet.
 */
function findZipEntry(
  entries: ZipFileEntry[],
  ...patterns: string[]
): ZipFileEntry | undefined {
  return entries.find((entry) => {
    if (entry.isDirectory) return false;
    const fileName = entry.path.split(/[\\/]/).pop() ?? entry.path;
    const norm = fileName.toLowerCase().replace(/[\s_-]+/g, '');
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
  // The main sheet is never the components workbook, whatever the two files
  // are named or nested.
  const mainCandidates = xlsxEntries.filter(
    (entry) => entry !== componentsEntry
  );
  const mainEntry =
    findZipEntry(mainCandidates, 'daten', 'data') ?? mainCandidates[0];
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

  // The catalog row must exist before any item references it (FK).
  const existingSource = await getCatalogSource(client, SOURCE_KEY);
  if (!existingSource) {
    // No release is live until the final switch below.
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
  // Every food is written under a staging key that no source row points at,
  // so nothing of this import is searchable until the final switch, and the
  // live release (even one with the same version label) stays untouched while
  // it runs and after any failure. Clear leftovers of crashed or truncated
  // imports up front: only the live release is searchable, so every other row
  // is invisible and can go.
  const staging = stagingKey(version);
  const liveVersion = existingSource?.version ?? null;
  await pruneCatalogVersions(
    client,
    SOURCE_KEY,
    liveVersion ? [liveVersion] : []
  );
  // A re-import of the release that is live replaces foods rather than adds
  // them; only the progress counters need to know which are which.
  const replacesLiveRelease = liveVersion === version;

  const mainWorkbook = await openXlsxWorkbook(mainPath);
  const maxFoods =
    typeof options.maxFoods === 'number' && options.maxFoods > 0
      ? options.maxFoods
      : null;

  let layout: MainSheetLayout | null = null;
  let processed = 0;
  let imported = 0;
  let updated = 0;
  // External ids this import has staged: a duplicated code in the file is
  // skipped (first occurrence wins).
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
    // One INSERT is atomic on its own: a failure leaves no half batch.
    await insertCatalogItems(client, SOURCE_KEY, staging, items);
    const replaced = replacesLiveRelease
      ? await countCatalogVersionItems(
          client,
          SOURCE_KEY,
          version,
          items.map((item) => item.externalId)
        )
      : 0;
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

  // Final step: one transaction that makes the staged foods the live release
  // (replacing every previous row), switches the source row to the new
  // release with its metadata, and records the import as completed. The
  // completed status is part of the same commit, so an administrator never
  // sees a failure next to a catalog that did go live, and a poll that
  // observes the release also observes its outcome.
  // A truncated import (maxFoods) skips this entirely: its staged rows stay
  // invisible (pruned at the next import start) and the release switch never
  // happens, so a partial import never goes live. Only the first live release
  // enables the global provider row (BLS ships disabled — a file import has
  // nothing to search until data goes live); re-imports leave the admin's
  // provider toggle alone.
  if (!truncated) {
    const releaseMeta = {
      releaseId: randomUUID(),
      importedAt: new Date().toISOString(),
      foodCount,
      attribution: attributionForVersion(version),
      license: LICENSE,
      // Never the raw URL: a signed download URL carries its token in the
      // query, and this metadata is stored for every reader of the catalog.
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
      await publishStagedCatalogItems(client, SOURCE_KEY, staging, version);
      // The first live release switches the global provider on; a re-import
      // leaves an existing row (and the admin's toggle) alone but still makes
      // sure one exists, so a catalog whose provider row was removed or
      // retyped is searchable again after the next import.
      await ensureGlobalProvider(client, userId, { activate: !liveVersion });
      await updateStatus({
        isRunning: false,
        status: 'completed',
        progress: 100,
        total: processed,
        processed,
        imported,
        updated,
      });
      await client.query('COMMIT');
    } catch (error) {
      // A failed ROLLBACK must not mask the error that caused it.
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
  } else {
    await updateStatus({
      isRunning: false,
      status: 'completed',
      progress: 100,
      total: processed,
      processed,
      imported,
      updated,
    });
  }

  log(
    'info',
    truncated
      ? `[BLS Bulk Import] Truncated import (maxFoods): parsed ${foodCount} of ${processed} food rows of release ${version}; the live release was left untouched (user ${userId})`
      : `[BLS Bulk Import] Imported ${foodCount} of ${processed} food rows of release ${version} into the catalog (user ${userId}; ${imported} added, ${updated} updated)`
  );
  return { foodCount, version };
}

/**
 * Makes sure the global BLS provider row exists, and with `activate` (the first
 * live release) turns it on. The row is the canonical global one
 * (`is_public`): a private row a user created for themselves is theirs and
 * stays as it is. Without `activate` an existing row is not touched at all.
 * If the seeded global card is gone (deleted, or changed to another provider
 * type, which search requires to be BLS), it is created again, active, for the
 * importing administrator, so an import never reports success while BLS is not
 * offered anywhere.
 *
 * That insert never takes over an existing row. When no global BLS row exists,
 * a row of the importing administrator that already carries this name is some
 * other provider (or a private one): making it public would show it to every
 * account. The import fails instead, rolling the release back, with a message
 * saying what to do.
 */
async function ensureGlobalProvider(
  client: PoolClient,
  userId: string,
  options: { activate: boolean }
): Promise<void> {
  if (options.activate) {
    const updated = await client.query(
      `UPDATE public.external_data_providers
       SET is_active = TRUE, updated_at = now()
       WHERE provider_type = $1 AND is_public = TRUE`,
      [SOURCE_KEY]
    );
    if ((updated.rowCount ?? 0) > 0) return;
  } else {
    const existing = await client.query(
      `SELECT 1 FROM public.external_data_providers
       WHERE provider_type = $1 AND is_public = TRUE
       LIMIT 1`,
      [SOURCE_KEY]
    );
    if (existing.rows.length > 0) return;
  }
  // The shared row is created with this owner, and a row belongs to its owner
  // for as long as that account exists (deleting the account would take the
  // instance-wide provider with it), so the owner must be an administrator,
  // whatever the caller passed. The access rules say the same: only an admin
  // may create a public provider row.
  const owner = await client.query(
    `SELECT 1 FROM public."user"
     WHERE id = $1 AND role = 'admin'`,
    [userId]
  );
  if (owner.rows.length === 0) {
    throw new Error(
      'The global BLS provider can only be created for an administrator account. Run the import from the administrator account itself.'
    );
  }
  const inserted = await client.query(
    `INSERT INTO public.external_data_providers
       (user_id, provider_name, provider_type, is_active, is_public,
        created_at, updated_at)
     VALUES ($1, $2, $3, TRUE, TRUE, now(), now())
     ON CONFLICT (user_id, provider_name) DO NOTHING`,
    [userId, DISPLAY_NAME, SOURCE_KEY]
  );
  if ((inserted.rowCount ?? 0) === 0) {
    throw new Error(
      `The BLS provider could not be enabled: a provider named "${DISPLAY_NAME}" already exists for this administrator and is not the global BLS provider. Rename or delete it, or add the global BLS provider under Admin → Global Data Providers, then import again.`
    );
  }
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
    // The shutdown signal stops a slow download (up to two minutes) instead
    // of letting it outlive the shutdown deadline; the rejection runs the
    // cleanup below and the job is finished as failed.
    await downloadBlsArchiveToFile(source.url, zipFilePath, shutdownSignal);
    return {
      zipFilePath,
      sourceUrl: redactUrlForDisplay(source.url),
      tempDir,
    };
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
): Promise<{
  done: Promise<BlsBulkImportStatus>;
  status: BlsBulkImportStatus;
} | null> {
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

  // What the caller is told about the run it was admitted to: a copy taken
  // now, because the job keeps updating its own status object, and the
  // shared status read could by then describe another run.
  const admitted: BlsBulkImportStatus = { ...status };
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
  return { done, status: admitted };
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

/** Defensive read of one string field of release_meta (JSONB is typed unknown). */
function readReleaseMetaString(
  releaseMeta: unknown,
  key: string
): string | undefined {
  if (typeof releaseMeta !== 'object' || releaseMeta === null) return undefined;
  const value = (releaseMeta as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Identity of the live release as the status shows it and a delete names it:
 * the id stamped at publication (new for every import, also of an unchanged
 * version label). A catalog published before ids existed falls back to its
 * version and import time, which a replacement import changes as well.
 */
function releaseIdOf(source: FoodCatalogSourceRow): string {
  return (
    readReleaseMetaString(source.release_meta, 'releaseId') ??
    `${source.version ?? ''}@${readReleaseMetaString(source.release_meta, 'importedAt') ?? ''}`
  );
}

/**
 * Deletes the BLS catalog (source row; its items go with it via ON DELETE
 * CASCADE) and switches the global provider off, in ONE transaction: a failure
 * of either leaves both as they were, so BLS can never stay offered with no
 * catalog behind it. The catalog is instance-wide shared reference data, so no
 * per-user rows are involved.
 *
 * `releaseId` is the release the administrator confirmed (from the status).
 * It is compared under the shared catalog lock, so a confirmation that went
 * stale — another administrator imported a replacement meanwhile, or this
 * request is a retry after a lost answer — cannot delete the successor:
 * { changed: true } is answered instead and nothing is touched. It is not
 * needed while no release is live (nothing to mistake), and a catalog that is
 * already gone is answered as deleted, so a retry succeeds.
 *
 * Returns the food count of the release that was live, or { busy: true } while
 * an import holds the shared catalog lock — a delete must never race a running
 * import.
 */
export async function deleteBlsCatalog(
  userId?: string,
  releaseId?: string
): Promise<{ deletedCount: number } | { busy: true } | { changed: true }> {
  return withCatalogLock(userId, async (client) => {
    // The lock is ours, so no import is alive: a record still marked running
    // belongs to one that died. Mark it, or it would read as running again
    // while this delete holds the lock.
    await failAbandonedBulkImports(client, KIND);
    const found = await getCatalogSourceWithCount(client, SOURCE_KEY);
    if (
      found?.source.version &&
      (releaseId === undefined || releaseIdOf(found.source) !== releaseId)
    ) {
      return { changed: true as const };
    }
    await client.query('BEGIN');
    try {
      if (found) await deleteCatalogSource(client, SOURCE_KEY);
      // The seeded global provider row lives in public.external_data_providers
      // and survives the catalog delete; deactivate it so BLS leaves the
      // search source dropdown until the next import (the first live release
      // re-activates it). Only the global row: private rows of users are
      // theirs. Also done when the source row is already gone, so a provider
      // left active without a catalog is still cleaned up.
      await client.query(
        `UPDATE public.external_data_providers
         SET is_active = FALSE, updated_at = now()
         WHERE provider_type = $1 AND is_public = TRUE`,
        [SOURCE_KEY]
      );
      await client.query('COMMIT');
    } catch (error) {
      // A failed ROLLBACK must not mask the error that caused it.
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
    return { deletedCount: found?.foodCount ?? 0 };
  });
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
    // One statement: the version, import time and count are one release.
    const found = await getCatalogSourceWithCount(client, SOURCE_KEY);
    const version = found?.source.version;
    if (!found || !version) {
      return { import: importStatus, catalog: null };
    }
    const { source, foodCount } = found;
    const importedAt = readReleaseMetaString(source.release_meta, 'importedAt');
    return {
      import: importStatus,
      catalog: {
        releaseId: releaseIdOf(source),
        version,
        foodCount,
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
};
