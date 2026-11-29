import { apiFetch } from './apiClient';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import type {
  AddMealToShoppingListBody,
  NewShoppingListItem,
  ShoppingListItem,
  ShoppingListResponse,
  UpdateShoppingListItemBody,
} from '@workspace/shared';

const SERVICE = 'Shopping List API';
const ROOT = '/api/v2/shopping-list';

/** The list; while offline, the copy last loaded on this phone. */
export const fetchShoppingList = (): Promise<ShoppingListResponse> =>
  withOfflineFallback<ShoppingListResponse>({
    fetch: () =>
      apiFetch<ShoppingListResponse>({
        endpoint: ROOT,
        serviceName: SERVICE,
        operation: 'fetch shopping list',
      }),
    store: (db, serverConfigId, value) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.shoppingList, [
        { key: SINGLE_DOCUMENT_KEY, payload: value },
      ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.shoppingList,
        SINGLE_DOCUMENT_KEY
      );
      return row ? (row.payload as ShoppingListResponse) : null;
    },
  });

export const addShoppingListItems = (items: NewShoppingListItem[]) =>
  apiFetch<ShoppingListResponse>({
    endpoint: `${ROOT}/items`,
    serviceName: SERVICE,
    operation: 'add to shopping list',
    method: 'POST',
    body: { items },
  });

export const addMealToShoppingList = (body: AddMealToShoppingListBody) =>
  apiFetch<ShoppingListResponse>({
    endpoint: `${ROOT}/meals`,
    serviceName: SERVICE,
    operation: 'add recipe to shopping list',
    method: 'POST',
    body,
  });

export const updateShoppingListItem = (
  id: string,
  body: UpdateShoppingListItemBody
) =>
  apiFetch<ShoppingListItem>({
    endpoint: `${ROOT}/items/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'update shopping list item',
    method: 'PATCH',
    body,
  });

export const deleteShoppingListItem = (id: string) =>
  apiFetch<void>({
    endpoint: `${ROOT}/items/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'delete shopping list item',
    method: 'DELETE',
  });

export const clearShoppingList = (which: 'checked' | 'all') =>
  apiFetch<{ deleted: number }>({
    endpoint: `${ROOT}/items${which === 'checked' ? '?checked=true' : ''}`,
    serviceName: SERVICE,
    operation: 'clear shopping list',
    method: 'DELETE',
  });
