import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import { useTranslation } from 'react-i18next';
import type {
  CopyMealPlannerBody,
  CreateMealPlannerEntryBody,
  FillMealPlannerBody,
} from '@workspace/shared';
import {
  addMealPlannerEntry,
  copyMealPlanner,
  deleteMealPlannerEntry,
  fetchMealPlanner,
  fillMealPlanner,
  logMealPlannerDay,
  logMealPlannerEntry,
  shopForMealPlanner,
} from '../services/api/mealPlannerApi';
import { ApiError } from '../services/api/errors';
import { invalidateFoodCache } from './invalidateFoodCache';
import {
  mealPlannerQueryKey,
  mealPlannerQueryKeyRoot,
  shoppingListQueryKey,
} from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

export function useMealPlanner(
  start: string,
  end: string,
  options?: { enabled?: boolean }
) {
  const enabled = options?.enabled ?? true;
  const query = useQuery({
    queryKey: mealPlannerQueryKey(start, end),
    queryFn: () => fetchMealPlanner(start, end),
    enabled,
    placeholderData: (previous) => previous,
  });
  useRefetchOnFocus(query.refetch, enabled);
  return {
    entries: query.data?.entries ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

/** The server's reason a planner write failed, when it gave one. */
function errorCode(error: unknown): string | null {
  if (!(error instanceof ApiError) || !error.body) return null;
  try {
    const body: unknown = JSON.parse(error.body);
    const code =
      body && typeof body === 'object'
        ? (body as { code?: unknown }).code
        : undefined;
    return typeof code === 'string' ? code : null;
  } catch {
    return null;
  }
}

/** Every planner write; each refreshes the planner, logging the diary too. */
export function useMealPlannerMutations() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: mealPlannerQueryKeyRoot });
  const showError = (error: unknown) => {
    const code = errorCode(error);
    const text1 =
      code === 'ALREADY_LOGGED'
        ? t('mealPlanner.errors.alreadyLogged', {
            defaultValue: 'Already logged.',
          })
        : code === 'TARGET_NOT_FOUND'
          ? t('mealPlanner.errors.targetNotFound', {
              defaultValue: 'That meal or food is no longer available.',
            })
          : code === 'TEMPLATE_NOT_FOUND'
            ? t('mealPlanner.errors.templateNotFound', {
                defaultValue: 'That repeating plan was not found.',
              })
            : t('mealPlanner.errors.generic', {
                defaultValue: 'The meal planner could not be changed.',
              });
    Toast.show({ type: 'error', text1 });
  };

  const add = useMutation({
    mutationFn: (body: CreateMealPlannerEntryBody) => addMealPlannerEntry(body),
    onError: showError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteMealPlannerEntry(id),
    onError: showError,
    onSettled: refresh,
  });
  const log = useMutation({
    mutationFn: (id: string) => logMealPlannerEntry(id),
    onSuccess: (entry) => {
      invalidateFoodCache(queryClient, entry.plan_date);
      Toast.show({
        type: 'success',
        text1: t('mealPlanner.logged', {
          defaultValue: 'Logged to your diary',
        }),
      });
    },
    onError: showError,
    onSettled: refresh,
  });
  const logDay = useMutation({
    mutationFn: (date: string) => logMealPlannerDay(date),
    onSuccess: (result, date) => {
      invalidateFoodCache(queryClient, date);
      Toast.show({
        type: 'success',
        text1: t('mealPlanner.loggedDay', {
          defaultValue: 'Logged {{number}} to your diary',
          number: result.logged,
        }),
      });
    },
    onError: showError,
    onSettled: refresh,
  });
  const copy = useMutation({
    mutationFn: (body: CopyMealPlannerBody) => copyMealPlanner(body),
    onError: showError,
    onSettled: refresh,
  });
  const fill = useMutation({
    mutationFn: (body: FillMealPlannerBody) => fillMealPlanner(body),
    onError: showError,
    onSettled: refresh,
  });
  const shop = useMutation({
    mutationFn: ({ start, end }: { start: string; end: string }) =>
      shopForMealPlanner(start, end),
    onSuccess: (list) => {
      queryClient.setQueryData(shoppingListQueryKey, list);
      Toast.show({
        type: 'success',
        text1: t('shoppingList.addedRecipe', {
          defaultValue: 'Added to your shopping list',
        }),
      });
    },
    onError: showError,
  });

  return { add, remove, log, logDay, copy, fill, shop };
}
