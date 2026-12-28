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
import { accountGeneration } from '../offline/accountGeneration';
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
  const currentQuery = () =>
    queryClient.getQueryCache().find({ queryKey: shoppingListQueryKey });
  // A write remembers the account generation and, when there was one, the
  // cache entry it started from.
  const originOf = () => ({
    query: currentQuery(),
    generation: accountGeneration(),
  });
  // A login change clears the cache, so the cache entry that started a write
  // is gone by then: an answer or a rollback for it must not be written into
  // the next account's list.
  const setListFor = (
    origin: ReturnType<typeof originOf>,
    list: ShoppingListResponse
  ) => {
    if (origin.generation !== accountGeneration()) return;
    const now = currentQuery();
    if (origin.query === now) {
      queryClient.setQueryData(shoppingListQueryKey, list);
    } else if (!origin.query && now) {
      // The list was opened while this write was pending, so its first read
      // may predate the write: read it again rather than overwrite it.
      void queryClient.invalidateQueries({ queryKey: shoppingListQueryKey });
    }
  };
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
    onMutate: () => ({ origin: originOf() }),
    onSuccess: (list, _vars, context) => {
      if (context) setListFor(context.origin, list);
    },
    onError: showError,
    onSettled: refresh,
  });

  const addMeal = useMutation({
    mutationFn: (body: AddMealToShoppingListBody) =>
      addMealToShoppingList(body),
    onMutate: () => ({ origin: originOf() }),
    onSuccess: (list, _vars, context) => {
      if (context) setListFor(context.origin, list);
      Toast.show({
        type: 'success',
        text1: t('shoppingList.addedRecipe', {
          defaultValue: 'Added to your shopping list',
        }),
      });
    },
    onError: showError,
    onSettled: refresh,
  });

  // Ticking is optimistic so the list answers a tap at once in the shop.
  const update = useMutation({
    scope: { id: 'shopping-list-item-update' },
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: UpdateShoppingListItemBody;
    }) => updateShoppingListItem(id, body),
    onMutate: async ({ id, body }) => {
      await queryClient.cancelQueries({ queryKey: shoppingListQueryKey });
      const origin = originOf();
      const previous =
        queryClient.getQueryData<ShoppingListResponse>(shoppingListQueryKey);
      if (previous) {
        setListFor(origin, {
          items: previous.items.map((item) =>
            item.id === id ? { ...item, ...body } : item
          ),
        });
      }
      return {
        previous: previous?.items.find((item) => item.id === id),
        origin,
      };
    },
    onError: (error, { id }, context) => {
      const current =
        queryClient.getQueryData<ShoppingListResponse>(shoppingListQueryKey);
      // Put back only this line, so a removal that succeeded meanwhile stays.
      if (context?.previous && current) {
        const line = context.previous;
        setListFor(context.origin, {
          items: current.items.map((item) => (item.id === id ? line : item)),
        });
      }
      showError(error);
    },
    onSettled: refresh,
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteShoppingListItem(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: shoppingListQueryKey });
      const origin = originOf();
      const previous =
        queryClient.getQueryData<ShoppingListResponse>(shoppingListQueryKey);
      if (previous) {
        setListFor(origin, {
          items: previous.items.filter((item) => item.id !== id),
        });
      }
      return { previous, origin };
    },
    onError: (error, _id, context) => {
      if (context?.previous) setListFor(context.origin, context.previous);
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
