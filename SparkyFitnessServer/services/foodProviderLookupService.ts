import { log } from '../config/logging.js';
import preferenceService from './preferenceService.js';
import externalProviderRepository from '../models/externalProviderRepository.js';
import {
  searchProviderFoods,
  type ProviderType,
} from './externalFoodSearchService.js';
import { VALID_PROVIDER_TYPES } from '../constants/foodProviders.js';
import {
  rankProviderMatches,
  type ProviderFoodItem,
  type ProviderFoodVariant,
} from '../utils/foodRanking.js';

/**
 * The external half of the food-lookup cascade: the user's configured food
 * providers in their preferred order, then free OpenFoodFacts.
 *
 * Extracted so the chatbot and the food-photo matcher share one implementation.
 * `prompts/chatbot-full-food.md` makes it policy that verified provider data
 * beats an AI guess, and the photo flow was inverting that — inventing
 * nutrition for ingredients that OpenFoodFacts already knows.
 *
 * The internal-database step is deliberately NOT here. The chatbot searches one
 * name at a time, while the photo matcher resolves every detected ingredient in
 * a single batched query (`findFoodMatchCandidates`); forcing those into one
 * shape would make the batched path worse. Both call this only once their own
 * internal lookup has come up empty.
 */

// Exercise/health providers are excluded; food only.
const FOOD_PROVIDER_TYPES = [...VALID_PROVIDER_TYPES];

export interface ProviderLookupTarget {
  id?: string;
  provider_type: string;
  provider_name: string;
}

/**
 * Providers to try, in order: the user's active food providers (their chosen
 * default first), with OpenFoodFacts appended as the free fallback.
 *
 * Resolved once per request rather than per ingredient — a photo with six
 * ingredients would otherwise re-read preferences six times.
 */
export async function resolveFoodProviderOrder(
  userId: string,
  providerType?: string
): Promise<ProviderLookupTarget[]> {
  if (providerType) {
    if (providerType === 'openfoodfacts') {
      return [
        { provider_type: 'openfoodfacts', provider_name: 'OpenFoodFacts' },
      ];
    }
    const rows = await externalProviderRepository.getActiveProvidersByTypes(
      userId,
      [providerType]
    );
    if (rows.length > 0) return [rows[0]];
    // Explicitly requested but unconfigured: the per-provider search below
    // fails (no credentials) and the caller falls through to its own fallback.
    return [{ provider_type: providerType, provider_name: providerType }];
  }

  // Honour the user's chosen default food provider. Without this the order
  // comes from sort_order, which is NULL for most installs and falls back to
  // created_at DESC — so the most recently added provider silently won every
  // lookup and the setting picked in the UI did nothing.
  const defaultProviderId = (
    await preferenceService.getUserPreferences(userId, userId)
  )?.default_food_data_provider_id;
  const active: ProviderLookupTarget[] =
    await externalProviderRepository.getActiveProvidersByTypes(
      userId,
      FOOD_PROVIDER_TYPES
    );
  // An instance-wide custom source is opt-in for automatic lookups (chatbot,
  // photo matching, recipe suggestions): only include it when the user chose
  // it as their default food provider. Explicit searches still accept it.
  const targets = active.filter(
    (provider) =>
      provider.provider_type !== 'custom' || provider.id === defaultProviderId
  );
  if (!targets.some((p) => p.provider_type === 'openfoodfacts')) {
    targets.push({
      provider_type: 'openfoodfacts',
      provider_name: 'OpenFoodFacts',
    });
  }
  if (defaultProviderId) {
    const defaultIndex = targets.findIndex((p) => p.id === defaultProviderId);
    if (defaultIndex > 0) {
      const [preferred] = targets.splice(defaultIndex, 1);
      targets.unshift(preferred);
    }
  }
  return targets;
}

export type { ProviderFoodVariant, ProviderFoodItem };
export { rankProviderMatches };

/**
 * Sub-gram units a provider sometimes reports as the serving. Quoting a food
 * "per 1 mg" is useless and scales absurdly, so these are kept out of the
 * plausible pool. Exported because the chat tool filters on the same set.
 */
export const IMPLAUSIBLE_SERVING_UNITS = new Set(['mg', 'mcg', 'µg', 'ug']);

/**
 * Picks the variant to quote for a provider food: a sane serving unit and a
 * positive size, keeping the provider's own default only as a tiebreak within
 * that set. Shared with the chatbot so both quote the same serving.
 */
export function pickBestVariant(
  food: ProviderFoodItem | null | undefined
): ProviderFoodVariant | null {
  if (!food) return null;
  const variants: ProviderFoodVariant[] = (
    food.variants?.length ? food.variants : [food.default_variant]
  ).filter((v): v is ProviderFoodVariant => Boolean(v));
  if (variants.length === 0) return food.default_variant ?? null;
  const isPlausible = (v: ProviderFoodVariant) =>
    Number(v.serving_size) > 0 &&
    !IMPLAUSIBLE_SERVING_UNITS.has(String(v.serving_unit || '').toLowerCase());
  const pool = variants.filter(isPlausible);
  const chosen = pool.length > 0 ? pool : variants;
  return chosen.find((v) => v.is_default) ?? chosen[0];
}

export interface ProviderLookupResult {
  source: string;
  provider_id?: string;
  food: ProviderFoodItem | null;
  alternatives?: ProviderFoodItem[];
  failed_providers?: string[];
}

/**
 * The name inside a quoted search, when the chatbot added the quotes. The
 * sparky_manage_food tool text has it quote a USDA name that holds search
 * syntax (`"... 1/8\" fat ..."`), and the provider gets that quoted form, but
 * ranking compares result names with the query, so it must read the name
 * itself. A quoted name with no search syntax is a phrase someone chose, and
 * anything that is not one whole quoted phrase is not a quoted name; both are
 * returned as is.
 */
function unquotedName(foodName: string): string {
  const phrase = /^\s*"((?:[^"\\]|\\.)*)"\s*$/.exec(foodName);
  if (!phrase) return foodName;
  const name = phrase[1].replace(/\\"/g, '"');
  // The same test as the tool text: these names are sent unquoted.
  const plain =
    /^[\p{L}\p{N} ,.'%]*$/u.test(name) && !/\b(?:AND|OR|NOT)\b/.test(name);
  return plain ? foodName : name;
}

/**
 * Searches the given providers in order and returns the first hit, ranked.
 * A provider that throws is logged and skipped — one misconfigured or
 * rate-limited provider must never fail the whole lookup.
 */
export async function lookupFoodFromProviders(
  userId: string,
  foodName: string,
  targets: ProviderLookupTarget[],
  externalId?: string
): Promise<ProviderLookupResult> {
  const failedProviders: string[] = [];
  for (const provider of targets) {
    try {
      log(
        'debug',
        `[foodProviderLookup] querying ${provider.provider_name} (${provider.provider_type}) for "${foodName}"`
      );
      const result = await searchProviderFoods(
        userId,
        provider.provider_type as ProviderType,
        foodName,
        { providerId: provider.id }
      );
      const foods = (result.foods as ProviderFoodItem[]).filter(
        (food) =>
          !externalId || String(food.provider_external_id) === externalId
      );
      if (foods.length > 0) {
        const ranked = rankProviderMatches(foods, unquotedName(foodName));
        return {
          source: provider.provider_type,
          provider_id: provider.id,
          food: ranked[0],
          alternatives: ranked.slice(1),
        };
      }
    } catch (error) {
      failedProviders.push(provider.provider_type);
      log(
        'warn',
        `[foodProviderLookup] provider ${provider.provider_name} failed:`,
        error
      );
    }
  }
  return {
    source: failedProviders.length ? 'unavailable' : 'not_found',
    food: null,
    failed_providers: failedProviders,
  };
}

export default {
  resolveFoodProviderOrder,
  pickBestVariant,
  rankProviderMatches,
  lookupFoodFromProviders,
};
