import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import i18n from 'i18next';
import type { TFunction } from 'i18next';
import { HttpApiError } from '@/api/api';
import * as mealSharesApi from '@/api/Foods/mealShares';
import type { MealShareStatusResponse } from '@workspace/shared';
import { mealKeys } from '@/api/keys/meals';
import { useMealInvalidation } from '@/hooks/useInvalidateKeys';

/** The server's error code (`MEAL_SHARE_INVALID`, ...) of a failed request. */
export const mealShareErrorCode = (error: unknown): string | undefined =>
  error instanceof HttpApiError ? error.code : undefined;

/** What went wrong, in the app's words, for the dialogs. */
export const mealShareErrorText = (t: TFunction, error: unknown): string => {
  switch (mealShareErrorCode(error)) {
    case 'MEAL_SHARE_INVALID':
      return t(
        'mealShare.errors.invalid',
        'This link is not valid any more. Ask for a new one.'
      );
    case 'MEAL_SHARE_RATE_LIMITED':
      return t(
        'mealShare.errors.rateLimited',
        'Too many tries. Wait a few minutes and try again.'
      );
    case 'MEAL_SHARE_TOO_LARGE':
      return t(
        'mealShare.errors.tooLarge',
        'This meal uses too many foods or meals to share.'
      );
    case 'MEAL_SHARE_INCOMPLETE':
      return t(
        'mealShare.errors.incomplete',
        'This meal uses a food or meal that can no longer be read, so it cannot be shared. Replace or remove that ingredient first.'
      );
    case 'MEAL_SHARE_NOT_YOURS':
      return t(
        'mealShare.errors.notYours',
        'This meal uses meals or foods from another account that are not public, so it cannot be shared.'
      );
    case 'MEAL_SHARE_FOOD_UNAVAILABLE':
      return t(
        'mealShare.errors.foodUnavailable',
        'A public food or meal this meal uses is no longer available, so the copy cannot be added. Ask for a new link.'
      );
    case 'MEAL_SHARE_CHANGED':
      return t(
        'mealShare.errors.changed',
        'A newer link was made for this meal, so this one was not stopped. Check the link shown now.'
      );
    case 'MEAL_NOT_FOUND':
      return t('mealShare.errors.notFound', 'This meal was not found.');
    default:
      return t('mealShare.errors.generic', 'Something went wrong. Try again.');
  }
};

export const useMealShareStatus = (mealId: string | null) =>
  useQuery({
    queryKey: mealKeys.share(mealId ?? ''),
    queryFn: () => mealSharesApi.getMealShareStatus(mealId!),
    enabled: !!mealId,
  });

export const useCreateMealShare = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mealId: string) => mealSharesApi.createMealShare(mealId),
    // The status query is the one place the dialog reads the live link from:
    // the new link goes straight into it, and a later refresh replaces it.
    onSuccess: async (data, mealId) => {
      // A status read still in flight must not overwrite the new link.
      await queryClient.cancelQueries({ queryKey: mealKeys.share(mealId) });
      queryClient.setQueryData<MealShareStatusResponse>(
        mealKeys.share(mealId),
        {
          active: true,
          expires_at: data.expires_at,
          code: data.code,
          link_id: data.link_id,
        }
      );
    },
    // The dialog says what went wrong.
    meta: { silentError: true },
  });
};

export const useRevokeMealShare = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      mealId,
      linkId,
    }: {
      mealId: string;
      linkId: string | null;
    }) => mealSharesApi.revokeMealShare(mealId, linkId),
    // Refreshed after a stop, and after a refused one (a newer link exists).
    onSettled: (_data, _error, { mealId }) =>
      queryClient.invalidateQueries({ queryKey: mealKeys.share(mealId) }),
    meta: {
      successMessage: i18n.t('mealShare.stopped', 'The link no longer works.'),
      silentError: true,
    },
  });
};

export const useMealSharePreview = (code: string | null) =>
  useQuery({
    queryKey: [...mealKeys.all, 'sharePreview', code] as const,
    queryFn: () => mealSharesApi.previewMealShare(code!),
    enabled: !!code,
    // A refused code stays refused; retrying only spends the rate limit.
    retry: false,
    staleTime: Infinity,
  });

export const useRedeemMealShare = () => {
  const invalidateMeals = useMealInvalidation();
  return useMutation({
    mutationFn: (code: string) => mealSharesApi.redeemMealShare(code),
    // The copy adds a meal and foods to the library.
    onSuccess: () => invalidateMeals(),
    meta: { silentError: true },
  });
};
