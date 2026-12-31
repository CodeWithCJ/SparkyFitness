import { apiFetch } from './apiClient';
import type { ServerConfig } from '../storage';
import type {
  BowelContext,
  BowelDaySummaryResponse,
  BowelHistoryResponse,
  BowelMovementResponse,
  CreateBowelMovementBody,
  UpdateBowelMovementBody,
} from '@workspace/shared';

const SERVICE = 'Bowel Tracking API';
const BASE = '/api/v2/bowel-tracking';

export const fetchBowelDaySummary = (
  date: string
): Promise<BowelDaySummaryResponse> =>
  apiFetch<BowelDaySummaryResponse>({
    endpoint: `${BASE}/day-summary?${new URLSearchParams({ date })}`,
    serviceName: SERVICE,
    operation: 'fetch day summary',
  });

export const fetchBowelHistory = (
  startDate: string,
  endDate: string
): Promise<BowelHistoryResponse> =>
  apiFetch<BowelHistoryResponse>({
    endpoint: `${BASE}/history?${new URLSearchParams({ startDate, endDate })}`,
    serviceName: SERVICE,
    operation: 'fetch history',
  });

export const fetchBowelContext = (ids: string[]): Promise<BowelContext[]> =>
  apiFetch<BowelContext[]>({
    endpoint: `${BASE}/context?${new URLSearchParams({ ids: ids.join(',') })}`,
    serviceName: SERVICE,
    operation: 'fetch context',
  });

export const createBowelMovement = (
  data: CreateBowelMovementBody,
  serverConfig?: ServerConfig
): Promise<BowelMovementResponse> =>
  apiFetch<BowelMovementResponse>({
    endpoint: `${BASE}/entries`,
    method: 'POST',
    body: data,
    serverConfig,
    serviceName: SERVICE,
    operation: 'log movement',
  });

export const updateBowelMovement = (
  id: string,
  data: UpdateBowelMovementBody,
  serverConfig?: ServerConfig
): Promise<BowelMovementResponse> =>
  apiFetch<BowelMovementResponse>({
    endpoint: `${BASE}/entries/${id}`,
    method: 'PUT',
    body: data,
    serverConfig,
    serviceName: SERVICE,
    operation: 'update movement',
  });

export const deleteBowelMovement = (
  id: string,
  serverConfig?: ServerConfig
): Promise<{ success: boolean }> =>
  apiFetch<{ success: boolean }>({
    endpoint: `${BASE}/entries/${id}`,
    method: 'DELETE',
    serverConfig,
    serviceName: SERVICE,
    operation: 'delete movement',
  });

export const markNoBowelMovement = (
  date: string
): Promise<{ success: boolean }> =>
  apiFetch<{ success: boolean }>({
    endpoint: `${BASE}/no-movement`,
    method: 'POST',
    body: { entry_date: date },
    serviceName: SERVICE,
    operation: 'mark no movement',
  });

export const unmarkNoBowelMovement = (
  date: string
): Promise<{ success: boolean }> =>
  apiFetch<{ success: boolean }>({
    endpoint: `${BASE}/no-movement/${date}`,
    method: 'DELETE',
    serviceName: SERVICE,
    operation: 'unmark no movement',
  });
