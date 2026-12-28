import { normalizeSearchText } from '@workspace/shared';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { openZipFile } from '../utils/zipFileReader.js';
import type { ZipFileEntry } from '../utils/zipFileReader.js';
import { openXlsxWorkbook } from '../utils/xlsxStreamReader.js';
import type { XlsxCellValue } from '../utils/xlsxStreamReader.js';
import {
  OFFICIAL_BLS_ARCHIVE_URL,
  downloadBlsArchiveToFile,
  redactUrlForDisplay,
} from '../integrations/bls/blsService.js';
import { createCatalogImporter } from './catalogImportService.js';
import type {
  CatalogImportOptions,
  CatalogRelease,
} from './catalogImportService.js';
import type { CatalogItemInput } from '../models/foodCatalogRepository.js';
import type { StandardNutrientField } from '../integrations/foodProviders/per100gMapper.js';

/**
 * Reads a Bundeslebensmittelschlüssel (BLS) release for the instance-wide food
 * catalog (#3478). The import job itself (locking, staging, the release switch,
 * delete) is services/catalogImportService.ts.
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

export type BlsSyncOptions = CatalogImportOptions;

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

async function* readBlsFoods(
  mainPath: string
): AsyncGenerator<CatalogItemInput | null> {
  const mainWorkbook = await openXlsxWorkbook(mainPath);
  let layout: MainSheetLayout | null = null;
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
    const germanName = cellText(row[layout.germanNameColumn]);
    const englishName = cellText(row[layout.englishNameColumn]);
    if (!germanName && !englishName) {
      yield null;
      continue;
    }

    const names: Record<string, string> = {};
    if (germanName) names.de = germanName;
    if (englishName) names.en = englishName;

    const nutrients: Record<string, number> = {};
    for (const [column, code] of layout.valueColumns) {
      const value = cellNumber(row[column]);
      if (value === null) continue; // missing values are omitted, never 0
      nutrients[code] = roundNutrientValue(value);
    }

    yield {
      externalId,
      names,
      searchText: normalizeSearchText(
        `${germanName} ${englishName} ${externalId}`
      ),
      nutrients,
      basis: '100g',
      householdMeasures: [],
      groupCode: externalId.slice(0, 2) || null,
    };
  }
  if (layout === null) {
    throw new Error('Invalid BLS archive: the main sheet is empty');
  }
}

async function openBlsRelease(zipFilePath: string): Promise<CatalogRelease> {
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

  return {
    version,
    languages: LANGUAGES,
    nutrientDictionary,
    columnMapping,
    attribution: attributionForVersion(version),
    foods: readBlsFoods(mainPath),
  };
}

const importer = createCatalogImporter({
  sourceKey: SOURCE_KEY,
  displayName: DISPLAY_NAME,
  label: 'BLS',
  license: LICENSE,
  noFoodsMessage: 'Invalid BLS archive: the main sheet has no food rows',
  openRelease: openBlsRelease,
  download: {
    toFile: downloadBlsArchiveToFile,
    redactUrl: redactUrlForDisplay,
  },
});

export const getBlsImportStatus = importer.getImportStatus;
export const getBlsCatalogStatus = importer.getCatalogStatus;
export const startBlsImport = importer.startImport;
export const deleteBlsCatalog = importer.deleteCatalog;

export { OFFICIAL_BLS_ARCHIVE_URL };

export default {
  getBlsImportStatus,
  getBlsCatalogStatus,
  startBlsImport,
  deleteBlsCatalog,
};
