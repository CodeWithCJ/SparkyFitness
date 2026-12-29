import fs from 'node:fs';
import readline from 'node:readline';
import { normalizeSearchText } from '@workspace/shared';
import { downloadCatalogFile } from '../integrations/foodProviders/catalogDownload.js';
import { openZipFile } from '../utils/zipFileReader.js';
import { createCatalogImporter } from './catalogImportService.js';
import type {
  CatalogArchiveSource,
  CatalogRelease,
} from './catalogImportService.js';
import type { CatalogItemInput } from '../models/foodCatalogRepository.js';
import type { StandardNutrientField } from '../integrations/foodProviders/per100gMapper.js';

/**
 * Reads the OpenNutrition dataset (https://www.opennutrition.app) for the
 * instance-wide food catalog (#3478, #3788).
 *
 * The official release is a ZIP containing `opennutrition_foods.tsv` (~282 MB
 * uncompressed). Both ZIP and direct TSV uploads are streamed line-by-line so
 * peak memory stays close to the idle baseline.
 */

const SOURCE_KEY = 'opennutrition';
const DISPLAY_NAME = 'OpenNutrition';
const LICENSE = 'ODbL v1.0 / DbCL v1.0';
const DEFAULT_VERSION = '2025.1';

export const OFFICIAL_OPENNUTRITION_ARCHIVE_URL =
  'https://downloads.opennutrition.app/opennutrition-dataset-2025.1.zip';

const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;
const MAX_TSV_ENTRY_BYTES = 512 * 1024 * 1024;

const WRONG_FILE_MESSAGE =
  'This is not an OpenNutrition dataset archive or TSV (expected a TSV with "id" and "name" columns).';

const NUTRIENT_DEFINITIONS: Readonly<
  Record<
    StandardNutrientField,
    { code: string; name: string; unit: string; aliases: readonly string[] }
  >
> = {
  calories: {
    code: 'calories',
    name: 'Energy',
    unit: 'kcal',
    aliases: ['calories', 'energy_kcal'],
  },
  protein: {
    code: 'protein',
    name: 'Protein',
    unit: 'g',
    aliases: ['protein', 'proteins'],
  },
  carbs: {
    code: 'carbohydrates',
    name: 'Carbohydrate',
    unit: 'g',
    aliases: ['carbohydrates', 'carbs'],
  },
  fat: {
    code: 'total_fat',
    name: 'Fat',
    unit: 'g',
    aliases: ['total_fat', 'fat'],
  },
  saturated_fat: {
    code: 'saturated_fats',
    name: 'Saturated fat',
    unit: 'g',
    aliases: ['saturated_fats', 'saturated_fat'],
  },
  polyunsaturated_fat: {
    code: 'polyunsaturated_fats',
    name: 'Polyunsaturated fat',
    unit: 'g',
    aliases: ['polyunsaturated_fats', 'polyunsaturated_fat'],
  },
  monounsaturated_fat: {
    code: 'monounsaturated_fats',
    name: 'Monounsaturated fat',
    unit: 'g',
    aliases: ['monounsaturated_fats', 'monounsaturated_fat'],
  },
  trans_fat: {
    code: 'trans_fats',
    name: 'Trans fat',
    unit: 'g',
    aliases: ['trans_fats', 'trans_fat'],
  },
  cholesterol: {
    code: 'cholesterol',
    name: 'Cholesterol',
    unit: 'mg',
    aliases: ['cholesterol'],
  },
  sodium: {
    code: 'sodium',
    name: 'Sodium',
    unit: 'mg',
    aliases: ['sodium'],
  },
  potassium: {
    code: 'potassium',
    name: 'Potassium',
    unit: 'mg',
    aliases: ['potassium'],
  },
  dietary_fiber: {
    code: 'dietary_fiber',
    name: 'Dietary fiber',
    unit: 'g',
    aliases: ['dietary_fiber', 'fiber'],
  },
  sugars: {
    code: 'total_sugars',
    name: 'Sugars',
    unit: 'g',
    aliases: ['total_sugars', 'sugars'],
  },
  calcium: {
    code: 'calcium',
    name: 'Calcium',
    unit: 'mg',
    aliases: ['calcium'],
  },
  iron: {
    code: 'iron',
    name: 'Iron',
    unit: 'mg',
    aliases: ['iron'],
  },
  vitamin_a: {
    code: 'vitamin_a',
    name: 'Vitamin A',
    unit: 'µg',
    aliases: ['vitamin_a'],
  },
  vitamin_c: {
    code: 'vitamin_c',
    name: 'Vitamin C',
    unit: 'mg',
    aliases: ['vitamin_c'],
  },
  caffeine_mg: {
    code: 'caffeine_mg',
    name: 'Caffeine',
    unit: 'mg',
    aliases: ['caffeine_mg', 'caffeine'],
  },
  water_ml: {
    code: 'water_ml',
    name: 'Water',
    unit: 'ml',
    aliases: ['water_ml', 'water'],
  },
  alcohol_g: {
    code: 'alcohol_g',
    name: 'Alcohol',
    unit: 'g',
    aliases: ['alcohol_g', 'ethyl_alcohol', 'alcohol'],
  },
};

function buildDictionaryAndMapping(): {
  nutrientDictionary: Record<
    string,
    { names: Record<string, string>; unit?: string }
  >;
  columnMapping: Record<string, string>;
} {
  const nutrientDictionary: Record<
    string,
    { names: Record<string, string>; unit?: string }
  > = {};
  const columnMapping: Record<string, string> = {};
  for (const [stdField, def] of Object.entries(NUTRIENT_DEFINITIONS)) {
    nutrientDictionary[def.code] = {
      names: { en: def.name },
      unit: def.unit,
    };
    columnMapping[stdField] = def.code;
  }
  return { nutrientDictionary, columnMapping };
}

function safeJsonParse(
  raw: string | undefined
): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed[0] !== '{') return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function parseFiniteNonNegative(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : undefined;
}

function parsePortions(
  servingRaw: string | undefined
): Array<{ description: string; grams: number }> {
  const serving = safeJsonParse(servingRaw);
  if (!serving) return [];
  const metric = serving.metric as Record<string, unknown> | undefined;
  const common = serving.common as Record<string, unknown> | undefined;
  const metricQty = parseFiniteNonNegative(metric?.quantity);
  if (!metricQty || metricQty <= 0) return [];
  const metricUnit =
    typeof metric?.unit === 'string' && metric.unit.trim()
      ? metric.unit.trim()
      : 'g';
  if (metricUnit.toLowerCase() !== 'g' && metricUnit.toLowerCase() !== 'ml') {
    return [];
  }

  const commonQty = parseFiniteNonNegative(common?.quantity);
  const commonUnit = typeof common?.unit === 'string' ? common.unit.trim() : '';
  const description =
    commonQty && commonQty > 0 && commonUnit
      ? `${commonQty} ${commonUnit}`
      : `${metricQty} ${metricUnit}`;

  return [{ description, grams: metricQty }];
}

function isZipFile(filePath: string): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(4);
    const bytesRead = fs.readSync(fd, header, 0, 4, 0);
    return (
      bytesRead >= 4 &&
      header[0] === 0x50 &&
      header[1] === 0x4b &&
      header[2] === 0x03 &&
      header[3] === 0x04
    );
  } finally {
    fs.closeSync(fd);
  }
}

async function openTsvStream(filePath: string): Promise<NodeJS.ReadableStream> {
  if (!isZipFile(filePath)) {
    return fs.createReadStream(filePath, { encoding: 'utf8' });
  }
  const entries = await openZipFile(filePath);
  const tsvEntry = entries.find(
    (e) =>
      !e.isDirectory &&
      !e.path.startsWith('__MACOSX') &&
      e.path.toLowerCase().endsWith('.tsv')
  );
  if (!tsvEntry) {
    throw new Error(WRONG_FILE_MESSAGE);
  }
  if (tsvEntry.uncompressedSize > MAX_TSV_ENTRY_BYTES) {
    throw new Error(WRONG_FILE_MESSAGE);
  }
  return tsvEntry.openStream();
}

/**
 * Parses a single TSV line while preserving RFC-4180-style quoted fields
 * (e.g. `"{""calories"":100}"` -> `{"calories":100}`), and also handling
 * unquoted JSON cells verbatim.
 */
export function parseTsvLine(line: string): string[] {
  const fields: string[] = [];
  let i = 0;
  const len = line.length;

  while (i <= len) {
    if (i === len) {
      fields.push('');
      break;
    }
    if (line[i] === '"') {
      i++;
      let value = '';
      while (i < len) {
        if (line[i] === '"') {
          if (i + 1 < len && line[i + 1] === '"') {
            value += '"';
            i += 2;
          } else {
            i++;
            break;
          }
        } else {
          value += line[i];
          i++;
        }
      }
      fields.push(value);
      if (i < len && line[i] === '\t') {
        i++;
      } else {
        // Consume any trailing characters until the next tab or end of line
        while (i < len && line[i] !== '\t') i++;
        if (i < len && line[i] === '\t') i++;
        else break;
      }
    } else {
      const tabIdx = line.indexOf('\t', i);
      if (tabIdx === -1) {
        fields.push(line.slice(i));
        break;
      }
      fields.push(line.slice(i, tabIdx));
      i = tabIdx + 1;
    }
  }
  return fields;
}

function destroyStream(stream: NodeJS.ReadableStream): void {
  const destroyable = stream as NodeJS.ReadableStream & {
    destroy?: () => void;
  };
  if (typeof destroyable.destroy === 'function') {
    destroyable.destroy();
  }
}

export async function parseOpenNutritionArchive(
  filePath: string,
  options?: { version?: string }
): Promise<CatalogRelease> {
  const stream = await openTsvStream(filePath);
  const rl = readline.createInterface({
    input: stream,
    crlfDelay: Infinity,
  });
  const iterator = rl[Symbol.asyncIterator]();

  let headerCols: string[] | null = null;
  try {
    while (!headerCols) {
      const next = await iterator.next();
      if (next.done) break;
      const line = next.value.replace(/^\uFEFF/, '');
      if (!line.trim()) continue;
      headerCols = parseTsvLine(line).map((h) => h.trim().toLowerCase());
    }

    if (
      !headerCols ||
      !headerCols.includes('name') ||
      (!headerCols.includes('id') && !headerCols.includes('food_id'))
    ) {
      throw new Error(WRONG_FILE_MESSAGE);
    }
  } catch (error) {
    rl.close();
    destroyStream(stream);
    throw error;
  }

  const colIndex = new Map<string, number>();
  headerCols.forEach((col, idx) => {
    if (!colIndex.has(col)) colIndex.set(col, idx);
  });

  const idIdx = colIndex.get('id') ?? colIndex.get('food_id')!;
  const nameIdx = colIndex.get('name')!;
  const nutritionIdx = colIndex.get('nutrition_100g');
  const servingIdx = colIndex.get('serving');

  const { nutrientDictionary, columnMapping } = buildDictionaryAndMapping();
  const version = options?.version ?? DEFAULT_VERSION;

  async function* generateFoods(): AsyncGenerator<CatalogItemInput | null> {
    try {
      while (true) {
        const next = await iterator.next();
        if (next.done) break;
        const line = next.value;
        if (!line.trim()) continue;

        const cols = parseTsvLine(line);
        const externalId = (cols[idIdx] ?? '').trim();
        const name = (cols[nameIdx] ?? '').trim();
        if (!externalId || !name) continue;

        const nutritionJson =
          nutritionIdx !== undefined ? safeJsonParse(cols[nutritionIdx]) : null;
        const nutrients: Record<string, number> = {};

        for (const def of Object.values(NUTRIENT_DEFINITIONS)) {
          let val: number | undefined;
          for (const alias of def.aliases) {
            if (nutritionJson && alias in nutritionJson) {
              val = parseFiniteNonNegative(nutritionJson[alias]);
            } else {
              const flatIdx = colIndex.get(alias);
              if (flatIdx !== undefined) {
                val = parseFiniteNonNegative(cols[flatIdx]);
              }
            }
            if (val !== undefined) break;
          }
          if (val !== undefined) {
            nutrients[def.code] =
              def.code === 'calories' ? Math.round(val) : val;
          }
        }

        if (Object.keys(nutrients).length === 0) continue;

        yield {
          externalId,
          names: { en: name },
          searchText: normalizeSearchText(name),
          nutrients,
          basis: '100g',
          householdMeasures:
            servingIdx !== undefined ? parsePortions(cols[servingIdx]) : [],
          groupCode: null,
        };
      }
    } finally {
      rl.close();
      destroyStream(stream);
    }
  }

  return {
    version,
    languages: ['en'],
    nutrientDictionary,
    columnMapping,
    attribution: `OpenNutrition (https://www.opennutrition.app), dataset ${version}. Licensed under ${LICENSE}.`,
    foods: generateFoods(),
  };
}

export type OpenNutritionSource = CatalogArchiveSource;

const openNutritionImporter = createCatalogImporter({
  sourceKey: SOURCE_KEY,
  displayName: DISPLAY_NAME,
  label: 'OpenNutrition',
  license: LICENSE,
  noFoodsMessage: 'The OpenNutrition archive has no foods to import.',
  openRelease: (filePath) => parseOpenNutritionArchive(filePath),
  download: {
    toFile: (url, dest, signal) =>
      downloadCatalogFile(url, dest, {
        label: 'OpenNutrition',
        fileLabel: 'OpenNutrition archive',
        maxBytes: MAX_ARCHIVE_BYTES,
        signal,
      }),
    redactUrl: (url) => {
      try {
        return new URL(url).origin;
      } catch {
        return 'https://downloads.opennutrition.app';
      }
    },
  },
});

export const startOpenNutritionImport = openNutritionImporter.startImport;
export const getOpenNutritionCatalogStatus =
  openNutritionImporter.getCatalogStatus;
export const deleteOpenNutritionCatalog = openNutritionImporter.deleteCatalog;
