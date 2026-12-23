import type {
  FoodEntryCopyPayload,
  FoodPhotoLogRequest,
  FoodPhotoLogResponse,
  LastCookedFoodEntry,
  LastCookedFoodEntryResponse,
} from '@workspace/shared';
import { batchFoodDiaryImportRows } from '@workspace/shared';
import { type MealCopyRequest, supportsMealCopies } from '@workspace/shared';
import { apiCall, HttpApiError } from '../api';
import { buildImageFormData } from '../imageRequest';
import type { MealFood } from '@/types/meal';
import type { FoodEntryMeal } from '@/types/meal';
import type { FoodEntry } from '@/types/food';
import {
  DayData,
  FoodEntryUpdateData,
  FoodDiaryImportRow,
  FoodDiaryImportScope,
  FoodDiaryImportResult,
} from '@/types/diary';
import { ExpandedGoals } from '@/types/goals';

export interface FoodEntryCreateData {
  user_id?: string;
  food_id: string;
  meal_type: string;
  meal_type_id?: string;
  quantity: number;
  unit: string;
  entry_date: string;
  entry_time?: string | null;
  variant_id?: string | null;
  /** Per-occurrence markdown note; independent of the food's own `notes`. */
  notes?: string | null;
  /** Cooked weight eaten, in `unit`; `quantity` is then the raw weight. */
  cooked_quantity?: number | null;
}
export const updateFoodEntry = async (
  id: string,
  data: FoodEntryUpdateData
): Promise<unknown> => {
  const response = await apiCall(`/food-entries/${id}`, {
    method: 'PUT',
    body: data,
  });
  return response;
};

export const loadMiniNutritionTrendData = async (
  userId: string,
  startDate: string,
  endDate: string
): Promise<DayData[]> => {
  const params = new URLSearchParams({
    userId,
    startDate,
    endDate,
  });
  const data = await apiCall(
    `/reports/mini-nutrition-trends?${params.toString()}`,
    {
      method: 'GET',
      suppress404Toast: true, // Suppress toast for 404
    }
  );
  return data || []; // Return empty array if 404 (no data found)
};

/**
 * The person's last cooked entry of a food, used to pre-fill the batch yield.
 * Null when there is none, and on a server that predates the endpoint.
 */
export const getLastCookedFoodEntry = async (
  foodId: string
): Promise<LastCookedFoodEntry | null> => {
  const params = new URLSearchParams({ food_id: foodId });
  const data = await apiCall<LastCookedFoodEntryResponse | null>(
    `/food-entries/last-cooked?${params.toString()}`,
    { method: 'GET', suppress404Toast: true }
  );
  return data?.entry ?? null;
};

export const createFoodEntry = async (
  data: FoodEntryCreateData
): Promise<unknown> => {
  const response = await apiCall('/food-entries', {
    method: 'POST',
    body: data,
  });
  return response;
};

// Logs a diary food again from its snapshot; the payload comes from the
// shared buildFoodEntryCopyPayload so web and mobile copy alike.
export const createFoodEntryCopy = async (
  data: FoodEntryCopyPayload
): Promise<unknown> => {
  const response = await apiCall('/food-entries', {
    method: 'POST',
    body: data,
  });
  return response;
};

// Bulk-creates diary log entries (food_entries) from CSV rows — distinct
// from the food-library CSV import (POST /foods/import-from-csv), which only
// writes master-data foods and is untouched by this feature.
export const importFoodDiaryEntriesFromCsv = async (
  entries: FoodDiaryImportRow[],
  scope: FoodDiaryImportScope,
  overrideNutrition: boolean,
  nutritionBasis: 'per_portion' | 'per_serving' = 'per_portion'
): Promise<FoodDiaryImportResult> => {
  // The server takes a limited number of rows per request, so a large file
  // goes in several requests. A meal's rows always stay in one request, and
  // each row's place in the whole file goes with it, so rows are saved under
  // the same identity as in one request (a re-import updates, not repeats).
  const batches = batchFoodDiaryImportRows(entries);
  const combined: FoodDiaryImportResult = {
    message: '',
    processed: [],
    errors: [],
    skipped: [],
  };
  let lastMessage = '';
  for (let b = 0; b < batches.length; b++) {
    const positions = batches[b]!;
    try {
      const response = (await apiCall('/food-entries/import-from-csv', {
        method: 'POST',
        body: {
          entries: positions.map((position) => entries[position]),
          row_indexes: positions,
          scope,
          overrideNutrition,
          nutritionBasis,
        },
      })) as FoodDiaryImportResult;
      lastMessage = response.message;
      combined.processed.push(...response.processed);
      combined.errors.push(...response.errors);
      combined.skipped.push(...response.skipped);
    } catch (error) {
      // Rows of earlier requests are saved; report them, and mark this
      // request's rows and the ones never sent as failed.
      if (b === 0) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      for (const rest of batches.slice(b)) {
        for (const position of rest) {
          combined.errors.push({ error: reason, entry: entries[position] });
        }
      }
      break;
    }
  }
  combined.message =
    combined.errors.length === 0
      ? lastMessage
      : `${combined.processed.length} entries imported, ${combined.errors.length} failed.`;
  return combined;
};

export const removeFoodEntry = async (id: string): Promise<void> => {
  const response = await apiCall(`/food-entries/${id}`, {
    method: 'DELETE',
  });
  return response;
};

export const loadFoodEntries = async (date: string): Promise<FoodEntry[]> => {
  const response = await apiCall(`/food-entries/by-date/${date}`, {
    method: 'GET',
  });
  return response;
};

export interface DownloadDiaryExportOptions {
  delimiter?: string;
  locale?: string;
}

export const downloadDiaryExport = async (
  options?: DownloadDiaryExportOptions
): Promise<Blob> => {
  const params = new URLSearchParams();
  if (options?.delimiter) params.append('delimiter', options.delimiter);
  if (options?.locale) params.append('locale', options.locale);

  const url = `/food-entries/export/csv${params.toString() ? `?${params.toString()}` : ''}`;
  const response = await apiCall(url, {
    method: 'GET',
    responseType: 'blob',
  });
  return response;
};

export const loadDiaryGoals = async (
  date: string,
  adjust?: boolean
): Promise<ExpandedGoals> => {
  // Adjust return type as needed
  const url = adjust
    ? `/goals/by-date/${date}?adjust=true`
    : `/goals/by-date/${date}`;
  const response = await apiCall(url, {
    method: 'GET',
  });
  return response;
};

export const canCopyMealsAtomically = () =>
  supportsMealCopies(
    () =>
      apiCall('/v2/meal-copies/capabilities', {
        cache: 'no-store',
        suppressErrorToast: true,
      }),
    (error) =>
      error instanceof HttpApiError && error.status === 404
        ? error.message
        : undefined
  );

export const submitMealCopy = (body: MealCopyRequest) =>
  apiCall<unknown>('/v2/meal-copies', {
    method: 'POST',
    body,
    suppressErrorToast: true,
  });

export const copyFoodEntries = async (
  sourceDate: string,
  sourceMealType: string,
  targetDate: string,
  targetMealType: string,
  useCurrentTime?: boolean
): Promise<unknown> => {
  const response = await apiCall('/food-entries/copy', {
    method: 'POST',
    suppressErrorToast: true,
    body: {
      sourceDate,
      sourceMealType,
      targetDate,
      targetMealType,
      useCurrentTime,
    },
  });
  return response;
};

export const copyFoodEntriesFromYesterday = async (
  mealType: string,
  targetDate: string,
  useCurrentTime?: boolean
): Promise<unknown> => {
  const response = await apiCall('/food-entries/copy-yesterday', {
    method: 'POST',
    suppressErrorToast: true,
    body: { mealType, targetDate, useCurrentTime },
  });
  return response;
};

export const copyAllFoodEntries = async (
  sourceDate: string,
  targetDate: string
): Promise<unknown> => {
  const response = await apiCall('/food-entries/copy-all', {
    method: 'POST',
    suppressErrorToast: true,
    body: { sourceDate, targetDate },
  });
  return response;
};

export const copyAllFoodEntriesFromYesterday = async (
  targetDate: string
): Promise<unknown> => {
  const response = await apiCall('/food-entries/copy-all-yesterday', {
    method: 'POST',
    suppressErrorToast: true,
    body: { targetDate },
  });
  return response;
};

// New interfaces and functions for food_entry_meals
export interface FoodEntryMealCreateData {
  meal_template_id?: string | null;
  meal_type: string;
  entry_date: string;
  entry_time?: string | null;
  name: string;
  description?: string;
  notes?: string | null;
  quantity: number;
  unit: string;
  entry_total_servings?: number | null;
  foods: MealFood[];
}

export interface FoodEntryMealUpdateData {
  name?: string;
  description?: string;
  notes?: string | null;
  meal_type?: string;
  entry_date?: string;
  entry_time?: string | null;
  quantity?: number;
  unit?: string;
  entry_total_servings?: number | null;
  foods?: MealFood[]; // Optional for time-only updates
}

export const createFoodEntryMeal = async (
  data: FoodEntryMealCreateData
): Promise<FoodEntryMeal> => {
  const response = await apiCall('/food-entry-meals', {
    method: 'POST',
    body: data,
  });
  return response;
};

export const updateFoodEntryMeal = async (
  foodEntryMealId: string,
  data: FoodEntryMealUpdateData
): Promise<FoodEntryMeal> => {
  const response = await apiCall(`/food-entry-meals/${foodEntryMealId}`, {
    method: 'PUT',
    body: data,
  });
  return response;
};

export const getFoodEntryMealWithComponents = async (
  foodEntryMealId: string
): Promise<FoodEntryMeal> => {
  const response = await apiCall(`/food-entry-meals/${foodEntryMealId}`, {
    method: 'GET',
  });
  return response;
};

export const getFoodEntryMealsByDate = async (
  date: string
): Promise<FoodEntryMeal[]> => {
  const response = await apiCall(`/food-entry-meals/by-date/${date}`, {
    method: 'GET',
  });
  return response;
};

export const deleteFoodEntryMeal = async (
  foodEntryMealId: string
): Promise<unknown> => {
  const response = await apiCall(`/food-entry-meals/${foodEntryMealId}`, {
    method: 'DELETE',
  });
  return response;
};

export interface CopyFoodEntriesFromUserPayload {
  familyUserId: string;
  sourceDate: string;
  sourceMealType: string;
  targetDate: string;
  targetMealType: string;
}

export interface CopyFoodEntriesToUserPayload {
  familyUserId: string;
  sourceDate: string;
  sourceMealType: string;
  targetDate: string;
  targetMealType: string;
}

export const copyFoodEntriesFromUser = async (
  payload: CopyFoodEntriesFromUserPayload
): Promise<unknown> => {
  const response = await apiCall('/food-entries/copy-from-user', {
    method: 'POST',
    body: payload,
  });
  return response;
};

export const copyFoodEntriesToUser = async (
  payload: CopyFoodEntriesToUserPayload
): Promise<unknown> => {
  const response = await apiCall('/food-entries/copy-to-user', {
    method: 'POST',
    body: payload,
  });
  return response;
};

/**
 * Sets the per-entry override photo for a diary entry.
 *
 * This applies only to the given entry — it never modifies the underlying
 * food's or meal's own images. Entries without an override fall back to those
 * at display time.
 */
export const setFoodEntryImages = async (
  entryId: string,
  images: string[],
  newFiles: File[]
): Promise<FoodEntry> => {
  return await apiCall(`/food-entries/${entryId}/image`, {
    method: 'POST',
    body: buildImageFormData(images, newFiles),
    isFormData: true,
  });
};

/**
 * Sets the per-entry override photo for a logged meal.
 *
 * Applies to this diary entry only — the meal template's own images are never
 * modified. Entries without an override fall back to those.
 */
export const setFoodEntryMealImages = async (
  entryId: string,
  images: string[],
  newFiles: File[]
): Promise<FoodEntryMeal> => {
  return await apiCall(`/food-entry-meals/${entryId}/image`, {
    method: 'POST',
    body: buildImageFormData(images, newFiles),
    isFormData: true,
  });
};

/**
 * Logs a reviewed AI photo estimate in one transactional request.
 * `apiCall` already attaches `X-Meal-Model-Version`.
 */
export const createPhotoLoggedMeal = async (
  payload: FoodPhotoLogRequest
): Promise<FoodPhotoLogResponse> => {
  return apiCall('/food-entry-meals/from-photo-estimate', {
    method: 'POST',
    body: payload,
  });
};
