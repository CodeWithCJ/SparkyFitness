import type { ServerConfig } from '../storage';
import { apiFetch } from './apiClient';
import { postPayloadWithImages } from './imageUploadClient';
import {
  foodPhotoLookupResponseSchema,
  foodSourceRefreshResultSchema,
  type FoodHealthScore,
  type FoodPhotoLookupResponse,
  type FoodSourceRefreshResult,
  type NutriScoreCategory,
} from '@workspace/shared';
import type { ImageUploadArgs } from '../../utils/pickerImages';
import { putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import {
  foodSearchName,
  readSavedFood,
  readSavedFoodsPage,
  readSavedFoodUsage,
  readSavedVariants,
} from '../../offline/foodLibrary';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import {
  FoodItem,
  FoodsResponse,
  FoodSearchResponse,
  FoodVariantDetail,
  PaginatedFoodsResponse,
} from '../../types/foods';

const requestFood = (foodId: string, signal?: AbortSignal): Promise<FoodItem> =>
  apiFetch<FoodItem>({
    endpoint: `/api/foods/${encodeURIComponent(foodId)}`,
    serviceName: 'Foods API',
    operation: 'fetch food',
    ...(signal ? { signal } : {}),
  });

// Covers the body read too, so a stalled answer cannot hold a saved form open.
const HEALTH_SCORE_READ_TIMEOUT_MS = 10_000;

/** Fetches one saved food by id. */
export const fetchFood = async (foodId: string): Promise<FoodItem> =>
  withOfflineFallback<FoodItem>({
    fetch: () => requestFood(foodId),
    store: (db, serverConfigId, food) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.food, [
        { key: food.id, name: foodSearchName(food), payload: food },
      ]),
    read: (db, serverConfigId) => readSavedFood(db, serverConfigId, foodId),
  });

/**
 * The food's health score as the server now holds it. Only the server knows
 * whether a save kept, dropped or restored the Open Food Facts grade.
 * Undefined when the food cannot be read or an older server sends no score.
 * Never the phone's saved copy: that is the food from before the save.
 */
export const fetchFoodHealthScore = async (
  foodId: string
): Promise<FoodHealthScore | undefined> => {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    HEALTH_SCORE_READ_TIMEOUT_MS
  );
  try {
    return (await requestFood(foodId, controller.signal)).health_score;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Fetches the list of recent and top foods.
 */
export const fetchFoods = async (): Promise<FoodsResponse> => {
  return withOfflineFallback<FoodsResponse>({
    fetch: () =>
      apiFetch<FoodsResponse>({
        endpoint: '/api/foods',
        serviceName: 'Foods API',
        operation: 'fetch foods',
      }),
    store: (db, serverConfigId, usage) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.foodRecents, [
        { key: SINGLE_DOCUMENT_KEY, payload: usage },
      ]),
    read: (db, serverConfigId) => readSavedFoodUsage(db, serverConfigId),
  });
};

export interface FetchFoodsPageOptions {
  searchTerm?: string;
  page?: number;
  itemsPerPage?: number;
  sortBy?: string;
}

export const fetchFoodsPage = async ({
  searchTerm = '',
  page = 1,
  itemsPerPage = 20,
  sortBy = 'name:asc',
}: FetchFoodsPageOptions = {}): Promise<PaginatedFoodsResponse> => {
  const params = new URLSearchParams({
    searchTerm,
    currentPage: String(page),
    itemsPerPage: String(itemsPerPage),
    sortBy,
  });

  const response = await withOfflineFallback<FoodSearchResponse>({
    fetch: () =>
      apiFetch<FoodSearchResponse>({
        endpoint: `/api/foods/foods-paginated?${params.toString()}`,
        serviceName: 'Foods API',
        operation: 'fetch foods page',
      }),
    // Only the plain by-name list is answered from the phone: another sort
    // would come back in the wrong order, and the phone keeps no filters.
    read: async (db, serverConfigId) =>
      sortBy === 'name:asc'
        ? readSavedFoodsPage(db, serverConfigId, searchTerm, page, itemsPerPage)
        : null,
  });

  return {
    foods: response.foods,
    pagination: {
      page,
      pageSize: itemsPerPage,
      totalCount: response.totalCount,
      hasMore: page * itemsPerPage < response.totalCount,
    },
  };
};

/**
 * Searches foods by name with server-side pagination.
 */
export const searchFoods = async (
  searchTerm: string
): Promise<FoodSearchResponse> => {
  const response = await fetchFoodsPage({
    searchTerm,
    page: 1,
    itemsPerPage: 20,
    sortBy: 'name:asc',
  });
  return {
    foods: response.foods,
    totalCount: response.pagination.totalCount,
  };
};

/**
 * Fetches all variants for a given food item.
 */
export const fetchFoodVariants = async (
  foodId: string
): Promise<FoodVariantDetail[]> => {
  return withOfflineFallback<FoodVariantDetail[]>({
    fetch: () =>
      apiFetch<FoodVariantDetail[]>({
        endpoint: `/api/foods/food-variants?food_id=${foodId}`,
        serviceName: 'Foods API',
        operation: 'fetch food variants',
      }),
    store: (db, serverConfigId, variants) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.foodVariants, [
        { key: foodId, payload: variants },
      ]),
    read: (db, serverConfigId) => readSavedVariants(db, serverConfigId, foodId),
  });
};

export interface CreateFoodVariantPayload {
  food_id: string;
  serving_size: number;
  serving_unit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  dietary_fiber?: number;
  saturated_fat?: number;
  polyunsaturated_fat?: number;
  monounsaturated_fat?: number;
  sodium?: number;
  sugars?: number;
  trans_fat?: number;
  potassium?: number;
  calcium?: number;
  iron?: number;
  cholesterol?: number;
  vitamin_a?: number;
  vitamin_c?: number;
  caffeine_mg?: number;
  water_ml?: number;
  alcohol_g?: number;
  added_sugars?: number | null;
  abv_percent?: number;
  glycemic_index?: string;
  custom_nutrients?: Record<string, string | number>;
  // AI-Assisted Unit Conversions provenance — optional; server defaults
  // source to 'manual' and AI fields to null when omitted.
  source?: 'manual' | 'ai_estimate' | 'imported';
  ai_confidence?: 'high' | 'medium' | 'low' | null;
}

/**
 * Creates a new food variant for an existing food.
 */
export const createFoodVariant = async (
  payload: CreateFoodVariantPayload
): Promise<FoodVariantDetail> => {
  return apiFetch<FoodVariantDetail>({
    endpoint: '/api/foods/food-variants',
    serviceName: 'Foods API',
    operation: 'create food variant',
    method: 'POST',
    body: payload,
  });
};

export interface SaveFoodPayload {
  name: string;
  brand: string | null;
  notes?: string | null;
  serving_size: number;
  serving_unit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  dietary_fiber?: number;
  saturated_fat?: number;
  sodium?: number;
  sugars?: number;
  trans_fat?: number;
  potassium?: number;
  calcium?: number;
  iron?: number;
  cholesterol?: number;
  vitamin_a?: number;
  vitamin_c?: number;
  caffeine_mg?: number;
  water_ml?: number;
  alcohol_g?: number;
  added_sugars?: number | null;
  is_custom?: boolean;
  is_quick_food?: boolean;
  /** Shared with everyone (#2435). Omitted, the server keeps the food private. */
  shared_with_public?: boolean;
  is_default?: boolean;
  barcode?: string | null;
  provider_type?: string | null;
  provider_external_id?: string | null;
  provider_verified?: boolean;
  nutri_score_category?: NutriScoreCategory | null;
  custom_nutrients?: Record<string, string | number>;
  // Provider photo carried through import. The server's resolveImageInput
  // prefers `images`, then `image_source_url`, then `image_url`, and localizes
  // remote URLs into /uploads after COMMIT. Omitting these is why a provider
  // food silently saves without its picture.
  images?: string[];
  image_url?: string | null;
  image_source_url?: string | null;
  /** Replay key from the offline queue; a repeat returns the food it made. */
  client_id?: string;
}

/**
 * Saves a food item to the database.
 *
 * `images` carries the ordered image list (`__new__<n>` placeholders for
 * uploads); `newImageUris` are the local files those placeholders refer to.
 * With no files the request stays plain JSON, matching web.
 */
export const saveFood = async (
  food: SaveFoodPayload,
  images?: ImageUploadArgs,
  /** Send to this server, not whichever is active when the request goes out (plain foods only). */
  serverConfig?: ServerConfig
): Promise<FoodItem> => {
  const sendJson = (payload: Record<string, unknown>) =>
    apiFetch<FoodItem>({
      endpoint: '/api/foods',
      serviceName: 'Foods API',
      operation: 'save food',
      method: 'POST',
      body: payload,
      serverConfig,
    });

  if (!images) {
    return sendJson(food as unknown as Record<string, unknown>);
  }

  return postPayloadWithImages<FoodItem>({
    endpoint: '/api/foods',
    serviceName: 'Foods API',
    operation: 'save food',
    method: 'POST',
    payload: food as unknown as Record<string, unknown>,
    wrapperField: 'foodData',
    order: images.order,
    newUris: images.newUris,
    sendJson,
  });
};

export interface UpdateFoodVariantPayload {
  food_id: string;
  serving_size: number;
  serving_unit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  dietary_fiber?: number;
  saturated_fat?: number;
  polyunsaturated_fat?: number;
  monounsaturated_fat?: number;
  sodium?: number;
  sugars?: number;
  trans_fat?: number;
  potassium?: number;
  calcium?: number;
  iron?: number;
  cholesterol?: number;
  vitamin_a?: number;
  vitamin_c?: number;
  caffeine_mg?: number;
  water_ml?: number;
  alcohol_g?: number;
  added_sugars?: number | null;
  abv_percent?: number;
  glycemic_index?: string;
  /**
   * Omit the key to keep the stored custom nutrients. Send `null` to clear
   * them. Send an object to sanitise and store it.
   */
  custom_nutrients?: Record<string, string | number> | null;
  is_default?: boolean;
  source?: 'manual' | 'ai_estimate' | 'imported';
  ai_confidence?: 'high' | 'medium' | 'low' | null;
}

/**
 * Updates a food variant's nutrition values.
 */
export const updateFoodVariant = async (
  variantId: string,
  payload: UpdateFoodVariantPayload
): Promise<FoodVariantDetail> => {
  return apiFetch<FoodVariantDetail>({
    endpoint: `/api/foods/food-variants/${variantId}`,
    serviceName: 'Foods API',
    operation: 'update food variant',
    method: 'PUT',
    body: payload,
  });
};

/**
 * Marks a food variant as the default serving size for its food.
 */
export const setDefaultFoodVariant = async (
  foodId: string,
  variantId: string
): Promise<FoodVariantDetail> => {
  return apiFetch<FoodVariantDetail>({
    endpoint: `/api/foods/food-variants/${variantId}`,
    serviceName: 'Foods API',
    operation: 'set default food variant',
    method: 'PUT',
    body: {
      food_id: foodId,
      is_default: true,
    },
  });
};

export interface DeleteFoodVariantResponse {
  message?: string;
}

/**
 * Deletes a food variant by ID.
 */
export const deleteFoodVariant = async (
  variantId: string
): Promise<DeleteFoodVariantResponse> => {
  return apiFetch<DeleteFoodVariantResponse>({
    endpoint: `/api/foods/food-variants/${variantId}`,
    serviceName: 'Foods API',
    operation: 'delete food variant',
    method: 'DELETE',
  });
};

// Callers MUST build this payload literally (e.g. `{ barcode: value }` or
// `{ barcode: null }`) — never spread a wider form object, because including
// `barcode` with a stale/undefined value would unintentionally clear or
// overwrite the stored barcode column. The server treats key presence (not
// value truthiness) as the signal to update barcode.
export interface UpdateFoodPayload {
  name?: string;
  brand?: string;
  barcode?: string | null;
  is_quick_food?: boolean;
  shared_with_public?: boolean;
  /**
   * Key presence is the update signal (see the note above): omit it to leave
   * the stored note alone, send null to clear it.
   */
  notes?: string | null;
  /** Same key-presence signal: omit to keep it, null to score as general. */
  nutri_score_category?: NutriScoreCategory | null;
  /**
   * The food's photos as stored paths or addresses; omit to keep them. A
   * remote address is copied into the server's own storage after saving.
   */
  images?: string[];
}

/**
 * A food the server matched (same barcode, same account) instead of creating keeps its own
 * sharing, so the share choice a person made on the form would be lost. Applies that explicit
 * choice to the food; a food that already has it, or one whose sharing is not known (waiting
 * on the phone, or a server that does not send it), is returned as it is (#2435).
 */
export const applyExplicitSharing = async (
  saved: FoodItem,
  shared: boolean | undefined
): Promise<FoodItem> => {
  if (
    shared === undefined ||
    typeof saved.shared_with_public !== 'boolean' ||
    saved.shared_with_public === shared
  ) {
    return saved;
  }
  const updated = await updateFood(saved.id, { shared_with_public: shared });
  return { ...saved, ...updated, default_variant: saved.default_variant };
};

export interface DeleteFoodResponse {
  message: string;
  status?: 'hidden' | 'deleted' | 'deleted_with_history';
}

/**
 * What a delete should do to everything pointing at the food.
 *
 * - `hide` stops it appearing in search and changes nothing else.
 * - `delete` removes it from the library and from meals/meal plans, keeping
 *   diary history (entries carry their own snapshot).
 * - `delete_with_history` also removes this user's own diary entries.
 *
 * Another user's diary is never affected; if anyone else still references the
 * food the server hides it instead and reports `status: 'hidden'`.
 */
export type FoodDeleteMode = 'hide' | 'delete' | 'delete_with_history';

export interface FoodDeletionImpact {
  foodEntriesCount: number;
  mealFoodsCount: number;
  mealPlansCount: number;
  mealPlanTemplateAssignmentsCount: number;
  totalReferences: number;
  otherUserReferences: number;
}

export const getFoodDeletionImpact = async (
  foodId: string
): Promise<FoodDeletionImpact> => {
  const raw = await apiFetch<Partial<FoodDeletionImpact>>({
    endpoint: `/api/foods/${foodId}/deletion-impact`,
    serviceName: 'Foods API',
    operation: 'get food deletion impact',
  });
  return {
    foodEntriesCount: raw.foodEntriesCount ?? 0,
    mealFoodsCount: raw.mealFoodsCount ?? 0,
    mealPlansCount: raw.mealPlansCount ?? 0,
    mealPlanTemplateAssignmentsCount: raw.mealPlanTemplateAssignmentsCount ?? 0,
    totalReferences: raw.totalReferences ?? 0,
    otherUserReferences: raw.otherUserReferences ?? 0,
  };
};

/**
 * Updates a food item's metadata (name, brand, images).
 */
export const updateFood = async (
  foodId: string,
  payload: UpdateFoodPayload,
  images?: ImageUploadArgs
): Promise<FoodItem> => {
  const sendJson = (body: Record<string, unknown>) =>
    apiFetch<FoodItem>({
      endpoint: `/api/foods/${foodId}`,
      serviceName: 'Foods API',
      operation: 'update food',
      method: 'PUT',
      body,
    });

  if (!images) {
    return sendJson(payload as unknown as Record<string, unknown>);
  }

  return postPayloadWithImages<FoodItem>({
    endpoint: `/api/foods/${foodId}`,
    serviceName: 'Foods API',
    operation: 'update food',
    method: 'PUT',
    payload: payload as unknown as Record<string, unknown>,
    wrapperField: 'foodData',
    order: images.order,
    newUris: images.newUris,
    sendJson,
  });
};

/**
 * Rewrites the stored nutrition snapshot on every past diary entry for this
 * food, so already-logged servings reflect the food's current values.
 *
 * Opt-in only. Diary entries hold a snapshot taken at log time, and editing a
 * food deliberately leaves them alone — a past meal is a record of what was
 * eaten, not a live reference. Web asks before calling this; mobile now does
 * too. Omitting `variantId` updates entries across all of the food's variants,
 * matching web.
 */
export const updateFoodEntriesSnapshot = async (
  foodId: string,
  variantId?: string,
  /**
   * `true` forces the food's current photos onto every matching entry,
   * replacing photos the user set on individual diary entries. `false`
   * rewrites nutrition only and leaves every entry's photo untouched.
   */
  syncImages: boolean = true
): Promise<void> => {
  return apiFetch<void>({
    endpoint: '/api/foods/update-snapshot',
    serviceName: 'Foods API',
    operation: 'sync past entries',
    method: 'POST',
    body: variantId
      ? { foodId, variantId, syncImages }
      : { foodId, syncImages },
  });
};

/**
 * Deletes a food item by ID.
 */
export const deleteFood = async (
  foodId: string,
  mode: FoodDeleteMode = 'delete'
): Promise<DeleteFoodResponse> => {
  return apiFetch<DeleteFoodResponse>({
    endpoint: `/api/foods/${foodId}?mode=${mode}`,
    serviceName: 'Foods API',
    operation: 'delete food',
    method: 'DELETE',
  });
};

/**
 * Looks up a picture on Open Food Facts for one of the person's own foods
 * that has none (#3287). Nothing is saved; set it with `updateFood`.
 */
export const findOpenFoodFactsPhoto = async (
  foodId: string
): Promise<FoodPhotoLookupResponse> => {
  const response = await apiFetch<unknown>({
    endpoint: `/api/foods/${foodId}/open-food-facts-photo`,
    serviceName: 'Foods API',
    operation: 'find Open Food Facts photo',
    method: 'GET',
  });
  return foodPhotoLookupResponseSchema.parse(response);
};

/**
 * Syncs one food from the source it was imported from, on the server and right
 * away (the same rules as the web's bulk sync), and reports what changed.
 */
export const syncFoodFromSource = async (
  foodId: string,
  updateDiaryEntries: boolean
): Promise<FoodSourceRefreshResult> => {
  const response = await apiFetch<unknown>({
    endpoint: `/api/foods/${encodeURIComponent(foodId)}/refresh-from-source`,
    serviceName: 'Foods API',
    operation: 'sync food from source',
    method: 'POST',
    body: { update_diary_entries: updateDiaryEntries },
  });
  return foodSourceRefreshResultSchema.parse(response);
};
