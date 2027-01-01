import { normalizeSearchText } from '@workspace/shared';
import fs from 'node:fs';
import path from 'node:path';
import { downloadCatalogFile } from '../integrations/foodProviders/catalogDownload.js';
import { openXlsxWorkbook } from '../utils/xlsxStreamReader.js';
import type { XlsxCellValue } from '../utils/xlsxStreamReader.js';
import { createCatalogImporter } from './catalogImportService.js';
import type {
  CatalogArchiveSource,
  CatalogRelease,
} from './catalogImportService.js';
import type { CatalogItemInput } from '../models/foodCatalogRepository.js';
import type { StandardNutrientField } from '../integrations/foodProviders/per100gMapper.js';

/**
 * Reads AUSNUT 2023 (Australian Food and Nutrient Database, Food Standards
 * Australia New Zealand, https://www.foodstandards.gov.au) for the
 * instance-wide food catalog.
 *
 * The official download fetches "Food nutrient profiles.xlsx" and
 * "Food measures.xlsx" next to each other. An administrator can also upload
 * "Food nutrient profiles.xlsx" directly.
 *
 * Energy is published in kJ and trans fat in mg; both are converted to kcal
 * and g during parsing. Available carbohydrate excludes fibre, so the adapter
 * is registered with { carbsExcludeFiber: true }.
 */

const SOURCE_KEY = 'ausnut';
const DISPLAY_NAME = 'Australian Food and Nutrient Database (AUSNUT)';
const LICENSE = 'CC BY 3.0 AU';
const DEFAULT_VERSION = '2023';
const KJ_PER_KCAL = 4.184;

export const OFFICIAL_AUSNUT_PROFILES_URL =
  'https://www.foodstandards.gov.au/sites/default/files/2025-09/AUSNUT%202023%20-%20Food%20nutrient%20profiles.xlsx';
export const OFFICIAL_AUSNUT_MEASURES_URL =
  'https://www.foodstandards.gov.au/sites/default/files/2025-08/AUSNUT%202023%20-%20Food%20measures.xlsx';

const MEASURES_FILE_NAME = 'ausnut-measures.xlsx';
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MIN_FOODS = 1000;

const WRONG_FILE_MESSAGE =
  'This is not an AUSNUT 2023 Food nutrient profiles XLSX workbook. Download "AUSNUT 2023 - Food nutrient profiles.xlsx" from foodstandards.gov.au and upload it here.';

const STANDARD_HEADER_TO_FIELD: Readonly<
  Record<string, StandardNutrientField>
> = {
  'Energy with dietary fibre (kJ)': 'calories',
  'Protein (g)': 'protein',
  'Available carbohydrate, with sugar alcohols (g)': 'carbs',
  'Total fat (g)': 'fat',
  'Total saturated fat (g)': 'saturated_fat',
  'Total monounsaturated fat (g)': 'monounsaturated_fat',
  'Total polyunsaturated fat (g)': 'polyunsaturated_fat',
  'Total trans fatty acids (mg)': 'trans_fat',
  'Cholesterol (mg)': 'cholesterol',
  'Sodium (Na) (mg)': 'sodium',
  'Potassium (K) (mg)': 'potassium',
  'Dietary fibre (g)': 'dietary_fiber',
  'Total sugars (g)': 'sugars',
  'Calcium (Ca) (mg)': 'calcium',
  'Iron (Fe) (mg)': 'iron',
  'Vitamin C (mg)': 'vitamin_c',
  'Moisture (g)': 'water_ml',
  'Alcohol (g)': 'alcohol_g',
  'Caffeine (mg)': 'caffeine_mg',
};

const NON_NUTRIENT_HEADERS: ReadonlySet<string> = new Set([
  'Survey ID',
  'Public food key',
  'Derivation',
  'Food name',
]);

export type AusnutSource = CatalogArchiveSource;

function cellText(val: XlsxCellValue | undefined): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function parseNumericCell(val: XlsxCellValue | undefined): number | undefined {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : undefined;
  }
  const text = cellText(val);
  if (!text || !/^-?\d+(\.\d+)?$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

function extractUnit(header: string): string | undefined {
  const matches = [...header.matchAll(/\(([^)]+)\)/g)];
  if (matches.length === 0) return undefined;
  const raw = matches[matches.length - 1]?.[1]?.trim();
  if (!raw) return undefined;
  if (raw === 'ug') return 'µg';
  return raw;
}

function cleanHeaderName(header: string): string {
  return header.replace(/\s*\([^)]+\)\s*$/, '').trim() || header;
}

function toCode(header: string): string {
  return header
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

async function readAusnutMeasures(
  measuresPath: string
): Promise<
  Map<string, Array<{ descriptions: Record<string, string>; grams: number }>>
> {
  const result = new Map<
    string,
    Array<{ descriptions: Record<string, string>; grams: number }>
  >();
  if (!fs.existsSync(measuresPath)) return result;

  try {
    const probe = await openXlsxWorkbook(measuresPath);
    const sheetName =
      probe.sheetNames.find((s) => s.toUpperCase().includes('AUSNUT')) ??
      probe.sheetNames[1] ??
      probe.sheetNames[0];
    if (!sheetName) return result;

    const wb = await openXlsxWorkbook(measuresPath, { sheetName });
    let headerRow: XlsxCellValue[] | null = null;
    let keyCol = -1;
    let qtyCol = -1;
    let descCols: number[] = [];
    let gramCol = -1;

    for await (const row of wb.rows) {
      if (!headerRow) {
        const lower = row.map((c) => cellText(c).toLowerCase());
        const idxKey = lower.indexOf('public food key');
        const idxGram = lower.indexOf('gram amount');
        if (idxKey !== -1 && idxGram !== -1) {
          headerRow = row;
          keyCol = idxKey;
          gramCol = idxGram;
          qtyCol = lower.indexOf('quantity');
          descCols = [
            lower.indexOf('descriptor 1'),
            lower.indexOf('descriptor 2'),
            lower.indexOf('descriptor 3'),
            lower.indexOf('descriptor 4'),
          ].filter((i) => i !== -1);
        }
        continue;
      }

      const key = cellText(row[keyCol]);
      const grams = parseNumericCell(row[gramCol]);
      if (!key || grams === undefined || grams <= 0) continue;

      const parts: string[] = [];
      if (qtyCol >= 0) {
        const q = cellText(row[qtyCol]);
        if (q) parts.push(q);
      }
      for (const dc of descCols) {
        const d = cellText(row[dc]);
        if (d) parts.push(d);
      }
      const desc = parts.join(' ').trim();
      if (!desc) continue;

      const list = result.get(key) ?? [];
      list.push({ descriptions: { en: desc }, grams });
      result.set(key, list);
    }
  } catch {
    // Measures are optional enrichment; ignore malformed companion file.
  }
  return result;
}

export async function parseAusnutWorkbook(
  profilesPath: string,
  options?: { version?: string; minFoods?: number; measuresPath?: string }
): Promise<CatalogRelease> {
  const probe = await openXlsxWorkbook(profilesPath);
  if (!probe.sheetNames.includes('Food nutrient profiles')) {
    throw new Error(WRONG_FILE_MESSAGE);
  }

  const measuresPath =
    options?.measuresPath ??
    path.join(path.dirname(profilesPath), MEASURES_FILE_NAME);
  const measuresByKey = await readAusnutMeasures(measuresPath);

  const wb = await openXlsxWorkbook(profilesPath, {
    sheetName: 'Food nutrient profiles',
  });

  const nutrientDictionary: CatalogRelease['nutrientDictionary'] = {};
  const columnMapping: Record<string, string> = {};
  const foods: CatalogItemInput[] = [];
  let foodsWithNutrients = 0;

  let headerFound = false;
  let keyCol = -1;
  let nameCol = -1;
  let nutrientCols: Array<{
    col: number;
    code: string;
    stdField?: StandardNutrientField;
  }> = [];

  for await (const row of wb.rows) {
    if (!headerFound) {
      const lower = row.map((c) => cellText(c).toLowerCase());
      const idxKey = lower.indexOf('public food key');
      const idxName = lower.indexOf('food name');
      if (idxKey !== -1 && idxName !== -1) {
        headerFound = true;
        keyCol = idxKey;
        nameCol = idxName;
        nutrientCols = [];
        for (let col = 0; col < row.length; col++) {
          const header = cellText(row[col]);
          if (!header || NON_NUTRIENT_HEADERS.has(header)) continue;
          const stdField = STANDARD_HEADER_TO_FIELD[header];
          const code = toCode(header);
          nutrientCols.push({ col, code, stdField });
          const unit =
            stdField === 'calories'
              ? 'kcal'
              : stdField === 'trans_fat'
                ? 'g'
                : extractUnit(header);
          nutrientDictionary[code] = {
            names: { en: cleanHeaderName(header) },
            ...(unit ? { unit } : {}),
          };
          if (stdField) {
            columnMapping[stdField] = code;
          }
        }
      }
      continue;
    }

    const externalId = cellText(row[keyCol]);
    const name = cellText(row[nameCol]);
    if (!externalId || !name) continue;

    const nutrients: Record<string, number> = {};
    for (const { col, code, stdField } of nutrientCols) {
      const raw = parseNumericCell(row[col]);
      if (raw === undefined) continue;
      if (stdField === 'calories') {
        nutrients[code] = Math.round((raw / KJ_PER_KCAL) * 10) / 10;
      } else if (stdField === 'trans_fat') {
        nutrients[code] = Math.round((raw / 1000) * 10000) / 10000;
      } else {
        nutrients[code] = raw;
      }
    }

    const retinol = nutrients.PREFORMED_VITAMIN_A_RETINOL_UG;
    const caroteneEq =
      nutrients.PRO_VITAMIN_A_BETA_CAROTENE_EQUIVALENTS_UG ??
      nutrients.BETA_CAROTENE_UG;
    if (retinol !== undefined || caroteneEq !== undefined) {
      nutrients.VITAMIN_A_RAE =
        Math.round(((retinol ?? 0) + (caroteneEq ?? 0) / 12) * 100) / 100;
    }

    if (Object.keys(nutrients).length === 0) continue;
    foodsWithNutrients++;

    foods.push({
      externalId,
      names: { en: name },
      searchText: normalizeSearchText(name),
      nutrients,
      basis: '100g',
      householdMeasures: measuresByKey.get(externalId) ?? [],
      groupCode: null,
    });
  }

  if (!headerFound) {
    throw new Error(WRONG_FILE_MESSAGE);
  }

  if (
    nutrientDictionary.PREFORMED_VITAMIN_A_RETINOL_UG ||
    nutrientDictionary.PRO_VITAMIN_A_BETA_CAROTENE_EQUIVALENTS_UG ||
    nutrientDictionary.BETA_CAROTENE_UG
  ) {
    nutrientDictionary.VITAMIN_A_RAE = {
      names: { en: 'Vitamin A (RAE)' },
      unit: 'µg',
    };
    columnMapping.vitamin_a = 'VITAMIN_A_RAE';
  }

  const minFoods = options?.minFoods ?? MIN_FOODS;
  if (foodsWithNutrients < minFoods) {
    throw new Error(
      `${WRONG_FILE_MESSAGE} (Found ${foodsWithNutrients} foods with nutrient data; expected at least ${minFoods}.)`
    );
  }

  const version = options?.version ?? DEFAULT_VERSION;

  async function* generateFoods(): AsyncGenerator<CatalogItemInput> {
    for (const item of foods) yield item;
  }

  return {
    version,
    languages: ['en'],
    nutrientDictionary,
    columnMapping,
    attribution: `Food Standards Australia New Zealand (FSANZ), AUSNUT ${version}. Licensed under ${LICENSE}.`,
    foods: generateFoods(),
  };
}

const ausnutImporter = createCatalogImporter({
  sourceKey: SOURCE_KEY,
  displayName: DISPLAY_NAME,
  label: 'AUSNUT',
  license: LICENSE,
  noFoodsMessage: 'The AUSNUT workbook has no foods to import.',
  openRelease: (filePath) => parseAusnutWorkbook(filePath),
  download: {
    toFile: async (url, destPath, signal) => {
      await downloadCatalogFile(url, destPath, {
        maxBytes: MAX_FILE_BYTES,
        label: 'AUSNUT Food nutrient profiles',
        fileLabel: 'AUSNUT Food nutrient profiles',
        signal,
      });
      const measuresDest = path.join(
        path.dirname(destPath),
        MEASURES_FILE_NAME
      );
      await downloadCatalogFile(OFFICIAL_AUSNUT_MEASURES_URL, measuresDest, {
        maxBytes: MAX_FILE_BYTES,
        label: 'AUSNUT Food measures',
        fileLabel: 'AUSNUT Food measures',
        signal,
      }).catch(() => undefined);
    },
    redactUrl: (url) => url,
  },
});

export const startAusnutImport = ausnutImporter.startImport;
export const getAusnutCatalogStatus = ausnutImporter.getCatalogStatus;
export const deleteAusnutCatalog = ausnutImporter.deleteCatalog;
