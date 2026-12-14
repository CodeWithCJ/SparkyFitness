import { useQuery, useMutation, queryOptions } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  loadFoodEntries,
  createFoodEntry,
  createFoodEntryCopy,
  updateFoodEntry,
  removeFoodEntry,
  copyFoodEntries,
  copyFoodEntriesFromYesterday,
  copyAllFoodEntries,
  copyAllFoodEntriesFromYesterday,
  getFoodEntryMealsByDate,
  getFoodEntryMealWithComponents,
  createFoodEntryMeal,
  updateFoodEntryMeal,
  deleteFoodEntryMeal,
  type FoodEntryMealUpdateData,
  loadDiaryGoals,
  downloadDiaryExport,
  DownloadDiaryExportOptions,
  copyFoodEntriesFromUser,
  copyFoodEntriesToUser,
  setFoodEntryImages,
  setFoodEntryMealImages,
  type CopyFoodEntriesFromUserPayload,
  type CopyFoodEntriesToUserPayload,
  importFoodDiaryEntriesFromCsv,
  getLastCookedFoodEntry,
} from '@/api/Diary/foodEntryService';
import type { FoodDiaryImportRow, FoodDiaryImportScope } from '@/types/diary';

import { goalKeys } from '@/api/keys/goals';
import { foodEntryKeys, foodEntryMealKeys } from '@/api/keys/diary';
import type { FoodEntry } from '@/types/food';
import type { FoodEntryMeal } from '@/types/meal';
import i18n from '@/i18n';
import { useFoodEntryInvalidation } from '../useInvalidateKeys';
import { FoodEntryUpdateData } from '@/types/diary';

export const useFoodEntries = (date: string) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: foodEntryKeys.byDate(date),
    queryFn: () => loadFoodEntries(date),
    enabled: !!date,
    meta: {
      errorMessage: t('diary.loadError', 'Failed to load food entries.'),
    },
  });
};

export const useDiaryGoals = (date: string, adjust = true) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: goalKeys.daily.byDate(date, undefined, adjust),
    queryFn: () => loadDiaryGoals(date, adjust),
    enabled: !!date,
    meta: {
      errorMessage: t('diary.goalsLoadError', 'Failed to load daily goals.'),
    },
  });
};

export const useFoodEntryMeals = (date: string) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: foodEntryMealKeys.byDate(date),
    queryFn: () => getFoodEntryMealsByDate(date),
    enabled: !!date,
    meta: {
      errorMessage: t('diary.mealsLoadError', 'Failed to load meal entries.'),
    },
  });
};

export const foodEntryMealDetailsOptions = (id: string) =>
  queryOptions({
    queryKey: foodEntryMealKeys.detail(id),
    queryFn: () => getFoodEntryMealWithComponents(id),
    enabled: !!id,
    meta: {
      errorMessage: i18n.t(
        'diary.mealDetailsLoadError',
        'Failed to load meal details.'
      ),
    },
  });

/** Last cooked entry of a food, for pre-filling "Weighed it cooked" (#3534). */
export const useLastCookedFoodEntry = (
  foodId: string | undefined,
  enabled: boolean
) =>
  useQuery({
    queryKey: foodEntryKeys.lastCooked(foodId ?? ''),
    queryFn: () => getLastCookedFoodEntry(foodId ?? ''),
    enabled: enabled && !!foodId,
    // Only a convenience: a failure leaves the form without a pre-filled yield.
    retry: false,
  });

export const useCreateFoodEntryMutation = () => {
  const invalidate = useFoodEntryInvalidation();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: createFoodEntry,
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t('diary.addSuccess', 'Food added successfully.'),
      errorMessage: t('diary.addError', 'Failed to add food.'),
    },
  });
};

// Bulk-imports diary log entries from CSV — distinct from the food-library
// CSV import mutation (useImportCsvMutation in hooks/Foods/useFoods.ts),
// which only writes master-data foods.
export const useImportFoodDiaryCsvMutation = () => {
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: ({
      entries,
      scope,
      overrideNutrition,
      nutritionBasis,
    }: {
      entries: FoodDiaryImportRow[];
      scope: FoodDiaryImportScope;
      overrideNutrition: boolean;
      nutritionBasis?: 'per_portion' | 'per_serving';
    }) =>
      importFoodDiaryEntriesFromCsv(
        entries,
        scope,
        overrideNutrition,
        nutritionBasis
      ),
    onSuccess: () => invalidate(),
  });
};

export const useUpdateFoodEntryMutation = () => {
  const invalidate = useFoodEntryInvalidation();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: FoodEntryUpdateData }) =>
      updateFoodEntry(id, data),
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t('diary.updateSuccess', 'Entry updated.'),
      errorMessage: t('diary.updateError', 'Failed to update entry.'),
    },
  });
};

export const useDeleteFoodEntryMutation = () => {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: removeFoodEntry,
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t('diary.deleteSuccess', 'Entry deleted.'),
      errorMessage: t('diary.deleteError', 'Failed to delete entry.'),
    },
  });
};

export const useCopySingleFoodEntryMutation = () => {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: createFoodEntryCopy,
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t('diary.copyFoodSuccess', 'Food copied.'),
      errorMessage: t('diary.copyFoodError', 'Failed to copy food.'),
    },
  });
};

export const useCopyFoodEntriesMutation = () => {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: ({
      sourceDate,
      sourceMealType,
      targetDate,
      targetMealType,
      useCurrentTime,
    }: {
      sourceDate: string;
      sourceMealType: string;
      targetDate: string;
      targetMealType: string;
      useCurrentTime?: boolean;
    }) =>
      copyFoodEntries(
        sourceDate,
        sourceMealType,
        targetDate,
        targetMealType,
        useCurrentTime
      ),
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t('diary.copySuccess', 'Entries copied successfully.'),
      errorMessage: t('diary.copyError', 'Failed to copy entries.'),
    },
  });
};

export const useCopyFoodEntriesFromYesterdayMutation = () => {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: ({
      mealType,
      targetDate,
      useCurrentTime,
    }: {
      mealType: string;
      targetDate: string;
      useCurrentTime?: boolean;
    }) => copyFoodEntriesFromYesterday(mealType, targetDate, useCurrentTime),
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t('diary.copySuccess', 'Entries copied from yesterday.'),
      errorMessage: t('diary.copyError', 'Failed to copy entries.'),
    },
  });
};

export const useCopyAllFoodEntriesMutation = () => {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: ({
      sourceDate,
      targetDate,
    }: {
      sourceDate: string;
      targetDate: string;
    }) => copyAllFoodEntries(sourceDate, targetDate),
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t(
        'diary.copyAllSuccess',
        'Entire day copied successfully.'
      ),
      errorMessage: t('diary.copyAllError', 'Failed to copy entire day.'),
    },
  });
};

export const useCopyAllFoodEntriesFromYesterdayMutation = () => {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: ({ targetDate }: { targetDate: string }) =>
      copyAllFoodEntriesFromYesterday(targetDate),
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t(
        'diary.copyAllSuccess',
        'Entire day copied from yesterday.'
      ),
      errorMessage: t('diary.copyAllError', 'Failed to copy entire day.'),
    },
  });
};

export const useCreateFoodEntryMealMutation = () => {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: createFoodEntryMeal,
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t('diary.mealAddSuccess', 'Meal added successfully.'),
      errorMessage: t('diary.mealAddError', 'Failed to add meal.'),
    },
  });
};

export const useUpdateFoodEntryMealMutation = () => {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: FoodEntryMealUpdateData }) =>
      updateFoodEntryMeal(id, data),
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t(
        'diary.mealUpdateSuccess',
        'Meal updated successfully.'
      ),
      errorMessage: t('diary.mealUpdateError', 'Failed to update meal.'),
    },
  });
};

export const useDeleteFoodEntryMealMutation = () => {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: deleteFoodEntryMeal,
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t('diary.mealDeleteSuccess', 'Meal deleted.'),
      errorMessage: t('diary.mealDeleteError', 'Failed to delete meal.'),
    },
  });
};

export const useDownloadDiaryExport = () => {
  return useMutation({
    mutationFn: (options?: DownloadDiaryExportOptions) =>
      downloadDiaryExport(options),
  });
};

export const useCopyFoodEntriesFromUserMutation = () => {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: (payload: CopyFoodEntriesFromUserPayload) =>
      copyFoodEntriesFromUser(payload),
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t(
        'diary.copyFamilyFromSuccess',
        'Entries copied from family successfully.'
      ),
      errorMessage: t(
        'diary.copyFamilyFromError',
        'Failed to copy entries from family.'
      ),
    },
  });
};

export const useCopyFoodEntriesToUserMutation = () => {
  const { t } = useTranslation();
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: (payload: CopyFoodEntriesToUserPayload) =>
      copyFoodEntriesToUser(payload),
    onSuccess: () => invalidate(),
    meta: {
      successMessage: t(
        'diary.copyFamilyToSuccess',
        'Entries copied to family successfully.'
      ),
      errorMessage: t(
        'diary.copyFamilyToError',
        'Failed to copy entries to family.'
      ),
    },
  });
};

/**
 * Builds a mutation that replaces a diary entry's override photos.
 *
 * Food entries and logged meals store their photos on different tables and so
 * hit different endpoints, but the lifecycle — invalidate the diary on success,
 * surface the same localized error — is identical.
 */
const useSetEntryImagesMutation = (
  request: (
    entryId: string,
    images: string[],
    newFiles: File[]
  ) => Promise<FoodEntry | FoodEntryMeal>,
  errorMessage: string
) => {
  const invalidate = useFoodEntryInvalidation();

  return useMutation({
    mutationFn: ({
      entryId,
      images,
      newFiles,
    }: {
      entryId: string;
      images: string[];
      newFiles: File[];
    }) => request(entryId, images, newFiles),
    onSuccess: () => invalidate(),
    meta: { errorMessage },
  });
};

/**
 * Sets a food diary entry's override photos.
 *
 * They apply to that entry only and never modify the parent food; entries
 * without any fall back to the food's own images.
 */
export const useSetFoodEntryImagesMutation = () => {
  const { t } = useTranslation();
  return useSetEntryImagesMutation(
    setFoodEntryImages,
    t(
      'diary.entryImageUploadFailed',
      'Could not save the photo for this entry.'
    )
  );
};

/**
 * Sets a logged meal's override photos.
 *
 * They apply to that entry only and never modify the meal template; entries
 * without any fall back to the template's own images.
 */
export const useSetFoodEntryMealImagesMutation = () => {
  const { t } = useTranslation();
  return useSetEntryImagesMutation(
    setFoodEntryMealImages,
    t(
      'diary.entryImageUploadFailed',
      'Could not save the photo for this entry.'
    )
  );
};
