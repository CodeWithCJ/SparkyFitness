import type { FoodProviderAdapter } from './types.js';
import type { ProviderSearchResult } from '../../services/externalFoodSearchService.js';
import customFoodSourceService, {
  CustomFoodSourceError,
} from '../../services/customFoodSourceService.js';
import { createUserRateLimiter } from '../../utils/userRateLimiter.js';

export const customSearchRateLimiter = createUserRateLimiter(60, 60_000);

async function searchCustom(
  ctx: Parameters<FoodProviderAdapter['search']>[0],
  query: string,
  page: number = 1,
  pageSize: number = 20
): Promise<ProviderSearchResult> {
  if (!query || !query.trim()) {
    return {
      foods: [],
      pagination: { page, pageSize, totalCount: 0, hasMore: false },
    };
  }

  const retryAfter = customSearchRateLimiter.hit(ctx.credentialUserId);
  if (retryAfter > 0) {
    throw new CustomFoodSourceError(
      'Too many custom food source searches. Please try again shortly.',
      429
    );
  }

  const config = await customFoodSourceService.getFullConfig();
  if (!config) {
    throw new CustomFoodSourceError(
      'Custom food source is not configured.',
      400
    );
  }

  const result = await customFoodSourceService.searchCustomFoodSource(
    config,
    query.trim(),
    { signal: ctx.signal }
  );
  const start = (page - 1) * pageSize;
  const foods = result.foods.slice(start, start + pageSize);
  return {
    foods,
    pagination: {
      page,
      pageSize,
      totalCount: result.foods.length,
      hasMore: start + foods.length < result.foods.length,
    },
  };
}

export const customFoodSourceAdapter: FoodProviderAdapter = {
  search: searchCustom,
  // Search results already carry full nutrition; the custom source has no
  // separate detail endpoint.
  getDetails: async () => null,
};
