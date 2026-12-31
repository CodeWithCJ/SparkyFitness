import {
  addDays,
  type DailyHealthMetrics,
  type HealthMetricSamples,
  type HealthMetricSamplesWriteBody,
  type HealthMetricSamplesWriteResponse,
  packHealthMetricSamplesBody,
} from '@workspace/shared';
import type { SleepEntry } from '../../types/sleep';
import { apiFetch } from './apiClient';
import { fetchSleepEntries } from './sleepApi';
import { getActiveServerConfig, type ServerConfig } from '../storage';
import { serverReadsPackedSeries } from './healthDataCapabilities';

export type HealthSampleAccount = ServerConfig & { current?: () => boolean };

/**
 * Stores passive readings (all-day heart rate and glucose) the server has no integration
 * for. A `merge` write replaces only this source's samples inside `window`, so
 * sending the same window again never duplicates. A server that can read it gets
 * the readings as one text value, which a firewall counts as one (#4789).
 */
export const postHealthMetricSamples = async (
  body: HealthMetricSamplesWriteBody,
  signal?: AbortSignal,
  serverConfig?: HealthSampleAccount
): Promise<HealthMetricSamplesWriteResponse> => {
  const server = serverConfig ?? (await getActiveServerConfig());
  const packed =
    server &&
    body.samples.length > 0 &&
    (await serverReadsPackedSeries(server));
  // The profile or import consent can change while the server answers.
  // Check again before sending either the packed or the plain readings.
  if (serverConfig?.current?.() === false)
    throw new Error('Health sync account or consent changed');
  if (signal?.aborted) throw new Error('Health samples upload was stopped.');
  return apiFetch<HealthMetricSamplesWriteResponse>({
    endpoint: '/api/generic-health/samples',
    serviceName: 'Health Samples API',
    operation: 'upload health samples',
    method: 'POST',
    body: packed ? packHealthMetricSamplesBody(body) : body,
    signal,
    serverConfig,
    // A failed response can quote the readings; keep them out of the app log.
    logResponseBody: false,
  });
};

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
