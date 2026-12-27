import { apiFetch } from './apiClient';
import { saveShoppingList } from './shoppingListApi';
import { accountGeneration } from '../../offline/accountGeneration';
import type {
  CopyMealPlannerBody,
  CreateMealPlannerEntryBody,
  FillMealPlannerBody,
  MealPlannerEntry,
  MealPlannerResponse,
  ShoppingListResponse,
} from '@workspace/shared';

const SERVICE = 'Meal Planner API';
const ROOT = '/api/v2/meal-planner';

export const fetchMealPlanner = (start: string, end: string) =>
  apiFetch<MealPlannerResponse>({
    endpoint: `${ROOT}?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
    serviceName: SERVICE,
    operation: 'fetch meal planner',
  });

export const addMealPlannerEntry = (body: CreateMealPlannerEntryBody) =>
  apiFetch<MealPlannerEntry>({
    endpoint: `${ROOT}/entries`,
    serviceName: SERVICE,
    operation: 'add to meal planner',
    method: 'POST',
    body,
  });

export const deleteMealPlannerEntry = (id: string) =>
  apiFetch<void>({
    endpoint: `${ROOT}/entries/${encodeURIComponent(id)}`,
    serviceName: SERVICE,
    operation: 'delete meal planner entry',
    method: 'DELETE',
  });

export const logMealPlannerEntry = (id: string) =>
  apiFetch<MealPlannerEntry>({
    endpoint: `${ROOT}/entries/${encodeURIComponent(id)}/log`,
    serviceName: SERVICE,
    operation: 'log meal planner entry',
    method: 'POST',
  });

export const logMealPlannerDay = (date: string) =>
  apiFetch<{ logged: number; skipped: number }>({
    endpoint: `${ROOT}/log-day`,
    serviceName: SERVICE,
    operation: 'log meal planner day',
    method: 'POST',
    body: { date },
  });

export const copyMealPlanner = (body: CopyMealPlannerBody) =>
  apiFetch<MealPlannerResponse>({
    endpoint: `${ROOT}/copy`,
    serviceName: SERVICE,
    operation: 'copy meal planner days',
    method: 'POST',
    body,
  });

export const fillMealPlanner = (body: FillMealPlannerBody) =>
  apiFetch<MealPlannerResponse>({
    endpoint: `${ROOT}/fill`,
    serviceName: SERVICE,
    operation: 'fill meal planner',
    method: 'POST',
    body,
  });

export const shopForMealPlanner = async (start: string, end: string) => {
  const askedUnder = accountGeneration();
  const list = await apiFetch<ShoppingListResponse>({
    endpoint: `${ROOT}/shopping-list`,
    serviceName: SERVICE,
    operation: 'add planned meals to shopping list',
    method: 'POST',
    body: { start, end },
  });
  // Kept on the phone like the other shopping list writes, so going offline
  // before the next read does not bring back the older list.
  await saveShoppingList(askedUnder, list);
  return list;
};
