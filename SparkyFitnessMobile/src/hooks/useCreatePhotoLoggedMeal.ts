import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import type {
  FoodPhotoLogRequest,
  FoodPhotoLogResponse,
} from '@workspace/shared';
import { setFoodEntryMealImages } from '../services/api/entryImagesApi';
import { createPhotoLoggedMeal } from '../services/api/foodEntryMealsApi';
import { addLog } from '../services/LogService';
import { splitPickerImages, toNewImage } from '../utils/pickerImages';
import { invalidateFoodCache } from './invalidateFoodCache';
import { invalidateMealUsageCaches } from './useMeals';

interface UseCreatePhotoLoggedMealOptions {
  /** `photoSaved` is false only when photos were given and their upload failed. */
  onSuccess?: (result: FoodPhotoLogResponse, photoSaved: boolean) => void;
}

interface CreatePhotoLoggedMealInput {
  payload: FoodPhotoLogRequest;
  /** The photos the estimate was made from, attached to the logged meal. */
  photoUris?: string[];
}

/**
 * Uploads the estimate's photos to the logged meal. Never throws, so the meal
 * that already exists is neither failed nor logged again.
 */
async function attachMealPhotos(
  result: FoodPhotoLogResponse,
  photoUris: string[] | undefined
): Promise<boolean> {
  if (!photoUris?.length || !result.food_entry_meal_id) return true;
  const { order, newUris } = splitPickerImages(photoUris.map(toNewImage));
  try {
    await setFoodEntryMealImages(result.food_entry_meal_id, order, newUris);
    return true;
  } catch (error) {
    void addLog('Meal photo upload failed after logging estimate', 'ERROR', [
      error instanceof Error ? error.message : String(error),
    ]);
    return false;
  }
}

export function useCreatePhotoLoggedMeal(
  options?: UseCreatePhotoLoggedMealOptions
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async ({ payload, photoUris }: CreatePhotoLoggedMealInput) => {
      const result = await createPhotoLoggedMeal(payload);
      const photoSaved = await attachMealPhotos(result, photoUris);
      return { result, photoSaved };
    },
    onSuccess: ({ result, photoSaved }) => {
      invalidateMealUsageCaches(queryClient);
      if (!photoSaved) {
        Toast.show({
          type: 'error',
          text1: t('foodEntryAdd.errors.entryPhotoNotSaved', {
            defaultValue: 'Entry logged, but the photo could not be saved',
          }),
        });
      }
      options?.onSuccess?.(result, photoSaved);
    },
    onError: () => {
      Toast.show({
        type: 'error',
        text1: t('foodPhotoLogEntry.failed', {
          defaultValue: 'Failed to log estimate',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    },
  });

  // The default staleTime is Infinity, so nothing refetches unless we say so.
  const invalidateCache = (date: string) => {
    invalidateFoodCache(queryClient, date);
  };

  return {
    logEstimateAsync: mutation.mutateAsync,
    isPending: mutation.isPending,
    invalidateCache,
  };
}
