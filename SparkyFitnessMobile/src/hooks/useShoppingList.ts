import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import { useTranslation } from 'react-i18next';
import type {
  AddMealToShoppingListBody,
  NewShoppingListItem,
  ShoppingListResponse,
  UpdateShoppingListItemBody,
} from '@workspace/shared';
import {
  addMealToShoppingList,
  addShoppingListItems,
  clearShoppingList,
  deleteShoppingListItem,
  fetchShoppingList,
  updateShoppingListItem,
} from '../services/api/shoppingListApi';
import { ApiError } from '../services/api/errors';
import { shoppingListQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

export function useShoppingList(options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? true;
  const query = useQuery({
    queryKey: shoppingListQueryKey,
    queryFn: fetchShoppingList,
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);
  return {
    items: query.data?.items ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

/** The server's reason a shopping list write failed, when it gave one. */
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

/** Every shopping list write: the answer replaces the cached list. */
export function useShoppingListMutations() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const setList = (list: ShoppingListResponse) =>
    queryClient.setQueryData(shoppingListQueryKey, list);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: shoppingListQueryKey });
  const showError = (error: unknown) => {
    const code = errorCode(error);
    Toast.show({
      type: 'error',
      text1:
        code === 'LIST_FULL'
          ? t('shoppingList.errors.full', {
              defaultValue: 'Your shopping list is full.',
            })
          : t('shoppingList.errors.generic', {
              defaultValue: 'The shopping list could not be changed.',
            }),
    });
  };

  const addItems = useMutation({
    mutationFn: (items: NewShoppingListItem[]) => addShoppingListItems(items),
    onSuccess: setList,
    onError: showError,
  });

  const addMeal = useMutation({
    mutationFn: (body: AddMealToShoppingListBody) =>
      addMealToShoppingList(body),
    onSuccess: (list) => {
      setList(list);
      Toast.show({
        type: 'success',
        text1: t('shoppingList.addedRecipe', {
          defaultValue: 'Added to your shopping list',
        }),
      });
    },
    onError: showError,
  });

  // Ticking is optimistic so the list answers a tap at once in the shop.
  const update = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: UpdateShoppingListItemBody;
    }) => updateShoppingListItem(id, body),
    onMutate: async ({ id, body }) => {
      await queryClient.cancelQueries({ queryKey: shoppingListQueryKey });
      const previous =
        queryClient.getQueryData<ShoppingListResponse>(shoppingListQueryKey);
      if (previous) {
        setList({
          items: previous.items.map((item) =>
            item.id === id ? { ...item, ...body } : item
          ),
        });
      }
      return { previous };
    },
    onError: (error, _vars, context) => {
      if (context?.previous) setList(context.previous);
      showError(error);
    },
    onSettled: refresh,
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteShoppingListItem(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: shoppingListQueryKey });
      const previous =
        queryClient.getQueryData<ShoppingListResponse>(shoppingListQueryKey);
      if (previous) {
        setList({ items: previous.items.filter((item) => item.id !== id) });
      }
      return { previous };
    },
    onError: (error, _id, context) => {
      if (context?.previous) setList(context.previous);
      showError(error);
    },
    onSettled: refresh,
  });

  const clear = useMutation({
    mutationFn: (which: 'checked' | 'all') => clearShoppingList(which),
    onError: showError,
    onSettled: refresh,
  });

  return { addItems, addMeal, update, remove, clear };
}
