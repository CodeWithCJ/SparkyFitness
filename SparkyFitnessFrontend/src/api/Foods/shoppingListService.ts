import { apiCall } from '@/api/api';
import type {
  AddMealToShoppingListBody,
  NewShoppingListItem,
  ShoppingListItem,
  ShoppingListResponse,
  UpdateShoppingListItemBody,
} from '@workspace/shared';

const root = '/v2/shopping-list';

export const fetchShoppingList = () =>
  apiCall<ShoppingListResponse>(root, {
    method: 'GET',
    suppressErrorToast: true,
  });

export const addShoppingListItems = (items: NewShoppingListItem[]) =>
  apiCall<ShoppingListResponse>(`${root}/items`, {
    method: 'POST',
    body: { items },
    suppressErrorToast: true,
  });

export const addMealToShoppingList = (body: AddMealToShoppingListBody) =>
  apiCall<ShoppingListResponse>(`${root}/meals`, {
    method: 'POST',
    body,
    suppressErrorToast: true,
  });

export const updateShoppingListItem = (
  id: string,
  body: UpdateShoppingListItemBody
) =>
  apiCall<ShoppingListItem>(`${root}/items/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
    suppressErrorToast: true,
  });

export const deleteShoppingListItem = (id: string) =>
  apiCall<void>(`${root}/items/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    suppressErrorToast: true,
  });

export const clearShoppingList = (which: 'checked' | 'all') =>
  apiCall<{ deleted: number }>(`${root}/items`, {
    method: 'DELETE',
    params: which === 'checked' ? { checked: 'true' } : undefined,
    suppressErrorToast: true,
  });
