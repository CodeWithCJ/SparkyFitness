import type {
  DailyCompletenessResponse,
  CompletenessStatus,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import type { ServerConfig } from '../storage';

const endpoint = '/api/v2/daily-completeness';

export const fetchNutritionCompleteness = (
  startDate: string,
  endDate: string,
  serverConfig?: ServerConfig
) =>
  apiFetch<DailyCompletenessResponse>({
    endpoint: `${endpoint}?startDate=${startDate}&endDate=${endDate}`,
    serverConfig,
    serviceName: 'Diary',
    operation: 'load daily completeness',
    logResponseBody: false,
  });

export const saveFoodStatus = (
  {
    entryDate,
    status,
  }: { entryDate: string; status: CompletenessStatus | null },
  serverConfig: ServerConfig
) =>
  apiFetch({
    serverConfig,
    endpoint: status
      ? endpoint
      : `${endpoint}?entryDate=${entryDate}&category=food`,
    method: status ? 'PUT' : 'DELETE',
    body: status ? { entryDate, category: 'food', status } : undefined,
    serviceName: 'Diary',
    operation: 'update food completeness',
    logResponseBody: false,
  });
