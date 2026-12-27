import { z } from 'zod';
import {
  addDays,
  daysBetween,
  recoveryNightInputsSchema,
} from '@workspace/shared';
import { apiCall, HttpApiError } from '@/api/api';

const score = z.number().min(0).max(100).nullable();
const instant = z.iso.datetime({ offset: true }).nullable();
export type RecoveryMeasurements = z.infer<typeof recoveryNightInputsSchema>;
const pointSchema = z.object({
  date: z.iso.date(),
  score,
  status: z.enum(['ok', 'learning', 'noData']),
  core: z.number().nullable(),
  sleepLoss: z.number().nullable(),
  vitalLoss: z.number().nullable(),
  feelingDelta: z.number(),
  referenceNights: z.number().int().nonnegative(),
  source: z.string().nullable(),
  missing: z.array(z.string()),
  nightInputs: recoveryNightInputsSchema.optional(),
  appleHealthNight: z
    .object({
      sleepMinutes: z.number(),
      hrv: z.number().nullable(),
      rhr: z.number().nullable(),
      wrist: z.number().nullable(),
    })
    .optional(),
});
const morningSchema = z.object({
  state: z.enum(['provisional', 'fixed', 'historical']),
  score,
  fixedAt: instant,
  readyAt: instant,
  point: pointSchema.optional(),
});
const responseSchema = z.object({
  end: z.iso.date(),
  days: z.number(),
  canFinalize: z.boolean().optional(),
  rows: z
    .array(pointSchema.extend({ morning: morningSchema.optional() }))
    .max(90),
});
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
    ...options,
  });
  return response === null ? null : responseSchema.parse(response);
}

function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

async function getHistoryWindow(
  end: string,
  days: 7 | 30 | 90,
  userId: string | null | undefined,
  signal: AbortSignal
) {
  const options = { signal, suppressErrorToast: true };
  try {
    return await getRecoveryV4(end, days, userId, options);
  } catch (error) {
    if (!(error instanceof HttpApiError) || error.status !== 429) throw error;
    // Retry this window once without restarting the completed part of the scan.
    await waitForRetry((error.retryAfter ?? 60) * 1000, signal);
    return getRecoveryV4(end, days, userId, options);
  }
}

/** Scan newest to oldest in the report API's supported lookback windows. */
export async function getLatestAppleHealthNight(
  start: string,
  end: string,
  userId: string | null | undefined,
  signal: AbortSignal
) {
  while (end >= start) {
    const span = daysBetween(start, end) + 1;
    const days = span <= 7 ? 7 : span <= 30 ? 30 : 90;
    const report = await getHistoryWindow(end, days, userId, signal);
    if (!report) return null;
    const night = [...report.rows]
      .reverse()
      .find(
        (row) => row.date >= start && row.date <= end && row.appleHealthNight
      );
    if (night?.appleHealthNight)
      return { date: night.date, measurements: night.appleHealthNight };
    end = addDays(end, -days);
  }
  return null;
}
