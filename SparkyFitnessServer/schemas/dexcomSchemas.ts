import { z } from 'zod/v4';

export const CallbackBodySchema = z.object({
  code: z.string().min(1, 'code is required'),
  redirect_uri: z.string().url().optional(),
  // The single-use nonce /authorize put in the sign-in URL. Checked by the
  // callback, so a missing one fails there with the state error.
  state: z.string().nullable().optional(),
});

export type CallbackBody = z.infer<typeof CallbackBodySchema>;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');

export const SyncBodySchema = z.object({
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
  dataSource: z.string().optional(),
  saveMockData: z.boolean().optional(),
});

export type SyncBody = z.infer<typeof SyncBodySchema>;
