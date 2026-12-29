import { normalizeSearchText } from '@workspace/shared';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { pipeline } from 'node:stream/promises';
import { openZipFile } from '../utils/zipFileReader.js';
import { downloadCatalogFile } from '../integrations/foodProviders/catalogDownload.js';
import { createCatalogImporter } from './catalogImportService.js';
import type { CatalogRelease } from './catalogImportService.js';
import type { CatalogItemInput } from '../models/foodCatalogRepository.js';
import type { StandardNutrientField } from '../integrations/foodProviders/per100gMapper.js';

/**
 * Reads Matvaretabellen (the Norwegian food composition table, Norwegian Food
 * Safety Authority, https://www.matvaretabellen.no) for the instance-wide food
 * catalog (#4657). The import job itself is services/catalogImportService.ts.
 *
 * The publisher's API has no search: each endpoint returns a whole table as
 * JSON, once per language. The import downloads the food and nutrient tables in
 * Norwegian and English. Values are the same in both and are per 100 g edible
 * portion; only the names differ.
 */

const SOURCE_KEY = 'matvaretabellen';
const DISPLAY_NAME = 'Norwegian Food Composition Table (Matvaretabellen)';
const LABEL = 'Matvaretabellen';
const LICENSE = 'CC BY 4.0';
export const MATVARETABELLEN_API_URL = 'https://www.matvaretabellen.no/en/api/';

/** Names of the downloaded files, next to each other in the import directory. */
const FILES = {
  foodsNb: 'foods-nb.json',
  foodsEn: 'foods-en.json',
  nutrientsNb: 'nutrients-nb.json',
  nutrientsEn: 'nutrients-en.json',
} as const;
const DOWNLOADS: Readonly<Record<string, string>> = {
  [FILES.foodsNb]: 'https://www.matvaretabellen.no/api/nb/foods.json',
  [FILES.foodsEn]: 'https://www.matvaretabellen.no/api/en/foods.json',
  [FILES.nutrientsNb]: 'https://www.matvaretabellen.no/api/nb/nutrients.json',
  [FILES.nutrientsEn]: 'https://www.matvaretabellen.no/api/en/nutrients.json',
};
/** The food tables are about 14 MB each; cap downloads with headroom. */
const MAX_FILE_BYTES = 48 * 1024 * 1024;
/** The table holds about 2,100 foods; far fewer is not the whole table. */
const MIN_FOODS = 1500;

const UNEXPECTED_FORMAT_MESSAGE =
  'Matvaretabellen returned data in an unexpected format. The live catalog was not changed.';

/** Energy is published beside the nutrients, so it gets a code of its own. */
const ENERGY_CODE = 'ENERC_KCAL';

/**
 * Matvaretabellen codes behind each standard nutrient field. Karbo is available
 * carbohydrate (fibre not included), so the adapter adds fibre back. The table
 * publishes no caffeine.
 */
const COLUMN_MAPPING = {
  calories: ENERGY_CODE,
  protein: 'Protein',
  carbs: 'Karbo',
  fat: 'Fett',
  saturated_fat: 'Mettet',
  polyunsaturated_fat: 'Flerum',
  monounsaturated_fat: 'Enumet',
  trans_fat: 'Trans',
  cholesterol: 'Kolest',
  sodium: 'Na',
  potassium: 'K',
  dietary_fiber: 'Fiber',
  sugars: 'Mono+Di',
  calcium: 'Ca',
  iron: 'Fe',
  vitamin_a: 'Vit A',
  vitamin_c: 'Vit C',
  water_ml: 'Vann',
  alcohol_g: 'Alko',
} as const satisfies Partial<Record<StandardNutrientField, string>>;

/** Units that name the equivalent; the nutrient's name already says it. */
const UNITS: Readonly<Record<string, string>> = {
  RAE: 'µg',
  RE: 'µg',
  'mg-ATE': 'mg',
};

const foodSchema = z.object({
  foodId: z.string().min(1),
  foodName: z.string().min(1),
  foodGroupId: z.string().optional(),
  searchKeywords: z.array(z.string()).default([]),
  // An unpublished value is a missing quantity, or null for energy.
  calories: z.object({ quantity: z.number().nullish() }),
  portions: z
    .array(
      z.object({
        id: z.string(),
        portionName: z.string(),
        quantity: z.number(),
        unit: z.string(),
      })
    )
    .default([]),
  constituents: z.array(
    z.object({ nutrientId: z.string(), quantity: z.number().nullish() })
  ),
});
type Food = z.infer<typeof foodSchema>;
const foodsFileSchema = z.object({ foods: z.array(foodSchema) });

const nutrientsFileSchema = z.object({
  nutrients: z.array(
    z.object({ nutrientId: z.string(), name: z.string(), unit: z.string() })
  ),
});

/** The names of a food in one language, all that is kept of the second table. */
interface TranslatedFood {
  name: string;
  keywords: string[];
  portionNames: Map<string, string>;
}

async function readJson<T>(filePath: string, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(await fs.promises.readFile(filePath, 'utf-8'));
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new Error(UNEXPECTED_FORMAT_MESSAGE, { cause: error });
    throw error;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    // The cause says in the server log which field changed.
    throw new Error(UNEXPECTED_FORMAT_MESSAGE, { cause: parsed.error });
  }
  return parsed.data;
}

async function readTranslations(
  filePath: string
): Promise<Map<string, TranslatedFood>> {
  const { foods } = await readJson(filePath, foodsFileSchema);
  return new Map(
    foods.map((food) => [
      food.foodId,
      {
        name: food.foodName.trim(),
        keywords: food.searchKeywords,
        portionNames: new Map(
          food.portions.map(({ id, portionName }) => [id, portionName])
        ),
      },
    ])
  );
}

/** Portions are listed in another order per language, so they match by id. */
function toHouseholdMeasures(
  food: Food,
  english: TranslatedFood | undefined
): { descriptions: Record<string, string>; grams: number }[] {
  return food.portions
    .filter(({ quantity, unit }) => unit === 'g' && quantity > 0)
    .map(({ id, portionName, quantity }) => {
      const descriptions: Record<string, string> = { nb: portionName };
      const translated = english?.portionNames.get(id);
      if (translated) descriptions.en = translated;
      return { descriptions, grams: quantity };
    });
}

async function* toItems(
  foods: Food[],
  translations: Map<string, TranslatedFood>
): AsyncGenerator<CatalogItemInput> {
  for (const food of foods) {
    const english = translations.get(food.foodId);
    const names: Record<string, string> = { nb: food.foodName.trim() };
    if (english) names.en = english.name;

    const nutrients: Record<string, number> = {};
    if (typeof food.calories.quantity === 'number') {
      nutrients[ENERGY_CODE] = food.calories.quantity;
    }
    for (const { nutrientId, quantity } of food.constituents) {
      // A missing value is left out, never stored as 0.
      if (typeof quantity === 'number') nutrients[nutrientId] = quantity;
    }

    yield {
      externalId: food.foodId,
      names,
      // The publisher's own synonyms ("belgfrukt", "legumes") find it too.
      searchText: normalizeSearchText(
        [
          ...Object.values(names),
          ...food.searchKeywords,
          ...(english?.keywords ?? []),
        ].join(' ')
      ),
      nutrients,
      basis: '100g',
      householdMeasures: toHouseholdMeasures(food, english),
      groupCode: food.foodGroupId ?? null,
    };
  }
}

async function readNutrientDictionary(
  directory: string
): Promise<CatalogRelease['nutrientDictionary']> {
  const norwegian = await readJson(
    path.join(directory, FILES.nutrientsNb),
    nutrientsFileSchema
  );
  const english = await readJson(
    path.join(directory, FILES.nutrientsEn),
    nutrientsFileSchema
  );
  const dictionary: CatalogRelease['nutrientDictionary'] = {
    [ENERGY_CODE]: { names: { nb: 'Energi', en: 'Energy' }, unit: 'kcal' },
  };
  const languages = [
    ['nb', norwegian.nutrients],
    ['en', english.nutrients],
  ] as const;
  for (const [language, nutrients] of languages) {
    for (const { nutrientId, name, unit } of nutrients) {
      dictionary[nutrientId] = {
        names: { ...dictionary[nutrientId]?.names, [language]: name },
        unit: UNITS[unit] ?? unit,
      };
    }
  }
  return dictionary;
}

/**
 * The edition from the credit line the publisher asks for ("Matvaretabellen
 * 2026", on the API page). The tables carry no version of their own. The date
 * of the import stands in if the page no longer says it.
 */
async function readEdition(page: string): Promise<string> {
  const html = await fs.promises.readFile(page, 'utf-8').catch(() => '');
  const year = /Matvaretabellen\s+(20\d{2})\b/.exec(html)?.[1];
  if (year) return year;
  const now = new Date();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = String(now.getUTCDate()).padStart(2, '0');
  return `${now.getUTCFullYear()}-${month}-${day}`;
}

async function maybeExtractUploadedZip(
  filePath: string,
  directory: string
): Promise<void> {
  // Official downloads write the 4 JSON files directly next to apiPagePath.
  if (fs.existsSync(path.join(directory, FILES.foodsNb))) return;

  let entries;
  try {
    entries = await openZipFile(filePath);
  } catch {
    throw new Error(UNEXPECTED_FORMAT_MESSAGE);
  }
  const required = new Set<string>(Object.values(FILES));
  for (const entry of entries) {
    if (entry.isDirectory || entry.path.startsWith('__MACOSX')) continue;
    const base = path.posix.basename(entry.path.replace(/\\/g, '/'));
    if (!required.has(base)) continue;
    if (entry.uncompressedSize > MAX_FILE_BYTES) {
      throw new Error(UNEXPECTED_FORMAT_MESSAGE);
    }
    await pipeline(
      entry.openStream(),
      fs.createWriteStream(path.join(directory, base))
    );
  }
}

async function openMatvaretabellenRelease(
  apiPagePath: string
): Promise<CatalogRelease> {
  const directory = path.dirname(apiPagePath);
  await maybeExtractUploadedZip(apiPagePath, directory);
  const edition = await readEdition(apiPagePath);
  const nutrientDictionary = await readNutrientDictionary(directory);
  // A renamed code would import every food with that nutrient missing.
  if (Object.values(COLUMN_MAPPING).some((code) => !nutrientDictionary[code])) {
    throw new Error(UNEXPECTED_FORMAT_MESSAGE);
  }

  // One table after the other: of the English one only the names are kept.
  const translations = await readTranslations(
    path.join(directory, FILES.foodsEn)
  );
  const { foods } = await readJson(
    path.join(directory, FILES.foodsNb),
    foodsFileSchema
  );
  if (foods.length < MIN_FOODS || translations.size < MIN_FOODS) {
    throw new Error(UNEXPECTED_FORMAT_MESSAGE);
  }

  return {
    version: edition,
    languages: ['nb', 'en'],
    nutrientDictionary,
    columnMapping: COLUMN_MAPPING,
    attribution: `Matvaretabellen ${edition}. Norwegian Food Safety Authority. https://www.matvaretabellen.no`,
    foods: toItems(foods, translations),
  };
}

/**
 * Downloads the API page (which states the edition) to `apiPagePath` and the
 * tables next to it. The directory is removed after the import.
 */
async function downloadMatvaretabellen(
  url: string,
  apiPagePath: string,
  signal?: AbortSignal
): Promise<void> {
  const options = {
    label: LABEL,
    fileLabel: `${LABEL} file`,
    maxBytes: MAX_FILE_BYTES,
    signal,
  };
  await downloadCatalogFile(url, apiPagePath, options);
  const directory = path.dirname(apiPagePath);
  for (const [fileName, tableUrl] of Object.entries(DOWNLOADS)) {
    await downloadCatalogFile(
      tableUrl,
      path.join(directory, fileName),
      options
    );
  }
}

const importer = createCatalogImporter({
  sourceKey: SOURCE_KEY,
  displayName: DISPLAY_NAME,
  label: LABEL,
  license: LICENSE,
  noFoodsMessage: UNEXPECTED_FORMAT_MESSAGE,
  openRelease: openMatvaretabellenRelease,
  download: {
    toFile: downloadMatvaretabellen,
    // The only URL is the public one above.
    redactUrl: (url) => url,
  },
});

export const getMatvaretabellenCatalogStatus = importer.getCatalogStatus;
export const startMatvaretabellenImport = importer.startImport;
export const deleteMatvaretabellenCatalog = importer.deleteCatalog;
