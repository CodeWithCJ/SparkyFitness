import { api } from '@/api/api';
import type {
  BowelContext,
  BowelDaySummaryResponse,
  BowelHistoryResponse,
  BowelImportPreview,
  BowelImportResult,
  BowelMovementResponse,
  CreateBowelMovementBody,
  UpdateBowelMovementBody,
} from '@workspace/shared';

const BASE = '/v2/bowel-tracking';

export const fetchBowelDaySummary = async (
  date: string
): Promise<BowelDaySummaryResponse> =>
  api.get(`${BASE}/day-summary`, { params: { date } });

export const fetchBowelHistory = async (
  startDate: string,
  endDate: string
): Promise<BowelHistoryResponse> =>
  api.get(`${BASE}/history`, { params: { startDate, endDate } });

export const fetchBowelContext = async (
  ids: string[]
): Promise<BowelContext[]> =>
  api.get(`${BASE}/context`, { params: { ids: ids.join(',') } });

export const createBowelMovement = async (
  data: CreateBowelMovementBody
): Promise<BowelMovementResponse> =>
  api.post(`${BASE}/entries`, { body: data });

export const updateBowelMovement = async (
  id: string,
  data: UpdateBowelMovementBody
): Promise<BowelMovementResponse> =>
  api.put(`${BASE}/entries/${id}`, { body: data });

export const deleteBowelMovement = async (
  id: string
): Promise<{ success: boolean }> => api.delete(`${BASE}/entries/${id}`);

export const markNoBowelMovement = async (
  date: string
): Promise<{ success: boolean }> =>
  api.post(`${BASE}/no-movement`, { body: { entry_date: date } });

export const unmarkNoBowelMovement = async (
  date: string
): Promise<{ success: boolean }> => api.delete(`${BASE}/no-movement/${date}`);

export const fetchBowelImportPreview = async (): Promise<BowelImportPreview> =>
  api.get(`${BASE}/import`);

export const importBowelFromSymptoms = async (): Promise<BowelImportResult> =>
  api.post(`${BASE}/import`);
