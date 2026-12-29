import { normalizeSearchText } from '@workspace/shared';
import { downloadCatalogFile } from '../integrations/foodProviders/catalogDownload.js';
import { openZipFile } from '../utils/zipFileReader.js';
import type { ZipFileEntry } from '../utils/zipFileReader.js';
import { decodeXmlEntities } from '../utils/xmlStreamTokenizer.js';
import { createCatalogImporter } from './catalogImportService.js';
import type {
  CatalogArchiveSource,
  CatalogRelease,
} from './catalogImportService.js';
import type { CatalogItemInput } from '../models/foodCatalogRepository.js';
import type { StandardNutrientField } from '../integrations/foodProviders/per100gMapper.js';

/**
 * Reads ANSES-CIQUAL (the French food composition table, https://ciqual.anses.fr)
 * from its official XML ZIP package (alim_*.xml, const_*.xml, compo_*.xml).
 *
 * The XML files are encoded in windows-1252 and use comma decimals. Ciqual's
 * carbohydrate (const_code 31000) excludes fibre, so the adapter is registered
 * with { carbsExcludeFiber: true }.
 */

const SOURCE_KEY = 'ciqual';
const DISPLAY_NAME = 'French Food Composition Table (Ciqual)';
const LICENSE = 'Etalab Open Licence 2.0';
const DEFAULT_VERSION = '2020';

export const OFFICIAL_CIQUAL_XML_ZIP_URL =
  'https://zenodo.org/api/records/4770600/files/XML_2020_07_07.zip/content';

const MAX_ZIP_BYTES = 48 * 1024 * 1024;
const MAX_XML_ENTRY_BYTES = 128 * 1024 * 1024;
const MIN_FOODS = 1000;

const WRONG_FILE_MESSAGE =
  'This is not an ANSES Ciqual XML ZIP archive (expected alim_*.xml, const_*.xml, and compo_*.xml).';

const STANDARD_NUTRIENT_CODES: Readonly<
  Partial<Record<StandardNutrientField, string>>
> = {
  calories: '328',
  protein: '25000',
  carbs: '31000',
  fat: '40000',
  saturated_fat: '40302',
  monounsaturated_fat: '40303',
  polyunsaturated_fat: '40304',
  cholesterol: '75100',
  sodium: '10110',
  potassium: '10190',
  dietary_fiber: '34100',
  sugars: '32000',
  calcium: '10200',
  iron: '10260',
  vitamin_a: 'vitamin_a_rae',
  vitamin_c: '55100',
  water_ml: '400',
  alcohol_g: '60000',
};

export type CiqualSource = CatalogArchiveSource;

const win1252 = new TextDecoder('windows-1252');

function findEntry(
  entries: readonly ZipFileEntry[],
  prefix: string
): ZipFileEntry | undefined {
  return entries.find((e) => {
    if (e.isDirectory || e.path.startsWith('__MACOSX')) return false;
    const base = e.path.split('/').pop()?.toLowerCase() ?? '';
    return base.startsWith(prefix) && base.endsWith('.xml');
  });
}

async function readEntryText(entry: ZipFileEntry): Promise<string> {
  if (entry.uncompressedSize > MAX_XML_ENTRY_BYTES) {
    throw new Error(WRONG_FILE_MESSAGE);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of entry.openStream()) {
    chunks.push(chunk as Buffer);
  }
  return win1252.decode(Buffer.concat(chunks));
}

function readTag(block: string, tag: string): string {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const lower = block.toLowerCase();
  const start = lower.indexOf(open.toLowerCase());
  if (start === -1) return '';
  const contentStart = start + open.length;
  const end = lower.indexOf(close.toLowerCase(), contentStart);
  if (end === -1) return '';
  return decodeXmlEntities(block.slice(contentStart, end)).trim();
}

function parseNumericValue(raw: string): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/\s+/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

function extractConstUnit(name: string): string | undefined {
  const m = name.match(/\(([^)]+)\)\s*$/);
  if (!m?.[1]) return undefined;
  return m[1].replace(/\/100\s*g$/i, '').trim() || undefined;
}

function cleanConstName(name: string): string {
  return name.replace(/\s*\([^)]+\)\s*$/, '').trim() || name;
}

export async function parseCiqualArchive(
  zipPath: string,
  options?: { version?: string; minFoods?: number }
): Promise<CatalogRelease> {
  const entries = await openZipFile(zipPath);
  const alimEntry = findEntry(entries, 'alim_');
  const constEntry = findEntry(entries, 'const_');
  const compoEntry = findEntry(entries, 'compo_');

  if (!alimEntry || !constEntry || !compoEntry) {
    throw new Error(WRONG_FILE_MESSAGE);
  }

  const constXml = await readEntryText(constEntry);
  const nutrientDictionary: CatalogRelease['nutrientDictionary'] = {};
  for (const m of constXml.matchAll(/<CONST>([\s\S]*?)<\/CONST>/gi)) {
    const block = m[1] ?? '';
    const code = readTag(block, 'const_code');
    const fr = readTag(block, 'const_nom_fr');
    const en = readTag(block, 'const_nom_eng');
    if (!code) continue;
    const names: Record<string, string> = {};
    if (fr) names.fr = cleanConstName(fr);
    if (en) names.en = cleanConstName(en);
    if (Object.keys(names).length === 0) names.en = code;
    const unit = extractConstUnit(en || fr);
    nutrientDictionary[code] = {
      names,
      ...(unit ? { unit } : {}),
    };
  }

  const alimXml = await readEntryText(alimEntry);
  const foodsByCode = new Map<
    string,
    {
      externalId: string;
      names: Record<string, string>;
      groupCode: string | null;
      nutrients: Record<string, number>;
    }
  >();
  for (const m of alimXml.matchAll(/<ALIM>([\s\S]*?)<\/ALIM>/gi)) {
    const block = m[1] ?? '';
    const code = readTag(block, 'alim_code');
    const fr = readTag(block, 'alim_nom_fr');
    const en = readTag(block, 'alim_nom_eng');
    const grp = readTag(block, 'alim_grp_code');
    if (!code) continue;
    const names: Record<string, string> = {};
    if (fr) names.fr = fr;
    if (en) names.en = en;
    if (Object.keys(names).length === 0) continue;
    foodsByCode.set(code, {
      externalId: code,
      names,
      groupCode: grp || null,
      nutrients: {},
    });
  }

  const compoXml = await readEntryText(compoEntry);
  for (const m of compoXml.matchAll(/<COMPO>([\s\S]*?)<\/COMPO>/gi)) {
    const block = m[1] ?? '';
    const alimCode = readTag(block, 'alim_code');
    const constCode = readTag(block, 'const_code');
    const val = parseNumericValue(readTag(block, 'teneur'));
    if (!alimCode || !constCode || val === undefined) continue;
    const food = foodsByCode.get(alimCode);
    if (food && food.nutrients[constCode] === undefined) {
      food.nutrients[constCode] = val;
    }
  }

  let usableFoodsCount = 0;
  for (const food of foodsByCode.values()) {
    const retinol = food.nutrients['51200'];
    const betaCarotene = food.nutrients['51330'];
    if (retinol !== undefined || betaCarotene !== undefined) {
      food.nutrients.vitamin_a_rae =
        Math.round(((retinol ?? 0) + (betaCarotene ?? 0) / 12) * 100) / 100;
    }
    if (Object.keys(food.nutrients).length > 0) {
      usableFoodsCount++;
    }
  }

  if (nutrientDictionary['51200'] || nutrientDictionary['51330']) {
    nutrientDictionary.vitamin_a_rae = {
      names: { fr: 'Vitamine A (EAR)', en: 'Vitamin A (RAE)' },
      unit: 'µg',
    };
  }

  const minFoods = options?.minFoods ?? MIN_FOODS;
  if (usableFoodsCount < minFoods) {
    throw new Error(
      `${WRONG_FILE_MESSAGE} (Found ${usableFoodsCount} foods with nutrient data; expected at least ${minFoods}.)`
    );
  }

  const columnMapping: Record<string, string> = {};
  for (const [stdField, code] of Object.entries(STANDARD_NUTRIENT_CODES)) {
    if (code && nutrientDictionary[code]) {
      columnMapping[stdField] = code;
    }
  }

  const versionMatch = alimEntry.path.match(/\b(20\d{2})\b/);
  const version = options?.version ?? versionMatch?.[1] ?? DEFAULT_VERSION;

  async function* generateFoods(): AsyncGenerator<CatalogItemInput> {
    for (const food of foodsByCode.values()) {
      if (Object.keys(food.nutrients).length === 0) continue;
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
    languages: ['fr', 'en'],
    nutrientDictionary,
    columnMapping,
    attribution: `ANSES, Table de composition nutritionnelle des aliments Ciqual (${version}). Licensed under ${LICENSE}.`,
    foods: generateFoods(),
  };
}

const ciqualImporter = createCatalogImporter({
  sourceKey: SOURCE_KEY,
  displayName: DISPLAY_NAME,
  label: 'Ciqual',
  license: LICENSE,
  noFoodsMessage: 'The Ciqual archive has no foods to import.',
  openRelease: (zipPath) => parseCiqualArchive(zipPath),
  download: {
    toFile: async (url, destPath, signal) => {
      await downloadCatalogFile(url, destPath, {
        maxBytes: MAX_ZIP_BYTES,
        label: 'Ciqual XML archive',
        fileLabel: 'Ciqual XML archive',
        signal,
      });
    },
    redactUrl: (url) => url,
  },
});

export const startCiqualImport = ciqualImporter.startImport;
export const getCiqualCatalogStatus = ciqualImporter.getCatalogStatus;
export const deleteCiqualCatalog = ciqualImporter.deleteCatalog;
