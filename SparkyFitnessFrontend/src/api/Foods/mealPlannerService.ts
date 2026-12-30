import { apiCall } from '@/api/api';
import type {
  CopyMealPlannerBody,
  CreateMealPlannerEntryBody,
  FillMealPlannerBody,
  MealPlannerEntry,
  MealPlannerResponse,
  ShoppingListResponse,
  UpdateMealPlannerEntryBody,
} from '@workspace/shared';

const root = '/v2/meal-planner';
const quiet = { suppressErrorToast: true };

export const fetchMealPlanner = (start: string, end: string) =>
  apiCall<MealPlannerResponse>(root, {
    ...quiet,
    method: 'GET',
    params: { start, end },
  });

export const addMealPlannerEntry = (body: CreateMealPlannerEntryBody) =>
  apiCall<MealPlannerEntry>(`${root}/entries`, {
    ...quiet,
    method: 'POST',
    body,
  });

export const updateMealPlannerEntry = (
  id: string,
  body: UpdateMealPlannerEntryBody
) =>
  apiCall<MealPlannerEntry>(`${root}/entries/${encodeURIComponent(id)}`, {
    ...quiet,
    method: 'PATCH',
    body,
  });

export const deleteMealPlannerEntry = (id: string) =>
  apiCall<void>(`${root}/entries/${encodeURIComponent(id)}`, {
    ...quiet,
    method: 'DELETE',
  });

export const logMealPlannerEntry = (id: string) =>
  apiCall<MealPlannerEntry>(`${root}/entries/${encodeURIComponent(id)}/log`, {
    ...quiet,
    method: 'POST',
  });

export const logMealPlannerDay = (date: string) =>
  apiCall<{ logged: number; skipped: number }>(`${root}/log-day`, {
    ...quiet,
    method: 'POST',
    body: { date },
  });

export const copyMealPlanner = (body: CopyMealPlannerBody) =>
  apiCall<MealPlannerResponse>(`${root}/copy`, {
    ...quiet,
    method: 'POST',
    body,
  });

export const fillMealPlanner = (body: FillMealPlannerBody) =>
  apiCall<MealPlannerResponse>(`${root}/fill`, {
    ...quiet,
    method: 'POST',
    body,
  });

export const shopForMealPlanner = (start: string, end: string) =>
  apiCall<ShoppingListResponse>(`${root}/shopping-list`, {
    ...quiet,
    method: 'POST',
    body: { start, end },
  });
