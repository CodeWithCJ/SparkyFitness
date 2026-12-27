import type {
  RecipeImportPreviewRequest,
  RecipeImportPreview,
  RecipeImportSuggestionRequest,
  RecipeImportSuggestionResponse,
  RecipeImportSaveRequest,
  RecipeImportSaveResponse,
  RecipeImportSource,
  RecipeImportSyncResponse,
  RecipeImportSyncPreview,
  RecipeSourceRequest,
  ImportedRecipe,
  RecipeSourceErrorCode,
} from '@workspace/shared';
import {
  recipeImportSavedMappingsResponseSchema,
  recipeImportForgetMappingResponseSchema,
  recipeImportBrowseFromFoodSearch,
  isRecipeSourceErrorCode,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { ApiError, getApiErrorMessage } from './errors';
import type { FoodItem } from '../../types/foods';
import type { ServerConfig } from '../storage';
import { searchNormalizedExternalFoods } from './externalFoodSearchApi';
import { AI_TIMEOUT_MS } from '../../utils/concurrency';

const root = '/api/v2/recipe-imports';
async function request<T>(
  endpoint: string,
  body?: unknown,
  serverConfig?: ServerConfig,
  method?: 'DELETE',
  timeoutMs?: number
): Promise<T> {
  try {
    return await apiFetch<T>({
      endpoint: root + endpoint,
      serviceName: 'Recipe Imports API',
      operation: 'access recipe import',
      ...(serverConfig ? { serverConfig } : {}),
      ...(body === undefined ? {} : { method: 'POST', body }),
      ...(method ? { method } : {}),
      ...(timeoutMs ? { timeoutMs } : {}),
    });
  } catch (error) {
    const message = getApiErrorMessage(error);
    if (message && error instanceof ApiError)
      throw new ApiError(message, error.statusCode, error.body);
    throw error;
  }
}
export const listRecipeMappings = async (
  providerId: string,
  page = 1,
  serverConfig?: ServerConfig
) =>
  recipeImportSavedMappingsResponseSchema.parse(
    await request(
      `/${encodeURIComponent(providerId)}/mappings?${new URLSearchParams({ page: String(page) })}`,
      undefined,
      serverConfig
    )
  );
export const forgetRecipeMapping = async (
  providerId: string,
  mappingId: string,
  serverConfig?: ServerConfig
) =>
  recipeImportForgetMappingResponseSchema.parse(
    await request(
      `/${encodeURIComponent(providerId)}/mappings/${encodeURIComponent(mappingId)}`,
      undefined,
      serverConfig,
      'DELETE'
    )
  );
export const browseRecipes = async (
  providerId: string,
  search: string,
  page: number,
  providerType = 'mealie'
) =>
  recipeImportBrowseFromFoodSearch(
    await searchNormalizedExternalFoods(providerType, search, page, providerId),
    providerType
  );
export const previewRecipe = (payload: RecipeImportPreviewRequest) =>
  request<RecipeImportPreview>('/preview', payload);
export const suggestRecipe = (payload: RecipeImportSuggestionRequest) =>
  request<RecipeImportSuggestionResponse>('/suggest', payload);
export const saveRecipe = (payload: RecipeImportSaveRequest) =>
  request<RecipeImportSaveResponse>('/save', payload);
export const syncRecipeNutrition = (
  mealId: string,
  serverConfig?: ServerConfig,
  confirmationFingerprint?: string
) =>
  request<RecipeImportSyncResponse>(
    `/${encodeURIComponent(mealId)}/sync-nutrition`,
    confirmationFingerprint ? { confirmationFingerprint } : {},
    serverConfig
  );
export const previewRecipeNutritionSync = (
  mealId: string,
  serverConfig?: ServerConfig
) =>
  request<RecipeImportSyncPreview>(
    `/${encodeURIComponent(mealId)}/sync-preview`,
    undefined,
    serverConfig
  );
export async function fetchRecipeSource(
  mealId: string
): Promise<RecipeImportSource | null> {
  try {
    return await request<RecipeImportSource>(
      `/${encodeURIComponent(mealId)}/source`
    );
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 404) return null;
    throw error;
  }
}
export const fetchRecipeFood = (foodId: string) =>
  apiFetch<FoodItem>({
    endpoint: `/api/foods/${encodeURIComponent(foodId)}`,
    serviceName: 'Foods API',
    operation: 'fetch selected recipe food',
  });

/** Reads a recipe from a web link, pasted text or a photo; nothing is saved. */
export const readRecipeSource = (payload: RecipeSourceRequest) =>
  request<ImportedRecipe>(
    '/source',
    payload,
    undefined,
    undefined,
    AI_TIMEOUT_MS
  );

/** The server's reason a recipe could not be read, when it gave one. */
export function recipeSourceErrorCode(
  error: unknown
): RecipeSourceErrorCode | null {
  if (!(error instanceof ApiError) || !error.body) return null;
  try {
    const parsed: unknown = JSON.parse(error.body);
    const code =
      parsed && typeof parsed === 'object'
        ? (parsed as { code?: unknown }).code
        : undefined;
    return isRecipeSourceErrorCode(code) ? code : null;
  } catch {
    return null;
  }
}
