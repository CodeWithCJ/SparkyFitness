// Single source of truth for the external food providers the app can
// search, imported from, and refresh against.
//
// This list is intentionally code-level, not derived from the
// `external_provider_types` table: every entry here requires a hand-written
// `case` in `SparkyFitnessServer/services/externalFoodSearchService.ts#searchProviderFoods`.
// Adding a food-category row to the database does NOT make it searchable, so
// deriving from the table would advertise providers that fail at call time.
//
// Legacy `nutritionix` is excluded: it still appears on older food rows but
// has no active backend import/search path.
export const FOOD_PROVIDER_TYPES = [
  'openfoodfacts',
  'usda',
  'fatsecret',
  'mealie',
  'tandoor',
  'yazio',
  'norish',
  'swissfood',
  'canadian-nutrient-file',
  'livsmedelsverket',
  'bls',
  'fineli',
  'matvaretabellen',
  'cofid',
  'frida',
  'ausnut',
  'ciqual',
  'opennutrition',
  'cooktool',
  'nutrientgraph',
  'food-info',
  'custom',
] as const;

export type FoodProviderType = (typeof FOOD_PROVIDER_TYPES)[number];

export type FoodProviderCredentials =
  'none' | 'api_key' | 'app_id_and_key' | 'base_url_and_key' | 'custom';

export interface FoodProviderMetadata {
  id: FoodProviderType;
  displayName: string;
  shortName: string;
  credentials: FoodProviderCredentials;
  isPublic: boolean;
  needsDetailFetch: boolean;
  supportsBarcode: boolean;
  supportsBulkImport: boolean;
  supportsRecipeImport?: boolean;
  supportsRecipeNutritionSync?: boolean;
  pageSizeFromDisplayLimit?: boolean;
  allowsEmptyQuery?: boolean;
  portalUrl?: string;
  apiKeyUrl?: string;
  termsUrl?: string;
  foodPageUrl?: (food: {
    externalId?: string | null;
    barcode?: string | null;
    name?: string | null;
  }) => string | null;
  supportedLanguages?: readonly string[];
  defaultLanguage?: string;
  licenseName?: string;
  licenseUrl?: string;
  attributionText?: string;
  // A linked credit the provider's terms ask for wherever its nutrition data is
  // shown. The wording is the provider's own, so it is never translated.
  nutritionCredit?: { text: string; url: string };
}

export const FOOD_PROVIDER_REGISTRY: Record<
  FoodProviderType,
  FoodProviderMetadata
> = {
  openfoodfacts: {
    id: 'openfoodfacts',
    displayName: 'Open Food Facts',
    shortName: 'Open Food Facts',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: false,
    supportsBarcode: true,
    supportsBulkImport: false,
    portalUrl: 'https://world.openfoodfacts.org/',
    foodPageUrl: ({ barcode, externalId }) => {
      const code = barcode || externalId;
      return code ? `https://world.openfoodfacts.org/product/${code}` : null;
    },
    licenseName: 'Open Database License (ODbL)',
    licenseUrl: 'https://opendatacommons.org/licenses/odbl/',
    attributionText: 'Open Food Facts',
  },
  usda: {
    id: 'usda',
    displayName: 'USDA FoodData Central',
    shortName: 'USDA',
    credentials: 'api_key',
    isPublic: false,
    needsDetailFetch: true,
    supportsBarcode: true,
    supportsBulkImport: false,
    pageSizeFromDisplayLimit: true,
    portalUrl: 'https://fdc.nal.usda.gov/api-guide.html',
    apiKeyUrl: 'https://fdc.nal.usda.gov/api-key-signup.html',
    foodPageUrl: ({ externalId }) =>
      externalId
        ? `https://fdc.nal.usda.gov/food-details/${externalId}/nutrients`
        : null,
  },
  fatsecret: {
    id: 'fatsecret',
    displayName: 'FatSecret',
    shortName: 'FatSecret',
    credentials: 'app_id_and_key',
    isPublic: false,
    needsDetailFetch: true,
    supportsBarcode: true,
    supportsBulkImport: false,
    portalUrl: 'https://platform.fatsecret.com',
    apiKeyUrl: 'https://platform.fatsecret.com',
  },
  mealie: {
    id: 'mealie',
    displayName: 'Mealie',
    shortName: 'Mealie',
    credentials: 'base_url_and_key',
    isPublic: false,
    needsDetailFetch: false,
    supportsBarcode: false,
    supportsBulkImport: false,
    supportsRecipeImport: true,
    supportsRecipeNutritionSync: true,
    allowsEmptyQuery: true,
  },
  tandoor: {
    id: 'tandoor',
    displayName: 'Tandoor',
    shortName: 'Tandoor',
    credentials: 'base_url_and_key',
    isPublic: false,
    needsDetailFetch: false,
    supportsBarcode: false,
    supportsBulkImport: false,
    supportsRecipeImport: true,
    supportsRecipeNutritionSync: false,
    allowsEmptyQuery: true,
  },
  yazio: {
    id: 'yazio',
    displayName: 'YAZIO',
    shortName: 'Yazio',
    credentials: 'custom',
    isPublic: false,
    needsDetailFetch: true,
    supportsBarcode: true,
    supportsBulkImport: false,
    pageSizeFromDisplayLimit: true,
    portalUrl: 'https://github.com/saganos/yazio_public_api',
  },
  norish: {
    id: 'norish',
    displayName: 'Norish',
    shortName: 'Norish',
    credentials: 'base_url_and_key',
    isPublic: false,
    needsDetailFetch: false,
    supportsBarcode: false,
    supportsBulkImport: false,
    supportsRecipeImport: true,
    supportsRecipeNutritionSync: false,
    allowsEmptyQuery: true,
  },
  swissfood: {
    id: 'swissfood',
    displayName: 'Swiss Food Composition Database',
    shortName: 'SwissFood',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: false,
    portalUrl: 'https://www.naehrwertdaten.ch',
    supportedLanguages: ['en', 'de', 'fr', 'it'],
    defaultLanguage: 'en',
    attributionText:
      'Swiss Food Composition Database (Federal Food Safety and Veterinary Office FSVO)',
  },
  'canadian-nutrient-file': {
    id: 'canadian-nutrient-file',
    displayName: 'Canadian Nutrient File',
    shortName: 'Canadian Nutrient File',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: true,
    portalUrl:
      'https://open.canada.ca/data/en/dataset/1b6139bd-ed7e-4043-bc28-ff00e10f3109',
    supportedLanguages: ['en', 'fr'],
    defaultLanguage: 'en',
    licenseName: 'Open Government Licence - Canada',
    licenseUrl: 'https://open.canada.ca/en/open-government-licence-canada',
    attributionText: 'Health Canada, Canadian Nutrient File',
  },
  livsmedelsverket: {
    id: 'livsmedelsverket',
    displayName: 'Swedish Food Agency (Livsmedelsverket)',
    shortName: 'Swedish Food Agency (Livsmedelsverket)',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: true,
    portalUrl:
      'https://www.livsmedelsverket.se/en/about-us/open-data/food-composition-data/',
    foodPageUrl: ({ externalId, name }) => {
      if (!externalId) {
        return 'https://soknaringsinnehall.livsmedelsverket.se/';
      }
      const query = encodeURIComponent(name || '');
      return `https://soknaringsinnehall.livsmedelsverket.se/Home/FoodDetails/${externalId}?sokord=${query}&soktyp=1&kategoriId=`;
    },
    supportedLanguages: ['sv', 'en'],
    defaultLanguage: 'sv',
    licenseName: 'Creative Commons Attribution 4.0 (CC BY 4.0)',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attributionText: 'Swedish Food Agency (Livsmedelsverket)',
  },
  // Instance-wide mass-imported catalog (system.food_catalog_*, #3478): an
  // admin imports a BLS release into the catalog tables and search/details
  // are served from there, not from blsdb.de at request time.
  bls: {
    id: 'bls',
    displayName: 'German Nutrient Database (BLS)',
    shortName: 'German Nutrient Database (BLS)',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: true,
    portalUrl: 'https://blsdb.de',
    supportedLanguages: ['de', 'en'],
    defaultLanguage: 'de',
    licenseName: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attributionText:
      'Max Rubner-Institut: Bundeslebensmittelschlüssel (BLS) — Deutsche Nährstoffdatenbank. Karlsruhe. Licensed under CC BY 4.0; the imported release version is shown with the catalog status.',
  },
  // Also a mass-imported catalog (#2244). The administrator uploads the ZIP:
  // fineli.fi refuses automated downloads.
  fineli: {
    id: 'fineli',
    displayName: 'Finnish Food Composition Database (Fineli)',
    shortName: 'Fineli',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: true,
    portalUrl: 'https://fineli.fi/fineli/en/avoin-data',
    supportedLanguages: ['fi', 'sv', 'en'],
    defaultLanguage: 'fi',
    licenseName: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attributionText:
      'Finnish Institute for Health and Welfare (THL), Fineli. Licensed under CC BY 4.0; the imported release is shown with the catalog status. Adapted for SparkyFitness: energy units, carbohydrates and name formatting. THL is not responsible for errors in the data.',
  },
  // Also a mass-imported catalog (#4657): the publisher's API only returns whole
  // tables, so the server downloads them once and searches its own copy.
  matvaretabellen: {
    id: 'matvaretabellen',
    displayName: 'Norwegian Food Composition Table (Matvaretabellen)',
    shortName: 'Matvaretabellen',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: true,
    portalUrl: 'https://www.matvaretabellen.no/en/',
    supportedLanguages: ['nb', 'en'],
    defaultLanguage: 'nb',
    licenseName: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attributionText:
      'Matvaretabellen. Norwegian Food Safety Authority. Licensed under CC BY 4.0; the imported edition is shown with the catalog status. Adapted for SparkyFitness: fibre is added to carbohydrate.',
  },
  // UK McCance and Widdowson's CoFID dataset, imported from GOV.UK XLSX.
  cofid: {
    id: 'cofid',
    displayName: 'UK Composition of Foods (CoFID)',
    shortName: 'CoFID',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: true,
    portalUrl:
      'https://www.gov.uk/government/publications/composition-of-foods-integrated-dataset-cofid',
    supportedLanguages: ['en'],
    defaultLanguage: 'en',
    licenseName: 'Open Government Licence v3.0',
    licenseUrl:
      'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
    attributionText:
      "Public Health England / Quadram Institute: McCance and Widdowson's Composition of Foods Integrated Dataset (CoFID). Contains public sector information licensed under the Open Government Licence v3.0. Adapted for SparkyFitness: fibre is added to available carbohydrate.",
  },
  // Danish Food Composition Database (Frida), imported from DTU Data XLSX.
  frida: {
    id: 'frida',
    displayName: 'Danish Food Composition Database (Frida)',
    shortName: 'Frida',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: true,
    portalUrl: 'https://frida.fooddata.dk/',
    supportedLanguages: ['da', 'en'],
    defaultLanguage: 'da',
    licenseName: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attributionText:
      'National Food Institute, Technical University of Denmark (DTU): Frida Food Data. Licensed under CC BY 4.0. Adapted for SparkyFitness: fibre is added to available carbohydrate.',
  },
  // Australian Food and Nutrient Database (AUSNUT 2023), imported from FSANZ XLSX.
  ausnut: {
    id: 'ausnut',
    displayName: 'Australian Food and Nutrient Database (AUSNUT)',
    shortName: 'AUSNUT',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: true,
    portalUrl:
      'https://www.foodstandards.gov.au/science-data/food-nutrient-databases/ausnut/data-files',
    supportedLanguages: ['en'],
    defaultLanguage: 'en',
    licenseName: 'CC BY 3.0 AU',
    licenseUrl: 'https://creativecommons.org/licenses/by/3.0/au/',
    attributionText:
      'Food Standards Australia New Zealand (FSANZ): AUSNUT 2023. Licensed under CC BY 3.0 AU. Adapted for SparkyFitness: energy converted from kJ to kcal, trans fat converted from mg to g, and fibre is added to available carbohydrate.',
  },
  // French ANSES-CIQUAL food composition table, imported from XML ZIP.
  ciqual: {
    id: 'ciqual',
    displayName: 'French Food Composition Table (Ciqual)',
    shortName: 'Ciqual',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: true,
    portalUrl: 'https://ciqual.anses.fr/',
    supportedLanguages: ['fr', 'en'],
    defaultLanguage: 'fr',
    licenseName: 'Etalab Open Licence 2.0',
    licenseUrl: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence/',
    attributionText:
      'ANSES: Table de composition nutritionnelle des aliments Ciqual. Licensed under Etalab Open Licence 2.0. Adapted for SparkyFitness: fibre is added to available carbohydrate.',
  },
  // OpenNutrition open food and nutrition dataset, imported from ZIP/TSV (#3788).
  opennutrition: {
    id: 'opennutrition',
    displayName: 'OpenNutrition',
    shortName: 'OpenNutrition',
    credentials: 'none',
    isPublic: true,
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: true,
    portalUrl: 'https://www.opennutrition.app',
    supportedLanguages: ['en'],
    defaultLanguage: 'en',
    licenseName: 'ODbL v1.0 / DbCL v1.0',
    licenseUrl: 'https://opendatacommons.org/licenses/odbl/1.0/',
    attributionText:
      'OpenNutrition (https://www.opennutrition.app), licensed under the Open Database License (ODbL v1.0) and Database Contents License (DbCL v1.0).',
  },
  cooktool: {
    id: 'cooktool',
    displayName: 'CookTool',
    shortName: 'CookTool',
    isPublic: false,
    credentials: 'api_key',
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: false,
    apiKeyUrl: 'https://api.cooktool.org/',
    portalUrl: 'https://api.cooktool.org/docs/reference',
  },
  nutrientgraph: {
    id: 'nutrientgraph',
    displayName: 'NutrientGraph',
    shortName: 'NutrientGraph',
    isPublic: false,
    credentials: 'api_key',
    needsDetailFetch: true,
    supportsBarcode: true,
    supportsBulkImport: false,
    supportedLanguages: ['en', 'fr', 'de', 'it', 'es'],
    defaultLanguage: 'en',
    apiKeyUrl: 'https://nutrientgraph.com/pricing/',
    termsUrl: 'https://nutrientgraph.com/legal/terms/',
    portalUrl: 'https://nutrientgraph.com/docs/',
  },
  'food-info': {
    id: 'food-info',
    displayName: 'Food Info',
    shortName: 'Food Info',
    isPublic: false,
    credentials: 'api_key',
    needsDetailFetch: true,
    supportsBarcode: false,
    supportsBulkImport: false,
    apiKeyUrl: 'https://food-info.org/developer',
    termsUrl: 'https://food-info.org/terms',
    portalUrl: 'https://food-info.org/developer',
    nutritionCredit: {
      text: 'Nutrition data by Food Info', // i18n-ignore
      url: 'https://food-info.org/?utm_source=api-credit',
    },
  },
  // Instance-wide HTTP/JSON source configured by an admin (#2455). Credentials
  // live in the admin config, not on each user's provider row.
  custom: {
    id: 'custom',
    displayName: 'Custom Food Source',
    shortName: 'Custom',
    isPublic: false,
    credentials: 'custom',
    needsDetailFetch: false,
    supportsBarcode: false,
    supportsBulkImport: false,
  },
};

export function isPublicFoodProvider(
  providerType: string | null | undefined
): boolean {
  if (!providerType) return false;
  const meta = FOOD_PROVIDER_REGISTRY[providerType as FoodProviderType];
  return meta?.isPublic ?? false;
}

export function foodProviderNeedsDetailFetch(
  providerType: string | null | undefined
): boolean {
  if (!providerType) return false;
  const meta = FOOD_PROVIDER_REGISTRY[providerType as FoodProviderType];
  return meta?.needsDetailFetch ?? false;
}

export function getFoodProviderMetadata(
  providerType: string | null | undefined
): FoodProviderMetadata | undefined {
  if (!providerType) return undefined;
  return FOOD_PROVIDER_REGISTRY[providerType as FoodProviderType];
}
