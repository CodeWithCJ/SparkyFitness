import { normalizeSearchText } from '@workspace/shared';
import Papa from 'papaparse';
import { openZipFile } from '../utils/zipFileReader.js';
import type { ZipFileEntry } from '../utils/zipFileReader.js';
import { createCatalogImporter } from './catalogImportService.js';
import type {
  CatalogImportOptions,
  CatalogRelease,
} from './catalogImportService.js';
import type { CatalogItemInput } from '../models/foodCatalogRepository.js';
import type { StandardNutrientField } from '../integrations/foodProviders/per100gMapper.js';

/**
 * Reads a Fineli open data package (the Finnish food composition database,
 * Finnish Institute for Health and Welfare, https://fineli.fi) for the
 * instance-wide food catalog (#2244). The import job itself is
 * services/catalogImportService.ts.
 *
 * The archive is a ZIP of `;`-separated CSV files with decimal commas: food.csv,
 * names per language (foodname_FI/SV/EN), component.csv (nutrient codes and
 * units), component_value.csv (values per 100 g), eufdname_* (nutrient names),
 * and foodaddunit/foodunit_* (household portions with their weight in grams).
 * Columns are read by header name, since releases add columns.
 *
 * fineli.fi refuses automated requests, so the archive is only ever uploaded by
 * the administrator; the server never fetches it.
 */

export type FineliSyncOptions = CatalogImportOptions;

const SOURCE_KEY = 'fineli';
const DISPLAY_NAME = 'Finnish Food Composition Database (Fineli)';
const LICENSE = 'CC BY 4.0';
const LANGUAGES = ['fi', 'sv', 'en'] as const;
type Language = (typeof LANGUAGES)[number];

const WRONG_PACKAGE_MESSAGE =
  'This is not a Fineli Basic package. Download "Basic package 2" from the Fineli open data page (https://fineli.fi/fineli/en/avoin-data) and upload the ZIP without unpacking it.';

/**
 * The Basic packages hold about 4,200 foods and 55 or 74 nutrients. Fineli's
 * package of ingredients for the food industry (about 1,400 foods, 40
 * nutrients) has the same file names and must not replace a full release.
 */
const MIN_FOODS = 3000;
const MIN_COMPONENTS = 50;
/** The largest file (component_value.csv) is under 10 MB; cap with headroom. */
const MAX_CSV_BYTES = 64 * 1024 * 1024;
const KJ_PER_KCAL = 4.184;
/** A serving defined by its energy, not a household measure. */
const SKIPPED_UNITS: ReadonlySet<string> = new Set(['PORT1000KJ']);
/** The publication year of a release, which the files do not state. */
const RELEASE_YEARS: Readonly<Record<string, string>> = { '20': '2019' };

/**
 * Fineli (EuroFIR) codes behind each standard nutrient field, in order of
 * preference. CHOAVL is available carbohydrate (fibre not included), so the
 * adapter adds fibre back. Fineli publishes no caffeine field in these
 * packages.
 */
const STANDARD_NUTRIENT_CODES: Readonly<
  Partial<Record<StandardNutrientField, readonly string[]>>
> = {
  calories: ['ENERC'],
  protein: ['PROT'],
  carbs: ['CHOAVL'],
  fat: ['FAT'],
  saturated_fat: ['FASAT'],
  polyunsaturated_fat: ['FAPU'],
  monounsaturated_fat: ['FAMCIS'],
  trans_fat: ['FATRN'],
  cholesterol: ['CHOLE'],
  sodium: ['NA'],
  potassium: ['K'],
  dietary_fiber: ['FIBC', 'FIBT'],
  sugars: ['SUGAR'],
  calcium: ['CA'],
  iron: ['FE'],
  vitamin_a: ['VITA'],
  vitamin_c: ['VITC'],
  water_ml: ['WATER'],
  alcohol_g: ['ALC'],
};

const UNITS: Readonly<Record<string, string>> = {
  G: 'g',
  MG: 'mg',
  UG: 'µg',
  KJ: 'kJ',
};

type CsvRow = Record<string, string | undefined>;
type LocalizedNames = Partial<Record<Language, string>>;

interface Portion {
  descriptions: LocalizedNames;
  grams: number;
}

function fileName(entry: ZipFileEntry): string {
  return (entry.path.split(/[\\/]/).pop() ?? entry.path).toLowerCase();
}

/** The entry with this file name, in any folder of the archive. */
function findEntry(entries: ZipFileEntry[], name: string): ZipFileEntry {
  const entry = entries.find(
    (candidate) =>
      !candidate.isDirectory &&
      !candidate.path.startsWith('__MACOSX') &&
      fileName(candidate) === name.toLowerCase()
  );
  if (!entry) throw new Error(WRONG_PACKAGE_MESSAGE);
  return entry;
}

/** UTF-8 when the bytes are valid UTF-8, else Latin-1 (older releases). */
function decodeText(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return bytes.toString('latin1');
  }
}

async function readText(
  entries: ZipFileEntry[],
  name: string
): Promise<string> {
  const entry = findEntry(entries, name);
  if (entry.uncompressedSize > MAX_CSV_BYTES) {
    throw new Error(WRONG_PACKAGE_MESSAGE);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of entry.openStream()) {
    chunks.push(chunk as Buffer);
  }
  return decodeText(Buffer.concat(chunks));
}

/**
 * Calls `onRow` for every data row, so a large file is never also held as an
 * array of objects. The files are not quoted, hence fastMode.
 */
function forEachRow(
  text: string,
  requiredColumns: readonly string[],
  onRow: (row: CsvRow) => void
): void {
  let checked = false;
  Papa.parse<CsvRow>(text, {
    header: true,
    delimiter: ';',
    fastMode: true,
    skipEmptyLines: true,
    step: ({ data }) => {
      if (!checked) {
        if (requiredColumns.some((column) => data[column] === undefined)) {
          throw new Error(WRONG_PACKAGE_MESSAGE);
        }
        checked = true;
      }
      onRow(data);
    },
  });
}

function parseNumber(value: string | undefined): number | null {
  const trimmed = value?.trim().replace(',', '.');
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Releases publish names in capitals ("SÖTSAK, KARAMELL"); those are shown in
 * sentence case. A name that already has a lowercase letter is left alone.
 */
function toSentenceCase(value: string | undefined): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || trimmed !== trimmed.toUpperCase()) return trimmed;
  const lower = trimmed.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** Code -> localized text, from the per-language files sharing a layout. */
async function readLocalized(
  entries: ZipFileEntry[],
  filePrefix: string,
  keyColumn: string,
  textColumn: string
): Promise<Map<string, LocalizedNames>> {
  const result = new Map<string, LocalizedNames>();
  for (const language of LANGUAGES) {
    const text = await readText(
      entries,
      `${filePrefix}_${language.toUpperCase()}.csv`
    );
    forEachRow(text, [keyColumn, textColumn], (row) => {
      const key = row[keyColumn]?.trim();
      const value = toSentenceCase(row[textColumn]);
      if (!key || !value) return;
      const names = result.get(key) ?? {};
      names[language] ??= value;
      result.set(key, names);
    });
  }
  return result;
}

async function readPortions(
  entries: ZipFileEntry[]
): Promise<Map<string, Portion[]>> {
  const unitNames = await readLocalized(
    entries,
    'foodunit',
    'THSCODE',
    'DESCRIPT'
  );
  const portions = new Map<string, Portion[]>();
  forEachRow(
    await readText(entries, 'foodaddunit.csv'),
    ['FOODID', 'FOODUNIT', 'MASS'],
    (row) => {
      const foodId = row['FOODID']?.trim();
      const unit = row['FOODUNIT']?.trim();
      const grams = parseNumber(row['MASS']);
      if (!foodId || !unit || SKIPPED_UNITS.has(unit)) return;
      if (grams === null || grams <= 0) return;
      const descriptions = unitNames.get(unit);
      if (!descriptions) return;
      const list = portions.get(foodId) ?? [];
      list.push({ descriptions, grams });
      portions.set(foodId, list);
    }
  );
  return portions;
}

async function* toItems(
  foodRows: CsvRow[],
  names: Map<string, LocalizedNames>,
  values: Map<string, Record<string, number>>,
  portions: Map<string, Portion[]>
): AsyncGenerator<CatalogItemInput | null> {
  for (const row of foodRows) {
    const externalId = row['FOODID']?.trim();
    if (!externalId) continue;
    const localized = { ...names.get(externalId) };
    if (!localized.fi) {
      const fallback = toSentenceCase(row['FOODNAME']);
      if (fallback) localized.fi = fallback;
    }
    const allNames = Object.values(localized);
    if (allNames.length === 0) {
      yield null;
      continue;
    }
    yield {
      externalId,
      names: localized,
      searchText: normalizeSearchText(allNames.join(' ')),
      nutrients: values.get(externalId) ?? {},
      basis: '100g',
      householdMeasures: portions.get(externalId) ?? [],
      groupCode: row['IGCLASS']?.trim() || null,
    };
  }
}

async function openFineliRelease(zipFilePath: string): Promise<CatalogRelease> {
  const entries = openZipFile(zipFilePath);

  // The cheap checks first, so a wrong upload is refused before the large
  // value file is read.
  const description = await readText(entries, 'descript.txt');
  const versionMatch = /Release\.?\s*(\d+(?:\.\d+)?)/i.exec(description);
  if (!versionMatch?.[1]) throw new Error(WRONG_PACKAGE_MESSAGE);
  const number = versionMatch[1].replace(/\.0$/, '');
  const year = RELEASE_YEARS[number];
  const version = year ? `${number} (${year})` : number;

  const foodRows: CsvRow[] = [];
  forEachRow(
    await readText(entries, 'food.csv'),
    ['FOODID', 'FOODNAME'],
    (row) => foodRows.push(row)
  );
  const units = new Map<string, string>();
  forEachRow(
    await readText(entries, 'component.csv'),
    ['EUFDNAME', 'COMPUNIT'],
    (row) => {
      const code = row['EUFDNAME']?.trim();
      const unit = row['COMPUNIT']?.trim();
      if (code) units.set(code, unit ?? '');
    }
  );
  if (foodRows.length < MIN_FOODS || units.size < MIN_COMPONENTS) {
    throw new Error(WRONG_PACKAGE_MESSAGE);
  }

  const nutrientNames = await readLocalized(
    entries,
    'eufdname',
    'THSCODE',
    'DESCRIPT'
  );
  const nutrientDictionary: CatalogRelease['nutrientDictionary'] = {};
  for (const [code, sourceUnit] of units) {
    // Energy is published in kJ and stored in kcal (see below).
    const unit = code === 'ENERC' ? 'kcal' : (UNITS[sourceUnit] ?? '');
    const names: Record<string, string> = { ...nutrientNames.get(code) };
    nutrientDictionary[code] = unit ? { names, unit } : { names };
  }

  const columnMapping: Record<string, string> = {};
  for (const [field, codes] of Object.entries(STANDARD_NUTRIENT_CODES)) {
    const code = codes?.find((candidate) => units.has(candidate));
    if (code) columnMapping[field] = code;
  }

  const values = new Map<string, Record<string, number>>();
  forEachRow(
    await readText(entries, 'component_value.csv'),
    ['FOODID', 'EUFDNAME', 'BESTLOC'],
    (row) => {
      const foodId = row['FOODID']?.trim();
      const code = row['EUFDNAME']?.trim();
      const value = parseNumber(row['BESTLOC']);
      // A missing value is left out, never stored as 0.
      if (!foodId || !code || value === null) return;
      const nutrients = values.get(foodId) ?? {};
      const stored = code === 'ENERC' ? value / KJ_PER_KCAL : value;
      nutrients[code] = Math.round(stored * 1000) / 1000;
      values.set(foodId, nutrients);
    }
  );
  // An empty or header-only value file would publish every food without
  // nutrients over the live release.
  if (values.size === 0) throw new Error(WRONG_PACKAGE_MESSAGE);

  const names = await readLocalized(entries, 'foodname', 'FOODID', 'FOODNAME');
  const portions = await readPortions(entries);

  return {
    version,
    languages: [...LANGUAGES],
    nutrientDictionary,
    columnMapping,
    attribution: `Finnish Institute for Health and Welfare (THL), Fineli, Release ${number}${year ? ` (${year})` : ''}. https://fineli.fi`,
    foods: toItems(foodRows, names, values, portions),
  };
}

const importer = createCatalogImporter({
  sourceKey: SOURCE_KEY,
  displayName: DISPLAY_NAME,
  label: 'Fineli',
  license: LICENSE,
  noFoodsMessage: WRONG_PACKAGE_MESSAGE,
  openRelease: openFineliRelease,
});

export const getFineliImportStatus = importer.getImportStatus;
export const getFineliCatalogStatus = importer.getCatalogStatus;
export const startFineliImport = importer.startImport;
export const deleteFineliCatalog = importer.deleteCatalog;
