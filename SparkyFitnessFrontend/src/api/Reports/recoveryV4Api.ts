import { z } from 'zod';
import { recoveryNightInputsSchema } from '@workspace/shared';
import { apiCall } from '@/api/api';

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
  userId?: string | null
) {
  const params = new URLSearchParams({ end, days: String(days) });
  if (userId) params.set('userId', userId);
  const response = await apiCall(`/reports/recovery-v4?${params}`, {
    method: 'GET',
    suppress404Toast: true,
  });
  return response === null ? null : responseSchema.parse(response);
}
