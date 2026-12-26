import { z } from 'zod/v4';
import { isDayString } from '@workspace/shared';

export const CallbackBodySchema = z.object({
  code: z.string().min(1, 'code is required'),
  redirect_uri: z.string().url().optional(),
  // The single-use nonce /authorize put in the sign-in URL. Checked by the
  // callback, so a missing one fails there with the state error.
  state: z.string().nullable().optional(),
});

export type CallbackBody = z.infer<typeof CallbackBodySchema>;

// A real calendar day: 2026-02-30 would otherwise roll over into March.
const isoDate = z
  .string()
  .refine(isDayString, 'must be a real date in YYYY-MM-DD form');

export const SyncBodySchema = z.object({
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
  dataSource: z.string().optional(),
  saveMockData: z.boolean().optional(),
});

export type SyncBody = z.infer<typeof SyncBodySchema>;
