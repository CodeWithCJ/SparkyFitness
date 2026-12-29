import type { z } from 'zod';
import {
  latestAppleHealthNightSchema,
  recoveryNightInputsSchema,
  recoveryV4ResponseSchema,
} from '@workspace/shared';
import { apiCall } from '@/api/api';

export type RecoveryMeasurements = z.infer<typeof recoveryNightInputsSchema>;

export async function getRecoveryV4(
  end: string,
  days: 7 | 30 | 90,
  userId?: string | null,
  options?: { signal: AbortSignal; suppressErrorToast: boolean }
) {
  const params = new URLSearchParams({ end, days: String(days) });
  if (userId) params.set('userId', userId);
  const response = await apiCall(`/reports/recovery-v4?${params}`, {
    method: 'GET',
    suppress404Toast: true,
    suppressErrorToast: true,
    ...options,
  });
  return response === null ? null : recoveryV4ResponseSchema.parse(response);
}

/** Find the latest Apple Health night inside the full selected report range. */
export async function getLatestAppleHealthNight(
  start: string,
  end: string,
  userId: string | null | undefined,
  signal: AbortSignal
) {
  const params = new URLSearchParams({ start, end });
  if (userId) params.set('userId', userId);
  const response = await apiCall(`/reports/apple-health-night?${params}`, {
    method: 'GET',
    signal,
    suppress404Toast: true,
    suppressErrorToast: true,
  });
  return latestAppleHealthNightSchema.parse(response);
}
