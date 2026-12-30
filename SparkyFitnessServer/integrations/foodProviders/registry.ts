import type { FoodProviderType } from '@workspace/shared';
import type { FoodProviderAdapter } from './types.js';
import {
  legacyOpenFoodFactsAdapter,
  legacyUsdaAdapter,
  legacyFatSecretAdapter,
  legacyMealieAdapter,
  legacyTandoorAdapter,
  legacyNorishAdapter,
  legacyYazioAdapter,
  legacySwissFoodAdapter,
  legacyCanadianNutrientFileAdapter,
  legacyLivsmedelsverketAdapter,
} from './legacyAdapters.js';
import { cooktoolAdapter } from '../cooktool/cooktoolService.js';
import { nutrientGraphAdapter } from '../nutrientgraph/nutrientGraphService.js';
import { foodInfoAdapter } from '../foodinfo/foodInfoService.js';
import { customFoodSourceAdapter } from './customFoodSourceAdapter.js';
import { createCatalogAdapter } from './catalogAdapter.js';

export const FOOD_PROVIDER_ADAPTERS: Record<
  FoodProviderType,
  FoodProviderAdapter
> = {
  openfoodfacts: legacyOpenFoodFactsAdapter,
  usda: legacyUsdaAdapter,
  fatsecret: legacyFatSecretAdapter,
  mealie: legacyMealieAdapter,
  tandoor: legacyTandoorAdapter,
  yazio: legacyYazioAdapter,
  norish: legacyNorishAdapter,
  swissfood: legacySwissFoodAdapter,
  'canadian-nutrient-file': legacyCanadianNutrientFileAdapter,
  livsmedelsverket: legacyLivsmedelsverketAdapter,
  bls: createCatalogAdapter('bls', { carbsExcludeFiber: true }),
  fineli: createCatalogAdapter('fineli', { carbsExcludeFiber: true }),
  matvaretabellen: createCatalogAdapter('matvaretabellen', {
    carbsExcludeFiber: true,
  }),
  cofid: createCatalogAdapter('cofid', { carbsExcludeFiber: true }),
  frida: createCatalogAdapter('frida', { carbsExcludeFiber: true }),
  ausnut: createCatalogAdapter('ausnut', { carbsExcludeFiber: true }),
  ciqual: createCatalogAdapter('ciqual', { carbsExcludeFiber: true }),
  opennutrition: createCatalogAdapter('opennutrition'),
  cooktool: cooktoolAdapter,
  nutrientgraph: nutrientGraphAdapter,
  'food-info': foodInfoAdapter,
  custom: customFoodSourceAdapter,
};

export function getFoodProviderAdapter(
  providerType: string | null | undefined
): FoodProviderAdapter | undefined {
  if (!providerType) return undefined;
  return FOOD_PROVIDER_ADAPTERS[providerType as FoodProviderType];
}
