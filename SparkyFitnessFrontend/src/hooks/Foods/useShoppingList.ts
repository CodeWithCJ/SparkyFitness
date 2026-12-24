import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import i18n from 'i18next';
import { HttpApiError } from '@/api/api';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useEffect, useRef } from 'react';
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
  if (code === 'QUANTITY_TOO_LARGE') {
    return i18n.t(
      'shoppingList.errors.tooLarge',
      'That amount is too large for the list.'
    );
  }
  if (code === 'INGREDIENT_UNAVAILABLE') {
    return i18n.t(
      'shoppingList.errors.unavailable',
      'An ingredient of this recipe is not readable.'
    );
  }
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
  const { activeUserId } = useActiveUser();
  const accountRef = useRef(activeUserId);
  useEffect(() => {
    accountRef.current = activeUserId;
  }, [activeUserId]);
  const setList = (list: ShoppingListResponse) =>
    queryClient.setQueryData(shoppingListKey, list);
  // A write that settles after an account switch must not fill the next
  // account's cache with the previous account's list.
  const setListIfSameAccount =
    (account: string | null | undefined) => (list: ShoppingListResponse) => {
      if (accountRef.current === account) setList(list);
    };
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
    onSuccess: (list) => setListIfSameAccount(activeUserId)(list),
    meta: { errorMessage: (error: unknown) => writeErrorMessage(error) },
  });

  const addMeal = useMutation({
    mutationFn: (body: AddMealToShoppingListBody) =>
      shoppingApi.addMealToShoppingList(body),
    onSuccess: (list) => setListIfSameAccount(activeUserId)(list),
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
    // One request at a time, so the last tap is the one the server keeps.
    scope: { id: 'shopping-list-item-update' },
    onMutate: async ({ id, body }) => {
      const { previous } = await optimistic((list) => ({
        items: list.items.map((item) =>
          item.id === id ? { ...item, ...body } : item
        ),
      }));
      return { before: previous?.items.find((item) => item.id === id) };
    },
    onError: (_error, { id, body }, context) => {
      const before = context?.before;
      if (!before) return;
      // Undo only this change to this line, leaving other pending edits.
      queryClient.setQueryData<ShoppingListResponse>(shoppingListKey, (list) =>
        list
          ? {
              items: list.items.map((item) => {
                if (item.id !== id) return item;
                const restored: Record<string, unknown> = { ...item };
                for (const key of Object.keys(body) as (keyof typeof body)[]) {
                  restored[key] = before[key];
                }
                return restored as typeof item;
              }),
            }
          : list
      );
    },
    onSettled: refresh,
    meta: { errorMessage: (error: unknown) => writeErrorMessage(error) },
  });

  const remove = useMutation({
    mutationFn: (id: string) => shoppingApi.deleteShoppingListItem(id),
    onMutate: async (id) => {
      const { previous } = await optimistic((list) => ({
        items: list.items.filter((item) => item.id !== id),
      }));
      return {
        removed: previous?.items.find((item) => item.id === id),
        account: accountRef.current,
      };
    },
    onError: (_error, _id, context) => {
      const removed = context?.removed;
      if (!removed || accountRef.current !== context.account) return;
      // Put back only the removed line.
      queryClient.setQueryData<ShoppingListResponse>(shoppingListKey, (list) =>
        list && !list.items.some((item) => item.id === removed.id)
          ? { items: [...list.items, removed] }
          : list
      );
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
