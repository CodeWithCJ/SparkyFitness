import { z } from 'zod';
import { recoveryV4MorningSnapshotPointSchema } from '../database/RecoveryV4MorningSnapshots.zod.ts';

const score = recoveryV4MorningSnapshotPointSchema.shape.score.nullable();
const instant = z.iso.datetime({ offset: true }).nullable();

const recoveryPoint = recoveryV4MorningSnapshotPointSchema.extend({
  score,
  status: z.enum(['ok', 'learning', 'noData']),
});

export const recoveryV4ResponseSchema = z.object({
  end: z.iso.date(),
  days: z.literal([7, 30, 90]),
  rows: z
    .array(
      recoveryPoint.extend({
        morning: z.object({
          state: z.enum(['provisional', 'fixed', 'historical']),
          score,
          fixedAt: instant,
          readyAt: instant,
          point: recoveryV4MorningSnapshotPointSchema.optional(),
        }),
      })
    )
    .max(90),
});

export type RecoveryV4Response = z.infer<typeof recoveryV4ResponseSchema>;

export const latestAppleHealthNightSchema = z
  .object({
    date: z.iso.date(),
    measurements: z.object({
      sleepMinutes: z.number().positive().max(1440),
      hrv: z.number().positive().nullable(),
      rhr: z.number().positive().nullable(),
      wrist: z.number().min(20).max(45).nullable(),
    }),
  })
  .nullable();
