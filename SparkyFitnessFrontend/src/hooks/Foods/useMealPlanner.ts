import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import i18n from 'i18next';
import { HttpApiError } from '@/api/api';
import * as plannerApi from '@/api/Foods/mealPlannerService';
import { useFoodEntryInvalidation } from '@/hooks/useInvalidateKeys';
import { shoppingListKey } from '@/hooks/Foods/useShoppingList';
import type {
  CopyMealPlannerBody,
  CreateMealPlannerEntryBody,
  FillMealPlannerBody,
  UpdateMealPlannerEntryBody,
} from '@workspace/shared';

const accountMarkerKey = ['mealPlannerAccountMarker'] as const;
let shopRequestSequence = 0;

export const mealPlannerKeys = {
  all: ['mealPlanner'] as const,
  range: (start: string, end: string) => ['mealPlanner', start, end] as const,
};

/** The error text a failed planner write shows, from the server's code. */
function plannerErrorMessage(error: unknown): string {
  const code = error instanceof HttpApiError ? error.code : undefined;
  switch (code) {
    case 'ALREADY_LOGGED':
      return i18n.t('mealPlanner.errors.alreadyLogged', 'Already logged.');
    case 'TARGET_NOT_FOUND':
      return i18n.t(
        'mealPlanner.errors.targetNotFound',
        'That meal or food is no longer available.'
      );
    case 'TEMPLATE_NOT_FOUND':
      return i18n.t(
        'mealPlanner.errors.templateNotFound',
        'That repeating plan was not found.'
      );
    default:
      return i18n.t(
        'mealPlanner.errors.generic',
        'The meal planner could not be changed.'
      );
  }
}

const errorMeta = {
  errorMessage: (error: unknown) => plannerErrorMessage(error),
};

export const useMealPlanner = (start: string, end: string, enabled: boolean) =>
  useQuery({
    queryKey: mealPlannerKeys.range(start, end),
    queryFn: () => plannerApi.fetchMealPlanner(start, end),
    enabled,
    placeholderData: (previous) => previous,
    meta: {
      errorMessage: i18n.t(
        'mealPlanner.loadError',
        'The meal planner could not be loaded.'
      ),
    },
  });

export function useMealPlannerMutations() {
  const queryClient = useQueryClient();
  const invalidateDiary = useFoodEntryInvalidation();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: mealPlannerKeys.all });
  // Logging can write some diary entries and still fail, so the diary is
  // refreshed when the request settles, not only when it succeeds.
  const refreshAfterLog = () => {
    refresh();
    invalidateDiary();
  };

  const add = useMutation({
    mutationFn: (body: CreateMealPlannerEntryBody) =>
      plannerApi.addMealPlannerEntry(body),
    onSettled: refresh,
    meta: errorMeta,
  });
  const update = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: UpdateMealPlannerEntryBody;
    }) => plannerApi.updateMealPlannerEntry(id, body),
    onSettled: refresh,
    meta: errorMeta,
  });
  const remove = useMutation({
    mutationFn: (id: string) => plannerApi.deleteMealPlannerEntry(id),
    onSettled: refresh,
    meta: errorMeta,
  });
  const log = useMutation({
    mutationFn: (id: string) => plannerApi.logMealPlannerEntry(id),
    onSettled: refreshAfterLog,
    meta: {
      ...errorMeta,
      successMessage: i18n.t('mealPlanner.logged', 'Logged to your diary'),
    },
  });
  const logDay = useMutation({
    mutationFn: (date: string) => plannerApi.logMealPlannerDay(date),
    onSettled: refreshAfterLog,
    meta: {
      ...errorMeta,
      successMessage: (data: unknown) =>
        i18n.t('mealPlanner.loggedDay', {
          number: (data as { logged: number }).logged,
          defaultValue: 'Logged {{number}} to your diary',
        }),
    },
  });
  const copy = useMutation({
    mutationFn: (body: CopyMealPlannerBody) => plannerApi.copyMealPlanner(body),
    onSettled: refresh,
    meta: errorMeta,
  });
  const fill = useMutation({
    mutationFn: (body: FillMealPlannerBody) => plannerApi.fillMealPlanner(body),
    onSettled: refresh,
    meta: errorMeta,
  });
  const shop = useMutation({
    mutationFn: ({ start, end }: { start: string; end: string }) =>
      plannerApi.shopForMealPlanner(start, end),
    // A request that settles after an account switch must not fill the next
    // account's list with the previous account's. Signing out or switching
    // clears the whole query cache, which removes this marker, and that holds
    // whether or not the planner is still mounted.
    onMutate: () => {
      // A number, so structural sharing cannot keep an equal marker from an
      // earlier request.
      const marker = ++shopRequestSequence;
      queryClient.setQueryData(accountMarkerKey, marker);
      return { marker };
    },
    onSuccess: (list, _variables, context) => {
      if (queryClient.getQueryData(accountMarkerKey) === context?.marker) {
        queryClient.setQueryData(shoppingListKey, list);
      }
    },
    meta: {
      ...errorMeta,
      successMessage: i18n.t(
        'shoppingList.addedRecipe',
        'Added to your shopping list'
      ),
    },
  });

  return { add, update, remove, log, logDay, copy, fill, shop };
}
