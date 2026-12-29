import { normalizeSearchText } from '@workspace/shared';
import { downloadCatalogFile } from '../integrations/foodProviders/catalogDownload.js';
import { openXlsxWorkbook } from '../utils/xlsxStreamReader.js';
import type { XlsxCellValue } from '../utils/xlsxStreamReader.js';
import { createCatalogImporter } from './catalogImportService.js';
import type { CatalogRelease } from './catalogImportService.js';
import type { CatalogItemInput } from '../models/foodCatalogRepository.js';
import type { StandardNutrientField } from '../integrations/foodProviders/per100gMapper.js';

/**
 * Reads McCance and Widdowson's Composition of Foods Integrated Dataset
 * (CoFID, UK Public Health England / Quadram Institute) for the instance-wide
 * food catalog. The import job itself (locking, staging, release switch,
 * delete) lives in services/catalogImportService.ts.
 *
 * The official XLSX workbook splits nutrients across multiple worksheets
 * ("1.3 Proximates", "1.4 Inorganics", "1.5 Vitamins"). Each sheet has three
 * header rows: display headers with units in parentheses, short nutrient
 * codes, and full nutrient names. Values are per 100 g edible portion.
 *
 * CoFID's CHO column is available carbohydrate (excluding fibre), so the
 * adapter is registered with { carbsExcludeFiber: true }.
 */

const SOURCE_KEY = 'cofid';
const DISPLAY_NAME = 'UK Composition of Foods (CoFID)';
const LICENSE = 'Open Government Licence v3.0';
const DEFAULT_VERSION = '2021';

export const OFFICIAL_COFID_XLSX_URL =
  'https://assets.publishing.service.gov.uk/media/60538b91e90e07527df82ae4/McCance_Widdowsons_Composition_of_Foods_Integrated_Dataset_2021..xlsx';

/** CoFID 2021 XLSX is ~4.6 MB; cap downloads/uploads with headroom. */
const MAX_FILE_BYTES = 32 * 1024 * 1024;
/** CoFID 2021 holds ~2,880 foods; far fewer is not a full dataset. */
const MIN_FOODS = 1000;

const NUTRIENT_SHEETS = [
  '1.3 Proximates',
  '1.4 Inorganics',
  '1.5 Vitamins',
] as const;

const WRONG_FILE_MESSAGE =
  'This is not a CoFID Integrated Dataset XLSX workbook. Download the CoFID workbook from GOV.UK and upload the .xlsx file.';

/**
 * CoFID nutrient codes behind each standard nutrient field, in order of
 * preference. CoFID publishes no added_sugars or caffeine_mg columns.
 */
const STANDARD_NUTRIENT_CODES: Readonly<
  Partial<Record<StandardNutrientField, readonly string[]>>
> = {
  calories: ['KCALS'],
  protein: ['PROT'],
  carbs: ['CHO'],
  fat: ['FAT'],
  saturated_fat: ['SATFOD'],
  monounsaturated_fat: ['MONOFOD', 'MONOFODc'],
  polyunsaturated_fat: ['POLYFOD', 'POLYFODc'],
  trans_fat: ['FODTRANS'],
  cholesterol: ['CHOL'],
  sodium: ['NA'],
  potassium: ['K'],
  dietary_fiber: ['AOACFIB', 'ENGFIB'],
  sugars: ['TOTSUG'],
  calcium: ['CA'],
  iron: ['FE'],
  vitamin_a: ['RETEQU', 'RET'],
  vitamin_c: ['VITC'],
  water_ml: ['WATER'],
  alcohol_g: ['ALCO'],
};

const NON_NUTRIENT_CODES: ReadonlySet<string> = new Set([
  'Food Code',
  'Food Name',
  'Description',
  'Group',
  'Previous',
  'Main data references',
  'Footnote',
]);

export type CofidSource = { url: string } | { zip: Buffer };

function cellText(val: XlsxCellValue | undefined): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function parseNumericCell(val: XlsxCellValue | undefined): number | undefined {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : undefined;
  }
  const text = cellText(val);
  if (!text) return undefined;
  // CoFID uses 'Tr' (trace) and 'N' (present, no reliable value). Omit non-numeric markers.
  if (!/^-?\d+(\.\d+)?$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

function extractUnit(headerText: string): string | undefined {
  const matches = [...headerText.matchAll(/\(([^)]+)\)/g)];
  if (matches.length === 0) return undefined;
  return matches[matches.length - 1]?.[1]?.trim() || undefined;
}

interface ParsedFoodAccumulator {
  externalId: string;
  name: string;
  description: string;
  groupCode: string | null;
  nutrients: Record<string, number>;
}

export async function parseCofidWorkbook(
  filePath: string,
  options?: { version?: string; minFoods?: number }
): Promise<CatalogRelease> {
  const probe = await openXlsxWorkbook(filePath);
  const availableSheets = new Set(probe.sheetNames);
  if (!availableSheets.has('1.3 Proximates')) {
    throw new Error(WRONG_FILE_MESSAGE);
  }

  const nutrientDictionary: CatalogRelease['nutrientDictionary'] = {};
  const foodsByCode = new Map<string, ParsedFoodAccumulator>();

  for (const sheetName of NUTRIENT_SHEETS) {
    if (!availableSheets.has(sheetName)) continue;
    const wb = await openXlsxWorkbook(filePath, { sheetName });

    let rowIndex = 0;
    let headers: XlsxCellValue[] = [];
    let codes: XlsxCellValue[] = [];
    let colSpecs: Array<{ col: number; code: string }> = [];

    for await (const row of wb.rows) {
      if (rowIndex === 0) {
        headers = row;
        rowIndex++;
        continue;
      }
      if (rowIndex === 1) {
        codes = row;
        rowIndex++;
        continue;
      }
      if (rowIndex === 2) {
        const names = row;
        rowIndex++;
        colSpecs = [];
        for (let col = 0; col < Math.max(headers.length, codes.length); col++) {
          const code = cellText(codes[col]);
          const header = cellText(headers[col]);
          if (!code || NON_NUTRIENT_CODES.has(code)) continue;
          colSpecs.push({ col, code });
          if (!nutrientDictionary[code]) {
            const label = cellText(names[col]) || header || code;
            const unit = extractUnit(header);
            nutrientDictionary[code] = {
              names: { en: label },
              ...(unit ? { unit } : {}),
            };
          }
        }
        continue;
      }

      const foodCode = cellText(row[0]);
      const foodName = cellText(row[1]);
      if (!foodCode || !foodName) continue;

      let acc = foodsByCode.get(foodCode);
      if (!acc) {
        acc = {
          externalId: foodCode,
          name: foodName,
          description: cellText(row[2]),
          groupCode: cellText(row[3]) || null,
          nutrients: {},
        };
        foodsByCode.set(foodCode, acc);
      }

      for (const { col, code } of colSpecs) {
        const val = parseNumericCell(row[col]);
        if (val !== undefined && acc.nutrients[code] === undefined) {
          acc.nutrients[code] = val;
        }
      }
    }
  }

  const minFoods = options?.minFoods ?? MIN_FOODS;
  if (foodsByCode.size < minFoods) {
    throw new Error(
      `${WRONG_FILE_MESSAGE} (Found ${foodsByCode.size} foods; expected at least ${minFoods}.)`
    );
  }

  const columnMapping: Record<string, string> = {};
  for (const [stdField, candidates] of Object.entries(
    STANDARD_NUTRIENT_CODES
  )) {
    if (!candidates) continue;
    const found = candidates.find((code) => Boolean(nutrientDictionary[code]));
    if (found) columnMapping[stdField] = found;
  }

  const version = options?.version ?? DEFAULT_VERSION;

  async function* generateFoods(): AsyncGenerator<CatalogItemInput> {
    for (const acc of foodsByCode.values()) {
      const searchParts = [acc.name];
      if (acc.description) searchParts.push(acc.description);
      yield {
        externalId: acc.externalId,
        names: { en: acc.name },
        searchText: normalizeSearchText(searchParts.join(' ')),
        nutrients: acc.nutrients,
        basis: '100g',
        householdMeasures: [],
        groupCode: acc.groupCode,
      };
    }
  }

  return {
    version,
    languages: ['en'],
    nutrientDictionary,
    columnMapping,
    attribution: `Public Health England / Quadram Institute, CoFID (${version}). Licensed under ${LICENSE}.`,
    foods: generateFoods(),
  };
}

const cofidImporter = createCatalogImporter({
  sourceKey: SOURCE_KEY,
  displayName: DISPLAY_NAME,
  label: 'CoFID',
  license: LICENSE,
  noFoodsMessage: 'The CoFID workbook has no foods to import.',
  openRelease: (filePath) => parseCofidWorkbook(filePath),
  download: {
    toFile: async (url, destPath, signal) => {
      await downloadCatalogFile(url, destPath, {
        maxBytes: MAX_FILE_BYTES,
        label: 'CoFID workbook',
        fileLabel: 'CoFID workbook',
        signal,
      });
    },
    redactUrl: (url) => url,
  },
});

export const startCofidImport = cofidImporter.startImport;
export const getCofidCatalogStatus = cofidImporter.getCatalogStatus;
export const deleteCofidCatalog = cofidImporter.deleteCatalog;
