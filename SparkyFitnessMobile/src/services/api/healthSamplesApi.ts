import {
  addDays,
  type DailyHealthMetrics,
  type HealthMetricSamples,
  type HealthMetricSamplesWriteBody,
  type HealthMetricSamplesWriteResponse,
} from '@workspace/shared';
import type { SleepEntry } from '../../types/sleep';
import { apiFetch } from './apiClient';
import { fetchSleepEntries } from './sleepApi';
import type { ServerConfig } from '../storage';

/**
 * Stores passive readings (all-day heart rate and glucose) the server has no integration
 * for. A `merge` write replaces only this source's samples inside `window`, so
 * sending the same window again never duplicates.
 */
export const postHealthMetricSamples = (
  body: HealthMetricSamplesWriteBody,
  signal?: AbortSignal,
  serverConfig?: ServerConfig
): Promise<HealthMetricSamplesWriteResponse> =>
  apiFetch<HealthMetricSamplesWriteResponse>({
    endpoint: '/api/generic-health/samples',
    serviceName: 'Health Samples API',
    operation: 'upload health samples',
    method: 'POST',
    body,
    signal,
    serverConfig,
    // A failed response can quote the readings; keep them out of the app log.
    logResponseBody: false,
  });

/** Reads stored samples on either platform, regardless of the device that uploaded them. */
export async function fetchGlucoseSamples(startDate: string, endDate: string) {
  const response = await apiFetch<{
    data: import('@workspace/shared').HealthMetricSamples[];
  }>({
    endpoint: `/api/generic-health/samples?${new URLSearchParams({ metric: 'blood_glucose', startDate, endDate })}`,
    serviceName: 'Health Samples API',
    operation: 'fetch glucose samples',
  });
  return response?.data ?? [];
}

export interface BodyBatteryStressRows {
  bodyBatteryRows: HealthMetricSamples[];
  stressRows: HealthMetricSamples[];
  metrics: DailyHealthMetrics[];
  /** The day's sleep and the next day's, which can start before midnight. */
  sleep: SleepEntry[];
}

/** One day's Body Battery and stress readings with the device's own totals. */
export async function fetchBodyBatteryStress(
  date: string
): Promise<BodyBatteryStressRows> {
  const range = { startDate: date, endDate: date };
  const samples = (metric: 'body_battery' | 'stress') =>
    apiFetch<{ data?: HealthMetricSamples[] }>({
      endpoint: `/api/generic-health/samples?${new URLSearchParams({ metric, ...range })}`,
      serviceName: 'Health Samples API',
      operation: `fetch ${metric} samples`,
    });
  const [bodyBattery, stress, metrics, sleep] = await Promise.all([
    samples('body_battery'),
    samples('stress'),
    apiFetch<{ data?: DailyHealthMetrics[] }>({
      endpoint: `/api/generic-health/metrics?${new URLSearchParams(range)}`,
      serviceName: 'Health Samples API',
      operation: 'fetch daily health metrics',
    }),
    // Only marks the timeline, so the card is drawn without it.
    fetchSleepEntries(date, addDays(date, 1)).catch(() => []),
  ]);
  return {
    bodyBatteryRows: bodyBattery?.data ?? [],
    stressRows: stress?.data ?? [],
    metrics: metrics?.data ?? [],
    sleep: sleep ?? [],
  };
}
