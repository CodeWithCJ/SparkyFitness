import { apiCall } from '@/api/api';
import type {
  MealShareLinkResponse,
  MealSharePreviewResponse,
  MealShareRedeemResponse,
  MealShareStatusResponse,
} from '@workspace/shared';

/**
 * `/api/v2/meal-shares`: share a copy of your meal through a link, and add a
 * copy of someone else's from theirs. Owner-only; the dialogs say what went
 * wrong next to the form, so apiCall shows no toast of its own.
 */
export const getMealShareStatus = (
  mealId: string
): Promise<MealShareStatusResponse> =>
  apiCall(`/v2/meal-shares/${encodeURIComponent(mealId)}`, {
    method: 'GET',
    suppressErrorToast: true,
  });

export const createMealShare = (
  mealId: string
): Promise<MealShareLinkResponse> =>
  apiCall(`/v2/meal-shares/${encodeURIComponent(mealId)}`, {
    method: 'POST',
    body: {},
    suppressErrorToast: true,
  });

/** Stops the meal's link; given `linkId`, only that link (409 if newer). */
export const revokeMealShare = (
  mealId: string,
  linkId?: string | null
): Promise<void> =>
  apiCall(
    `/v2/meal-shares/${encodeURIComponent(mealId)}${
      linkId ? `?link=${encodeURIComponent(linkId)}` : ''
    }`,
    {
      method: 'DELETE',
      suppressErrorToast: true,
    }
  );

export const previewMealShare = (
  code: string
): Promise<MealSharePreviewResponse> =>
  apiCall('/v2/meal-shares/preview', {
    method: 'POST',
    body: { code },
    suppressErrorToast: true,
  });

export const redeemMealShare = (
  code: string
): Promise<MealShareRedeemResponse> =>
  apiCall('/v2/meal-shares/redeem', {
    method: 'POST',
    body: { code },
    suppressErrorToast: true,
  });
