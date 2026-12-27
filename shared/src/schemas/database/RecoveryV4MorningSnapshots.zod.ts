import { z } from 'zod';

const range = z.object({ low: z.number(), high: z.number() });
const dailyFallback = z.object({ date: z.iso.date() });

export const recoveryNightInputsSchema = z.object({
  wakeAt: z.iso.datetime({ offset: true }),
  hrv: z.number().nullable(),
  rhr: z.number().nullable(),
  sleepMinutes: z.number().nullable(),
  sleepGoalMinutes: z.number().positive().nullable().optional(),
  wrist: z.number().nullable(),
  resp: z.number().nullable(),
  spo2: z.number().nullable(),
  ranges: z
    .object({
      hrv: range.optional(),
      rhr: range.optional(),
      wrist: range.optional(),
      resp: range.optional(),
      spo2: range.optional(),
    })
    .optional(),
  dailyFallback: z
    .object({
      resp: dailyFallback.optional(),
      spo2: dailyFallback.optional(),
    })
    .optional(),
});

export const recoveryV4MorningSnapshotPointSchema = z.object({
  date: z.iso.date(),
  score: z.number().min(0).max(100),
  status: z.literal('ok'),
  core: z.number().nullable(),
  sleepLoss: z.number().nullable(),
  vitalLoss: z.number(),
  feelingDelta: z.number(),
  referenceNights: z.number().int().nonnegative(),
  source: z.string().nullable(),
  missing: z.array(z.string()),
  nightInputs: recoveryNightInputsSchema.optional(),
});

export const recoveryV4MorningSnapshotsSchema = z.object({
  user_id: z.uuid(),
  wake_date: z.iso.date(),
  snapshot: recoveryV4MorningSnapshotPointSchema,
  finalized_at: z.date(),
  sleep_entry_ids: z.array(z.uuid()),
  sleep_start: z.date().nullable(),
  sleep_end: z.date().nullable(),
});

export type RecoveryV4MorningSnapshot = z.infer<
  typeof recoveryV4MorningSnapshotsSchema
>;
