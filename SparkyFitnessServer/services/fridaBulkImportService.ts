import { normalizeSearchText } from '@workspace/shared';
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
 * Reads DTU Frida / Danish Food Composition Database (National Food Institute,
 * Technical University of Denmark, https://frida.fooddata.dk) for the
 * instance-wide food catalog. The import job itself (locking, staging, release
 * switch, delete) lives in services/catalogImportService.ts.
 *
 * The official XLSX workbook contains:
 * - "Food": FoodID, FødevareNavn (da), FoodName (en), FoodGroupID
 * - "Parameter": ParameterID, ParameterNavn (da), ParameterName (en), Unit
 * - "Data_Normalised": FoodID, ParameterID, ResVal (per 100 g edible portion)
 *
 * ParameterID 172 is Available carbohydrates (fibre not included), so the
 * adapter is registered with { carbsExcludeFiber: true }.
 */

const SOURCE_KEY = 'frida';
const DISPLAY_NAME = 'Danish Food Composition Database (Frida)';
const LICENSE = 'CC BY 4.0';
const DEFAULT_VERSION = '6.1';

export const OFFICIAL_FRIDA_XLSX_URL =
  'https://ndownloader.figshare.com/files/65016537';

/** Frida 6.1 XLSX is ~12.6 MB; cap downloads/uploads with headroom. */
const MAX_FILE_BYTES = 48 * 1024 * 1024;
/** Frida 6.1 holds ~1,350 foods; far fewer is not a full dataset. */
const MIN_FOODS = 500;

const WRONG_FILE_MESSAGE =
  'This is not a DTU Frida XLSX dataset. Download the Frida dataset .xlsx from DTU Data / frida.fooddata.dk and upload it here.';

const STANDARD_NUTRIENT_IDS: Readonly<Record<StandardNutrientField, string>> = {
  calories: '356',
  protein: '218',
  carbs: '172',
  fat: '141',
  saturated_fat: '248',
  monounsaturated_fat: '247',
  polyunsaturated_fat: '251',
  trans_fat: '261',
  cholesterol: '115',
  sodium: '201',
  potassium: '165',
  dietary_fiber: '168',
  sugars: '245',
  calcium: '108',
  iron: '162',
  vitamin_a: '12',
  vitamin_c: '47',
  water_ml: '268',
  alcohol_g: '19',
  caffeine_mg: '121',
};

export type FridaSource = CatalogArchiveSource;

function cellText(val: XlsxCellValue | undefined): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function parseNumericCell(val: XlsxCellValue | undefined): number | undefined {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : undefined;
  }
  const text = cellText(val).replace(',', '.');
  if (!text || text.toUpperCase() === 'NULL') return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

function normalizeUnit(rawUnit: string): string | undefined {
  const cleaned = rawUnit
    .replace(/\/100\s*g$/i, '')
    .replace(/^RE\s*\(([^)]+)\)$/i, '$1')
    .trim();
  return cleaned || undefined;
}

function headerIndex(
  headerRow: XlsxCellValue[],
  candidates: readonly string[]
): number {
  const lowered = headerRow.map((c) => cellText(c).toLowerCase());
  for (const cand of candidates) {
    const idx = lowered.indexOf(cand.toLowerCase());
    if (idx !== -1) return idx;
  }
  return -1;
}

export async function parseFridaWorkbook(
  filePath: string,
  options?: { version?: string; minFoods?: number }
): Promise<CatalogRelease> {
  const probe = await openXlsxWorkbook(filePath);
  const availableSheets = new Set(probe.sheetNames);
  if (
    !availableSheets.has('Food') ||
    !availableSheets.has('Parameter') ||
    !availableSheets.has('Data_Normalised')
  ) {
    throw new Error(WRONG_FILE_MESSAGE);
  }

  const nutrientDictionary: CatalogRelease['nutrientDictionary'] = {};
  const paramWb = await openXlsxWorkbook(filePath, { sheetName: 'Parameter' });
  let paramHeaderIdx: {
    id: number;
    da: number;
    en: number;
    unit: number;
  } | null = null;

  for await (const row of paramWb.rows) {
    if (!paramHeaderIdx) {
      paramHeaderIdx = {
        id: headerIndex(row, ['ParameterID']),
        da: headerIndex(row, ['ParameterNavn']),
        en: headerIndex(row, ['ParameterName']),
        unit: headerIndex(row, ['Unit']),
      };
      if (paramHeaderIdx.id === -1) throw new Error(WRONG_FILE_MESSAGE);
      continue;
    }
    const id = cellText(row[paramHeaderIdx.id]);
    if (!id) continue;
    const da = paramHeaderIdx.da >= 0 ? cellText(row[paramHeaderIdx.da]) : '';
    const en = paramHeaderIdx.en >= 0 ? cellText(row[paramHeaderIdx.en]) : '';
    const unit =
      paramHeaderIdx.unit >= 0
        ? normalizeUnit(cellText(row[paramHeaderIdx.unit]))
        : undefined;
    const names: Record<string, string> = {};
    if (da) names.da = da;
    if (en) names.en = en;
    if (Object.keys(names).length === 0) names.en = id;
    nutrientDictionary[id] = {
      names,
      ...(unit ? { unit } : {}),
    };
  }

  const foodsById = new Map<
    string,
    {
      externalId: string;
      names: Record<string, string>;
      groupCode: string | null;
      nutrients: Record<string, number>;
    }
  >();

  const foodWb = await openXlsxWorkbook(filePath, { sheetName: 'Food' });
  let foodHeaderIdx: {
    id: number;
    da: number;
    en: number;
    group: number;
  } | null = null;

  for await (const row of foodWb.rows) {
    if (!foodHeaderIdx) {
      foodHeaderIdx = {
        id: headerIndex(row, ['FoodID']),
        da: headerIndex(row, ['FødevareNavn', 'FoedevareNavn']),
        en: headerIndex(row, ['FoodName']),
        group: headerIndex(row, ['FoodGroupID']),
      };
      if (foodHeaderIdx.id === -1) throw new Error(WRONG_FILE_MESSAGE);
      continue;
    }
    const id = cellText(row[foodHeaderIdx.id]);
    if (!id) continue;
    const da = foodHeaderIdx.da >= 0 ? cellText(row[foodHeaderIdx.da]) : '';
    const en = foodHeaderIdx.en >= 0 ? cellText(row[foodHeaderIdx.en]) : '';
    const names: Record<string, string> = {};
    if (da) names.da = da;
    if (en) names.en = en;
    if (Object.keys(names).length === 0) continue;
    const groupCode =
      foodHeaderIdx.group >= 0
        ? cellText(row[foodHeaderIdx.group]) || null
        : null;
    foodsById.set(id, {
      externalId: id,
      names,
      groupCode,
      nutrients: {},
    });
  }

  const dataWb = await openXlsxWorkbook(filePath, {
    sheetName: 'Data_Normalised',
  });
  let dataHeaderIdx: {
    foodId: number;
    paramId: number;
    val: number;
  } | null = null;

  for await (const row of dataWb.rows) {
    if (!dataHeaderIdx) {
      dataHeaderIdx = {
        foodId: headerIndex(row, ['FoodID']),
        paramId: headerIndex(row, ['ParameterID']),
        val: headerIndex(row, ['ResVal']),
      };
      if (
        dataHeaderIdx.foodId === -1 ||
        dataHeaderIdx.paramId === -1 ||
        dataHeaderIdx.val === -1
      ) {
        throw new Error(WRONG_FILE_MESSAGE);
      }
      continue;
    }
    const foodId = cellText(row[dataHeaderIdx.foodId]);
    const paramId = cellText(row[dataHeaderIdx.paramId]);
    if (!foodId || !paramId) continue;
    const food = foodsById.get(foodId);
    if (!food) continue;
    const val = parseNumericCell(row[dataHeaderIdx.val]);
    if (val !== undefined && food.nutrients[paramId] === undefined) {
      food.nutrients[paramId] = val;
    }
  }

  const minFoods = options?.minFoods ?? MIN_FOODS;
  if (foodsById.size < minFoods) {
    throw new Error(
      `${WRONG_FILE_MESSAGE} (Found ${foodsById.size} foods; expected at least ${minFoods}.)`
    );
  }

  const columnMapping: Record<string, string> = {};
  for (const [stdField, paramId] of Object.entries(STANDARD_NUTRIENT_IDS)) {
    if (nutrientDictionary[paramId]) {
      columnMapping[stdField] = paramId;
    }
  }

  const version = options?.version ?? DEFAULT_VERSION;

  async function* generateFoods(): AsyncGenerator<CatalogItemInput> {
    for (const food of foodsById.values()) {
      yield {
        externalId: food.externalId,
        names: food.names,
        searchText: normalizeSearchText(Object.values(food.names).join(' ')),
        nutrients: food.nutrients,
        basis: '100g',
        householdMeasures: [],
        groupCode: food.groupCode,
      };
    }
  }

  return {
    version,
    languages: ['da', 'en'],
    nutrientDictionary,
    columnMapping,
    attribution: `DTU National Food Institute, Frida (${version}). Licensed under ${LICENSE}.`,
    foods: generateFoods(),
  };
}

const fridaImporter = createCatalogImporter({
  sourceKey: SOURCE_KEY,
  displayName: DISPLAY_NAME,
  label: 'Frida',
  license: LICENSE,
  noFoodsMessage: 'The Frida workbook has no foods to import.',
  openRelease: (filePath) => parseFridaWorkbook(filePath),
  download: {
    toFile: async (url, destPath, signal) => {
      await downloadCatalogFile(url, destPath, {
        maxBytes: MAX_FILE_BYTES,
        label: 'Frida workbook',
        fileLabel: 'Frida workbook',
        signal,
      });
    },
    redactUrl: (url) => url,
  },
});

export const startFridaImport = fridaImporter.startImport;
export const getFridaCatalogStatus = fridaImporter.getCatalogStatus;
export const deleteFridaCatalog = fridaImporter.deleteCatalog;
