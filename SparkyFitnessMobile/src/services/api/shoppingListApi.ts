import { apiFetch } from './apiClient';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import { accountGeneration } from '../../offline/accountGeneration';
import { writeCacheDocument } from '../../offline/writeThrough';
import { getActiveServerConfigId } from '../storage';
import { getOfflineDb } from '../../offline/db';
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

/**
 * Only the read stores the list, so a write the server accepted is kept on
 * the phone here too: going offline before the next read must not bring back
 * the older list. Best effort, and never for another account's answer.
 */
export async function saveShoppingList(
  askedUnder: number,
  list: ShoppingListResponse
) {
  await writeCacheDocument(
    askedUnder,
    CACHE_COLLECTIONS.shoppingList,
    SINGLE_DOCUMENT_KEY,
    list
  );
}

/** Changes the saved copy, when there is one, to match an accepted write. */
async function patchSavedList(
  askedUnder: number,
  change: (items: ShoppingListItem[]) => ShoppingListItem[]
) {
  try {
    if (accountGeneration() !== askedUnder) return;
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId) return;
    const row = await getCacheRow(
      await getOfflineDb(),
      serverConfigId,
      CACHE_COLLECTIONS.shoppingList,
      SINGLE_DOCUMENT_KEY
    );
    if (!row) return;
    const saved = row.payload as ShoppingListResponse;
    await saveShoppingList(askedUnder, {
      ...saved,
      items: change(saved.items),
    });
  } catch {
    // The next read from the server replaces the saved copy.
  }
}

export const addShoppingListItems = async (items: NewShoppingListItem[]) => {
  const askedUnder = accountGeneration();
  const list = await apiFetch<ShoppingListResponse>({
    endpoint: `${ROOT}/items`,
    serviceName: SERVICE,
    operation: 'add to shopping list',
    method: 'POST',
    body: { items },
  });
  await saveShoppingList(askedUnder, list);
  return list;
};

export const addMealToShoppingList = async (
  body: AddMealToShoppingListBody
) => {
  const askedUnder = accountGeneration();
  const list = await apiFetch<ShoppingListResponse>({
    endpoint: `${ROOT}/meals`,
    serviceName: SERVICE,
    operation: 'add recipe to shopping list',
    method: 'POST',
    body,
  });
  await saveShoppingList(askedUnder, list);
  return list;
};

export const updateShoppingListItem = async (
  id: string,
  body: UpdateShoppingListItemBody
) => {
  const askedUnder = accountGeneration();
  const item = await apiFetch<ShoppingListItem>({
    endpoint: `${ROOT}/items/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'update shopping list item',
    method: 'PATCH',
    body,
  });
  await patchSavedList(askedUnder, (items) =>
    items.map((saved) => (saved.id === id ? item : saved))
  );
  return item;
};

export const deleteShoppingListItem = async (id: string) => {
  const askedUnder = accountGeneration();
  await apiFetch<void>({
    endpoint: `${ROOT}/items/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'delete shopping list item',
    method: 'DELETE',
  });
  await patchSavedList(askedUnder, (items) =>
    items.filter((saved) => saved.id !== id)
  );
};

export const clearShoppingList = async (which: 'checked' | 'all') => {
  const askedUnder = accountGeneration();
  const answer = await apiFetch<{ deleted: number }>({
    endpoint: `${ROOT}/items${which === 'checked' ? '?checked=true' : ''}`,
    serviceName: SERVICE,
    operation: 'clear shopping list',
    method: 'DELETE',
  });
  await patchSavedList(askedUnder, (items) =>
    which === 'all' ? [] : items.filter((saved) => !saved.checked)
  );
  return answer;
};
