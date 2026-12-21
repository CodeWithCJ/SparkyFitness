// Shared provider-source resolution and fetch used by both the single-food
// refresh-from-source preview route and the background bulk sync worker.

import { isPublicFoodProvider } from '@workspace/shared';
import { log } from '../config/logging.js';
import externalProviderService from './externalProviderService.js';
import {
  fetchProviderFoodDetails,
  enrichWithCustomNutrients,
} from './foodProviderDetailService.js';
import type { FoodWithProviderNutrients } from '../utils/foodUtils.js';

export interface FoodSourceRef {
  provider_type?: string | null;
  provider_external_id?: string | null;
}

export type ResolvedFoodProviderSource =
  | {
      ok: true;
      providerType: string;
      externalId: string;
      providerId?: string;
    }
  | {
      ok: false;
      reason: 'no_source' | 'no_active_provider';
    };

/**
 * Resolves the caller's active provider row for a food's stored source type.
 * Public providers (Open Food Facts) need no configured provider row; every
 * other provider type requires one.
 */
export async function resolveFoodProviderSource(params: {
  credentialUserId: string;
  dataUserId: string;
  food: FoodSourceRef;
}): Promise<ResolvedFoodProviderSource> {
  const { credentialUserId, dataUserId, food } = params;
  if (!food.provider_type || !food.provider_external_id) {
    return { ok: false, reason: 'no_source' };
  }
  const providers =
    await externalProviderService.getExternalDataProvidersForUser(
      credentialUserId,
      dataUserId
    );
  const activeProviders = providers.filter(
    (provider) =>
      provider.provider_type === food.provider_type && provider.is_active
  );
  if (activeProviders.length > 1) {
    log(
      'warn',
      `Multiple active ${food.provider_type} providers for user ${credentialUserId}; using the first match.`,
      activeProviders.map((provider) => ({
        id: provider.id,
        provider_name: provider.provider_name,
      }))
    );
  }
  const providerId =
    typeof activeProviders[0]?.id === 'string'
      ? activeProviders[0].id
      : undefined;
  if (!isPublicFoodProvider(food.provider_type) && !providerId) {
    return { ok: false, reason: 'no_active_provider' };
  }
  return {
    ok: true,
    providerType: food.provider_type,
    externalId: food.provider_external_id,
    providerId,
  };
}

/**
 * Fetches the food from its provider and attaches matched custom nutrients.
 * Returns null when the provider has no such food anymore.
 */
export async function fetchRefreshedProviderFood(params: {
  credentialUserId: string;
  dataUserId: string;
  providerType: string;
  externalId: string;
  providerId?: string;
  language: string;
  signal?: AbortSignal;
}): Promise<FoodWithProviderNutrients | null> {
  const refreshed = await fetchProviderFoodDetails({
    credentialUserId: params.credentialUserId,
    dataUserId: params.dataUserId,
    providerType: params.providerType,
    externalId: params.externalId,
    providerId: params.providerId,
    language: params.language,
    signal: params.signal,
  });
  if (!refreshed) return null;
  const food = refreshed as FoodWithProviderNutrients;
  await enrichWithCustomNutrients(params.dataUserId, [food]);
  return food;
}

export default { resolveFoodProviderSource, fetchRefreshedProviderFood };
