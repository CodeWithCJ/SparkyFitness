import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import i18n from 'i18next';
import { HttpApiError } from '@/api/api';
import * as shoppingApi from '@/api/Foods/shoppingListService';
import type {
  AddMealToShoppingListBody,
  NewShoppingListItem,
  ShoppingListResponse,
  UpdateShoppingListItemBody,
} from '@workspace/shared';

export const shoppingListKey = ['shoppingList'] as const;

/** The error text a failed write shows, from the server's code when it gave one. */
function writeErrorMessage(error: unknown): string {
  const code = error instanceof HttpApiError ? error.code : undefined;
  return code === 'LIST_FULL'
    ? i18n.t('shoppingList.errors.full', 'Your shopping list is full.')
    : i18n.t(
        'shoppingList.errors.generic',
        'The shopping list could not be changed.'
      );
}

/** The signed-in person's list; never read while acting for someone else. */
export const useShoppingList = (enabled: boolean) =>
  useQuery({
    queryKey: shoppingListKey,
    queryFn: shoppingApi.fetchShoppingList,
    enabled,
    meta: {
      errorMessage: i18n.t(
        'shoppingList.loadError',
        'The shopping list could not be loaded.'
      ),
    },
  });

export function useShoppingListMutations() {
  const queryClient = useQueryClient();
  const setList = (list: ShoppingListResponse) =>
    queryClient.setQueryData(shoppingListKey, list);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: shoppingListKey });
  const optimistic = async (
    change: (list: ShoppingListResponse) => ShoppingListResponse
  ) => {
    await queryClient.cancelQueries({ queryKey: shoppingListKey });
    const previous =
      queryClient.getQueryData<ShoppingListResponse>(shoppingListKey);
    if (previous) setList(change(previous));
    return { previous };
  };

  const addItems = useMutation({
    mutationFn: (items: NewShoppingListItem[]) =>
      shoppingApi.addShoppingListItems(items),
    onSuccess: setList,
    meta: { errorMessage: (error: unknown) => writeErrorMessage(error) },
  });

  const addMeal = useMutation({
    mutationFn: (body: AddMealToShoppingListBody) =>
      shoppingApi.addMealToShoppingList(body),
    onSuccess: setList,
    meta: {
      successMessage: i18n.t(
        'shoppingList.addedRecipe',
        'Added to your shopping list'
      ),
      errorMessage: (error: unknown) => writeErrorMessage(error),
    },
  });

  const update = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: UpdateShoppingListItemBody;
    }) => shoppingApi.updateShoppingListItem(id, body),
    onMutate: ({ id, body }) =>
      optimistic((list) => ({
        items: list.items.map((item) =>
          item.id === id ? { ...item, ...body } : item
        ),
      })),
    onError: (_error, _vars, context) => {
      if (context?.previous) setList(context.previous);
    },
    onSettled: refresh,
    meta: { errorMessage: (error: unknown) => writeErrorMessage(error) },
  });

  const remove = useMutation({
    mutationFn: (id: string) => shoppingApi.deleteShoppingListItem(id),
    onMutate: (id) =>
      optimistic((list) => ({
        items: list.items.filter((item) => item.id !== id),
      })),
    onError: (_error, _id, context) => {
      if (context?.previous) setList(context.previous);
    },
    onSettled: refresh,
    meta: { errorMessage: (error: unknown) => writeErrorMessage(error) },
  });

  const clear = useMutation({
    mutationFn: (which: 'checked' | 'all') =>
      shoppingApi.clearShoppingList(which),
    onSettled: refresh,
    meta: { errorMessage: (error: unknown) => writeErrorMessage(error) },
  });

  return { addItems, addMeal, update, remove, clear };
}
